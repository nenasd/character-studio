import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { unzipSync } from 'fflate';
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const read = async file => JSON.parse(await fs.readFile(file, 'utf8'));
const pkg = await read('package.json');
const tests = {};
for (const [key, file] of Object.entries({ nativeImports: 'reports/harness/game-imports.json', nativeStartup: 'reports/harness/packaged-smoke.json', nativeLayout: 'reports/harness/layout.json', components: 'reports/component-tests.json', unityIndex: 'reports/harness/unity-backend-index.json', motionPlayback: 'reports/harness/props.json' })) {
  tests[key] = await read(file); if (tests[key].status !== 'passed') throw new Error('Unpassed validation: ' + key);
}
if (tests.nativeImports.version !== pkg.version) throw new Error('Packaged import validation version mismatch');
const exports = [];
for (const name of await fs.readdir('.cache/imports/jobs')) {
  const file = path.join('.cache/imports/jobs', name, 'result.json');
  try { const result = await read(file); if (result.packageFile) exports.push({ result, time: (await fs.stat(file)).mtimeMs }); } catch {}
}
exports.sort((a, b) => b.time - a.time);
const latest = exports[0].result;
const current = unzipSync(await fs.readFile(latest.packageFile));
const checked = unzipSync(await fs.readFile(tests.motionPlayback.input));
const playbackIdentity = Object.fromEntries(['character.gltf', 'geometry.bin', 'motions.bin'].map(name => [name, hash(current[name]) === hash(checked[name])]));
if (Object.values(playbackIdentity).some(v => !v)) throw new Error('Final model or motion differs from the multi-frame tested result');
const exe = path.join(pkg.build.directories.output, `Character Studio ${pkg.version}.exe`);
const exeBytes = await fs.readFile(exe);
const report = { version: pkg.version, timestamp: new Date().toISOString(), status: 'passed', scope: 'Existing-tool integration and tested source paths; universal game compatibility is not certified',
  executable: { path: exe, bytes: exeBytes.length, sha256: hash(exeBytes) },
  backends: await read('tools/extractors.lock.json'),
  unrealExample: { packageFile: latest.packageFile, sha256: latest.sha256, bones: latest.report.validation.bones, meshes: latest.report.validation.meshes, motions: latest.report.motions.length, motionScope: latest.report.motionScope, sourceDecodeFailures: latest.report.failures.length, unreadArchives: latest.report.unloadedArchives, assemblyVerified: false, materialBindings: latest.report.validation.materialBindings, playbackIdentity },
  tests,
  remaining: ['Generic extraction outputs one selected model; arbitrary game character/hair/equipment assembly requires source profiles', 'Generic Unity Animator FBX and motion export is implemented but not yet verified against another game character', 'Additive pose composition and game-specific physics/shaders are not reproduced', 'CUE native codec build is not included; games requiring those codecs need further integration', 'Jufufu custom runtime attachment issue remains deferred'] };
await fs.writeFile('reports/extractor-integration-0.1.4.json', JSON.stringify(report, null, 2));
await fs.copyFile('AI_GUIDE.md', path.join(pkg.build.directories.output, 'AI_GUIDE.md'));
await fs.mkdir(path.join(pkg.build.directories.output, 'docs'), { recursive: true });
await fs.copyFile('docs/folder-import.md', path.join(pkg.build.directories.output, 'docs/folder-import.md'));
console.log(JSON.stringify({ status: report.status, version: report.version, motions: report.unrealExample.motions, finalPlaybackIdentity: playbackIdentity, executable: report.executable }));
