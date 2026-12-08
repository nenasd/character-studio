import {isVerifiedAuxiliaryPreview} from './unity-pass-roles.js';
import {SRGBColorSpace,NoColorSpace,AdditiveBlending} from 'three';
import {applySourceBlend} from './source-blend.js';
import {applyDepthFadeMaterials} from './depth-fade.js';

// glTF supplies standard semantic defaults. Preserve additional cooked texture
// metadata when a source uses linear color or Unreal's DirectX normal convention.
export function applySourceTextureMetadata(root){
  const visited=new Set(),variants=new Map();
  root.traverse(node=>{
    for(const material of [].concat(node.material??[])){
      if(visited.has(material))continue;visited.add(material);
      if(material.userData?.studioUnityBlend?.mode==='additive'){material.blending=AdditiveBlending;material.transparent=true;material.depthWrite=false;material.needsUpdate=true;}
      if(material.userData?.studioBlend)applySourceBlend(material,material.userData.studioBlend);
      if(typeof material.userData?.studioUnityDepthWrite==='boolean')material.depthWrite=material.userData.studioUnityDepthWrite;
      // Unreal vertex colors are shader inputs, often masks. The generic glTF
      // exporter retains them without proving a BaseColor multiplication.
      // Keep the attribute intact for future shader recovery, but do not turn
      // zero-valued mask data into black skin in the fallback PBR material.
      const state=material.userData?.studioMaterialState;
      const preview=material.userData?.studioPreviewPass;
      if(isVerifiedAuxiliaryPreview(preview)){
        // Keep the mesh and shadow participation; an offscreen auxiliary pass
        // is not a fallback white surface or camera-depth occluder.
        material.colorWrite=false;material.depthWrite=false;material.userData.studioPreviewPassApplied=true;
      }
      if(preview?.version===1&&preview.mode==='suppress-opaque-placeholder'&&preview.status==='unresolved'&&preview.sourceBlendMode==='BLEND_Translucent'&&preview.sourceShadingModel==='MSM_Unlit'&&preview.basis==='unrecovered-translucent-rgba-without-color-input'){
        material.colorWrite=false;material.depthWrite=false;material.userData.studioPreviewPassApplied=true;
      }
      const policy=state?.vertexColorPolicy;
      if(policy==='preserve-as-source-data'||(!policy&&state?.sourceShaderReproduced===false&&/^MSM_/.test(state.shadingModel??''))){
        if(material.vertexColors){material.vertexColors=false;material.needsUpdate=true;}
      }
      for(const [property,info] of Object.entries(material.userData?.studioTextureBindings??{})){
        const texture=material[property];if(!texture?.isTexture||!['map','normalMap','aoMap','emissiveMap','roughnessMap','metalnessMap'].includes(property))continue;
        const colorSpace=info.srgb?SRGBColorSpace:NoColorSpace;
        if(texture.colorSpace!==colorSpace){
          const key=texture.uuid+':'+colorSpace;let variant=variants.get(key);
          if(!variant){variant=texture.clone();variant.colorSpace=colorSpace;variant.needsUpdate=true;variants.set(key,variant);}material[property]=variant;
        }
        if(property==='normalMap'&&info.normalConvention==='directx')material.normalScale.y=-Math.abs(material.normalScale.y);
      }
    }
  });
  // Compiled-shader depth-fade layers replace their placeholder glTF material (fail-soft: invalid records are ignored).
  applyDepthFadeMaterials(root);
}
