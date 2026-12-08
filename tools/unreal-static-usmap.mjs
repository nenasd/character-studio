// Static UE reflection-table reader -> .usmap type mapping.
// Reads the installed executable only (never runs or injects it). Independent of scan/extract/motion pipelines:
// it only writes a .usmap file that the user may later connect through the existing "타입 매핑 연결" setting.
// Ported from the 2026-11-06 research prototype (reports/unified-import/claude-20261106-mongil-static-usmap/prototype/gen.mjs);
// output must stay byte-identical to the prototype for the same executable.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const STATIC_USMAP_GENERATOR = 'static-usmap-1';

const fail = (code, message) => Object.assign(new Error(message), { code });

export function loadPE(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 0x40 || buf.toString('latin1', 0, 2) !== 'MZ') throw fail('STATIC_MAPPING_NOT_PE', '실행 파일(PE) 형식이 아닙니다.');
  const pe = buf.readUInt32LE(0x3c);
  if (pe + 24 > buf.length || buf.toString('latin1', pe, pe + 4) !== 'PE\0\0') throw fail('STATIC_MAPPING_NOT_PE', '실행 파일(PE) 형식이 아닙니다.');
  if (buf.readUInt16LE(pe + 4) !== 0x8664) throw fail('STATIC_MAPPING_UNSUPPORTED_ARCH', '64비트(x64) 실행 파일만 지원합니다.');
  const n = buf.readUInt16LE(pe + 6), optSz = buf.readUInt16LE(pe + 20), opt = pe + 24;
  if (opt + optSz > buf.length || buf.readUInt16LE(opt) !== 0x20b) throw fail('STATIC_MAPPING_UNSUPPORTED_ARCH', '64비트(PE32+) 실행 파일만 지원합니다.');
  const imageBase = buf.readBigUInt64LE(opt + 24); const secs = []; let o = opt + optSz;
  for (let i = 0; i < n; i++, o += 40) {
    if (o + 40 > buf.length) throw fail('STATIC_MAPPING_NOT_PE', '실행 파일 섹션 표가 잘렸습니다.');
    secs.push({ name: buf.toString('latin1', o, o + 8).replace(/\0.*/, ''), va: buf.readUInt32LE(o + 12), vs: buf.readUInt32LE(o + 8), rp: buf.readUInt32LE(o + 20), rs: buf.readUInt32LE(o + 16) });
  }
  for (const s of secs) if (s.rp + s.rs > buf.length) s.rs = Math.max(0, buf.length - s.rp);
  const ib = Number(imageBase);
  const rvaToOff = r => { for (const s of secs) if (r >= s.va && r < s.va + Math.max(s.vs, s.rs)) return r - s.va < s.rs ? s.rp + (r - s.va) : -1; return -1; };
  const offToRva = f => { for (const s of secs) if (f >= s.rp && f < s.rp + s.rs) return s.va + (f - s.rp); return -1; };
  const secOfRva = r => secs.find(s => r >= s.va && r < s.va + Math.max(s.vs, s.rs))?.name;
  const ptr = off => { const v = buf.readBigUInt64LE(off); if (v === 0n) return 0; const r = Number(v) - ib; return r > 0 && r < 0x7fffffff ? r : -1; };
  // Exception directory (data directory 3): RUNTIME_FUNCTION {begin, end, unwind} sorted by begin.
  let starts = null, ends = null, unwinds = null;
  if (optSz >= 112 + 4 * 8 && buf.readUInt32LE(opt + 108) > 3) {
    const r = buf.readUInt32LE(opt + 112 + 24), size = buf.readUInt32LE(opt + 112 + 28), off = r ? rvaToOff(r) : -1;
    if (off >= 0 && size >= 12 && off + size <= buf.length) {
      const count = Math.floor(size / 12); starts = new Uint32Array(count); ends = new Uint32Array(count); unwinds = new Uint32Array(count);
      for (let i = 0; i < count; i++) { starts[i] = buf.readUInt32LE(off + i * 12); ends[i] = buf.readUInt32LE(off + i * 12 + 4); unwinds[i] = buf.readUInt32LE(off + i * 12 + 8); if (ends[i] <= starts[i] || (i && starts[i] < starts[i - 1])) { starts = ends = unwinds = null; break; } }
    }
  }
  const entryAt = r => { if (!starts) return -1; let lo = 0, hi = starts.length - 1; while (lo <= hi) { const m = (lo + hi) >> 1; if (starts[m] > r) hi = m - 1; else if (ends[m] <= r) lo = m + 1; else return m; } return -1; };
  // Split (hot/cold) functions: chunk entries carry UNW_FLAG_CHAININFO (or an indirect entry) naming their parent.
  const parentOf = i => {
    const u = unwinds[i];
    if (u & 1) { const po = rvaToOff(u & ~3); return po >= 0 && po + 4 <= buf.length ? entryAt(buf.readUInt32LE(po)) : -1; }
    const uo = rvaToOff(u); if (uo < 0 || uo + 4 > buf.length) return -1;
    if (!((buf[uo] >> 3) & 4)) return -1;
    const co = uo + 4 + 2 * (buf[uo + 2] + (buf[uo + 2] & 1)); return co + 4 <= buf.length ? entryAt(buf.readUInt32LE(co)) : -1;
  };
  let groups = null, rootOfEntry = null, chainedEntries = 0;
  const buildGroups = () => {
    rootOfEntry = new Int32Array(starts.length); groups = new Map();
    for (let i = 0; i < starts.length; i++) {
      let root = i; for (let hop = 0; hop < 16; hop++) { const p = parentOf(root); if (p < 0 || p === root) break; root = p; }
      if (root !== i) { chainedEntries++; const list = groups.get(root) ?? [root]; list.push(i); groups.set(root, list); }
      rootOfEntry[i] = root;
    }
  };
  // Code ranges of the function containing r: the chunk holding r first (from r), then its other chunks by address.
  const functionRanges = r => {
    const i = entryAt(r); if (i < 0) return null; if (!groups) buildGroups();
    const members = (groups.get(rootOfEntry[i]) ?? [i]).slice().sort((a, b) => starts[a] - starts[b]);
    return [[r, ends[i]], ...members.filter(m => m !== i).map(m => [starts[m], ends[m]])];
  };
  return { buf, ib, secs, rvaToOff, offToRva, secOfRva, ptr, functionRanges, functionTableEntries: starts?.length ?? 0, chainedEntries: () => chainedEntries };
}

