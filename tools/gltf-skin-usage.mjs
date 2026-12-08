import fs from 'node:fs/promises';
import path from 'node:path';
const components={5121:{bytes:1,get:'getUint8',max:255},5123:{bytes:2,get:'getUint16',max:65535},5125:{bytes:4,get:'getUint32',max:4294967295},5126:{bytes:4,get:'getFloat32'}};
export async function loadGltfBuffers(doc,directory){
  const base=path.resolve(directory);
  return Promise.all((doc.buffers??[]).map(async b=>{
    if(b.uri?.startsWith('data:'))return Buffer.from(b.uri.slice(b.uri.indexOf(',')+1),'base64');
    if(!b.uri||/^[a-z]+:/i.test(b.uri))throw Error('부품 스킨 버퍼 경로를 확인할 수 없습니다.');
    const file=path.resolve(base,b.uri);if(!file.startsWith(base+path.sep))throw Error('부품 버퍼 경로가 출력 폴더를 벗어났습니다.');
    return fs.readFile(file);
  }));
}
function readAccessor(doc,index,buffers){
  const a=doc.accessors?.[index],component=components[a?.componentType],width={SCALAR:1,VEC4:4}[a?.type];
  if(!a||!component||!width||!Number.isSafeInteger(a.count)||a.count<0||a.count*width>50000000)throw Error('부품 스킨 접근자 형식이 잘못됐습니다.');
  const result=new Float64Array(a.count*width);
  function read(viewIndex,offset,count,stride,type,normalized=false){
    const view=doc.bufferViews?.[viewIndex],buffer=buffers[view?.buffer],spec=components[type];
    if(!view||!buffer||!spec)throw Error('부품 스킨 버퍼가 누락됐습니다.');
    const start=(view.byteOffset??0)+offset,step=stride??spec.bytes*count;
    if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(view.byteOffset??0)||!Number.isSafeInteger(view.byteLength)||view.byteLength<0||!Number.isSafeInteger(step)||step<spec.bytes*count)throw Error('부품 스킨 버퍼 간격이 잘못됐습니다.');
    const data=new DataView(buffer.buffer,buffer.byteOffset,buffer.byteLength);
    return {get(row,column){const pos=start+row*step+column*spec.bytes;if(pos<(view.byteOffset??0)||pos+spec.bytes>(view.byteOffset??0)+view.byteLength||pos+spec.bytes>buffer.byteLength)throw Error('부품 스킨 버퍼 범위가 잘못됐습니다.');const value=data[spec.get](pos,true);return normalized&&spec.max?value/spec.max:value;}};
  }
  if(a.bufferView!==undefined){const view=doc.bufferViews[a.bufferView],data=read(a.bufferView,a.byteOffset??0,width,view?.byteStride,a.componentType,a.normalized);for(let row=0;row<a.count;row++)for(let c=0;c<width;c++)result[row*width+c]=data.get(row,c);}
  if(a.sparse){
    const sparse=a.sparse;if(!Number.isSafeInteger(sparse.count)||sparse.count<0||sparse.count>a.count)throw Error('부품 sparse 스킨 개수가 잘못됐습니다.');
    if(![5121,5123,5125].includes(sparse.indices.componentType))throw Error('부품 sparse 스킨 인덱스 형식이 잘못됐습니다.');
    const indices=read(sparse.indices.bufferView,sparse.indices.byteOffset??0,1,undefined,sparse.indices.componentType),values=read(sparse.values.bufferView,sparse.values.byteOffset??0,width,undefined,a.componentType,a.normalized);
    for(let row=0;row<sparse.count;row++){const target=indices.get(row,0);if(!Number.isSafeInteger(target)||target<0||target>=a.count)throw Error('부품 sparse 스킨 인덱스가 잘못됐습니다.');for(let c=0;c<width;c++)result[target*width+c]=values.get(row,c);}
  }
  return {values:result,width,count:a.count,componentType:a.componentType,normalized:a.normalized};
}
// Return null when vertex influences cannot be established. The caller then
// validates the whole joint hierarchy instead of assuming unused bones.
export function skinUsage(doc,buffers){
  if(!buffers)return null;
  const weighted=new Set(),staticMeshes=new Set();let primitives=0;
  for(const [index,node] of (doc.nodes??[]).entries()){
    if(node.mesh===undefined)continue;
    if(node.skin===undefined){staticMeshes.add(index);continue;}
    const skin=doc.skins?.[node.skin];if(!skin)throw Error('부품 스킨이 누락됐습니다.');
    for(const primitive of doc.meshes?.[node.mesh]?.primitives??[]){
      const attributes=primitive.attributes??{},sets=Object.keys(attributes).filter(k=>/^JOINTS_\d+$/.test(k));
      if(!sets.length)return null;
      primitives++;
      for(const set of sets){
        const weightIndex=attributes['WEIGHTS_'+set.slice(7)];if(weightIndex===undefined)throw Error('부품 관절의 가중치가 누락됐습니다.');
        const joints=readAccessor(doc,attributes[set],buffers),weights=readAccessor(doc,weightIndex,buffers);
        if(joints.width!==4||weights.width!==4||joints.count!==weights.count||joints.normalized||![5121,5123].includes(joints.componentType)||![5121,5123,5126].includes(weights.componentType)||(weights.componentType!==5126&&!weights.normalized))throw Error('부품 관절과 가중치 형식이 일치하지 않습니다.');
        for(let i=0;i<weights.values.length;i++){
          const w=weights.values[i];if(!Number.isFinite(w)||w<0)throw Error('부품 정점 가중치가 잘못됐습니다.');if(w===0)continue;
          const joint=joints.values[i],nodeIndex=skin.joints[joint];if(!Number.isSafeInteger(joint)||nodeIndex===undefined)throw Error('부품 정점의 관절 인덱스가 잘못됐습니다.');weighted.add(nodeIndex);
        }
      }
    }
  }
  if(!primitives)return null;
  if(!weighted.size)throw Error('부품에서 유효한 정점 가중치를 찾지 못했습니다.');
  const parents=new Map();doc.nodes.forEach((node,i)=>(node.children??[]).forEach(c=>parents.set(c,i)));
  const required=new Set(weighted);
  for(const joint of [...weighted,...staticMeshes]){required.add(joint);let node=joint;const seen=new Set();while(parents.has(node)&&!seen.has(node)){seen.add(node);node=parents.get(node);required.add(node);}}
  return {weighted,required};
}
