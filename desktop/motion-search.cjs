// Registry classification avoids decoding known non-animation resource packages.
// Unknown and custom classes remain candidates; exhaustive mode is available.
// With a type mapping, a class whose complete inheritance (ending at Object) has no AnimSequence
// is original evidence that the package holds no sequence; incomplete chains stay candidates.
const nonAnimation = new Set(['Texture2D','TextureCube','Material','MaterialInstanceConstant','MaterialFunction','StaticMesh','SkeletalMesh','Skeleton','PhysicsAsset','SoundWave','SoundCue','PaperSprite','ParticleSystem','Font','FontFace']);
function provenNonSequence(kind, parents) {
  if (!parents?.has(kind)) return false;
  const seen = new Set();
  for (let name = kind; name != null && !seen.has(name); name = parents.get(name)) {
    if (name === 'AnimSequence') return false;
    seen.add(name);
    if (!parents.has(name)) return false;
    if (parents.get(name) === null) return name === 'Object';
  }
  return false;
}
function motionSearch(entries, mode='indexed', {classParents=null}={}) {
  if(!['preview','indexed','full'].includes(mode))throw new Error('잘못된 모션 로딩 방식입니다.');
  if(mode==='preview')return {mode,includeMotions:false,animationPackages:[]};
  if(mode==='full')return {mode,includeMotions:true,animationPackages:null};
  const verdict=new Map(),excluded=kind=>{if(!verdict.has(kind))verdict.set(kind,nonAnimation.has(kind)||provenNonSequence(kind,classParents));return verdict.get(kind);};
  return {mode,includeMotions:true,animationPackages:entries.filter(e=>!excluded(e.kind)).map(e=>e.source)};
}
module.exports={motionSearch,provenNonSequence};
