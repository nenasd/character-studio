import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { unzipSync } from 'fflate';
const read = async p => JSON.parse(await fs.readFile(p, 'utf8'));
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const pkg = await read('package.json');
const checks = {};
for (const [key, file] of Object.entries({ pathScan: 'reports/harness/path-scan.json', unrealUI: 'reports/harness/game-imports.json', unityUI: 'reports/harness/unity-imports.json', components: 'reports/component-tests.json', library: 'reports/harness/library.json', layout: 'reports/harness/layout.json', startup: 'reports/harness/packaged-smoke.json' })) {
  checks[key] = await read(file); if (checks[key].status !== 'passed') throw new Error('Unpassed check: ' + key);
}
for (const key of ['pathScan', 'unrealUI', 'unityUI']) if (checks[key].version !== pkg.version || !checks[key].packaged) throw new Error('Final packaged validation missing: ' + key);
if (!checks.unrealUI.partsTested) throw new Error('Part assembly test missing');
const candidates = [];
for (const name of await fs.readdir('.cache/imports/jobs')) {
  const file = path.join('.cache/imports/jobs', name, 'result.json');
  try { const result = await read(file); if (result.packageFile) candidates.push({ result, mtime: (await fs.stat(file)).mtimeMs }); } catch {}
}
candidates.sort((a, b) => b.mtime - a.mtime);
const unity = candidates.find(c => c.result.manifest.source.engine === 'unity' && c.result.manifest.animations.length === 16).result;
const unreal = candidates.find(c => c.result.manifest.source.engine === 'unreal' && c.result.report.validation.parts?.length).result;
const playbacks = [];
for (const name of await fs.readdir('reports/harness')) if (name.startsWith('props-') && name.endsWith('.json')) {
  try { const proof = await read(path.join('reports/harness', name)); if (proof.status === 'passed') playbacks.push(proof); } catch {}
}
async function evidence(result) {
  const bytes = await fs.readFile(result.packageFile); const current = unzipSync(bytes);
  const engine = result.manifest.source.engine;
  let playback = playbacks.find(p => p.sha256 === hash(bytes));
  if (!playback && engine === 'unreal') for (const proof of playbacks.filter(p => p.input.replaceAll('\\', '/').includes('/cue-body-hair/'))) {
    const source = unzipSync(await fs.readFile(proof.input));
    if (['character.gltf', 'geometry.bin', 'motions.bin'].every(n => current[n] && source[n] && hash(current[n]) === hash(source[n]))) { playback = proof; break; }
  }
  if (!playback) throw new Error('Playback proof missing for final ' + engine + ' model');
  return { packageFile: result.packageFile, sha256: hash(bytes), meshes: engine === 'unity' ? result.report.meshes : result.report.validation.meshes, motions: result.manifest.animations.length, hairAudit: result.manifest.hairAudit, hiddenMeshes: result.report.hiddenMeshes ?? 0, materialBindings: result.report.materialBindings?.length ?? result.report.validation.materialBindings?.length, parts: result.report.validation.parts ?? [], playback, assemblyOwnershipVerified: false };
}
const exe = path.join(pkg.build.directories.output, `Character Studio ${pkg.version}.exe`), bytes = await fs.readFile(exe);
const report = { version: pkg.version, timestamp: new Date().toISOString(), status: 'passed', scope: 'Managed general Unity and Unreal source extraction with tested actual games; not universal compatibility certification', executable: { path: exe, bytes: bytes.length, sha256: hash(bytes) }, unity: await evidence(unity), unreal: await evidence(unreal), checks, fixture: { source: 'https://github.com/UnityTechnologies/open-project-1/releases/tag/0.6-alpha', archiveSha256: 'ffcdf4f5a5552ca8d398693b80e5b3a229baecdb6e50b4847307dde165e41a80', executed: false }, limits: ['Game-specific encryption and custom serialized formats can require additional adapter work', 'Compatible independent clips do not prove character ownership', 'Explicit part assembly does not prove original equipment/skin combinations', 'Original shaders, secondary physics and additive pose composition are not reconstructed', 'CUE native codecs are not included in this build', 'Jufufu runtime attachment issue remains deferred'] };
await fs.writeFile(`reports/extractor-integration-${pkg.version}.json`, JSON.stringify(report, null, 2));
await fs.copyFile('AI_GUIDE.md', path.join(pkg.build.directories.output, 'AI_GUIDE.md'));
await fs.mkdir(path.join(pkg.build.directories.output, 'docs'), { recursive: true });
await fs.copyFile('docs/folder-import.md', path.join(pkg.build.directories.output, 'docs/folder-import.md'));
console.log(JSON.stringify({ status: report.status, version: report.version, unity: { meshes: report.unity.meshes, motions: report.unity.motions }, unreal: { meshes: report.unreal.meshes, motions: report.unreal.motions, parts: report.unreal.parts.length } }));
