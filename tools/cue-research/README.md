# Read-only Unreal resource research utility

This utility inventories mounted resource paths and decodes explicitly requested package properties/reference skeletons. It does not execute game code or modify the installation. It is an investigation tool, separate from the application import pipeline.

Build with the repository's .NET SDK and existing CUE4Parse checkout:

    dotnet build tools/cue-research/CharacterStudio.Research.csproj -o .cache/extractors/cue-research

Pass a local JSON request as the single argument. Fields: `root`, `version` (CUE4Parse EGame profile), `output` (workspace scratch directory), optional `keyFile`/`mappingFile`, `packages` (exact mounted package paths), and `rawFiles` (exact mounted member paths, each limited to 32 MiB). Key file schema matches the application worker. Keep credential-bearing request paths/settings private; do not commit request files or keys.

    dotnet .cache/extractors/cue-research/CharacterStudio.Research.dll <private-request.json>

Outputs include distinct file inventory, archive-header diagnostics, package name maps, export properties, reference skeletons, DataTable rows (`<id>.rows.json`), skeletal mesh summaries (`<id>.meshsum.json`: bones, material slots, bounds, LOD0 sections), explicit raw member copies, and per-item decode errors. A package decode failure is preserved and must not be interpreted as absence of a reference. The output selects active provider priority; use archive-specific readers for any future cross-version comparison. Original slot membership and exact assembly-recipe compatibility are separate claims.

Input handling: `packages` and `rawFiles` accept a single string or an array. Windows paths in the request must use `\` or `/` (a single `\` is invalid JSON). Request and package-lookup mistakes no longer crash the process: the tool exits with code 1, prints `{"status":"failed","code",...}` to stderr and writes `research-error.json` into `output` (codes: `REQUEST_JSON_INVALID`, `REQUEST_FIELDS_REQUIRED`, `VERSION_UNKNOWN`, `PACKAGE_NOT_FOUND` with same-name path candidates, `MATERIAL_NOT_IN_PACKAGE`, `MESH_NOT_IN_PACKAGE`, otherwise `RESEARCH_FAILED`).
