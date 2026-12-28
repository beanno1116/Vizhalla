# Shows the current addresses and the edit key. The "Video Board Details" shortcut in the Start menu runs this.
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')
if ($env:VIDEOBOARD_INSTALL_TEST) { return }

# Only administrators can read the edit key. Someone who says no to that question sees nothing.
if (-not (Test-Admin)) {
    try { Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"" } catch { }
    return
}
try {
    $board = Get-Board
    if (-not $board) { throw 'The board server isn''t installed on this computer.' }
    # In the data folder, which others who use this computer can't open.
    $file = Join-Path $board.Data $detailsName
    [IO.File]::WriteAllLines($file, [string[]]@(Get-Details $board), [Text.Encoding]::UTF8)
    Start-Process notepad.exe "`"$file`""
}
catch {
    Add-Type -AssemblyName System.Windows.Forms
    [Windows.Forms.MessageBox]::Show($_.Exception.Message, $title) | Out-Null
}
