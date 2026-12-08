import {readSourceMorphAnimations} from './core/source-morph-tracks.js';
import {readSourceRenderContexts} from './core/source-render-contexts.js';
import {applySourceVertexAttributes} from './core/source-vertex-attributes.js';
import {alignFbxMaterialTextures} from './core/fbx-material-textures.js';
import {restoreSourcePrefabPose} from './core/source-prefab-pose.js';
import {applySourceSkinBindings} from './core/source-skin-bindings.js';
import {applySourceMaterialPasses} from './core/source-material-passes.js';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {FBXLoader} from 'three/addons/loaders/FBXLoader.js';
import {prepareAion2AppearanceColors} from './core/aion2-appearance-colors.js';
import {markSourceNodes} from './core/mesh-visibility.js';
import {applySourceTextureMetadata} from './core/source-textures.js';
import {prepareCompiledOpacity} from './core/depth-fade.js';
import {applySourceSurfaces} from './core/source-surface.js';
import {prepareSourceOutlines,recordOptionalFailure} from './core/source-outline.js';
import {validateSecondaryPhysics} from './core/chain-physics.js';
import {inspectModelBytes} from './core/load-budget.js';
import {ResourceScope} from './core/resource-scope.js';
import {closeSourceOpacityPreviews} from './core/source-opacity.js';
import {closeSourceMatcapPreviews} from './core/source-matcap.js';
import {closeSourceStateBlends} from './core/source-state-blend.js';

export function disposeModelRoot(root) {
  closeSourceOpacityPreviews(root);
  closeSourceMatcapPreviews(root);
  closeSourceStateBlends(root);
  const scope=root._studioResources??new ResourceScope();
  scope.root(root);
  scope.dispose();
}

