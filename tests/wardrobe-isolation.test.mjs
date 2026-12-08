// Wardrobe isolation rules (docs/wardrobe-design.md section 4).
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const files = (dir, ext) => !fs.existsSync(dir) ? [] : fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(path.join(dir, e.name), ext) : ext.test(e.name) ? [path.join(dir, e.name)] : []);

// The only allowed entries from shared code into wardrobe code: the desktop IPC registration and the panel install.
const ALLOWED = new Map([
  [path.join('desktop', 'main.cjs'), ['./wardrobe/ipc.cjs']],
  [path.join('src', 'main.js'), ['./wardrobe/panel.js']]
]);

test('shared modules reach wardrobe code only through the two declared entries', () => {
  const shared = ['src', 'tools', 'desktop'].flatMap(d => files(path.join(root, d), /\.(mjs|cjs|js)$/))
    .filter(f => !f.split(path.sep).includes('wardrobe') && !f.includes(`${path.sep}node_modules${path.sep}`));
  const offenders = [];
  for (const f of shared) {
    const rel = path.relative(root, f), text = fs.readFileSync(f, 'utf8');
    for (const m of text.matchAll(/(?:from\s+|import\(|require\()\s*['"]([^'"]*\/wardrobe\/[^'"]*)['"]/g))
      if (!(ALLOWED.get(rel) ?? []).includes(m[1])) offenders.push(`${rel}: ${m[1]}`);
  }
  assert.deepEqual(offenders, []);
});

test('wardrobe core code names no game; game names live only in provider configs', () => {
  const core = ['tools/wardrobe', 'src/wardrobe', 'desktop/wardrobe'].flatMap(d => files(path.join(root, d), /\.(mjs|cjs|js)$/))
    .filter(f => !f.split(path.sep).includes('providers'));
  assert.ok(core.length > 0);
  const games = /\b(?:aion\d*|GAME_\w+|hit2|odin|gf2|zzz|PcResourceTable|ArmorCostume\w*|GF_\w+|GM_\w+)\b/i;
  const offenders = core.flatMap(f => fs.readFileSync(f, 'utf8').split('\n').map((line, i) => [f, i + 1, line]).filter(([, , line]) => games.test(line)));
  assert.deepEqual(offenders.map(([f, n, line]) => `${path.relative(root, f)}:${n}: ${line.trim()}`), []);
});