const GEN = { 0: 'Byte', 1: 'Int8', 2: 'Int16', 3: 'Int', 4: 'Int64', 5: 'UInt16', 6: 'UInt32', 7: 'UInt64', 0xA: 'Float', 0xB: 'Double', 0xC: 'Bool', 0xD: 'SoftClass', 0xE: 'WeakObject', 0xF: 'LazyObject', 0x10: 'SoftObject', 0x11: 'Class', 0x12: 'Object', 0x13: 'Interface', 0x14: 'Name', 0x15: 'Str', 0x16: 'Array', 0x17: 'Map', 0x18: 'Set', 0x19: 'Struct', 0x1A: 'Delegate', 0x1B: 'InlineMulticastDelegate', 0x1C: 'SparseMulticastDelegate', 0x1D: 'Text', 0x1E: 'Enum', 0x1F: 'FieldPath', 0x20: 'LargeWorldCoordinatesReal', 0x21: 'Optional' };
export const USMAP_PROPERTY_TYPES = { ByteProperty: 0, BoolProperty: 1, IntProperty: 2, FloatProperty: 3, ObjectProperty: 4, NameProperty: 5, DelegateProperty: 6, DoubleProperty: 7, ArrayProperty: 8, StructProperty: 9, StrProperty: 10, TextProperty: 11, InterfaceProperty: 12, MulticastDelegateProperty: 13, WeakObjectProperty: 14, LazyObjectProperty: 15, SoftObjectProperty: 17, UInt64Property: 18, UInt32Property: 19, UInt16Property: 20, Int64Property: 21, Int16Property: 22, Int8Property: 23, MapProperty: 24, SetProperty: 25, EnumProperty: 26, FieldPathProperty: 27, OptionalProperty: 28, MulticastInlineDelegateProperty: 32, Unknown: 0xff };

