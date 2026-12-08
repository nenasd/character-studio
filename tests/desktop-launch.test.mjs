import test from 'node:test';
import assert from 'node:assert/strict';
import {nestedSandboxArgs} from '../tools/desktop-launch.mjs';

test('verified network-restricted Codex Windows accounts use the nested sandbox workaround', () => {
  for (const identity of ['HOST\\CodexSandboxOffline','HOST\\codexsandboxonline']) {
    assert.deepEqual(nestedSandboxArgs({platform:'win32',identity,env:{CODEX_SANDBOX_NETWORK_DISABLED:'1'}}), ['--no-sandbox']);
  }
});
test('ordinary desktop launches retain Chromium sandbox even with inherited Codex environment', () => {
  assert.deepEqual(nestedSandboxArgs({platform:'win32',identity:'HOST\\USER',env:{CODEX_SANDBOX_NETWORK_DISABLED:'1',USERNAME:'CodexSandboxOffline'}}), []);
});
test('unverified identities and lookalike accounts cannot enable the workaround', () => {
  for (const identity of ['', 'HOST\\CodexSandboxOffline-extra', 'HOST\\NotCodexSandboxOffline']) {
    assert.deepEqual(nestedSandboxArgs({platform:'win32',identity,env:{CODEX_SANDBOX_NETWORK_DISABLED:'1'}}), []);
  }
});
test('Codex account alone does not disable sandbox outside the verified restricted environment', () => {
  for (const env of [{}, {CODEX_SANDBOX_NETWORK_DISABLED:'0'}]) {
    assert.deepEqual(nestedSandboxArgs({platform:'win32',identity:'HOST\\CodexSandboxOffline',env}), []);
  }
});
test('other operating systems retain their normal sandbox behavior', () => {
  assert.deepEqual(nestedSandboxArgs({platform:'linux',identity:'HOST\\CodexSandboxOffline',env:{CODEX_SANDBOX_NETWORK_DISABLED:'1'}}), []);
});
