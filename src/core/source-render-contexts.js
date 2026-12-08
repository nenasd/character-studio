import {PropertyBinding} from 'three';
import {sourceNodeIndex} from './source-skin-bindings.js';

// Engine-neutral visibility sets. Selection never changes geometry, skinning or source files.
export class SourceRenderContexts {
 constructor(root,document){
  if(document?.schemaVersion!==1||!['resolved','no-contract','unresolved'].includes(document.status)||!Array.isArray(document.groups)||document.groups.length>16)throw Error('원본 외형 상태 형식이 올바르지 않습니다.');
  this.discovery=document.discovery??null;this.status=document.status;this.groups=[];this.excluded=new Set();this.issues=document.issues??[];this.controllers=new Map();const index=sourceNodeIndex(root),ids=new Set(),owners=new Map();
  for(const group of document.groups){
   if(typeof group.id!=='string'||!group.id||ids.has(group.id)||!Array.isArray(group.states)||group.states.length<2||group.states.length>64||group.initialStateBasis!=='viewer-preview-choice-not-original-runtime')throw Error('원본 외형 상태 선택이 올바르지 않습니다.');ids.add(group.id);
   // Only explicit intersection groups (independent original slots) may share nodes with one other axis.
   if(group.composition!==undefined&&group.composition!=='intersection')throw Error('원본 외형 구성 방식이 올바르지 않습니다.');const intersection=group.composition==='intersection';
   const unavailable=[];if(group.unavailableStates!==undefined){if(!intersection||!Array.isArray(group.unavailableStates)||group.unavailableStates.length>64)throw Error('적용하지 않은 원본 외형 후보 형식이 올바르지 않습니다.');for(const item of group.unavailableStates){if(typeof item?.id!=='string'||!item.id||group.states.some(s=>s.id===item.id)||unavailable.some(u=>u.id===item.id))throw Error('적용하지 않은 원본 외형 후보가 중복되었습니다.');unavailable.push({id:item.id,label:String(item.label??item.id),reason:String(item.reason??''),tokens:Array.isArray(item.tokens)?item.tokens.map(String):[]});}}
   const states=new Map(),controlled=new Set();
   for(const state of group.states){if(typeof state.id!=='string'||!state.id||states.has(state.id)||!Array.isArray(state.enabledPaths)||state.enabledPaths.length>20000)throw Error('원본 외형 상태가 중복되었거나 범위를 초과했습니다.');const enabled=new Set();for(const path of state.enabledPaths){if(typeof path!=='string')throw Error('원본 외형 부품 경로가 올바르지 않습니다.');const matches=index.get(path.split('/').map(PropertyBinding.sanitizeNodeName).join('/'))??[];if(matches.length!==1||!matches[0].isMesh||enabled.has(matches[0]))throw Error('원본 외형 부품 경로가 없거나 모호합니다: '+path);enabled.add(matches[0]);controlled.add(matches[0]);}states.set(state.id,{id:state.id,label:state.label??state.id,enabled,tokens:Array.isArray(state.tokens)?state.tokens.map(String):[],default:state.default===true});}
   if(group.controlledPaths!==undefined){if(!Array.isArray(group.controlledPaths)||group.controlledPaths.length>20000)throw Error('외형 제어 대상 형식이 올바르지 않습니다.');const declared=new Set();for(const path of group.controlledPaths){if(typeof path!=='string')throw Error('외형 제어 대상 경로가 올바르지 않습니다.');const matches=index.get(path.split('/').map(PropertyBinding.sanitizeNodeName).join('/'))??[];if(matches.length!==1||!matches[0].isMesh||declared.has(matches[0]))throw Error('외형 제어 대상이 없거나 모호합니다.');declared.add(matches[0]);}if([...controlled].some(n=>!declared.has(n)))throw Error('외형 상태가 선언된 제어 범위를 벗어났습니다.');for(const node of declared)controlled.add(node);}
   if(!states.has(group.initialState)||controlled.size===0)throw Error('원본 외형의 초기 미리보기 상태가 없습니다.');for(const node of controlled){const all=[...(owners.get(node)??[]),intersection];if(all.filter(x=>!x).length>1||all.filter(x=>x).length>1)throw Error('원본 외형 상태 제어가 충돌합니다.');owners.set(node,all);}
   const entry={id:group.id,label:group.label??group.id,kind:group.kind==='source-part-slot'?'source-part-slot':'source-context',states,controlled,unavailable,intersection,selected:group.initialState,initialStateBasis:group.initialStateBasis,defaultState:intersection&&states.has(group.defaultState)?group.defaultState:null};
   this.groups.push(entry);for(const node of controlled)this.controllers.set(node,[...(this.controllers.get(node)??[]),entry]);
  }
  if(document.excludedPaths!==undefined){if(document.qualityBasis!=='original-explicit-quality-groups-highest-nonempty-level-no-distance-switching'||!Array.isArray(document.excludedPaths)||document.excludedPaths.length>20000)throw Error('원본 품질 상태 근거가 올바르지 않습니다.');for(const path of document.excludedPaths){if(typeof path!=='string')throw Error('원본 품질 경로가 올바르지 않습니다.');const matches=index.get(path.split('/').map(PropertyBinding.sanitizeNodeName).join('/'))??[];if(matches.length!==1||!matches[0].isMesh||this.excluded.has(matches[0]))throw Error('원본 품질 부품 경로가 없거나 모호합니다.');this.excluded.add(matches[0]);}}
  // All references validate before any visible flag changes.
  this.apply();
 }
 select(groupId,stateId){const group=this.groups.find(g=>g.id===groupId);if(!group?.states.has(stateId))throw Error('선택할 수 없는 원본 외형 상태입니다.');group.selected=stateId;this.apply();}
 apply(){for(const [node,groups] of this.controllers)node.visible=groups.every(g=>g.states.get(g.selected).enabled.has(node));this.mask();}
 mask(){for(const group of this.groups){const enabled=group.states.get(group.selected).enabled;for(const node of group.controlled)if(!enabled.has(node))node.visible=false;}for(const node of this.excluded)node.visible=false;}
 diagnostics(){const observations=this.discovery?.observations??[];return {status:this.status,scope:this.discovery?.scope??null,unresolved:observations.filter(o=>o.status==='unresolved').length+(this.discovery?.omittedObservations??0),inspectedComponents:this.discovery?.inspectedComponents??null};}
 snapshot(){return this.groups.map(g=>({id:g.id,label:g.label,kind:g.kind,selected:g.selected,initialStateBasis:g.initialStateBasis,defaultState:g.defaultState,states:[...g.states.values()].map((s,index)=>({id:s.id,label:g.kind==='source-part-slot'?s.label:`스타일 ${index+1}`,sourceLabel:s.label,meshes:s.enabled.size,tokens:s.tokens,default:s.default})),unavailable:g.unavailable.map(u=>({...u}))}));}
}
export function installSourceRenderContexts(root,document){const contexts=new SourceRenderContexts(root,document);root._studioRenderContexts=contexts;return contexts;}

export function readSourceRenderContexts(root,bytes){if(bytes.byteLength>8*1024**2)throw Error('원본 외형 상태 자료가 크기 한도를 초과했습니다.');return installSourceRenderContexts(root,JSON.parse(new TextDecoder().decode(bytes)));}
