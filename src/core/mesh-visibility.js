// Display overrides are local to a loaded model. They do not alter its rig or clips.
const OPTIONAL_WORDS=['weapon','weapons','wpn','phone','prop','props','fx','effect','effects','screen'];
const words=text=>String(text??'').replace(/([a-z])([A-Z])/g,'$1_$2').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
// Nearest source component (e.g. "MAD_BP_C:Weapon_Goggles_GEN_VARIABLE" -> "Weapon_Goggles") from the assembled
// part's ancestor extras. A mesh can be named after its asset ("Googles") while its source component says "Weapon".
function sourceComponent(node){
  for(let n=node;n;n=n.parent){const id=n.userData?.sourceComponentInstance;if(typeof id==='string')return {key:id,label:id.split(':').pop().replace(/_GEN_VARIABLE$/,'')};}
  return null;
}
// glTF node identity: three.js splits one glTF mesh with several materials into sibling meshes ("X", "X_1", ...).
// Mark the object that stands for each glTF node so display groups follow the source object, not the split.
export function markSourceNodes(gltf){
  const associations=gltf?.parser?.associations;if(!associations)return;
  gltf.scene.traverse(o=>{const a=associations.get(o);if(Number.isInteger(a?.nodes))o.userData.studioSourceNode=a.nodes;});
}
function sourceNode(node){for(let n=node;n;n=n.parent)if(Number.isInteger(n.userData?.studioSourceNode))return n;return null;}
export class MeshVisibility {
  constructor(root) {
    this.rows=[]; this.groups=[]; this.overrides=new Map();const byKey=new Map();
    root.traverse(node=>{if(!node.isMesh)return;const name=node.name||`Mesh ${this.rows.length+1}`,component=sourceComponent(node),owner=sourceNode(node);const tokens=[...words(name),...words(component?.label)];
      const row={id:node.uuid,name:component&&!words(name).includes(words(component.label)[0])?`${name} · ${component.label}`:name,component:component?.label??null,node,original:node.visible,optional:tokens.some(w=>OPTIONAL_WORDS.includes(w))};this.rows.push(row);
      // Group: source component when the assembly recorded one, otherwise the glTF node, otherwise the mesh itself.
      const key=component?`component:${component.key}`:owner?`node:${owner.uuid}`:`mesh:${node.uuid}`;
      // Generated node names ("", "node_12", "parts__0__node_212") say nothing; the source mesh name does.
      const ownerName=owner?.name&&!/^(parts__\d+__)?node_\d+$/.test(owner.name)?owner.name:null;
      let group=byKey.get(key);if(!group){group={id:key,name:component?.label??ownerName??name,kind:component?'component':owner?'node':'mesh',rows:[]};byKey.set(key,group);this.groups.push(group);}
      group.rows.push(row);});
  }
  set(id,visible){if(!this.rows.some(r=>r.id===id))throw new Error('부품을 찾을 수 없습니다.');this.overrides.set(id,!!visible);this.apply();}
  setGroup(id,visible){const group=this.groups.find(g=>g.id===id);if(!group)throw new Error('부품을 찾을 수 없습니다.');for(const row of group.rows)this.overrides.set(row.id,!!visible);this.apply();}
  groupState(id){const rows=this.groups.find(g=>g.id===id)?.rows??[],shown=rows.filter(r=>r.node.visible).length;return shown===0?'hidden':shown===rows.length?'shown':'mixed';}
  hideOptional(){for(const row of this.rows)if(row.optional)this.overrides.set(row.id,false);this.apply();}
  reset(){this.overrides.clear();for(const row of this.rows)row.node.visible=row.original;}
  apply(){for(const row of this.rows)if(this.overrides.has(row.id))row.node.visible=this.overrides.get(row.id);}
}
