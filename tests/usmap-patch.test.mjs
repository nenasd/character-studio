import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseUsmap, serializeUsmap, applyPatch, deriveUsmap } from '../tools/usmap-patch.mjs';

// Minimal v4 uncompressed usmap: names, one enum, struct S{0 A:Bool, 1[2] Arr:Float, 3 E:Enum<Byte,EN>, 4 St:Struct<Inner>}, struct Inner{}.
function build() {
  const names = ['S', 'A', 'Arr', 'E', 'EN', 'V0', 'St', 'Inner'];
  const parts = []; const u8 = v => parts.push(Buffer.from([v])); const u16 = v => { const b = Buffer.alloc(2); b.writeUInt16LE(v); parts.push(b); }; const u32 = v => { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); parts.push(b); };
  u32(names.length); for (const n of names) { u16(n.length); parts.push(Buffer.from(n)); }
  u32(1); u32(4); u16(1); parts.push(Buffer.alloc(8)); u32(5);
  u32(2);
  u32(0); u32(0xFFFFFFFF); u16(5); u16(4);
  u16(0); u8(1); u32(1); u8(1);
  u16(1); u8(2); u32(2); u8(3);
  u16(3); u8(1); u32(3); u8(26); u8(0); u32(4);
  u16(4); u8(1); u32(6); u8(9); u32(7);
  u32(7); u32(0xFFFFFFFF); u16(0); u16(0);
  const data = Buffer.concat(parts), head = Buffer.alloc(16);
  head.writeUInt16LE(0x30C4, 0); head.writeUInt8(4, 2); head.writeInt32LE(0, 3); head.writeUInt8(0, 7); head.writeUInt32LE(data.length, 8); head.writeUInt32LE(data.length, 12);
  return Buffer.concat([head, data]);
}
const layout = (m, name) => { const s = m.structs.find(x => m.names[x.name] === name); return { count: s.propCount, props: s.props.map(p => [p.index, p.arrayDim, m.names[p.name], [...p.type]]) }; };

test('parse and serialize round-trip is byte-identical', () => {
  const buf = build(), m = parseUsmap(buf);
  assert.deepEqual(layout(m, 'S'), { count: 5, props: [[0, 1, 'A', [1]], [1, 2, 'Arr', [3]], [3, 1, 'E', [26, 0, 4, 0, 0, 0]], [4, 1, 'St', [9, 7, 0, 0, 0]]] });
  assert.ok(serializeUsmap(m).equals(buf));
});

test('insertions shift later fields, keep types, and renames use new indices', () => {
  const m = parseUsmap(build());
  const report = applyPatch(m, { structs: [{ name: 'S', expectPropertyCount: 5, inserts: [{ at: 1, count: 1, type: 'Bool' }, { at: 4, count: 2, type: 'Byte' }], rename: { 0: 'Unresolved_0', 6: 'Paired' } }] });
  assert.deepEqual(report, [{ struct: 'S', propertyCount: [5, 8], inserted: 3, renamed: 2 }]);
  const again = parseUsmap(serializeUsmap(m));
  assert.deepEqual(layout(again, 'S'), { count: 8, props: [[0, 1, 'Unresolved_0', [1]], [1, 1, 'Inserted_1', [1]], [2, 2, 'Arr', [3]], [4, 1, 'E', [26, 0, 4, 0, 0, 0]], [5, 1, 'Inserted_5', [0]], [6, 1, 'Paired', [0]], [7, 1, 'St', [9, 7, 0, 0, 0]]] });
  assert.deepEqual(layout(again, 'Inner'), { count: 0, props: [] });
});

test('a Name slot can be inserted and keeps its single-byte type code', () => {
  const m = parseUsmap(build());
  applyPatch(m, { structs: [{ name: 'S', expectPropertyCount: 5, inserts: [{ at: 3, count: 1, type: 'Name' }] }] });
  const again = parseUsmap(serializeUsmap(m));
  assert.deepEqual(layout(again, 'S'), { count: 6, props: [[0, 1, 'A', [1]], [1, 2, 'Arr', [3]], [3, 1, 'Inserted_3', [5]], [4, 1, 'E', [26, 0, 4, 0, 0, 0]], [5, 1, 'St', [9, 7, 0, 0, 0]]] });
});

test('patch refuses a different base, a split static array and unknown structs', () => {
  const p = s => () => applyPatch(parseUsmap(build()), { structs: [s] });
  assert.throws(p({ name: 'S', expectPropertyCount: 4 }), /BASE_MISMATCH/);
  assert.throws(p({ name: 'S', expectPropertyCount: 5, inserts: [{ at: 2, count: 1, type: 'Bool' }] }), /SPLITS_STATIC_ARRAY/);
  assert.throws(p({ name: 'Nope', expectPropertyCount: 5 }), /NOT_UNIQUE/);
  assert.throws(p({ name: 'S', expectPropertyCount: 5, inserts: [{ at: 1, count: 1, type: 'Struct' }] }), /BAD_INSERT/);
  assert.throws(p({ name: 'S', expectPropertyCount: 5, rename: { 1: 'X' } }), /BAD_RENAME/);
});

test('derive writes output and a manifest, never touching the base', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'usmap-patch-'));
  try {
    const base = path.join(dir, 'base.usmap'), patch = path.join(dir, 'p.json'), out = path.join(dir, 'out.usmap'); fs.writeFileSync(base, build());
    fs.writeFileSync(patch, JSON.stringify({ description: 'd', unresolved: [{ struct: 'S', index: 0 }], structs: [{ name: 'S', expectPropertyCount: 5, inserts: [{ at: 0, count: 1, type: 'Bool' }] }] }));
    const before = fs.readFileSync(base), manifest = deriveUsmap(base, patch, out);
    assert.ok(fs.readFileSync(base).equals(before));
    assert.equal(manifest.kind, 'derived-usmap'); assert.deepEqual(manifest.patch.unresolved, [{ struct: 'S', index: 0 }]);
    assert.deepEqual(JSON.parse(fs.readFileSync(out + '.derivation.json', 'utf8')), manifest);
    fs.writeFileSync(patch, JSON.stringify({ base: { sha256: '0'.repeat(64) }, structs: [] }));
    assert.throws(() => deriveUsmap(base, patch, out), /WRONG_BASE/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
