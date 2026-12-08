// Wardrobe candidate survey (docs/wardrobe-survey-design.md). Decides from the installed game's own data tables whether
// a "base body + slot items" wardrobe can be built, and writes a declarative provider draft in the same format as
// tools/wardrobe/providers/*.json. Evidence only: value references between tables, enum value sets, index classes and
// joint names of sampled meshes. No game, table, field or row names are coded here (tests/wardrobe-isolation.test.mjs).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { readResearchRows, buildSlotCatalog, assetPath } from './slot-catalog.mjs';

export const SURVEY_SCHEMA = 1;
const ENUM = /^[A-Za-z_][A-Za-z0-9_]*::[A-Za-z0-9_]+$/;
const isEnum = v => typeof v === 'string' && ENUM.test(v);
const nameValue = v => (typeof v === 'string' && v && v !== 'None' && !v.startsWith('/') ? v : null);

// Index package id -> object path key. 'P/Content/A/B.uasset' -> 'Game/A/B'; 'P/Plugins/X/Content/A.uasset' -> 'X/A';
// 'Engine/Content/A.uasset' -> 'Engine/A'. Object paths '/Game/A/B.B' resolve through the same key.
export function packageKey(id) {
  const at = id.lastIndexOf('/Content/'); if (at < 0) return null;
  const head = id.slice(0, at), rest = id.slice(at + 9).replace(/\.(uasset|umap)$/i, '');
  const parts = head.split('/'), mount = parts.length === 1 && parts[0] !== 'Engine' ? 'Game' : parts.at(-1);
  return (mount + '/' + rest).toLowerCase();
}
export function objectKey(objectPath) {
  const text = assetPath(objectPath); if (!text || !text.startsWith('/')) return null;
  const dot = text.lastIndexOf('.'), base = dot > text.lastIndexOf('/') ? text.slice(0, dot) : text;
  return base.slice(1).toLowerCase();
}

export function indexLookup(entries) {
  const byKey = new Map(), roots = new Map();
  for (const e of entries) {
    const key = packageKey(e.id); if (!key) continue;
    byKey.set(key, e);
    if (key.startsWith('game/')) { const root = e.id.slice(0, e.id.lastIndexOf('/Content/') + 9); roots.set(root, (roots.get(root) ?? 0) + 1); }
  }
  const projectContent = [...roots].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  return { byKey, projectContent, entryOf: objectPath => byKey.get(objectKey(objectPath)) ?? null };
}

// Flatten a row (plain values) into [path, value] leaves; array indices are kept ('A.0.B') and normalised ('A.[].B').
export function leaves(value, prefix = '', out = []) {
  if (Array.isArray(value)) value.forEach((v, i) => leaves(v, prefix ? prefix + '.' + i : String(i), out));
  else if (value && typeof value === 'object' && !('AssetPathName' in value)) for (const [k, v] of Object.entries(value)) leaves(v, prefix ? prefix + '.' + k : k, out);
  else out.push([prefix, value]);
  return out;
}
const norm = p => p.replace(/(^|\.)\d+(?=\.|$)/g, '$1[]');

// Per table: mesh fields (normalised path -> rows with a skeletal mesh there), enum fields, name fields.
export function profileTable(rows, isMesh) {
  const names = Object.keys(rows), mesh = new Map(), enums = new Map(), strings = new Map();
  for (const [row, value] of Object.entries(rows)) {
    for (const [p, v] of leaves(value)) {
      const n = norm(p);
      if (assetPath(v) && isMesh(v)) { if (!mesh.has(n)) mesh.set(n, new Set()); mesh.get(n).add(row); }
      else if (isEnum(v)) { if (!enums.has(n)) enums.set(n, new Map()); enums.get(n).set(v, (enums.get(n).get(v) ?? 0) + 1); }
      else if (nameValue(v) && !n.includes('[]')) { if (!strings.has(n)) strings.set(n, new Map()); strings.get(n).set(row, v); }
    }
  }
  return { rows: names.length, mesh, enums, strings };
}

