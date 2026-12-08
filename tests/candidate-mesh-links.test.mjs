import test from 'node:test';
import assert from 'node:assert/strict';
import {meshLinkSummary,candidateLabel,orderByMeshLinks} from '../src/core/candidate-pages.js';

const r=(ref,type='SkinnedMeshRenderer')=>({type,referencePresent:ref});
const full={name:'Velina',source:'a.blk',components:[r(true),r(true)]};
const empty={name:'Velina_Model',source:'b.blk',components:[r(false),r(false),{type:'Transform'}]};
const partial={name:'Velina',source:'c.blk',components:[r(true),r(false)]};
const unknown={name:'Unreal',source:'x.pak'};

test('counts only renderer rows with recorded mesh references', () => {
 assert.deepEqual(meshLinkSummary(full),{linked:2,renderers:2});
 assert.deepEqual(meshLinkSummary(empty),{linked:0,renderers:2});
 assert.equal(meshLinkSummary(unknown),null);
 assert.equal(meshLinkSummary({components:[{type:'SkinnedMeshRenderer'}]}),null,'no recorded reference flag');
});

test('labels links, empty templates and unknown entries', () => {
 assert.match(candidateLabel(full),/메시 연결 2\/2\(색인\)/);
 assert.match(candidateLabel(empty),/원본 메시 연결 없음 0\/2\(색인\)/);
 assert.equal(candidateLabel({...unknown,extractable:false}),'Unreal · x.pak · 계층 연결 미확인');
});

test('orders empty templates last without hiding or reordering others', () => {
 const out=orderByMeshLinks([empty,unknown,partial,full]);
 assert.deepEqual(out.map(e=>e.source),['x.pak','c.blk','a.blk','b.blk']);
 assert.equal(out.length,4);
});
