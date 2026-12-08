'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { indexConfig, describeConfigChange, staleIndexError } = require('../desktop/index-config.cjs');

test('config id without credentials is the plain backend+version hash', async () => {
  const expected = crypto.createHash('sha256').update(JSON.stringify({ backend: 'assetstudiomod', version: null })).digest('hex');
  assert.equal((await indexConfig({ backend: 'assetstudiomod', version: null }, {})).id, expected);
});

test('a key moved to another path with the same contents keeps the index valid', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'idxcfg-')), jobKey = path.join(dir, 'job', 'validated-keys.private.json'), stored = path.join(dir, 'credentials', 'abc.json');
  await fs.mkdir(path.dirname(jobKey)); await fs.mkdir(path.dirname(stored));
  await fs.writeFile(jobKey, 'k1'); await fs.writeFile(stored, 'k1');
  const before = await indexConfig({ backend: 'b', version: 'GAME_UE5_5', keyFile: jobKey }, { keyFile: jobKey });
  const after = await indexConfig({ backend: 'b', version: 'GAME_UE5_5', keyFile: stored }, { keyFile: stored });
  assert.equal(after.id, before.id);
  assert.deepEqual(describeConfigChange(before.snapshot, after.snapshot), []);
  await fs.writeFile(stored, 'k2');
  assert.notEqual((await indexConfig({ backend: 'b', version: 'GAME_UE5_5' }, { keyFile: stored })).id, before.id);
});

test('snapshot keeps file paths and hashes but no contents', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'idxcfg-')), key = path.join(dir, 'keys.json');
  await fs.writeFile(key, 'k1');
  const settings = { backend: 'cue4parse', version: 'GAME_UE5_3', keyFile: key };
  const { snapshot } = await indexConfig(settings, { keyFile: key });
  assert.equal(snapshot.credentials.keyFile.file, key);
  assert.ok(!JSON.stringify(snapshot).includes('k1"'));
});

test('describes version, credential and content changes without file contents', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'idxcfg-')), key = path.join(dir, 'keys.json'), map = path.join(dir, 'game.usmap');
  await fs.writeFile(key, 'secret-a'); await fs.writeFile(map, 'm');
  const before = (await indexConfig({ backend: 'b', version: 'GAME_UE5_1', keyFile: key }, { keyFile: key })).snapshot;
  await fs.writeFile(key, 'secret-b');
  const after = (await indexConfig({ backend: 'b', version: 'GAME_UE5_3', keyFile: key, mappingFile: map }, { keyFile: key, mappingFile: map })).snapshot;
  const changes = describeConfigChange(before, after);
  assert.deepEqual(changes, ['엔진 버전 GAME_UE5_1 → GAME_UE5_3', 'AES 키 파일 내용이 바뀜 (keys.json)', '타입 매핑(usmap) 파일 새로 연결됨 (game.usmap)']);
  const error = staleIndexError({ hasIndex: true, previous: before, current: after });
  assert.equal(error.code, 'INDEX_CONFIG_CHANGED');
  assert.match(error.message, /엔진 버전 GAME_UE5_1 → GAME_UE5_3/);
  assert.ok(!error.message.includes('secret'));
});

test('missing index and missing snapshot give explicit reasons', () => {
  assert.match(staleIndexError({ hasIndex: false, resetReason: 'AES 키 파일 설정이 바뀌어 목록이 초기화되었습니다' }).message, /AES 키 파일 설정이 바뀌어/);
  assert.match(staleIndexError({ hasIndex: false }).message, /아직 없습니다/);
  assert.match(staleIndexError({ hasIndex: true, previous: null, current: { credentials: {} } }).message, /설정 기록이 없어/);
});
