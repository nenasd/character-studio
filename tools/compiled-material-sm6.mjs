// UE5 Shader Model 6 shared-library evidence -> viewer runtime base colour program (runtime surface v2).
// Source of truth: the material's own cooked DXIL base-pass shaders. Steps:
//  1. every non-Nanite TBasePassPS* shader with the deferred six-target output set is translated (GBufferC = SV_Target3.xyz);
//  2. leaves are resolved from cooked data only: Material buffer -> evaluated preshaders, Material textures ->
//     the slot's exported texture of the same parameter, MaterialCollection buffers -> the collection asset whose
//     StateId matches the material's reference, interpolants -> mesh UV sets / vertex colour;
//  3. all base-pass candidates must give the same resolved program (permutation agreement).
// Any unresolved leaf, opcode or disagreement throws; the caller keeps the static material unchanged.
import fs from 'node:fs';
import pngjs from 'pngjs';
import { parseDxil, dxilProgram } from './dxil-program.mjs';
import { PRESHADER_TABLES, detectPreshaderTable } from './preshader-tables.mjs';
import { engineAdapter, evaluate } from './sm6-engine-adapter.mjs';
export const SM6_LAYOUT = 'UE5-SM6-shared-library';
const FAIL = m => { throw Error(m); };

// Preshader opcodes per engine version, from the engine's own declaration (UE 5.3.0-release
// Engine/Source/Runtime/Engine/Public/Shader/Preshader.h, EPreshaderOpcode; supplied by the user) and confirmed against
// AION2 data (36 ComponentSwizzle with a count + four index payload, 37 AppendVector). Only opcodes whose semantics
// are unambiguous for float vectors are evaluated; anything else leaves that field unresolved.
export const PRESHADER_OPCODES = { '5.3': PRESHADER_TABLES['5.3'] };
const UNARY_OPS = { Sin: Math.sin, Cos: Math.cos, Tan: Math.tan, Asin: Math.asin, Acos: Math.acos, Atan: Math.atan, Sqrt: Math.sqrt, Rcp: x => 1 / x, Saturate: x => Math.min(1, Math.max(0, x)), Abs: Math.abs, Floor: Math.floor, Ceil: Math.ceil, Trunc: Math.trunc, Sign: Math.sign, Frac: x => x - Math.floor(x), Log2: Math.log2, Log10: Math.log10, Neg: x => -x, Exp: Math.exp, Exp2: x => 2 ** x, Log: Math.log };
const BINARY_OPS = { Add: (a, b) => a + b, Sub: (a, b) => a - b, Mul: (a, b) => a * b, Div: (a, b) => a / b, Min: Math.min, Max: Math.max, Atan2: Math.atan2 };
export function evaluatePreshaders(uniforms, slot, engine, liveVectors = []) {
  const names = PRESHADER_OPCODES[engine] ?? FAIL('preshader-engine-table-unknown:' + engine);
  // The engine version picks the table; the cooked bytes must not contradict it.
  const detected = detectPreshaderTable(uniforms); if (detected.table && detected.table !== engine) FAIL('preshader-table-contradicts-engine:' + detected.table);
  const raw = uniforms.preshaderData; const data = typeof raw === 'string' ? Buffer.from(raw, 'base64') : Buffer.from(raw ?? []);
  const numeric = uniforms.numeric ?? [], fields = uniforms.fields ?? [], buffer = new Map(), unresolved = [], direct = new Map();
  const value = i => { const info = numeric[i] ?? FAIL('preshader-parameter-index'); const name = info.ParameterInfo?.Name; if ((info.ParameterInfo?.Association ?? 'GlobalParameter') !== 'GlobalParameter') FAIL('preshader-layered-parameter');
    const declared = (slot?.materialState?.parameters ?? []).filter(p => p.name === name && (p.association ?? 'GlobalParameter') === 'GlobalParameter');
    const depth = Math.min(...declared.map(p => p.depth ?? 0)), nearest = declared.filter(p => (p.depth ?? 0) === depth);
    if (nearest.length > 1 && new Set(nearest.map(p => JSON.stringify(p.value))).size > 1) FAIL('preshader-parameter-ambiguous:' + name);
    let v = nearest.length ? nearest[0].value : info.Value; const scalar = info.ParameterType === 'Scalar'; if (v && typeof v === 'object' && !Array.isArray(v)) v = [v.R, v.G, v.B, v.A];
    if (typeof v === 'number') v = [v, v, v, v]; if (!Array.isArray(v) || v.length !== 4 || !v.every(Number.isFinite)) FAIL('preshader-parameter-value:' + name); return { v, w: scalar ? 1 : 4 }; };
  const lane = (x, i) => x.w === 1 ? x.v[0] : x.v[i];
  // Lane provenance for parameter values that pass through unchanged.
  const source = (x, i) => x.s ? (x.w === 1 ? x.s[0] : x.s[i]) : null;
  for (const h of uniforms.preshaders ?? []) {
    try { const f = fields[h.FieldIndex] ?? FAIL('preshader-field'); if (h.NumFields !== 1) FAIL('preshader-multi-field');
      let p = h.OpcodeOffset; const end = p + h.OpcodeSize, st = [], pop = () => st.length ? st.pop() : FAIL('preshader-stack'); if (end > data.length) FAIL('preshader-bounds');
      while (p < end) { const name = names[data[p++]] ?? FAIL('preshader-opcode-range');
        if (name === 'Nop') continue; if (name === 'ConstantZero') { st.push({ v: [0, 0, 0, 0], w: 1 }); continue; }
        if (name === 'Constant') { const t = data[p++]; if (!(t >= 1 && t <= 4) || p + 4 * t > end) FAIL('preshader-constant'); const v = Array.from({ length: t }, (_, i) => data.readFloatLE(p + 4 * i)); p += 4 * t; st.push({ v: [...v, 0, 0, 0].slice(0, 4), w: t }); continue; }
        if (name === 'Parameter') {
          if (p + 2 > end) FAIL('preshader-bounds');
          const index = data.readUInt16LE(p), info = numeric[index], x = value(index), parameter = info?.ParameterInfo?.Name;
          if (parameter && x.w === 1) x.s = Array(4).fill(parameter);
          else if (liveVectors.includes(parameter)) x.s = [...'RGBA'].map(channel => parameter + '_' + channel);
          st.push(x); p += 2; continue;
        }
        if (BINARY_OPS[name]) { const b = pop(), a = pop(), w = Math.max(a.w, b.w); st.push({ v: [0, 1, 2, 3].map(i => BINARY_OPS[name](lane(a, i), lane(b, i))), w }); continue; }
        if (UNARY_OPS[name]) { const a = pop(); st.push({ v: a.v.map(UNARY_OPS[name]), w: a.w }); continue; }
        if (name === 'Clamp') { const hi = pop(), lo = pop(), a = pop(); st.push({ v: [0, 1, 2, 3].map(i => Math.min(lane(hi, i), Math.max(lane(lo, i), lane(a, i)))), w: a.w }); continue; }
        // Length / Normalize over the value's own components (a zero vector gives a non-finite value and fails).
        if (name === 'Length' || name === 'Normalize') { const a = pop(); let d = 0; for (let i = 0; i < a.w; i++) d += a.v[i] ** 2; const l = Math.sqrt(d);
          st.push(name === 'Length' ? { v: [l, l, l, l], w: 1 } : { v: a.v.map((x, i) => i < a.w ? x / l : 0), w: a.w }); continue; }
        if (name === 'Dot') { const b = pop(), a = pop(), w = Math.max(a.w, b.w); let d = 0; for (let i = 0; i < w; i++) d += lane(a, i) * lane(b, i); st.push({ v: [d, d, d, d], w: 1 }); continue; }
        if (name === 'ComponentSwizzle') { if (p + 5 > end) FAIL('preshader-bounds'); const n = data[p], idx = [...data.subarray(p + 1, p + 5)]; p += 5; if (n < 1 || n > 4 || idx.slice(0, n).some(i => i > 3) || idx.slice(n).some(i => i !== 255)) FAIL('preshader-swizzle'); const a = pop(); st.push({ v: [...idx.slice(0, n).map(i => lane(a, i)), 0, 0, 0].slice(0, 4), w: n, s: [...idx.slice(0, n).map(i => source(a, i)), null, null, null].slice(0, 4) }); continue; }
        if (name === 'AppendVector') { const b = pop(), a = pop(); if (a.w + b.w > 4) FAIL('preshader-append-width'); st.push({ v: [...a.v.slice(0, a.w), ...b.v.slice(0, b.w), 0, 0, 0, 0].slice(0, 4), w: a.w + b.w, s: [...Array.from({ length: a.w }, (_, i) => source(a, i)), ...Array.from({ length: b.w }, (_, i) => source(b, i)), null, null, null, null].slice(0, 4) }); continue; }
        FAIL('preshader-opcode-unsupported:' + name); }
      if (st.length !== 1) FAIL('preshader-stack-result');
      const n = { Float1: 1, Float2: 2, Float3: 3, Float4: 4 }[f.Type] ?? FAIL('preshader-field-type');
      for (let k = 0; k < n; k++) { const x = lane(st[0], f.ComponentIndex + k); if (!Number.isFinite(x)) FAIL('preshader-nonfinite'); buffer.set((f.BufferOffset + k) * 4, x); }
      for (let k = 0; k < n; k++) { const src = source(st[0], f.ComponentIndex + k); if (src) direct.set((f.BufferOffset + k) * 4, src); }
    } catch (error) { unresolved.push({ field: h.FieldIndex, code: error.message }); }
  }
  // direct: byte offset -> parameter name or named vector component.
  return { buffer, unresolved, direct };
}

