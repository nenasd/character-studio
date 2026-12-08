// Companion clips recorded by the extractor (other Animators' clips at the same original controller
// state). They are merged into the selected clip only when their tracks target different nodes,
// so the selected clip always plays exactly as before and a companion never overrides it.
export function companionClips(clip,clips){
 const rows=Array.isArray(clip?.userData?.companions)?clip.userData.companions:[];
 return rows.map(row=>({row,clip:clips.find(c=>c!==clip&&c.userData?.sourceKey===row.source+'#'+row.name)})).filter(x=>typeof x.clip?.userData?.load==='function');
}

export function mergeCompanionTracks(primary,companions){
 const tracks=[...primary.tracks],names=new Set(tracks.map(t=>t.name)),applied=[],skipped=[];
 let duration=primary.duration;let morph=Array.isArray(primary.sourceMorphTracks)?[...primary.sourceMorphTracks]:primary.sourceMorphTracks;
 for(const {name,data} of companions){
  const overlap=data.tracks.find(t=>names.has(t.name));
  if(overlap){skipped.push({name,reason:'overlapping-track',track:overlap.name});continue;}
  for(const t of data.tracks){tracks.push(t);names.add(t.name);}
  if(Array.isArray(data.sourceMorphTracks)&&data.sourceMorphTracks.length)morph=[...(Array.isArray(morph)?morph:[]),...data.sourceMorphTracks];
  duration=Math.max(duration,data.duration);applied.push(name);
 }
 return{tracks,duration,sourceMorphTracks:morph,applied,skipped};
}
