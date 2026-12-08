// Shared application-side reader identity. Parsing stays in registered workers.
// v1 normalizes existing single-reader results; it does not claim mixed-container
// routing or complete source/assembly discovery is implemented.
const CONTRACT_VERSION=1;
function fail(code,message){throw Object.assign(new Error(message),{code});}
function readerBinding(reader){
  if(!reader||!['unity','unreal'].includes(reader.engine)||typeof reader.id!=='string'||!reader.id||typeof reader.version!=='string'||!reader.version)fail('INVALID_READER_BINDING','판독기 식별 정보가 올바르지 않습니다.');
  return {contractVersion:CONTRACT_VERSION,id:reader.id,engine:reader.engine,version:reader.version};
}
function validateBinding(binding){
  if(binding?.contractVersion!==CONTRACT_VERSION)fail('READER_CONTRACT_UNSUPPORTED','지원하지 않는 판독기 계약입니다. 원본 목록을 다시 조사하세요.');
  readerBinding(binding);return binding;
}
function sameBinding(a,b){return ['contractVersion','id','engine','version'].every(k=>a[k]===b[k]);}
function selectReader(engine,binding,registry){
  if(!['unity','unreal'].includes(engine))fail('UNSUPPORTED_ENGINE','감지한 형식에 맞는 추출기를 선택할 수 없습니다.');
  const entry=binding?(validateBinding(binding),[binding.id,Object.hasOwn(registry,binding.id)?registry[binding.id]:undefined]):Object.entries(registry).find(([,r])=>r.engine===engine);
  if(!entry||!entry[1])fail('READER_NOT_REGISTERED','원본 목록을 읽은 판독기가 등록돼 있지 않습니다.');
  const reader={...entry[1],id:entry[0]};
  if(reader.engine!==engine||binding&&binding.engine!==engine)fail('READER_ENGINE_MISMATCH','원본 목록과 요청한 엔진의 판독기가 다릅니다.');
  if(binding&&!sameBinding(readerBinding(reader),binding))fail('READER_VERSION_CHANGED','원본 목록을 만든 판독기 버전이 바뀌었습니다. 목록을 다시 조사하세요.');
  return reader;
}
function entryReaderBinding(selection,index){return selection?.readerBinding??index?.readerBinding??index?.sourceContext?.readerBinding;}
function inventoryContract(result,reader,{rootId,fingerprint}){
  const binding=readerBinding(reader);
  if(!result||!Array.isArray(result.entries)||result.entryShards!==undefined&&!Array.isArray(result.entryShards))fail('INVALID_SOURCE_INVENTORY','색인 결과의 원본 목록 구조가 올바르지 않습니다.');
  if(result.readerBinding&&!sameBinding(validateBinding(result.readerBinding),binding))fail('READER_RESULT_MISMATCH','다른 판독기의 색인 결과를 현재 작업에 적용할 수 없습니다.');
  if(result.backend&&result.backend!==reader.id)fail('READER_RESULT_MISMATCH','실행한 판독기와 색인 결과의 출처가 다릅니다.');
  if(result.sourceContext&&(result.sourceContext.rootId!==rootId||result.sourceContext.fingerprint!==fingerprint||result.sourceContext.engine!==reader.engine))fail('SOURCE_CONTEXT_MISMATCH','다른 원본의 색인 결과를 현재 작업에 적용할 수 없습니다.');
  if(result.sourceContext?.readerBinding&&!sameBinding(validateBinding(result.sourceContext.readerBinding),binding))fail('READER_RESULT_MISMATCH','색인의 원본 문맥과 실행한 판독기가 다릅니다.');
  let plan={contractVersion:CONTRACT_VERSION,mode:'single-reader-compatibility',reader:binding,inputCoverageVerified:false};
  if(result.readerInventories){
    const readers=new Map();
    for(const item of result.readerInventories){const b=validateBinding(item.readerBinding);if(b.engine!==reader.engine||readers.has(b.id))fail('INVALID_READER_INVENTORIES','중복되거나 다른 엔진의 판독기 목록입니다.');readers.set(b.id,b);}
    if(!readers.has(binding.id)||!sameBinding(readers.get(binding.id),binding))fail('READER_RESULT_MISMATCH','주 판독기의 원본 목록이 없습니다.');
    for(const row of [...result.entries,...(result.entryShards??[])]){const b=validateBinding(row.readerBinding);if(!readers.has(b.id)||!sameBinding(readers.get(b.id),b))fail('READER_RESULT_MISMATCH','원본 항목 또는 목록 조각의 판독기 문맥이 다릅니다.');}
    if(result.sourceIndexFile!==undefined)fail('AMBIGUOUS_SOURCE_CATALOG','복수 판독기의 원본 참조 목록을 하나로 취급할 수 없습니다.');
    plan={contractVersion:CONTRACT_VERSION,mode:'per-reader-inventories',readers:[...readers.values()],inputCoverageVerified:false};
  }
  return {...result,readerBinding:binding,sourceContext:{contractVersion:CONTRACT_VERSION,rootId,engine:reader.engine,fingerprint,readerBinding:binding,scope:'installation-inventory'},readerPlan:plan};
}
function modelContext({rootId,engine,version,entryId,objectId,fingerprint,reader}){
  return {contractVersion:CONTRACT_VERSION,rootId,engine,version,entryId,objectId,fingerprint,readerBinding:readerBinding(reader)};
}
function assertRequestReader(request,reader){
  const expected=readerBinding(reader),bindings=[request.readerBinding,request.sourceContext?.readerBinding].filter(Boolean);
  for(const binding of bindings)if(!sameBinding(validateBinding(binding),expected))fail('READER_CONTEXT_MISMATCH','선택한 원본과 실제 작업 판독기가 다릅니다.');
  const context=request.sourceContext;
  if(context?.contractVersion!==undefined&&context.contractVersion!==CONTRACT_VERSION)fail('SOURCE_CONTRACT_UNSUPPORTED','지원하지 않는 원본 문맥 계약입니다.');
  if(context&&(context.engine!==reader.engine||context.fingerprint!==request.fingerprint))fail('SOURCE_CONTEXT_MISMATCH','선택한 모델의 원본 문맥이 현재 요청과 다릅니다.');
  return expected;
}
module.exports={CONTRACT_VERSION,readerBinding,validateBinding,sameBinding,selectReader,entryReaderBinding,inventoryContract,modelContext,assertRequestReader};