// Collection uniform data: scalars packed four per float4 in declaration order, then one float4 per vector.
export function collectionValues(uniforms, index) {
  const id = (uniforms.parameterCollections ?? [])[index] ?? FAIL('collection-reference-missing');
  const want = String(id).replace(/[^0-9A-F]/gi, '').toUpperCase();
  const match = (uniforms.collections ?? []).filter(c => String((c.collection?.properties ?? []).find(p => p.Name === 'StateId')?.Tag ?? '').replace(/[^0-9A-F]/gi, '').toUpperCase() === want);
  if (match.length !== 1) FAIL('collection-state-id-unmatched');
  const props = match[0].collection.properties, get = n => props.find(p => p.Name === n)?.Tag ?? [];
  const scalars = get('ScalarParameters').map(s => s.DefaultValue), vectors = get('VectorParameters').map(v => [v.DefaultValue?.R, v.DefaultValue?.G, v.DefaultValue?.B, v.DefaultValue?.A]);
  if (!scalars.every(Number.isFinite) || !vectors.every(v => v.every(Number.isFinite))) FAIL('collection-default-invalid');
  const values = new Map(); scalars.forEach((v, i) => values.set(i * 4, v)); const base = Math.ceil(scalars.length / 4) * 16;
  vectors.forEach((v, i) => v.forEach((x, k) => values.set(base + i * 16 + k * 4, x)));
  return { values, path: match[0].collection.path, names: { scalars: get('ScalarParameters').map(s => s.ParameterName), vectors: get('VectorParameters').map(v => v.ParameterName) } };
}

