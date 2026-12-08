// Regression: the ACL codec (CUE4Parse-Natives.dll) silently went missing from Unreal worker folders v30..v35,
// so every ACL-compressed animation (e.g. Mongil) failed with PACKAGE_OR_MOTION_DECODE_FAILED.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const workspace = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);

test('cue worker project publishes the ACL codec and refuses to publish without it', () => {
  const project = fs.readFileSync(path.join(workspace, 'tools/cue-worker/CharacterStudio.Cue.csproj'), 'utf8');
  assert.match(project, /Link="CUE4Parse-Natives\.dll"[^>]*CopyToPublishDirectory="PreserveNewest"/);
  assert.match(project, /Link="ACL\.LICENSE"/);
  assert.match(project, /<Target Name="RequireCueAclNative" BeforeTargets="PrepareForPublish"/);
  assert.match(project, /<Error Condition="!Exists\('\$\(CueAclNative\)'\)"/);
});

test('setup script builds the codec before publishing and only opts out explicitly', () => {
  const script = fs.readFileSync(path.join(workspace, 'tools/setup-extractors.ps1'), 'utf8');
  const build = script.indexOf('--build $nativeBuild'), publish = script.indexOf('publish tools/cue-worker/');
  assert.ok(build > 0 && publish > build, 'native codec must be built before the cue worker publish');
  assert.match(script, /CueAllowMissingAclNative=true/);
  assert.doesNotMatch(script, /Copy-Item -LiteralPath \$nativeDll/);
});

test('configured cue worker folder carries the ACL codec', (t) => {
  const { backends } = require(path.join(workspace, 'desktop/extractor-backends.cjs'));
  const dir = path.dirname(path.join(workspace, backends.cue4parse.executable));
  if (!fs.existsSync(dir)) return t.skip(`worker folder not built: ${dir}`);
  assert.ok(fs.existsSync(path.join(dir, 'CUE4Parse-Natives.dll')), `CUE4Parse-Natives.dll missing in ${dir}`);
  assert.ok(fs.existsSync(path.join(dir, 'ACL.LICENSE')), `ACL.LICENSE missing in ${dir}`);
});
