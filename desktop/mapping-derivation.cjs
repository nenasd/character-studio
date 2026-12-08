'use strict';
// A derived type mapping (tools/usmap-patch.mjs) carries a sidecar manifest <file>.derivation.json.
// The manifest must match the mapping bytes; a derived mapping is reported as such everywhere it is used,
// so it is never presented as a dumped mapping. No sidecar means an ordinary mapping.
const fs = require('node:fs/promises');
const crypto = require('node:crypto');

const sidecarOf = file => file + '.derivation.json';

async function readDerivation(file) {
  let text;
  try { text = await fs.readFile(sidecarOf(file), 'utf8'); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  let manifest; try { manifest = JSON.parse(text); } catch { manifest = null; }
  if (manifest?.schemaVersion !== 1 || manifest.kind !== 'derived-usmap' || !/^[0-9a-f]{64}$/.test(manifest.output?.sha256 ?? '') || !/^[0-9a-f]{64}$/.test(manifest.base?.sha256 ?? ''))
    throw Object.assign(new Error('파생 매핑 기록이 올바르지 않습니다.'), { code: 'MAPPING_DERIVATION_INVALID' });
  const digest = crypto.createHash('sha256').update(await fs.readFile(file)).digest('hex');
  if (digest !== manifest.output.sha256) throw Object.assign(new Error('파생 매핑 파일과 기록이 일치하지 않습니다.'), { code: 'MAPPING_DERIVATION_MISMATCH' });
  const unresolved = (manifest.patch?.unresolved ?? []).reduce((n, u) => n + (Array.isArray(u.indices) ? u.indices.length : 1), 0);
  return { kind: 'derived', baseSha256: manifest.base.sha256, baseName: manifest.base.name ?? null, structs: (manifest.report ?? []).map(r => r.struct), unresolved, patchSha256: manifest.patch?.sha256 ?? null };
}

module.exports = { readDerivation, sidecarOf };
