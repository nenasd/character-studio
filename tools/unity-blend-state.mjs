import {validateBlendState} from '../src/core/blend-state.js';
const factors=['zero','one','destination-color','source-color','one-minus-destination-color','source-alpha','one-minus-source-color','destination-alpha','one-minus-destination-alpha','source-alpha-saturate','one-minus-source-alpha'];
const operations=['add','subtract','reverse-subtract','min','max'];
export function unityBlendState(state,source){
 const values={...source.floats,...source.ints},read=p=>p?.name&&p.name!=='<noninit>'?values[p.name]:p?.val,b=state?.blend?.[0];if(!b)return null;
 const src=read(b.srcBlend),dst=read(b.destBlend),op=read(b.blendOp),mask=read(b.colMask),depth=read(state.zWrite);if(![14,15].includes(mask)||![0,1].includes(depth)||state.alphaToMask&&read(state.alphaToMask)!==0)return null;
 const part=(s,d,o)=>[s,d,o].every(Number.isInteger)&&factors[s]&&factors[d]&&operations[o]?{operation:operations[o],source:factors[s],destination:factors[d]}:null;
 const color=part(src,dst,op),alpha=mask===14?{operation:'add',source:'zero',destination:'one'}:part(read(b.srcBlendAlpha),read(b.destBlendAlpha),read(b.blendOpAlpha));if(!color||!alpha)return null;
 const result={version:1,writeMask:mask===14?'rgb':'rgba',color,alpha,depthWrite:depth===1};try{return validateBlendState(result);}catch{return null;}
}
