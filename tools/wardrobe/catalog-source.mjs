// Wardrobe slot catalog from the installed game's data tables. The worker request
// contains credential paths and lives only in the temporary job directory.
import fs from 'node:fs';
import files from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import backendsModule from '../../desktop/extractor-backends.cjs';
import { assertBackendContract } from '../backend-contract.mjs';
import { buildSlotCatalog, readResearchRows } from './slot-catalog.mjs';
import { packageOf } from './extract-parts.mjs';

const runWorker = promisify(execFile);
const operation = 'read-data-tables';

function workerMessages(stdout = '') {
  return stdout.split(/\r?\n/).flatMap(line => {
    try { return [JSON.parse(line)]; } catch { return []; }
  });
}

function configuredReader(workspace, config) {
  const worker = backendsModule.backends[config.backend ?? 'cue4parse'];
  if (!worker || worker.engine !== 'unreal') throw Error('옷장 데이터를 읽을 Unreal 추출기가 설정되지 않았습니다.');
  const file = path.join(workspace, worker.executable);
  if (!fs.existsSync(file)) throw Error('옷장 데이터를 읽을 Unreal 추출기가 없습니다.');
  return { worker, file };
}

export function catalogKey({ configText, root, mappingFile }) {
  return crypto.createHash('sha256').update(configText).update('\0' + root + '\0' + path.basename(mappingFile ?? '')).digest('hex').slice(0, 16);
}

export async function loadCatalog({ workspace, root, version, credentials, config, configText, cacheDir }) {
  const key = catalogKey({ configText, root, mappingFile: credentials?.mappingFile });
  const file = path.join(cacheDir, `catalog-${key}.json`);
  if (fs.existsSync(file)) return { catalog: JSON.parse(fs.readFileSync(file, 'utf8')), file, cached: true };
  const { worker, file: reader } = configuredReader(workspace, config);
  const options = { cwd: workspace, windowsHide: true };
  const { stdout } = await runWorker(reader, ['--capabilities'], options);
  const capability = assertBackendContract(config.backend ?? 'cue4parse', worker.version, workerMessages(stdout).find(message => message?.backend));
  if (!capability.stages?.includes(operation)) throw Error('현재 Unreal 추출기가 옷장 데이터 테이블 읽기를 지원하지 않습니다.');

  const privateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wardrobe-request-'));
  const optional = [config.bodyPresets?.table, config.thumbnails?.table].filter(name => Object.hasOwn(config.tablePackages, name));
  const unavailable = error => ['DATA_TABLE_NOT_FOUND', 'DATA_TABLE_AMBIGUOUS'].includes(error.code);
  let tables;
  try {
    const request = path.join(privateDir, 'request.json');
    const output = path.join(privateDir, 'tables');
    async function readTables(tablePackages) {
      fs.writeFileSync(request, JSON.stringify({ operation, root, version, output, keyFile: credentials?.keyFile, mappingFile: credentials?.mappingFile, tablePackages }));
      try { await runWorker(reader, [request], options); }
      catch (error) {
        const failure = workerMessages(error.stdout).find(message => message?.status === 'failed');
        throw Object.assign(Error(failure?.message ?? 'Unreal 추출기가 옷장 데이터 테이블을 읽지 못했습니다.'), { code: failure?.code });
      }
      return JSON.parse(fs.readFileSync(path.join(output, 'result.json'), 'utf8'));
    }
    try { tables = await readTables(config.tablePackages); }
    catch (error) {
      if (!optional.length || !unavailable(error)) throw error;
      const required = Object.fromEntries(Object.entries(config.tablePackages).filter(([name]) => !optional.includes(name)));
      tables = await readTables(required);
      for (const name of optional) {
        try { Object.assign(tables, await readTables({ [name]: config.tablePackages[name] })); }
        catch (error) { if (!unavailable(error)) throw error; }
      }
    }
  } finally { fs.rmSync(privateDir, { recursive: true, force: true }); }
  const rows = Object.fromEntries(Object.keys(config.tablePackages).flatMap(name => {
    if (Object.hasOwn(tables, name)) return [[name, readResearchRows(tables[name])]];
    if (optional.includes(name)) return [];
    throw Error('옷장 표를 읽지 못했습니다: ' + name);
  }));
  const catalog = buildSlotCatalog(config, rows);
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(catalog));
  return { catalog, file, cached: false };
}

const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const validPng = bytes => bytes.length >= 24 && bytes.length <= 128 * 1024 && bytes.subarray(0, 8).equals(pngSignature);

export async function loadThumbnails({ workspace, root, fingerprint, credentials, config, cacheDir, items }) {
  const pairs = items.filter(item => item.thumbnail).map(({ id, thumbnail }) => [id, thumbnail]);
  if (!pairs.length) return {};
  const { file: reader } = configuredReader(workspace, config);
  const images = new Map(), missing = new Map();
  for (const icon of new Set(pairs.map(([, icon]) => icon))) {
    const key = crypto.createHash('sha256').update(JSON.stringify([root, fingerprint, icon])).digest('hex').slice(0, 32);
    const target = path.join(cacheDir, key + '.png');
    const bytes = await files.readFile(target).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
    if (bytes && validPng(bytes)) images.set(icon, bytes);
    else missing.set(icon, { key, target });
  }
  if (missing.size) {
    const job = await files.mkdtemp(path.join(os.tmpdir(), 'wardrobe-thumbnails-'));
    try {
      const output = path.join(job, 'images');
      const request = path.join(job, 'request.json');
      const thumbnailSources = Object.fromEntries([...missing].map(([icon, { key }]) => [key, { package: packageOf(config, icon), object: icon.slice(icon.lastIndexOf('.') + 1) }]));
      await files.writeFile(request, JSON.stringify({ operation: 'texture-thumbnails', root, output, version: config.importOptions?.version, keyFile: credentials?.keyFile, mappingFile: credentials?.mappingFile, thumbnailSources }));
      await runWorker(reader, [request], { cwd: workspace, windowsHide: true });
      await files.mkdir(cacheDir, { recursive: true });
      for (const [icon, { key, target }] of missing) {
        const bytes = await files.readFile(path.join(output, key + '.png')).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
        if (!bytes || !validPng(bytes)) continue;
        images.set(icon, bytes);
        const staged = target + '.' + crypto.randomUUID() + '.tmp';
        try { await files.writeFile(staged, bytes, { flag: 'wx' }); await files.rename(staged, target); }
        finally { await files.rm(staged, { force: true }); }
      }
    } finally { await files.rm(job, { recursive: true, force: true }); }
  }
  return Object.fromEntries(pairs.flatMap(([id, icon]) => images.has(icon) ? [[id, 'data:image/png;base64,' + images.get(icon).toString('base64')]] : []));
}
