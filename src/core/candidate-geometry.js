import {Vector3} from 'three';

/** Actual decoded draw data, before replacing the current scene. This proves
 * finite drawable geometry, not original identity, texture intent or skin fidelity.
 * One byte per vertex is temporary and released after each draw instance.
 */
export function inspectCandidateGeometry(root){
  root.updateMatrixWorld(true);
  const rows=[];let vertices=0,triangles=0;
  const point=new Vector3();
  const fail=(node,detail)=>{throw Object.assign(Error(`모델 형상 검사 실패: ${node?.name??''} · ${detail}`),{code:'CANDIDATE_GEOMETRY_INVALID'});};
  root.traverse(node=>{
    if(!node.isMesh)return;
    for(let owner=node;owner;owner=owner.parent){if(owner.visible===false)return;if(owner===root)break;}
    const geometry=node.geometry,positions=geometry?.getAttribute('position'),index=geometry?.index;
    if(!positions||positions.itemSize!==3||!Number.isSafeInteger(positions.count)||positions.count<=0)fail(node,'정점 위치가 없습니다.');
    if(!node.matrixWorld.elements.every(Number.isFinite))fail(node,'유효하지 않은 배치 행렬입니다.');
    const count=index?.count??positions.count,range=geometry.drawRange??{start:0,count:Infinity};
    if(!Number.isSafeInteger(count)||count<0||!Number.isSafeInteger(range.start)||range.start<0||!(range.count===Infinity||Number.isSafeInteger(range.count)&&range.count>=0))fail(node,'잘못된 그리기 범위입니다.');
    const start=Math.min(range.start,count),end=Math.min(count,range.count===Infinity?count:start+range.count);
    if(index&&index.itemSize!==1)fail(node,'잘못된 면 인덱스 형식입니다.');
    const seen=new Uint8Array(positions.count),min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
    let used=0,drawn=0;
    const draw=(from,to)=>{
      // Mesh draws triangles. Partial trailing vertices are not rasterized by GL.
      const last=from+Math.floor((to-from)/3)*3;
      for(let at=from;at<last;at++){
        const vertex=index?index.getX(at):at;
        if(!Number.isSafeInteger(vertex)||vertex<0||vertex>=positions.count)fail(node,'면 인덱스가 정점 범위를 벗어났습니다.');
        if(seen[vertex])continue;seen[vertex]=1;used++;
        point.fromBufferAttribute(positions,vertex);
        if(!Number.isFinite(point.x)||!Number.isFinite(point.y)||!Number.isFinite(point.z))fail(node,'그리는 정점에 비유한 값이 있습니다.');
        point.applyMatrix4(node.matrixWorld);
        if(!Number.isFinite(point.x)||!Number.isFinite(point.y)||!Number.isFinite(point.z))fail(node,'배치된 정점이 유효하지 않습니다.');
        min[0]=Math.min(min[0],point.x);max[0]=Math.max(max[0],point.x);
        min[1]=Math.min(min[1],point.y);max[1]=Math.max(max[1],point.y);
        min[2]=Math.min(min[2],point.z);max[2]=Math.max(max[2],point.z);
      }
      drawn+=Math.floor((to-from)/3);
    };
    if(Array.isArray(node.material)&&geometry.groups.length){
      for(const group of geometry.groups){
        if(!Number.isSafeInteger(group.start)||group.start<0||!Number.isSafeInteger(group.count)||group.count<0||!Number.isSafeInteger(group.materialIndex)||!node.material[group.materialIndex])fail(node,'면 그룹의 범위·재질 슬롯이 잘못됐습니다.');
        if(node.material[group.materialIndex].visible===false)continue;
        const from=Math.max(start,group.start),to=Math.min(end,group.start+group.count);
        if(to>from)draw(from,to);
      }
    }else if(Array.isArray(node.material)){
      // Three does not draw an array of materials without groups.
    }else if(node.material?.visible!==false&&node.material)draw(start,end);
    if(!drawn)return;
    rows.push({name:node.name,sourceFramePath:node.userData?.studioSourceFramePath??null,
      vertices:used,triangles:drawn,min,max,skinned:!!node.isSkinnedMesh});
    vertices+=used;triangles+=drawn;
  });
  if(!triangles)fail(root,'현재 구성에 그릴 수 있는 삼각형이 없습니다.');
  return {version:1,scope:'decoded-visible-draw-geometry',status:'verified',vertices,triangles,meshes:rows,
    skinDeformationVerified:false,originalSourceIdentityVerified:false};
}
