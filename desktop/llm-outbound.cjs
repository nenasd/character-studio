// What leaves the machine for an external failure analysis (docs/failure-diagnostics.md
// step 6). Built only from a diagnostic bundle that already excludes asset bytes and
// key values; this module additionally replaces local paths and caps the size. The
// exact text shown in the preview is the text that is sent.
const crypto = require('node:crypto');
const { redactSecrets } = require('./diagnostic-bundle.cjs');

const MAX_OUTBOUND_CHARS = 120000;

function escapeRegExp(text) { return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// Known roots become placeholders; any other absolute path keeps only its last two
// segments, which usually carry the useful part (container name, tool name).
function pathRedactor({ gameRoot, workspace, home } = {}) {
  const named = [[gameRoot, '<GAME>'], [workspace, '<APP>'], [home, '<HOME>']]
    .filter(([p]) => typeof p === 'string' && p.length > 3)
    .sort((a, b) => b[0].length - a[0].length)
    .map(([p, label]) => {
      const variants = new Set([p, p.replaceAll('\\', '/'), p.replaceAll('/', '\\'), p.replaceAll('\\', '\\\\')]);
      return [new RegExp([...variants].map(escapeRegExp).join('|'), 'gi'), label];
    });
  // A path never starts right after a placeholder or inside a word.
  const otherAbsolute = /(?<![\w>\\])(?:[A-Za-z]:|\\\\[^\\/\s"'>]+)(?:[\\/]{1,2}[^\\/\s"',;:)]+)+/g;
  return text => {
    let out = String(text);
    for (const [pattern, label] of named) out = out.replace(pattern, label);
    out = out.replace(otherAbsolute, match => { const parts = match.split(/[\\/]+/).filter(Boolean); return '<PATH>/' + parts.slice(-2).join('/'); });
    return redactSecrets(out);
  };
}

function mapStrings(value, fn) {
  if (typeof value === 'string') return fn(value);
  if (Array.isArray(value)) return value.map(v => mapStrings(v, fn));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [fn(k), mapStrings(v, fn)]));
  return value;
}

function prepareOutbound(bundle, roots = {}) {
  if (!bundle || typeof bundle !== 'object') throw Object.assign(new Error('진단 묶음이 없습니다.'), { code: 'DIAGNOSTIC_BUNDLE_MISSING' });
  const payload = mapStrings(bundle, pathRedactor(roots));
  let text = JSON.stringify(payload, null, 1), trimmed = 0;
  // Shorten the log tail first; it is the largest and least structured part.
  while (text.length > MAX_OUTBOUND_CHARS && Array.isArray(payload.logTail) && payload.logTail.length > 20) {
    const drop = Math.ceil(payload.logTail.length / 4); payload.logTail = payload.logTail.slice(drop); trimmed += drop; text = JSON.stringify(payload, null, 1);
  }
  if (text.length > MAX_OUTBOUND_CHARS) throw Object.assign(new Error('전송할 진단 내용이 너무 큽니다.'), { code: 'OUTBOUND_TOO_LARGE' });
  return { text, chars: text.length, estimatedTokens: Math.ceil(text.length / 3), logLinesTrimmed: trimmed, sha256: crypto.createHash('sha256').update(text).digest('hex') };
}

// Report shape requested from any provider. Hypotheses stay hypotheses: the app
// never applies a fix from it.
const REPORT_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    failurePhase: { type: 'string' },
    causes: { type: 'array', items: { type: 'object', properties: {
      hypothesis: { type: 'string' }, confidence: { type: 'string', enum: ['confirmed', 'likely', 'possible'] }, evidence: { type: 'array', items: { type: 'string' } } },
      required: ['hypothesis', 'confidence', 'evidence'], additionalProperties: false } },
    userActions: { type: 'array', items: { type: 'string' } },
    developerFixes: { type: 'array', items: { type: 'object', properties: { area: { type: 'string' }, direction: { type: 'string' } }, required: ['area', 'direction'], additionalProperties: false } },
    experiments: { type: 'array', items: { type: 'object', properties: { goal: { type: 'string' }, how: { type: 'string' }, expected: { type: 'string' } }, required: ['goal', 'how', 'expected'], additionalProperties: false } },
    missingEvidence: { type: 'array', items: { type: 'string' } },
  },
  required: ['summary', 'failurePhase', 'causes', 'userActions', 'developerFixes', 'experiments', 'missingEvidence'],
  additionalProperties: false,
};

const SYSTEM_PROMPT = [
  'You analyze why a desktop character viewer failed to import an installed game folder. You receive one diagnostic bundle (JSON).',
  'Pipeline: folder probe (file signatures, extension inventory, unrecognized samples with 64-byte headers) -> per-input reader plan -> reader workers (Unity: AssetStudioMod/AnimeStudio; Unreal: CUE4Parse) -> index -> model/motion extraction -> conversion and assembly -> acceptance checks.',
  'failure.phase is where the app saw the failure (pre-job, worker, acceptance, coverage); failure.pipelinePhase and failure.workerStage are where the extractor was. coverage holds archive/input reader states and index alerts.',
  'Paths are redacted (<GAME>, <APP>, <HOME>, <PATH>/last/segments). Key values are never included.',
  'Rules: separate what the bundle proves from what you infer, and set confidence accordingly ("confirmed" only when the bundle shows it directly). Cite bundle fields as evidence.',
  'Never propose game- or character-specific exceptions, merging by name, guessed joint or position corrections, hiding parts, or treating partial assembly as success. Fixes belong in a reader/format handler or in missing evidence collection.',
  'userActions are steps an end user can take in the app (keys, version, mapping file, folder choice, closing the game). developerFixes name the pipeline area and the direction of a code change. experiments say how to confirm or reject a hypothesis.',
  'Write all text fields in Korean.',
].join('\n');

function validateReport(report) {
  const ok = report && typeof report === 'object' && typeof report.summary === 'string' && Array.isArray(report.causes)
    && report.causes.every(c => c && typeof c.hypothesis === 'string' && ['confirmed', 'likely', 'possible'].includes(c.confidence));
  if (!ok) throw Object.assign(new Error('분석 결과 형식이 올바르지 않습니다.'), { code: 'ANALYSIS_REPORT_INVALID' });
  return report;
}

module.exports = { prepareOutbound, pathRedactor, REPORT_SCHEMA, SYSTEM_PROMPT, validateReport, MAX_OUTBOUND_CHARS };
