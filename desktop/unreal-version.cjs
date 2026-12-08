const fs = require('node:fs/promises');
function fromBranch(text) {
  return [...String(text).matchAll(/\+\+UE([45])\+Release-\1\.(\d{1,2})(?!\d)/g)].map(m => `GAME_UE${m[1]}_${Number(m[2])}`);
}
async function versionEvidence(file, relative) {
  if (/(?:^|[\\/])Build\.version$/i.test(file)) {
    if ((await fs.stat(file)).size > 1024 * 1024) return [];
    try { const v = JSON.parse(await fs.readFile(file, 'utf8')); if ([4,5].includes(v.MajorVersion) && Number.isInteger(v.MinorVersion) && v.MinorVersion >= 0 && v.MinorVersion < 100) return [{ version:`GAME_UE${v.MajorVersion}_${v.MinorVersion}`, source:relative, kind:'build-version-json' }]; } catch {}
    return [];
  }
  if (!/\.exe$/i.test(file)) return [];
  const h=await fs.open(file,'r');
  try {
    const size=(await h.stat()).size,dos=Buffer.alloc(64);await h.read(dos,0,64,0);if(dos.toString('ascii',0,2)!=='MZ')return [];
    const pe=dos.readUInt32LE(60);if(pe<64||pe+24>size)return [];
    const header=Buffer.alloc(24);await h.read(header,0,24,pe);if(header.readUInt32LE(0)!==0x4550)return [];
    const count=header.readUInt16LE(6),opt=header.readUInt16LE(20);if(count>96||pe+24+opt+count*40>size)return [];
    const sections=Buffer.alloc(count*40);await h.read(sections,0,sections.length,pe+24+opt);const result=[];
    // Only explicit release branches in PE resources qualify; game version numbers do not.
    for(let i=0;i<count;i++){
      const at=i*40;if(sections.toString('ascii',at,at+8).replace(/\0/g,'')!=='.rsrc')continue;
      const length=sections.readUInt32LE(at+16),offset=sections.readUInt32LE(at+20);if(length>8*1024*1024||offset+length>size)continue;
      const bytes=Buffer.alloc(length);await h.read(bytes,0,length,offset);
      for(const version of new Set([...fromBranch(bytes.toString('ascii')),...fromBranch(bytes.toString('utf16le'))]))result.push({version,source:relative,kind:'pe-resource-release-branch'});
    }
    return result;
  } finally { await h.close(); }
}
function summarizeVersions(evidence) {
  const versions=[...new Set(evidence.map(e=>e.version))];
  return {status:versions.length===1?'detected':versions.length?'conflict':'unknown',version:versions.length===1?versions[0]:null,evidence,reason:versions.length===1?'원본 메타데이터에서 엔진 버전을 확인했습니다.':versions.length?'서로 다른 엔진 버전 정보가 있어 자동 확정하지 않았습니다.':'명시적인 엔진 버전 정보를 찾지 못했습니다. PAK 포맷 번호만으로 엔진 버전을 알 수는 없습니다.'};
}
// IoStore TOC header byte 16 is EIoStoreTocVersion. UE4.25-4.27 write 1-3
// (Initial/DirectoryIndex/PartitionSize); UE5 writes PerfectHash(4) or later.
// This identifies only the container family for catalog listing, never an exact engine version.
function engineFamily(evidence) {
  const tocs=evidence.filter(e=>e.kind==='iostore-signature'&&Number.isInteger(e.tocVersion)&&e.tocVersion>0);
  const families=[...new Set(tocs.map(e=>e.tocVersion>=4?'UE5':'UE4'))];
  const family=families.length===1?families[0]:families.length?'conflict':null;
  return {family,catalogVersion:family==='UE5'?'GAME_UE5_LATEST':family==='UE4'?'GAME_UE4_LATEST':null,tocVersions:[...new Set(tocs.map(e=>e.tocVersion))].sort((a,b)=>a-b),containers:tocs.length};
}
module.exports={versionEvidence,summarizeVersions,fromBranch,engineFamily};
