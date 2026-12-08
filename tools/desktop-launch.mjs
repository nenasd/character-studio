import path from 'node:path';
import {spawn, execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// A Windows Codex sandbox and Chromium's child sandbox conflict in this setup.
// Keep the workaround confined to the verified outer, network-restricted Codex
// account. Environment USERNAME is inherited from the desktop user and cannot
// establish the actual process identity. Production desktop/main.cjs is unchanged.
export function nestedSandboxArgs({platform, identity, env}) {
  const restrictedAccount = /(?:^|\\)codexsandbox(?:offline|online)$/i.test(identity.trim());
  return platform === 'win32' && restrictedAccount && env.CODEX_SANDBOX_NETWORK_DISABLED === '1'
    ? ['--no-sandbox'] : [];
}

export function desktopLaunchArgs(env = process.env) {
  let identity = '';
  if (process.platform === 'win32' && env.CODEX_SANDBOX_NETWORK_DISABLED === '1') {
    const whoami = path.join(env.SystemRoot || 'C:\\Windows', 'System32', 'whoami.exe');
    try { identity = execFileSync(whoami, [], {encoding:'utf8', windowsHide:true}).trim(); }
    catch { /* If identity cannot be verified, leave Chromium's sandbox enabled. */ }
  }
  return nestedSandboxArgs({platform:process.platform, identity, env});
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(import.meta.dirname, '..');
  const {default: electron} = await import('electron');
  const args = desktopLaunchArgs();
  if (args.length) console.log('Codex Windows development launch: using the existing outer sandbox with Chromium child sandbox disabled for this run.');
  const env = {...process.env};
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electron, [...args, root, ...process.argv.slice(2)], {cwd:root, env, windowsHide:true, stdio:'inherit'});
  child.once('error', error => { console.error(error.message); process.exitCode = 1; });
  child.once('exit', code => { process.exitCode = code ?? 1; });
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal, () => child.kill());
}