// Preset tables: a top-level mesh field (base body) plus top-level name fields whose values are row names of other
// mesh tables. Each such field links one item table.
export function findPresets(tables, profiles) {
  const meshTables = [...profiles].filter(([, p]) => p.mesh.size);
  const out = [];
  for (const [name, p] of meshTables) {
    const base = [...p.mesh].filter(([f]) => !f.includes('[]')).sort((a, b) => b[1].size - a[1].size)[0];
    if (!base || base[1].size < 2) continue;
    const links = [];
    for (const [field, values] of p.strings) {
      const filled = [...values.values()]; if (filled.length < 2) continue;
      const hits = [];
      for (const [other, q] of meshTables) {
        if (other === name) continue;
        const rowsOf = tables[other], hit = filled.filter(v => Object.hasOwn(rowsOf, v)).length;
        if (hit >= 2 && hit / filled.length >= 0.8) hits.push({ field, table: other, matched: hit, filled: filled.length, rows: q.rows });
      }
      // Values alone decide when one table matches. When several do (shared row names), the field-name / table-name
      // word overlap breaks the tie and the report says so; without a unique best overlap the field is left ambiguous.
      if (hits.length === 1) links.push({ ...hits[0], basis: 'row-values' });
      else if (hits.length > 1) {
        const scored = hits.map(h => ({ ...h, overlap: wordOverlap(field, h.table) })).sort((a, b) => b.overlap - a.overlap);
        if (scored[0].overlap > 0 && scored[0].overlap > scored[1].overlap) links.push({ ...scored[0], basis: 'row-values+name-words', alternatives: scored.slice(1).map(s => s.table) });
        else links.push(...scored.map(s => ({ ...s, basis: 'ambiguous' })));
      }
    }
    if (links.length >= 2) out.push({ table: name, baseMesh: base[0], baseRows: base[1].size, links });
  }
  return out.sort((a, b) => b.links.length - a.links.length || b.baseRows - a.baseRows);
}

// Item table spec from its profile: a set when a mesh field sits in an array whose elements carry an enum field that
// is distinct within each row (one slot per element); otherwise a single-slot table.
export function itemSpec(table, rows, profile) {
  const meshes = [...profile.mesh].sort((a, b) => b[1].size - a[1].size);
  const arrayMesh = meshes.find(([f]) => f.includes('[]'));
  if (arrayMesh) {
    const [field] = arrayMesh, at = field.indexOf('.[].'), array = field.slice(0, at), meshRel = field.slice(at + 4);
    const candidates = [...profile.enums].filter(([f, values]) => f.startsWith(array + '.[].') && !f.slice(array.length + 4).includes('[]') && values.size >= 2).map(([f, values]) => {
      const rel = f.slice(array.length + 4);
      let unique = 0, total = 0;
      for (const value of Object.values(rows)) { const list = (pickPath(value, array) ?? []).map(e => pickPath(e, rel)).filter(Boolean); if (list.length > 1) { total++; if (new Set(list).size === list.length) unique++; } }
      return { rel, values: [...values.keys()], uniqueShare: total ? unique / total : 0 };
    }).filter(c => c.uniqueShare >= 0.95).sort((a, b) => b.values.length - a.values.length);
    if (candidates.length) {
      const slot = candidates[0];
      return { table, kind: 'set', parts: { array, slot: slot.rel, mesh: meshRel, slots: Object.fromEntries(slot.values.map(v => [v, slotId(v)])) }, evidence: { meshRows: arrayMesh[1].size, slotField: slot.rel, slotValues: slot.values.length, otherEnums: candidates.slice(1).map(c => c.rel) } };
    }
  }
  const top = meshes.filter(([f]) => !f.includes('[]'));
  if (!top.length && !arrayMesh) return null;
  const fallbacks = meshes.filter(([f]) => f.includes('[]')).map(([f]) => f.replace('[]', '0').replace(/\[\]/g, '0'));
  const mesh = [...top.map(([f]) => f), ...fallbacks];
  return { table, kind: 'single', slot: slotId(table), mesh: mesh.length === 1 ? mesh[0] : mesh, evidence: { meshRows: Math.max(...meshes.map(([, r]) => r.size)), meshFields: mesh } };
}
const words = t => new Set(String(t).replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[^A-Za-z0-9]+/).map(w => w.toLowerCase()).filter(w => w.length > 2 && !['name', 'table', 'resource', 'resouce', 'data', 'names'].includes(w)));
const wordOverlap = (a, b) => { const x = words(a); return [...words(b)].filter(w => x.has(w)).length; };
const escapeRe = t => t.replace(/[.*+?^${}()|[\]\\]/g, m => '\\' + m);
const slotId = v => String(v).split('::').pop().replace(/[^A-Za-z0-9]+/g, '_').toLowerCase();
function pickPath(value, p) { for (const s of p.split('.')) { if (value == null) return undefined; value = value[s]; } return value; }

