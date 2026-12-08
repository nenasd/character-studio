const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { prepareOutbound, pathRedactor, REPORT_SCHEMA } = require('../desktop/llm-outbound.cjs');
const { FailureAnalysis } = require('../desktop/failure-analysis.cjs');
const { analyze, analyzeWithOpenAICompatible } = require('../desktop/llm-providers.cjs');

const REPORT = { summary: '요약', failurePhase: 'read', causes: [{ hypothesis: '헤더 변경', confidence: 'likely', evidence: ['coverage.inputDiagnostics'] }], userActions: [], developerFixes: [], experiments: [], missingEvidence: [] };

test('outbound text replaces known roots and shortens other absolute paths', () => {
  const redact = pathRedactor({ gameRoot: 'D:\\Games\\Some Game', workspace: 'F:\\HIT2\\character-studio', home: 'C:\\Users\\someone' });
  assert.equal(redact('D:\\Games\\Some Game\\Data\\a.bundle'), '<GAME>\\Data\\a.bundle');
  assert.equal(redact('d:/games/some game/Data/a.bundle'), '<GAME>/Data/a.bundle');
  assert.equal(redact('"F:\\\\HIT2\\\\character-studio\\\\.cache\\\\x"'), '"<APP>\\\\.cache\\\\x"');
  assert.equal(redact('C:\\Users\\someone\\AppData\\x.log'), '<HOME>\\AppData\\x.log');
  assert.equal(redact('at E:\\other\\deep\\tool\\worker.dll here'), 'at <PATH>/tool/worker.dll here');
  assert.equal(redact('key 0x' + 'ab'.repeat(32)), 'key 0x<redacted>');
  assert.equal(redact('share \\\\nas\\games\\dir\\f.pak'), 'share <PATH>/dir/f.pak', 'network paths are shortened too');
  assert.equal(redact('size 1:2 ratio'), 'size 1:2 ratio', 'plain text with colons is untouched');
});

test('outbound preparation trims the log tail before refusing oversized bundles', () => {
  const bundle = { failure: { code: 'X' }, logTail: Array.from({ length: 400 }, (_, i) => `line ${i} ` + 'x'.repeat(500)) };
  const out = prepareOutbound(bundle, {});
  assert.ok(out.chars <= 120000 && out.logLinesTrimmed > 0);
  assert.ok(JSON.parse(out.text).logTail.at(-1).startsWith('line 399'), 'newest lines are kept');
  assert.match(out.sha256, /^[a-f0-9]{64}$/);
});

async function analysisFixture(run) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-analysis-'));
  try {
    const jobDir = path.join(dir, '.cache/imports/jobs/job-1'); await fs.mkdir(jobDir, { recursive: true });
    const bundleFile = path.join(jobDir, 'diagnostic-bundle.json');
    await fs.writeFile(bundleFile, JSON.stringify({ failure: { code: 'UNITY_HEADER_UNKNOWN', message: `bad header in ${path.join(dir, 'game', 'a.bundle')}` }, logTail: ['x'] }));
    const imports = { jobs: new Map([['job-1', { rootId: 'r', diagnosticBundle: bundleFile }], ['job-2', { rootId: 'r' }]]), roots: new Map([['r', { probe: { root: path.join(dir, 'game') } }]]) };
    const calls = [];
    const analysis = new FailureAnalysis({ file: path.join(dir, 'user/failure-analysis.json'), imports, workspace: dir, home: os.homedir(),
      encrypt: text => 'enc:' + Buffer.from(text).toString('base64'), decrypt: cipher => Buffer.from(cipher.slice(4), 'base64').toString(),
      analyze: async (provider, options) => { calls.push({ provider, options }); return { report: REPORT, model: 'test-model', usage: { input: 1, output: 2 } }; } });
    await run({ dir, analysis, calls, jobDir });
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}

test('settings keep the key encrypted and never return it', () => analysisFixture(async ({ dir, analysis }) => {
  assert.deepEqual(await analysis.settings(), { enabled: false, provider: 'openai-compatible', model: '', baseUrl: '', hasKey: false });
  const saved = await analysis.saveSettings({ enabled: true, apiKey: 'sk-secret-value' });
  assert.equal(saved.hasKey, true); assert.equal(JSON.stringify(saved).includes('sk-secret'), false);
  const raw = await fs.readFile(path.join(dir, 'user/failure-analysis.json'), 'utf8');
  assert.equal(raw.includes('sk-secret-value'), false);
  await assert.rejects(analysis.saveSettings({ provider: 'anthropic' }), { code: 'LLM_PROVIDER_UNKNOWN' }, 'only the OpenAI-compatible provider is offered');
  await assert.rejects(analysis.saveSettings({ baseUrl: 'file:///x' }), { code: 'LLM_SETTINGS_INVALID' });
  assert.equal((await analysis.saveSettings({ apiKey: '' })).hasKey, false);
}));