// Engine world axes -> viewer (glTF) axes. The worker writes positions and normals with CUE4Parse `Gltf.SwapYZ`
// (glTF = (UE.X, UE.Z, UE.Y), a reflection) and TANGENT.w with the UE TangentZ.W sign (GltfTangent, 2026-11-06), so the
// engine-space component k of a viewer world vector is its viewer component ENGINE_AXES[k]; the stored sign is used as is.
// Only directions are adapted (units do not matter).
export const ENGINE_AXES = 'xzy';
// Engine length units per glTF unit: the writer stores positions * UnitScale (0.01, CUE4Parse-Conversion Gltf.cs), so 1 m = 100 UE units.
export const ENGINE_UNITS_PER_GLTF_UNIT = 100;
const RUNTIME_SAMPLERS_V2 = 12; // src/core/runtime-surface-program.js LIMITS[2].samplers
const FRAME_OPS = new Set(['camera-vector', 'light-vector', 'facing-sign', 'world-normal', 'world-tangent', 'tangent-sign', 'object-offset', 'object-center-offset']);
const RUNTIME_OPS = new Set(['add', 'subtract', 'multiply', 'divide', 'minimum', 'maximum', 'absolute', 'sqrt', 'rsqrt', 'log2', 'exp2', 'frac', 'floor', 'ceil', 'round', 'truncate', 'sin', 'cos', 'saturate', 'compare', 'select']);
// Resolve one translated program into runtime nodes. `attributes` lists the mesh's glTF attributes.
// ---- interpolants computed by the vertex shader ----------------------------------------------------------------
// A pixel input is either a mesh attribute passed through by the vertex shader or a value the vertex shader computes
// (e.g. a customized UV slot). With the pass's vertex shader in the snapshot (`vertexShaders`, worker v34+):
//   * an output that is exactly one vertex input lane is a pass-through: the existing mesh rules apply to it, and the
//     vertex input lane is thereby tied to that mesh value (ATTRIBUTE lane == what the pixel shader's COLOR0/TEXCOORD reads);
//   * any other output is translated; its vertex input lanes must be tied as above, Material constants are evaluated,
//     and the expression is folded. A constant result is used directly; otherwise it becomes a vertex-stage program
//     the viewer evaluates per vertex and interpolates (as the engine does).
const VERTEX_PASS = [[/^FDepthOnlyPS/, /^TDepthOnlyVS/], [/^TBasePassPS/, /^TBasePassVS/]];
function vertexInterpolants(snapshot, shader, parsedPixel, material) {
  const pair = VERTEX_PASS.find(([p]) => p.test(shader.type)); if (!pair) return null;
  const wanted = new Set(parsedPixel.inputs.filter(i => !/^SV_/.test(i.semantic)).flatMap(i => (i.indices ?? [i.index]).map(x => i.semantic + x)));
  const matches = (snapshot.vertexShaders ?? []).filter(v => pair[1].test(v.type) && v.vertexFactory === shader.vertexFactory).map(v => ({ v, parsed: parseDxil(v.assembly) }))
    .filter(x => { const have = new Set(x.parsed.outputs.flatMap(o => (o.indices ?? [o.index]).map(i => o.semantic + i))); return [...wanted].every(k => have.has(k)); });
  if (!matches.length) return null; if (new Set(matches.map(x => x.v.sha256)).size !== 1) FAIL('vertex-shader-ambiguous');
  const { v, parsed } = matches[0], cache = new Map(), programs = [];
  const translate = key => { if (!cache.has(key)) { try { const p = dxilProgram(parsed, { outputs: [key] }); cache.set(key, { p, root: p.roots[key] }); } catch (error) { cache.set(key, { error: error.message }); } } return cache.get(key); };
  const lane = (semantic, index, component) => `${semantic}${index}.${'xyzw'[component]}`;
  // Vertex input lanes tied to mesh values through pass-through outputs with a known pixel-side meaning.
  const tied = new Map();
  const tie = (semantic, index, component, meaning) => { const t = translate(lane(semantic, index, component)); const n = t.p?.nodes[t.root]; if (n?.op === 'input') tied.set(lane(n.semantic, n.index, n.component), meaning); };
  for (let c = 0; c < 4; c++) tie('COLOR', 0, c, { op: 'vertex-color', component: c });
  function fold(nodes) { // exact simplification: constant subtrees, x*0, x*1, x+0
    const out = [], map = new Map(), isC = (i, v) => out[i].op === 'constant' && (v === undefined || out[i].value === v), push = n => out.push(n) - 1;
    nodes.forEach((n, i) => { let r;
      if (n.op === 'constant' || n.op === 'vertex-color' || n.op === 'vertex-input') r = push(n);
      else { const a = n.a !== undefined ? map.get(n.a) : undefined, b = n.b !== undefined ? map.get(n.b) : undefined, c = n.condition !== undefined ? map.get(n.condition) : undefined;
        if (n.op === 'multiply' && (isC(a, 0) || isC(b, 0))) r = push({ op: 'constant', value: 0 });
        else if (n.op === 'multiply' && isC(a, 1)) r = b; else if (n.op === 'multiply' && isC(b, 1)) r = a;
        else if (n.op === 'add' && isC(a, 0)) r = b; else if (n.op === 'add' && isC(b, 0)) r = a;
        else if (n.op === 'select' && isC(c)) r = out[c].value !== 0 ? a : b;
        else if ([a, b, c].filter(x => x !== undefined).every(x => isC(x))) { const local = [...[a, b, c].map(x => x === undefined ? null : out[x])]; const tmp = []; const id = x => x === undefined ? undefined : tmp.push(out[x]) - 1; const node = { op: n.op }; if (a !== undefined) node.a = id(a); if (b !== undefined) node.b = id(b); if (c !== undefined) node.condition = id(c); if (n.operator) node.operator = n.operator; tmp.push(node); const value = evaluate(tmp, tmp.length - 1, () => FAIL('vertex-fold-leaf')); if (!Number.isFinite(value)) FAIL('vertex-fold-nonfinite'); r = push({ op: 'constant', value }); void local; }
        else { const node = { op: n.op }; if (a !== undefined) node.a = a; if (b !== undefined) node.b = b; if (c !== undefined) node.condition = c; if (n.operator) node.operator = n.operator; r = push(node); } }
      map.set(i, r); });
    return { out, map };
  }
  // Returns 'mesh' (pass-through), {node} for a computed value, or null when this shader gives no answer.
  function source(n) {
    const t = translate(lane(n.semantic, n.index, n.component)); if (t.error) return { error: t.error };
    const N = t.p.nodes; if (N[t.root].op === 'input') return 'mesh';
    const order = [], seen = new Set(); const walk = i => { if (seen.has(i)) return; seen.add(i); const x = N[i]; for (const k of ['a', 'b', 'condition']) if (x[k] !== undefined) walk(x[k]); order.push(i); }; walk(t.root);
    const index = new Map(), nodes = [];
    for (const i of order) { const x = N[i]; let node;
      if (x.op === 'constant') node = { op: 'constant', value: x.value };
      else if (x.op === 'material') { const value = material.get(x.offset); if (!Number.isFinite(value)) return { error: 'vertex-material-offset-unresolved:' + x.offset }; node = { op: 'constant', value }; }
      else if (x.op === 'input') { const key = lane(x.semantic, x.index, x.component), m = tied.get(key); node = m ? { ...m } : { op: 'vertex-input', lane: key }; } // untied lanes may still fold away
      else if (x.op === 'engine' || x.op === 'engineFlag' || x.op === 'sample') return { error: 'vertex-leaf-unsupported:' + x.op };
      else { if (!RUNTIME_OPS.has(x.op)) return { error: 'vertex-op-unsupported:' + x.op }; node = { op: x.op }; for (const k of ['a', 'b', 'condition']) if (x[k] !== undefined) node[k] = index.get(x[k]); if (x.operator) node.operator = x.operator; }
      index.set(i, nodes.push(node) - 1); }
    const folded = fold(nodes), root = folded.map.get(index.get(t.root)), r = folded.out[root];
    if (r.op === 'constant') return { node: { op: 'constant', value: r.value }, constant: true };
    // Keep only the nodes the root needs.
    const keep = [], remap = new Map(); const need = i => { if (remap.has(i)) return remap.get(i); const x = folded.out[i], node = { ...x }; for (const k of ['a', 'b', 'condition']) if (x[k] !== undefined) node[k] = need(x[k]); const id = keep.push(node) - 1; remap.set(i, id); return id; };
    const output = need(root); const untied = keep.find(x => x.op === 'vertex-input'); if (untied) return { error: 'vertex-input-untied:' + untied.lane }; const program = { nodes: keep, output }; let at = programs.findIndex(p => JSON.stringify(p) === JSON.stringify(program)); if (at < 0) at = programs.push(program) - 1;
    return { node: { op: 'vertex-value', index: at } };
  }
  return { source, programs, proof: () => ({ sha256: v.sha256, type: v.type, vertexFactory: v.vertexFactory, tiedInputs: [...tied.keys()] }) };
}

