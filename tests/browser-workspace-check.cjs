const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');

require('../client/public/studio/browser-adapter.js');
require('../client/public/studio/chat-client.js');
require('../client/public/studio/studio-model.js');
const { create, configuration, supportsImages } = globalThis.StudioBrowserAdapterCore;

const subscription = configuration({ provider: 'minimax' });
assert.deepEqual(subscription, {
  provider: 'minimax', model: 'DeepSeek-Flash', baseUrl: 'https://api.minimax.cn/v1',
});
assert.equal(supportsImages(subscription), true);
assert.equal(supportsImages({ ...subscription, model: 'MiniMax-M4' }), true);

const copy = value => structuredClone(value);
const model = { validate() {} };
const locks = { request(_name, _options, ready) { return ready({}); } };
const openedAt = '2025-02-01T00:00:00.000Z';
const editedAt = '2025-02-01T00:01:00.000Z';

function store() {
  const values = new Map();
  return {
    async get(key) { return copy(values.get(key)); },
    async set(key, value) { values.set(key, copy(value)); },
  };
}

function draftStorage() {
  const values = new Map();
  return {
    values,
    getItem(key) { return values.get(key) || null; },
    setItem(key, value) { values.set(key, value); },
    removeItem(key) { values.delete(key); },
  };
}

function conversation(brief, updatedAt = editedAt, changes = {}) {
  return {
    id: 'synthetic-chat',
    title: '新对话',
    createdAt: openedAt,
    updatedAt,
    draft: { brief, images: [], scope: 'both', baseVersionId: null },
    turns: [],
    versions: [],
    selectedVersionId: null,
    ...changes,
  };
}

function workspace(...conversations) {
  return { conversations, activeConversationId: conversations.at(-1)?.id || null };
}

function open(database, journal, options = {}) {
  return create({ store: database, draftStorage: journal, model, locks, crypto: webcrypto, ...options });
}

async function firstDraft() {
  const database = store();
  const journal = draftStorage();
  const editor = open(database, journal, { editorLockName: 'floating' });
  await editor.dispatch('bootstrap');
  const changed = conversation('刷新前最后一笔合成文字');
  changed.draft.images.push({ name: 'synthetic-image', dataUrl: 'data:image/jpeg;base64,AAAA' });
  editor.rememberDraft(changed);
  assert.equal(await database.get('workspace'), undefined);
  assert.doesNotMatch([...journal.values.values()][0], /synthetic-image|dataUrl|versions|turns/);

  const differentLayout = open(store(), journal, { editorLockName: 'spatial' });
  assert.equal((await differentLayout.dispatch('bootstrap')).workspace, undefined);
  await editor.close();
  const reload = open(database, journal, { editorLockName: 'floating' });
  const recovered = await reload.dispatch('bootstrap');
  assert.equal(recovered.workspaceRecoveredDrafts, true);
  assert.equal(recovered.workspace.activeConversationId, changed.id);
  assert.equal(recovered.workspace.conversations[0].draft.brief, changed.draft.brief);
  assert.deepEqual(recovered.workspace.conversations[0].draft.images, []);
  await reload.dispatch('saveWorkspace', recovered.workspace);
  assert.equal(journal.values.size, 0);
}

async function inFlightSave() {
  const database = store();
  const journal = draftStorage();
  const editor = open(database, journal);
  const old = conversation('旧草稿', openedAt);
  old.draft.images.push({ name: 'committed-image', dataUrl: 'data:image/jpeg;base64,AAAA' });
  old.versions.push({ id: 'v1', design: { id: 'synthetic-lighting' } });
  const next = copy(old);
  next.updatedAt = editedAt;
  next.draft.brief = '';
  next.draft.scope = 'top';
  next.draft.baseVersionId = 'v1';

  const write = database.set.bind(database);
  let signalWriteStarted;
  let releaseWrite;
  const started = new Promise(resolve => { signalWriteStarted = resolve; });
  const pending = new Promise(resolve => { releaseWrite = resolve; });
  database.set = async (key, value) => {
    signalWriteStarted();
    await pending;
    return write(key, value);
  };

  const olderSave = editor.dispatch('saveWorkspace', workspace(old));
  await started;
  editor.rememberDraft(next);
  releaseWrite();
  await olderSave;
  assert.equal(journal.values.size, 1);

  await editor.close();
  const reload = open(database, journal);
  const recovered = await reload.dispatch('bootstrap');
  assert.equal(recovered.workspaceRecoveredDrafts, true);
  assert.deepEqual(recovered.workspace.conversations[0].draft, next.draft);
  await reload.dispatch('saveWorkspace', recovered.workspace);
  assert.equal(journal.values.size, 0);
}