test('only the previewed text is sent, once, and the report is saved beside the bundle', () => analysisFixture(async ({ dir, analysis, calls, jobDir }) => {
  await assert.rejects(analysis.preview('job-2'), { code: 'DIAGNOSTIC_BUNDLE_MISSING' });
  const preview = await analysis.preview('job-1');
  assert.equal(preview.destination, null, 'no address configured yet');
  assert.ok(preview.text.includes('<GAME>') && !preview.text.includes(dir));
  await assert.rejects(analysis.analyze(preview.previewId), { code: 'LLM_DISABLED' }, 'off by default');
  await analysis.saveSettings({ enabled: true, apiKey: 'sk-test', baseUrl: 'https://example.test/v1', model: 'm' });
  const result = await analysis.analyze(preview.previewId);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.text, preview.text);
  assert.equal(calls[0].options.apiKey, 'sk-test');
  assert.equal(result.report.summary, '요약');
  const saved = JSON.parse(await fs.readFile(path.join(jobDir, 'diagnostic-bundle.analysis.json'), 'utf8'));
  assert.equal(saved.outboundSha256, preview.text && require('node:crypto').createHash('sha256').update(preview.text).digest('hex'));
  await assert.rejects(analysis.analyze(preview.previewId), { code: 'LLM_PREVIEW_REQUIRED' }, 'a preview is single-use');
}));

test('a provider saved by an earlier build falls back to the OpenAI-compatible one', () => analysisFixture(async ({ dir, analysis }) => {
  await fs.mkdir(path.join(dir, 'user'), { recursive: true });
  await fs.writeFile(path.join(dir, 'user/failure-analysis.json'), JSON.stringify({ enabled: true, provider: 'anthropic' }));
  assert.equal((await analysis.settings()).provider, 'openai-compatible');
  await assert.rejects(analyze('anthropic', {}), { code: 'LLM_PROVIDER_UNKNOWN' });
}));

test('OpenAI-compatible adapter sends a JSON schema, falls back to JSON mode on 400 and maps auth errors', async () => {
  const bodies = [];
  const reply = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });
  let script = [reply(400, {}), reply(200, { model: 'm', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(REPORT) } }], usage: { prompt_tokens: 3, completion_tokens: 4 } })];
  const fetchImpl = async (url, init) => { bodies.push({ url, init, body: JSON.parse(init.body) }); return script.shift(); };
  const ok = await analyzeWithOpenAICompatible({ apiKey: 'k', model: 'm', baseUrl: 'https://example.test/v1/', text: 'BUNDLE', fetchImpl });
  assert.equal(ok.report.causes[0].confidence, 'likely');
  assert.equal(bodies[0].url, 'https://example.test/v1/chat/completions');
  assert.equal(bodies[0].body.response_format.type, 'json_schema');
  assert.equal(bodies[1].body.response_format.type, 'json_object');
  assert.equal(bodies[0].init.headers.authorization, 'Bearer k');
  script = [reply(401, {})];
  await assert.rejects(analyzeWithOpenAICompatible({ apiKey: 'k', model: 'm', baseUrl: 'https://example.test/v1', text: 'B', fetchImpl }), { code: 'LLM_AUTH_FAILED' });
  await assert.rejects(analyzeWithOpenAICompatible({ model: 'm', text: 'B', fetchImpl }), { code: 'LLM_BASE_URL_MISSING' });
});

test('model list reads OpenAI and plain list shapes and maps unsupported or rejected requests', async () => {
  const { listOpenAICompatibleModels } = require('../desktop/llm-providers.cjs');
  const reply = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });
  const seen = [];
  const fetchFor = response => async (url, init) => { seen.push({ url, init }); return response; };
  assert.deepEqual(await listOpenAICompatibleModels({ apiKey: 'k', baseUrl: 'https://example.test/v1/', fetchImpl: fetchFor(reply(200, { data: [{ id: 'b-model' }, { id: 'a-model' }, { id: 'a-model' }] })) }), ['a-model', 'b-model']);
  assert.equal(seen[0].url, 'https://example.test/v1/models');
  assert.equal(seen[0].init.headers.authorization, 'Bearer k');
  assert.deepEqual(await listOpenAICompatibleModels({ baseUrl: 'http://127.0.0.1:1234/v1', fetchImpl: fetchFor(reply(200, { models: [{ name: 'local:7b' }] })) }), ['local:7b']);
  assert.deepEqual(seen[1].init.headers, {}, 'no key header for keyless local servers');
  await assert.rejects(listOpenAICompatibleModels({ baseUrl: 'https://x.test', fetchImpl: fetchFor(reply(401, {})) }), { code: 'LLM_AUTH_FAILED' });
  await assert.rejects(listOpenAICompatibleModels({ baseUrl: 'https://x.test', fetchImpl: fetchFor(reply(404, {})) }), { code: 'LLM_MODELS_UNSUPPORTED' });
  await assert.rejects(listOpenAICompatibleModels({ baseUrl: 'https://x.test', fetchImpl: fetchFor(reply(200, { unexpected: true })) }), { code: 'LLM_MODELS_UNSUPPORTED' });
});

test('model listing uses the typed key first, then the saved key, and never returns it', () => analysisFixture(async ({ analysis }) => {
  const calls = [];
  analysis.listModelsImpl = async options => { calls.push(options); return ['m1']; };
  await analysis.saveSettings({ apiKey: 'saved-key', baseUrl: 'https://saved.test/v1' });
  const typed = await analysis.listModels({ baseUrl: 'https://typed.test/v1', apiKey: 'typed-key' });
  assert.deepEqual(typed, { models: ['m1'] });
  assert.deepEqual([calls[0].apiKey, calls[0].baseUrl], ['typed-key', 'https://typed.test/v1']);
  await analysis.listModels({});
  assert.deepEqual([calls[1].apiKey, calls[1].baseUrl], ['saved-key', 'https://saved.test/v1']);
  await assert.rejects(analysis.listModels({ baseUrl: 'ftp://x' }), { code: 'LLM_SETTINGS_INVALID' });
}));