// A value that is a polynomial (add, subtract, multiply) of cooked Material constants and other nodes taken as unknowns,
// whose unknown terms all cancel: its constant, else null. Example (AION2 face eyebrow array): s0 = 12*r + 0*(1-r) with
// r = round(uv.x), slice = (12 - s0) * 1 + s0 = 12 for every r. Live parameters and non-finite values give null.
export function constantPolynomial(nodes, root, material, live, limit = 256) {
  const memo = new Map();
  const add = (p, q, sign) => { const r = new Map(p); for (const [k, c] of q) { const v = (r.get(k) ?? 0) + sign * c; if (v === 0) r.delete(k); else r.set(k, v); } return r; };
  const mul = (p, q) => { const r = new Map(); for (const [a, x] of p) for (const [b, y] of q) { const k = [a, b].filter(Boolean).join('*').split('*').filter(Boolean).map(Number).sort((m, n) => m - n).join('*');
    const v = (r.get(k) ?? 0) + x * y; if (v === 0) r.delete(k); else r.set(k, v); if (r.size > limit) throw Error('size'); } return r; };
  const go = i => { if (memo.has(i)) return memo.get(i); const n = nodes[i]; let p;
    if (n.op === 'constant') p = new Map(n.value === 0 ? [] : [['', n.value]]);
    else if (n.op === 'material') { if (live.has(n.offset)) throw Error('live'); const v = material.get(n.offset); if (!Number.isFinite(v)) throw Error('unresolved'); p = new Map(v === 0 ? [] : [['', v]]); }
    else if (n.op === 'add' || n.op === 'subtract') p = add(go(n.a), go(n.b), n.op === 'add' ? 1 : -1);
    else if (n.op === 'multiply') p = mul(go(n.a), go(n.b));
    else p = new Map([[String(i), 1]]);
    memo.set(i, p); return p; };
  try { const p = go(root); if ([...p.keys()].some(k => k !== '')) return null; const v = p.get('') ?? 0; return Number.isFinite(v) ? v : null; } catch { return null; }
}

// Every texel identical: its RGBA bytes, else null (cached per file; PNG decoding as exported by the worker).
const solidCache = new Map();
export function solidTexel(file) {
  if (solidCache.has(file)) return solidCache.get(file); let result = null;
  try { const { data } = pngjs.PNG.sync.read(fs.readFileSync(file)); result = [data[0], data[1], data[2], data[3]];
    for (let i = 4; i < data.length; i += 4) if (data[i] !== result[0] || data[i + 1] !== result[1] || data[i + 2] !== result[2] || data[i + 3] !== result[3]) { result = null; break; } }
  catch { result = null; }
  solidCache.set(file, result); return result;
}
// UV set a shader reads -> UV set of the mesh. A mesh with fewer UV sets than the material reads is drawn by the engine's
// vertex factory with its last UV stream repeated in the missing slots (UE GPUSkinVertexFactory / LocalVertexFactory:
// after the mesh's TextureCoordinates, the remaining texcoord attributes take TextureCoordinates[Num - 1];
// reports/unified-import/README.md 2026-11-17). Mesh UV sets must run 0..n-1 without gaps; anything else fails.
export function meshUvSet(set, attributes, fallbacks = null) {
  if (attributes.includes('TEXCOORD_' + set)) return set;
  let count = 0; while (attributes.includes('TEXCOORD_' + count)) count++;
  if (!count || set < count || attributes.some(a => /^TEXCOORD_\d+$/.test(a) && +a.slice(9) >= count)) FAIL('mesh-uv-set-missing:' + set);
  fallbacks?.add(set + '->' + (count - 1));
  return count - 1;
}
const srgbToLinear = c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;

