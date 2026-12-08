const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { WorkerOutput } = require('./worker-output.cjs');

const cancelled = job => ['cancelled', 'cancelling'].includes(job.state);

// Owns execution and settlement only. Original-source acceptance, credentials,
// result-cache policy and diagnostic contents belong to the calling service.
class ImportJobRunner {
  constructor({ workspace, executable }) {
    this.workspace = workspace;
    this.executable = executable;
    this.jobs = new Map();
    this.active = null;
    this.acceptanceCancellation = new Map();
    this.preparing = null;
    this.stopping = false;
    this.closed = false;
    this.shutdownPromise = null;
  }

  assertOpen() {
    if (this.stopping) throw Object.assign(new Error('앱 종료 중에는 새 가져오기 작업을 시작할 수 없습니다.'), {code: 'IMPORT_SHUTTING_DOWN'});
  }

  // Reserve preparation synchronously, before any probe, version trial or file read.
  async prepare(task) {
    this.assertOpen();
    if (this.preparing || this.active) throw new Error('다른 가져오기 작업이 실행 중입니다.');
    let release;
    const settled = new Promise(resolve => { release = resolve; });
    this.preparing = settled;
    try { return await task(); }
    finally { this.preparing = null; release(); }
  }

  activate(job, cancelAcceptance) {
    this.assertOpen();
    if (this.active) throw new Error('다른 가져오기 작업이 실행 중입니다.');
    this.jobs.set(job.id, job);
    this.active = job;
    if (cancelAcceptance) this.acceptanceCancellation.set(job.id, cancelAcceptance);
    let resolve;
    job.settled = new Promise(done => { resolve = done; });
    return () => {
      job.finishedAt ??= new Date().toISOString();
      job.executionPhase = 'settled';
      this.acceptanceCancellation.delete(job.id);
      if (this.active === job) this.active = null;
      resolve();
    };
  }

  async reportFailure(job, error, phase, onFailure) {
    if (cancelled(job)) { job.state = 'cancelled'; return; }
    job.state = 'failed';
    job.problem ??= {
      code: error.code ?? 'RESULT_ACCEPTANCE_FAILED',
      message: error.message,
      stage: job.operation,
    };
    job.log += '\n' + error.message;
    try { await onFailure?.({ phase, error, job }); }
    catch (diagnosticError) {
      job.log += '\n' + JSON.stringify({ stage: 'diagnostic-write-warning', message: diagnosticError.message });
    }
  }

  acceptCached(job, accept, { onFailure, cancelAcceptance } = {}) {
    const settle = this.activate(job, cancelAcceptance);
    job.cached = true;
    job.executionPhase = 'queued';
    setImmediate(async () => {
      try {
        if (cancelled(job)) return;
        job.executionPhase = 'acceptance';
        await accept();
        if (!cancelled(job)) job.state = 'ready';
      } catch (error) {
        await this.reportFailure(job, error, 'acceptance', onFailure);
      } finally {
        if (cancelled(job)) job.state = 'cancelled';
        settle();
      }
    });
    return job;
  }

  start(job, { requestFile, accept, onAccepted, onFailure, cleanup, cancelAcceptance } = {}) {
    const settle = this.activate(job, cancelAcceptance);
    const output = new WorkerOutput();
    const logFile = path.join(job.jobDir, 'extract.log');
    let logWrites = Promise.resolve();
    const append = data => {
      job.log = (job.log + String(data)).slice(-20000);
      logWrites = logWrites.then(() => fs.appendFile(logFile, data)).catch(() => {});
    };
    const capture = (data, source) => { output.append(data, source); append(data); };
    job.executionPhase = 'worker';

    const finish = async (code, signal) => {
      let phase = 'worker';
      try {
        await logWrites;
        if (cancelled(job)) { job.state = 'cancelled'; return; }
        const failure = output.finish(code, signal);
        if (failure || job.problem) {
          job.problem ??= { ...failure, stage: job.operation };
          throw new Error(job.problem.message);
        }
        phase = job.executionPhase = 'acceptance';
        const result = JSON.parse(await fs.readFile(path.join(job.jobDir, 'result.json'), 'utf8'));
        const accepted = await accept(result);
        if (cancelled(job)) { job.state = 'cancelled'; return; }
        job.state = 'ready';
        job.finishedAt = new Date().toISOString();
        job.executionPhase = 'finalizing';
        await onAccepted?.(accepted, append);
      } catch (error) {
        await this.reportFailure(job, error, phase, onFailure);
      } finally {
        try { await logWrites; await cleanup?.(); }
        catch (error) {
          append('\n' + JSON.stringify({ stage: 'cleanup-warning', message: '작업 중간 파일을 정리하지 못했습니다: ' + error.message }));
        } finally {
          await logWrites;
          settle();
        }
      }
    };

    try {
      const child = spawn(this.executable, [path.join(this.workspace, 'tools/extract-game.mjs'), '--request', requestFile], {
        cwd: this.workspace, windowsHide: true,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', TEMP: job.jobDir, TMP: job.jobDir },
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      });
      job.child = child;
      for (const [source, stream] of [['stdout', child.stdout], ['stderr', child.stderr]]) {
        stream.setEncoding('utf8');
        stream.on('data', data => capture(data, source));
      }
      child.once('error', error => {
        job.problem = { code: error.code ?? 'WORKER_START_FAILED', message: '추출 프로세스를 시작하지 못했습니다: ' + error.message, stage: job.operation };
      });
      child.once('close', (code, signal) => { void finish(code, signal); });
    } catch (error) {
      job.problem = { code: error.code ?? 'WORKER_START_FAILED', message: error.message, stage: job.operation };
      void finish(null, null);
    }
    return job;
  }

  async cancel(jobId) {
    const job = this.jobs.get(jobId);
    if (!job || job.state !== 'running') return false;
    if (job.executionPhase === 'queued' || job.executionPhase === 'acceptance' && this.acceptanceCancellation.get(job.id)?.()) {
      job.state = 'cancelled'; return true;
    }
    if (job.executionPhase === 'acceptance') return false;
    if (!job.child) return false;
    job.state = 'cancelling';
    if (process.platform === 'win32') {
      const killer = spawn('taskkill.exe', ['/PID', String(job.child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      const code = await new Promise((resolve, reject) => { killer.once('error', reject); killer.once('close', resolve); });
      if (code !== 0 && job.state === 'cancelling') {
        job.state = 'running';
        throw new Error('작업 취소에 실패했습니다.');
      }
    } else job.child.kill('SIGTERM');
    return true;
  }

  shutdown({permanent = false} = {}) {
    if (permanent) this.closed = true;
    this.stopping = true;
    this.shutdownPromise ??= this.drain().finally(() => {
      this.stopping = this.closed;
      this.shutdownPromise = null;
    });
    return this.shutdownPromise;
  }

  async drain() {
    await this.preparing;
    const job = this.active;
    if (!job) return;
    if (job.state === 'running') await this.cancel(job.id);
    await job.settled;
  }
}

module.exports = { ImportJobRunner };