// Body/gender field of an item table: a top-level enum whose value, read through each preset's link, is the same for
// every preset with the same base mesh and differs between base meshes.
export function genderField(itemRows, profile, presetRows, preset, link) {
  const bases = new Map();
  for (const row of Object.values(presetRows)) {
    const base = assetPath(pickPath(row, preset.baseMesh)), key = nameValue(pickPath(row, link.field));
    if (base && key && itemRows[key]) { if (!bases.has(base)) bases.set(base, []); bases.get(base).push(itemRows[key]); }
  }
  if (bases.size < 1) return null;
  for (const [field] of [...profile.enums].filter(([f]) => !f.includes('[]') && !f.includes('.')).sort((a, b) => b[1].size - a[1].size)) {
    const perBase = [...bases].map(([base, items]) => [base, new Set(items.map(i => pickPath(i, field)))]);
    if (perBase.every(([, s]) => s.size === 1) && new Set(perBase.map(([, s]) => [...s][0])).size === perBase.length)
      return { field, byBase: Object.fromEntries(perBase.map(([b, s]) => [b, [...s][0]])) };
  }
  return null;
}

// Attachment by joint name: the part's root joint exists in the base, at least two joints are shared, and shared joints
// have the same parent in both (same skeleton family). Part-only joints (hair, cloth, face) may hang off shared ones.
// bones: [{ name, parent }] with parent = parent joint name or null.
export function boneMatch(partBones, baseBones) {
  const base = new Map(baseBones.map(b => [b.name, b.parent])), shared = partBones.filter(b => base.has(b.name));
  const sameParent = shared.filter(b => base.get(b.name) === b.parent).length, root = partBones.find(b => b.parent === null);
  const consistency = shared.length ? sameParent / shared.length : 0;
  return { ok: !!root && base.has(root.name) && shared.length >= 2 && consistency >= 0.9, shared: shared.length, partBones: partBones.length, consistency: +consistency.toFixed(3), sharedShare: partBones.length ? +(shared.length / partBones.length).toFixed(3) : 0 };
}

