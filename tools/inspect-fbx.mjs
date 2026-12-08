import fs from 'node:fs/promises';
import path from 'node:path';
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { listControlBones } from '../src/core/rig.js';
const [input,output]=process.argv.slice(2);
if(!input||!output)throw new Error('Usage: node --max-old-space-size=8192 tools/inspect-fbx.mjs input.fbx report.json');
globalThis.window={URL};
const manager=new THREE.LoadingManager();
// Metadata probe only; this does not claim texture rendering success.
manager.addHandler(/.*/, {path:'',setPath(){return this;},load(){return new THREE.Texture();}});
const bytes=await fs.readFile(input);
const root=new FBXLoader(manager).parse(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
const bones=[],meshes=[],materials=new Set();
root.traverse(n=>{if(n.isBone)bones.push(n.name);if(n.isMesh){meshes.push({name:n.name,vertices:n.geometry.attributes.position?.count,skinned:!!n.isSkinnedMesh,bones:n.skeleton?.bones.length});for(const m of [].concat(n.material??[]))materials.add(m.name);}});
const controls=listControlBones(root);
const report={input,bytes:bytes.length,bones:controls.map(b=>b.name),rawBoneCount:bones.length,meshes,materials:[...materials],clips:root.animations.map(c=>({name:c.name,duration:c.duration,tracks:c.tracks.length})),textureRenderingVerified:false};
await fs.mkdir(path.dirname(output),{recursive:true});await fs.writeFile(output,JSON.stringify(report,null,2));
console.log(JSON.stringify({bones:controls.length,rawBoneCount:bones.length,meshes:meshes.length,vertices:meshes.reduce((sum,m)=>sum+m.vertices,0),clips:report.clips.length,firstClips:report.clips.slice(0,8),output},null,2));