export async function parseAsset(name, files,budget,{appearance=true}={}) {
  const data = files.get(name); if (!data) throw new Error(`파일 누락: ${name}`);
  inspectModelBytes(name,data,budget);
  const scope=new ResourceScope(),ownedRoots=[];
  const urls = new Map(), manager = new THREE.LoadingManager(); let unknown;
  const gltfLoader=()=>new GLTFLoader(manager).register(parser=>scope.parser(parser,budget));
  const own=root=>{ownedRoots.push(root);root._studioResources=scope;scope.root(root);return root;};
  let resourcesStarted=false,resolveResources;
  const resourcesReady=new Promise(resolve=>{resolveResources=resolve;});
  const resourceErrors=[];
  manager.onStart=()=>{resourcesStarted=true;};manager.onLoad=()=>{for(const root of ownedRoots)scope.root(root);resolveResources();};manager.onError=url=>resourceErrors.push(url);
  const base = name.includes('/') ? name.slice(0, name.lastIndexOf('/') + 1) : '';
  manager.setURLModifier(url => {
    if(url.startsWith('data:')){budget.dataUri(url);return url;}if(url.startsWith('blob:'))return url;
    if (/^(https?:|file:)/i.test(url)) throw new Error('외부 리소스 대신 텍스처·버퍼를 함께 전달하세요.');
    const decoded = decodeURIComponent(url).replace(/^\.\//,'');
    const candidate = files.has(decoded) ? decoded : files.has(base + decoded) ? base + decoded : [...files.keys()].find(k=>k.split('/').pop()===decoded.split('/').pop());
    if (!candidate) { unknown=url; throw new Error(`텍스처·버퍼 파일 누락: ${url}`); }
    if (!urls.has(candidate)){const bytes=files.get(candidate);if(/\.(png|jpe?g|webp)$/i.test(candidate))budget.image(candidate,bytes);urls.set(candidate, URL.createObjectURL(new Blob([bytes])));}
    return urls.get(candidate);
  });
  const buffer = data.byteOffset===0&&data.byteLength===data.buffer.byteLength?data.buffer:data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  try {
    if (/\.fbx$/i.test(name)) {
      const root = own(new FBXLoader(manager).parse(buffer, ''));
      if(appearance&&files.has('source-mesh-attributes.json')){const meta=JSON.parse(new TextDecoder().decode(files.get('source-mesh-attributes.json')));if(meta.buffer){if(!files.has(meta.buffer.file))throw Error('Source vertex attributes missing');applySourceVertexAttributes(root,meta,files.get(meta.buffer.file));}}
      if(appearance&&files.has('source-skin-bindings.json')){const bindings=JSON.parse(new TextDecoder().decode(files.get('source-skin-bindings.json')));applySourceSkinBindings(root,bindings);if(bindings.sourcePose)restoreSourcePrefabPose(root,bindings.sourcePose);}
      if(appearance&&files.has('unity-materials.gltf')){
        const materialGltf=await gltfLoader().parseAsync(new TextDecoder().decode(files.get('unity-materials.gltf')),'');
        const replacements=await materialGltf.parser.getDependencies('material'),byName=new Map(replacements.map(m=>[m.name,m]));
        if(budget.failure)throw budget.failure;
        const transferred=new Map();
        function replacement(original){
          if(transferred.has(original))return transferred.get(original);
          const target=byName.get(original.name);if(!target)return original;
          const policy=target.userData.studioUnityConversion;
          if(!policy?.standardContract&&!policy?.staticFragmentOutput){
            if(!policy?.colorApplied&&original.color)target.color.copy(original.color);
            for(const key of ['map','normalMap','emissiveMap'])if(!target[key]&&original[key])target[key]=original[key];
            if(original.normalScale&&target.normalMap===original.normalMap)target.normalScale.copy(original.normalScale);
            if(original.emissive)target.emissive.copy(original.emissive);
            if(!policy?.opacityApplied){target.opacity=original.opacity;target.transparent=original.transparent;target.alphaTest=original.alphaTest;}
            if(!policy?.cullingApplied)target.side=original.side;
          }
          transferred.set(original,target);return target;
        }
        root.traverse(n=>{if(n.material)n.material=Array.isArray(n.material)?n.material.map(replacement):replacement(n.material);});
        if(files.has('source-renderer-materials.json'))applySourceMaterialPasses(root,JSON.parse(new TextDecoder().decode(files.get('source-renderer-materials.json'))),byName);
        applySourceTextureMetadata(root);await applySourceSurfaces({...materialGltf,scene:root});await prepareCompiledOpacity({...materialGltf,scene:root});alignFbxMaterialTextures(root);
      }
      if(resourcesStarted){let timer;try{await Promise.race([resourcesReady,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('FBX 텍스처 로딩 시간이 초과되었습니다.')),15000);})]);}finally{clearTimeout(timer);}}
      if(budget.failure)throw budget.failure;
      if (unknown) throw new Error(`리소스 누락: ${unknown}`);
      if(resourceErrors.length)throw new Error(`FBX 텍스처를 읽지 못했습니다: ${resourceErrors.length}개`);
      if(appearance&&files.has('source-render-contexts.json'))readSourceRenderContexts(root,files.get('source-render-contexts.json'));
      scope.root(root);scope.prune(root);root._studioLoadBudget=budget;return { root, clips:root.animations ?? [] };
    }
    const gltf = await gltfLoader().parseAsync(buffer, '');if(budget.failure)throw budget.failure;own(gltf.scene);markSourceNodes(gltf);readSourceMorphAnimations(gltf);
    if(appearance)gltf.scene.traverse(node=>{
      if(node.isMesh&&node.geometry?.userData?.studioSourceSectionHidden===true)node.visible=false;
    });
    if(appearance){applySourceTextureMetadata(gltf.scene);await applySourceSurfaces(gltf);await prepareCompiledOpacity(gltf);await prepareSourceOutlines(gltf);await prepareAion2AppearanceColors(gltf);}
    const alphaMaterials=new Set();gltf.scene.traverse(n=>{for(const m of [].concat(n.material??[]))if(Number.isInteger(m.userData?.studioAlphaTexture))alphaMaterials.add(m);});
    await Promise.all([...alphaMaterials].map(async m=>{const texture=await gltf.parser.getDependency('texture',m.userData.studioAlphaTexture);texture.colorSpace=THREE.NoColorSpace;m.alphaMap=texture;m.needsUpdate=true;}));
    if(appearance&&files.has('source-render-contexts.json'))readSourceRenderContexts(gltf.scene,files.get('source-render-contexts.json'));
    if(appearance&&files.has('source-secondary-physics.json')){try{gltf.scene.userData.studioSecondaryPhysicsDoc=validateSecondaryPhysics(JSON.parse(new TextDecoder().decode(files.get('source-secondary-physics.json'))));}catch(error){recordOptionalFailure(gltf.scene,'secondary-physics-read','source-secondary-physics.json',error);}}
    scope.root(gltf.scene);scope.prune(gltf.scene);gltf.scene._studioLoadBudget=budget;return { root:gltf.scene, clips:gltf.animations };
  } catch(error){manager.abort();for(const root of ownedRoots){closeSourceOpacityPreviews(root);closeSourceMatcapPreviews(root);closeSourceStateBlends(root);scope.root(root);}scope.dispose();throw budget.failure??error;}
  finally { for (const url of urls.values()) URL.revokeObjectURL(url); }
}
