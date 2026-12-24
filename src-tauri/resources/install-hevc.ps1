# Installs the Windows HEVC (H.265) codec used by WebView2 so VANTA can play 4K HEVC streams.
$ErrorActionPreference = 'SilentlyContinue'
$logDir = Join-Path $env:LOCALAPPDATA 'VANTA'
$logFile = Join-Path $logDir 'hevc-install.log'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
function Write-Log([string]$msg) {
  $line = '[' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '] ' + $msg
  Add-Content -Path $logFile -Value $line -Encoding UTF8
}
function Test-Hevc {
  return [bool](Get-AppxPackage -Name '*HEVCVideoExtension*' | Select-Object -First 1)
}

Write-Log 'HEVC codec check started'
if (Test-Hevc) { Write-Log 'HEVC codec already installed'; exit 0 }

$wgExe = $null
$cmd = Get-Command winget.exe -ErrorAction SilentlyContinue
if ($cmd) { $wgExe = $cmd.Source }
if (-not $wgExe) {
  $cand = Join-Path $env:LOCALAPPDATA 'Microsoft\WindowsApps\winget.exe'
  if (Test-Path $cand) { $wgExe = $cand }
}

if ($wgExe) {
  foreach ($id in @('9N4WGH0Z6VHQ', '9NMZLZ57R3T7')) {
    Write-Log ('Trying winget msstore package ' + $id)
    try {
      $wgArgs = @('install', '--id', $id, '--source', 'msstore', '--accept-package-agreements', '--accept-source-agreements', '--disable-interactivity')
      $p = Start-Process -FilePath $wgExe -ArgumentList $wgArgs -PassThru -WindowStyle Hidden
      if ($p.WaitForExit(180000)) { Write-Log ('winget exit code ' + $p.ExitCode) }
      else { try { $p.Kill() } catch {}; Write-Log 'winget timed out' }
    } catch { Write-Log ('winget error: ' + $_.Exception.Message) }
    Start-Sleep -Seconds 3
    if (Test-Hevc) { Write-Log 'HEVC codec installed successfully'; exit 0 }
  }
} else {
  Write-Log 'winget not found'
}

Write-Log 'Automatic install failed - opening Microsoft Store'
try { Start-Process 'ms-windows-store://search/?query=HEVC%20Video%20Extensions' } catch {}
try {
  (New-Object -ComObject WScript.Shell).Popup("4K playback in VANTA needs the Microsoft 'HEVC Video Extensions' codec. Microsoft Store is opening - click Get/Install, then restart VANTA.", 25, 'VANTA - HEVC codec needed', 64) | Out-Null
} catch {}
exit 1
