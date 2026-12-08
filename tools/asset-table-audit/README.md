# Read-only Unreal asset audit

Developer analysis utility. Uses the already built CUE parser DLLs from tools/cue-worker/bin/Release/net10.0/win-x64. It does not change the production importer or source assets.

Build with the workspace .NET SDK, then run AssetTableAudit.dll with three arguments: a private JSON request file containing root/version/keyFile/mappingFile, an output directory, and a UTF-8 text file with one indexed package path per line. Credentials are read only from the request and never included in summaries. Each selected package is read through CUE4Parse and exported as JSON, with individual failures retained in summary.json. Output directories contain original game data and should remain local.
