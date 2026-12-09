$ErrorActionPreference = 'Stop'

$Repo = 'lee259/ThreadTote'
$InstallDir = if ($env:THREADTOTE_INSTALL_DIR) {
  $env:THREADTOTE_INSTALL_DIR
} else {
  Join-Path $env:LOCALAPPDATA 'ThreadTote\bin'
}

if (-not [Environment]::Is64BitOperatingSystem) {
  throw 'ThreadTote CLI prebuilt binary requires 64-bit Windows (x64).'
}

function Resolve-Version {
  if ($env:THREADTOTE_VERSION) {
    return $env:THREADTOTE_VERSION.TrimStart('v')
  }
  try {
    $latest = Invoke-RestMethod -Uri "https://github.com/$Repo/releases/latest/download/latest.json"
    if ($latest.version) {
      return [string]$latest.version.TrimStart('v')
    }
  } catch {
    # Fallback below
  }
  $release = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases/latest"
  if (-not $release.tag_name) {
    throw 'Could not determine the latest ThreadTote release version.'
  }
  return ([string]$release.tag_name).TrimStart('v')
}

$Version = Resolve-Version
$Asset = "threadtote-$Version-windows-x64.zip"
$BaseUrl = "https://github.com/$Repo/releases/download/v$Version"
$TempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("threadtote-install-" + [System.Guid]::NewGuid().ToString('N'))

New-Item -ItemType Directory -Path $TempDir -Force | Out-Null

try {
  Write-Host "Installing ThreadTote CLI v$Version (windows-x64)..."
  $ArchivePath = Join-Path $TempDir $Asset
  Invoke-WebRequest -Uri "$BaseUrl/$Asset" -OutFile $ArchivePath -UseBasicParsing

  try {
    $SumsPath = Join-Path $TempDir 'SHA256SUMS'
    Invoke-WebRequest -Uri "$BaseUrl/SHA256SUMS" -OutFile $SumsPath -UseBasicParsing
    $Match = Select-String -Path $SumsPath -Pattern ("^([0-9a-fA-F]{64})\s+\*?" + [regex]::Escape($Asset) + "$") | Select-Object -First 1
    if ($Match) {
      $Expected = $Match.Matches[0].Groups[1].Value.ToLowerInvariant()
      $Actual = (Get-FileHash -Path $ArchivePath -Algorithm SHA256).Hash.ToLowerInvariant()
      if ($Actual -ne $Expected) {
        throw "SHA-256 mismatch for $Asset (expected $Expected, got $Actual)."
      }
    }
  } catch {
    if ($_.Exception.Message -like 'SHA-256 mismatch*') { throw }
  }

  $ExtractDir = Join-Path $TempDir 'extract'
  Expand-Archive -Path $ArchivePath -DestinationPath $ExtractDir -Force
  $BinSource = Join-Path $ExtractDir 'threadtote.exe'
  if (-not (Test-Path $BinSource)) {
    throw 'Archive did not contain threadtote.exe.'
  }

  New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
  $BinTarget = Join-Path $InstallDir 'threadtote.exe'
  Copy-Item -Path $BinSource -Destination $BinTarget -Force

  $UserPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  $Entries = if ($UserPath) { $UserPath -split ';' | Where-Object { $_ } } else { @() }
  if (-not ($Entries | Where-Object { $_.TrimEnd('\') -ieq $InstallDir.TrimEnd('\') })) {
    $NewUserPath = if ($UserPath) { "$UserPath;$InstallDir" } else { $InstallDir }
    [Environment]::SetEnvironmentVariable('Path', $NewUserPath, 'User')
    Write-Host "Added $InstallDir to your user PATH."
  }
  if (-not (($env:Path -split ';') | Where-Object { $_.TrimEnd('\') -ieq $InstallDir.TrimEnd('\') })) {
    $env:Path = "$InstallDir;$env:Path"
  }

  Write-Host "Installed to $BinTarget"
  & $BinTarget --version
} finally {
  Remove-Item -Path $TempDir -Recurse -Force -ErrorAction SilentlyContinue
}
