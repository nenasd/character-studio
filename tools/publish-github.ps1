[CmdletBinding()]
param(
    [switch]$Publish,
    [switch]$ResumeRelease,
    [string]$Source = '',
    [string]$PortableZip = 'F:\HIT2\Character-Studio-0.1.83-Windows-x64-portable.zip'
)

# Preparation is offline by default. -Publish explicitly creates a PUBLIC repo
# and publishes the supplied ZIP using the current user's GitHub credentials.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if (!$Source) {
    $Source = if ($PSScriptRoot) { Split-Path $PSScriptRoot -Parent } else { 'F:\HIT2\character-studio' }
}
$Source = (Resolve-Path -LiteralPath $Source).Path
$PortableZip = (Resolve-Path -LiteralPath $PortableZip).Path
$expectedHash = '571dbe3e908e8ade6282d7d56f34522bc5313277389ae083215d2153a642fde8'
$actualHash = (Get-FileHash -LiteralPath $PortableZip -Algorithm SHA256).Hash.ToLowerInvariant()
if ($actualHash -ne $expectedHash) { throw 'The portable ZIP changed. Review it before publishing.' }
$manifest = Get-Content -LiteralPath (Join-Path $Source 'package.json') -Raw | ConvertFrom-Json
if ($manifest.version -ne '0.1.83') { throw 'This publisher is for version 0.1.83 only.' }

