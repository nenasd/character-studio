import * as T from 'three';
import {applySourceBlend} from '../src/core/source-blend.js';
import {applySourceMaterialPasses} from '../src/core/source-material-passes.js';
window.runBlendProbe=()=>{
 const renderer=new T.WebGLRenderer({alpha:true,premultipliedAlpha:false});renderer.setSize(8,8);renderer.toneMapping=T.NoToneMapping;
 const target=new T.WebGLRenderTarget(8,8,{type:T.UnsignedByteType,format:T.RGBAFormat});target.texture.colorSpace=T.NoColorSpace;
 const camera=new T.OrthographicCamera(-1,1,1,-1,.1,10);camera.position.z=2;
 const base=[.4,.5,.6,.7],src=[.2,.3,.1,.25],results=[];
 const state=(source,destination,operation='add',alpha={operation:'add',source:'zero',destination:'one'})=>({version:1,writeMask:'rgba',depthWrite:false,color:{source,destination,operation},alpha});
 const mat=(rgba,blend)=>{const m=new T.MeshBasicMaterial({color:new T.Color().setRGB(...rgba.slice(0,3)),opacity:rgba[3],toneMapped:false,depthTest:false});if(blend)applySourceBlend(m,blend);return m;};
 const pixel=scene=>{renderer.setRenderTarget(target);renderer.setClearColor(new T.Color().setRGB(...base.slice(0,3)),base[3]);renderer.clear();renderer.render(scene,camera);const p=new Uint8Array(4);renderer.readRenderTargetPixels(target,4,4,1,1,p);return [...p];};
 const cases=[['add',state('one','one'),base.map((x,i)=>i===3?x:x+src[i])],['alpha-add',state('source-alpha','one'),base.map((x,i)=>i===3?x:x+src[i]*src[3])],['multiply',state('destination-color','zero'),base.map((x,i)=>i===3?x:x*src[i])],['screen',state('one','one-minus-source-color'),base.map((x,i)=>i===3?x:src[i]+x*(1-src[i]))],['reverse-subtract',state('one','one','reverse-subtract'),base.map((x,i)=>i===3?x:x-src[i])],['min',state('one','one','min'),base.map((x,i)=>i===3?x:Math.min(x,src[i]))],['max',state('one','one','max'),base.map((x,i)=>i===3?x:Math.max(x,src[i]))],['separate-alpha',state('one','one','add',{operation:'add',source:'one',destination:'zero'}),base.map((x,i)=>i===3?src[3]:x+src[i])]];
 for(const [name,blend,expected] of cases){const scene=new T.Scene(),m=mat(src,blend),g=new T.PlaneGeometry(2,2);scene.add(new T.Mesh(g,m));const actual=pixel(scene),want=expected.map(x=>Math.round(Math.max(0,Math.min(1,x))*255));results.push({name,actual,expected:want,passed:actual.every((v,i)=>Math.abs(v-want[i])<=2)});g.dispose();m.dispose();}
 // Original same-mesh material slots: opaque base, multiply overlay, additive overlay.
 const scene=new T.Scene(),root=new T.Group();root.name='Root';scene.add(root);const g=new T.PlaneGeometry(2,2),mesh=new T.Mesh(g,mat(base));mesh.name='Surface';root.add(mesh);
 const materials=new Map([['base',mat(base)],['mul',mat(src,state('destination-color','zero'))],['add',mat(src,state('one','one'))]]);
 applySourceMaterialPasses(root,{schemaVersion:1,basis:'synthetic-independent',renderers:[{path:'Root/Surface',submeshIndexCounts:[6],slots:['base','mul','add']}]},materials);
 const actual=pixel(scene),expected=base.map((v,i)=>Math.round((i===3?1:v*src[i]+src[i])*255));results.push({name:'same-mesh-original-pass-order',actual,expected,passed:actual.every((v,i)=>Math.abs(v-expected[i])<=2),groups:mesh.geometry.groups});
 for(const m of mesh.material)m.dispose();for(const m of materials.values())m.dispose();g.dispose();target.dispose();renderer.dispose();return results;
};

