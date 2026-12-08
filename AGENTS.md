# Character Studio development

## Windows Electron execution in Codex

This project has reproduced an upstream Windows Codex/Chromium nested-sandbox
failure: GPU children exit with 0xC0000135, then Electron stops with 0x80000003.
The same supplied binary works with the development launch workaround, including
sample model, three motion clips and WebGL rendering.

- Use `npm start` for source launches. It verifies the actual Windows process
  identity rather than trusting inherited USERNAME. Only a verified,
  network-restricted Codex sandbox account receives the per-run Chromium flag.
- Use `npm run test:codex-startup -- "FULL_PATH_TO_EXE"` to test a packaged EXE.
  This harness uses a local DevTools pipe, so blocked loopback TCP is unnecessary.
- Do not repeatedly launch the EXE directly from a restricted Codex shell or
  change production `desktop/main.cjs` to disable sandboxing or GPU acceleration.
- Keep the distributed portable ZIP unchanged for this environment workaround.
  Normal desktop and non-Codex development launches retain the Chromium sandbox.
- A missing Codex sandbox-user profile, DPAPI warnings and node_repl's
  CODEX_CLI_PATH failure are separate unresolved environment findings. Do not
  describe them as repaired by this Electron launch change.

See `docs/windows-startup-diagnostics.md` for evidence and limits.
