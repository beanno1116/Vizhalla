# Installs the board server as a Windows service, or updates it. Decks, media, items and the edit key are kept.
param(
    # Leave out to keep the current port, or use 5200 the first time.
    [ValidateRange(0, 65535)][int]$Port = 0,
    # Leave out to keep the current key, or have one made the first time.
    [string]$EditKey
)
$ErrorActionPreference = 'Stop'

$name = 'GldsVideoBoardServer'
$title = 'GLDS Video Board Server'
$account = "NT SERVICE\$name"
$folder = Join-Path $env:ProgramFiles 'GLDS\VideoBoardServer'
$app = Join-Path $folder 'app'
$data = Join-Path $env:ProgramData 'GLDS\VideoBoard\Server'
$registry = "HKLM:\SYSTEM\CurrentControlSet\Services\$name"

function Test-Admin { ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) }

function Invoke-Tool([string]$tool, [string[]]$arguments, [int]$highestGood = 0) {
    $output = & $tool @arguments 2>&1
    if ($LASTEXITCODE -gt $highestGood) { throw "$tool failed with code ${LASTEXITCODE}: $($output -join ' ')" }
}

function Install-Server {
    $source = Join-Path $PSScriptRoot 'app'
    if (-not (Test-Path (Join-Path $source 'VideoBoard.Server.exe'))) { throw 'The app folder is missing. Unzip the whole package first, then run Install.cmd from the unzipped folder.' }

    $service = Get-Service $name -ErrorAction SilentlyContinue
    if ($Port -eq 0) {
        $Port = 5200
        if ($service -and (Get-ItemProperty $registry).ImagePath -match '--Urls=http://0\.0\.0\.0:(\d+)') { $Port = [int]$Matches[1] }
    }
    if ($service) {
        'Stopping the current version...'
        Stop-Service $name
        $service.WaitForStatus('Stopped', [TimeSpan]::FromSeconds(30))
    }
    $taken = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($taken) {
        if ($service) { Start-Service $name -ErrorAction SilentlyContinue }
        $by = (Get-Process -Id $taken.OwningProcess -ErrorAction SilentlyContinue).ProcessName
        throw "Port $Port is already used by $by. Close that program, or run: Install.cmd -Port $($Port + 100)"
    }

    'Copying the program...'
    New-Item $app -ItemType Directory -Force | Out-Null
    # Codes below 8 mean that it worked.
    Invoke-Tool 'robocopy.exe' @($source, $app, '/MIR', '/R:5', '/W:2', '/NFL', '/NDL', '/NJH', '/NJS', '/NP') 7
    Copy-Item (Join-Path $PSScriptRoot 'uninstall.ps1'), (Join-Path $PSScriptRoot 'Uninstall.cmd') $folder
    # Downloaded files can be marked as unsafe, which would stop the service from starting.
    Get-ChildItem $folder -Recurse -File | Unblock-File

    'Setting up the service...'
    $command = "`"$(Join-Path $app 'VideoBoard.Server.exe')`" --Urls=http://0.0.0.0:$Port"
    if ($service) { Set-ItemProperty $registry -Name ImagePath -Value $command }
    else { New-Service $name -BinaryPathName $command -DisplayName $title -Description 'Editor and slides for the store''s video boards.' -StartupType Automatic | Out-Null }
    # Its own account, with no rights beyond its data folder.
    Invoke-Tool 'sc.exe' @('config', $name, 'obj=', $account)
    Invoke-Tool 'sc.exe' @('failure', $name, 'reset=', '86400', 'actions=', 'restart/5000/restart/5000/restart/60000')
    if (-not [Diagnostics.EventLog]::SourceExists($title)) { [Diagnostics.EventLog]::CreateEventSource($title, 'Application') }

    New-Item $data -ItemType Directory -Force | Out-Null
    $keyFile = Join-Path $data 'edit-key.txt'
    if ($EditKey) { [IO.File]::WriteAllText($keyFile, $EditKey.Trim()) }
    # Others who use this computer can't read the edit key. The long numbers are Windows itself and administrators, in any language.
    Invoke-Tool 'icacls.exe' @($data, '/inheritance:r', '/grant:r', '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F', "${account}:(OI)(CI)F")
    if (Get-ChildItem $data) { Invoke-Tool 'icacls.exe' @("$data\*", '/reset', '/T', '/C', '/Q') }

    'Opening the firewall for the store network...'
    Get-NetFirewallRule -Name $name -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    New-NetFirewallRule -Name $name -DisplayName $title -Direction Inbound -Action Allow -Protocol TCP -LocalPort $Port -Profile Private, Domain | Out-Null

    'Starting...'
    Start-Service $name
    $ready = $false
    for ($i = 0; $i -lt 60 -and -not $ready; $i++) {
        try { $ready = (Invoke-WebRequest "http://localhost:$Port/" -UseBasicParsing -TimeoutSec 5).StatusCode -eq 200 } catch { Start-Sleep -Milliseconds 500 }
    }
    if (-not $ready) { throw "The service was installed but doesn't answer. Look in Event Viewer, under Windows Logs, Application, for '$title'." }

    $desktop = [Environment]::GetFolderPath('CommonDesktopDirectory')
    [IO.File]::WriteAllText((Join-Path $desktop 'Video Board Editor.url'), "[InternetShortcut]`r`nURL=http://localhost:$Port/`r`n")

    $addresses = Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notmatch '^(127|169\.254)\.' } | ForEach-Object { "http://$($_.IPAddress):$Port" }
    ''
    'The board server is running.'
    "  Editor on this computer:  http://localhost:$Port"
    foreach ($address in $addresses) { "  From other computers and for the screens:  $address" }
    "  Edit key:  $([IO.File]::ReadAllText($keyFile).Trim())"
    ''
    'Reserve this computer''s address in the store''s router, so the screens can always find it.'
    if (Get-NetConnectionProfile | Where-Object NetworkCategory -eq 'Public') {
        ''
        Write-Warning 'Windows treats this network as public, so the screens can''t connect. Open Settings, Network, choose this network and set it to Private.'
    }
}

if ($env:VIDEOBOARD_INSTALL_TEST) { return }
if (-not (Test-Admin)) {
    # Asks for permission, then goes on in a new window.
    $arguments = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"")
    if ($Port) { $arguments += '-Port', $Port }
    if ($EditKey) { $arguments += '-EditKey', "`"$EditKey`"" }
    Start-Process powershell.exe -Verb RunAs -ArgumentList $arguments
    return
}
try { Install-Server }
catch { ''; Write-Host "It didn't work: $($_.Exception.Message)" -ForegroundColor Red; $failed = $true }
''
Read-Host 'Press Enter to close'
if ($failed) { exit 1 }
