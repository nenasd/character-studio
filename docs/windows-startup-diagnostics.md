# Windows startup diagnostic, 2026-12-08

The supplied portable artifact has SHA256
`571dbe3e908e8ade6282d7d56f34522bc5313277389ae083215d2153a642fde8`.

The tested executable, app.asar, libEGL.dll, libGLESv2.dll and ffmpeg.dll were
verified against the files inside that ZIP. Electron reports version 33.4.11.

## Observations

| Launch | Observation |
| --- | --- |
| Portable, default | GPU child process exits with -1073741515 (0xC0000135) nine times, then `GPU process isn't usable. Goodbye.` Main process exits with -2147483645 (0x80000003). |
| Development Electron, same source | Same repeated GPU failures and fatal message. Renderer process launch failures are also logged. |
| Portable, `--in-process-gpu` | Main process stays alive for the 12-second observation, but renderer launch failures remain. No working window or WebGL rendering was confirmed. |
| Portable, `--disable-gpu --in-process-gpu` | Main process stays alive for the 10-second observation. This does not establish successful rendering. |

According to Microsoft's NTSTATUS reference, 0xC0000135 is STATUS_DLL_NOT_FOUND
and 0x80000003 is STATUS_BREAKPOINT:
https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-erref/596a1078-e883-4972-9bbc-49e60bebca55

The breakpoint is the final failure, following GPU child-process launch failures.
The log does not name the failing DLL. A loader error can reflect inaccessible
dependencies as well as absent files; these observations do not justify blaming
the graphics driver, installing a runtime, or changing global GPU settings.

## Limits and next check

All launches above were made inside a restricted automation execution context.
Development Electron is affected too, and Chromium reports access-denied errors
while configuring its own process sandbox. The outer execution environment is
therefore a plausible contributor, not an established sole cause.

Run the unchanged portable executable directly from Explorer to compare with a
normal desktop launch. If it still fails, capture a normal-launch log with
`--enable-logging --v=1` and identify the failing dependency before changing the
package. Neither GPU flag tested above is a verified fix, so the supplied ZIP
has not been modified.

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