// Survey from already-read tables. Returns the report and, when the evidence holds, a provider draft.
export function surveyTables({ tables, packages, index, rootId, root, version }) {
  const look = indexLookup(index.entries ?? []);
  const isMesh = v => look.entryOf(v)?.kind === 'SkeletalMesh';
  const profiles = new Map(Object.entries(tables).map(([n, rows]) => [n, profileTable(rows, isMesh)]));
  const meshTables = [...profiles].filter(([, p]) => p.mesh.size).map(([n, p]) => ({ table: n, rows: p.rows, meshFields: [...p.mesh].map(([f, r]) => [f, r.size]) }));
  const report = { schemaVersion: SURVEY_SCHEMA, rootId, tables: Object.keys(tables).length, meshTables, presets: [], verdict: 'not-applicable', reasons: [] };
  if (!meshTables.length) { report.reasons.push('스켈레탈 메시를 가리키는 데이터 표가 없습니다.'); return { report, draft: null }; }
  const presets = findPresets(tables, profiles);
  report.presets = presets.map(p => ({ table: p.table, baseMesh: p.baseMesh, baseRows: p.baseRows, links: p.links }));
  if (!presets.length) { report.verdict = 'compatible-parts'; report.reasons.push('기본 몸과 부품 표를 행 이름으로 묶는 프리셋 표가 없습니다. 같은 관절 이름의 부품 묶음(1단계)만 가능합니다.'); return { report, draft: null }; }
  // Every preset candidate resolves its linked tables. Candidates that share base meshes with the one resolving the most
  // item tables form one group: their item tables are merged; preset rows come from the group's smallest table (the
  // canonical presets; larger tables such as character-built NPCs reuse the same bodies and items).
  const resolve = candidate => {
    const rows = tables[candidate.table], items = [], unresolved = [], genders = {}, bases = new Set();
    for (const link of candidate.links) {
      if (link.basis === 'ambiguous' || items.some(t => t.table === link.table) || unresolved.some(u => u.startsWith(link.table + ':'))) continue;
      const spec = itemSpec(link.table, tables[link.table], profiles.get(link.table));
      if (!spec) { unresolved.push(link.table + ': 메시 필드 해석 실패'); continue; }
      const g = genderField(tables[link.table], profiles.get(link.table), rows, candidate, link);
      if (!g) { unresolved.push(link.table + ': 기본 몸과 맞물리는 성별·체형 필드 없음'); continue; }
      spec.gender = g.field;
      for (const [base, value] of Object.entries(g.byBase)) { genders[value] = slotId(value); genders[base] = slotId(value); bases.add(base); }
      for (const value of profiles.get(link.table).enums.get(g.field)?.keys() ?? []) if (!(value in genders)) genders[value] = 'any';
      items.push({ ...spec, link: link.field, from: candidate.table });
    }
    return { candidate, items, unresolved, genders, bases };
  };
  const resolved = presets.map(resolve), richest = [...resolved].sort((a, b) => b.items.length - a.items.length || a.candidate.baseRows - b.candidate.baseRows)[0];
  const group = resolved.filter(r => r.items.length && [...r.bases].some(b => richest.bases.has(b)));
  const primary = [...group].sort((a, b) => a.candidate.baseRows - b.candidate.baseRows)[0] ?? richest;
  const preset = primary.candidate, presetRows = tables[preset.table];
  const itemTables = [], genders = {}, unresolved = [];
  for (const r of [primary, ...group.filter(g => g !== primary)]) {
    Object.assign(genders, Object.fromEntries(Object.entries(r.genders).filter(([k]) => !(k in genders))));
    for (const spec of r.items) if (!itemTables.some(t => t.table === spec.table)) itemTables.push(spec);
    for (const u of r.unresolved) if (!unresolved.includes(u) && !itemTables.some(t => u.startsWith(t.table + ':'))) unresolved.push(u);
  }
  report.presetGroup = group.map(r => ({ table: r.candidate.table, rows: r.candidate.baseRows, items: r.items.map(i => i.table) }));
  report.presetTable = preset.table;
  report.itemTables = itemTables; report.unresolved = unresolved;
  if (!itemTables.length) { report.verdict = 'compatible-parts'; report.reasons.push('프리셋 표는 있지만 연결된 부품 표의 성별·체형 구분을 원본 값으로 확인하지 못했습니다.'); return { report, draft: null }; }
  const slots = [];
  for (const spec of itemTables) for (const id of spec.kind === 'set' ? Object.values(spec.parts.slots) : [spec.slot]) if (!slots.some(s => s.id === id)) slots.push({ id, label: id });
  // The preset's body group is read from its base mesh path (object {AssetPathName} or a plain string).
  const sampleBase = Object.values(presetRows).map(r => pickPath(r, preset.baseMesh)).find(v => v != null);
  const baseGenderPath = sampleBase && typeof sampleBase === 'object' ? preset.baseMesh + '.AssetPathName' : preset.baseMesh;
  // Preset rows whose base body never met a linked item (no body-group evidence) stay outside the wardrobe presets.
  const otherPresets = Object.entries(presetRows).filter(([, r]) => { const m = assetPath(pickPath(r, preset.baseMesh)); return !m || !(m in genders); }).map(([n]) => n);
  report.otherPresets = otherPresets;
  const tablePackages = Object.fromEntries([preset.table, ...itemTables.map(t => t.table)].map(t => [t, packages[t]]));
  const draft = {
    provider: 'survey-' + rootId.slice(0, 8), label: path.basename(root) + ' (자동 조사)', description: '옷장 후보 조사로 만든 초안. 사람이 작성한 공급자가 있으면 그것이 우선한다.',
    survey: { schemaVersion: SURVEY_SCHEMA, rootId, generated: true },
    genders, anyGender: 'any', defaultGroup: 'player', rowGroups: otherPresets.length ? [{ pattern: '^(?:' + otherPresets.map(escapeRe).join('|') + ')$', group: 'other' }] : [], slots,
    itemTables: itemTables.map(t => t.kind === 'set' ? { table: t.table, kind: 'set', gender: t.gender, parts: t.parts } : { table: t.table, kind: 'single', slot: t.slot, mesh: t.mesh, gender: t.gender }),
    presets: { table: preset.table, baseMesh: preset.baseMesh, gender: baseGenderPath, links: preset.links.filter(l => l.basis !== 'ambiguous' && itemTables.some(t => t.table === l.table)).map(l => ({ field: l.field, table: l.table })), groups: ['player'] },
    surveyItemTables: itemTables.map(t => ({ table: t.table, from: t.from, link: t.link, evidence: t.evidence })),
    packageRoots: look.projectContent ? { '/Game/': look.projectContent } : {},
    importOptions: { engine: 'unreal', engineMode: 'auto', ...(version ? { version } : {}) },
    exportOptions: { motionMode: 'preview', faceChoice: 'unknown', hairChoice: 'unknown' },
    backend: 'cue4parse', tablePackages, detect: { rootId }
  };
  report.verdict = unresolved.length ? 'provider-draft-partial' : 'provider-draft';
  return { report, draft };
}

