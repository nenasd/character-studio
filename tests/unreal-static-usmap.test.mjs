import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { analyzeExecutable, serializeUsmap, generateStaticUsmap, loadPE, outputName } from '../tools/unreal-static-usmap.mjs';

const require = createRequire(import.meta.url);
const { StaticMappingGenerator } = require('../desktop/static-mapping.cjs');
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');

// ---- synthetic x64 PE with UE5-style reflection tables
const IB = 0x140000000n, TEXT = { va: 0x1000, rp: 0x400, size: 0x1000 }, RDATA = { va: 0x2000, rp: 0x1400, size: 0x3000 };
function builder() {
  const buf = Buffer.alloc(RDATA.rp + RDATA.size);
  buf.write('MZ', 0, 'latin1'); buf.writeUInt32LE(0x80, 0x3c); buf.write('PE\0\0', 0x80, 'latin1');
  buf.writeUInt16LE(0x8664, 0x84); buf.writeUInt16LE(2, 0x86); buf.writeUInt16LE(0xf0, 0x94);
  const opt = 0x98; buf.writeUInt16LE(0x20b, opt); buf.writeBigUInt64LE(IB, opt + 24);
  let s = opt + 0xf0;
  for (const [name, sec] of [['.text', TEXT], ['.rdata', RDATA]]) { buf.write(name, s, 'latin1'); buf.writeUInt32LE(sec.size, s + 8); buf.writeUInt32LE(sec.va, s + 12); buf.writeUInt32LE(sec.size, s + 16); buf.writeUInt32LE(sec.rp, s + 20); s += 40; }
  const off = rva => rva >= RDATA.va ? RDATA.rp + rva - RDATA.va : TEXT.rp + rva - TEXT.va;
  let textNext = TEXT.va, dataNext = RDATA.va, strNext = RDATA.va + 0x2000;
  const ptr = (at, rva) => buf.writeBigUInt64LE(rva ? IB + BigInt(rva) : 0n, off(at));
  const data = size => { const r = dataNext; dataNext += Math.ceil(size / 8) * 8; return r; };
  const str = v => { const r = strNext; buf.write(v + '\0', off(r), 'utf8'); strNext += Math.ceil((Buffer.byteLength(v) + 1) / 8) * 8; return r; };
  const wstr = v => { const r = strNext; buf.write(v + '\0', off(r), 'utf16le'); strNext += Math.ceil((v.length + 1) * 2 / 8) * 8; return r; };
  // function body: 4 nops, RIP-relative lea per target, ret + int3
  // a target {disp} writes that raw rel32 (e.g. one whose bytes contain C3 CC)
  // tailJump ends the body with `jmp rel32` (no C3 CC), like a tail call; functions are registered for .pdata.
  const funcs = [];
  const body = (targets, tailJump, split = false) => { const r = textNext; let o = off(r); buf.fill(0x90, o, o + 4); let k = 4; for (const t of targets) { buf[o + k] = 0x48; buf[o + k + 1] = 0x8d; buf[o + k + 2] = 0x05; buf.writeInt32LE(typeof t === 'object' ? t.disp : t - (r + k + 7), o + k + 3); k += 7; } if (tailJump) { buf[o + k] = 0xe9; buf.writeInt32LE(TEXT.va - (r + k + 5), o + k + 1); k += 5; } else { buf[o + k] = 0xc3; buf[o + k + 1] = 0xcc; k += 1; } if (split) funcs.push([r, r + 4], [r + 4, r + k, funcs.length]); else funcs.push([r, r + k]); textNext += 0x80; return r; };
  const fn = (...targets) => body(targets, false);
  const fnJump = (...targets) => body(targets, true);
  // hot/cold split: a 4-byte primary chunk plus a chained chunk (UNW_FLAG_CHAININFO) holding the leas
  const fnSplit = (...targets) => body(targets, false, true);
  const outer = fn(str('OuterPackage'));
  const prop = (name, gen, { dim = 0, ref = 0 } = {}) => { const r = data(64); ptr(r, str(name)); buf[off(r) + 24] = gen; buf.writeUInt16LE(dim, off(r) + 48); ptr(r + 56, ref); return r; };
  const array = items => { if (!items.length) return 0; const r = data(items.length * 8); items.forEach((p, i) => ptr(r + i * 8, p)); return r; };
  const struct = (name, props, { size = 16, align = 8, superFn = 0 } = {}) => { const arr = array(props); const r = data(64); ptr(r, outer); ptr(r + 8, superFn); ptr(r + 24, str(name)); ptr(r + 32, arr); buf.writeUInt16LE(props.length, off(r) + 40); buf.writeUInt16LE(size, off(r) + 42); buf[off(r) + 44] = align; return r; };
  const enumeration = (name, values, form = 1) => { const list = data(values.length * 16); values.forEach(([n, v], i) => { ptr(list + i * 16, str(n)); buf.writeBigInt64LE(BigInt(v), off(list + i * 16 + 8)); }); const r = data(64); ptr(r, outer); ptr(r + 16, str(name)); ptr(r + 24, str(name)); ptr(r + 32, list); buf.writeInt16LE(values.length, off(r) + 44); buf[off(r) + 47] = form; return r; };
  const klass = (name, props, depFns, { lead = [] } = {}) => { const staticClass = fn(...lead, wstr(name), wstr('/Script/Test')); const deps = array(depFns.map(d => d)); const arr = array(props); const r = data(64); ptr(r, staticClass); ptr(r + 16, str(name + 'CppInfo')); ptr(r + 24, deps); ptr(r + 40, arr); buf.writeUInt32LE((depFns.length & 0xf) | (props.length << 15), off(r) + 56); return r; };
  const rawPtrArray = rvas => { const r = data(rvas.length * 8); rvas.forEach((p, i) => ptr(r + i * 8, p)); return r; };
  // exception directory (RUNTIME_FUNCTION begin/end/unwind) for every generated function
  const finish = ({ pdata = true } = {}) => { buf.writeUInt32LE(16, opt + 108); if (pdata) { const r = data(funcs.length * 12); const plain = data(8); buf[off(plain)] = 1;
    funcs.forEach(([a, e, parent], i) => { buf.writeUInt32LE(a, off(r + i * 12)); buf.writeUInt32LE(e, off(r + i * 12 + 4)); let u = plain; if (parent != null) { u = data(16); buf[off(u)] = 1 | (4 << 3); buf.writeUInt32LE(funcs[parent][0], off(u + 4)); buf.writeUInt32LE(funcs[parent][1], off(u + 8)); buf.writeUInt32LE(plain, off(u + 12)); } buf.writeUInt32LE(u, off(r + i * 12 + 8)); }); buf.writeUInt32LE(r, opt + 112 + 24); buf.writeUInt32LE(funcs.length * 12, opt + 112 + 28); } return buf; };
  return { buf, fn, fnJump, fnSplit, prop, struct, enumeration, klass, str, rawPtrArray, ptr, data, off, finish };
}

