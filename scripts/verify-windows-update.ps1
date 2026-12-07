$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms

$releaseApi = "repos/$env:GITHUB_REPOSITORY/releases"
$latestTag = gh api "$releaseApi/latest" --jq '.tag_name'
if ($LASTEXITCODE -ne 0 -or $latestTag -notmatch '^v([0-9]+\.[0-9]+\.[0-9]+)$') {
    throw 'Could not resolve the latest stable release version'
}
$targetVersion = [version]$Matches[1]

# Start with the newest older stable release that shipped a Windows installer.
$releaseJson = gh api "${releaseApi}?per_page=100" --paginate --slurp
if ($LASTEXITCODE -ne 0) { throw 'Could not list stable Windows installers' }
$pages = ($releaseJson -join "`n") | ConvertFrom-Json
$candidates = foreach ($release in ($pages | ForEach-Object { $_ })) {
    if ($release.draft -or $release.prerelease -or $release.tag_name -notmatch '^v([0-9]+\.[0-9]+\.[0-9]+)$') {
        continue
    }
    $version = [version]$Matches[1]
    if ($version -ge $targetVersion) { continue }
    $asset = $release.assets | Where-Object { $_.name -eq "ThreadTote-$version-windows-x64-setup.exe" } |
        Select-Object -First 1
    if ($asset) { [PSCustomObject]@{ Version = $version; Asset = $asset } }
}
$source = $candidates | Sort-Object Version -Descending | Select-Object -First 1
if (!$source) { throw "No previous stable Windows installer was found for $targetVersion" }
if ($source.Asset.digest -notmatch '^sha256:([0-9a-f]{64})$') {
    throw "The v$($source.Version) installer has no SHA-256 digest"
}
$expectedHash = $Matches[1]

$setup = Join-Path $env:RUNNER_TEMP $source.Asset.name
$destination = Join-Path $env:LOCALAPPDATA 'ThreadToteUpgradeVerification'
Write-Host "Verifying Windows app update from v$($source.Version) to v$targetVersion"
Invoke-WebRequest -UseBasicParsing $source.Asset.browser_download_url -OutFile $setup
if ((Get-FileHash $setup -Algorithm SHA256).Hash -ne $expectedHash) {
    throw "v$($source.Version) installer checksum mismatch"
}
$installer = Start-Process -FilePath $setup -ArgumentList '/S', "/D=$destination" -PassThru -Wait
if ($installer.ExitCode -ne 0) { throw "NSIS failed: $($installer.ExitCode)" }

$app = Join-Path $destination 'threadtote-desktop.exe'
if ((Get-Item $app).VersionInfo.ProductVersion -ne $source.Version.ToString()) {
    throw "Expected to start with v$($source.Version)"
}
$old = Start-Process -FilePath $app -PassThru
Write-Host "Running ThreadTote v$($source.Version), PID $($old.Id)"

function Find-WindowButton($process, [string[]]$names) {
    $process.Refresh()
    if ($process.MainWindowHandle -eq [IntPtr]::Zero) { return }
    $window = [Windows.Automation.AutomationElement]::FromHandle($process.MainWindowHandle)
    $condition = New-Object Windows.Automation.PropertyCondition(
        [Windows.Automation.AutomationElement]::ControlTypeProperty,
        [Windows.Automation.ControlType]::Button
    )
    $buttons = $window.FindAll([Windows.Automation.TreeScope]::Descendants, $condition)
    foreach ($button in $buttons) {
        if ($button.Current.IsEnabled -and $button.Current.Name -in $names) {
            return $button
        }
    }
}

function Get-WindowNames($process) {
    $process.Refresh()
    if ($process.MainWindowHandle -eq [IntPtr]::Zero) { return }
    $window = [Windows.Automation.AutomationElement]::FromHandle($process.MainWindowHandle)
    $window.FindAll([Windows.Automation.TreeScope]::Descendants, [Windows.Automation.Condition]::TrueCondition) |
        ForEach-Object { $_.Current.Name } | Where-Object { $_ } | Select-Object -Unique
}

function Invoke-WindowButton($button) {
    $pattern = $null
    if ($button.TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) {
        $pattern.Invoke()
    } elseif ($button.TryGetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$pattern)) {
        $pattern.Expand()
    } else {
        # WebView popup buttons can be keyboard-accessible without a UIA invoke pattern.
        $button.SetFocus()
        [Windows.Forms.SendKeys]::SendWait('{ENTER}')
    }
}

$deadline = (Get-Date).AddSeconds(70)
$settingsOpened = $false
do {
    $button = Find-WindowButton $old @('Install update', 'Update')
    if ($button) { break }
    # Newer source builds expose the update offer from the Settings dialog.
    if (!$settingsOpened -and (Get-WindowNames $old) -contains "New version $targetVersion") {
        $settings = Find-WindowButton $old @('Settings')
        if ($settings) {
            Invoke-WindowButton $settings
            $settingsOpened = $true
        }
    }
    Start-Sleep -Seconds 1
} until ((Get-Date) -ge $deadline)
if (!$button) {
    Get-WindowNames $old | Select-Object -First 80 | Write-Host
    throw 'The running app did not expose its update button'
}

$offer = Get-WindowNames $old | Where-Object { $_ -eq "New version $targetVersion" } | Select-Object -First 1
if (!$offer) { throw "The update button appeared without the expected v$targetVersion offer" }
Write-Host "Public update shown in the running app: $offer"
Invoke-WindowButton $button
Write-Host 'Invoked the in-app Install update button.'

$deadline = (Get-Date).AddMinutes(4)
do {
    $new = Get-Process 'threadtote-desktop' -ErrorAction SilentlyContinue | Where-Object {
        $_.Id -ne $old.Id -and $_.Path -eq $app -and $_.MainWindowTitle -eq 'ThreadTote'
    } | Select-Object -First 1
    if ($new -and (Get-Item $app).VersionInfo.ProductVersion -eq $targetVersion.ToString() -and $old.HasExited) {
        Write-Host "ThreadTote v$targetVersion automatically reopened its window, PID $($new.Id)."
        exit 0
    }
    Start-Sleep -Seconds 1
} until ((Get-Date) -ge $deadline)
if (!$old.HasExited) { Get-WindowNames $old | Select-Object -First 80 | Write-Host }
throw "Expected automatic restart into v$targetVersion. Installed version: $((Get-Item $app).VersionInfo.ProductVersion)"
