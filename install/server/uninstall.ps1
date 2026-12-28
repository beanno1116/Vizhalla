# Removes the board server. Decks, media, items and the edit key stay, unless you add -RemoveData.
param(
    [switch]$RemoveData,
    # For the setup program, which asks the questions and removes the program files itself.
    [switch]$Quiet
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')

function Remove-Board {
    $board = Get-Board
    $folder = if ($board) { $board.Folder } else { $defaultFolder }
    $data = if ($board) { $board.Data } else { $defaultData }
    $service = Get-Service $name -ErrorAction SilentlyContinue
    if ($service) {
        Stop-Service $name
        $service.WaitForStatus('Stopped', [TimeSpan]::FromSeconds(30))
        sc.exe delete $name | Out-Null
    }
    Get-NetFirewallRule -Name $name -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    $desktop = [Environment]::GetFolderPath('CommonDesktopDirectory')
    foreach ($file in 'Video Board Editor.url', $detailsName) { Remove-Item (Join-Path $desktop $file) -ErrorAction SilentlyContinue }
    # This script may be running from that folder, which then can't be deleted itself.
    if (-not $Quiet -and (Test-Path $folder)) {
        Set-Location $env:TEMP
        Remove-Item (Join-Path $folder '*') -Recurse -Force
        Remove-Item $folder -ErrorAction SilentlyContinue
    }
    # Only a folder that really is the board server's.
    if ($RemoveData -and (Test-Path (Join-Path $data 'decks')) -and (Test-Path (Join-Path $data 'releases'))) { Remove-Item $data -Recurse -Force }
    'The board server is removed. The screens keep showing what they have.'
    if (-not $RemoveData) { "Decks, media and items are still in $data" }
}

if ($env:VIDEOBOARD_INSTALL_TEST) { return }
if ($Quiet) { Remove-Board | Out-Null; return }
if (-not (Test-Admin)) {
    $arguments = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"")
    if ($RemoveData) { $arguments += '-RemoveData' }
    Start-Process powershell.exe -Verb RunAs -ArgumentList $arguments
    return
}
if ($RemoveData -and (Read-Host 'This deletes all decks, media and items for good. Type DELETE to go on') -cne 'DELETE') { 'Nothing was removed.'; Read-Host 'Press Enter to close'; return }
Remove-Board
Read-Host 'Press Enter to close'
