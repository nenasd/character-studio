// UE5 material preshader opcode tables and a structural check of which table a cooked program set was written with.
//   '5.3'     EPreshaderOpcode at the 5.3.0-release tag (Engine/Source/Runtime/Engine/Public/Shader/Preshader.h, supplied by
//             the user); matches AION2 (5.3) data completely.
//   'modulo'  the later order with Modulo at 9 (Epic API documentation, UE 5.8 page); matches the UE 5.5-profile game data.
// Only the leading opcodes whose operand encodings are known are listed; later ones are treated as unknown payloads.
export const PRESHADER_TABLES = {
  '5.3': ['Nop','ConstantZero','Constant','Parameter','Add','Sub','Mul','Div','Fmod','Min','Max','Clamp','Sin','Cos','Tan','Asin','Acos','Atan','Atan2','Dot','Cross','Sqrt','Rcp','Length','Normalize','Saturate','Abs','Floor','Ceil','Round','Trunc','Sign','Frac','Fractional','Log2','Log10','ComponentSwizzle','AppendVector','TextureSize','TexelSize','ExternalTextureCoordinateScaleRotation','ExternalTextureCoordinateOffset','RuntimeVirtualTextureUniform','SparseVolumeTextureUniform','GetField','SetField','Neg','Jump','JumpIfFalse','PushValue','Less','Assign','Greater','LessEqual','GreaterEqual','Exp','Exp2','Log'],
  'modulo': ['Nop','ConstantZero','Constant','Parameter','Add','Sub','Mul','Div','Fmod','Modulo','Min','Max','Clamp','Sin','Cos','Tan','Asin','Acos','Atan','Atan2','Dot','Cross','Sqrt','Rcp','Length','Normalize','Saturate','Abs','Floor','Ceil','Round','Trunc','Sign','Frac','Fractional','Log2','Log10','ComponentSwizzle','AppendVector','TextureSize','TexelSize','ExternalTextureCoordinateScaleRotation','ExternalTextureCoordinateOffset','RuntimeVirtualTextureUniform','SparseVolumeTextureUniform','Neg','PushValue','Less','Assign','Greater','LessEqual','GreaterEqual','Exp','Exp2','Log']
};
const BINARY = new Set(['Add','Sub','Mul','Div','Fmod','Modulo','Min','Max','Atan2','Dot','Cross','AppendVector']);
const UNARY = new Set(['Sin','Cos','Tan','Asin','Acos','Atan','Sqrt','Rcp','Length','Normalize','Saturate','Abs','Floor','Ceil','Round','Trunc','Sign','Frac','Fractional','Log2','Log10','Neg','Exp','Exp2','Log']);
// hard: the bytes contradict the table (payload, stack or parameter index); soft: an opcode with an unknown payload stops the check.
function check(data, h, names, parameters) {
  let p = h.OpcodeOffset, depth = 0; const end = p + h.OpcodeSize;
  while (p < end) { const name = names[data[p++]]; if (!name) return 'hard';
    if (name === 'Nop') continue; if (name === 'ConstantZero') { depth++; continue; }
    if (name === 'Constant') { const t = data[p++]; if (!(t >= 1 && t <= 4)) return 'hard'; p += 4 * t; depth++; continue; }
    if (name === 'Parameter') { if (data.readUInt16LE(p) >= parameters) return 'hard'; p += 2; depth++; continue; }
    if (name === 'ComponentSwizzle') { const n = data[p], idx = [...data.subarray(p + 1, p + 5)]; p += 5; if (n < 1 || n > 4 || idx.slice(0, n).some(i => i > 3) || idx.slice(n).some(i => i !== 255) || depth < 1) return 'hard'; continue; }
    if (name === 'Clamp') { if (depth < 3) return 'hard'; depth -= 2; continue; }
    if (BINARY.has(name)) { if (depth < 2) return 'hard'; depth--; continue; }
    if (UNARY.has(name)) { if (depth < 1) return 'hard'; continue; }
    return 'soft'; }
  return p === end && depth === 1 ? 'ok' : 'hard';
}
// Returns {table, counts}: table is the single table with no hard contradiction while the other has some; null when no
// program discriminates (then the data alone does not decide the table).
export function detectPreshaderTable(uniforms) {
  const raw = uniforms?.preshaderData; const data = typeof raw === 'string' ? Buffer.from(raw, 'base64') : Buffer.from(raw ?? []);
  const counts = {};
  for (const [label, names] of Object.entries(PRESHADER_TABLES)) { const c = { ok: 0, soft: 0, hard: 0 }; for (const h of uniforms?.preshaders ?? []) { if (h.OpcodeOffset + h.OpcodeSize > data.length) { c.hard++; continue; } c[check(data, h, names, (uniforms.numeric ?? []).length)]++; } counts[label] = c; }
  const clean = Object.keys(counts).filter(k => counts[k].hard === 0);
  return { table: clean.length === 1 ? clean[0] : null, counts };
}
