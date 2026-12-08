// Own even displaced/unused materials and asynchronous texture results.
export class ResourceScope {
 constructor(){this.closed=false;this.geometries=new Set();this.materials=new Set();this.textures=new Set();this.skeletons=new Set();this.disposed=new WeakSet();this.closedImages=new WeakSet();}
 release(value){if(!value||this.disposed.has(value))return;this.disposed.add(value);value.dispose?.();}
 closeImage(value){if(!value||typeof value!=='object'||this.closedImages.has(value))return;this.closedImages.add(value);value.close?.();}
 texture(t){if(!t?.isTexture)return t;if(this.closed){this.release(t);for(const image of [].concat(t.image??[]))this.closeImage(image);}else this.textures.add(t);return t;}
 material(m){if(!m)return;for(const t of [...Object.values(m),...Object.values(m.uniforms??{}).map(u=>u?.value)])this.texture(t);if(this.closed)this.release(m);else this.materials.add(m);}
 root(root){root?.traverse?.(n=>{if(n.geometry){if(this.closed)this.release(n.geometry);else this.geometries.add(n.geometry);}for(const m of [].concat(n.material??[]))this.material(m);if(n.isSkinnedMesh&&n.skeleton){if(this.closed)this.release(n.skeleton);else this.skeletons.add(n.skeleton);}});return root;}
 prune(root){const used=new ResourceScope();used.root(root);const images=new Set([...used.textures].flatMap(t=>[].concat(t.image??[])));let released=0;
  for(const [owned,live]of [[this.materials,used.materials],[this.geometries,used.geometries],[this.skeletons,used.skeletons]])for(const value of owned)if(!live.has(value)){this.release(value);owned.delete(value);released++;}
  for(const texture of this.textures)if(!used.textures.has(texture)){this.release(texture);for(const image of [].concat(texture.image??[]))if(!images.has(image))this.closeImage(image);this.textures.delete(texture);released++;}return released;}
 parser(parser,budget){const buffers=parser.json.buffers??[];if(buffers.some(b=>!Number.isSafeInteger(b.byteLength)||b.byteLength<0))throw Error('잘못된 모델 버퍼 크기입니다.');budget.model?.(buffers.reduce((n,b)=>n+b.byteLength*2,0));const get=parser.getDependency.bind(parser);parser.getDependency=(type,index)=>get(type,index).then(value=>{if(type==='texture')this.texture(value);else if(type==='material')this.material(value);else if(type==='mesh'||type==='scene')this.root(value);return value;});
  const image=parser.loadTextureImage.bind(parser);parser.loadTextureImage=async(...args)=>{const def=parser.json.images[args[1]];if(def?.bufferView!==undefined){const data=await parser.getDependency('bufferView',def.bufferView);budget.image('embedded:'+args[1],new Uint8Array(data));}return image(...args);};
  return {name:'STUDIO_resource_scope'};
 }
 dispose(){if(this.closed)return;this.closed=true;for(const m of this.materials){this.material(m);this.release(m);}for(const g of this.geometries)this.release(g);for(const s of this.skeletons)this.release(s);for(const t of this.textures)this.texture(t);this.geometries.clear();this.materials.clear();this.skeletons.clear();this.textures.clear();}
}
