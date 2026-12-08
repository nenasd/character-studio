// Prototype: DXIL (dxc -dumpbin text) dependency trace. For every pixel output component, list which
// texture channels (by reflected resource name) and which cbuffer slots it depends on.
const fs = require('fs');
const text = fs.readFileSync(process.argv[2], 'utf8').split(String.fromCharCode(13)).join('');
// Reflection: resource bindings table -> (class, register) -> name
const classOf = { cbuffer: 2, sampler: 3, texture: 0, UAV: 1 };
const res = new Map();
for (const m of text.matchAll(/^; (\S+)\s+(cbuffer|sampler|texture|UAV)\s+\S+\s+\S+\s+\S+\s+([a-z]+)(\d+)(?:,space(\d+))?\s+\d+$/gm)) res.set(`${classOf[m[2]]}:${m[4]}:${m[5] ?? 0}`, m[1]);
// Output signature: SV_Target rows
const body = text.slice(text.search(/^define void @/m));
const defs = new Map();
for (const line of body.split('\n')) { const m = /^\s*(%[\w.]+) = (.*)$/.exec(line); if (m) defs.set(m[1], m[2]); }
const stores = [...body.matchAll(/call void @dx\.op\.storeOutput\.f32\(i32 5, i32 (\d+), i32 (\d+), i8 (\d+), float ([^)]+)\)/g)].map(m => ({ sig: +m[1], row: +m[2], col: +m[3], value: m[4].trim() }));
const memo = new Map();
function handleName(h) {
  const d = defs.get(h); if (!d) return '?' + h;
  let m = /createHandleFromBinding\(i32 217, %dx\.types\.ResBind (?:\{ i32 (\d+), i32 \d+, i32 (\d+), i8 (\d+) \}|zeroinitializer), i32 (\d+)/.exec(d);
  if (m) { const lower = m[1] ?? 0, space = m[2] ?? 0, cls = m[3] ?? 0; return res.get(`${cls}:${m[4] ?? lower}:${space}`) ?? `res(${cls}:${m[4]})`; }
  m = /annotateHandle\(i32 216, %dx\.types\.Handle (%[\w.]+)/.exec(d); if (m) return handleName(m[1]);
  m = /createHandleFromHeap/.exec(d); if (m) return 'heap:' + h;
  return '?' + d.slice(0, 60);
}
function deps(v, depth = 0) {
  v = v.replace(/^float |^i32 |^half /, '').trim();
  if (!v.startsWith('%')) return new Set();
  if (memo.has(v)) return memo.get(v);
  memo.set(v, new Set()); // cycle guard (phi)
  const d = defs.get(v) ?? ''; const out = new Set();
  let m = /^extractvalue %dx\.types\.(ResRet|CBufRet)\.\w+ (%[\w.]+), (\d+)/.exec(d);
  if (m) {
    const src = defs.get(m[2]) ?? '';
    const s = /@dx\.op\.(sample\w*|textureLoad|sampleLevel|sampleGrad)\.\w+\(i32 \d+, %dx\.types\.Handle (%[\w.]+)/.exec(src);
    if (s) { out.add(`tex:${handleName(s[2])}.${'rgba'[+m[3]]}`); memo.set(v, out); return out; }
    const c = /@dx\.op\.cbufferLoadLegacy\.\w+\(i32 59, %dx\.types\.Handle (%[\w.]+), i32 ([^)]+)\)/.exec(src);
    if (c) { const row = c[2].trim(); out.add(`cb:${handleName(c[1])}[${/^\d+$/.test(row) ? (+row * 16 + +m[3] * 4) : 'dyn'}]`); memo.set(v, out); return out; }
  }
  m = /@dx\.op\.loadInput\.\w+\(i32 4, i32 (\d+), i32 (\d+), i8 (\d+)/.exec(d);
  if (m) { out.add(`in:${m[1]}.${m[3]}`); memo.set(v, out); return out; }
  for (const op of d.matchAll(/%[\w.]+/g)) if (!op[0].startsWith('%dx.')) for (const x of deps(op[0], depth + 1)) out.add(x);
  memo.set(v, out); return out;
}
const sigNames = [...text.matchAll(/^; (SV_\w+|\w+)\s+(\d+)\s+(?:x|xy|xyz|xyzw|N\/A)\s+(\d+|o\w+)\s+(TARGET|DEPTHLE|DEPTH)/gm)].map(m => m[1] + m[2]);
const result = {};
for (const s of stores) {
  const key = `${sigNames[s.sig] ?? 'sig' + s.sig}.${'xyzw'[s.col]}`;
  const all = [...deps(s.value)];
  result[key] = { textures: all.filter(x => x.startsWith('tex:')).sort(), cbuffers: all.filter(x => x.startsWith('cb:') && x.includes('Material')).length, inputs: all.filter(x => x.startsWith('in:')).length };
}
console.log(JSON.stringify({ resources: [...res.values()].filter(n => /Material_/.test(n)), outputs: result }, null, 1));
