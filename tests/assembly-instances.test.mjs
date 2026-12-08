import test from 'node:test';import assert from 'node:assert/strict';import {orderAssemblyInstances} from '../tools/assembly-instances.mjs';
const part=(id,parent='body')=>({instanceId:id,source:'one-shared-mesh',attachment:{parentInstance:parent,instanceId:id}});
test('shared asset instances retain distinct identities and parent order',()=>{const left=part('left'),right=part('right'),ornament=part('ornament','left');const result=orderAssemblyInstances([ornament,right,left],'body');assert.deepEqual(result.map(p=>p.instanceId),['left','ornament','right']);assert.equal(result[0],left);assert.equal(result[2],right);});
test('duplicate instances, absent parents and cycles fail before geometry work',()=>{assert.throws(()=>orderAssemblyInstances([part('a'),part('a')],'body'),/duplicate/);assert.throws(()=>orderAssemblyInstances([part('a','unknown')],'body'),/Missing/);assert.throws(()=>orderAssemblyInstances([part('a','b'),part('b','a')],'body'),/Cyclic/);assert.throws(()=>orderAssemblyInstances([part('body')],'body'),/duplicate/);});
test('input order does not change dependency parentage or collapse shared assets',()=>{for(const rows of [[part('child','parent'),part('parent')],[part('parent'),part('child','parent')]])assert.deepEqual(orderAssemblyInstances(rows,'body').map(p=>p.instanceId),['parent','child']);});

test('missing parent or mismatched attachment identity never defaults to the body',()=>{
 const missing=part('a');delete missing.attachment.parentInstance;assert.throws(()=>orderAssemblyInstances([missing],'body'),/attachment identity/);
 const wrong=part('a');wrong.attachment.instanceId='b';assert.throws(()=>orderAssemblyInstances([wrong],'body'),/attachment identity/);
});
