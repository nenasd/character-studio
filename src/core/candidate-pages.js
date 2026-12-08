export function candidatePage(entries, query, page = 0, size = 200) {
  const needle = query.trim().toLowerCase();
  const matches = needle ? entries.filter(e => (e.name + ' ' + e.source).toLowerCase().includes(needle)) : entries;
  const pages = Math.max(1, Math.ceil(matches.length / size));
  page = Math.max(0, Math.min(pages - 1, page));
  return { entries: matches.slice(page * size, (page + 1) * size), total: matches.length, pages, page, offset: page * size };
}

// Renderer mesh links recorded by the index (hierarchy reading only; mesh bodies are not read there).
// Used to label entries and order empty templates last within a page. Entries are never hidden.
const RENDERERS=new Set(['SkinnedMeshRenderer','MeshRenderer']);
export function meshLinkSummary(entry){
  const rows=(Array.isArray(entry?.components)?entry.components:[]).filter(c=>RENDERERS.has(c?.type)&&typeof c.referencePresent==='boolean');
  return rows.length?{linked:rows.filter(c=>c.referencePresent).length,renderers:rows.length}:null;
}
export function candidateLabel(entry){
  const links=meshLinkSummary(entry);
  const mesh=links?(links.linked?` · 메시 연결 ${links.linked}/${links.renderers}(색인)`:` · 원본 메시 연결 없음 0/${links.renderers}(색인)`):'';
  return `${entry.name} · ${entry.source}${mesh}${entry.extractable===false?' · 계층 연결 미확인':''}`;
}
export function orderByMeshLinks(entries){
  const empty=e=>{const l=meshLinkSummary(e);return l&&l.linked===0?1:0;};
  return entries.map((e,i)=>({e,i})).sort((a,b)=>empty(a.e)-empty(b.e)||a.i-b.i).map(x=>x.e);
}
