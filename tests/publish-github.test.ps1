param([string]$Publisher = 'F:\HIT2\character-studio\tools\publish-github.ps1')
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
# Run the actual resume path with synthetic files and mocked HTTP/credentials.
# No GitHub calls, real credentials, git mutations, or actual release receipts.
Add-Type @'
public class PublisherTestResponse { public int StatusCode { get; set; } }
public class PublisherTestHttpException : System.Exception {
    public PublisherTestResponse Response { get; private set; }
    public PublisherTestHttpException(int status) : base("Synthetic HTTP failure") {
        Response = new PublisherTestResponse { StatusCode = status };
    }
}
'@
$testRoot = Join-Path (Split-Path (Split-Path $Publisher -Parent) -Parent) ('.cache/publisher-tests/' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $testRoot -Force | Out-Null
$zipHash = '571dbe3e908e8ade6282d7d56f34522bc5313277389ae083215d2153a642fde8'

function git {
    if (($args -join ' ') -ne 'credential fill') { throw 'Resume unexpectedly attempted a git mutation.' }
    $global:LASTEXITCODE = 0
    'username=nenasd'
    'password=synthetic-credential'
}
function Get-FileHash {
    param([string]$LiteralPath, [string]$Algorithm)
    if ($LiteralPath.EndsWith('.zip')) { return [pscustomobject]@{ Hash = $zipHash } }
    Microsoft.PowerShell.Utility\Get-FileHash -LiteralPath $LiteralPath -Algorithm $Algorithm
}
function Invoke-RestMethod {
    param($Uri, $Method, $Headers, $TimeoutSec, $ContentType, $Body)
    $s = $global:publisherTestState
    $endpoint = ([Uri]$Uri).PathAndQuery
    if ($endpoint -eq '/user') { return [pscustomobject]@{ login = 'nenasd' } }
    if ($endpoint -eq '/repos/nenasd/character-studio') {
        return [pscustomobject]@{ private = $false; owner = [pscustomobject]@{ login = 'nenasd' }; html_url = 'https://github.com/nenasd/character-studio' }
    }
    if ($endpoint -eq '/repos/nenasd/character-studio/branches/main') { return [pscustomobject]@{ commit = [pscustomobject]@{ sha = 'test-commit' } } }
    if ($endpoint -eq '/repos/nenasd/character-studio/releases/tags/v0.1.83') {
        if ($s.LookupError) { throw (New-Object PublisherTestHttpException $s.LookupError) }
        if (!$s.HasRelease) { throw (New-Object PublisherTestHttpException 404) }
        return $s.Release
    }
    if ($endpoint -match '/releases\?per_page=100&page=') {
        if (!$s.HasRelease) { Write-Output -NoEnumerate ([object[]]@()); return }
        if ($s.DuplicateDrafts) { Write-Output -NoEnumerate ([object[]]@($s.Release, $s.Release)); return }
        Write-Output -NoEnumerate ([object[]]@($s.Release)); return
    }
    if ($endpoint -eq '/repos/nenasd/character-studio/releases' -and $Method -eq 'POST') {
        $s.CreatedReleases++
        $s.HasRelease = $true
        return $s.Release
    }
    if ($endpoint -match '/releases/123/assets\?per_page=100') {
        # Match Invoke-RestMethod's non-enumerated JSON-array output.
        Write-Output -NoEnumerate ([object[]]$s.Assets.ToArray()); return
    }
    if ($endpoint -eq '/repos/nenasd/character-studio/releases/123' -and $Method -eq 'PATCH') {
        $s.Published++
        $s.Release.draft = $false
        return $s.Release
    }
    throw "Unexpected HTTP request: $Method $endpoint"
}
function Invoke-WebRequest {
    param([switch]$UseBasicParsing, $Uri, $Method, $Headers, $InFile, $ContentType, $TimeoutSec)
    $s = $global:publisherTestState
    if ($Method -ne 'POST' -or ([Uri]$Uri).Host -ne 'uploads.github.com') { throw 'Unexpected upload destination.' }
    $info = Get-Item -LiteralPath $InFile
    $digest = 'sha256:' + (Get-FileHash -LiteralPath $InFile -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($s.BadUploadDigest) { $digest = 'sha256:wrong' }
    $asset = [pscustomobject]@{ name = $info.Name; size = $info.Length; digest = $digest; state = 'uploaded' }
    [void]$s.Assets.Add($asset)
    [void]$s.Uploads.Add($info.Name)
    [pscustomobject]@{ Content = ($asset | ConvertTo-Json -Compress) }
}
function Assert-Equal($Actual, $Expected, [string]$Label) {
    if ($Actual -ne $Expected) { throw "$Label expected $Expected, got $Actual" }
}
$cases = @(
    @{ Name='empty-array'; Existing=0; Uploads=2; Publishes=1; Creates=0; Error=0 },
    @{ Name='one-existing'; Existing=1; Uploads=1; Publishes=1; Creates=0; Error=0 },
    @{ Name='two-existing'; Existing=2; Uploads=0; Publishes=1; Creates=0; Error=0 },
    @{ Name='already-published'; Existing=2; Uploads=0; Publishes=0; Creates=0; Error=0 },
    @{ Name='draft-tag-404'; Existing=0; Uploads=2; Publishes=1; Creates=0; Error=0 },
    @{ Name='new-release'; Existing=0; Uploads=2; Publishes=1; Creates=1; Error=0 },
    @{ Name='wrong-existing-digest'; Existing=1; Uploads=0; Publishes=0; Creates=0; Error=1 },
    @{ Name='wrong-upload-digest'; Existing=0; Uploads=1; Publishes=0; Creates=0; Error=1 },
    @{ Name='duplicate-drafts'; Existing=0; Uploads=0; Publishes=0; Creates=0; Error=1 },
    @{ Name='http-403'; Existing=0; Uploads=0; Publishes=0; Creates=0; Error=1 }
)
foreach ($case in $cases) {
    $fixture = Join-Path $testRoot $case.Name
    New-Item -ItemType Directory -Path $fixture -Force | Out-Null
    [IO.File]::WriteAllText((Join-Path $fixture 'package.json'), '{"version":"0.1.83"}')
    $zip = Join-Path $fixture 'Character-Studio-0.1.83-Windows-x64-portable.zip'
    [IO.File]::WriteAllText($zip, 'synthetic ZIP contents')
    $global:publisherTestState = @{
        Assets = (New-Object System.Collections.ArrayList); Uploads = (New-Object System.Collections.ArrayList)
        Published = 0; CreatedReleases = 0; HasRelease = ($case.Name -ne 'new-release')
        LookupError = $(if ($case.Name -eq 'http-403') { 403 } elseif ($case.Name -in @('draft-tag-404','duplicate-drafts')) { 404 } else { 0 })
        DuplicateDrafts = ($case.Name -eq 'duplicate-drafts'); BadUploadDigest = ($case.Name -eq 'wrong-upload-digest')
        Release = [pscustomobject]@{ id = 123; tag_name = 'v0.1.83'; draft = ($case.Name -ne 'already-published'); html_url = 'https://github.com/nenasd/character-studio/releases/tag/v0.1.83' }
    }
    $s = $global:publisherTestState
    if ($case.Existing -gt 0) {
        [void]$s.Assets.Add([pscustomobject]@{ name = [IO.Path]::GetFileName($zip); size = (Get-Item $zip).Length; digest = $(if ($case.Name -eq 'wrong-existing-digest') { 'sha256:wrong' } else { "sha256:$zipHash" }); state = 'uploaded' })
    }
    if ($case.Existing -gt 1) {
        $checksumText = "$zipHash  $([IO.Path]::GetFileName($zip))`n"
        $checksumBytes = [Text.Encoding]::UTF8.GetBytes($checksumText)
        $sha = [Security.Cryptography.SHA256]::Create()
        $checksumHash = [BitConverter]::ToString($sha.ComputeHash($checksumBytes)).Replace('-','').ToLowerInvariant()
        $sha.Dispose()
        [void]$s.Assets.Add([pscustomobject]@{ name = ([IO.Path]::GetFileName($zip) + '.sha256'); size = $checksumBytes.Length; digest = "sha256:$checksumHash"; state = 'uploaded' })
    }
    $caught = $null
    try { & $Publisher -Publish -ResumeRelease -Source $fixture -PortableZip $zip 6>$null }
    catch { $caught = $_ }
    Assert-Equal ([int]($null -ne $caught)) $case.Error "$($case.Name): error"
    if ($null -ne $caught -and !$case.Error) { throw $caught }
    Assert-Equal $s.Uploads.Count $case.Uploads "$($case.Name): uploads"
    Assert-Equal $s.Published $case.Publishes "$($case.Name): publish"
    Assert-Equal $s.CreatedReleases $case.Creates "$($case.Name): create"
    $receipt = Join-Path $fixture '.cache/github-publish/receipt.json'
    Assert-Equal ([int](Test-Path -LiteralPath $receipt)) ([int](!$case.Error)) "$($case.Name): receipt"
    Write-Host "PASS $($case.Name)"
}
Write-Host "All $($cases.Count) publisher scenarios passed on PowerShell $($PSVersionTable.PSVersion)."