async function existingSource() {
  const database = store();
  const journal = draftStorage();
  const actualModel = globalThis.StudioModel;
  const editor = open(database, journal, { model: actualModel });
  const design = { id: 'synthetic-source', name: '合成原作', speed_ms: 17,
    frames: [Array(200).fill('#FF0000')], keyframes: [Array(90).fill('#000000')] };
  const source = { id: 'original', label: '原作', source: 'library', createdAt: openedAt, design };
  const original = conversation('', openedAt, { versions: [source], selectedVersionId: source.id });
  original.draft.baseVersionId = source.id;
  await editor.dispatch('saveWorkspace', workspace(original));
  const draft = copy(original);
  draft.updatedAt = editedAt;
  draft.draft.brief = '仅改轴灯颜色';
  draft.draft.scope = 'keys';
  editor.rememberDraft(draft);
  assert.doesNotMatch([...journal.values.values()][0], /frames|#FF0000/);
  await editor.close();

  const reload = open(database, journal, { model: actualModel });
  const saved = (await reload.dispatch('bootstrap')).workspace;
  const [restored] = globalThis.StudioChat.restoreConversations(saved.conversations, actualModel);
  assert.deepEqual(restored.versions[0], source);
  assert.ok(Object.isFrozen(restored.versions[0].design.frames[0]));
  assert.equal(restored.selectedVersionId, source.id);
  assert.deepEqual(restored.draft, draft.draft);

  const invalid = copy(restored);
  invalid.versions.push({ ...source, id: 'second-original' });
  await assert.rejects(reload.dispatch('saveWorkspace', workspace(invalid)), /会话的初始版本/);
}

async function deletionImportAndStorageFailure() {
  const database = store();
  const journal = draftStorage();
  const editor = open(database, journal);
  const old = conversation('待删除的草稿');
  editor.rememberDraft(old);
  editor.discardDraft(old.id);
  assert.equal((await editor.dispatch('bootstrap')).workspaceRecoveredDrafts, false);

  editor.rememberDraft(old);
  editor.rememberDraft(conversation('sk-synthetic-draft-should-not-be-written'));
  assert.equal(journal.values.size, 0);

  editor.rememberDraft(old);
  const restore = await editor.dispatch('importWorkspace', {
    json: workspace(conversation('导入的草稿', openedAt)),
  });
  await editor.dispatch('applyWorkspaceImport', { token: restore.token });
  assert.equal(journal.values.size, 0);
  await editor.close();

  const blocked = {
    getItem() { throw Error('synthetic storage restriction'); },
    setItem() { throw Error('synthetic storage restriction'); },
  };
  const reload = open(database, blocked, { device: { async bootstrap() { throw Error('device store unavailable'); } } });
  const restored = await reload.dispatch('bootstrap');
  assert.equal(restored.workspace.conversations[0].draft.brief, '导入的草稿');
  assert.ok(restored.workspaceWarning);
  assert.ok(restored.deviceWarning);
  assert.throws(() => reload.rememberDraft(old), /synthetic storage restriction/);
  assert.equal((await reload.dispatch('saveWorkspace', workspace(old))).saved, true);

  const locked = open(database, journal, { locks: { request(_name, _options, ready) { return ready(null); } } });
  assert.equal((await locked.dispatch('bootstrap')).workspaceLocked, true);
  assert.throws(() => locked.rememberDraft(old), error => error.code === 'workspace_locked');
}

(async () => {
  await firstDraft();
  await inFlightSave();
  await existingSource();
  await deletionImportAndStorageFailure();
  console.log('PASS first draft, layout isolation, in-flight save, existing work snapshots, draft clearing, import, storage failure, and editor ownership');
})().catch(error => { console.error(error); process.exitCode = 1; });
