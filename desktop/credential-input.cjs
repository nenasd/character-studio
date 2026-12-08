'use strict';
// Decide what a user-provided key/mapping input actually is, independent of which field it was given to.
// Fields stay separate in the UI only so the user can see which part is missing or wrong.
const fs = require('node:fs/promises');
const { parseKeyText } = require('./key-text.cjs');
const MAX_INPUT = 64 * 1024 ** 2, MAX_TEXT = 1024 * 1024;
const isUsmap = bytes => bytes.length >= 3 && bytes.readUInt16LE(0) === 0x30C4;
// Existing local key list format: [{guid,key}] — connected as-is (unchanged behaviour; mount results report acceptance).
function isGuidKeyList(text) {
  try { const v = JSON.parse(text); return Array.isArray(v) && v.length > 0 && v.every(e => e && typeof e.guid === 'string' && typeof e.key === 'string'); } catch { return false; }
}
async function classifyFile(file) {
  const stat = await fs.stat(file);
  if (!stat.isFile() || stat.size === 0 || stat.size > MAX_INPUT) throw Object.assign(new Error('선택한 파일 크기가 키·매핑 파일 범위를 벗어납니다.'), { code: 'CREDENTIAL_INPUT_SIZE' });
  const handle = await fs.open(file, 'r');
  let head;
  try { head = Buffer.alloc(Math.min(stat.size, 4)); await handle.read(head, 0, head.length, 0); } finally { await handle.close(); }
  if (isUsmap(head)) return { kind: 'mapping', file };
  if (stat.size > MAX_TEXT) throw Object.assign(new Error('타입 매핑(.usmap)도 키 문자열도 아닌 파일입니다.'), { code: 'CREDENTIAL_INPUT_UNKNOWN' });
  const text = (await fs.readFile(file, 'utf8')).replace(/^﻿/, '');
  if (isGuidKeyList(text)) return { kind: 'keyFile', file };
  try { return { kind: 'keys', keys: parseKeyText(text) }; }
  catch (error) { if (error.code === 'KEY_TEXT_NO_KEY' || error.code === 'KEY_TEXT_EMPTY') throw Object.assign(new Error('타입 매핑(.usmap)도 AES 키도 찾지 못한 파일입니다.'), { code: 'CREDENTIAL_INPUT_UNKNOWN' }); throw error; }
}
module.exports = { classifyFile, isUsmap, isGuidKeyList };
