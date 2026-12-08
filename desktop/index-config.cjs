'use strict';
// Reader settings that an index was built with, and a readable description of what changed since.
// Only kinds, versions and file names are reported; credential file contents never leave this module except as hashes.
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const CREDENTIAL_LABELS = { keyFile: 'AES 키 파일', mappingFile: '타입 매핑(usmap) 파일' };

// The id depends on credential contents, not their paths: cache cleanup may move a stored key/mapping
// (preserveCredentials) without changing what the reader receives, and that must not invalidate the index.
async function indexConfig(settings, credentials) {
  const { backend = null, version = null } = settings;
  const configHash = crypto.createHash('sha256').update(JSON.stringify({ backend, version }));
  const files = {};
  for (const kind of Object.keys(credentials).sort()) {
    const file = credentials[kind], bytes = await fs.readFile(file), sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    configHash.update(kind + ':' + sha256 + ';');
    files[kind] = { file, sha256 };
  }
  return { id: configHash.digest('hex'), snapshot: { backend: settings.backend ?? null, version: settings.version ?? null, credentials: files } };
}

function describeConfigChange(previous, current) {
  if (!previous || !current) return [];
  const changes = [];
  if (previous.backend !== current.backend) changes.push(`판독기 ${previous.backend ?? '없음'} → ${current.backend ?? '없음'}`);
  if ((previous.version ?? null) !== (current.version ?? null)) changes.push(`엔진 버전 ${previous.version ?? '미지정'} → ${current.version ?? '미지정'}`);
  const kinds = new Set([...Object.keys(previous.credentials ?? {}), ...Object.keys(current.credentials ?? {})]);
  for (const kind of kinds) {
    const before = previous.credentials?.[kind], after = current.credentials?.[kind], label = CREDENTIAL_LABELS[kind] ?? kind;
    if (!before) changes.push(`${label} 새로 연결됨 (${path.basename(after.file)})`);
    else if (!after) changes.push(`${label} 연결 해제됨 (${path.basename(before.file)})`);
    else if (before.sha256 === after.sha256) continue; // same contents at another path (moved by cache cleanup)
    else if (path.basename(before.file) !== path.basename(after.file)) changes.push(`${label} 교체됨 (${path.basename(before.file)} → ${path.basename(after.file)})`);
    else changes.push(`${label} 내용이 바뀜 (${path.basename(after.file)})`);
  }
  return changes;
}

// Error for an operation that needs the index built with the current settings.
function staleIndexError({ hasIndex, previous, current, resetReason }) {
  if (!hasIndex) {
    const reason = resetReason ?? '이 폴더의 원본 목록이 아직 없습니다';
    return Object.assign(new Error(`원본 목록을 다시 만들어야 합니다. 이유: ${reason}.`), { code: 'INDEX_MISSING', reason });
  }
  const changes = describeConfigChange(previous, current);
  const detail = changes.length ? `바뀐 항목: ${changes.join('; ')}.` : previous ? '바뀐 항목을 특정하지 못했습니다.' : '목록을 만든 시점의 설정 기록이 없어 차이를 표시할 수 없습니다.';
  return Object.assign(new Error(`목록을 만든 뒤 추출기 설정이 바뀌었습니다. ${detail} 현재 설정으로 원본 목록을 다시 만들거나 이전 설정으로 되돌리세요.`), { code: 'INDEX_CONFIG_CHANGED', changes });
}

module.exports = { indexConfig, describeConfigChange, staleIndexError, CREDENTIAL_LABELS };
