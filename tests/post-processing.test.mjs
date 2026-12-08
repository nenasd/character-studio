import test from 'node:test';import assert from 'node:assert/strict';
import {postDefaults,postSettings,postTargetBudget,toneNames,hdrSamples} from '../src/core/post-settings.js';
test('HDR antialiasing uses sample counts supported by both actual color and depth formats',()=>{assert.equal(hdrSamples([8,4,2],[4,2],8),4);assert.equal(hdrSamples([2],[4,2],4),2);assert.equal(hdrSamples([4],[2],4),0);assert.equal(hdrSamples([],[],8),0);assert.equal(hdrSamples([4,2],[4,2],2),2);});
test('viewer post settings are independent of engine or character and leave previous settings immutable',()=>{
 const previous=postDefaults(),before=structuredClone(previous),next=postSettings({bloom:{enabled:true,strength:.8},grading:{saturation:.5}},previous);
 assert.deepEqual(previous,before);assert.equal(next.bloom.radius,.4);assert.equal(next.bloom.strength,.8);assert.equal(next.grading.contrast,1);assert.equal(next.grading.saturation,.5);for(const toneMapping of toneNames)assert.equal(postSettings({toneMapping}).toneMapping,toneMapping);
});
test('invalid and unknown effects never silently become a different valid source effect',()=>{
 for(const patch of [{toneMapping:'some-game'},{exposure:NaN},{exposure:Infinity},{exposure:0},{bloom:{enabled:1}},{bloom:{strength:-1}},{grading:{contrast:3}},{grading:{lut:'unknown'}},{sourceShader:'magic'},[]])assert.throws(()=>postSettings(patch));
});
test('HDR target budget checks full drawing dimensions and MSAA without downsizing original textures',()=>{
 const budget=postTargetBudget(1000,800,4,true);assert.equal(budget.allowed,true);assert.ok(budget.bytes>1000*800*60);assert.ok(budget.bytes<1000*800*76);
 assert.ok(postTargetBudget(1,1,4,true).bytes>=60+132);
 assert.equal(postTargetBudget(8000,8000,4,true).allowed,false);assert.equal(postTargetBudget(1000,800,4,true,8192,1024).reason,'postprocessing-target-budget-exceeded');
 for(const args of [[0,1,0,false],[1.1,1,0,false],[2,2,8,false],[9000,2,0,false,8192]])assert.equal(postTargetBudget(...args).allowed,false);
});
