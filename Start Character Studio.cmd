@echo off
setlocal DisableDelayedExpansion
cd /d "%~dp0"
set "ELECTRON_RUN_AS_NODE="
set "CHARACTER_STUDIO_WORKSPACE=%~dp0"
if not exist ".cache\tmp" mkdir ".cache\tmp"
set "TEMP=%~dp0.cache\tmp"
set "TMP=%~dp0.cache\tmp"
set "STUDIO_EXE=%~dp0node_modules\electron\dist\electron.exe"
if not exist "%STUDIO_EXE%" (
  echo Source runtime is missing. Restore the project dependencies.
  pause
  exit /b 1
)
if not exist "dist\index.html" (
  echo UI build is missing. Run npm run build.
  pause
  exit /b 1
)
rem Current project source; the release EXE is verified separately.
start "" "%STUDIO_EXE%" "%~dp0."
exit /b 0
