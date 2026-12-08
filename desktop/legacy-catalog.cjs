// Legacy catalog regression support only; not used by the application library.
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { unzipSync, strFromU8 } = require('fflate');
const { motionPlan } = require('./hit2-motions.cjs');
const { normalizeInventory } = require('./inventory.cjs');
const { pipelineSignature } = require('./pipeline-signature.cjs');
const { zzzReadiness } = require('./zzz-readiness.cjs');
const { preparationCommand } = require('./extraction-adapters.cjs');

// The renderer can select catalog IDs only. Source paths and executable arguments
// are resolved here, outside the sandboxed renderer.
class Library {
  constructor(workspace, executable, notify = () => {}) {
    this.workspace = workspace; this.executable = executable; this.notify = notify;
    this.jobs = new Map(); this.entries = new Map(); this.inspections = new Map();
  }
  async catalog() {
    const hit = JSON.parse(await fs.readFile(path.join(this.workspace, 'catalog/hit2-discovery.json'), 'utf8'));
    const zzz = JSON.parse(await fs.readFile(path.join(this.workspace, 'catalog/zzz-discovery.json'), 'utf8'));
    const hitInventory=normalizeInventory(hit,'hit2'), zzzInventory=normalizeInventory(zzz,'zzz');
    const unitySignature=await pipelineSignature(this.workspace,'zzz');
    const indexedItems=new Map(hitInventory.items.map(i=>[i.id,i]));
    this.entries.clear();
    const register = (entry, recipe) => { this.entries.set(entry.id, { ...entry, recipe }); return entry; };
    const hitGroups = new Map();
    for (const e of hit.appearanceEntries.filter(e => e.bodyCandidates.length)) {
      if (!e.classCode) continue;
      const groupId = `${e.family}:${e.classCode || 'Skin'}`;
      if (!hitGroups.has(groupId)) hitGroups.set(groupId, { id: groupId, label: `${e.family} / ${e.classCode || '공용 코스튬'}`, variants: [] });
      hitGroups.get(groupId).variants.push(register({ id: e.id, label: e.variant, kind: e.kind, ready: false, note: '모델 외형 · 게임 아이템명 및 착용 조건 미검증', hairOptions: this.hairOptions(e) }, { game: 'hit2', entry: e.id, expectedHair: e.componentPlan?.hair?.selectedAsset || e.hairCandidates[0] || null }));
      this.entries.get(e.id).recipe.motionPlan=motionPlan(hit,e,e.classCode);
    }
    for (const group of hitGroups.values()) {
      const [family, classCode] = group.id.split(':');
      for (const e of hit.appearanceEntries.filter(e => e.family === family && !e.classCode && e.bodyCandidates.length)) {
        group.variants.push(register({ id: e.id + ':motions:' + classCode, label: '코스튬 / ' + e.variant, kind: e.kind, ready: false, note: '동일 체형 코스튬 후보 · 직업 모션 연결 및 착용 조건 확인 필요', hairOptions: this.hairOptions(e) }, { game: 'hit2', entry: e.id, classCode, expectedHair: e.componentPlan?.hair?.selectedAsset || e.hairCandidates[0] || null }));
        this.entries.get(e.id + ':motions:' + classCode).recipe.motionPlan=motionPlan(hit,e,classCode);
      }
    }
    const zzzGroups = zzz.characters.map(c => ({ id: c.id, label: c.label, variants: c.variants.map(v => register({
      id: `zzz:${c.id}:${v.id}`, label: v.label, kind: v.kind, ready: false,
      extractable: zzzReadiness(v.sourceBindings).extractable,
      readinessCode: zzzReadiness(v.sourceBindings).code,
      note: zzzReadiness(v.sourceBindings).reason,
      unavailableReason: zzzReadiness(v.sourceBindings).reason
    }, { game: 'zzz', character: c.id, variant: v.id, converterSignature:unitySignature, motionSignature:crypto.createHash('sha256').update(JSON.stringify([...new Set(v.sourceBindings.animations.entries.map(r=>r.name))].sort())).digest('hex') })) }));
    const equipment=hit.weaponEntries.filter(e=>e.selectable).map(e=>register({id:e.id,label:e.label,kind:'equipment',classCode:indexedItems.get(e.id).classification.classCode,grade:indexedItems.get(e.id).grade,slot:'weapon',ready:false,extractable:false,note:'원본 무기 모델 후보 · 아이템 등급·장착 소켓·호환표 미연결',unavailableReason:'무기 모델은 발견했으나 아이템 등급과 장착 소켓 연결이 아직 확인되지 않았습니다.'},indexedItems.get(e.id).recipe));
    for (const entry of this.entries.values()) {
      if (entry.extractable === false) entry.note = entry.unavailableReason||'원본 메시 연결 조사 필요 · 자동 추출은 아직 지원하지 않습니다.';
      const cached = await this.existing(entry);
      if (cached) {
        entry.ready = true; entry.extractable = true;
        const info = await this.inspect(cached);
        entry.note = '준비된 패키지 · ' + (info.audit?.status === 'passed' ? '부품 참조 검사 통과' : info.audit?.status === 'warning' ? '부품 확인 경고 있음' : '부품 구성 미검사');
      } else if (entry.recipe.game === 'hit2' && !entry.recipe.expectedHair) entry.note += ' · 머리카락 구성 확인 필요';
    }
    const summary=i=>({schemaVersion:i.schemaVersion,counts:i.counts,game:i.game});
    const games = [{ id: 'hit2', label: 'HIT2', characters: [...hitGroups.values()], equipment, gradeFolders:hitInventory.grades, inventory:summary(hitInventory) }, { id: 'zzz', label: 'ZZZ', characters: zzzGroups, inventory:summary(zzzInventory) }];
    // Copy statuses after cache lookup; the returned compact objects omit the
    // multi-megabyte source maps and all local extraction credentials.
    for (const game of games) for (const c of game.characters) for (const v of c.variants) Object.assign(v, { ready: this.entries.get(v.id).ready, note: this.entries.get(v.id).note, extractable: this.entries.get(v.id).extractable });
    return { games, workspace: this.workspace, limitations: { equipment: '무기 모델은 발견했으나 장착 소켓·직업 호환표를 아직 검증하지 않았습니다.', labels: '목록은 내부 파일 식별자입니다. NPC·스토리용 모델 후보가 포함될 수 있습니다.' } };
  }
  hairOptions(entry) {
    return [{ id: 'default', label: entry.componentPlan?.hair?.selectedAsset ? '원본 참조 머리카락 자동 연결' : '자동 선택 · 원본 연결 미확인' }, ...(entry.componentPlan?.hair?.candidates || []).map(c=>({ id: c.asset, label: c.label + (c.appearanceLinkVerified ? ' · 원본 참조' : ' · 외형 연결 미확인') })), { id:'none',label:'머리카락 연결 안 함' }];
  }
  configure(id, options = {}) {
    const entry = this.entries.get(id); if (!entry) throw new Error('목록에 없는 캐릭터입니다.');
    if (!options || typeof options !== 'object' || Array.isArray(options)) throw new Error('잘못된 준비 옵션입니다.');
    if (options.rebuild !== undefined && typeof options.rebuild !== 'boolean') throw new Error('잘못된 재검사 옵션입니다.');
    const hair = options.hair ?? 'default';
    if (hair === 'default') return entry;
    if (!entry.hairOptions?.some(o=>o.id === hair)) throw new Error('카탈로그에 없는 머리카락입니다.');
    return { ...entry, id: id + ':hair:' + crypto.createHash('sha256').update(hair).digest('hex').slice(0, 16), recipe: { ...entry.recipe, hair, expectedHair: hair === 'none' ? null : hair } };
  }
  async inspect(file) {
    const stat = await fs.stat(file), stamp = stat.mtimeMs + ':' + stat.size;
    const previous = this.inspections.get(file); if (previous?.stamp === stamp) return previous;
    const entries = unzipSync(new Uint8Array(await fs.readFile(file)), { filter: f => ['manifest.json', 'selection-report.json', 'conversion-report.json'].includes(f.name) });
    const json = name => entries[name] ? JSON.parse(strFromU8(entries[name])) : {};
    const manifest = json('manifest.json'), selection = json('selection-report.json'), conversion = json('conversion-report.json');
    const info = { stamp, audit: manifest.componentAudit, hitQualityPolicy:manifest.pipeline?.qualityPolicy, motionInventory: manifest.motionInventory, selectedMotionCount: selection.motionAssets?.length??manifest.animations?.length, pipeline: manifest.preparationPipeline, hair: manifest.componentAudit?.items?.find(i=>i.role==='hair')?.source || selection.hairAsset || conversion.hair || null };
    this.inspections.set(file, info); return info;
  }
  target(entry) {
    const key = crypto.createHash('sha256').update('catalog-v1:' + entry.id).digest('hex').slice(0, 24);
    return path.join(this.workspace, 'local-assets/library', key + '.charpack');
  }
  async existing(entry) {
    const candidates = [this.target(entry)];
    if (entry.id === 'hit2:HF:class:Bow:002') candidates.push(path.join(this.workspace, 'local-assets/HIT2-HF-Bow-002.charpack'));
    if (!entry.recipe.hair && entry.recipe.game === 'zzz' && entry.recipe.character === 'Anbi' && entry.recipe.variant === 'default') candidates.push(path.join(this.workspace, 'local-assets/ZZZ-Character.charpack'));
    for (const file of candidates) { try {
      if ((await fs.stat(file)).size <= 0) continue;
      const info = await this.inspect(file);
      if (info.audit?.status === 'failed') continue;
      if (entry.recipe.game==='zzz' && info.pipeline?.unityTopology !== 2) continue;
      if(entry.recipe.converterSignature&&info.pipeline?.signature!==entry.recipe.converterSignature)continue;
      if(entry.recipe.game==='zzz'&&entry.recipe.motionSignature&&(!info.motionInventory||info.motionInventory.truncated||info.motionInventory.signature!==entry.recipe.motionSignature))continue;
      if(entry.recipe.motionPlan && (info.motionInventory ? info.motionInventory.signature!==entry.recipe.motionPlan.signature||info.motionInventory.truncated : info.selectedMotionCount!==undefined&&info.selectedMotionCount<entry.recipe.motionPlan.paths.length))continue;
      if(entry.recipe.motionPlan&&info.hitQualityPolicy!=='highest-available-cooked-assets-v1')continue;
      if (entry.recipe.expectedHair && (!info.hair || path.basename(info.hair).toLowerCase().replace(/\.(gltf|uasset)$/, '') !== path.basename(entry.recipe.expectedHair).toLowerCase().replace(/\.(gltf|uasset)$/, ''))) continue;
      return file;
    } catch {} }
    return null;
  }
  async prepare(id, options = {}) {
    const entry = this.configure(id, options);
    const existing = await this.existing(entry);
    if (existing && !options.rebuild) return { id: entry.id, state: 'ready', cached: true };
    if (entry.extractable === false) throw new Error(entry.unavailableReason||'이 외형은 원본 메시 연결 조사 후 추출할 수 있습니다.');
    if ([...this.jobs.values()].some(j => j.state === 'running')) throw new Error('다른 캐릭터를 준비 중입니다. 완료 후 선택하세요.');
    const output = this.target(entry);
    await fs.mkdir(path.dirname(output), { recursive: true });
    const r = entry.recipe;
    const {args}=preparationCommand(r,output);
    const job = { id: entry.id, state: 'running', log: '', startedAt: new Date().toISOString() };
    this.jobs.set(entry.id, job);
    const child = spawn(this.executable, args, { cwd: this.workspace, windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', TEMP: path.join(this.workspace, '.cache/tmp'), TMP: path.join(this.workspace, '.cache/tmp') }, stdio: ['ignore', 'pipe', 'pipe'] });
    const update = () => this.notify(this.status(entry.id));
    const append = data => { job.log = (job.log + data.toString()).slice(-12000); update(); };
    child.stdout.on('data', append); child.stderr.on('data', append);
    child.on('error', err => { job.state = 'failed'; job.log += '\n' + err.message; update(); });
    child.on('close', async code => {
      if (job.state !== 'running') return;
      job.state = code === 0 && await this.existing(entry) ? 'ready' : 'failed';
      if(job.state === 'failed') {
        for (const line of job.log.trim().split(/\r?\n/).reverse()) { try { const result=JSON.parse(line); if(result.status==='failed'||result.type==='error'){job.failure={code:result.code??'EXTRACTION_FAILED',message:result.message,stage:result.stage,log:result.log};break;} } catch {} }
      }
      job.exitCode = code; job.finishedAt = new Date().toISOString(); update();
    });
    return this.status(entry.id);
  }
  status(id) { const j = this.jobs.get(id); return j ? { ...j } : { id, state: 'idle' }; }
  async open(id, options = {}) {
    const entry = this.configure(id, options);
    const file = await this.existing(entry); if (!file) throw new Error('먼저 캐릭터 준비를 실행하세요.');
    return [{ name: path.basename(file), data: new Uint8Array(await fs.readFile(file)) }];
  }
}
module.exports = { Library };