$stateDirectory = Join-Path $Source '.cache/github-publish'
New-Item -ItemType Directory -Path $stateDirectory -Force | Out-Null
if (!$ResumeRelease) {
    $stage = Join-Path $Source ('.cache/github-publish/source-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $stage -Force | Out-Null
    $allowedExtensions = @('.mjs','.cjs','.js','.py','.ps1','.cs','.csproj','.props','.targets','.json','.md','.html','.css','.txt','.charpack','.glb','.gltf')
    $sourceFiles = New-Object 'System.Collections.Generic.List[System.IO.FileInfo]'
    foreach ($folder in @('src','desktop','tools','tests','harness','fixtures','docs','catalog')) {
        foreach ($file in Get-ChildItem -LiteralPath (Join-Path $Source $folder) -Recurse -File) {
            $relative = $file.FullName.Substring($Source.Length + 1).Replace('\','/')
            if ($relative -match '(^|/)(bin|obj|__pycache__|node_modules|\.git)/') { continue }
            if ($relative -match '(?i)(^|/)(CNKeys\.json|\.env(?:\..*)?|.*\.pem|.*\.pfx|.*\.key)$') { continue }
            if ($relative -match '^catalog/.*-(discovery|evidence)\.json$') { continue }
            if ($file.Extension -in $allowedExtensions) { $sourceFiles.Add($file) }
        }
    }
    foreach ($file in Get-ChildItem -LiteralPath $Source -File) {
        if ($file.Name -in @('.gitignore','package.json','package-lock.json','index.html','Start Character Studio.cmd') -or $file.Extension -eq '.md' -or $file.Name -eq 'THIRD_PARTY_NOTICES.txt') {
            $sourceFiles.Add($file)
        }
    }
    foreach ($folder in @('extraction','extraction/zzz')) {
        foreach ($file in Get-ChildItem -LiteralPath (Join-Path $Source $folder) -File) {
            if ($file.Extension -in @('.py','.cjs','.cpp','.md') -or $file.Name -eq '.gitignore') { $sourceFiles.Add($file) }
        }
    }
    $secretPattern = '(?<![A-Za-z0-9_-])(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|sk-(?:proj-|ant-)?[A-Za-z0-9_-]{32,})|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----'
    foreach ($file in $sourceFiles) {
        if ($file.Length -ge 50MB) { throw "Source file is unexpectedly large: $($file.Name)" }
        if ($file.Extension -notin @('.charpack','.glb') -and [IO.File]::ReadAllText($file.FullName) -match $secretPattern) {
            throw "Possible credential in source: $($file.FullName). Review it locally."
        }
        $relative = $file.FullName.Substring($Source.Length + 1)
        $destination = Join-Path $stage $relative
        New-Item -ItemType Directory -Path (Split-Path $destination -Parent) -Force | Out-Null
        Copy-Item -LiteralPath $file.FullName -Destination $destination
    }
    Write-Host "Prepared $($sourceFiles.Count) source files: $stage"
}
$checksum = Join-Path $stateDirectory 'Character-Studio-0.1.83-Windows-x64-portable.zip.sha256'
[IO.File]::WriteAllText($checksum, "$actualHash  $([IO.Path]::GetFileName($PortableZip))`n", (New-Object Text.UTF8Encoding($false)))
Write-Host "ZIP SHA256: $actualHash"
if (!$Publish) { Write-Host 'Offline preparation only. Run with -Publish to upload.'; return }

function Invoke-GitChecked([string[]]$GitArguments) {
    & git -C $stage @GitArguments
    if ($LASTEXITCODE -ne 0) { throw "Git failed ($LASTEXITCODE). Publication stopped; no force push was attempted." }
}

# Credentials stay in memory and never appear in URLs, arguments, source, or logs.
$githubToken = $null
$credentialText = "protocol=https`nhost=github.com`nusername=nenasd`n`n" | & git credential fill 2>$null
if ($LASTEXITCODE -ne 0) { throw 'GitHub login unavailable. Run git credential-manager github login, then retry.' }
foreach ($line in $credentialText) {
    if ($line.StartsWith('password=')) { $githubToken = $line.Substring(9) }
}
$credentialText = $null
if (!$githubToken) { throw 'No GitHub credential available.' }
$headers = @{
    Authorization = "Bearer $githubToken"
    Accept = 'application/vnd.github+json'
    'X-GitHub-Api-Version' = '2022-11-28'
    'User-Agent' = 'Character-Studio-Publisher'
}
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
function Invoke-GitHub([string]$Method, [string]$Endpoint, $Body = $null) {
    $request = @{ Uri = "https://api.github.com$Endpoint"; Method = $Method; Headers = $headers; TimeoutSec = 90 }
    if ($null -ne $Body) {
        $request.ContentType = 'application/json; charset=utf-8'
        $request.Body = [Text.Encoding]::UTF8.GetBytes(($Body | ConvertTo-Json -Depth 20))
    }
    # Invoke-RestMethod can emit an array as ONE pipeline object, including [].
    # Enumerate explicitly so callers see zero, one, or many response items.
    $response = Invoke-RestMethod @request
    foreach ($item in $response) { if ($null -ne $item) { Write-Output $item } }
}
function Get-OptionalGitHub([string]$Endpoint) {
    try { Invoke-GitHub 'GET' $Endpoint }
    catch {
        $responseProperty = $_.Exception.PSObject.Properties['Response']
        if ($null -ne $responseProperty -and $null -ne $responseProperty.Value -and [int]$responseProperty.Value.StatusCode -eq 404) { return $null }
        throw
    }
}
function Get-ReleaseByTag([string]$Tag) {
    $release = Get-OptionalGitHub "/repos/nenasd/character-studio/releases/tags/$Tag"
    if ($null -ne $release) { return $release }
    # A draft may not resolve through the tag endpoint until it is published.
    for ($page = 1; ; $page++) {
        $releases = @(Invoke-GitHub 'GET' "/repos/nenasd/character-studio/releases?per_page=100&page=$page")
        $matches = @($releases | Where-Object { $_.tag_name -eq $Tag })
        if ($matches.Count -gt 1) { throw "Multiple releases found for $Tag; review them before uploading." }
        if ($matches.Count -eq 1) { return $matches[0] }
        if ($releases.Count -lt 100) { return $null }
    }
}
try {
    $account = Invoke-GitHub 'GET' '/user'
    if ($account.login -ne 'nenasd') { throw 'The authenticated GitHub account must be nenasd.' }

    if (!$ResumeRelease) {
        Invoke-GitChecked -GitArguments @('init','-b','main')
        Invoke-GitChecked -GitArguments @('config','core.autocrlf','false')
        Invoke-GitChecked -GitArguments @('config','user.name','nenasd')
        Invoke-GitChecked -GitArguments @('config','user.email','204185075+nenasd@users.noreply.github.com')
        Invoke-GitChecked -GitArguments @('add','--all')
        Invoke-GitChecked -GitArguments @('commit','-m','Publish Character Studio source snapshot for 0.1.83')
    
        $repo = Get-OptionalGitHub '/repos/nenasd/character-studio'
        if ($null -eq $repo) {
            $repo = Invoke-GitHub 'POST' '/user/repos' @{
                name = 'character-studio'; private = $false; auto_init = $false
                description = 'Local Windows character pose and animation studio'
            }
        }
        if ($repo.private -or $repo.owner.login -ne 'nenasd') { throw 'The destination is not the expected public repository; stopped without changing its visibility.' }
        Invoke-GitChecked -GitArguments @('remote','add','origin','https://github.com/nenasd/character-studio.git')
        $branch = Get-OptionalGitHub '/repos/nenasd/character-studio/branches/main'
        if ($null -eq $branch) {
            Invoke-GitChecked -GitArguments @('push','-u','origin','main')
        } else {
            # Resume an interrupted upload only if the public source tree is identical.
            Invoke-GitChecked -GitArguments @('fetch','origin','main')
            $localTree = & git -C $stage rev-parse 'HEAD^{tree}'
            if ($LASTEXITCODE -ne 0) { throw 'Could not read local tree.' }
            $remoteTree = & git -C $stage rev-parse 'FETCH_HEAD^{tree}'
            if ($LASTEXITCODE -ne 0 -or $localTree -ne $remoteTree) { throw 'Remote main already contains different source. Review it before publishing; no files were overwritten.' }
        }
    } else {
        $repo = Invoke-GitHub 'GET' '/repos/nenasd/character-studio'
        if ($repo.private -or $repo.owner.login -ne 'nenasd') { throw 'The destination is not the expected public repository.' }
        Write-Host 'Resuming release upload using existing remote main; source is not pushed again.'
    }
    $head = Invoke-GitHub 'GET' '/repos/nenasd/character-studio/branches/main'
    $release = Get-ReleaseByTag 'v0.1.83'
    if ($null -eq $release) {
        $releaseBody = @'
Windows x64 portable build supplied by the project owner. Extract the entire ZIP into a writable folder, then run Character Studio.exe.

The ZIP contains no personal library or game keys. SHA256 is attached separately.

Known startup issue: in the restricted automation environment, GPU child processes exited with 0xC0000135 before the main process stopped with 0x80000003. --in-process-gpu prevented the immediate main-process exit, but renderer processes still failed to launch. This is diagnostic evidence, not a verified workaround. Normal desktop execution still needs confirmation.

Source provenance: this tag records the current project source. The supplied prebuilt ZIP uses Unity worker v20, while the current source selects v21; the ZIP has not been rebuilt from this tag.
'@
        $release = Invoke-GitHub 'POST' '/repos/nenasd/character-studio/releases' @{
            tag_name = 'v0.1.83'; target_commitish = $head.commit.sha
            name = 'Character Studio 0.1.83'; body = $releaseBody; draft = $true; prerelease = $false
        }
    }
    foreach ($uploadPath in @($PortableZip,$checksum)) {
        $fileInfo = Get-Item -LiteralPath $uploadPath
        $assets = @(Invoke-GitHub 'GET' "/repos/nenasd/character-studio/releases/$($release.id)/assets?per_page=100")
        $existing = @($assets | Where-Object { $_.name -eq $fileInfo.Name })
        $fileHash = (Get-FileHash -LiteralPath $uploadPath -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($existing.Count -gt 0) {
            if ($existing.Count -ne 1 -or $existing[0].size -ne $fileInfo.Length -or $existing[0].digest -ne "sha256:$fileHash") {
                throw "An existing release asset differs: $($fileInfo.Name). No asset was deleted or replaced."
            }
            continue
        }
        $uploadUri = "https://uploads.github.com/repos/nenasd/character-studio/releases/$($release.id)/assets?name=$([Uri]::EscapeDataString($fileInfo.Name))"
        $mime = if ($fileInfo.Extension -eq '.zip') { 'application/zip' } else { 'text/plain' }
        Write-Host "Uploading $($fileInfo.Name) ($($fileInfo.Length) bytes)..."
        $response = Invoke-WebRequest -UseBasicParsing -Uri $uploadUri -Method POST -Headers $headers -InFile $uploadPath -ContentType $mime -TimeoutSec 1800
        $asset = $response.Content | ConvertFrom-Json
        if ($asset.state -ne 'uploaded' -or $asset.size -ne $fileInfo.Length -or $asset.digest -ne "sha256:$fileHash") { throw 'Uploaded asset verification failed. The release was not published.' }
    }
    if ($release.draft) { $release = Invoke-GitHub 'PATCH' "/repos/nenasd/character-studio/releases/$($release.id)" @{ draft = $false } }
    $receipt = @{ repository = $repo.html_url; release = $release.html_url; commit = $head.commit.sha; zipSha256 = $actualHash; publishedAt = [DateTime]::UtcNow.ToString('o') }
    $receipt | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $Source '.cache/github-publish/receipt.json') -Encoding UTF8
    Write-Host "Published repository: $($repo.html_url)"
    Write-Host "Published release: $($release.html_url)"
} finally {
    if ($headers) { $headers.Clear() }
    $githubToken = $null
}
