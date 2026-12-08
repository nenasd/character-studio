const path=require('node:path');
// Index entries seed a loader, not a mesh-name repair rule. Without CAB identity
// keep every candidate source: equal names/PathIDs alone do not prove duplicates.
function referenceSourceFiles(entries, existing=[]) {
  const result=new Set(existing.map(p=>path.normalize(p)));
  const identified=new Map();
  for(const record of entries??[]){
    if(!record.source)throw new Error('Indexed object has no source file');
    if(!record.cab||record.pathId===undefined){result.add(path.normalize(record.source));continue;}
    const key=`${record.type??'object'}:${record.cab}:${String(record.pathId)}`;
    if(!identified.has(key))identified.set(key,[]);identified.get(key).push(path.normalize(record.source));
  }
  for(const alternatives of identified.values())if(!alternatives.some(p=>result.has(p)))result.add([...alternatives].sort()[0]);
  return [...result];
}
module.exports={referenceSourceFiles};
