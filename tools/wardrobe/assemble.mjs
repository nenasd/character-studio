// Wardrobe W3 (docs/wardrobe-design.md): assemble cached parts into one character package with the import
// pipeline's own merge (mergePart) and packager (streamCharacterPack), called and never changed.
// Combination rules (e.g. hiding base-body sections) come from the provider's optional rules module.
// No game names are coded here.
//
// usage: node tools/wardrobe/assemble.mjs <provider.json> <catalog.json> <parts-report.json> <cacheDir> <outDir> [gameRoot]
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { unzipSync } from 'fflate';
import { mergePart } from '../merge-gltf-parts.mjs';
import { loadGltfBuffers } from '../gltf-skin-usage.mjs';
import { streamCharacterPack } from '../stream-character-pack.mjs';

// Unpack a cached part package; per-part source texture dumps are not needed by the viewer and are skipped.
export function unpackPart(charpack, dir) {
  const files = unzipSync(fs.readFileSync(charpack));
  for (const [name, bytes] of Object.entries(files)) {
    if (name.endsWith('/') || name.startsWith('source-textures/')) continue;
    const target = path.resolve(dir, name);
    if (!target.startsWith(path.resolve(dir) + path.sep)) throw Error('Package path escaped: ' + name);
    fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, bytes);
  }
}

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));

// Secondary physics of the base and every merged part in one sidecar, as the import pipeline writes it for a
// combined extraction: part i's entries address their bones with the merge prefix parts__i__ (mergePart names the
// part's own bones that way), the base keeps its own prefix.
export function mergeSecondaryPhysics(sources) {
  const docs = sources.filter(s => s.doc?.version === 1 && Array.isArray(s.doc.physics));
  if (!docs.length) return null;
  const physics = docs.flatMap(s => s.doc.physics.map(e => ({ ...e, nodePrefix: s.prefix + (e.nodePrefix ?? '') })));
  const first = docs[0].doc;
  return { version: 1, model: first.model, units: first.units, status: physics.length ? 'found' : first.status,
    physics, skipped: docs.flatMap(s => s.doc.skipped ?? []).slice(0, 200), usage: first.usage ?? null };
}

export async function assemble({ config, configDir, catalog, report, cacheDir, outDir, gameRoot, bodyPreset }) {
  const base = report.parts.find(p => p.slot === 'base') ?? (() => { throw Error('Selection has no base part'); })();
  const parts = report.parts.filter(p => p.slot !== 'base');
  for (const p of report.parts) if (p.error || !p.charpack) throw Error(`Part not extracted: ${p.slot} ${p.mesh} ${p.error ?? ''}`);
  const prepared = path.join(outDir, 'prepared');
  await fsp.rm(outDir, { recursive: true, force: true }); fs.mkdirSync(prepared, { recursive: true });
  unpackPart(path.join(cacheDir, base.charpack), prepared);
  const baseManifest = readJson(path.join(prepared, 'manifest.json'));
  const modelFile = path.join(prepared, baseManifest.model);
  const doc = readJson(modelFile);

  // Provider combination rules run on the base before parts are merged (as the import pipeline does).
  const rules = config.rules ? await import(pathToFileURL(path.resolve(configDir, config.rules)).href) : null;
  const baseSlots = readJson(path.join(prepared, 'material-settings-audit.json')).materials.map(m => ({ slot: m.slot, source: m.source }));
  const context = { catalog, report, base: { mesh: base.mesh, materialSlots: baseSlots }, parts: parts.map(p => ({ slot: p.slot, item: p.item, mesh: p.mesh })), gameRoot, bodyPreset };
  const ruleResult = rules?.beforeMerge ? await rules.beforeMerge(doc, context) : null;

  const merged = [], physicsSources = [];
  const physicsFile = dir => path.join(dir, 'source-secondary-physics.json');
  if (fs.existsSync(physicsFile(prepared))) physicsSources.push({ prefix: '', doc: readJson(physicsFile(prepared)) });
  for (const [i, part] of parts.entries()) {
    const prefix = `parts/${i}`, dir = path.join(prepared, prefix);
    unpackPart(path.join(cacheDir, part.charpack), dir);
    const partManifest = readJson(path.join(dir, 'manifest.json'));
    const incoming = readJson(path.join(dir, partManifest.model));
    merged.push({ slot: part.slot, mesh: part.mesh, ...mergePart(doc, incoming, prefix, { kind: 'shared' }, { sourceBuffers: await loadGltfBuffers(incoming, dir) }) });
    if (fs.existsSync(physicsFile(dir))) physicsSources.push({ prefix: `parts__${i}__`, doc: readJson(physicsFile(dir)) });
  }
  const physics = mergeSecondaryPhysics(physicsSources);
  if (physics) fs.writeFileSync(physicsFile(prepared), JSON.stringify(physics));
  fs.writeFileSync(modelFile, JSON.stringify(doc));

  const selectionHash = crypto.createHash('sha256').update(JSON.stringify([config.provider, report.selection, report.parts.map(p => p.sha256)]));
  if (bodyPreset) selectionHash.update('\0' + JSON.stringify(bodyPreset));
  const selectionId = selectionHash.digest('hex');
  const manifest = {
    ...baseManifest,
    character: { id: selectionId, name: (config.label ?? config.provider) + ' · ' + report.selection },
    wardrobe: { schemaVersion: 1, provider: config.provider, selection: report.selection, base: { mesh: base.mesh, sha256: base.sha256 }, parts: parts.map(p => ({ slot: p.slot, item: p.item, mesh: p.mesh, sha256: p.sha256 })), rules: ruleResult },
    componentAudit: { ...baseManifest.componentAudit, warnings: [...(baseManifest.componentAudit?.warnings ?? []).filter(w => w.code !== 'EXPLICIT_PART_ASSEMBLY'), { code: 'WARDROBE_ASSEMBLY', message: `옷장 조합: 부품 ${parts.length}개를 기본 몸에 연결했습니다. 게임의 원래 외형 조합인지는 미검증입니다.` }] }
  };
  fs.writeFileSync(path.join(prepared, 'manifest.json'), JSON.stringify(manifest, null, 2));
  const packageFile = path.join(outDir, 'character.charpack');
  await streamCharacterPack(prepared, packageFile);
  const result = { packageFile, selectionId, rules: ruleResult, physics: physics ? { entries: physics.physics.length, chains: physics.physics.reduce((n, e) => n + (e.chains?.length ?? 0), 0) } : null, parts: merged.map(m => ({ slot: m.slot, mesh: m.mesh })), bytes: fs.statSync(packageFile).size };
  fs.writeFileSync(path.join(outDir, 'assembly.json'), JSON.stringify(result, null, 1));
  return result;
}

if (process.argv[1]?.endsWith('assemble.mjs')) {
  const [configFile, catalogFile, reportFile, cacheDir, outDir, gameRoot] = process.argv.slice(2);
  if (!outDir) { console.error('usage: assemble.mjs <provider.json> <catalog.json> <parts-report.json> <cacheDir> <outDir> [gameRoot]'); process.exit(2); }
  assemble({ config: readJson(configFile), configDir: path.dirname(configFile), catalog: readJson(catalogFile), report: readJson(reportFile), cacheDir, outDir, gameRoot })
    .then(r => console.log(JSON.stringify({ packageFile: r.packageFile, MiB: +(r.bytes / 1048576).toFixed(1), rules: r.rules, parts: r.parts.map(p => p.slot) })))
    .catch(e => { console.error(e.stack ?? e.message); process.exitCode = 1; });
}
