# Unity source reference audit

Read-only diagnostic tool for comparing serialized renderer references with separately named Material and Texture2D candidates. Matching names do not establish runtime assignment. It does not modify source assets or repair viewer packages.

Build with the workspace .NET SDK, then run the built UnitySourceAudit.dll with three arguments: source file or folder, case-insensitive name fragment, output directory. The output contains audit.json and up to three source color-texture PNG samples. Building uses the same AssetStudio runtime dependencies as tools/unity-worker.

Renderer mesh/material references are recorded independently of the upstream converter's name-based mesh fallback. This distinction exposes geometry-only exports that otherwise look like successful material loading. Source files can be large; loading reads the source container and its dependency metadata.

The diagnostic now links the same versioned renderer-layout reader as the production worker. It writes renderer-layouts.json before reporting references. Old reports made without this correction can contain false null references; compare the raw bytes with a matching source/release schema before interpreting them.
