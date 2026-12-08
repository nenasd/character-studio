// Optional external failure analysis (docs/failure-diagnostics.md step 6). Off by
// default. The user sees the exact outbound text before anything is sent; the
// report is advice saved beside the bundle and is never applied automatically.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { prepareOutbound } = require('./llm-outbound.cjs');
const providers = require('./llm-providers.cjs');

const { PROVIDER_IDS } = providers;
const DEFAULT_PROVIDER = 'openai-compatible';
const fail = (code, message) => Object.assign(new Error(message), { code });

class FailureAnalysis {
  // encrypt/decrypt: OS-backed string encryption (Electron safeStorage in the app).
  constructor({ file, imports, workspace, home, encrypt, decrypt, analyze = providers.analyze, listModels = providers.listOpenAICompatibleModels }) {
    Object.assign(this, { file, imports, workspace, home, encrypt, decrypt, analyzeImpl: analyze, listModelsImpl: listModels });
    this.previews = new Map();
  }
  async read() { try { return JSON.parse(await fs.readFile(this.file, 'utf8')); } catch (error) { if (error.code === 'ENOENT') return {}; throw fail('LLM_SETTINGS_UNREADABLE', '분석 설정을 읽지 못했습니다.'); } }
  async write(value) { await fs.mkdir(path.dirname(this.file), { recursive: true }); await fs.writeFile(this.file + '.tmp', JSON.stringify(value, null, 1)); await fs.rename(this.file + '.tmp', this.file); }
  publicSettings(s) {
    // A provider saved by an earlier build that is no longer offered falls back to the default.
    const provider = PROVIDER_IDS.includes(s.provider) ? s.provider : DEFAULT_PROVIDER;
    return { enabled: s.enabled === true, provider, model: s.model ?? '', baseUrl: s.baseUrl ?? '', hasKey: !!s.keyCipher };
  }
  async settings() { return this.publicSettings(await this.read()); }
  async saveSettings(input = {}) {
    const current = await this.read(), next = { ...current };
    if (input.enabled !== undefined) next.enabled = input.enabled === true;
    if (input.provider !== undefined) { if (!PROVIDER_IDS.includes(input.provider)) throw fail('LLM_PROVIDER_UNKNOWN', '지원하지 않는 분석 공급자입니다.'); next.provider = input.provider; }
    if (input.model !== undefined) { const m = String(input.model).trim(); if (m.length > 200) throw fail('LLM_SETTINGS_INVALID', '모델 이름이 너무 깁니다.'); next.model = m; }
    if (input.baseUrl !== undefined) {
      const u = String(input.baseUrl).trim();
      if (u) { let parsed; try { parsed = new URL(u); } catch { throw fail('LLM_SETTINGS_INVALID', 'API 주소 형식이 올바르지 않습니다.'); } if (!['https:', 'http:'].includes(parsed.protocol)) throw fail('LLM_SETTINGS_INVALID', 'API 주소는 http(s)여야 합니다.'); }
      next.baseUrl = u;
    }
    if (input.apiKey !== undefined) {
      const key = String(input.apiKey).trim();
      if (!key) delete next.keyCipher;
      else { if (!this.encrypt) throw fail('LLM_KEY_STORAGE_UNAVAILABLE', '이 컴퓨터에서 키를 암호화해 저장할 수 없습니다.'); next.keyCipher = this.encrypt(key); }
    }
    await this.write(next);
    return this.publicSettings(next);
  }
  // Uses the address and key typed in the form when given (before saving), else the
  // saved ones. The key is used for this request only and never returned.
  async listModels({ baseUrl, apiKey } = {}) {
    const s = await this.read();
    const address = String(baseUrl ?? s.baseUrl ?? '').trim();
    if (address) { let parsed; try { parsed = new URL(address); } catch { throw fail('LLM_SETTINGS_INVALID', 'API 주소 형식이 올바르지 않습니다.'); } if (!['https:', 'http:'].includes(parsed.protocol)) throw fail('LLM_SETTINGS_INVALID', 'API 주소는 http(s)여야 합니다.'); }
    let key = typeof apiKey === 'string' && apiKey.trim() ? apiKey.trim() : null;
    if (!key && s.keyCipher) { if (!this.decrypt) throw fail('LLM_KEY_STORAGE_UNAVAILABLE', '저장된 키를 해독할 수 없습니다.'); key = this.decrypt(s.keyCipher); }
    return { models: await this.listModelsImpl({ apiKey: key, baseUrl: address }) };
  }
  bundleFor(jobId) {
    const job = this.imports.jobs.get(jobId);
    const file = job?.diagnosticBundle;
    if (!file) throw fail('DIAGNOSTIC_BUNDLE_MISSING', '이 작업에는 진단 묶음이 없습니다.');
    const base = path.resolve(this.workspace, '.cache/imports') + path.sep;
    if (!path.resolve(file).startsWith(base)) throw fail('DIAGNOSTIC_BUNDLE_OUTSIDE', '진단 묶음 위치가 올바르지 않습니다.');
    return { job, file };
  }
  // Exactly this text is sent if the user confirms.
  async preview(jobId) {
    const { job, file } = this.bundleFor(jobId), s = await this.read();
    const bundle = JSON.parse(await fs.readFile(file, 'utf8'));
    const gameRoot = this.imports.roots.get(job.rootId)?.probe?.root;
    const out = prepareOutbound(bundle, { gameRoot, workspace: this.workspace, home: this.home });
    const previewId = crypto.randomUUID();
    this.previews.set(previewId, { jobId, file, text: out.text, sha256: out.sha256 });
    let destination = null;
    if (s.baseUrl) try { destination = new URL(s.baseUrl).host; } catch {}
    return { previewId, text: out.text, chars: out.chars, estimatedTokens: out.estimatedTokens, logLinesTrimmed: out.logLinesTrimmed, settings: this.publicSettings(s), destination };
  }
  async analyze(previewId) {
    const preview = this.previews.get(previewId);
    if (!preview) throw fail('LLM_PREVIEW_REQUIRED', '전송 내용을 먼저 확인하세요.');
    const s = await this.read();
    if (s.enabled !== true) throw fail('LLM_DISABLED', '외부 분석이 꺼져 있습니다. 설정에서 켜세요.');
    const provider = this.publicSettings(s).provider;
    let apiKey = null;
    if (s.keyCipher) { if (!this.decrypt) throw fail('LLM_KEY_STORAGE_UNAVAILABLE', '저장된 키를 해독할 수 없습니다.'); apiKey = this.decrypt(s.keyCipher); }
    this.previews.delete(previewId);
    const result = await this.analyzeImpl(provider, { apiKey, model: s.model, baseUrl: s.baseUrl, text: preview.text });
    const record = { schema: 'failure-analysis-report/v1', createdAt: new Date().toISOString(), provider, model: result.model, outboundSha256: preview.sha256, usage: result.usage, report: result.report,
      note: '외부 모델의 추정입니다. 앱은 이 내용을 자동으로 적용하지 않습니다.' };
    const reportFile = path.join(path.dirname(preview.file), path.basename(preview.file, '.json') + '.analysis.json');
    await fs.writeFile(reportFile + '.tmp', JSON.stringify(record, null, 1)); await fs.rename(reportFile + '.tmp', reportFile);
    return { ...record, reportFile };
  }
}

module.exports = { FailureAnalysis, PROVIDER_IDS };