// Joint-name check of sampled item meshes against their base body (the wardrobe attaches parts by joint name).
export function boneVerdict(samples) {
  const ok = samples.filter(s => s.match?.ok).length;
  return { samples: samples.length, compatible: ok, share: samples.length ? ok / samples.length : 0, pass: samples.length > 0 && ok / samples.length >= 0.8 };
}

// Asset paths ('/Mount/...') in a dump, read in chunks so dumps larger than a JS string still scan.
const MAX_PARSE_BYTES = 400 * 1024 * 1024;
export function scanPaths(file) {
  const found = new Set(), fd = fs.openSync(file, 'r'), chunk = Buffer.alloc(8 * 1024 * 1024), re = /"(\/[A-Za-z0-9_]+\/[^"\\]{1,400})"/g;
  let tail = '';
  try {
    for (let n; (n = fs.readSync(fd, chunk, 0, chunk.length, null)) > 0;) {
      const text = tail + chunk.toString('utf8', 0, n);
      for (const m of text.matchAll(re)) found.add(m[1]);
      tail = text.slice(-512);
    }
  } finally { fs.closeSync(fd); }
  return [...found];
}

// Research reader run: package list -> <name>.rows.json / .meshsum.json in out. Credentials stay in a private temp file.
export async function readPackages({ workspace, root, version, credentials, packages, out }) {
  const dotnet = path.join(workspace, '.cache/dotnet-sdk/dotnet.exe'), reader = path.join(workspace, '.cache/extractors/cue-research/CharacterStudio.Research.dll');
  if (!fs.existsSync(dotnet) || !fs.existsSync(reader)) throw Error('옷장 표 판독 도구가 없습니다. tools/cue-research를 빌드하세요.');
  fs.mkdirSync(out, { recursive: true });
  const privateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wardrobe-survey-'));
  try {
    const request = path.join(privateDir, 'request.json');
    fs.writeFileSync(request, JSON.stringify({ root, version, output: out, keyFile: credentials?.keyFile ?? undefined, mappingFile: credentials?.mappingFile ?? undefined, packages }));
    await new Promise((resolve, reject) => execFile(dotnet, [reader, request], { cwd: workspace, maxBuffer: 256 * 1024 * 1024, windowsHide: true }, error => error ? reject(Error('표 판독 실패: ' + (error.code ?? error.message))) : resolve()));
  } finally { fs.rmSync(privateDir, { recursive: true, force: true }); fs.rmSync(path.join(out, 'files.json'), { force: true }); }
}

