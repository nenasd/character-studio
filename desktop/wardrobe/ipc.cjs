// Wardrobe IPC (docs/wardrobe-design.md section 4): the single additive entry from the desktop app into the
// wardrobe layer. It uses the app's own GameImports instance (one job at a time), calls tools/wardrobe and returns
// the assembled package to the viewer like any extracted model.
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { Worker } = require('node:worker_threads');

function registerWardrobe(ipcMain, { getImports }) {
  const state = { running: false, progress: null, result: null, error: null };
  const tool = (ws, name) => import(pathToFileURL(path.join(ws, 'tools', 'wardrobe', name)).href);
  const providers = ws => {
    const dir = path.join(ws, 'tools', 'wardrobe', 'providers');
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter(n => n.endsWith('.json')).map(n => { const file = path.join(dir, n), text = fs.readFileSync(file, 'utf8'); return { file, text, config: JSON.parse(text) }; });
  };
  const providerFor = (ws, root) => providers(ws).find(p => (p.config.detect?.anyFile ?? []).some(f => fs.existsSync(path.join(root, f)))) ?? null;
  const rootOf = async (imports, rootId) => { try { return imports.root(rootId); } catch { await imports.restore(rootId); return imports.root(rootId); } };
  const cacheDir = (ws, provider) => path.join(ws, '.cache', 'wardrobe', provider);
  const catalogs = new Map();
  let thumbnailQueue = Promise.resolve();
  let cacheUsers = 0, clearingCache = false;
  async function useCache(work) {
    if (clearingCache) throw new Error('캐시 정리가 끝난 뒤 옷장을 사용하세요.');
    cacheUsers++;
    try { return await work(); }
    finally { cacheUsers--; }
  }
  async function clearImportCache() {
    if (state.running || cacheUsers) throw new Error('옷장 작업을 마친 뒤 캐시를 삭제하세요.');
    if (clearingCache) throw new Error('캐시를 정리 중입니다.');
    clearingCache = true;
    try {
      const cleared = await (await getImports()).clearCache();
      catalogs.clear();
      Object.assign(state, { result: null, error: null });
      return cleared;
    } finally { clearingCache = false; }
  }
  // Assemble (unzip parts, merge glTF, write the package) runs on a worker thread so the window keeps responding.
  // An assembly error from the worker is the result; only a worker that cannot run falls back to the old in-process call.
  function assembleOffThread(ws, args, fallback) {
    let worker;
    try { worker = new Worker(path.join(ws, 'tools', 'wardrobe', 'assemble-worker.mjs'), { workerData: args }); }
    catch { return fallback(); }
    return new Promise((resolve, reject) => {
      let settled = false;
      worker.once('message', message => { settled = true; if (message?.ok) resolve(message.result); else reject(new Error(message?.message ?? '옷장 조립에 실패했습니다.')); });
      worker.once('error', () => { if (!settled) { settled = true; fallback().then(resolve, reject); } });
      worker.once('exit', code => { if (!settled) { settled = true; if (code === 0) reject(new Error('옷장 조립 스레드가 결과 없이 끝났습니다.')); else fallback().then(resolve, reject); } });
    });
  }
  // Installed-file check: item -> slots whose meshes the installed game lacks. Computed from the game's index when it is
  // in memory and saved with the folder fingerprint, so a later session reuses it until the game files change.
  const catalogDigest = catalog => crypto.createHash('sha256').update(JSON.stringify(catalog.items.map(i => [i.id, i.parts.map(p => p.mesh)]))).digest('hex').slice(0, 16);
  const availabilityFile = (ws, provider, rootId) => path.join(cacheDir(ws, provider.config.provider), `installed-${rootId.slice(0, 16)}.json`);
  async function availability(imports, rootId, provider, catalog) {
    let root = null; try { root = imports.root(rootId); } catch { root = null; }
    const fingerprint = root?.probe?.fingerprint ?? null, file = availabilityFile(imports.workspace, provider, rootId), digest = catalogDigest(catalog);
    if (root?.index) {
      const missing = (await tool(imports.workspace, 'extract-parts.mjs')).missingInstalledParts(catalog, provider.config, root.index);
      if (fingerprint) { try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, fingerprint, catalog: digest, checkedAt: new Date().toISOString(), missing: [...missing] })); } catch { /* the in-memory result still applies */ } }
      return { checked: 'index', missing };
    }
    try { const saved = JSON.parse(fs.readFileSync(file, 'utf8')); if (saved.schemaVersion === 1 && fingerprint && saved.fingerprint === fingerprint && saved.catalog === digest) return { checked: 'saved', missing: new Map(saved.missing), checkedAt: saved.checkedAt }; } catch { /* no saved result */ }
    return { checked: null, missing: new Map() };
  }
  async function catalogFor(imports, rootId) {
    const ws = imports.workspace, record = (await imports.registered()).find(r => r.id === rootId);
    if (!record) throw new Error('등록되지 않은 게임 폴더입니다.');
    const provider = providerFor(ws, record.root); if (!provider) throw new Error('이 게임은 옷장을 지원하지 않습니다.');
    const root = await rootOf(imports, rootId);
    const { loadCatalog } = await tool(ws, 'catalog-source.mjs');
    const loaded = await loadCatalog({ workspace: ws, root: record.root, version: provider.config.importOptions?.version, credentials: root.credentials, config: provider.config, configText: provider.text, cacheDir: cacheDir(ws, provider.config.provider) });
    catalogs.set(rootId, { provider, catalog: loaded.catalog, root: record.root });
    return catalogs.get(rootId);
  }

  ipcMain.handle('wardrobe-available', async () => {
    const imports = await getImports(), ws = imports.workspace;
    return (await imports.registered()).flatMap(r => { const p = providerFor(ws, r.root); return p ? [{ rootId: r.id, root: r.root, provider: p.config.provider, label: p.config.label ?? p.config.provider }] : []; });
  });
  // The window gets a compact catalog: slots, presets and item names with their slots (no table data).
  ipcMain.handle('wardrobe-catalog', (_, rootId) => useCache(async () => {
    const imports = await getImports(), { provider, catalog } = await catalogFor(imports, rootId);
    const { checked, missing } = await availability(imports, rootId, provider, catalog);
    return { provider: provider.config.provider, label: provider.config.label, installedChecked: checked, bases: catalog.bases.map(b => ({ id: b.id, gender: b.gender, name: b.mesh.split('.').pop() })),
      presets: catalog.presets.map(p => ({ id: p.id, row: p.row, base: p.base, gender: p.gender, items: p.items, bodyProfile: p.bodyProfile, rigFamily: catalog.bases.find(b => b.id === p.base)?.rigFamily })),
      bodyPresets: (catalog.bodyPresets ?? []).map(({ id, row, profile }) => ({ id, row, profile })), slots: catalog.slots.map(s => ({ id: s.id, label: s.label })),
      items: catalog.items.map(i => ({ id: i.id, row: i.row, group: i.group, gender: i.gender, slots: [...new Set(i.parts.map(p => p.slot))], missing: missing.get(i.id) ?? [], thumbnail: !!i.thumbnail, rigFamilies: Object.fromEntries(i.parts.filter(p => p.rigFamily).map(p => [p.slot, p.rigFamily])) })) };
  }));
  ipcMain.handle('wardrobe-thumbnails', (_, rootId, ids) => useCache(async () => {
    if (!Array.isArray(ids) || ids.length > 256 || !ids.every(id => typeof id === 'string')) throw new Error('잘못된 옷장 썸네일 요청입니다.');
    const selected = new Set(ids);
    const request = thumbnailQueue.then(async () => {
      const imports = await getImports(), { provider, catalog, root } = catalogs.get(rootId) ?? await catalogFor(imports, rootId);
      const game = await rootOf(imports, rootId);
      const { loadThumbnails } = await tool(imports.workspace, 'catalog-source.mjs');
      return loadThumbnails({ workspace: imports.workspace, root, fingerprint: game.probe?.fingerprint, credentials: game.credentials, config: provider.config,
        cacheDir: path.join(cacheDir(imports.workspace, provider.config.provider), 'thumbnails'), items: catalog.items.filter(item => selected.has(item.id)) });
    });
    thumbnailQueue = request.catch(() => {});
    return request;
  }));
  ipcMain.handle('wardrobe-status', () => ({ ...state }));
  ipcMain.handle('wardrobe-assemble', (_, rootId, selection, bodyPresetId = '') => useCache(async () => {
    const imports = await getImports();
    if (state.running) throw new Error('옷장 조립이 이미 진행 중입니다.');
    if (imports.active || imports.starting) throw new Error('진행 중인 가져오기 작업을 완료하거나 취소하세요.');
    if (!Array.isArray(selection) || !selection.length || !selection.every(s => typeof s === 'string')) throw new Error('잘못된 옷장 선택입니다.');
    if (typeof bodyPresetId !== 'string') throw new Error('잘못된 체형 프리셋입니다.');
    Object.assign(state, { running: true, progress: { stage: 'catalog' }, result: null, error: null });
    (async () => {
      const ws = imports.workspace, { provider, catalog, root } = catalogs.get(rootId) ?? await catalogFor(imports, rootId);
      const bodyPreset = bodyPresetId ? catalog.bodyPresets?.find(p => p.id === bodyPresetId) : null;
      if (bodyPresetId && (!bodyPreset || catalog.presets.find(p => p.id === selection[0])?.bodyProfile !== bodyPreset.profile)) throw new Error('선택한 기본 모델에 적용할 수 없는 체형 프리셋입니다.');
      const dir = cacheDir(ws, provider.config.provider);
      const { extractParts } = await tool(ws, 'extract-parts.mjs');
      // Extraction loads the game index; record the installed-file check from it whether or not this selection succeeds.
      const report = await extractParts({ imports, workspace: ws, config: provider.config, catalog, rootId, selection, cacheDir: path.join(dir, 'parts'), onProgress: p => { state.progress = p; } }).finally(() => availability(imports, rootId, provider, catalog).catch(() => {}));
      const failed = report.parts.filter(p => p.error); if (failed.length) throw new Error('부품 추출 실패: ' + failed.map(p => `${p.slot} ${p.error}`).join(', '));
      state.progress = { stage: 'assemble' };
      const outputHash = crypto.createHash('sha256').update(report.pipeline + '\0' + selection.join(','));
      if (bodyPreset) outputHash.update('\0' + JSON.stringify(bodyPreset));
      const outDir = path.join(dir, 'assembled', outputHash.digest('hex').slice(0, 16));
      const args = { config: provider.config, configDir: path.dirname(provider.file), catalog, report, cacheDir: path.join(dir, 'parts'), outDir, gameRoot: root, bodyPreset };
      const result = await assembleOffThread(ws, args, async () => (await tool(ws, 'assemble.mjs')).assemble(args));
      const replacements = report.parts.filter(p => p.replacedBy).map(p => ({ slot: p.slot, item: p.item, by: p.replacedBy }));
      state.result = { packageFile: result.packageFile, rules: result.rules, parts: result.parts, replacements, seconds: report.parts.reduce((s, p) => s + (p.cache === 'miss' ? p.seconds : 0), 0) };
    })().catch(error => { state.error = error.message; }).finally(() => { state.running = false; state.progress = null; });
    return { started: true };
  }));
  ipcMain.handle('wardrobe-open', () => useCache(async () => {
    if (!state.result) throw new Error('조립된 옷장 결과가 없습니다.');
    return [{ name: 'character.charpack', data: await fs.promises.readFile(state.result.packageFile) }];
  }));
  return { clearImportCache };
}

module.exports = { registerWardrobe };
