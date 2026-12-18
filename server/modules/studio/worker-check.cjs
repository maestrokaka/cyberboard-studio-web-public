/* Offline regression for task ownership, cancellation, and credential transport. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

const sourcePath = path.join(__dirname, 'studio.service.ts');
const compiled = ts.transpileModule(fs.readFileSync(sourcePath, 'utf8'), {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
    experimentalDecorators: true,
    emitDecoratorMetadata: true,
  },
}).outputText;
const loaded = new Module(sourcePath, module);
loaded.filename = sourcePath;
loaded.paths = Module._nodeModulePaths(__dirname);
loaded._compile(compiled, sourcePath);
const { StudioService } = loaded.exports;
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-task-check-'));
const fixturePath = path.join(temporary, 'worker.cjs');
fs.writeFileSync(fixturePath, `
let source = '';
process.stdin.on('data', chunk => { source += chunk; });
process.stdin.on('end', () => {
  const value = JSON.parse(source);
  const brief = value.brief;
  if (brief === 'invalid') { console.log('not-json'); return; }
  console.log(JSON.stringify({ event: 'progress', stage: 'test', message: '正在检查' }));
  setTimeout(() => {
    const ai = value.ai || {};
    console.log(JSON.stringify({ result: {
      receivedKey: Boolean(ai.apiKey), inheritedKey: Boolean(process.env.MINIMAX_API_KEY),
      provider: ai.provider, model: ai.model, baseUrl: ai.baseUrl,
      ...(value.baseDesign ? { baseDesign: value.baseDesign, scope: value.scope } : {}),
    } }));
  }, brief === 'pause' ? 400 : 10);
});
`);

class FixtureService extends StudioService {
  async runtime() {
    await new Promise(resolve => setTimeout(resolve, 5));
    return { command: process.execPath, arguments: [fixturePath], pythonVersion: 'fixture', pillowVersion: 'fixture' };
  }
}
const service = new FixtureService();
const before = process.env.MINIMAX_API_KEY;
const credentials = id => ({ requestId: id, cancelToken: 'synthetic-token-0123456789abcdefgh' });
const request = (id, brief = 'pause') => ({ ...credentials(id), payload: { brief } });
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

async function settle(owner, id) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const state = service.status(owner, credentials(id));
    if (state.status !== 'running') return state;
    await delay(10);
  }
  throw new Error('Synthetic task did not settle');
}

async function main() {
  delete process.env.MINIMAX_API_KEY;
  assert.equal((await service.health()).configured, false);
  await assert.rejects(service.start('user-a', request('no-key')), /MINIMAX_API_KEY/);
  process.env.MINIMAX_API_KEY = '   ';
  await assert.rejects(service.start('user-a', request('no-key')), /MINIMAX_API_KEY/);

  process.env.MINIMAX_API_KEY = 'synthetic-test-key';
  const health = await service.health();
  assert.equal(health.configured, true);
  assert.equal(health.provider, 'minimax');
  assert.equal(health.model, 'DeepSeek-Flash');
  assert.equal(JSON.stringify(health).includes('synthetic-test-key'), false);

  const first = await service.start('user-a', request('cancel-me'));
  assert.equal(first.status, 'running');
  assert.throws(() => service.status('user-b', credentials('cancel-me')), /过期/);
  assert.throws(() => service.status('user-a', {
    ...credentials('cancel-me'), cancelToken: 'synthetic-different-token-0123456789',
  }), /过期/);
  assert.equal(service.cancel('user-a', credentials('cancel-me')).status, 'cancelled');
  await delay(50);
  assert.equal(service.status('user-a', credentials('cancel-me')).status, 'cancelled');

  await service.start('user-a', request('success', 'fast'));
  const success = await settle('user-a', 'success');
  assert.equal(success.status, 'completed');
  assert.deepEqual(success.result, {
    receivedKey: true, inheritedKey: false, provider: 'minimax',
    model: 'DeepSeek-Flash', baseUrl: 'https://api.minimax.cn/v1',
  });
  assert.equal(JSON.stringify(success).includes('synthetic-test-key'), false);
  success.result.receivedKey = false;
  assert.equal(service.status('user-a', credentials('success')).result.receivedKey, true);

  const baseDesign = {
    id: 'fixture', name: '原作', speed_ms: 140,
    frames: [Array(200).fill('#000000')], keyframes: [Array(90).fill('#000000')],
  };
  await service.start('user-a', {
    ...request('existing-base', 'fast'), payload: { brief: 'test', baseDesign, scope: 'keys' },
  });
  const revised = await settle('user-a', 'existing-base');
  assert.equal(revised.status, 'completed');
  assert.equal(revised.result.scope, 'keys');
  assert.deepEqual(revised.result.baseDesign, baseDesign);

  await assert.rejects(service.start('user-a', {
    ...request('client-key'), payload: { brief: 'test', ai: { apiKey: 'client-secret' } },
  }), /默认模型/);
  await assert.rejects(service.start('', request('no-owner')), /登录/);

  const duplicate = service.start('user-a', request('duplicate'));
  await assert.rejects(service.start('user-a', request('duplicate')), /已经使用/);
  await duplicate;
  await service.start('user-a', request('parallel'));
  await assert.rejects(service.start('user-a', request('over-limit')), /正在忙/);
  service.cancel('user-a', credentials('duplicate'));
  service.cancel('user-a', credentials('parallel'));
  await delay(50);

  await service.start('user-a', request('invalid', 'invalid'));
  assert.equal((await settle('user-a', 'invalid')).status, 'failed');
  console.log('PASS owner/token isolation, cancellation, immutable snapshots, duplicate reservation, concurrency, worker protocol, existing design input, server-only model, stdin-only credential transport');
}

main().finally(() => {
  service.onModuleDestroy();
  if (before === undefined) delete process.env.MINIMAX_API_KEY;
  else process.env.MINIMAX_API_KEY = before;
  fs.rmSync(temporary, { recursive: true, force: true });
}).catch(error => { console.error(error.message); process.exitCode = 1; });
