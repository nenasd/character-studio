// Failure diagnostic bundle (docs/failure-diagnostics.md). A record for people
// or an external analysis step; nothing here feeds reader selection, assembly or
// acceptance. Key values and asset bytes are never written; credential fields
// are reduced to presence and long lists to a count with a few examples.
const fs = require('node:fs/promises');
const path = require('node:path');
const { probeSummary } = require('./game-probe.cjs');

const SCHEMA = 'import-diagnostic-bundle/v1';
const LIST_LIMIT = 20, LIST_HEAD = 5, STRING_LIMIT = 2000, LOG_LINES = 200, KEEP_PRE_JOB = 50;
const CREDENTIAL_FIELDS = ['keyFile', 'mappingFile'];
// AES keys are written as 0x + 64 hex digits. Fingerprints (bare 64 hex) stay.
const redactSecrets = text => String(text).replace(/0x[0-9a-f]{64}/gi, '0x<redacted>');

function cap(value, depth = 0) {
  if (typeof value === 'string') return value.length > STRING_LIMIT ? value.slice(0, STRING_LIMIT) + `…(+${value.length - STRING_LIMIT})` : value;
  if (Array.isArray(value)) {
    if (depth > 6) return { count: value.length };
    return value.length > LIST_LIMIT ? { count: value.length, head: value.slice(0, LIST_HEAD).map(v => cap(v, depth + 1)) } : value.map(v => cap(v, depth + 1));
  }
  if (value && typeof value === 'object') {
    if (depth > 6) return '(depth limit)';
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, cap(v, depth + 1)]));
  }
  return value;
}

function sanitizeRequest(request, credentialFields = []) {
  if (!request || typeof request !== 'object') return null;
  const secret = new Set([...CREDENTIAL_FIELDS, ...credentialFields]);
  const out = {};
  for (const [key, value] of Object.entries(request)) out[key] = secret.has(key) ? (value ? 'present' : 'absent') : value;
  return cap(out);
}

function logTail(text) {
  if (!text) return [];
  return redactSecrets(text).split(/\r?\n/).filter(Boolean).slice(-LOG_LINES).map(line => cap(line));
}

// A failed Unity index writes input-diagnostics.json but no result; keep counts
// and a few examples per non-read state, not every row.
async function readInputDiagnostics(file) {
  let data; try { data = JSON.parse(await fs.readFile(file, 'utf8')); } catch { return null; }
  const examples = {};
  for (const row of data.rows ?? []) if (row.state !== 'read') { const list = examples[row.state] ??= []; if (list.length < 5) list.push(row); }
  return { schema: data.schema ?? null, file, planned: data.planned ?? null, inputs: data.inputs ?? (data.rows ?? []).length, states: data.states ?? {}, examples };
}

function coverageOf(result, diagnostics, inputDiagnostics) {
  const out = {};
  if (diagnostics) out.archiveDiagnostics = cap(diagnostics);
  const perReader = (result?.readerInventories ?? []).filter(r => r.inputDiagnostics).map(r => ({ reader: r.readerBinding?.id ?? null, ...r.inputDiagnostics }));
  const inputs = inputDiagnostics ?? result?.inputDiagnostics ?? (perReader.length ? perReader : null);
  if (inputs) out.inputDiagnostics = cap(inputs);
  if (result && typeof result === 'object') {
    for (const key of ['unloadedArchives', 'indexComplete', 'totalEntries', 'totalObjects', 'catalogOnly'])
      if (result[key] !== undefined) out[key] = result[key];
    if (Array.isArray(result.unresolvedInputs)) out.unresolvedInputs = cap(result.unresolvedInputs);
    if (Array.isArray(result.entries)) out.entries = result.entries.length;
    if (Array.isArray(result.registryDiagnostics)) out.registryDiagnostics = cap(result.registryDiagnostics);
  }
  return out;
}

// phase: 'pre-job' (rejected before a worker ran), 'worker' (worker exited
// non-zero or could not start), 'acceptance' (worker finished, result refused).
function buildBundle({ appVersion, phase, operation, rootId, jobId, probe, reader, request, credentialFields, problem, error, log, result, diagnostics, inputDiagnostics, extra }) {
  const stack = error?.stack ? redactSecrets(error.stack).split(/\r?\n/).slice(0, 12).join('\n') : undefined;
  return {
    schema: SCHEMA,
    createdAt: new Date().toISOString(),
    app: { version: appVersion ?? null, reader: reader ?? null },
    context: { rootId: rootId ?? null, jobId: jobId ?? null, operation: operation ?? null },
    source: probe ? probeSummary(probe) : null,
    request: sanitizeRequest(request, credentialFields),
    // phase: where the app saw it fail; pipelinePhase/workerStage: where the extractor was (step 3).
    failure: { phase, code: problem?.code ?? error?.code ?? null, message: redactSecrets(problem?.message ?? error?.message ?? ''),
      ...Object.fromEntries(['exitCode','signal','exceptionCode','memoryBudget'].filter(k=>problem?.[k]!=null||error?.[k]!=null).map(k=>[k,problem?.[k]??error?.[k]])),
      ...(problem?.phase ? { pipelinePhase: problem.phase } : {}), ...(problem?.workerStage ? { workerStage: problem.workerStage } : {}), ...(stack ? { stack } : {}) },
    coverage: coverageOf(result, diagnostics, inputDiagnostics),
    logTail: logTail(log),
    ...(extra ? { extra: cap(extra) } : {}),
    excluded: ['asset bytes', 'key values', 'credential file contents'],
  };
}

async function writeBundle(file, bundle) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file + '.tmp', JSON.stringify(bundle, null, 1));
  await fs.rename(file + '.tmp', file);
  return file;
}

// Pre-job bundles have no job folder; keep the newest few in one directory.
async function writePreJobBundle(workspace, bundle) {
  const dir = path.join(workspace, '.cache/imports/diagnostics');
  const stamp = bundle.createdAt.replace(/[:.]/g, '-');
  const file = await writeBundle(path.join(dir, `${stamp}-${bundle.context.operation ?? 'unknown'}.json`), bundle);
  const names = (await fs.readdir(dir)).filter(n => n.endsWith('.json')).sort();
  for (const old of names.slice(0, Math.max(0, names.length - KEEP_PRE_JOB))) await fs.rm(path.join(dir, old), { force: true });
  return file;
}

module.exports = { SCHEMA, buildBundle, writeBundle, writePreJobBundle, sanitizeRequest, redactSecrets, readInputDiagnostics };
