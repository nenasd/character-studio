export const postDefaults=()=>({toneMapping:'aces',exposure:1.25,bloom:{enabled:false,strength:.35,radius:.4,threshold:1},grading:{saturation:1,contrast:1}});
export const toneNames=['none','linear','reinhard','aces','agx','neutral'];
export function hdrSamples(colorCounts,depthCounts,maximum=4){return Math.max(0,...Array.from(colorCounts??[]).filter(n=>Number.isInteger(n)&&n>0&&n<=4&&n<=maximum&&Array.from(depthCounts??[]).includes(n)));}
export function postSettings(patch={},previous=postDefaults()){
 if(!patch||typeof patch!=='object'||Array.isArray(patch))throw Error('Invalid post-processing settings');
 const allowed=(value,keys)=>{if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!keys.includes(k)))throw Error('Unknown post-processing field');};
 allowed(patch,['toneMapping','exposure','bloom','grading']);if(patch.bloom!==undefined)allowed(patch.bloom,['enabled','strength','radius','threshold']);if(patch.grading!==undefined)allowed(patch.grading,['saturation','contrast']);
 const next={...previous,...patch,bloom:{...previous.bloom,...patch.bloom},grading:{...previous.grading,...patch.grading}},number=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max;
 if(!toneNames.includes(next.toneMapping)||!number(next.exposure,.1,3)||typeof next.bloom.enabled!=='boolean'||!number(next.bloom.strength,0,2)||!number(next.bloom.radius,0,1)||!number(next.bloom.threshold,0,10)||!number(next.grading.saturation,0,2)||!number(next.grading.contrast,0,2))throw Error('Post-processing setting out of range');
 return next;
}
// Conservative GPU working-set estimate. This never lowers source texture quality.
export function postTargetBudget(width,height,samples,bloom,maxTextureSize=16384,maxBytes=256*1024**2){
 if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||width>maxTextureSize||height>maxTextureSize||!Number.isInteger(samples)||samples<0||samples>4)return {allowed:false,reason:'invalid-or-unsupported-viewport-size',bytes:0};
 // RGBA16F + depth, resolved plus MSAA attachments. Bloom includes default depth buffers and allocation overhead.
 let bloomBytes=0;if(bloom){let w=Math.max(1,Math.round(width/2)),h=Math.max(1,Math.round(height/2));let pixels=w*h;for(let i=0;i<5;i++){pixels+=2*w*h;w=Math.max(1,Math.round(w/2));h=Math.max(1,Math.round(h/2));}bloomBytes=pixels*12+64*1024;}
 const bytes=width*height*12*(samples+1)+bloomBytes;
 return {allowed:bytes<=maxBytes,reason:bytes<=maxBytes?null:'postprocessing-target-budget-exceeded',bytes};
}
