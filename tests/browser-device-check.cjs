// Offline device-plan regression. Every port, readback and record is synthetic.
const assert = require('node:assert/strict');
const P = require('../client/public/studio/browser-protocol.js');
require('../client/public/studio/studio-model.js');
const { create } = require('../client/public/studio/browser-device.js');
const { keys: layout } = require('../client/public/studio/assets/keymap-layout.json');
const catalog = require('../client/public/studio/assets/browser-keymap-catalog.json');
const { pages: builtinPages } = require('../client/public/studio/assets/builtin-default-pages.json');

function copy(value) { return JSON.parse(JSON.stringify(value)); }

function fakeStore() {
  const records = new Map();
  return {
    async get(key) { return copy(records.get(key) ?? null); },
    async set(key, value) { records.set(key, copy(value)); },
  };
}

class FakePort {
  constructor(product = 'AM01R6') {
    this.product = product;
    this.firmware = 'synthetic-firmware';
    this.mutations = [];
    this.keymap = {
      valid: 1, layer_num: 7,
      layer_data: Array.from({ length: 7 }, () => ({ layer: Array(200).fill('#00000000') })),
    };
  }

  async open() {
    this.readable = new ReadableStream({ start: controller => { this.controller = controller; } });
    this.writable = new WritableStream({ write: packet => this.receive(packet) });
  }

  async close() {
    this.readable = null;
    this.writable = null;
  }

  reply(category, command, data = []) {
    this.controller.enqueue(P.frame(category, command, data));
  }

  receive(packet) {
    assert.ok(P.validFrame(packet));
    const [category, command] = packet;
    if (category === 1 && (command === 1 || command === 2)) {
      const value = Buffer.from(command === 1 ? this.product : this.firmware);
      this.reply(category, command, [value.length, ...value]);
      return;
    }
    if (category === 2 && command === 6) {
      this.reply(category, command, [8]);
      return;
    }
    if (category === 6 && command === 9) {
      const bytes = P.matrix(this.keymap);
      for (let index = 0; index < 94; index++) {
        this.reply(category, command, [index, ...bytes.subarray(index * 60, (index + 1) * 60)]);
      }
      return;
    }
    if (category === 6 && (command === 10 || command === 14)) {
      this.reply(category, command);
      return;
    }
    this.mutations.push(packet);
    if (category === 1 && command === 5) this.reply(category, command, [1]);
    else if (this.interruptWrite) throw Error('synthetic partial transfer');
    else if (category === 1 && command === 6) this.reply(category, command, [1]);
    else if (category === 6 && command === 11) {
      const index = packet[3] * 25 + packet[4];
      assert.equal(this.keymap.layer_data[packet[2]].layer[index], P.readCode(packet, 5));
      this.keymap.layer_data[packet[2]].layer[index] = P.readCode(packet, 9);
    }
  }
}

function testDevice(port, store, locks = { async request(_name, _options, callback) { return callback({}); } }) {
  return create({
    store, layout, catalog, builtinPages,
    serial: { async requestPort() { return port; } }, locks, delay: async () => {},
  });
}

function draft(slot, color = '#FF0000') {
  return { slot, design: {
    id: 'synthetic-' + slot, name: 'Synthetic ' + slot, speed_ms: 20,
    frames: [Array(200).fill(color)], keyframes: [Array(90).fill('#000000')],
  } };
}

async function prepareInitial(device, slot = 1) {
  return device.dispatch('initializePlan', { assignments: [draft(slot)], preserveCurrentKeymap: true });
}

async function execute(device, plan) {
  return device.dispatch('execute', { token: plan.token, ...(plan.initialization ? { confirmInitialization: true } : {}) });
}

async function confirm(device, candidate) {
  assert.ok(candidate);
  const result = await device.dispatch('confirmDeviceBaseline', {
    source: candidate.source, token: candidate.token, confirmed: true,
  });
  assert.equal(result.canWrite, true);
  return result;
}