// Reads UECodeGen_Private FStructParams / FEnumParams / FClassParams tables (UE5 layout) from .rdata/.data.
export function analyzeExecutable(buf) {
  const P = loadPE(buf); const { secs } = P;
  const text = secs.find(s => s.name === '.text');
  if (!text) throw fail('STATIC_MAPPING_TABLES_NOT_FOUND', '실행 파일에 코드 섹션(.text)이 없습니다.');
  const inText = r => r > 0 && r >= text.va && r < text.va + text.vs;
  const inData = r => { const s = P.secOfRva(r); return s === '.rdata' || s === '.data'; };
  const ident = /^[A-Za-z_][A-Za-z0-9_]*$/;
  const strCache = new Map();
  const cstr = r => { if (r <= 0) return null; if (strCache.has(r)) return strCache.get(r); const o = P.rvaToOff(r); let v = null; if (o >= 0) { const e = buf.indexOf(0, o); if (e > o && e - o < 256) v = buf.toString('utf8', o, e); } strCache.set(r, v); return v; };
  const ptrAt = o => P.ptr(o);
  const wstr = r => { const o = P.rvaToOff(r); if (o < 0) return null; let e = o; while (e + 1 < buf.length && e < o + 512 && buf.readUInt16LE(e) !== 0) e += 2; const s = buf.toString('utf16le', o, e); return /^[\x20-\x7e]+$/.test(s) ? s : null; };

  const paramName = rva => { if (!inData(rva)) return null; const o = P.rvaToOff(rva); const n = cstr(ptrAt(o)); return n && ident.test(n) ? n : null; };
  const validPropArray = (arr, count) => { if (count === 0) return arr === 0; if (!inData(arr)) return false; const o = P.rvaToOff(arr); for (let i = 0; i < count; i++) { if (!paramName(ptrAt(o + i * 8))) return false; } return true; };

  const structs = new Map(), classes = new Map(), enums = new Map();
  for (const s of secs) {
    if (!['.rdata', '.data'].includes(s.name)) continue;
    for (let o = s.rp; o + 64 <= s.rp + s.rs; o += 8) {
      const q0 = ptrAt(o);
      if (!inText(q0)) continue;
      const rva = P.offToRva(o);
      // FStructParams: Outer, Super, Ops, Name, PropArray, u16 n, u16 size, u8 align, u32 objflags, u32 structflags
      { const sup = ptrAt(o + 8), ops = ptrAt(o + 16), nm = ptrAt(o + 24), arr = ptrAt(o + 32); const n = buf.readUInt16LE(o + 40), size = buf.readUInt16LE(o + 42), al = buf[o + 44];
        if ((sup === 0 || inText(sup)) && (ops === 0 || inText(ops)) && nm > 0 && (arr === 0 || arr > 0) && [1, 2, 4, 8, 16].includes(al) && size > 0) { const name = cstr(nm); if (name && ident.test(name) && validPropArray(arr, n)) { structs.set(rva, { kind: 'struct', name, sup, arr, n, size }); continue; } } }
      // FEnumParams: Outer, DisplayName, Name, CppType, Enumerators, u32 objflags, i16 n, u8 flags, u8 cppform
      { const nm = ptrAt(o + 16), cpp = ptrAt(o + 24), en = ptrAt(o + 32); const n = buf.readInt16LE(o + 44), form = buf[o + 47];
        if (nm > 0 && cpp > 0 && inData(en) && n > 0 && n < 4096 && form <= 2) { const name = cstr(nm), ct = cstr(cpp); if (name && ident.test(name) && ct) { const eo = P.rvaToOff(en); const first = cstr(ptrAt(eo)); if (first && /^[A-Za-z_][A-Za-z0-9_:]*$/.test(first)) { const vals = []; let ok = true; for (let i = 0; i < n; i++) { if (eo + i * 16 + 16 > buf.length) { ok = false; break; } const e = cstr(ptrAt(eo + i * 16)); if (!e) { ok = false; break; } vals.push([e, buf.readBigInt64LE(eo + i * 16 + 8)]); } if (ok) { enums.set(rva, { kind: 'enum', name, vals, form }); continue; } } } } }
      // FClassParams: NoRegister, Config, CppInfo, Deps, Funcs, Props, Ifaces, u32 bits, u32 flags
      { const cfg = ptrAt(o + 8), cpp = ptrAt(o + 16), deps = ptrAt(o + 24), fn = ptrAt(o + 32), arr = ptrAt(o + 40), ifc = ptrAt(o + 48); const bits = buf.readUInt32LE(o + 56);
        const nd = bits & 0xf, nf = (bits >>> 4) & 0x7ff, np = (bits >>> 15) & 0x7ff, ni = (bits >>> 26) & 0x3f;
        if (cfg >= 0 && inData(cpp) && (deps === 0 || inData(deps)) && (fn === 0 || inData(fn)) && (ifc === 0 || inData(ifc)) && (nf > 0) === (fn !== 0) && (ni > 0) === (ifc !== 0) && validPropArray(arr, np)) {
          // A real class table lists dependency constructors that are all code; fake matches are rejected here.
          let ok = nd > 0 && deps !== 0; if (ok) { const d = P.rvaToOff(deps); for (let i = 0; i < nd; i++) if (!inText(ptrAt(d + i * 8))) { ok = false; break; } }
          if (ok) classes.set(rva, { kind: 'class', fn0: q0, deps, nd, arr, n: np });
        } }
    }
  }

  // Z_Construct_* bodies -> params table via RIP-relative lea scan
  const paramsByRva = new Map([...structs, ...enums, ...classes]);
  const fnCache = new Map(), boundedFns = new Set(), unboundedFns = new Set();
  const leas = (fnRva, limit) => { const out = []; let o = P.rvaToOff(fnRva); if (o < 0) return out;
    if (buf[o] === 0xe9) { const t = fnRva + 5 + buf.readInt32LE(o + 1); o = P.rvaToOff(t); fnRva = t; if (o < 0) return out; }
    // Function end comes from the PE exception table (.pdata) when the function is listed there, so a body that ends
    // with a jump (or contains C3 CC inside an operand) never runs into the next function. Unlisted (leaf/thunk)
    // functions fall back to the C3 CC heuristic and are counted in the report.
    // A matched lea's rel32 bytes are skipped so a displacement containing C3 CC is not taken as the function end.
    const scan = (startRva, length, heuristicEnd) => { const so = P.rvaToOff(startRva); if (so < 0) return 0; let k = 0;
      for (; k < length; k++) { const p = so + k; if (p + 7 > buf.length) break; const b = buf[p]; if ((b === 0x48 || b === 0x4c) && buf[p + 1] === 0x8d && (buf[p + 2] & 0xc7) === 5) { if (k + 7 > length) break; out.push(startRva + k + 7 + buf.readInt32LE(p + 3)); k += 6; continue; } if (heuristicEnd && b === 0xc3 && k > 8 && buf[p + 1] === 0xcc) break; }
      return k; };
    const ranges = P.functionRanges(fnRva);
    if (!ranges) { unboundedFns.add(fnRva); scan(fnRva, limit, true); return out; }
    boundedFns.add(fnRva); let budget = limit;
    for (const [a, b] of ranges) { if (budget <= 0) break; budget -= scan(a, Math.min(budget, b - a), false); }
    return out; };
  const resolveFn = fnRva => { if (!fnRva) return null; if (fnCache.has(fnRva)) return fnCache.get(fnRva); let r = null; for (const t of leas(fnRva, 160)) { const p = paramsByRva.get(t); if (p) { r = p; break; } } fnCache.set(fnRva, r); return r; };

  // Class names are not in FClassParams: StaticClass body loads UTF-16 name followed by "/Script/<package>".
  let classNameFail = 0;
  for (const c of classes.values()) { const ls = leas(c.fn0, 400); let name = null, pkg = null; for (let i = 0; i < ls.length - 1; i++) { const a = wstr(ls[i]); const b = wstr(ls[i + 1]); if (a && ident.test(a) && b && b.startsWith('/Script/')) { name = a; pkg = b; break; } } c.name = name; c.pkg = pkg; if (!name) classNameFail++; }
  for (const [k, c] of classes) if (!c.name) classes.delete(k);
  for (const c of classes.values()) { c.superName = null; if (c.nd > 0 && c.deps) { const d = P.rvaToOff(c.deps); for (let i = 0; i < c.nd; i++) { const sup = resolveFn(ptrAt(d + i * 8)); if (sup?.kind === 'class' && sup !== c) { c.superName = sup.name; break; } } } }
  for (const s of structs.values()) { const sp = s.sup ? resolveFn(s.sup) : null; s.superName = sp?.kind === 'struct' ? sp.name : null; if (s.sup && !sp) s.superUnresolved = true; }

  // Property decoding mirrors UECodeGen ConstructFProperties: walked backwards, containers consume preceding entries.
  const stats = { unknownGen: {}, unresolvedStruct: 0, unresolvedEnum: 0 };
  const typeOf = (prva, consume) => {
    const o = P.rvaToOff(prva); const g = buf[o + 24] & 0x3f; const g6 = GEN[g];
    const f56 = ptrAt(o + 56);
    switch (g6) {
      case 'Byte': { if (f56) { const e = resolveFn(f56); if (e?.kind === 'enum') return { t: 'EnumProperty', inner: { t: 'ByteProperty' }, enumName: e.name }; stats.unresolvedEnum++; } return { t: 'ByteProperty' }; }
      case 'Int8': return { t: 'Int8Property' }; case 'Int16': return { t: 'Int16Property' }; case 'Int': return { t: 'IntProperty' }; case 'Int64': return { t: 'Int64Property' };
      case 'UInt16': return { t: 'UInt16Property' }; case 'UInt32': return { t: 'UInt32Property' }; case 'UInt64': return { t: 'UInt64Property' };
      case 'Float': return { t: 'FloatProperty' }; case 'Double': case 'LargeWorldCoordinatesReal': return { t: 'DoubleProperty' };
      case 'Bool': return { t: 'BoolProperty' };
      case 'Object': case 'Class': return { t: 'ObjectProperty' };
      case 'WeakObject': return { t: 'WeakObjectProperty' }; case 'LazyObject': return { t: 'LazyObjectProperty' };
      case 'SoftObject': case 'SoftClass': return { t: 'SoftObjectProperty' };
      case 'Interface': return { t: 'InterfaceProperty' }; case 'Name': return { t: 'NameProperty' }; case 'Str': return { t: 'StrProperty' }; case 'Text': return { t: 'TextProperty' };
      case 'FieldPath': return { t: 'FieldPathProperty' };
      case 'Delegate': return { t: 'DelegateProperty' };
      case 'InlineMulticastDelegate': return { t: 'MulticastInlineDelegateProperty' };
      case 'SparseMulticastDelegate': return { t: 'MulticastDelegateProperty' };
      case 'Struct': { const s = resolveFn(f56); if (s?.kind === 'struct') return { t: 'StructProperty', structName: s.name }; stats.unresolvedStruct++; return { t: 'StructProperty', structName: null }; }
      case 'Enum': { const inner = consume(); const e = resolveFn(f56); if (!e) stats.unresolvedEnum++; return { t: 'EnumProperty', inner, enumName: e?.name ?? null }; }
      case 'Array': return { t: 'ArrayProperty', inner: consume() };
      case 'Set': return { t: 'SetProperty', inner: consume() };
      case 'Optional': return { t: 'OptionalProperty', inner: consume() };
      case 'Map': { const key = consume(); const val = consume(); return { t: 'MapProperty', inner: key, value: val }; }
      default: stats.unknownGen[g] = (stats.unknownGen[g] ?? 0) + 1; return { t: 'Unknown' };
    }
  };
  const decodeProps = (arr, n) => {
    if (!n) return []; const ao = P.rvaToOff(arr); const list = []; for (let i = 0; i < n; i++) list.push(ptrAt(ao + i * 8));
    let idx = n; const top = [];
    const consumeType = () => { if (idx <= 0) throw fail('STATIC_MAPPING_PROPERTY_LAYOUT', '컨테이너 속성의 내부 타입 항목이 부족합니다.'); const prva = list[--idx]; return typeOf(prva, consumeType); };
    while (idx > 0) { const prva = list[--idx]; const o = P.rvaToOff(prva); const name = cstr(ptrAt(o)); const dim = buf.readUInt16LE(o + 48); top.unshift({ name, dim: dim || 1, type: typeOf(prva, consumeType) }); }
    return top;
  };

  const schema = { enums: [], structs: [] };
  const seenEnum = new Set();
  for (const e of enums.values()) { if (seenEnum.has(e.name)) continue; seenEnum.add(e.name);
    let max = -1n; for (const [, v] of e.vals) if (v > max) max = v;
    const strip = n => n.includes('::') ? n.slice(n.lastIndexOf('::') + 2) : n; const vals = e.vals.map(([n, v]) => [strip(n), v]);
    if (!vals.some(([n]) => n.endsWith('_MAX'))) vals.push([e.name + '_MAX', max + 1n]);
    schema.enums.push({ name: e.name, vals }); }
  // Prefer the entry whose super resolved when a name appears more than once (fake tables cut the chain).
  const all = [...structs.values(), ...classes.values()]; const better = new Map();
  for (const x of all) { const p = better.get(x.name); if (!p || (!p.superName && x.superName)) better.set(x.name, x); }
  for (const s of better.values()) schema.structs.push({ name: s.name, superName: s.superName ?? null, props: decodeProps(s.arr, s.n), kind: s.kind });

  if (!structs.size || !classes.size || !enums.size) throw fail('STATIC_MAPPING_TABLES_NOT_FOUND', `지원하는 리플렉션 표를 찾지 못했습니다(구조체 ${structs.size}·클래스 ${classes.size}·열거형 ${enums.size}). UE5 x64 배치가 아니거나 다른 배치일 수 있습니다.`);
  const brief = s => s && ({ name: s.name, super: s.superName, props: s.props.map(p => p.name + ':' + p.type.t + (p.type.structName ? '<' + p.type.structName + '>' : '') + (p.type.enumName ? '<' + p.type.enumName + '>' : '') + (p.type.inner ? '[' + p.type.inner.t + (p.type.inner.structName ? '<' + p.type.inner.structName + '>' : '') + ']' : '') + (p.dim > 1 ? 'x' + p.dim : '')) });
  const pick = n => schema.structs.find(s => s.name === n);
  const warnings = [];
  if (!P.functionTableEntries) warnings.push('FUNCTION_BOUNDS_UNAVAILABLE');
  if (Object.keys(stats.unknownGen).length) warnings.push('UNKNOWN_PROPERTY_TYPES');
  if (stats.unresolvedStruct) warnings.push('UNRESOLVED_STRUCT_REFERENCES');
  if (stats.unresolvedEnum) warnings.push('UNRESOLVED_ENUM_REFERENCES');
  if (classNameFail) warnings.push('CLASS_NAMES_UNRESOLVED');
  const report = {
    counts: { structParams: structs.size, classParams: classes.size, enumParams: enums.size, classNameFail, outStructs: schema.structs.length, outEnums: schema.enums.length },
    stats, warnings, dups: all.length - better.size,
    functionBounds: { tableEntries: P.functionTableEntries, chainedChunks: P.chainedEntries(), scannedWithBounds: boundedFns.size, scannedWithHeuristic: unboundedFns.size },
    classesNoSuper: [...better.values()].filter(c => c.kind === 'class' && !c.superName).map(c => c.name).slice(0, 40),
    structsSuperUnresolved: [...structs.values()].filter(s => s.superUnresolved).map(s => s.name).slice(0, 40),
    samples: ['SkeletalMesh', 'SkinnedAsset', 'StreamableRenderAsset', 'Object', 'SkeletalMaterial', 'Vector', 'BoxSphereBounds', 'Skeleton'].map(n => brief(pick(n))).filter(Boolean)
  };
  return { schema, report };
}

