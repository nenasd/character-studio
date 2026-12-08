import test from 'node:test';import assert from 'node:assert/strict';import {assertBackendContract,assertBackendOperation} from '../tools/backend-contract.mjs';
test('only the actual matching worker version satisfies the extraction contract',()=>{const actual={backend:'assetstudiomod',version:'new'};assert.equal(assertBackendContract('assetstudiomod','new',actual),actual);for(const value of [null,{backend:'assetstudiomod',version:'old'},{backend:'other',version:'new'}])assert.throws(()=>assertBackendContract('assetstudiomod','new',value),e=>e.code==='BACKEND_VERSION_MISMATCH');});
test('an index-only executable cannot satisfy a model request even with a matching identity',()=>{assert.throws(()=>assertBackendOperation({operations:['index']},'export'),{code:'BACKEND_OPERATION_NOT_SUPPORTED'});assert.doesNotThrow(()=>assertBackendOperation({operations:['index','export']},'export'));assert.doesNotThrow(()=>assertBackendOperation({},'export'));});
test('an orchestrated motion request requires the exact protocol and both actual worker operations',()=>{
 const supported={operations:['index','motion-plan','motion-batch'],orchestratedOperations:{motions:'native-clips-v1'}};
 assert.doesNotThrow(()=>assertBackendOperation(supported,'motions'));
 for(const value of [{...supported,operations:['motion-plan']},{...supported,orchestratedOperations:{motions:'unknown-v9'}},{operations:['index','export']}])assert.throws(()=>assertBackendOperation(value,'motions'),{code:'BACKEND_OPERATION_NOT_SUPPORTED'});
});
