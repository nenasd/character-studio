// Index coverage alerts (docs/failure-diagnostics.md, step 4). A finished index
// can still have read nothing from the inputs that matter: e.g. engine/SDK
// bundles listed while the game's own containers yield no entries. These alerts
// only describe that; they never fail, hide or reorder an index, and nothing
// here depends on a game, folder or file name.
const path = require('node:path');
// Large files that are expected not to be asset containers. Generic media and
// executable formats only; no game-specific names.
const NON_CONTAINER_EXTENSIONS = new Set(['.exe', '.dll', '.pdb', '.so', '.dylib', '.mp4', '.webm', '.mkv', '.avi', '.mov', '.usm', '.bik', '.bk2',
  '.wav', '.ogg', '.mp3', '.flac', '.wem', '.bnk', '.bank', '.pck', '.txt', '.log', '.json', '.xml', '.ini', '.cfg', '.zip', '.7z', '.rar']);
const BULK_SHARE = 0.25, BULK_MIN_BYTES = 100 * 1024 ** 2;
const mib = bytes => Math.round(bytes / 1024 ** 2);

function indexCoverageAlerts({ probe, result, readerBatches } = {}) {
  const alerts = [];
  if (!probe || !result) return alerts;
  const recognized = (probe.sources ?? []).filter(s => (s.formats ?? []).length);
  const total = result.totalEntries ?? ((result.entries?.length ?? 0) + (result.entryShards ?? []).reduce((n, s) => n + (s.count ?? 0), 0));

  // 1. Recognized containers exist, yet the whole index is empty.
  if (recognized.length && total === 0) alerts.push({ level: 'warning', code: 'INDEX_EMPTY_WITH_CONTAINERS',
    message: `형식을 확인한 원본 ${recognized.length}개가 있지만 목록 항목이 0개입니다`, detail: { recognizedInputs: recognized.length } });

  // 2. A reader was given inputs and returned nothing (routed, per-reader results).
  const assigned = new Map((readerBatches ?? []).map(b => [b.readerBinding?.id, b.sourceInputs?.length ?? 0]));
  for (const inv of result.readerInventories ?? []) {
    const id = inv.readerBinding?.id, inputs = assigned.get(id) ?? 0;
    if (inputs > 0 && inv.totalEntries === 0 && total > 0) alerts.push({ level: 'warning', code: 'READER_RETURNED_NO_ENTRIES',
      message: `판독기 ${id}에 원본 ${inputs}개를 맡겼지만 항목이 0개입니다`, detail: { reader: id, inputs, sourceFailures: (inv.sourceFailures ?? []).length } });
  }

  // 3. Inputs with a recognized format that no reader was planned for.
  const unresolved = new Set((result.unresolvedInputs ?? []).map(u => String(u.path ?? u).replaceAll('\\', '/')));
  if (unresolved.size) {
    const byFormat = {};
    for (const s of recognized) if (unresolved.has(s.path)) for (const f of s.formats) byFormat[f] = (byFormat[f] ?? 0) + 1;
    for (const [format, count] of Object.entries(byFormat)) alerts.push({ level: 'warning', code: 'RECOGNIZED_FORMAT_UNREAD',
      message: `${format} 형식 원본 ${count}개를 읽을 판독기가 없습니다`, detail: { format, inputs: count } });
  }

  // 5. Inputs the reader opened without finding any object (per-input reader
  // diagnostics; Unity general reader). A container that opens but yields
  // nothing is the usual sign of a changed layout or a missing decoding step.
  const inputSets = result.inputDiagnostics ? [{ reader: result.backend ?? null, ...result.inputDiagnostics }]
    : (result.readerInventories ?? []).filter(r => r.inputDiagnostics).map(r => ({ reader: r.readerBinding?.id ?? null, ...r.inputDiagnostics }));
  for (const set of inputSets) {
    const empty = set.states?.['read-no-objects'] ?? 0, inputs = set.inputs ?? 0;
    if (!empty || !inputs) continue;
    alerts.push({ level: empty / inputs >= 0.1 ? 'warning' : 'info', code: 'INPUTS_WITHOUT_OBJECTS',
      message: `판독기가 연 원본 ${inputs}개 중 ${empty}개에서 객체를 찾지 못했습니다`, detail: { reader: set.reader, inputs, empty, examples: (set.examples?.['read-no-objects'] ?? []).slice(0, 5).map(r => r.source) } });
  }

  // 4. Most of the installation is in a format nothing recognized (a new
  // container type is the usual cause). Informational: unknown files alone
  // never make an index incomplete.
  // Header-less data files paired with a recognized file of the same stem
  // (e.g. a table/data container pair) are part of a recognized container.
  const stem = p => { const ext = path.posix.extname(p); return (ext ? p.slice(0, -ext.length) : p).toLowerCase(); };
  const recognizedStems = new Set([...recognized.map(s => stem(s.path)), ...(probe.evidence ?? []).map(e => stem(e.path))]);
  const companions = {};
  for (const s of probe.sources ?? []) if (!(s.formats ?? []).length && recognizedStems.has(stem(s.path))) { const ext = path.posix.extname(s.path).toLowerCase() || '(none)'; companions[ext] = (companions[ext] ?? 0) + 1; }
  const extensions = probe.inventory?.extensions ?? [];
  const totalBytes = extensions.reduce((n, e) => n + e.bytes, 0);
  for (const e of extensions) {
    const unknownFiles = e.files - e.recognized - (e.nonAsset ?? 0) - (e.companion ?? 0);
    const unknownBytes = e.unknownBytes ?? (e.recognized ? 0 : e.bytes);
    if (unknownFiles <= 0 || NON_CONTAINER_EXTENSIONS.has(e.ext) || unknownBytes < BULK_MIN_BYTES || !totalBytes || unknownBytes / totalBytes < BULK_SHARE) continue;
    if ((companions[e.ext] ?? 0) >= unknownFiles * 0.9) continue;
    const share = Math.round(unknownBytes / totalBytes * 100);
    alerts.push({ level: 'info', code: 'UNRECOGNIZED_BULK',
      message: `설치 용량의 ${share}%(${e.ext} ${unknownFiles}개, ${mib(unknownBytes)}MiB)는 폴더 조사에서 헤더 형식을 확인하지 못한 파일입니다`, detail: { ext: e.ext, files: unknownFiles, bytes: unknownBytes, share } });
  }
  return alerts;
}

module.exports = { indexCoverageAlerts, NON_CONTAINER_EXTENSIONS };