function sampleExecutable() {
  const b = builder();
  const vec = b.struct('TestVector', [b.prop('X', 0x0b), b.prop('Y', 0x0b)]);
  const mode = b.enumeration('ETestMode', [['ETestMode::A', 0], ['ETestMode::B', 1]]);
  const baseClass = b.klass('TestBase', [b.prop('Count', 0x03), b.prop('Slots', 0x03, { dim: 3 })], [b.fn(b.str('NoParams'))]);
  // ConstructFProperties order: inner/underlying entries precede their container; map = value, key, map.
  const derived = b.klass('TestDerived', [
    b.prop('UnderlyingType', 0x00), b.prop('Mode', 0x1e, { ref: b.fn(mode) }),
    b.prop('Items_Inner', 0x19, { ref: b.fn(vec) }), b.prop('Items', 0x16),
    b.prop('Lookup_Value', 0x03), b.prop('Lookup_Key', 0x14), b.prop('Lookup', 0x17),
    b.prop('Flag', 0x0c)
  ], [b.fn(baseClass)]);
  // StaticClass body whose first lea displacement bytes are xx C3 CC 00 (seen in a real UE5.5 executable).
  b.klass('TestTricky', [b.prop('Value', 0x03)], [b.fn(baseClass)], { lead: [{ disp: 0x100 }, { disp: 0x00ccc311 }] });
  // Fake class table: dependency array holds a data pointer, so it must be rejected.
  b.klass('FakeClass', [b.prop('Ghost', 0x03)], []);
  { const fake = b.klass('FakeDeps', [b.prop('Ghost', 0x03)], [b.fn(b.str('x'))]); const deps = b.rawPtrArray([b.str('NotCode')]); b.ptr(fake + 24, deps); }
  return { buf: b.finish(), derived };
}

