import {strFromU8} from 'fflate';
import {readPackageDirectory,PackageFiles} from './package-archive.js';
import {validateSourceAssemblySummary} from './assembly-assessment.js';

export function safePath(value) {
  if (typeof value !== 'string' || !value || value.includes('\\') || value.startsWith('/') || value.includes(':') || value.split('/').some(x => x === '..' || x === '.')) throw new Error('패키지 경로가 올바르지 않습니다.');
  return value;
}
export function validateManifest(manifest, names) {
  if (manifest?.version !== 1) throw new Error('지원하는 manifest 버전은 1입니다.');
  if (!manifest.character?.id || !manifest.character?.name) throw new Error('캐릭터 id와 name이 필요합니다.');
  if (!['unreal', 'unity', 'other', 'fixture'].includes(manifest.source?.engine)) throw new Error('source.engine을 지정하세요.');
  const sourceAssembly=validateSourceAssemblySummary(manifest.extraction?.sourceAssembly);
  const refs = [manifest.model, ...(manifest.animations ?? []).map(a => a.file),...(sourceAssembly?[sourceAssembly.source]:[])];
  for (const ref of refs) { safePath(ref); if (!names.includes(ref)) throw new Error(`파일 누락: ${ref}`); }
  const deferred=manifest.kind==='deferred-motions'&&manifest.model==='motion-list.json';
  if(deferred&&(!manifest.animations?.length||!manifest.animations.every(a=>a.lazy===true)))throw Error('잘못된 지연 모션 목록입니다.');
  if (!deferred&&!/\.(glb|gltf|fbx)$/i.test(manifest.model)) throw new Error('모델은 GLB, glTF 또는 FBX여야 합니다.');
  const ids = new Set();
  for (const motion of manifest.animations ?? []) {
    if (!motion.id || ids.has(motion.id)) throw new Error('모션 id가 누락되었거나 중복되었습니다.');
    ids.add(motion.id);
  }
  return manifest;
}
export const MAX_MANIFEST_BYTES=64*1024**2;
export function unpack(bytes,{lazy=false,maxMaterializedBytes,onMaterialize}={}) {
  const directory=readPackageDirectory(bytes,safePath);
  const files=new PackageFiles(bytes,directory,maxMaterializedBytes,onMaterialize);
  if (!files.has('manifest.json')) throw new Error('manifest.json이 없습니다.');
  // Metadata only (JSON). 64 MiB matches the desktop cache-record bound; raised from
  // 4 MiB after partial motion results with many listed clips (2026-11-06).
  if(directory.rows.get('manifest.json').length>MAX_MANIFEST_BYTES)throw Error('manifest 크기 제한을 초과했습니다.');
  const manifest = validateManifest(JSON.parse(strFromU8(files.get('manifest.json'))), [...files.keys()]);
  if(!lazy)for(const name of files.keys())files.get(name);
  return { manifest, files };
}

export function validatePose(pose, characterKey, boneNames) {
  if (pose?.version !== 1 || pose.characterKey !== characterKey) throw new Error('현재 모델과 일치하지 않는 포즈입니다.');
  for (const [name, q] of Object.entries(pose.bones ?? {})) {
    if (!boneNames.includes(name) || !Array.isArray(q) || q.length !== 4 || !q.every(Number.isFinite) || Math.hypot(...q) < 0.0001) throw new Error(`잘못된 관절 포즈: ${name}`);
  }
  return pose;
}
