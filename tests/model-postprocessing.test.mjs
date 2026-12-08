import test from 'node:test';
import assert from 'node:assert/strict';
import {installModelPostprocessing} from '../src/model-postprocessing.js';

test('source postprocessing UI gates source access, preserves settings, handles cancellation and stale models',async()=>{
 const elements=new Map(),note={textContent:'',before(...nodes){for(const n of nodes)elements.set(n.id,n);}};
 globalThis.document={createElement:()=>({}),getElementById:()=>note};
 let model={identity:'first',manifest:{}},applied=[],starts=[],cancels=[],sourceWait=null,statusWait=null;
 const settings={exposure:1,bloom:false};
 globalThis.window={desktop:{importMotionSource:async()=>sourceWait?await sourceWait:{rootId:'source',options:{selection:'original'}},importStart:async(...args)=>{starts.push(args);return {id:'job',state:'ready',result:{postProcessing:{profile:'original'}}};},importCancel:async id=>cancels.push(id),importStatus:async()=>statusWait?await statusWait:{id:'job',state:'ready',result:{postProcessing:{profile:'original'}}}}};
 try{
  const ui=installModelPostprocessing({current:()=>model,apply:value=>applied.push(value)}),button=elements.get('load-source-post'),cancel=elements.get('cancel-source-post');
  assert.equal(button.disabled,true);
  model.manifest={source:{engine:'unreal',importJob:'job'}};ui.refresh();assert.equal(button.disabled,true);
  model.manifest.source.engine='unity';ui.refresh();assert.equal(button.disabled,false);
  await button.onclick();assert.deepEqual(starts[0],['source','postprocessing',{selection:'original'}]);assert.deepEqual(applied,[{profile:'original'}]);assert.deepEqual(settings,{exposure:1,bloom:false});assert.equal(cancel.hidden,true);
  let release;sourceWait=new Promise(r=>release=r);const stale=button.onclick();model={...model,identity:'second'};release({rootId:'source',options:{}});await stale;assert.equal(applied.length,1);assert.match(note.textContent,/모델이 바뀌어/);
  sourceWait=new Promise(r=>release=r);const cancelled=button.onclick();await cancel.onclick();release({rootId:'source',options:{}});await cancelled;assert.equal(applied.length,1);assert.match(note.textContent,/취소/);assert.equal(button.disabled,false);
  sourceWait=Promise.resolve({needsIndex:true});await button.onclick();assert.match(note.textContent,/원본 목록/);assert.equal(applied.length,1);
  sourceWait=null;window.desktop.importStart=async()=>({id:'poll',state:'running'});statusWait=new Promise(r=>release=r);const polling=button.onclick();await new Promise(r=>setTimeout(r,10));await cancel.onclick();release({id:'poll',state:'cancelled'});await polling;assert.ok(cancels.includes('poll'));assert.equal(applied.length,1);assert.equal(cancel.hidden,true);
 }finally{delete globalThis.document;delete globalThis.window;}
});
