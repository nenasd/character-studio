import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {desktopLaunchArgs} from '../tools/desktop-launch.mjs';

const root = path.resolve(import.meta.dirname, '..');
const {version} = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const executable = path.resolve(process.argv[2] || path.join(root, 'release', version, 'win-unpacked', 'Character Studio.exe'));
if (!fs.existsSync(executable)) throw Error('Packaged executable not found: ' + executable);
const output = path.join(root, 'reports', 'codex-startup');
fs.mkdirSync(output, {recursive:true});
const flags = desktopLaunchArgs();
const env = {...process.env, ELECTRON_ENABLE_LOGGING:'1'};
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(executable, [...flags, '--remote-debugging-pipe', '--enable-logging'], {
  cwd:path.dirname(executable), env, windowsHide:true,
  stdio:['ignore','pipe','pipe','pipe','pipe'],
});
child.stdout.pipe(fs.createWriteStream(path.join(output, 'stdout.txt')));
child.stderr.pipe(fs.createWriteStream(path.join(output, 'stderr.txt')));

let sequence = 0, buffer = '', exited = false;
const pending = new Map();
const exit = new Promise(resolve => child.once('exit', (code) => {
  exited = true;
  for (const item of pending.values()) {
    clearTimeout(item.timer);
    item.reject(Error('Application exited: ' + code));
  }
  pending.clear();
  resolve(code);
}));
child.stdio[3].on('error', () => {});
child.stdio[4].on('error', () => {});
child.stdio[4].on('data', chunk => {
  buffer += chunk.toString();
  let end;
  while ((end = buffer.indexOf('\0')) >= 0) {
    const raw = buffer.slice(0, end);
    buffer = buffer.slice(end + 1);
    if (!raw) continue;
    const message = JSON.parse(raw);
    const item = pending.get(message.id);
    if (!item) continue;
    pending.delete(message.id);
    clearTimeout(item.timer);
    if (message.error) item.reject(Error(JSON.stringify(message.error)));
    else item.resolve(message.result);
  }
});
function send(method, params = {}, sessionId) {
  if (exited) return Promise.reject(Error('Application has exited'));
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(Error('DevTools pipe timeout: ' + method));
    }, 10000);
    pending.set(id, {resolve, reject, timer});
    child.stdio[3].write(JSON.stringify({id, method, params, ...(sessionId ? {sessionId} : {})}) + '\0');
  });
}

let result;
try {
  const browserVersion = await send('Browser.getVersion');
  let target;
  for (let attempt = 0; attempt < 20; attempt++) {
    const {targetInfos} = await send('Target.getTargets');
    target = targetInfos.find(item => item.type === 'page' && item.url.startsWith('file:'));
    if (target) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (!target) throw Error('No local application page target');
  const {sessionId} = await send('Target.attachToTarget', {targetId:target.targetId, flatten:true});
  async function evaluate(expression) {
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        const value = await send('Runtime.evaluate', {expression, awaitPromise:true, returnByValue:true}, sessionId);
        if (value.exceptionDetails) throw Error(JSON.stringify(value.exceptionDetails));
        return value.result.value;
      } catch (error) {
        if (!/Execution context was destroyed|Cannot find context/.test(error.message) || attempt === 19) throw error;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }
  }
  await evaluate(`new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>{clearInterval(timer);reject(Error('Sample button timeout'))},6000);
    const timer=setInterval(()=>{const button=document.querySelector('#sample');if(button){clearInterval(timer);clearTimeout(timeout);button.click();resolve(true)}},100);
  })`);
  const snapshot = await evaluate(`new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>{clearInterval(timer);reject(Error('Sample render timeout'))},6000);
    const timer=setInterval(()=>{
      const canvas=document.querySelector('canvas');const motions=document.querySelectorAll('.motion').length;
      if(canvas&&motions===3){clearInterval(timer);clearTimeout(timeout);const gl=canvas.getContext('webgl2');resolve({title:document.title,motions,canvas:[canvas.width,canvas.height],webgl:!!gl,contextLost:gl?gl.isContextLost():null,renderer:gl?gl.getParameter(gl.RENDERER):null})}
    },100);
  })`);
  if (!snapshot.webgl || snapshot.contextLost || snapshot.canvas.some(size => size <= 0)) throw Error('No live WebGL canvas');
  const screenshot = await send('Page.captureScreenshot', {format:'png'}, sessionId);
  fs.writeFileSync(path.join(output, 'sample.png'), Buffer.from(screenshot.data, 'base64'));
  result = {status:'passed', executable, nestedSandboxWorkaround:flags.includes('--no-sandbox'), browserVersion, snapshot};
  console.log(JSON.stringify(result));
} catch (error) {
  result = {status:'failed', executable, message:error.message};
  console.error(JSON.stringify(result));
  process.exitCode = 1;
} finally {
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(result, null, 2));
  if (!exited) {
    try { await send('Browser.close'); } catch {}
    await Promise.race([exit, new Promise(resolve => setTimeout(resolve, 2000))]);
    if (!exited) child.kill();
  }
}