// minimal usmap v4 reader (uncompressed, no versioning) for round-trip checks
function readUsmap(bytes) {
  let o = 0; const u8 = () => bytes[o++], u16 = () => { const v = bytes.readUInt16LE(o); o += 2; return v; }, i32 = () => { const v = bytes.readInt32LE(o); o += 4; return v; }, u32 = () => { const v = bytes.readUInt32LE(o); o += 4; return v; }, u64 = () => { const v = bytes.readBigUInt64LE(o); o += 8; return v; };
  assert.equal(u16(), 0x30c4); assert.equal(u8(), 4); assert.equal(i32(), 0); assert.equal(u8(), 0); const comp = u32(), decomp = u32(); assert.equal(comp, decomp); assert.equal(bytes.length - o, decomp);
  const names = []; for (let n = u32(); n--;) { const l = u16(); names.push(bytes.toString('utf8', o, o + l)); o += l; }
  const name = () => { const i = i32(); return i < 0 ? null : names[i]; };
  const type = () => { const t = u8(); const r = { t }; if (t === 26) { r.inner = type(); r.enumName = name(); } else if (t === 9) r.structName = name(); else if ([8, 25, 28].includes(t)) r.inner = type(); else if (t === 24) { r.inner = type(); r.value = type(); } return r; };
  const enums = []; for (let n = u32(); n--;) { const e = { name: name(), vals: [] }; for (let c = u16(); c--;) { const v = u64(); e.vals.push([name(), v]); } enums.push(e); }
  const structs = []; for (let n = u32(); n--;) { const s = { name: name(), superName: name(), total: u16(), props: [] }; for (let c = u16(); c--;) s.props.push({ index: u16(), dim: u8(), name: name(), type: type() }); structs.push(s); }
  assert.equal(o, bytes.length);
  return { enums, structs };
}

test('loadPE rejects non-PE and non-x64 input', () => {
  assert.throws(() => loadPE(Buffer.from('not an exe')), { code: 'STATIC_MAPPING_NOT_PE' });
  const { buf } = sampleExecutable(); const x86 = Buffer.from(buf); x86.writeUInt16LE(0x14c, 0x84);
  assert.throws(() => loadPE(x86), { code: 'STATIC_MAPPING_UNSUPPORTED_ARCH' });
});

test('PE without reflection tables fails clearly instead of writing an empty mapping', () => {
  assert.throws(() => analyzeExecutable(builder().buf), { code: 'STATIC_MAPPING_TABLES_NOT_FOUND' });
});

test('reflection tables decode: supers, enum values, container consumption order, fake tables rejected', () => {
  const { schema, report } = analyzeExecutable(sampleExecutable().buf);
  assert.deepEqual(schema.enums, [{ name: 'ETestMode', vals: [['A', 0n], ['B', 1n], ['ETestMode_MAX', 2n]] }]);
  assert.deepEqual(schema.structs.map(s => [s.name, s.superName, s.kind]), [['TestVector', null, 'struct'], ['TestBase', null, 'class'], ['TestDerived', 'TestBase', 'class'], ['TestTricky', 'TestBase', 'class']]);
  const derived = schema.structs.find(s => s.name === 'TestDerived');
  assert.deepEqual(derived.props.map(p => p.name), ['Mode', 'Items', 'Lookup', 'Flag']);
  assert.deepEqual(derived.props[0].type, { t: 'EnumProperty', inner: { t: 'ByteProperty' }, enumName: 'ETestMode' });
  assert.deepEqual(derived.props[1].type, { t: 'ArrayProperty', inner: { t: 'StructProperty', structName: 'TestVector' } });
  assert.deepEqual(derived.props[2].type, { t: 'MapProperty', inner: { t: 'NameProperty' }, value: { t: 'IntProperty' } });
  assert.equal(schema.structs.find(s => s.name === 'TestBase').props[1].dim, 3);
  assert.ok(!schema.structs.some(s => /^Fake/.test(s.name)), 'fake class tables must not be emitted');
  assert.deepEqual(report.counts, { structParams: 1, classParams: 3, enumParams: 1, classNameFail: 0, outStructs: 4, outEnums: 1 });
  assert.deepEqual(report.warnings, []);
});