function resolve(prog, outputs, { material, collections, textures, attributes, vertex, live = new Map() }) {
  const nodes = [], ids = new Map(), samplerOf = new Map(), samplers = [], solids = new Set(), uvFallbacks = new Set(), adapter = engineAdapter(prog), computed = [];
  const emit = node => { const key = JSON.stringify(node); if (ids.has(key)) return ids.get(key); nodes.push(node); ids.set(key, nodes.length - 1); return nodes.length - 1; };
  const memo = new Map();
  function visit(i) {
    if (memo.has(i)) return memo.get(i); const n = prog.nodes[i]; let out;
    const idiom = adapter.match(i); if (idiom) { memo.set(i, out = emit(idiom)); return out; }
    // Screen-pass switches held off: nodes they decide become constants, selects keep only the surface arm.
    const folded = adapter.fold(i); if (folded !== null) { if (!Number.isFinite(folded)) FAIL('fold-nonfinite'); memo.set(i, out = emit({ op: 'constant', value: folded })); return out; }
    if (n.op === 'select') { const c = adapter.fold(n.condition); if (c !== null) { memo.set(i, out = visit(c !== 0 ? n.a : n.b)); return out; } }
    switch (n.op) {
      case 'constant': out = emit({ op: 'constant', value: n.value }); break;
      case 'material': { const v = material.get(n.offset); if (!Number.isFinite(v)) FAIL('material-offset-unresolved:' + n.offset);
        // A live slot (a scalar parameter stored unchanged) stays a named runtime parameter with its cooked value as default.
        out = emit(live.has(n.offset) ? { op: 'parameter', name: live.get(n.offset), value: v } : { op: 'constant', value: v }); break; }
      case 'engineFlag': FAIL('engine-flag-unsupported:' + n.buffer + '.' + n.member + '&' + n.mask);
      case 'engine': { const m = /^MaterialCollection(\d+)$/.exec(n.buffer); if (!m) { const direct = adapter.leaf(n); if (!direct) FAIL('engine-value-unsupported:' + n.buffer + '.' + n.member + '+' + n.at); out = emit(direct); break; }
        const offset = Number(/\+(\d+)$/.exec(n.member)?.[1] ?? 0) + n.at; const v = collections(+m[1]).values.get(offset); if (!Number.isFinite(v)) FAIL('collection-offset-unresolved:' + offset); out = emit({ op: 'constant', value: v }); break; }
      case 'input': {
        // The pass's vertex shader decides first: computed interpolants never fall through to the mesh rules.
        if (vertex && !/^SV_/.test(n.semantic) && !/^TEXCOORD1[01]/.test(n.semantic)) { const src = vertex.source(n);
          if (src?.error) FAIL('vertex-interpolant-unresolved:' + n.semantic + n.index + '.' + 'xyzw'[n.component] + ':' + src.error);
          if (src && src !== 'mesh') { computed.push(n.semantic + n.index + '.' + 'xyzw'[n.component] + (src.constant ? '=' + src.node.value : '=vertex-stage')); out = emit(src.node); break; } }
        if (n.semantic === 'TEXCOORD' && n.index <= 1) { const set = n.index * 2 + (n.component >= 2 ? 1 : 0); out = emit({ op: 'uv', channel: meshUvSet(set, attributes, uvFallbacks), component: n.component % 2 }); break; }
        if (n.semantic === 'COLOR' && n.index === 0) { if (!attributes.includes('COLOR_0')) FAIL('mesh-vertex-color-missing'); out = emit({ op: 'vertex-color', component: n.component }); break; }
        { const direct = adapter.leaf(n); if (direct) { out = emit(direct); break; } }
        FAIL('input-unsupported:' + n.semantic + n.index);
      }
      case 'sample': { if (n.bias !== undefined || n.level !== undefined) {/* mip selection is not reproduced (viewer default filtering) */}
        let resource = n.resource;
        if (n.slice !== undefined) {
          const slice = prog.nodes[n.slice];
          let layer;
          if (slice.op === 'material') { if (live.has(slice.offset)) FAIL('dxil-texture-array-slice-dynamic:' + resource); layer = material.get(slice.offset);
            if (!Number.isSafeInteger(layer) || layer < 0) FAIL('dxil-texture-array-slice-unresolved:' + resource + ':' + slice.offset); }
          else { layer = constantPolynomial(prog.nodes, n.slice, material, live); if (layer === null) FAIL('dxil-texture-array-slice-dynamic:' + resource);
            if (!Number.isSafeInteger(layer) || layer < 0) FAIL('dxil-texture-array-slice-unresolved:' + resource + ':computed'); }
          resource += '#' + layer;
        }
        // One sampler per exported texture file and colour space (unset parameters often share one default texture).
        const ref = textures(resource);
        // A texture whose every texel is the same colour samples to that colour anywhere (any UV, filter or mip level):
        // the sample is that constant, which also frees a texture unit.
        const solid = solidTexel(ref.file);
        if (solid) { const c = solid[n.channel] / 255; solids.add(ref.file); out = emit({ op: 'constant', value: ref.srgb && n.channel < 3 ? srgbToLinear(c) : c }); break; }
        const key = `${ref.file}|${!!ref.srgb}|${ref.wrapS}|${ref.wrapT}`; let s = samplerOf.get(key); if (s === undefined) { s = samplers.push(ref) - 1; samplerOf.set(key, s); if (s >= RUNTIME_SAMPLERS_V2) FAIL('runtime-sampler-budget'); }
        out = emit({ op: 'sample', sampler: s, component: n.channel, u: visit(n.u), v: visit(n.v) }); break; }
      default: {
        if (!RUNTIME_OPS.has(n.op)) FAIL('runtime-op-unsupported:' + n.op);
        const node = { op: n.op }; for (const k of ['a', 'b', 'condition']) if (n[k] !== undefined) node[k] = visit(n[k]); if (n.operator) node.operator = n.operator; out = emit(node);
      }
    }
    memo.set(i, out); return out;
  }
  const outs = outputs.map(k => visit(typeof k === 'number' ? k : prog.roots[k]));
  const frame = nodes.some(n => FRAME_OPS.has(n.op));
  if (nodes.some(n => n.op === 'world-normal' || n.op === 'tangent-sign') && !attributes.includes('NORMAL')) FAIL('mesh-normal-missing');
  if (nodes.some(n => n.op === 'world-tangent' || n.op === 'tangent-sign') && !attributes.includes('TANGENT')) FAIL('mesh-tangent-missing');
  return { program: { version: 2, nodes, outputs: outs, ...(frame ? { engineAxes: ENGINE_AXES } : {}), ...(nodes.some(n => n.op === 'object-offset' || n.op === 'object-center-offset') ? { engineScale: ENGINE_UNITS_PER_GLTF_UNIT } : {}), ...(nodes.some(n => n.op === 'vertex-value') ? { vertex: vertex.programs } : {}) }, samplers, ...(uvFallbacks.size ? { uvFallbacks: [...uvFallbacks].sort() } : {}), solidTextures: [...solids].map(file => file.split(/[\/]/).pop()).sort(), engine: { ...adapter.proof(), ...(vertex ? { vertexShader: vertex.proof(), computedInterpolants: [...new Set(computed)] } : {}) } };
}

