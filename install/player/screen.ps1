# Shows the slides full screen. On a computer that is only for the TV, it opens them again if they are ever closed.
param([switch]$KeepOpen)
$ErrorActionPreference = 'SilentlyContinue'
# The service knows which port it uses.
$port = 5210
if ((Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Services\GldsVideoBoardPlayer').ImagePath -match '--Urls=http://localhost:(\d+)') { $port = $Matches[1] }
$url = "http://localhost:$port/"

function Find-Browser {
    foreach ($place in ${env:ProgramFiles(x86)}, $env:ProgramFiles) {
        foreach ($file in 'Microsoft\Edge\Application\msedge.exe', 'Google\Chrome\Application\chrome.exe') {
            $path = Join-Path $place $file
            if (Test-Path $path) { return $path }
        }
    }
}

if ($KeepOpen) {
    # Nothing of Windows should show over the slides: no messages, screen saver or "finish setting up".
    foreach ($setting in @(
        @{ Path = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\PushNotifications'; Name = 'ToastEnabled'; Value = 0; Type = 'DWord' },
        @{ Path = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\UserProfileEngagement'; Name = 'ScoobeSystemSettingEnabled'; Value = 0; Type = 'DWord' },
        @{ Path = 'HKCU:\Control Panel\Desktop'; Name = 'ScreenSaveActive'; Value = '0'; Type = 'String' })) {
        if (-not (Test-Path $setting.Path)) { New-Item $setting.Path -Force | Out-Null }
        New-ItemProperty $setting.Path -Name $setting.Name -Value $setting.Value -PropertyType $setting.Type -Force | Out-Null
    }
}

$browser = Find-Browser
if (-not $browser) {
    Add-Type -AssemblyName System.Windows.Forms
    [Windows.Forms.MessageBox]::Show('The slides need Microsoft Edge or Google Chrome. Install one of them.', 'Video Board') | Out-Null
    return
}
$browserData = Join-Path $env:LOCALAPPDATA 'GLDS\VideoBoardBrowser'
$arguments = "--kiosk $url --edge-kiosk-type=fullscreen --kiosk-idle-timeout-minutes=0 --user-data-dir=`"$browserData`" --no-first-run --no-default-browser-check --disable-pinch --overscroll-history-navigation=0 --disable-features=Translate --autoplay-policy=no-user-gesture-required"
do {
    # After a power cut the player can take a while.
    do {
        $ready = $false
        try { $ready = (Invoke-WebRequest $url -UseBasicParsing -TimeoutSec 5).StatusCode -eq 200 } catch { Start-Sleep -Seconds 1 }
    } until ($ready)
    # A fresh start each time, so a power cut can't leave a "restore pages?" message on the TV.
    if (Test-Path $browserData) { Remove-Item $browserData -Recurse -Force }
    Start-Process $browser -ArgumentList $arguments -Wait
    Start-Sleep -Seconds 2
} while ($KeepOpen)
