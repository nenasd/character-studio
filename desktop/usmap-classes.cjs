// Class -> super class names from an Unreal type mapping (.usmap): original inheritance evidence.
// Reads names and struct headers only. Unsupported layouts (compressed, versioning block) return null,
// so callers keep their behavior without mapping evidence.
const fs = require('node:fs/promises');
const STRUCT = 9, ENUM = 26, ARRAY = 8, SET = 25, OPTIONAL = 28, MAP = 24, NONE = 0xffffffff;
function parseClassParents(buf) {
  let o = 0;
  const u8 = () => buf[o++], u16 = () => { const v = buf.readUInt16LE(o); o += 2; return v; }, u32 = () => { const v = buf.readUInt32LE(o); o += 4; return v; };
  if (buf.length < 16 || u16() !== 0x30C4) return null;
  const version = u8();
  if (version < 3) return null;
  if (version >= 1 && buf.readInt32LE(o) !== 0) return null; o += 4;
  if (u8() !== 0) return null;
  const compressed = u32(), size = u32();
  if (compressed !== size || o + size !== buf.length) return null;
  const skipType = () => { const t = u8(); if (t === STRUCT) u32(); else if (t === ENUM) { skipType(); u32(); } else if (t === ARRAY || t === SET || t === OPTIONAL) skipType(); else if (t === MAP) { skipType(); skipType(); } };
  const names = []; for (let i = 0, n = u32(); i < n; i++) { const len = u16(); names.push(buf.toString('utf8', o, o + len)); o += len; }
  for (let i = 0, n = u32(); i < n; i++) { u32(); const values = u16(); o += values * (version >= 4 ? 12 : 4); }
  const parents = new Map();
  for (let i = 0, n = u32(); i < n; i++) {
    const name = u32(), parent = u32(); u16(); const serial = u16();
    for (let j = 0; j < serial; j++) { o += 2 + 1 + 4; skipType(); }
    if (o > buf.length) return null;
    parents.set(names[name], parent === NONE ? null : names[parent]);
  }
  return parents;
}
async function mappingClassParents(file) {
  if (!file) return null;
  try { return parseClassParents(await fs.readFile(file)); } catch { return null; }
}
module.exports = { parseClassParents, mappingClassParents };