// GBufferC.a store shape: (truncate(round(min(max(x,0),1) * 63)) * 4 + 1) * (1/255) -> returns the node of min(max(x,0),1).
// The 6-bit quantisation is a storage step; the low two bits hold the constant 1 and are not part of the value.
export function unpackUnorm6(prog, root) {
  const N = prog.nodes, c = (i, v) => N[i]?.op === 'constant' && Math.abs(N[i].value - v) <= 1e-7 * Math.max(1, Math.abs(v));
  const pair = (i, op, v) => { const n = N[i]; if (n?.op !== op) return null; if (c(n.b, v)) return n.a; if (c(n.a, v)) return n.b; return null; };
  const x = pair(root, 'multiply', 1 / 255); const y = x !== null && pair(x, 'add', 1); const t = y !== null && y !== false && pair(y, 'multiply', 4);
  const r = t !== null && t !== false && N[t]?.op === 'truncate' ? N[t].a : null; const p = r !== null && N[r]?.op === 'round' ? N[r].a : null; const q = p !== null ? pair(p, 'multiply', 63) : null;
  const lo = q !== null && N[q]?.op === 'minimum' && (c(N[q].b, 1) || c(N[q].a, 1)) ? (c(N[q].b, 1) ? N[q].a : N[q].b) : null;
  if (lo === null || N[lo]?.op !== 'maximum' || !(c(N[lo].a, 0) || c(N[lo].b, 0))) FAIL('gbufferc-alpha-packing-unrecognised');
  return q;
}

