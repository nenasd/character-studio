const path = require('node:path');
const crypto = require('node:crypto');
function motionPlan(catalog, entry, requestedClass) {
  const groups=catalog.animationFamilies[entry.family]??{};
  const classGroup=Object.keys(groups).find(k=>k.toLowerCase()===String(requestedClass??entry.classCode).toLowerCase());
  const paths=[...new Set([...(groups.NonBattle??[]),...(groups[classGroup]??[]),...(entry.animationSelection?.skinSpecificPackages??[]).filter(p=>path.posix.basename(p).toLowerCase().startsWith(String(classGroup).toLowerCase()+'_'))])];
  const priority=p=>{const n=path.posix.basename(p,'.uasset');return /^Stand$/i.test(n)?0:/^Run$/i.test(n)?1:/NormalAtk1_Action$/i.test(n)?2:/^Greet$/i.test(n)?3:4;};
  paths.sort((a,b)=>priority(a)-priority(b)||a.localeCompare(b));
  return {classGroup,paths,signature:crypto.createHash('sha256').update(JSON.stringify([...paths].sort())).digest('hex'),policy:'family-class-all-v1'};
}
module.exports={motionPlan};
