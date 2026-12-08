// Prototype: print the SSA expression feeding chosen output components as readable let-bindings.
// Leaves: tex(name).ch, cb(Name)[byteOffset], in(sig.comp), literals. Only nodes reachable from the outputs are printed.
const fs = require('fs');
const text = fs.readFileSync(process.argv[2], 'utf8').split(String.fromCharCode(13)).join('');
const want = process.argv[3].split(','); // e.g. SV_Target3.x,SV_Target3.y
const classOf = { cbuffer: 2, sampler: 3, texture: 0, UAV: 1 };
const res = new Map();
for (const m of text.matchAll(/^; (\S+)\s+(cbuffer|sampler|texture|UAV)\s+\S+\s+\S+\s+\S+\s+([a-z]+)(\d+)(?:,space(\d+))?\s+\d+$/gm)) res.set(`${classOf[m[2]]}:${m[4]}:${m[5] ?? 0}`, m[1]);
const body = text.slice(text.search(/^define void @/m));
const defs = new Map();
for (const line of body.split('\n')) { const m = /^\s*(%[\w.]+) = (.*?)(\s+;.*)?$/.exec(line); if (m) defs.set(m[1], m[2]); }
const sigNames = [...text.matchAll(/^; (SV_\w+|\w+)\s+(\d+)\s+(?:x|xy|xyz|xyzw|N\/A)\s+(\d+|o\w+)\s+(TARGET|DEPTHLE|DEPTH)/gm)].map(m => m[1] + m[2]);
const stores = [...body.matchAll(/call void @dx\.op\.storeOutput\.f32\(i32 5, i32 (\d+), i32 (\d+), i8 (\d+), float ([^)]+)\)/g)].map(m => ({ key: `${sigNames[+m[1]]}.${'xyzw'[+m[3]]}`, value: m[4].trim() }));
function handleName(h) {
  const d = defs.get(h) ?? '';
  let m = /createHandleFromBinding\(i32 217, %dx\.types\.ResBind (?:\{ i32 (\d+), i32 \d+, i32 (\d+), i8 (\d+) \}|zeroinitializer), i32 (\d+)/.exec(d);
  if (m) return res.get(`${m[3] ?? 0}:${m[4] ?? m[1] ?? 0}:${m[2] ?? 0}`) ?? 'res?';
  m = /annotateHandle\(i32 216, %dx\.types\.Handle (%[\w.]+)/.exec(d); if (m) return handleName(m[1]);
  return '?';
}
const UNARY = { 6: 'abs', 7: 'saturate', 13: 'sin', 12: 'cos', 21: 'exp2', 23: 'log2', 24: 'sqrt', 25: 'rsqrt', 22: 'frc', 26: 'round_ne', 27: 'round_ni', 28: 'round_pi', 29: 'round_z' };
const BINARY = { 35: 'max', 36: 'min', 37: 'umax', 38: 'umin' };
const lets = [], named = new Map(), uses = new Map();
function lit(v) { v = v.replace(/^(float|i32|half|i1) /, '').trim(); if (/^0x/.test(v)) { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(v)); return String(+b.readDoubleBE(0).toPrecision(6)); } return v.startsWith('%') ? null : String(+(+v).toPrecision(6)); }
function expr(v, depth = 0) {
  const l = lit(v); if (l !== null) return l;
  v = v.replace(/^(float|i32|half|i1) /, '').trim();
  if (named.has(v)) return named.get(v);
  const d = defs.get(v) ?? ''; let out;
  let m;
  if ((m = /^extractvalue %dx\.types\.(ResRet|CBufRet)\.\w+ (%[\w.]+), (\d+)/.exec(d))) {
    const src = defs.get(m[2]) ?? '';
    const s = /@dx\.op\.(sample\w*)\.\w+\(i32 \d+, %dx\.types\.Handle (%[\w.]+), %dx\.types\.Handle %[\w.]+, float ([^,]+), float ([^,]+)/.exec(src);
    const c = /@dx\.op\.cbufferLoadLegacy\.\w+\(i32 59, %dx\.types\.Handle (%[\w.]+), i32 ([^)]+)\)/.exec(src);
    if (s) out = `${handleName(s[2])}.${'rgba'[+m[3]]}`;
    else if (c) out = `${handleName(c[1]).replace('UniformBufferConstants_', '')}[${/^\d+$/.test(c[2].trim()) ? +c[2] * 16 + +m[3] * 4 : 'dyn'}]`;
    else out = `extract(${m[2]},${m[3]})`;
  } else if ((m = /@dx\.op\.loadInput\.\w+\(i32 4, i32 (\d+), i32 (\d+), i8 (\d+)/.exec(d))) out = `in${m[1]}.${'xyzw'[+m[3]]}`;
  else if ((m = /^f(add|sub|mul|div) (?:fast )?float ([^,]+), (.+)$/.exec(d))) out = `(${expr(m[2], depth + 1)} ${{ add: '+', sub: '-', mul: '*', div: '/' }[m[1]]} ${expr(m[3], depth + 1)})`;
  else if ((m = /@dx\.op\.unary\.f32\(i32 (\d+), float ([^)]+)\)/.exec(d))) out = `${UNARY[m[1]] ?? 'op' + m[1]}(${expr(m[2], depth + 1)})`;
  else if ((m = /@dx\.op\.binary\.f32\(i32 (\d+), float ([^,]+), float ([^)]+)\)/.exec(d))) out = `${BINARY[m[1]] ?? 'op' + m[1]}(${expr(m[2], depth + 1)}, ${expr(m[3], depth + 1)})`;
  else if ((m = /@dx\.op\.tertiary\.f32\(i32 (\d+), float ([^,]+), float ([^,]+), float ([^)]+)\)/.exec(d))) out = `${m[1] === '46' ? 'fma' : 'op' + m[1]}(${expr(m[2])}, ${expr(m[3])}, ${expr(m[4])})`;
  else if ((m = /^select i1 ([^,]+), float ([^,]+), float (.+)$/.exec(d))) out = `(${expr(m[1])} ? ${expr(m[2])} : ${expr(m[3])})`;
  else if ((m = /^fcmp (?:fast )?(\w+) float ([^,]+), (.+)$/.exec(d))) out = `(${expr(m[2])} ${m[1]} ${expr(m[3])})`;
  else if ((m = /^phi float (.+)$/.exec(d))) out = `phi(${m[1].slice(0, 60)})`;
  else out = `[${d.slice(0, 50)}]`;
  // Name any non-trivial subexpression so shared nodes print once.
  if (out.length > 40) { const n = 'v' + lets.length; lets.push(`${n} = ${out}`); named.set(v, n); return n; }
  named.set(v, out); return out;
}
for (const s of stores.filter(s => want.includes(s.key))) { const e = expr(s.value); lets.push(`>>> ${s.key} = ${e}`); }
console.log(lets.join('\n'));
