import test from 'node:test';import assert from 'node:assert/strict';import {zipSync,strToU8} from 'fflate';
import {unpack,MAX_MANIFEST_BYTES} from '../src/core/package.js';
const pack=manifest=>zipSync({'manifest.json':strToU8(JSON.stringify(manifest)),'model.glb':new Uint8Array([1])},{level:0});
const base={version:1,character:{id:'c',name:'c'},source:{engine:'unity'},model:'model.glb',animations:[]};
test('manifests larger than the former 4 MiB bound open (partial motion lists)',()=>{
 assert.equal(MAX_MANIFEST_BYTES,64*1024**2);
 const big={...base,extraction:{notes:'x'.repeat(5*1024**2)}};
 assert.equal(unpack(pack(big)).manifest.character.id,'c');
});
