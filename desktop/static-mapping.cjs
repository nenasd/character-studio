// Standalone static .usmap generation for the desktop app.
// Deliberately independent of GameImports (scan / extract / motions): it never reads or changes registrations,
// keys, caches or jobs. It only writes <workspace>/.cache/mappings/static-<exe>-<sha12>.usmap (+ .report.json).
// Connecting the file to a registered game stays a separate, explicit user action ("매핑 파일 선택").
const path = require('node:path');
const { spawn } = require('node:child_process');

const TIMEOUT_MS = 10 * 60 * 1000;

class StaticMappingGenerator {
  constructor(workspace, executable, options = {}) {
    this.workspace = workspace; this.executable = executable; this.running = null;
    this.spawn = options.spawn ?? spawn; this.timeoutMs = options.timeoutMs ?? TIMEOUT_MS; this.outDirOverride = options.outDir ?? null;
  }
  get outDir() { return this.outDirOverride ?? path.join(this.workspace, '.cache', 'mappings'); }
  generate(exePath) {
    if (this.running) return Promise.reject(Object.assign(new Error('매핑 생성이 이미 진행 중입니다.'), { code: 'STATIC_MAPPING_BUSY' }));
    if (typeof exePath !== 'string' || !path.isAbsolute(exePath) || exePath.includes('\0') || !/\.exe$/i.test(exePath)) return Promise.reject(Object.assign(new Error('게임 실행 파일(.exe)을 선택하세요.'), { code: 'STATIC_MAPPING_NOT_PE' }));
    const script = path.join(this.workspace, 'tools', 'unreal-static-usmap.mjs');
    const run = new Promise((resolve, reject) => {
      const child = this.spawn(this.executable, [script, '--exe', exePath, '--out-dir', this.outDir], { cwd: this.workspace, windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '', err = '';
      const timer = setTimeout(() => { child.kill(); }, this.timeoutMs);
      child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
      child.stdout.on('data', d => { out = (out + d).slice(-200000); });
      child.stderr.on('data', d => { err = (err + d).slice(-20000); });
      child.on('error', () => { clearTimeout(timer); reject(Object.assign(new Error('매핑 생성 프로세스를 시작하지 못했습니다.'), { code: 'STATIC_MAPPING_SPAWN_FAILED' })); });
      child.on('close', code => {
        clearTimeout(timer);
        const last = out.trim().split(/\r?\n/).reverse().map(line => { try { return JSON.parse(line); } catch { return null; } }).find(Boolean);
        if (code === 0 && last?.status === 'completed') return resolve(last);
        if (last?.status === 'failed') return reject(Object.assign(new Error(last.message), { code: last.code }));
        reject(Object.assign(new Error('매핑 생성이 실패했습니다.' + (err ? ' ' + err.trim().split(/\r?\n/).at(-1) : '')), { code: 'STATIC_MAPPING_FAILED' }));
      });
    });
    this.running = run;
    return run.finally(() => { this.running = null; });
  }
}

module.exports = { StaticMappingGenerator };
