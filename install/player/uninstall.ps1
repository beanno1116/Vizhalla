# Removes the player's service, its copy of the slides, and the automatic sign-in. The setup program removes the files.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')

function Remove-Player {
    $service = Get-Service $name -ErrorAction SilentlyContinue
    if ($service) {
        Stop-Service $name
        $service.WaitForStatus('Stopped', [TimeSpan]::FromSeconds(30))
        sc.exe delete $name | Out-Null
    }
    Remove-Screen
    if (Test-Path $data) { Remove-Item $data -Recurse -Force }
}
if (-not $env:VIDEOBOARD_INSTALL_TEST) { Remove-Player }