test('function bounds from the exception table stop a jump-ended body from reaching the next function', () => {
  const make = pdata => {
    const b = builder();
    b.enumeration('ETestMode', [['ETestMode::A', 0]]);
    const other = b.struct('OtherStruct', [b.prop('Z', 0x03)]);
    const jumpEnded = b.fnJump(b.str('NoParamsHere')); b.fn(other); // next function in memory references OtherStruct
    b.klass('Holder', [b.prop('Ref', 0x19, { ref: jumpEnded }), b.prop('Split', 0x19, { ref: b.fnSplit(other) })], [b.fn(b.str('NoParams'))]);
    return analyzeExecutable(b.finish({ pdata }));
  };
  const bounded = make(true), holder = r => r.schema.structs.find(s => s.name === 'Holder');
  assert.deepEqual(holder(bounded).props[0].type, { t: 'StructProperty', structName: null }, 'unresolved, never borrowed from the next function');
  assert.equal(bounded.report.stats.unresolvedStruct, 1); assert.ok(bounded.report.warnings.includes('UNRESOLVED_STRUCT_REFERENCES'));
  assert.deepEqual(holder(bounded).props[1].type, { t: 'StructProperty', structName: 'OtherStruct' }, 'chained cold chunk is part of the function');
  assert.equal(bounded.report.functionBounds.scannedWithHeuristic, 0); assert.equal(bounded.report.functionBounds.chainedChunks, 1);
  // Without the table the heuristic overruns into the next function: documents why bounds are required.
  const heuristic = make(false);
  assert.equal(holder(heuristic).props[0].type.structName, 'OtherStruct');
  assert.ok(heuristic.report.warnings.includes('FUNCTION_BOUNDS_UNAVAILABLE'));
});

test('usmap serialization round-trips through a v4 reader with static-array property indices', () => {
  const { schema } = analyzeExecutable(sampleExecutable().buf);
  const { bytes } = serializeUsmap(schema);
  const parsed = readUsmap(bytes);
  assert.deepEqual(parsed.enums, [{ name: 'ETestMode', vals: [['A', 0n], ['B', 1n], ['ETestMode_MAX', 2n]] }]);
  const base = parsed.structs.find(s => s.name === 'TestBase');
  assert.equal(base.total, 4); assert.deepEqual(base.props.map(p => [p.name, p.index, p.dim]), [['Count', 0, 1], ['Slots', 1, 3]]);
  const derived = parsed.structs.find(s => s.name === 'TestDerived');
  assert.equal(derived.superName, 'TestBase');
  assert.deepEqual(derived.props.map(p => p.type), [{ t: 26, inner: { t: 0 }, enumName: 'ETestMode' }, { t: 8, inner: { t: 9, structName: 'TestVector' } }, { t: 24, inner: { t: 5 }, value: { t: 2 } }, { t: 1 }]);
  assert.deepEqual(serializeUsmap(schema).bytes, bytes, 'deterministic output');
});

test('generateStaticUsmap names output by executable hash and writes a report', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'static-usmap-'));
  try {
    const exe = path.join(dir, 'Game Shipping.exe'); fs.writeFileSync(exe, sampleExecutable().buf);
    const out = path.join(dir, 'out'); const r = generateStaticUsmap({ exePath: exe, outDir: out });
    assert.equal(path.basename(r.file), outputName(exe, r.exeSha256)); assert.match(path.basename(r.file), /^static-Game_Shipping-[0-9a-f]{12}\.usmap$/);
    assert.ok(fs.existsSync(r.file) && fs.existsSync(r.reportFile)); assert.equal(fs.readdirSync(out).filter(f => f.endsWith('.tmp')).length, 0);
    assert.throws(() => generateStaticUsmap({ exePath: path.join(dir, 'x.dll'), outDir: out }), { code: 'STATIC_MAPPING_NOT_PE' });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('desktop generator runs the tool in a child process and reports failures by code', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'static-usmap-app-'));
  try {
    const exe = path.join(dir, 'Game.exe'); fs.writeFileSync(exe, sampleExecutable().buf);
    const bad = path.join(dir, 'Bad.exe'); fs.writeFileSync(bad, 'nope');
    const gen = new StaticMappingGenerator(root, process.execPath, { outDir: path.join(dir, 'mappings') });
    const ok = await gen.generate(exe);
    assert.equal(ok.status, 'completed'); assert.ok(ok.file.startsWith(path.join(dir, 'mappings'))); assert.equal(ok.counts.outStructs, 4);
    await assert.rejects(gen.generate(bad), { code: 'STATIC_MAPPING_NOT_PE' });
    await assert.rejects(gen.generate('relative.exe'), { code: 'STATIC_MAPPING_NOT_PE' });
    const pending = gen.generate(exe); await assert.rejects(gen.generate(exe), { code: 'STATIC_MAPPING_BUSY' }); await pending;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