// Full survey of one registered game: read every data table, decide, sample joint names, write report and draft.
export async function surveyGame({ workspace, rootId, root, version, credentials, index, fingerprint, cacheDir, onProgress = () => {} }) {
  const key = crypto.createHash('sha256').update(String(fingerprint) + '\0' + rootId).digest('hex').slice(0, 16);
  const dir = path.join(cacheDir, rootId.slice(0, 16)), reportFile = path.join(dir, `survey-${key}.json`);
  if (fs.existsSync(reportFile)) return JSON.parse(fs.readFileSync(reportFile, 'utf8'));
  const started = Date.now();
  const dataTables = (index.entries ?? []).filter(e => e.kind === 'DataTable');
  // The reader names its output by package file name: the same package listed twice is read once, and different
  // packages sharing a file name are read in separate batches (table id = name, then name~2, name~3, ...).
  const ids = [...new Set(dataTables.map(e => e.id))], batches = [], packages = {}, where = {};
  for (const id of ids) {
    const n = path.basename(id).replace(/\.uasset$/i, '');
    let b = 0; while (batches[b]?.has(n)) b++;
    (batches[b] ??= new Map()).set(n, id);
    const table = b ? `${n}~${b + 1}` : n; packages[table] = id; where[table] = { batch: b, file: n };
  }
  const tableDir = path.join(dir, `tables-${key}`);
  onProgress({ stage: 'tables', total: ids.length, batches: batches.length });
  if (!fs.existsSync(path.join(tableDir, 'done'))) {
    for (const [b, batch] of batches.entries()) await readPackages({ workspace, root, version, credentials, packages: [...batch.values()], out: path.join(tableDir, String(b)) });
    fs.writeFileSync(path.join(tableDir, 'done'), '');
  }
  const tables = {}, unreadable = [];
  // Only tables that reference a skeletal mesh can be preset or item tables. A streamed scan of each dump's asset paths
  // decides that before parsing, so large non-mesh tables (effects, rewards: up to ~1 GB of dump) are never parsed.
  const lookup = indexLookup(index.entries ?? []), skipped = [], tooLarge = [];
  for (const [table, w] of Object.entries(where)) {
    const file = path.join(tableDir, String(w.batch), w.file + '.rows.json');
    try {
      if (!scanPaths(file).some(p => lookup.entryOf(p)?.kind === 'SkeletalMesh')) { skipped.push(table); continue; }
      if (fs.statSync(file).size > MAX_PARSE_BYTES) { tooLarge.push(table); continue; }
      tables[table] = readResearchRows(JSON.parse(fs.readFileSync(file, 'utf8')));
    } catch { unreadable.push(table); }
  }
  onProgress({ stage: 'decide' });
  const { report, draft } = surveyTables({ tables, packages, index, rootId, root, version });
  Object.assign(report, { fingerprint, dataTables: dataTables.length, uniquePackages: ids.length, sharedFileNames: Object.keys(packages).filter(t => t.includes("~")), parsedTables: Object.keys(tables).length, skippedNoMesh: skipped.length, tooLarge, unreadable });
  if (draft) {
    // Joint-name evidence per item table and slot (up to 4 meshes each) against the base body of their gender. Tables
    // whose parts do not attach by joint name (e.g. props held on sockets) are dropped from the draft, not the verdict.
    const look = indexLookup(index.entries ?? []);
    let catalog = buildSlotCatalog(draft, tables);
    const picks = [];
    for (const t of draft.itemTables) for (const slot of catalog.slots) {
      const list = catalog.items.filter(i => i.table === t.table && i.parts.some(p => p.slot === slot.id)), n = Math.min(4, list.length);
      for (let k = 0; k < n; k++) { const item = list[Math.floor(k * list.length / n)]; picks.push({ table: t.table, slot: slot.id, item: item.id, gender: item.gender, mesh: item.parts.find(p => p.slot === slot.id).mesh }); }
    }
    const meshPackages = [...new Set([...catalog.bases.map(b => b.mesh), ...picks.map(p => p.mesh)].map(m => look.entryOf(m)?.id).filter(Boolean))];
    onProgress({ stage: 'joints', total: meshPackages.length });
    const meshDir = path.join(dir, `meshes-${key}`);
    await readPackages({ workspace, root, version, credentials, packages: meshPackages, out: meshDir });
    const bones = mesh => { const id = look.entryOf(mesh)?.id; if (!id) return null; try { const info = JSON.parse(fs.readFileSync(path.join(meshDir, path.basename(id).replace(/.uasset$/i, '') + '.skin.json'), 'utf8')).referenceSkeleton.FinalRefBoneInfo; return info.map(b => ({ name: b.Name, parent: b.ParentIndex >= 0 ? info[b.ParentIndex].Name : null })); } catch { return null; } };
    const baseBones = catalog.bases.map(b => ({ gender: b.gender, bones: bones(b.mesh) })).filter(b => b.bones);
    const samples = picks.map(p => { const own = bones(p.mesh); if (!own) return { ...p, match: null, missing: true }; const against = baseBones.filter(b => p.gender === 'any' || b.gender === p.gender).map(b => boneMatch(own, b.bones)); return { ...p, match: against.find(m => m.ok) ?? against[0] ?? null }; });
    const perTable = Object.fromEntries(draft.itemTables.map(t => [t.table, boneVerdict(samples.filter(s => s.table === t.table && !s.missing))]));
    const dropped = Object.entries(perTable).filter(([, v]) => !v.pass).map(([t]) => t);
    report.joints = { perTable, dropped, notInstalled: samples.filter(s => s.missing).length, samples };
    if (dropped.length) {
      draft.itemTables = draft.itemTables.filter(t => !dropped.includes(t.table));
      draft.surveyItemTables = draft.surveyItemTables.filter(t => !dropped.includes(t.table));
      draft.presets.links = draft.presets.links.filter(l => !dropped.includes(l.table));
      for (const t of dropped) { delete draft.tablePackages[t]; report.unresolved.push(t + ': 표본 부품이 기본 몸 관절에 붙지 않음(관절 이름·부모 불일치)'); }
      const used = new Set(draft.itemTables.flatMap(t => t.kind === 'set' ? Object.values(t.parts.slots) : [t.slot]));
      draft.slots = draft.slots.filter(s => used.has(s.id));
    }
    if (!draft.itemTables.length) { report.verdict = 'compatible-parts'; report.reasons.push('표 구조는 있지만 표본 부품의 관절 이름이 기본 몸과 맞지 않습니다.'); }
    else {
      if (dropped.length && report.verdict === 'provider-draft') report.verdict = 'provider-draft-partial';
      catalog = buildSlotCatalog(draft, tables);
      report.catalog = { items: catalog.items.length, presets: catalog.presets.length, bases: catalog.bases.length, issues: catalog.issues.length, perSlot: Object.fromEntries(catalog.slots.map(s => [s.id, s.candidates])) };
    }
  }
  report.seconds = +((Date.now() - started) / 1000).toFixed(1);
  fs.mkdirSync(dir, { recursive: true });
  const result = { report, draft: report.verdict.startsWith('provider-draft') ? draft : null };
  fs.writeFileSync(reportFile, JSON.stringify(result, null, 1));
  // Dumps are large and only needed for this decision (the catalog reader reads its own tables): remove them.
  fs.rmSync(tableDir, { recursive: true, force: true }); fs.rmSync(path.join(dir, `meshes-${key}`), { recursive: true, force: true });
  return result;
}
