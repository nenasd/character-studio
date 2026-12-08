import test from 'node:test';import assert from 'node:assert/strict';
import {loadLimits,assertPackageMemory,RENDERER_BYTES_PER_INFLATED_BYTE} from '../src/core/load-budget.js';
import {MAX_PACKAGE_INFLATED_BYTES} from '../src/core/package-archive.js';
const GiB=1024**3,MiB=1024**2;
test('archive bound is 3 GiB',()=>{assert.equal(MAX_PACKAGE_INFLATED_BYTES,3*GiB);});
test('the largest measured package (565 MiB) still opens with this PC-like free memory',()=>{
 const limits=loadLimits({totalMemory:32*GiB,freeMemory:11.9*GiB});
 const r=assertPackageMemory(565*MiB,limits,0);assert.ok(r.estimate<r.ceiling);
});
test('a package near the 3 GiB bound is refused with a message instead of being inflated',()=>{
 const limits=loadLimits({totalMemory:32*GiB,freeMemory:11.9*GiB});
 assert.throws(()=>assertPackageMemory(2.9*GiB,limits,0),/메모리 보호: 패키지 압축 해제/);
});
test('memory held by the current model counts against the guard',()=>{
 const limits=loadLimits({totalMemory:16*GiB,freeMemory:4*GiB});
 assert.doesNotThrow(()=>assertPackageMemory(500*MiB,limits,0));
 assert.throws(()=>assertPackageMemory(500*MiB,limits,2*GiB),/메모리 보호/);
 assert.equal(RENDERER_BYTES_PER_INFLATED_BYTE,3.7);
});
