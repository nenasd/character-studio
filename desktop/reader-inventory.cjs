// Combine reader inventories without mixing their reference catalogs or IDs.
const {readerBinding,validateBinding,sameBinding}=require('./import-contract.cjs');
function fail(code,message){throw Object.assign(new Error(message),{code});}
function bindEntry(entry,binding,operations){
  if(!entry||typeof entry.id!=='string'||!entry.id)fail('INVALID_SOURCE_ENTRY','원본 항목의 식별자가 없습니다.');
  if(entry.readerBinding&&!sameBinding(validateBinding(entry.readerBinding),binding))fail('READER_RESULT_MISMATCH','원본 항목의 판독기가 결과 출처와 다릅니다.');
  return {...entry,readerBinding:binding,...(operations&&!operations.includes('export')?{extractable:false,unavailableReason:'원본 목록·계층 조사는 완료됐지만 이 판독기의 모델 변환 연결은 진행 중입니다.'}:{})};
}
function mergeReaderInventories(inventories,{primary,rootId,fingerprint,unresolvedInputs=[]}){
  if(!Array.isArray(inventories)||!inventories.length)fail('EMPTY_READER_INVENTORIES','판독기 결과가 없습니다.');
  const entries=[],entryShards=[],readerInventories=[],seenReaders=new Set(),ids=new Set();let totalEntries=0,totalObjects=0;
  for(const {reader,result} of inventories){
    const binding=readerBinding(reader);
    if(binding.engine!==primary.engine||seenReaders.has(binding.id))fail('INVALID_READER_INVENTORIES','다른 엔진 또는 중복 판독기 결과입니다.');
    seenReaders.add(binding.id);
    if(!Array.isArray(result?.entries)||result.entryShards!==undefined&&!Array.isArray(result.entryShards))fail('INVALID_SOURCE_INVENTORY','판독기 원본 목록 구조가 올바르지 않습니다.');
    if(result.backend&&result.backend!==binding.id)fail('READER_RESULT_MISMATCH','실행한 판독기와 결과 출처가 다릅니다.');
    if(result.readerBinding&&!sameBinding(validateBinding(result.readerBinding),binding))fail('READER_RESULT_MISMATCH','색인 판독기 버전이 다릅니다.');
    if(result.sourceContext&&(result.sourceContext.rootId!==rootId||result.sourceContext.fingerprint!==fingerprint||result.sourceContext.engine!==binding.engine))fail('SOURCE_CONTEXT_MISMATCH','다른 원본의 색인을 병합할 수 없습니다.');
    for(const e of result.entries){const row=bindEntry(e,binding,reader.operations);if(ids.has(row.id))fail('DUPLICATE_SOURCE_ID','판독기 사이에 충돌한 원본 식별자가 있습니다.');ids.add(row.id);entries.push(row);}
    for(const shard of result.entryShards??[]){
      if(typeof shard.path!=='string'||!Number.isSafeInteger(shard.count)||shard.count<0)fail('INVALID_SOURCE_SHARD','원본 목록 조각 정보가 올바르지 않습니다.');
      if(shard.readerBinding&&!sameBinding(validateBinding(shard.readerBinding),binding))fail('READER_RESULT_MISMATCH','원본 목록 조각의 판독기가 다릅니다.');
      entryShards.push({...shard,readerBinding:binding,...(reader.operations?{readerOperations:reader.operations}:{})});
    }
    const count=result.entries.length+(result.entryShards??[]).reduce((n,s)=>n+s.count,0);
    if(result.totalEntries!==undefined&&result.totalEntries!==count)fail('SOURCE_INVENTORY_COUNT_MISMATCH','원본 목록의 항목 수가 결과와 다릅니다.');
    totalEntries+=count;totalObjects+=result.totalObjects??count;
    readerInventories.push({readerBinding:binding,sourceIndexFile:result.sourceIndexFile??null,totalEntries:count,
      indexComplete:result.indexComplete??null,inputCoverage:result.inputCoverage??null,sourceFailures:result.sourceFailures??[],unloadedArchives:result.unloadedArchives??0,hierarchyIndex:result.hierarchyIndex??null,nativeRouteCopies:result.nativeRouteCopies??null,inputDiagnostics:result.inputDiagnostics??null});
  }
  if(!seenReaders.has(primary.id))fail('PRIMARY_READER_RESULT_MISSING','주 판독기 결과가 없습니다.');
  return {backend:primary.id,entries,...(entryShards.length?{entryShards}:{}),totalEntries,totalObjects,readerInventories,
    indexComplete:readerInventories.every(r=>r.indexComplete===true&&r.unloadedArchives===0&&r.sourceFailures.length===0)&&unresolvedInputs.length===0,
    unloadedArchives:readerInventories.reduce((n,r)=>n+r.unloadedArchives,0),sourceFailures:readerInventories.flatMap(r=>r.sourceFailures.map(f=>({...f,readerBinding:r.readerBinding}))),
    unresolvedInputs,inputCoverage:{scope:'reported-reader-inputs',installationCoverageVerified:false},assemblyVerified:false};
}
function sourceCatalogFor(selection,index){
  if(!index?.readerInventories)return index?.sourceIndexFile;
  const binding=validateBinding(selection?.readerBinding);
  const matching=index.readerInventories.filter(r=>sameBinding(validateBinding(r.readerBinding),binding));
  if(matching.length!==1)fail('SOURCE_READER_CATALOG_MISSING','선택 원본을 읽은 판독기의 목록을 찾을 수 없습니다.');
  if(!matching[0].sourceIndexFile)fail('SOURCE_READER_CATALOG_MISSING','선택 원본의 판독기 참조 목록이 없습니다.');
  return matching[0].sourceIndexFile;
}
async function validateInventoryIdentities(index){
  const {inventoryRows}=require('./paged-inventory.cjs');
  const ids=new Set();let count=0;
  for await(const row of inventoryRows(index.entryShards??[],index.entries??[])){
    if(typeof row.id!=='string'||!row.id||ids.has(row.id))fail('DUPLICATE_OR_INVALID_SOURCE_ID','원본 목록에 중복되거나 잘못된 식별자가 있습니다.');
    ids.add(row.id);count++;
  }
  if(index.totalEntries!==undefined&&index.totalEntries!==count)fail('SOURCE_INVENTORY_COUNT_MISMATCH','원본 목록 조각의 실제 항목 수가 결과와 다릅니다.');
  return {count};
}
module.exports={bindEntry,mergeReaderInventories,sourceCatalogFor,validateInventoryIdentities};
