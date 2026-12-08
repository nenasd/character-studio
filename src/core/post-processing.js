import {WebGLRenderTarget,HalfFloatType,LinearSRGBColorSpace,Vector2,NoToneMapping,LinearToneMapping,ReinhardToneMapping,ACESFilmicToneMapping,AgXToneMapping,NeutralToneMapping} from 'three';
import {OutputPass} from 'three/addons/postprocessing/OutputPass.js';
import {UnrealBloomPass} from 'three/addons/postprocessing/UnrealBloomPass.js';
import {postDefaults,postSettings,postTargetBudget,hdrSamples} from './post-settings.js';
import {renderDepthFadePrepass,endDepthFadeFrame} from './depth-fade.js';
const tones={none:NoToneMapping,linear:LinearToneMapping,reinhard:ReinhardToneMapping,aces:ACESFilmicToneMapping,agx:AgXToneMapping,neutral:NeutralToneMapping};

export function createPostProcessing({renderer,scene,camera,maxBytes=256*1024**2}){
 const supported=renderer.extensions.has('EXT_color_buffer_float'),gl=renderer.getContext();let samples=0;
 if(supported)try{samples=hdrSamples(gl.getInternalformatParameter(gl.RENDERBUFFER,gl.RGBA16F,gl.SAMPLES),gl.getInternalformatParameter(gl.RENDERBUFFER,gl.DEPTH_COMPONENT24,gl.SAMPLES),renderer.capabilities.maxSamples);}catch{/* No verified common sample count: use single-sample HDR. */}
 let settings=postDefaults(),target=null,bloom=null,output=null,disposed=false,reason=supported?null:'hdr-color-buffer-unsupported',allocation={bytes:0},dimensions={width:1,height:1};
 function release(){target?.dispose();target=null;bloom?.dispose();bloom=null;output?.dispose();output=null;}
 function resize(){
  if(disposed)return;const size=renderer.getDrawingBufferSize(new Vector2()),width=Math.max(1,Math.floor(size.x)),height=Math.max(1,Math.floor(size.y));dimensions={width,height};
  allocation=postTargetBudget(width,height,samples,settings.bloom.enabled,renderer.capabilities.maxTextureSize,maxBytes);
  reason=!supported?'hdr-color-buffer-unsupported':!allocation.allowed?allocation.reason:null;
  if(reason){release();return;}
  if(!target){target=new WebGLRenderTarget(width,height,{type:HalfFloatType,depthBuffer:true,stencilBuffer:false,samples});target.texture.colorSpace=LinearSRGBColorSpace;target.texture.name='Studio.LinearHDR';target.texture.generateMipmaps=false;}
  else if(target.width!==width||target.height!==height){target.setSize(width,height);bloom?.setSize(width,height);}
  const previous=renderer.getRenderTarget();let complete;try{renderer.setRenderTarget(target);complete=gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE;}finally{renderer.setRenderTarget(previous);}
  if(!complete){reason='hdr-framebuffer-incomplete';release();return;}
  if(!output){output=new OutputPass();output.renderToScreen=true;
   output.uniforms.studioSaturation={value:1};output.uniforms.studioContrast={value:1};output.uniforms.studioNoToneExposure={value:1};
   output.material.fragmentShader=output.material.fragmentShader.replace('uniform sampler2D tDiffuse;','uniform sampler2D tDiffuse;\nuniform float studioSaturation;\nuniform float studioContrast;\nuniform float studioNoToneExposure;').replace('// tone mapping',`// Viewer grading in linear light, before the single display transform.
     float luma=dot(gl_FragColor.rgb,vec3(0.2126,0.7152,0.0722));
     gl_FragColor.rgb=mix(vec3(luma),gl_FragColor.rgb,studioSaturation);
     gl_FragColor.rgb=max(vec3(0.0),(gl_FragColor.rgb-vec3(0.18))*studioContrast+vec3(0.18))*studioNoToneExposure;
     // tone mapping`);
  }
  if(settings.bloom.enabled&&!bloom){bloom=new UnrealBloomPass(new Vector2(width,height),settings.bloom.strength,settings.bloom.radius,settings.bloom.threshold);bloom.renderToScreen=false;}
  if(!settings.bloom.enabled&&bloom){bloom.dispose();bloom=null;}
 }
 function set(patch){const next=postSettings(patch,settings);settings=next;renderer.toneMapping=tones[next.toneMapping];renderer.toneMappingExposure=next.exposure;resize();return state();}
 function render(){
  if(disposed)throw Error('Post-processing pipeline disposed');
  renderDepthFadePrepass(renderer,scene,camera);
  try{renderFrame();}finally{endDepthFadeFrame();}
 }
 function renderFrame(){
  if(!target){const tone=renderer.toneMapping;try{if(tone===NoToneMapping)renderer.toneMapping=LinearToneMapping;renderer.render(scene,camera);}finally{renderer.toneMapping=tone;}return;}
  const previous=renderer.getRenderTarget();
  try{
   renderer.setRenderTarget(target);renderer.render(scene,camera);
   if(bloom){Object.assign(bloom,settings.bloom);bloom.render(renderer,null,target,0,false);}
   output.uniforms.studioSaturation.value=settings.grading.saturation;output.uniforms.studioContrast.value=settings.grading.contrast;
   output.uniforms.studioNoToneExposure.value=settings.toneMapping==='none'?settings.exposure:1;
   output.render(renderer,null,target);
  }finally{renderer.setRenderTarget(previous);}
 }
 function state(){return {version:1,origin:'viewer',sourceSettingsRecovered:false,originalPipelineReproduced:false,mode:target?'linear-hdr-composite-then-output':'direct-output-fallback',reason,settings:structuredClone(settings),dimensions:{...dimensions},samples:target?samples:0,estimatedTargetBytes:target?allocation.bytes:0,targetBudgetBytes:maxBytes,bloomAllocated:!!bloom,displayTransformCount:target?1:null};}
 set({});return {set,state,render,resize,linearTarget:()=>target,dispose(){if(disposed)return;disposed=true;release();}};
}
