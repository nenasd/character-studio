const {test}=require('node:test'),assert=require('node:assert/strict');
const {motionSearch}=require('../desktop/motion-search.cjs');
test('preview skips animation search, indexed keeps unknown/custom classes and all clips, exhaustive preserves all packages',()=>{
 const entries=[['Texture2D','texture'],['SoundWave','sound'],['SkeletalMesh','body'],['AnimSequence','walk'],['AnimSequence','dance'],['unclassified','unknown'],['CustomGameAnimation','custom']].map(([kind,source])=>({kind,source}));
 assert.deepEqual(motionSearch(entries,'preview'),{mode:'preview',includeMotions:false,animationPackages:[]});
 assert.deepEqual(motionSearch(entries).animationPackages,['walk','dance','unknown','custom']);
 assert.equal(motionSearch(entries,'full').animationPackages,null);
 assert.equal(motionSearch(Array.from({length:20000},(_,i)=>({source:String(i),kind:'AnimSequence'}))).animationPackages.length,20000);
 assert.throws(()=>motionSearch(entries,'limited'));
});
const {provenNonSequence}=require('../desktop/motion-search.cjs');
const {parseClassParents}=require('../desktop/usmap-classes.cjs');
test('mapping inheritance excludes only classes whose complete chain has no AnimSequence',()=>{
 const parents=new Map([['Object',null],['AnimationAsset','Object'],['AnimSequenceBase','AnimationAsset'],['AnimSequence','AnimSequenceBase'],['GameAnimSequence','AnimSequence'],['AnimMontage','AnimSequenceBase'],['GameAct','Object'],['Dangling','MissingSuper'],['Loop','Loop']]);
 assert.equal(provenNonSequence('GameAct',parents),true);
 assert.equal(provenNonSequence('AnimMontage',parents),true);
 for(const kind of ['AnimSequence','GameAnimSequence','Dangling','Loop','unclassified','NotMapped'])assert.equal(provenNonSequence(kind,parents),false,kind);
 const entries=[['GameAct','act'],['AnimSequence','walk'],['GameAnimSequence','custom-walk'],['unclassified','unknown'],['NotMapped','not-mapped'],['Dangling','dangling'],['SoundWave','sound']].map(([kind,source])=>({kind,source}));
 assert.deepEqual(motionSearch(entries,'indexed',{classParents:parents}).animationPackages,['walk','custom-walk','unknown','not-mapped','dangling']);
 assert.deepEqual(motionSearch(entries,'indexed').animationPackages,['act','walk','custom-walk','unknown','not-mapped','dangling'],'no mapping keeps previous candidates');
 assert.equal(motionSearch(entries,'full',{classParents:parents}).animationPackages,null);
});
test('usmap class reader returns struct parents and rejects unsupported layouts',()=>{
 const names=['Object','AnimSequence','GameAct','Value'];
 const body=[];const u8=v=>body.push(Buffer.from([v])),u16=v=>{const b=Buffer.alloc(2);b.writeUInt16LE(v);body.push(b);},u32=v=>{const b=Buffer.alloc(4);b.writeUInt32LE(v>>>0);body.push(b);};
 u32(names.length);for(const n of names){u16(n.length);body.push(Buffer.from(n));}
 u32(0);
 u32(3);
 u32(0);u32(0xffffffff);u16(0);u16(0);
 u32(1);u32(0);u16(1);u16(1);u16(0);u8(1);u32(3);u8(9);u32(0);
 u32(2);u32(0);u16(1);u16(1);u16(0);u8(1);u32(3);u8(24);u8(8);u8(2);u8(26);u8(0);u32(3);
 const data=Buffer.concat(body),head=Buffer.alloc(16);head.writeUInt16LE(0x30C4,0);head[2]=4;head.writeInt32LE(0,3);head[7]=0;head.writeUInt32LE(data.length,8);head.writeUInt32LE(data.length,12);
 const parents=parseClassParents(Buffer.concat([head,data]));
 assert.deepEqual([...parents],[['Object',null],['AnimSequence','Object'],['GameAct','Object']]);
 const compressed=Buffer.concat([head,data]);compressed[7]=3;assert.equal(parseClassParents(compressed),null);
 assert.equal(parseClassParents(Buffer.from('not a mapping file')),null);
});