// Texture leaf -> exported file. Material_Texture2D_N uses texture parameter list 0 (standard 2D). A resolved slice of a
// 2D array (dxil leaf `Material_Texture2DArray_N#k`) uses list 2 (2D array) and the layer file the worker writes next to
// the reported layer 0 file (`<name>_LAYER<k>.<ext>`); a missing layer file fails instead of falling back.
// ESamplerSourceMode: the asset's own address mode, or the shared world-group sampler with wrap or clamp addressing.
const SAMPLER_ADDRESS = { SSM_FromTextureAsset: null, SSM_Wrap_WorldGroupSettings: 'TA_Wrap', SSM_Clamp_WorldGroupSettings: 'TA_Clamp' };
function materialTextures(snapshot, slot) {
  const lists = snapshot.uniforms.textures ?? [];
  return resource => {
    let m = /^Material_Texture2D_(\d+)$/.exec(resource), list = 0, slice = null;
    if (!m) { m = /^Material_Texture2DArray_(\d+)#(\d+)$/.exec(resource); list = 2; slice = m ? +m[2] : null; }
    if (!m) FAIL('texture-resource-unsupported:' + resource);
    const p = (lists[list] ?? [])[+m[1]] ?? FAIL('texture-parameter-missing'); let name = p.ParameterInfo?.Name, refs;
    // A non-parameter texture is the shader-map owner's ReferencedTextures[TextureIndex], exported by the worker as such.
    if (!name || name === 'None') {
      refs = (slot.textures ?? []).filter(t => t.parameterAssociation === 'ReferencedTexture' && t.parameterIndex === p.TextureIndex && t.file);
      if (!refs.length) FAIL('texture-not-a-parameter:' + resource + ':' + p.TextureIndex);
      name = refs[0].parameter;
    } else refs = (slot.textures ?? []).filter(t => t.parameter === name && t.file && (t.parameterAssociation ?? 'GlobalParameter') === 'GlobalParameter');
    if (new Set(refs.map(r => r.file)).size !== 1) FAIL('texture-file-unresolved:' + name);
    // The compiled material's sampler source decides addressing: shared Wrap/Clamp samplers override the texture asset.
    const address = SAMPLER_ADDRESS[p.SamplerSource ?? 'SSM_FromTextureAsset']; if (address === undefined) FAIL('texture-sampler-source-unsupported:' + p.SamplerSource);
    const addressing = address ? { wrapS: address, wrapT: address, samplerSource: p.SamplerSource } : {};
    if (slice === null) return { ...refs[0], ...addressing, parameter: name };
    const layer0 = /_LAYER0(\.\w+)$/.exec(refs[0].file) ?? FAIL('texture-array-layer-file-unresolved:' + name);
    const file = refs[0].file.slice(0, layer0.index) + '_LAYER' + slice + layer0[1];
    if (!fs.existsSync(file)) FAIL('texture-array-layer-missing:' + name + '#' + slice);
    return { ...refs[0], ...addressing, file, parameter: name, layer: slice };
  };
}

// Base colour runtime program for one material slot. `slot.textures` carries exported texture files by parameter.
// Cooked-data context shared by the SM6 programs: evaluated Material buffer, collections, texture parameters.
function sm6Context(snapshot, slot) {
  if (snapshot?.layout !== SM6_LAYOUT || snapshot.schemaVersion !== 2) FAIL('sm6-layout-unsupported');
  if (snapshot.candidateFailures > 0) FAIL('sm6-candidate-decoding-incomplete');
  const engine = snapshot.engineVersion ?? FAIL('sm6-engine-version-missing'); const { buffer: material } = evaluatePreshaders(snapshot.uniforms, slot, engine);
  const collectionCache = new Map(), collections = i => { if (!collectionCache.has(i)) collectionCache.set(i, collectionValues(snapshot.uniforms, i)); return collectionCache.get(i); };
  const textures = materialTextures(snapshot, slot);
  return { engine, material, collections, collectionCache, textures };
}

// Masked coverage from the depth-only pass (deferred depth pre-pass: the base pass draws with an equal depth test and has
// no discard). Each discard is D < 0 with D split into additive terms:
//   material terms  read Material constants, Material textures or mesh interpolants (resolved like the base colour);
//   dither terms    engine/screen values only (engine texture loads, SV_Position): engine dithering, excluded;
//   literal terms   constants.
// Without dither terms the literal sum is the clip value. With dither terms the cooked render-state cutoff R is the clip
// value; the literal residual (-L - R) is attributed to the excluded dither stage and recorded.
export function sm6AlphaMaskProgram(snapshot, slot, attributes, renderCutoff) {
  const { material, collections, collectionCache, textures } = sm6Context(snapshot, slot);
  const candidates = (snapshot.shaders ?? []).filter(s => s.type === 'FDepthOnlyPS' && !/Nanite/i.test(s.vertexFactory));
  if (!candidates.length) FAIL('sm6-depth-pass-missing');
  const results = candidates.map(shader => {
    const parsedPixel = parseDxil(shader.assembly), prog = dxilProgram(parsedPixel, { discard: true }), N = prog.nodes;
    if (!prog.roots.discard.length) FAIL('sm6-depth-pass-without-discard');
    // A literal true in the entry block discards every fragment reaching this pass.
    if (prog.roots.discard.some(d => d.block === parsedPixel.blocks[0].label && N[d.condition]?.op === 'constant' && N[d.condition].value === 1)) {
      const program = { version: 2, nodes: [{ op: 'constant', value: 0 }], outputs: [0] };
      return { sha256: shader.sha256, type: shader.type, literal: null, alwaysDiscard: true, program, samplers: [], engine: null };
    }
    const masks = prog.roots.discard.map(d => {
      const c = N[d.condition]; if (c?.op !== 'compare' || c.operator !== 'lt' || N[c.b]?.op !== 'constant' || N[c.b].value !== 0) FAIL('mask-discard-condition-unsupported');
      const terms = []; const split = (i, sign) => { const n = N[i]; if (n.op === 'add') { split(n.a, sign); split(n.b, sign); } else if (n.op === 'subtract') { split(n.a, sign); split(n.b, -sign); } else terms.push({ i, sign }); };
      split(c.a, 1);
      const kinds = new Map(); const kind = i => { if (kinds.has(i)) return kinds.get(i); const n = N[i]; let k;
        if (n.op === 'constant') k = 'literal'; else if (n.op === 'material' || n.op === 'sample' || (n.op === 'input' && n.semantic !== 'SV_Position')) k = 'material';
        else if (n.op === 'engine' && n.member === 'textureLoad' || n.op === 'input') k = 'screen'; else if (n.op === 'engine' || n.op === 'engineFlag') k = 'engine';
        else { const ks = ['a', 'b', 'condition', 'u', 'v'].filter(x => n[x] !== undefined).map(x => kind(n[x])); k = ks.includes('material') ? 'material' : ks.includes('screen') ? 'screen' : ks.includes('engine') ? 'engine' : 'literal'; }
        kinds.set(i, k); return k; };
      const literal = terms.filter(t => kind(t.i) === 'literal').reduce((s, t) => s + t.sign * evaluate(N, t.i, () => FAIL('mask-literal-leaf')), 0);
      const dither = terms.filter(t => kind(t.i) === 'screen'), material = terms.filter(t => kind(t.i) === 'material');
      if (terms.some(t => kind(t.i) === 'engine')) FAIL('mask-discard-engine-term-unsupported'); if (!material.length) FAIL('mask-discard-without-material-term');
      let root = null; for (const t of material) { const v = t.sign > 0 ? t.i : (N.push({ op: 'multiply', a: t.i, b: N.push({ op: 'constant', value: -1 }) - 1 }) - 1); root = root === null ? v : N.push({ op: 'add', a: root, b: v }) - 1; }
      return { root, literal, dithered: dither.length > 0 };
    });
    const resolved = resolve(prog, masks.map(m => m.root), { material, collections, textures, attributes, vertex: vertexInterpolants(snapshot, shader, parsedPixel, material) });
    const outs = resolved.program.outputs; if (new Set(outs).size !== 1 || new Set(masks.map(m => m.literal)).size !== 1 || new Set(masks.map(m => m.dithered)).size !== 1) FAIL('mask-discards-disagree');
    return { sha256: shader.sha256, type: shader.type, literal: masks[0].literal, dithered: masks[0].dithered, program: { ...resolved.program, outputs: [outs[0]] }, samplers: resolved.samplers, engine: resolved.engine };
  });
  if (new Set(results.map(r => JSON.stringify([r.program, r.samplers.map(s => s.file), r.literal, r.dithered, r.alwaysDiscard]))).size !== 1) FAIL('sm6-depth-pass-permutations-disagree');
  const first = results[0]; let cutoff, ditherResidual = null;
  if (first.alwaysDiscard) cutoff = 1; // Viewer encoding of unconditional discard with a constant zero coverage.
  else if (first.dithered) { if (!Number.isFinite(renderCutoff)) FAIL('mask-cutoff-only-dithered'); cutoff = renderCutoff; ditherResidual = +(-first.literal - renderCutoff).toFixed(6); }
  else { cutoff = -first.literal; if (Number.isFinite(renderCutoff) && Math.abs(cutoff - renderCutoff) > 1e-4) FAIL('mask-cutoff-render-state-mismatch'); }
  return { program: first.program, textures: first.samplers, cutoff, proof: { layout: SM6_LAYOUT, source: snapshot.source, quality: snapshot.quality, output: first.alwaysDiscard ? 'unconditional discard of the depth-only pass' : 'discard(mask - cutoff < 0) of the depth-only pass', cutoff, cutoffEvidence: first.alwaysDiscard ? 'constant-discard-viewer-encoding' : first.dithered ? 'render-state-cutoff' : 'compiled-clip-literal', excludedStages: first.dithered ? ['engine-dithered-opacity-mask'] : [], ditherResidual, shaders: results.map(r => ({ sha256: r.sha256, type: r.type })), collections: [...collectionCache.values()].map(c => c.path), engine: first.engine, solidTextures: first.solidTextures, ...(first.uvFallbacks ? { uvFallbacks: first.uvFallbacks } : {}) } };
}

export function sm6BaseColorProgram(snapshot, slot, attributes, { liveVectors = [] } = {}) {
  if (snapshot?.layout !== SM6_LAYOUT || snapshot.schemaVersion !== 2) FAIL('sm6-layout-unsupported');
  if (snapshot.candidateFailures > 0) FAIL('sm6-candidate-decoding-incomplete');
  const engine = snapshot.engineVersion ?? FAIL('sm6-engine-version-missing');
  const { buffer: material, direct } = evaluatePreshaders(snapshot.uniforms, slot, engine, liveVectors);
  const selected = new Set(liveVectors.flatMap(name => [...'RGBA'].map(c => name + '_' + c)));
  const live = new Map([...direct].filter(([, name]) => selected.has(name)));
  const collectionCache = new Map(), collections = i => { if (!collectionCache.has(i)) collectionCache.set(i, collectionValues(snapshot.uniforms, i)); return collectionCache.get(i); };
  const textures = materialTextures(snapshot, slot);
  const candidates = (snapshot.shaders ?? []).filter(s => /^TBasePassPS/.test(s.type) && !/Nanite/i.test(s.vertexFactory));
  if (!candidates.length) FAIL('sm6-base-pass-missing');
  const rgb = ['SV_Target3.x', 'SV_Target3.y', 'SV_Target3.z'];
  // GBufferC alpha (ambient occlusion) as an optional fourth output; any failure keeps the colour program alone.
  let occlusion = null, results;
  try { results = candidates.map(shader => buildCandidate(shader, true)); occlusion = { output: 'GBufferC.a (SV_Target3.w) unpacked: (round(clamp(x,0,1)*63)*4+1)/255 -> clamp(x,0,1); low two bits (constant 1) not used' }; }
  catch (error) { occlusion = { unavailable: error.message }; results = candidates.map(shader => buildCandidate(shader, false)); }
  function buildCandidate(shader, withOcclusion) {
    const parsed = parseDxil(shader.assembly);
    const targets = parsed.outputs.filter(o => o.semantic === 'SV_Target').map(o => o.index).sort((a, b) => a - b);
    // Deferred base pass layouts: six targets (AION2 hair, body) and five targets (AION2 armour). Target 3 RGB = GBufferC was
    // cross-checked on both: body/armour BaseColor RGB feeds target 3, NormalBase feeds target 1, ARM feeds target 2 (README).
    if (!['[0,1,2,3,4,5]', '[0,1,2,3,4]'].includes(JSON.stringify(targets))) FAIL('sm6-base-pass-target-set:' + targets.join(''));
    const prog = dxilProgram(parsed, { outputs: withOcclusion ? [...rgb, 'SV_Target3.w'] : rgb });
    const roots = withOcclusion ? [...rgb, unpackUnorm6(prog, prog.roots['SV_Target3.w'])] : rgb;
    return { sha256: shader.sha256, type: shader.type, ...resolve(prog, roots, { material, collections, textures, attributes, vertex: vertexInterpolants(snapshot, shader, parsed, material), live }) };
  }
  const forms = new Set(results.map(r => JSON.stringify([r.program, r.samplers.map(s => s.file)])));
  if (forms.size !== 1) FAIL('sm6-base-pass-permutations-disagree');
  const first = results[0];
  return { program: first.program, textures: first.samplers, proof: { layout: SM6_LAYOUT, source: snapshot.source, resourceHash: snapshot.resourceHash, quality: snapshot.quality, disassembler: snapshot.disassembler, output: 'GBufferC.rgb (SV_Target3.xyz of the deferred base pass)', shaders: results.map(r => ({ sha256: r.sha256, type: r.type })), collections: [...collectionCache.values()].map(c => c.path), engine: first.engine, solidTextures: first.solidTextures, ...(first.uvFallbacks ? { uvFallbacks: first.uvFallbacks } : {}), occlusion, ...(first.program.engineAxes ? { engineAxes: { value: first.program.engineAxes, source: 'worker Gltf.SwapYZ positions/normals, TANGENT.w = UE TangentZ.W sign' } } : {}), preshaderOpcodes: 'EPreshaderOpcode ' + engine } };
}

// World normal runtime program for one material slot: GBufferA.rgb (SV_Target1.xyz of the deferred base pass) is the
// encoded world normal (N * 0.5 + 0.5, cross-checked: NormalBase feeds target 1). `liveParameters` names scalar
// parameters that may change at runtime; only Material slots that hold one of them unchanged become 'parameter' nodes,
// and a requested name with no such slot fails instead of being silently baked.
export function sm6NormalProgram(snapshot, slot, attributes, { liveParameters = [] } = {}) {
  if (snapshot?.layout !== SM6_LAYOUT || snapshot.schemaVersion !== 2) FAIL('sm6-layout-unsupported');
  if (snapshot.candidateFailures > 0) FAIL('sm6-candidate-decoding-incomplete');
  const engine = snapshot.engineVersion ?? FAIL('sm6-engine-version-missing'); const { buffer: material, direct } = evaluatePreshaders(snapshot.uniforms, slot, engine);
  const live = new Map([...direct].filter(([, name]) => liveParameters.includes(name)));
  const collectionCache = new Map(), collections = i => { if (!collectionCache.has(i)) collectionCache.set(i, collectionValues(snapshot.uniforms, i)); return collectionCache.get(i); };
  const textures = materialTextures(snapshot, slot);
  const candidates = (snapshot.shaders ?? []).filter(s => /^TBasePassPS/.test(s.type) && !/Nanite/i.test(s.vertexFactory));
  if (!candidates.length) FAIL('sm6-base-pass-missing');
  const xyz = ['SV_Target1.x', 'SV_Target1.y', 'SV_Target1.z'];
  const results = candidates.map(shader => {
    const parsed = parseDxil(shader.assembly);
    const targets = parsed.outputs.filter(o => o.semantic === 'SV_Target').map(o => o.index).sort((a, b) => a - b);
    if (!['[0,1,2,3,4,5]', '[0,1,2,3,4]'].includes(JSON.stringify(targets))) FAIL('sm6-base-pass-target-set:' + targets.join(''));
    const prog = dxilProgram(parsed, { outputs: xyz });
    return { sha256: shader.sha256, type: shader.type, ...resolve(prog, xyz, { material, collections, textures, attributes, vertex: vertexInterpolants(snapshot, shader, parsed, material), live }) };
  });
  if (new Set(results.map(r => JSON.stringify([r.program, r.samplers.map(s => s.file)]))).size !== 1) FAIL('sm6-base-pass-permutations-disagree');
  const first = results[0];
  const used = [...new Set(first.program.nodes.filter(n => n.op === 'parameter').map(n => n.name))].sort();
  const missing = liveParameters.filter(name => !used.includes(name));
  return { program: first.program, textures: first.samplers, liveParameters: used, unusedLiveParameters: missing, proof: { layout: SM6_LAYOUT, source: snapshot.source, resourceHash: snapshot.resourceHash, quality: snapshot.quality, disassembler: snapshot.disassembler, output: 'GBufferA.rgb (SV_Target1.xyz of the deferred base pass) = world normal * 0.5 + 0.5', shaders: results.map(r => ({ sha256: r.sha256, type: r.type })), collections: [...collectionCache.values()].map(c => c.path), engine: first.engine, solidTextures: first.solidTextures, ...(first.uvFallbacks ? { uvFallbacks: first.uvFallbacks } : {}), ...(first.program.engineAxes ? { engineAxes: { value: first.program.engineAxes, source: 'worker Gltf.SwapYZ positions/normals, TANGENT.w = UE TangentZ.W sign' } } : {}), preshaderOpcodes: 'EPreshaderOpcode ' + engine } };
}
