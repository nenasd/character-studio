// List every shader of a dumped shader map with type, vertex factory, frequency and resource index.
const s = JSON.parse(require('fs').readFileSync(process.argv[2], 'utf8')); const c = s.content; const rows = [];
const str = v => typeof v === 'string' ? v : v == null ? '' : JSON.stringify(v);
const add = (sh, vf, pipe) => sh && rows.push({ ri: sh.ResourceIndex, type: str(sh.Type), vf: typeof sh.VFType === 'string' ? sh.VFType : str(vf), freq: str(sh.Target?.Frequency), pipe });
for (const sh of c.Shaders ?? []) add(sh, '-', null);
for (const p of c.ShaderPipelines ?? []) for (const sh of p.Shaders ?? []) add(sh, '-', p.TypeName);
for (const m of c.OrderedMeshShaderMaps ?? []) { for (const sh of m.Shaders ?? []) add(sh, m.VertexFactoryTypeName, null); for (const p of m.ShaderPipelines ?? []) for (const sh of p.Shaders ?? []) add(sh, m.VertexFactoryTypeName, p.TypeName); }
rows.sort((a, b) => a.ri - b.ri);
for (const r of rows) if (!process.argv[3] || r.freq === process.argv[3]) console.log(String(r.ri).padStart(3), r.freq.padEnd(9), r.vf.slice(0, 30).padEnd(30), r.type, r.pipe ? '(' + r.pipe + ')' : '');