async function crossLayoutWrite() {
  const port = new FakePort(), store = fakeStore();
  const left = testDevice(port, store), right = testDevice(port, store);
  await left.dispatch('detect');
  const first = await execute(left, await prepareInitial(left));
  const read = await left.dispatch('readConfiguration');
  const modePlan = await left.dispatch('builtInPlan', { sourceHash: read.sourceHash, pageIndices: [1] });
  const slotPlan = await left.dispatch('plan', { assignments: [draft(3)] });
  await right.dispatch('detect');
  await assert.rejects(right.dispatch('plan', { assignments: [draft(2)] }), { code: 'baseline_confirmation_required' });
  await assert.rejects(prepareInitial(right, 2), { code: 'baseline_confirmation_required' });
  const afterConnect = await right.dispatch('readConfiguration');
  assert.equal(afterConnect.config, null);
  await confirm(right, afterConnect.baselineCandidates.find(item => item.source === 'browser'));
  const next = await right.dispatch('plan', { assignments: [draft(2, '#0000FF')] });
  assert.equal(next.initialization, false);
  assert.deepEqual(next.config.page_data.slice(0, 6), first.config.page_data.slice(0, 6));
  assert.equal((await execute(right, next)).deviceAck, true);
  const count = port.mutations.length;
  await assert.rejects(execute(left, modePlan), { code: 'baseline_changed' });
  await assert.rejects(execute(left, slotPlan), { code: 'baseline_changed' });
  assert.equal(port.mutations.length, count);

  const latest = await left.dispatch('readConfiguration');
  await confirm(left, latest.baselineCandidates.find(item => item.source === 'browser'));
  const history = await left.dispatch('history');
  const previous = history.history.find(item => item.canRestore);
  const restore = await left.dispatch('restorePlan', { snapshotId: previous.id });
  assert.deepEqual(restore.config.page_data.slice(0, 5), next.config.page_data.slice(0, 5));
  assert.equal(restore.config.page_data[5].valid, true);
  assert.equal(restore.config.page_data[6].valid, false);
  assert.equal((await execute(left, restore)).keymapMatch, true);
}

async function reconnectConfirmsBeforeReviewingThreeSlots() {
  const port = new FakePort(), store = fakeStore(), device = testDevice(port, store);
  port.keymap.layer_data[0].layer[layout[0].matrix_index] = '#00070004';
  const previous = await device.dispatch('detect');
  const first = await execute(device, await prepareInitial(device));
  await device.dispatch('disconnectDevice');
  const current = await device.dispatch('detect');
  assert.notEqual(current.device.port, previous.device.port);
  const writesBeforeReview = port.mutations.length;
  const assignments = [draft(1, '#FF0000'), draft(2, '#00FF00'), draft(3, '#0000FF')];
  const input = { assignments, preserveCurrentKeymap: true };

  await assert.rejects(device.dispatch('plan', input), { code: 'baseline_confirmation_required' });
  const options = await device.dispatch('readConfiguration');
  assert.equal(options.config, null);
  assert.equal(options.canWrite, false);
  const candidate = options.baselineCandidates.find(item => item.source === 'browser');
  assert.ok(candidate);
  await assert.rejects(device.dispatch('confirmDeviceBaseline', {
    source: candidate.source, token: candidate.token, confirmed: false,
  }), { code: 'baseline_confirmation_required' });
  await assert.rejects(device.dispatch('plan', input), { code: 'baseline_confirmation_required' });
  await confirm(device, candidate);

  const plan = await device.dispatch('plan', input);
  assert.equal(plan.initialization, false);
  assert.equal(plan.ledSource, 'last-written');
  assert.deepEqual(plan.summary.map(({ slot, name }) => ({ slot, name })), assignments.map(
    ({ slot, design }) => ({ slot, name: design.name }),
  ));
  assert.deepEqual(plan.config.page_data.slice(0, 5), first.config.page_data.slice(0, 5));
  assert.equal(plan.keyChangeCount, 0);
  assert.equal(plan.keymapPreservation.comparedKeycodes, 1400);
  assert.equal(plan.keymapPreservation.source, 'live');
  assert.deepEqual(P.matrix(plan.config.key_layer), P.matrix(port.keymap));
  assert.equal(port.mutations.length, writesBeforeReview);
}

async function invalidatesUnwrittenInitialPlans(interrupted) {
  const port = new FakePort(), store = fakeStore();
  const left = testDevice(port, store), right = testDevice(port, store);
  await left.dispatch('detect');
  await right.dispatch('detect');
  const earlier = await prepareInitial(left);
  const later = await prepareInitial(right, 2);
  port.interruptWrite = interrupted;
  if (interrupted) {
    await assert.rejects(execute(right, later), { code: 'device_state_unknown' });
    assert.equal((await store.get('browser-device:record')).unknown.token, later.token);
  } else {
    assert.equal((await execute(right, later)).deviceAck, true);
  }
  const count = port.mutations.length;
  await assert.rejects(execute(left, earlier), { code: 'baseline_changed' });
  assert.equal(port.mutations.length, count);
}

