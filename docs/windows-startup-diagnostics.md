# Windows startup diagnostic, 2026-12-08

The supplied portable artifact has SHA256
`571dbe3e908e8ade6282d7d56f34522bc5313277389ae083215d2153a642fde8`.

The tested executable, app.asar, libEGL.dll, libGLESv2.dll and ffmpeg.dll were
verified against the files inside that ZIP. Electron reports version 33.4.11.

## Verified development execution workaround

The original portable executable now passes a complete startup check inside the
same restricted Codex account when launched with the per-run Chromium
`--no-sandbox` argument. This leaves the outer Codex Windows restrictions in
place. It does not run the program as the desktop user or as an administrator.

The check loaded the built-in sample, found all three motion clips, confirmed
a live WebGL2 context and captured the rendered mannequin. A separate isolated
WebGL probe drew and read back the expected RGBA pixel `[51,102,153,255]` with
GPU compositing and WebGL enabled. Disabling GPU acceleration was unnecessary.

This confirms a workable development launch route for this reproduced nested
sandbox failure. It does not establish that the upstream sandbox implementation
has been fixed.

`npm start` uses `tools/desktop-launch.mjs`. The Chromium argument is added only
on Windows when `whoami` verifies a `CodexSandboxOffline` or `CodexSandboxOnline`
account and `CODEX_SANDBOX_NETWORK_DISABLED=1` confirms the restricted execution
context. Inherited USERNAME is not used to decide identity. If identity cannot
be verified, the Chromium sandbox remains enabled. Five guard tests cover
ordinary desktop launches, spoofed environment usernames, lookalike accounts,
missing context and other platforms.

For packaged startup verification:

```powershell
npm run test:codex-startup -- "F:\HIT2\portable-export-0183\Character Studio.exe"
```

The harness communicates with its own child application over a DevTools pipe,
without opening a TCP listener or requiring loopback network access. Results,
logs and a screenshot are written to ignored `reports/codex-startup/`.

The distributed ZIP, executable, `desktop/main.cjs` and its default renderer
security settings are unchanged. Standard desktop launches retain their normal
Chromium sandbox. Missing profile/DPAPI warnings and node_repl provisioning
failures are separate environment issues that remain unresolved.

## Observations

| Launch | Observation |
| --- | --- |
| Portable, default | GPU child process exits with -1073741515 (0xC0000135) nine times, then `GPU process isn't usable. Goodbye.` Main process exits with -2147483645 (0x80000003). |
| Development Electron, same source | Same repeated GPU failures and fatal message. Renderer process launch failures are also logged. |
| Portable, `--in-process-gpu` | Main process stays alive for the 12-second observation, but renderer launch failures remain. No working window or WebGL rendering was confirmed. |
| Portable, `--disable-gpu --in-process-gpu` | Main process stays alive for the 10-second observation. This does not establish successful rendering. |
| Portable, guarded development `--no-sandbox` | Pass: built-in sample, three motion clips, live WebGL2 context and rendered mannequin screenshot. Outer Codex restrictions remain in place. |

According to Microsoft's NTSTATUS reference, 0xC0000135 is STATUS_DLL_NOT_FOUND
and 0x80000003 is STATUS_BREAKPOINT:
https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-erref/596a1078-e883-4972-9bbc-49e60bebca55

The breakpoint is the final failure, following GPU child-process launch failures.
The log does not name the failing DLL. A loader error can reflect inaccessible
dependencies as well as absent files; these observations do not justify blaming
the graphics driver, installing a runtime, or changing global GPU settings.

## Execution-context findings

The owner reports that the error occurs when GPT launches the app, while the
same app launches without this error through Claude. The failing shell's real
Windows identity was confirmed as `CodexSandboxOffline`, despite environment
variables pointing at the interactive user's profile. Its SID has no registered
entry in Windows ProfileList. The bundled Codex CLI independently warns that it
cannot find a home directory. These are execution-environment findings; the
profile observation alone does not establish the cause of the GPU failure.

Changing only TEMP/TMP to a workspace directory did not fix the error. The GPU
processes still failed with 0xC0000135 and the owner observed the same
0x80000003 dialog. No GPU-disabling option or application source change was
used in that comparison.

An existing upstream report describes the exact error sequence and successful
control tests outside the Codex sandbox:
https://github.com/openai/codex/issues/59246

That reporter observed access denied to `System32/version.dll` in Chromium GPU
children. This machine's failing DLL has not been independently identified, so
that filename must not be presented as established here. The issue is open;
the report does not establish a released upstream fix.

The upstream report on missing sandbox-user profiles is separate:
https://github.com/openai/codex/issues/17458

## Limits of the diagnosis

All launches above were made inside a restricted automation execution context.
Development Electron is affected too, and Chromium reports access-denied errors
while configuring its own process sandbox. The outer execution environment is
therefore the leading explanation, consistent with the owner's comparison and
the exact upstream reproduction.

If an error also occurs in a normal desktop launch, capture a log with
`--enable-logging --v=1` and identify the failing dependency before changing the
package. A request for a scoped out-of-sandbox comparison was rejected by the
current conversation's effective approval policy (`sandbox_approval=false`)
before execution. A supported permission change is needed for GPT to perform
that out-of-sandbox control test. Do not work around this by changing account credentials,
Windows system DLL permissions, or the portable app's production sandbox.
Neither GPU flag tested above is a verified fix. The verified workaround is
confined to the development launch wrapper, so the supplied ZIP has not been
modified.

Raw diagnostic logs are kept in the project's ignored
`.cache/publish-diagnostics/` directory and are excluded from public source.

## Source/artifact provenance

The source workspace selects Unity worker `unity-v21-player-version`. The
supplied portable artifact selects `unity-v20-structured`. Both use package
version 0.1.83. A public source snapshot must not be described as the exact
source used to build this supplied binary.

## Publication preparation

`tools/publish-github.ps1` prepares an allowlisted source snapshot by default.
With `-Publish` it uses Git Credential Manager authentication, verifies the
account is `nenasd`, creates public `character-studio` if absent, pushes the
snapshot without force, uploads the original ZIP and SHA256 as draft release
assets, verifies the asset digests, and publishes `v0.1.83`.

Keys, personal library data, downloaded game assets, build outputs and local
editor state are excluded. The repository and release were not created by
offline preparation. Success is recorded in the ignored
`.cache/github-publish/receipt.json` only after the remote publication succeeds.
