import fs from 'node:fs/promises';
import path from 'node:path';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RigController } from '../src/core/rig.js';
const input=process.argv[2],doc=JSON.parse(await fs.readFile(input,'utf8'));
for(const b of doc.buffers)b.uri='data:application/octet-stream;base64,'+(await fs.readFile(path.resolve(path.dirname(input),b.uri))).toString('base64');
delete doc.materials;delete doc.textures;delete doc.images;
for(const m of doc.meshes)for(const p of m.primitives)delete p.material;
globalThis.ProgressEvent=class{constructor(type,options){Object.assign(this,{type},options);}};
const {scene,animations}=await new GLTFLoader().parseAsync(JSON.stringify(doc),'');
const rig=new RigController(scene,animations);
function describe(label){scene.updateMatrixWorld(true);const meshes=[];scene.traverse(m=>{if(m.isSkinnedMesh){m.skeleton.update();const box=new THREE.Box3();for(let i=0;i<m.geometry.attributes.position.count;i+=11)box.expandByPoint(m.getVertexPosition(i,new THREE.Vector3()).applyMatrix4(m.matrixWorld));meshes.push({name:m.name,world:box.min.toArray().concat(box.max.toArray()),matrixWorld:m.matrixWorld.toArray(),bone0:m.skeleton.bones[0]?.name,ibm0:m.skeleton.boneInverses[0]?.toArray()});}});return{label,meshes,bones:rig.bones.slice(0,5).map(b=>({name:b.name,p:b.position.toArray(),q:b.quaternion.toArray(),s:b.scale.toArray()}))};}
const result=[describe('rest')];
rig.selectClip(0);rig.seek(0);result.push(describe('walk0'));rig.seek(.2);result.push(describe('walk.2'));
console.log(JSON.stringify(result,null,2));
