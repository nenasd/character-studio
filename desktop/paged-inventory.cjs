const fs = require('node:fs');
const readline = require('node:readline');
const {buildCharacterCatalog} = require('./character-discovery.cjs');
const {bindEntry}=require('./reader-inventory.cjs');

/** A page bounds UI/memory use, never the searchable inventory. All shards survive. */
async function* inventoryRows(shards,entries=[]) {
  for(const entry of entries)yield entry;
  for (const shard of shards) {
    const stream=fs.createReadStream(shard.path,{encoding:'utf8'}),lines=readline.createInterface({input:stream,crlfDelay:Infinity});
    try { for await(const line of lines) if(line.trim()){const entry=JSON.parse(line);yield shard.readerBinding?bindEntry(entry,shard.readerBinding,shard.readerOperations):entry;} }
    finally { lines.close(); stream.destroy(); }
  }
}
async function inventoryPage(index, options={}) {
  const page=Math.max(0,Math.trunc(Number(options.page)||0)),size=200,needle=String(options.query??'').trim().toLowerCase(),audience=options.audience??'all',kind=options.kind??'all';
  const unfiltered=!needle&&audience==='all'&&kind==='all';
  const totalKnown=index.totalEntries??(index.entries??[]).length+index.entryShards.reduce((n,s)=>n+s.count,0);
  const safePage=unfiltered?Math.min(page,Math.max(0,Math.ceil(totalKnown/size)-1)):page;
  const offset=safePage*size;let total=0;const entries=[];let shards=index.entryShards,inline=index.entries??[];
  if(unfiltered&&offset>=inline.length){total=inline.length;inline=[];let skip=offset-total,started=false;shards=[];for(const shard of index.entryShards){if(!started&&skip>=shard.count){skip-=shard.count;total+=shard.count;}else{started=true;shards.push(shard);}}}
  for await(const entry of inventoryRows(shards,inline)) {
    if(options.cancelled?.())throw Object.assign(new Error('목록 검색이 새 검색으로 대체됐습니다.'),{code:'QUERY_SUPERSEDED'});
    if(needle&&!(entry.name+' '+entry.source).toLowerCase().includes(needle))continue;
    if(kind!=='all'&&(kind==='animated'?!(entry.type==='Animator'||entry.hasAnimation||entry.hasSkin):entry.type==='Animator'||entry.hasAnimation))continue;
    let model;
    if(audience!=='all'){model=buildCharacterCatalog([entry]).models[0];if(model?.audience!==audience)continue;}
    if(total>=offset&&entries.length<size)entries.push(model??buildCharacterCatalog([entry]).models[0]??entry);
    total++;
    if(unfiltered&&entries.length===size)break;
  }
  if(unfiltered)total=totalKnown;
  return {entries,total,page:safePage,pages:Math.max(1,Math.ceil(total/size)),offset};
}
async function inventoryEntry(index,id) {for await(const entry of inventoryRows(index.entryShards??[],index.entries??[]))if(entry.id===id)return entry;return null;}
module.exports={inventoryPage,inventoryEntry,inventoryRows};
