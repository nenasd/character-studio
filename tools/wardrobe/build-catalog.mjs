// usage: node tools/wardrobe/build-catalog.mjs <provider.json> <research rows dir> <out.json>
// Reads `<table>.rows.json` (research tool dump) for every table the provider names and writes the slot catalog.
import fs from 'node:fs';
import path from 'node:path';
import { buildSlotCatalog, readResearchRows } from './slot-catalog.mjs';

const [configFile, rowsDir, outFile] = process.argv.slice(2);
if (!configFile || !rowsDir || !outFile) { console.error('usage: build-catalog.mjs <provider.json> <rows dir> <out.json>'); process.exit(2); }
const config = JSON.parse(fs.readFileSync(configFile, 'utf8'));
const names = new Set([config.presets.table, ...config.itemTables.map(t => t.table)]);
const tables = {};
for (const name of names) tables[name] = readResearchRows(JSON.parse(fs.readFileSync(path.join(rowsDir, name + '.rows.json'), 'utf8')));
const catalog = buildSlotCatalog(config, tables);
fs.writeFileSync(outFile, JSON.stringify(catalog));
const count = (list, key) => list.reduce((m, x) => (m[x[key] ?? 'none'] = (m[x[key] ?? 'none'] ?? 0) + 1, m), {});
console.log(JSON.stringify({
  bases: catalog.bases.map(b => b.mesh.split('.').pop() + ':' + b.gender),
  presets: catalog.presets.map(p => p.row + '=' + p.items.length),
  items: catalog.items.length, byGender: count(catalog.items, 'gender'), byGroup: count(catalog.items, 'group'),
  candidates: Object.fromEntries(catalog.slots.map(s => [s.id, s.candidates])),
  issues: count(catalog.issues, 'code')
}));
