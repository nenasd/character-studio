$ErrorActionPreference = 'Stop'
$workspace = Split-Path $PSScriptRoot -Parent
Set-Location -LiteralPath $workspace
$lock = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'extractors.lock.json') -Raw | ConvertFrom-Json
$upstream = Join-Path $workspace '.cache/upstream'
New-Item -ItemType Directory -Force $upstream, (Join-Path $workspace '.cache/tmp') | Out-Null
$env:TEMP = Join-Path $workspace '.cache/tmp'
$env:TMP = $env:TEMP
$env:DOTNET_CLI_HOME = Join-Path $workspace '.cache/dotnet-home'
$env:NUGET_PACKAGES = Join-Path $workspace '.cache/nuget'
$env:DOTNET_SKIP_FIRST_TIME_EXPERIENCE = '1'

function Get-VerifiedArchive($Url, $Target, $Algorithm, $Expected) {
    if (!(Test-Path -LiteralPath $Target)) { Invoke-WebRequest $Url -OutFile $Target }
    if ((Get-FileHash -LiteralPath $Target -Algorithm $Algorithm).Hash -ne $Expected) { throw "Archive hash mismatch: $Target" }
}

$unityZip = Join-Path $upstream 'AssetStudioMod-v0.19.0.zip'
Get-VerifiedArchive $lock.assetstudiomod.url $unityZip 'SHA256' $lock.assetstudiomod.sha256
Expand-Archive -LiteralPath $unityZip -DestinationPath (Join-Path $upstream 'AssetStudioMod-v0.19.0') -Force
$source = Join-Path $upstream 'CUE4Parse'
if (!(Test-Path -LiteralPath (Join-Path $source '.git'))) {
    git clone --depth 1 --branch $lock.cue4parse.tag $lock.cue4parse.repository $source
    if ($LASTEXITCODE -ne 0) { throw 'CUE4Parse checkout failed' }
}
$revision = git -C $source rev-parse HEAD
if ($LASTEXITCODE -ne 0 -or $revision.Trim() -ne $lock.cue4parse.commit) { throw 'CUE4Parse source revision mismatch' }
$sdkZip = Join-Path $upstream 'dotnet-sdk.zip'
Get-VerifiedArchive $lock.sdk.url $sdkZip 'SHA512' $lock.sdk.sha512
$sdk = Join-Path $workspace '.cache/dotnet-sdk'
if (!(Test-Path -LiteralPath (Join-Path $sdk 'dotnet.exe'))) { Expand-Archive -LiteralPath $sdkZip -DestinationPath $sdk }
$cueExecutable = & node -p "require('./desktop/extractor-backends.cjs').backends.cue4parse.executable"
if ($LASTEXITCODE -ne 0) { throw 'CUE4Parse backend path resolution failed' }
$cueOutput = Split-Path -Parent $cueExecutable
# Optional ACL codec (UE ACL-compressed animations). Source is the ACL submodule pinned by the verified CUE4Parse commit.
# Built only when Visual Studio's CMake is present; otherwise the worker keeps running without native codecs.
$natives = Join-Path $source 'CUE4Parse-Natives'
$vsCmake = Get-ChildItem 'C:\Program Files\Microsoft Visual Studio\2022\*\Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin\cmake.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
$nativeDll = $null
if ($vsCmake) {
    git -C $source submodule update --init --recursive CUE4Parse-Natives/ACL/external/acl
    if ($LASTEXITCODE -eq 0 -and (Test-Path -LiteralPath (Join-Path $natives 'ACL/external/acl/includes'))) {
        $nativeBuild = Join-Path $natives 'builddir'
        New-Item -ItemType Directory -Force $nativeBuild | Out-Null
        & $vsCmake.FullName -S $natives -B $nativeBuild -G 'Visual Studio 17 2022' -A x64
        if ($LASTEXITCODE -eq 0) { & $vsCmake.FullName --build $nativeBuild --config Release }
        $candidate = Join-Path $nativeBuild 'Release/CUE4Parse-Natives.dll'
        if ($LASTEXITCODE -eq 0 -and (Test-Path -LiteralPath $candidate)) { $nativeDll = $candidate }
    }
}
# The worker project copies CUE4Parse-Natives.dll + ACL.LICENSE into the publish folder and fails without them,
# so build the codec first and opt out explicitly only when it could not be built.
$aclOptOut = if ($nativeDll) { @() } else { @('-p:CueAllowMissingAclNative=true') }
& (Join-Path $sdk 'dotnet.exe') publish tools/cue-worker/CharacterStudio.Cue.csproj -c Release -r win-x64 --self-contained true -o $cueOutput -p:CUE4PARSE_SKIP_NATIVE=true @aclOptOut
if ($LASTEXITCODE -ne 0) { throw 'CUE4Parse worker build failed' }
$unityExecutable = & node -p "require('./desktop/extractor-backends.cjs').backends.assetstudiomod.executable"
$unityOutput = Split-Path -Parent $unityExecutable
& (Join-Path $sdk 'dotnet.exe') publish tools/unity-worker/CharacterStudio.Unity.csproj -c Release -r win-x64 --self-contained true -o $unityOutput
if ($LASTEXITCODE -ne 0) { throw 'Unity worker build failed' }
$animeExecutable = & node -p "require('./desktop/extractor-backends.cjs').backends.animestudio.executable"
if ($LASTEXITCODE -ne 0) { throw 'AnimeStudio backend path resolution failed' }
$animeOutput = Split-Path -Parent $animeExecutable
& (Join-Path $sdk 'dotnet.exe') publish tools/anime-worker-host/CharacterStudio.AnimeHost.csproj -c Release -r win-x64 --self-contained true -o $animeOutput
if ($LASTEXITCODE -ne 0) { throw 'AnimeStudio host build failed' }
Copy-Item -LiteralPath (Join-Path $source 'LICENSE') -Destination (Join-Path $cueOutput 'CUE4Parse.LICENSE')
Copy-Item -LiteralPath (Join-Path $source 'NOTICE') -Destination '.cache/extractors/cue4parse/CUE4Parse.NOTICE'
if ($nativeDll) {
    Write-Output 'Extractor setup complete. CUE4Parse-Natives with ACL was built and included (Oodle native codec is not included).'
} else {
    Write-Output 'Extractor setup complete. CUE4Parse native codecs are not included in this build; games requiring those codecs (for example ACL-compressed animations) need Visual Studio 2022 C++ tools with CMake and a rerun.'
}

& py -3 -m pip install --target .cache/native-analysis capstone==5.0.9 pefile==2024.8.26 --disable-pip-version-check
if ($LASTEXITCODE -ne 0) { throw 'Native constructor analysis dependencies could not be prepared.' }
