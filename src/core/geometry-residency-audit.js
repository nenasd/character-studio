/** Explicit harness instrumentation. Keeps UUID/event data, not scene objects.
 * onBeforeRender observes a draw callback, not perfect visual correctness.
 */
export function createGeometryResidencyAudit(scene,getMemory){
  const rows=new Map(),watched=new WeakSet(),events=[];let sequence=0;
  function watch(root,role){
    root.traverse(node=>{
      const geometry=node.geometry;if(!geometry?.uuid)return;
      let row=rows.get(geometry.uuid);
      if(!row){
        row={uuid:geometry.uuid,type:geometry.type,environment:role==='environment',owners:[],lastDraw:0,lastDispose:0,drawCallbacks:0,disposeEvents:0};rows.set(geometry.uuid,row);
        geometry.addEventListener('dispose',()=>{row.disposeEvents++;row.lastDispose=++sequence;events.push({sequence,kind:'dispose',geometry:row.uuid});});
      }
      if(!row.owners.some(o=>o.uuid===node.uuid))row.owners.push({uuid:node.uuid,name:node.name,role,materials:[].concat(node.material??[]).map(m=>m.type)});
      if(watched.has(node))return;watched.add(node);
      const original=node.onBeforeRender;
      node.onBeforeRender=function(...args){
        const result=original?.apply(this,args);
        row.drawCallbacks++;row.lastDraw=++sequence;events.push({sequence,kind:'draw-callback',geometry:row.uuid,owner:this.uuid});
        return result;
      };
    });
  }
  watch(scene,'environment');
  return {
    watchCandidate:root=>watch(root,'candidate'),
    capture(label){
      watch(scene,'dynamic-scene');
      const geometries=[...rows.values()].map(row=>({...row,owners:row.owners.map(o=>({...o,materials:[...o.materials]})),residentByEvents:row.lastDraw>row.lastDispose}));
      const knownResident=geometries.filter(row=>row.residentByEvents).length;
      const memory={...getMemory()};
      return {version:1,scope:'harness-scene-draw-and-dispose-observation',label,memory,knownResident,
        unattributedGeometryCount:memory.geometries-knownResident,geometries,events:events.map(e=>({...e}))};
    }
  };
}
