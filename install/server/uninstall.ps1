# Removes the board server. Decks, media, items and the edit key stay, unless you add -RemoveData.
param([switch]$RemoveData)
$ErrorActionPreference = 'Stop'
$name = 'GldsVideoBoardServer'
$folder = Join-Path $env:ProgramFiles 'GLDS\VideoBoardServer'
$data = Join-Path $env:ProgramData 'GLDS\VideoBoard\Server'

$user = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $user.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    $arguments = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"")
    if ($RemoveData) { $arguments += '-RemoveData' }
    Start-Process powershell.exe -Verb RunAs -ArgumentList $arguments
    return
}

if ($RemoveData -and (Read-Host 'This deletes all decks, media and items for good. Type DELETE to go on') -cne 'DELETE') { 'Nothing was removed.'; Read-Host 'Press Enter to close'; return }
$service = Get-Service $name -ErrorAction SilentlyContinue
if ($service) {
    Stop-Service $name
    $service.WaitForStatus('Stopped', [TimeSpan]::FromSeconds(30))
    sc.exe delete $name | Out-Null
}
Get-NetFirewallRule -Name $name -ErrorAction SilentlyContinue | Remove-NetFirewallRule
Remove-Item (Join-Path ([Environment]::GetFolderPath('CommonDesktopDirectory')) 'Video Board Editor.url') -ErrorAction SilentlyContinue
# This script may be running from that folder, which then can't be deleted itself.
if (Test-Path $folder) {
    Set-Location $env:TEMP
    Remove-Item (Join-Path $folder '*') -Recurse -Force
    Remove-Item $folder -ErrorAction SilentlyContinue
}
if ($RemoveData -and (Test-Path $data)) { Remove-Item $data -Recurse -Force }
'The board server is removed. The screens keep showing what they have.'
if (-not $RemoveData) { "Decks, media and items are still in $data" }
Read-Host 'Press Enter to close'