// usmap version 4 (ExplicitEnumValues), no engine versioning, no compression.
export function serializeUsmap(schema) {
  const T = USMAP_PROPERTY_TYPES;
  const names = [], nameIdx = new Map(); const N = s => { if (s == null) return -1; if (!nameIdx.has(s)) { nameIdx.set(s, names.length); names.push(s); } return nameIdx.get(s); };
  const chunks = []; const w = { u8: v => { const b = Buffer.alloc(1); b.writeUInt8(v); chunks.push(b); }, u16: v => { const b = Buffer.alloc(2); b.writeUInt16LE(v); chunks.push(b); }, i32: v => { const b = Buffer.alloc(4); b.writeInt32LE(v); chunks.push(b); }, u32: v => { const b = Buffer.alloc(4); b.writeUInt32LE(v); chunks.push(b); }, u64: v => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt.asUintN(64, v)); chunks.push(b); } };
  const body = []; const push = f => body.push(f);
  const writeType = t => { push(() => w.u8(T[t.t] ?? 0xff)); if (t.t === 'EnumProperty') { writeType(t.inner); push(() => w.i32(N(t.enumName))); } else if (t.t === 'StructProperty') { push(() => w.i32(N(t.structName))); } else if (['ArrayProperty', 'SetProperty', 'OptionalProperty'].includes(t.t)) writeType(t.inner); else if (t.t === 'MapProperty') { writeType(t.inner); writeType(t.value); } };
  push(() => w.u32(schema.enums.length));
  for (const e of schema.enums) { push(() => w.i32(N(e.name))); push(() => w.u16(e.vals.length)); for (const [n, v] of e.vals) { push(() => w.u64(v)); push(() => w.i32(N(n))); } }
  push(() => w.u32(schema.structs.length));
  for (const s of schema.structs) { const total = s.props.reduce((a, p) => a + p.dim, 0); push(() => w.i32(N(s.name))); push(() => w.i32(N(s.superName))); push(() => w.u16(total)); push(() => w.u16(s.props.length)); let index = 0; for (const p of s.props) { const i = index; push(() => w.u16(i)); push(() => w.u8(p.dim)); push(() => w.i32(N(p.name))); writeType(p.type); index += p.dim; } }
  // Names are collected while the body is evaluated, then written before it.
  for (const f of body) f(); const bodyBuf = Buffer.concat(chunks); chunks.length = 0;
  w.u32(names.length); for (const n of names) { const b = Buffer.from(n, 'utf8'); w.u16(b.length); chunks.push(b); }
  const data = Buffer.concat([...chunks, bodyBuf]);
  const hdr = Buffer.alloc(2 + 1 + 4 + 1 + 4 + 4); hdr.writeUInt16LE(0x30C4, 0); hdr.writeUInt8(4, 2); hdr.writeInt32LE(0, 3); hdr.writeUInt8(0, 7); hdr.writeUInt32LE(data.length, 8); hdr.writeUInt32LE(data.length, 12);
  return { bytes: Buffer.concat([hdr, data]), names: names.length };
}

