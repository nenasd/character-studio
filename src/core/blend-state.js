// Engine-neutral source compositing contract. Parsing adapters supply states.
const factors=new Set(['zero','one','source-color','one-minus-source-color','destination-color','one-minus-destination-color','source-alpha','one-minus-source-alpha','destination-alpha','one-minus-destination-alpha','source-alpha-saturate']);
const operations=new Set(['add','subtract','reverse-subtract','min','max']);
export function validateBlendState(state){
 if(state?.version!==1||!['rgb','rgba'].includes(state.writeMask)||typeof state.depthWrite!=='boolean')throw Error('Unsupported source blend contract');
 for(const [name,part] of [['color',state.color],['alpha',state.alpha]])if(!part||!operations.has(part.operation)||!factors.has(part.source)||!factors.has(part.destination)||part.destination==='source-alpha-saturate'||name==='alpha'&&part.source==='source-alpha-saturate')throw Error('Invalid source blend factors');
 if(state.writeMask==='rgb'&&(state.alpha.operation!=='add'||state.alpha.source!=='zero'||state.alpha.destination!=='one'))throw Error('RGB-only source blend must preserve destination alpha');
 return state;
}
export function blendNeedsDestination(state){validateBlendState(state);return !(state.color.operation==='add'&&state.color.source==='one'&&state.color.destination==='zero');}
