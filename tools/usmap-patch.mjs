// Derives a type mapping (.usmap) from a base mapping plus a declarative layout patch.
// Generic: the patch names structs, schema insertions and renames; nothing here is game-specific.
// The base file is never modified. The output carries a sidecar manifest (<out>.derivation.json)
// so a derived mapping is never mistaken for a dumped one.
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MAGIC = 0x30C4;
// EPropertyType order used by the usmap format (CUE4Parse MappingsProvider/Usmap/EPropertyType.cs).
// Insertable types are the ones whose usmap encoding is the single type byte (no inner type or name reference).
const SCALAR_TYPES = { Byte: 0, Bool: 1, Int: 2, Float: 3, Name: 5, Double: 7 };
const STRUCT = 9, ENUM = 26, ARRAY = 8, SET = 25, OPTIONAL = 28, MAP = 24;

class Reader {
  constructor(buf) { this.b = buf; this.o = 0; }
  u8() { return this.b[this.o++]; }
  u16() { const v = this.b.readUInt16LE(this.o); this.o += 2; return v; }
  u32() { const v = this.b.readUInt32LE(this.o); this.o += 4; return v; }
  i32() { const v = this.b.readInt32LE(this.o); this.o += 4; return v; }
  bytes(n) { const v = this.b.subarray(this.o, this.o + n); this.o += n; if (this.o > this.b.length) throw new Error('USMAP_TRUNCATED'); return v; }
}

function skipType(r) {
  const t = r.u8();
  if (t === STRUCT) r.u32();
  else if (t === ENUM) { skipType(r); r.u32(); }
  else if (t === ARRAY || t === SET || t === OPTIONAL) skipType(r);
  else if (t === MAP) { skipType(r); skipType(r); }
}

export function parseUsmap(buf) {
  const r = new Reader(buf);
  if (r.u16() !== MAGIC) throw new Error('USMAP_BAD_MAGIC');
  const version = r.u8();
  if (version < 3) throw new Error('USMAP_VERSION_UNSUPPORTED');
  if (version >= 1 && r.i32() !== 0) throw new Error('USMAP_VERSIONING_BLOCK_UNSUPPORTED');
  const header = buf.subarray(0, r.o);
  if (r.u8() !== 0) throw new Error('USMAP_COMPRESSED_UNSUPPORTED');
  const compSize = r.u32(), size = r.u32();
  if (compSize !== size || r.o + size !== buf.length) throw new Error('USMAP_SIZE_MISMATCH');
  const d = new Reader(Buffer.from(buf.subarray(r.o)));
  const names = []; const nameCount = d.u32();
  for (let i = 0; i < nameCount; i++) { const len = d.u16(); names.push(d.bytes(len).toString('utf8')); }
  const enumStart = d.o; const enumCount = d.u32();
  for (let i = 0; i < enumCount; i++) { d.u32(); const n = d.u16(); for (let j = 0; j < n; j++) { if (version >= 4) d.bytes(8); d.u32(); } }
  const enums = d.b.subarray(enumStart, d.o);
  const structs = []; const structCount = d.u32();
  for (let i = 0; i < structCount; i++) {
    const start = d.o, name = d.u32(), superName = d.u32(), propCount = d.u16(), serial = d.u16(), props = [];
    for (let j = 0; j < serial; j++) { const index = d.u16(), arrayDim = d.u8(), pname = d.u32(), ts = d.o; skipType(d); props.push({ index, arrayDim, name: pname, type: Buffer.from(d.b.subarray(ts, d.o)) }); }
    structs.push({ name, superName, propCount, props, raw: Buffer.from(d.b.subarray(start, d.o)) });
  }
  return { version, header: Buffer.from(header), names, enums: Buffer.from(enums), structs, tail: Buffer.from(d.b.subarray(d.o)) };
}

export function serializeUsmap(m) {
  const parts = [];
  const u16 = v => { const b = Buffer.alloc(2); b.writeUInt16LE(v); parts.push(b); };
  const u32 = v => { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); parts.push(b); };
  u32(m.names.length);
  for (const n of m.names) { const b = Buffer.from(n, 'utf8'); if (b.length > 0xFFFF) throw new Error('USMAP_NAME_TOO_LONG'); u16(b.length); parts.push(b); }
  parts.push(m.enums);
  u32(m.structs.length);
  for (const s of m.structs) {
    if (!s.patched) { parts.push(s.raw); continue; }
    u32(s.name); u32(s.superName); u16(s.propCount); u16(s.props.length);
    for (const p of s.props) { u16(p.index); parts.push(Buffer.from([p.arrayDim])); u32(p.name); parts.push(p.type); }
  }
  parts.push(m.tail);
  const data = Buffer.concat(parts), head = Buffer.alloc(9);
  head.writeUInt8(0, 0); head.writeUInt32LE(data.length, 1); head.writeUInt32LE(data.length, 5);
  return Buffer.concat([m.header, head, data]);
}

