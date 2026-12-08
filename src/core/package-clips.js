// Parse each external animation source once. Source identities and manifest ordering stay independent.
export async function collectPackageClips({parsed,model,motions=[],parse,dispose}){
 const groups=new Map(),resolved=new Array(motions.length),clips=[...parsed.clips];
 for(const [index,motion] of motions.entries()){if(!groups.has(motion.file))groups.set(motion.file,[]);groups.get(motion.file).push({index,motion});}
 for(const [file,rows] of groups){const asset=file===model?parsed:await parse(file);const used=new Set();
  try{for(const {index,motion} of rows){let clip=typeof motion.clip==='number'?asset.clips[motion.clip]:asset.clips.find(c=>c.name===motion.clip)??(asset.clips.length===1?asset.clips[0]:null);if(!clip)throw Error('모션을 찾을 수 없습니다: '+motion.id);if(asset!==parsed&&used.has(clip))clip=clip.clone();else used.add(clip);resolved[index]=clip;}}
  finally{if(asset!==parsed)dispose(asset.root);}
 }
 for(const [index,motion] of motions.entries()){const clip=resolved[index];clip.name=motion.name??clip.name;if(motion.source)clip.userData={...clip.userData,sourceKey:motion.source+'#'+clip.name,association:motion.association};if(!clips.includes(clip))clips.push(clip);}
 return clips;
}
