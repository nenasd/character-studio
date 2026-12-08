'use strict';
// User-pasted AES key text -> validation candidates. No network, no file scan.
// Accepts bare hex (with/without 0x), several keys separated by any delimiter,
// and FModel/guid-key JSON (only the 64-hex values are taken; GUIDs are ignored
// because validation tries every candidate against every encrypted directory group).
const MAX_TEXT = 1024 * 1024, MAX_KEYS = 1000;
function parseKeyText(text) {
  if (typeof text !== 'string' || !text.trim()) throw Object.assign(new Error('붙여넣은 키가 없습니다.'), { code: 'KEY_TEXT_EMPTY' });
  if (text.length > MAX_TEXT) throw Object.assign(new Error('붙여넣은 키 문자열이 너무 깁니다.'), { code: 'KEY_TEXT_TOO_LARGE' });
  const seen = new Set();
  // 64 hex digits not embedded in a longer hex run (GUIDs are 32 and never match).
  for (const m of text.matchAll(/(?<![0-9a-fA-F])(?:0[xX])?([0-9a-fA-F]{64})(?![0-9a-fA-F])/g)) seen.add('0x' + m[1].toUpperCase());
  if (!seen.size) throw Object.assign(new Error('64자리 16진수 AES 키를 찾지 못했습니다. 0x로 시작하는 키를 붙여넣으세요.'), { code: 'KEY_TEXT_NO_KEY' });
  if (seen.size > MAX_KEYS) throw Object.assign(new Error(`키는 한 번에 ${MAX_KEYS}개까지 확인할 수 있습니다.`), { code: 'KEY_TEXT_TOO_MANY' });
  return [...seen];
}
function candidateLines(keys) {
  return keys.map((key, i) => JSON.stringify({ id: i + 1, source: 'user-supplied', offset: 0, method: 'user-supplied', key }) + '\n').join('');
}
module.exports = { parseKeyText, candidateLines, MAX_KEYS };