// patch.structs[]: { name, expectPropertyCount, inserts:[{at, count, type}], rename:{ "<newIndex>": "<name>" } }
// `at` is an index in the base schema; the inserted slots take the indices starting there (after earlier
// insertions) and every base property at or after `at` moves forward. Renames use the new indices.
export function applyPatch(m, patch) {
  const nameIndex = new Map(m.names.map((n, i) => [n, i]));
  const nameId = n => { if (!nameIndex.has(n)) { nameIndex.set(n, m.names.length); m.names.push(n); } return nameIndex.get(n); };
  const report = [];
  for (const sp of patch.structs) {
    const matches = m.structs.filter(s => m.names[s.name] === sp.name);
    if (matches.length !== 1) throw new Error('USMAP_PATCH_STRUCT_NOT_UNIQUE ' + sp.name);
    const s = matches[0];
    if (s.propCount !== sp.expectPropertyCount) throw new Error(`USMAP_PATCH_BASE_MISMATCH ${sp.name} ${s.propCount}!=${sp.expectPropertyCount}`);
    const inserts = sp.inserts ?? [];
    for (const ins of inserts) if (!(ins.type in SCALAR_TYPES) || !(ins.count > 0) || ins.at < 0 || ins.at > s.propCount) throw new Error('USMAP_PATCH_BAD_INSERT ' + sp.name);
    const shiftOf = i => inserts.filter(x => x.at <= i).reduce((a, x) => a + x.count, 0);
    for (const p of s.props) { const end = p.index + p.arrayDim - 1; if (shiftOf(p.index) !== shiftOf(end)) throw new Error('USMAP_PATCH_SPLITS_STATIC_ARRAY ' + sp.name); }
    const props = s.props.map(p => ({ ...p, index: p.index + shiftOf(p.index) }));
    inserts.forEach((ins, n) => {
      const before = inserts.slice(0, n).filter(x => x.at <= ins.at).reduce((a, x) => a + x.count, 0) + inserts.slice(n + 1).filter(x => x.at < ins.at).reduce((a, x) => a + x.count, 0);
      for (let k = 0; k < ins.count; k++) { const index = ins.at + before + k; props.push({ index, arrayDim: 1, name: nameId('Inserted_' + index), type: Buffer.from([SCALAR_TYPES[ins.type]]) }); }
    });
    props.sort((a, b) => a.index - b.index);
    for (let i = 1; i < props.length; i++) if (props[i].index < props[i - 1].index + props[i - 1].arrayDim) throw new Error('USMAP_PATCH_OVERLAP ' + sp.name);
    const propCount = s.propCount + inserts.reduce((a, x) => a + x.count, 0);
    for (const [k, newName] of Object.entries(sp.rename ?? {})) {
      const p = props.find(x => x.index === Number(k));
      if (!p || p.arrayDim !== 1) throw new Error('USMAP_PATCH_BAD_RENAME ' + sp.name + ' ' + k);
      p.name = nameId(newName);
    }
    Object.assign(s, { props, propCount, patched: true });
    report.push({ struct: sp.name, propertyCount: [sp.expectPropertyCount, propCount], inserted: inserts.reduce((a, x) => a + x.count, 0), renamed: Object.keys(sp.rename ?? {}).length });
  }
  return report;
}

export function deriveUsmap(baseFile, patchFile, outFile) {
  const base = fs.readFileSync(baseFile), patch = JSON.parse(fs.readFileSync(patchFile, 'utf8'));
  const sha = b => crypto.createHash('sha256').update(b).digest('hex');
  if (patch.base?.sha256 && patch.base.sha256 !== sha(base)) throw new Error('USMAP_PATCH_WRONG_BASE');
  const m = parseUsmap(base), report = applyPatch(m, patch), out = serializeUsmap(m);
  parseUsmap(out); // round-trip check
  fs.writeFileSync(outFile, out);
  const manifest = { schemaVersion: 1, kind: 'derived-usmap', base: { sha256: sha(base), name: path.basename(baseFile) }, output: { sha256: sha(out) }, patch: { sha256: sha(fs.readFileSync(patchFile)), description: patch.description ?? null, evidence: patch.evidence ?? null, unresolved: patch.unresolved ?? [] }, report };
  fs.writeFileSync(outFile + '.derivation.json', JSON.stringify(manifest, null, 2));
  return manifest;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [baseFile, patchFile, outFile] = process.argv.slice(2);
  if (!outFile) { console.error('usage: node tools/usmap-patch.mjs <base.usmap> <patch.json> <out.usmap>'); process.exit(2); }
  const manifest = deriveUsmap(baseFile, patchFile, outFile);
  console.log(JSON.stringify({ output: manifest.output.sha256, report: manifest.report }));
}