export function outputName(exePath, sha256) {
  const base = path.basename(exePath).replace(/\.exe$/i, '').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 64) || 'executable';
  return `static-${base}-${sha256.slice(0, 12)}.usmap`;
}

export function generateStaticUsmap({ exePath, outDir }) {
  const started = Date.now();
  const resolved = path.resolve(exePath);
  if (!/\.exe$/i.test(resolved)) throw fail('STATIC_MAPPING_NOT_PE', '게임 실행 파일(.exe)을 선택하세요.');
  const buf = fs.readFileSync(resolved);
  const exeSha256 = crypto.createHash('sha256').update(buf).digest('hex');
  const { schema, report } = analyzeExecutable(buf);
  const { bytes, names } = serializeUsmap(schema);
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, outputName(resolved, exeSha256));
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, bytes); fs.renameSync(tmp, file);
  const usmapSha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  const full = { generator: STATIC_USMAP_GENERATOR, exe: resolved, exeBytes: buf.length, exeSha256, file, usmapBytes: bytes.length, usmapSha256, names, seconds: Math.round((Date.now() - started) / 100) / 10, ...report };
  const reportFile = file.replace(/\.usmap$/, '.report.json');
  fs.writeFileSync(reportFile, JSON.stringify(full, (k, v) => typeof v === 'bigint' ? v.toString() : v, 1));
  return { ...full, reportFile };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const arg = name => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
  const exePath = arg('--exe'), outDir = arg('--out-dir');
  try {
    if (!exePath || !outDir) throw fail('STATIC_MAPPING_USAGE', 'usage: node tools/unreal-static-usmap.mjs --exe <game.exe> --out-dir <dir>');
    const r = generateStaticUsmap({ exePath, outDir });
    console.log(JSON.stringify({ status: 'completed', file: r.file, reportFile: r.reportFile, exeSha256: r.exeSha256, usmapSha256: r.usmapSha256, counts: r.counts, warnings: r.warnings, seconds: r.seconds }));
  } catch (error) {
    console.log(JSON.stringify({ status: 'failed', code: error.code ?? 'STATIC_MAPPING_FAILED', message: error.message }));
    process.exitCode = 1;
  }
}
