/** Project launchers execute the current source tree. Packaged EXE verification
 * remains a separate final gate and never silently replaces a missing runtime.
 */
export function sourceLauncher({asset=null,runtimePath='%~dp0node_modules\\electron\\dist\\electron.exe'}={}){
  if(typeof runtimePath!=='string'||!runtimePath||/["\r\n]/.test(runtimePath))throw Error('Invalid launcher runtime');
  if(asset!==null&&(typeof asset!=='string'||!asset.endsWith('.charpack')||/[\\/"%\r\n]/.test(asset)||asset==='..'))throw Error('Invalid character package name');
  const lines=['@echo off','setlocal DisableDelayedExpansion','cd /d "%~dp0"',
    'set "ELECTRON_RUN_AS_NODE="','set "CHARACTER_STUDIO_WORKSPACE=%~dp0"',
    'if not exist ".cache\\tmp" mkdir ".cache\\tmp"','set "TEMP=%~dp0.cache\\tmp"','set "TMP=%~dp0.cache\\tmp"',
    `set "STUDIO_EXE=${runtimePath}"`,'if not exist "%STUDIO_EXE%" (',
    '  echo Source runtime is missing. Restore the project dependencies.','  pause','  exit /b 1',')',
    'if not exist "dist\\index.html" (','  echo UI build is missing. Run npm run build.','  pause','  exit /b 1',')'];
  if(asset)lines.push(`if not exist "local-assets\\${asset}" (`,'  echo Character package was not found.','  pause','  exit /b 1',')');
  lines.push('rem Current project source; the release EXE is verified separately.',
    `start "" "%STUDIO_EXE%" "%~dp0."${asset?` --character "%~dp0local-assets\\${asset}"`:''}`,'exit /b 0','');
  return lines.join('\r\n');
}
