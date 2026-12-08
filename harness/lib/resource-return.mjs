/** A warmed environment does not exempt any model-owned or unobserved residue. */
export function assessResourceReturn(baseline,current){
  const issues=[];
  for(const [label,value] of [['baseline',baseline],['current',current]]){
    if(value?.version!==1||value.scope!=='harness-scene-draw-and-dispose-observation'||!Array.isArray(value.geometries)||!Number.isSafeInteger(value.memory?.geometries)||value.memory.geometries<0||!Number.isSafeInteger(value.memory?.textures)||value.memory.textures<0||!Number.isSafeInteger(value.unattributedGeometryCount)||value.unattributedGeometryCount<0){issues.push('Missing exact residency observation: '+label);continue;}
    const ids=new Set();
    const invalid=value.geometries.some(g=>{
      if(!g||typeof g.uuid!=='string'||!g.uuid||ids.has(g.uuid)||typeof g.environment!=='boolean'||typeof g.residentByEvents!=='boolean')return true;
      ids.add(g.uuid);return false;
    });
    if(invalid){issues.push('Invalid or duplicate geometry ownership: '+label);continue;}
    if(value.memory.geometries!==value.unattributedGeometryCount+value.geometries.filter(g=>g.residentByEvents).length)issues.push('Inconsistent observed renderer residency: '+label);
  }
  if(issues.length)return{passed:false,issues};
  for(const key of ['geometries','textures'])if(current.memory[key]!==baseline.memory[key])issues.push('Renderer resource count changed: '+key);
  if(current.unattributedGeometryCount!==baseline.unattributedGeometryCount)issues.push('Unobserved geometry count changed');
  const outstanding=current.geometries.filter(g=>!g.environment&&g.residentByEvents).map(g=>g.uuid);
  if(outstanding.length)issues.push('Candidate/dynamic geometry still resident: '+outstanding.join(', '));
  const environment=value=>value.geometries.filter(g=>g.environment&&g.residentByEvents).map(g=>g.uuid).sort();
  if(JSON.stringify(environment(current))!==JSON.stringify(environment(baseline)))issues.push('Established environment residency changed');
  return {passed:issues.length===0,issues};
}