async function legacyReferencesAndImportedPlans() {
  const seedPort = new FakePort(), seedStore = fakeStore(), seed = testDevice(seedPort, seedStore);
  await seed.dispatch('detect');
  await execute(seed, await prepareInitial(seed));
  const known = await seedStore.get('browser-device:record');
  const divergent = copy(known);
  divergent.config.page_data[5].lightness = 5;
  divergent.updatedAt = '2026-11-02T00:00:00.000Z';
  const unrelated = { device: { productId: 'CB04', firmware: seedPort.firmware }, unknown: { kind: 'full' } };
  const store = fakeStore(), port = new FakePort();
  const device = testDevice(port, store), otherLayout = testDevice(port, store);
  await store.set('browser-device:legacy-records', [known, divergent, unrelated]);
  assert.equal((await device.bootstrap()).config, null);
  await device.dispatch('detect');
  const read = await device.dispatch('readConfiguration');
  assert.equal(read.canWrite, false);
  assert.equal(read.baselineCandidates.length, 2);
  const selected = await confirm(device, read.baselineCandidates.find(item => item.updatedAt === divergent.updatedAt));
  assert.equal(selected.config.page_data[5].lightness, 5);

  await otherLayout.dispatch('detect');
  await device.dispatch('disconnectDevice');
  await device.dispatch('detect');
  await device.dispatch('importDeviceBaseline', { config: divergent.config });
  const source = (await device.dispatch('readConfiguration')).baselineCandidates.find(item => item.source === 'import');
  await confirm(device, source);
  const plan = await device.dispatch('plan', { assignments: [draft(2)] });
  assert.equal(plan.ledSource, 'imported-confirmed');
  await otherLayout.dispatch('clearImportedDeviceBaseline');
  await assert.rejects(execute(device, plan), { code: 'baseline_changed' });
  assert.equal(port.mutations.length, 0);
}

async function directKeymapRetainsLighting() {
  const port = new FakePort(), store = fakeStore();
  const original = testDevice(port, store), otherLayout = testDevice(port, store);
  await original.dispatch('detect');
  const previous = await execute(original, await prepareInitial(original));
  await otherLayout.dispatch('detect');
  const before = await otherLayout.dispatch('r6KeymapRead');
  const change = { layer: 0, matrixIndex: layout[0].matrix_index, code: '#00070004' };
  const request = {
    expectedProductId: before.device.productId, expectedFirmware: before.device.firmware,
    expectedKeymapHash: before.keymap.keymapHash, keyChanges: [change],
  };
  const keyChange = await otherLayout.dispatch('r6KeymapPlan', request);
  const result = await otherLayout.dispatch('r6KeymapExecute', { token: keyChange.token });
  assert.equal(result.keymapMatch, true);
  assert.equal(result.ledTransmitted, false);
  assert.equal(result.config, null);
  const read = await otherLayout.dispatch('readConfiguration');
  assert.equal(read.canWrite, false);
  const confirmed = await confirm(otherLayout, read.baselineCandidates.find(item => item.source === 'browser'));
  assert.deepEqual(confirmed.config.page_data, previous.config.page_data);
  assert.equal(confirmed.config.key_layer.layer_data[change.layer].layer[change.matrixIndex], change.code);

  const changeAgain = await original.dispatch('r6KeymapPlan', {
    ...request, expectedKeymapHash: result.keymap.keymapHash, keyChanges: [{ ...change, code: '#00070005' }],
  });
  port.interruptWrite = true;
  await assert.rejects(original.dispatch('r6KeymapExecute', { token: changeAgain.token }), { code: 'device_state_unknown' });
  const stored = await store.get('browser-device:record');
  assert.equal(stored.unknown.kind, 'keymap');
  assert.deepEqual(stored.lightingReference.config.page_data, previous.config.page_data);
  const partial = await otherLayout.dispatch('readConfiguration');
  assert.equal(partial.canWrite, false);
  assert.ok(partial.baselineBlocked);
  assert.equal(partial.baselineCandidates.length, 0);
}

async function directKeymapRetainsAnotherModelReference() {
  const store = fakeStore(), previous = testDevice(new FakePort('CB04'), store);
  const current = testDevice(new FakePort(), store);
  await previous.dispatch('detect');
  const written = await execute(previous, await prepareInitial(previous));
  await current.dispatch('detect');
  const before = await current.dispatch('r6KeymapRead');
  const plan = await current.dispatch('r6KeymapPlan', {
    expectedProductId: before.device.productId, expectedFirmware: before.device.firmware,
    expectedKeymapHash: before.keymap.keymapHash,
    keyChanges: [{ layer: 0, matrixIndex: layout[0].matrix_index, code: '#00070004' }],
  });
  await current.dispatch('r6KeymapExecute', { token: plan.token });
  assert.equal((await current.dispatch('readConfiguration')).baselineCandidates.length, 0);
  const candidate = (await previous.dispatch('readConfiguration')).baselineCandidates.find(item => item.source === 'browser');
  assert.deepEqual((await confirm(previous, candidate)).config, written.config);
}

async function main() {
  await crossLayoutWrite();
  await reconnectConfirmsBeforeReviewingThreeSlots();
  await invalidatesUnwrittenInitialPlans(false);
  await invalidatesUnwrittenInitialPlans(true);
  await legacyReferencesAndImportedPlans();
  await directKeymapRetainsLighting();
  await directKeymapRetainsAnotherModelReference();
  console.log('PASS shared device revisions, reconnect and three-slot review, confirmed sync and restore, stale initialization, partial transfer, legacy references, changed imports and cross-layout direct keymaps');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
