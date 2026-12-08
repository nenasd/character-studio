// Source component instances are distinct from reusable mesh assets.
export function orderAssemblyInstances(parts,primaryInstance){
 if(typeof primaryInstance!=='string'||!primaryInstance)throw Error('Primary component identity is required');
 const byId=new Map();
 for(const part of parts){if(typeof part.instanceId!=='string'||!part.instanceId||part.instanceId===primaryInstance||byId.has(part.instanceId))throw Error('Missing or duplicate component instance identity');if(!part.attachment||part.attachment.instanceId!==part.instanceId||typeof part.attachment.parentInstance!=='string'||!part.attachment.parentInstance)throw Error('Missing or inconsistent component attachment identity');byId.set(part.instanceId,part);}
 const ordered=[],done=new Set([primaryInstance]),visiting=new Set();
 const visit=part=>{if(done.has(part.instanceId))return;if(visiting.has(part.instanceId))throw Error('Cyclic component attachment');visiting.add(part.instanceId);
  const parent=part.attachment.parentInstance;if(!done.has(parent)){const owner=byId.get(parent);if(!owner)throw Error('Missing component attachment parent: '+parent);visit(owner);}
  visiting.delete(part.instanceId);done.add(part.instanceId);ordered.push(part);
 };
 for(const part of parts)visit(part);return ordered;
}
