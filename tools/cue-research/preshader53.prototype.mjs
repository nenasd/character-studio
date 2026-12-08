// UE5.3 preshader evaluation (research): opcodes whose encoding is confirmed by the data's own byte structure only.
// 36 = ComponentSwizzle (count + 4 index bytes, 255 unused), 37 = AppendVector (pops two). Others = unresolved.
import fs from 'node:fs';
const [mapFile, auditFile, slotName, exprFile] = process.argv.slice(2);
const set = JSON.parse(fs.readFileSync(mapFile, 'utf8')).uniforms;
const slot = JSON.parse(fs.readFileSync(auditFile, 'utf8')).materials.find(m => m.slot === slotName);
let raw = set.UniformPreshaderData?.Data ?? set.UniformPreshaderData; const data = typeof raw === 'string' ? Buffer.from(raw, 'base64') : Buffer.from(raw);
const value = i => { const info = set.UniformNumericParameters[i], name = info.ParameterInfo.Name;
  const d = (slot.materialState.parameters ?? []).filter(p => p.name === name); const near = d.length ? d.reduce((a, b) => (a.depth ?? 0) <= (b.depth ?? 0) ? a : b) : null;
  let v = near ? near.value : info.Value; if (v && typeof v === 'object' && !Array.isArray(v)) v = [v.R, v.G, v.B, v.A];
  return { v: Array.isArray(v) ? v : [v, v, v, v], name, source: near ? 'material-parameter' : 'shader-default' }; };
const buffer = new Map(), used = new Map(), unresolved = [];
for (const h of set.UniformPreshaders) { const f = set.UniformPreshaderFields[h.FieldIndex]; let p = h.OpcodeOffset; const end = p + h.OpcodeSize, st = [], names = [];
  try { while (p < end) { const op = data[p++];
      if (op === 0) continue; if (op === 1) { st.push([0, 0, 0, 0]); continue; }
      if (op === 2) { const t = data[p++]; const v = Array.from({ length: t }, (_, i) => data.readFloatLE(p + 4 * i)); p += 4 * t; st.push(t === 1 ? [v[0], v[0], v[0], v[0]] : [...v, 0, 0, 0].slice(0, 4)); continue; }
      if (op === 3) { const x = value(data.readUInt16LE(p)); p += 2; names.push(x.name + (x.source === 'shader-default' ? '(default)' : '')); st.push(x.v); continue; }
      if ([4, 5, 6, 7, 10, 11].includes(op)) { const b = st.pop(), a = st.pop(); st.push(a.map((x, i) => op === 4 ? x + b[i] : op === 5 ? x - b[i] : op === 6 ? x * b[i] : op === 7 ? x / b[i] : op === 10 ? Math.min(x, b[i]) : Math.max(x, b[i]))); continue; }
      if (op === 36) { const n = data[p], idx = [...data.subarray(p + 1, p + 5)]; p += 5; const a = st.pop(); const o = idx.slice(0, n).map(i => a[i]); while (o.length < 4) o.push(n === 1 ? o[0] : 0); st.push(o); continue; }
      if (op === 37) { const b = st.pop(), a = st.pop(); st.push([a[0], b[0], 0, 0]); continue; }
      throw Error('op' + op); }
    const n = { Float1: 1, Float2: 2, Float3: 3, Float4: 4 }[f.Type]; for (let k = 0; k < n; k++) { buffer.set(f.BufferOffset + k, st[0][f.ComponentIndex + k]); used.set(f.BufferOffset + k, names); }
  } catch (e) { unresolved.push(h.FieldIndex + ':' + e.message); } }
console.log('unresolved', unresolved.join(' '));
const offs = [...new Set([...fs.readFileSync(exprFile, 'utf8').matchAll(/Material\[(\d+)\]/g)].map(m => +m[1]))].sort((a, b) => a - b);
for (const o of offs) console.log(String(o).padStart(4), String(buffer.has(o / 4) ? +buffer.get(o / 4).toFixed(4) : 'UNRESOLVED').padEnd(11), (used.get(o / 4) ?? []).join('+'));
