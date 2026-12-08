// A proposed input plan is evidence, not a completed index or an assembly.
// Reader declarations come from the caller; this module has no game/path table.
const crypto=require('node:crypto');
const {readerBinding}=require('./import-contract.cjs');
const path=require('node:path');
function inputReaderPlan(probe,readers,{operation='index'}={}){
  if(!probe||!Array.isArray(probe.sources)||!Array.isArray(readers))throw new TypeError('Source probe and reader declarations are required');
  const inputs=probe.sources.map(source=>{
    const formats=[...new Set(source.formats??[])];
    const candidates=readers.filter(r=>formats.some(f=>r.sourceFormats?.includes(f))&&r.operations?.includes(operation));
    const matches=candidates.map(r=>({reader:readerBinding(r),formats:formats.filter(f=>r.sourceFormats.includes(f)),profiles:r.profiles??[],requiresProfileProbe:!!r.requiresProfileProbe}));
    return {id:crypto.createHash('sha256').update(source.path).digest('hex'),path:source.path,size:source.size,mtimeMs:source.mtimeMs,formats,
      status:!matches.length?'unresolved':matches.length>1?'ambiguous':matches[0].requiresProfileProbe?'profile-probe-required':'planned',candidates:matches};
  });
  return {contractVersion:1,mode:'per-input-proposal',fingerprint:probe.fingerprint,operation,inputs,
    sourceProbeComplete:probe.complete===true,inputCoverageVerified:false,assemblyVerified:false};
}
function indexReaderBatches(probe,registry,primary){
  const declarations=Object.entries(registry).filter(([,r])=>r.engine===primary.engine).map(([id,r])=>({...r,id,operations:r.operations??['index']}));
  // Preserve the established scanner for ordinary inputs/restoration formats.
  // A separately declared format reader is what requires a routed plan.
  if(!probe.sources.some(s=>(s.formats??[]).some(f=>declarations.some(r=>r.id!==primary.id&&r.sourceFormats?.includes(f)))))return null;
  const proposed=inputReaderPlan(probe,declarations),groups=new Map(),unresolvedInputs=[];
  for(const input of proposed.inputs){
    if(input.status==='unresolved'){unresolvedInputs.push({path:input.path,formats:input.formats,reason:'format-or-role-unresolved'});continue;}
    if(input.candidates.length!==1)throw Object.assign(Error('입력 형식에 맞는 판독기가 여러 개입니다. 판독 검증이 필요합니다.'),{code:'AMBIGUOUS_INPUT_READER'});
    const candidate=input.candidates[0];let profile;
    if(candidate.requiresProfileProbe){
      if(candidate.profiles.length!==1)throw Object.assign(Error('자동으로 검증할 판독 프로필을 확정하지 못했습니다.'),{code:'READER_PROFILE_PROBE_REQUIRED'});
      // This is a candidate, not a game identification. The worker must parse
      // every assigned input under the declared profile before it is accepted.
      profile=candidate.profiles[0];
    }
    if(!groups.has(candidate.reader.id))groups.set(candidate.reader.id,{readerBinding:candidate.reader,sourceInputs:[],...(profile?{readerProfile:profile}:{})});
    groups.get(candidate.reader.id).sourceInputs.push(path.join(probe.root,input.path));
  }
  const batches=[...groups.values()];
  const selected=batches.find(b=>b.readerBinding.id===primary.id)??batches[0];
  if(!selected)throw Error('입력 형식을 처리할 판독기가 없습니다.');
  return {readerBatches:batches,primary:selected.readerBinding,unresolvedInputs};
}
module.exports={inputReaderPlan,indexReaderBatches};
