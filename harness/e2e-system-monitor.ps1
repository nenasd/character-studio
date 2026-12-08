param([int]$RootProcessId,[string]$ReportDirectory,[string]$Workspace,[int]$MaximumSamples=0)
$ErrorActionPreference = 'Stop'
$stopFile = Join-Path $ReportDirectory 'monitor.stop'
$outputFile = Join-Path $ReportDirectory 'system-samples.jsonl'
$utf8 = New-Object System.Text.UTF8Encoding($false)
$sampleCount = 0
while (-not (Test-Path -LiteralPath $stopFile)) {
  $sampleStart = [DateTime]::UtcNow
  try {
    $all = @(Get-CimInstance Win32_Process)
    $ids = New-Object 'System.Collections.Generic.HashSet[int]'
    [void]$ids.Add($RootProcessId)
    do {
      $changed = $false
      foreach ($entry in $all) { if ($ids.Contains([int]$entry.ParentProcessId) -and $ids.Add([int]$entry.ProcessId)) { $changed = $true } }
    } while ($changed)
    $processes = @()
    foreach ($entry in $all) {
      if (-not $ids.Contains([int]$entry.ProcessId)) { continue }
      try {
        $process = Get-Process -Id $entry.ProcessId -ErrorAction Stop
        $processes += [ordered]@{pid=$process.Id;parentPid=[int]$entry.ParentProcessId;name=$process.ProcessName;workingSet=$process.WorkingSet64;peakWorkingSet=$process.PeakWorkingSet64;privateBytes=$process.PrivateMemorySize64;cpuSeconds=$process.CPU;handles=$process.HandleCount}
      } catch { }
    }
    $system = Get-CimInstance Win32_OperatingSystem
    $drives = @(Get-PSDrive -Name C,F | ForEach-Object { [ordered]@{name=$_.Name;freeBytes=$_.Free;usedBytes=$_.Used} })
    $pagefiles = @(Get-CimInstance Win32_PageFileUsage | ForEach-Object { [ordered]@{path=$_.Name;allocatedMiB=$_.AllocatedBaseSize;currentMiB=$_.CurrentUsage;peakMiB=$_.PeakUsage} })
    $jobs = @(); $jobFile = Join-Path $ReportDirectory 'jobs.json'
    if (Test-Path -LiteralPath $jobFile) {
      $names = Get-Content -LiteralPath $jobFile -Raw | ConvertFrom-Json
      foreach ($name in $names) {
        if ($name -notmatch '^[0-9a-f-]{36}$') { continue }
        $jobPath = Join-Path $Workspace ('.cache\imports\jobs\' + $name)
        if (Test-Path -LiteralPath $jobPath) {
          $measure = Get-ChildItem -LiteralPath $jobPath -Recurse -File -Force -ErrorAction SilentlyContinue | Measure-Object Length -Sum
          $jobs += [ordered]@{id=$name;files=$measure.Count;bytes=$measure.Sum}
        }
      }
    }
    $record = [ordered]@{time=$sampleStart.ToString('o');freePhysicalBytes=([long]$system.FreePhysicalMemory*1024);processes=$processes;drives=$drives;pagefiles=$pagefiles;jobs=$jobs;samplingMilliseconds=([DateTime]::UtcNow-$sampleStart).TotalMilliseconds}
    [System.IO.File]::AppendAllText($outputFile, ($record | ConvertTo-Json -Depth 7 -Compress) + [Environment]::NewLine, $utf8)
  } catch { [System.IO.File]::AppendAllText($outputFile, (([ordered]@{time=$sampleStart.ToString('o');error=$_.Exception.Message} | ConvertTo-Json -Compress) + [Environment]::NewLine), $utf8) }
  $sampleCount++
  if ($MaximumSamples -gt 0 -and $sampleCount -ge $MaximumSamples) { break }
  Start-Sleep -Seconds 5
}
