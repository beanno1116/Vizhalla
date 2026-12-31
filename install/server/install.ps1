# Installs the board server as a Windows service, or updates it. Decks, media, items and the edit key are kept.
# Install.cmd runs this for the zip file. The setup program (setup/VideoBoardServer.iss) runs it with -Setup.
param(
    # Leave out to keep the current port, or use 5200 the first time.
    [ValidateRange(0, 65535)][int]$Port = 0,
    # Leave out to keep the current key, or have one made the first time.
    [string]$EditKey,
    # From GLDS. Leave out to keep the current one. The first time, it asks for it.
    [string]$LicenseKey,
    # A folder of the setup program, with what was chosen in settings.txt. The outcome goes to result.txt.
    [string]$Setup
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')

function Invoke-Tool([string]$tool, [string[]]$arguments, [int]$highestGood = 0) {
    $output = & $tool @arguments 2>&1
    if ($LASTEXITCODE -gt $highestGood) { throw "$tool failed with code ${LASTEXITCODE}: $($output -join ' ')" }
}

# Short enough to type over, without letters and digits that look alike. 32 characters, so every one is equally likely.
function New-EditKey {
    $letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
    $bytes = New-Object byte[] 12
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    $random.GetBytes($bytes)
    $random.Dispose()
    (-join ($bytes | ForEach-Object { $letters[$_ % 32] })) -replace '(.{4})(?=.)', '$1-'
}

function Stop-Board {
    $service = Get-Service $name -ErrorAction SilentlyContinue
    if (-not $service) { return }
    Stop-Service $name
    $service.WaitForStatus('Stopped', [TimeSpan]::FromSeconds(30))
}

# Says which other program uses the port, or nothing if it's free.
function Get-PortUser([int]$port) {
    $taken = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $taken) { return }
    $own = Get-CimInstance Win32_Service -Filter "Name='$name'" -ErrorAction SilentlyContinue
    if ($own -and $own.ProcessId -eq $taken.OwningProcess) { return }
    $by = (Get-Process -Id $taken.OwningProcess -ErrorAction SilentlyContinue).ProcessName
    if ($by) { $by } else { 'another program' }
}

# Turns the copied program into a service that others on the store network can reach, and starts it.
function Set-Board([string]$folder, [int]$port, [string]$data, [string]$key, [string]$license) {
    # Downloaded files can be marked as unsafe, which would stop the service from starting.
    Get-ChildItem $folder -Recurse -File | Unblock-File

    'Setting up the service...'
    $command = Get-ServiceCommand $folder $port $data
    if (Get-Service $name -ErrorAction SilentlyContinue) { Set-ItemProperty $registry -Name ImagePath -Value $command }
    else { New-Service $name -BinaryPathName $command -DisplayName $title -Description 'Editor and slides for the store''s video boards.' -StartupType Automatic | Out-Null }
    # Its own account, with no rights beyond its data folder.
    Invoke-Tool 'sc.exe' @('config', $name, 'obj=', $account)
    Invoke-Tool 'sc.exe' @('failure', $name, 'reset=', '86400', 'actions=', 'restart/5000/restart/5000/restart/60000')
    if (-not [Diagnostics.EventLog]::SourceExists($title)) { [Diagnostics.EventLog]::CreateEventSource($title, 'Application') }

    # Outside Program Files, anyone could otherwise replace the program that the service runs.
    if (-not $folder.StartsWith("$env:ProgramFiles\", [StringComparison]::OrdinalIgnoreCase)) {
        Invoke-Tool 'icacls.exe' @($folder, '/inheritance:r', '/grant:r', '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F', '*S-1-5-32-545:(OI)(CI)RX', "${account}:(OI)(CI)RX")
        if (Get-ChildItem $folder) { Invoke-Tool 'icacls.exe' @("$folder\*", '/reset', '/T', '/C', '/Q') }
    }

    New-Item $data -ItemType Directory -Force | Out-Null
    $keyFile = Join-Path $data 'edit-key.txt'
    if (-not $key -and -not (Test-Path $keyFile)) { $key = New-EditKey }
    if ($key) { [IO.File]::WriteAllText($keyFile, $key.Trim()) }
    # The board server takes it from here when it starts, and then deletes this file.
    if ($license) { [IO.File]::WriteAllText((Join-Path $data 'license-key.txt'), $license) }
    # Others who use this computer can't read the edit key. The long numbers are Windows itself and administrators, in any language.
    Invoke-Tool 'icacls.exe' @($data, '/inheritance:r', '/grant:r', '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F', "${account}:(OI)(CI)F")
    if (Get-ChildItem $data) { Invoke-Tool 'icacls.exe' @("$data\*", '/reset', '/T', '/C', '/Q') }

    'Opening the firewall for the store network...'
    Get-NetFirewallRule -Name $name -ErrorAction SilentlyContinue | Remove-NetFirewallRule
    New-NetFirewallRule -Name $name -DisplayName $title -Direction Inbound -Action Allow -Protocol TCP -LocalPort $port -Profile Private, Domain | Out-Null

    'Starting...'
    Start-Service $name
    $ready = $false
    for ($i = 0; $i -lt 60 -and -not $ready; $i++) {
        try { $ready = (Invoke-WebRequest "http://localhost:$port/" -UseBasicParsing -TimeoutSec 5).StatusCode -eq 200 } catch { Start-Sleep -Milliseconds 500 }
    }
    if (-not $ready) { throw "The service was installed but doesn't answer. Look in Event Viewer, under Windows Logs, Application, for '$title'." }

    $desktop = [Environment]::GetFolderPath('CommonDesktopDirectory')
    [IO.File]::WriteAllText((Join-Path $desktop 'Video Board Editor.url'), "[InternetShortcut]`r`nURL=http://localhost:$port/`r`n")
}

function Test-PublicNetwork { [bool](Get-NetConnectionProfile | Where-Object NetworkCategory -eq 'Public') }

function Install-Server {
    $source = Join-Path $PSScriptRoot 'app'
    if (-not (Test-Path (Join-Path $source 'VideoBoard.Server.exe'))) { throw 'The app folder is missing. Unzip the whole package first, then run Install.cmd from the unzipped folder.' }

    $board = Get-Board
    if (-not $board) { $board = [pscustomobject]@{ Folder = $defaultFolder; Port = 5200; Data = $defaultData } }
    if ($Port) { $board.Port = $Port }
    if ($by = Get-PortUser $board.Port) { throw "Port $($board.Port) is already used by $by. Close that program, or run: Install.cmd -Port $($board.Port + 100)" }
    $license = "$LicenseKey".Trim()
    if (-not $license -and -not (Get-LicenseKey $board.Data)) { $license = (Read-Host 'License key from GLDS (press Enter to do this later in the editor, within 14 days)').Trim() }
    if ($license -and -not (Test-License $license)) { Write-Warning "The license server can't be reached, so the key isn't checked yet. The board server keeps trying. Connect this computer to the internet within 14 days." }
    'Stopping the current version, if there is one...'
    Stop-Board

    'Copying the program...'
    $app = Join-Path $board.Folder 'app'
    New-Item $app -ItemType Directory -Force | Out-Null
    # Codes below 8 mean that it worked.
    Invoke-Tool 'robocopy.exe' @($source, $app, '/MIR', '/R:5', '/W:2', '/NFL', '/NDL', '/NJH', '/NJS', '/NP') 7
    foreach ($file in 'common.ps1', 'details.ps1', 'uninstall.ps1', 'Uninstall.cmd') { Copy-Item (Join-Path $PSScriptRoot $file) $board.Folder }
    Set-Board $board.Folder $board.Port $board.Data $EditKey $license

    ''
    'The board server is running.'
    ''
    Get-Details $board
    if (Test-PublicNetwork) {
        ''
        Write-Warning 'Windows treats this network as public, so the screens can''t connect. Open Settings, Network, choose this network and set it to Private.'
    }
}

# One step for the setup program. It reads and writes "name=value" lines.
function Invoke-SetupStep([string]$exchange) {
    $settings = @{}
    foreach ($line in [IO.File]::ReadAllLines((Join-Path $exchange 'settings.txt'))) { $key, $value = $line -split '=', 2; $settings[$key] = $value }
    $result = @()
    try {
        switch ($settings.Step) {
            'Port' { if ($by = Get-PortUser $settings.Port) { throw "Port $($settings.Port) is already used by $by. Close that program, or choose another port, such as $([int]$settings.Port + 100)." } }
            'License' { $result += "Checked=$([int](Test-License $settings.LicenseKey))" }
            'Stop' { Stop-Board }
            'Private' { Get-NetConnectionProfile | Where-Object NetworkCategory -eq 'Public' | Set-NetConnectionProfile -NetworkCategory Private }
            'Start' {
                Set-Board $settings.Folder $settings.Port $settings.Data $settings.EditKey $settings.LicenseKey | Out-Null
                $details = [string[]]@(Get-Details (Get-Board))
                [IO.File]::WriteAllLines((Join-Path $exchange 'details.txt'), $details, [Text.Encoding]::UTF8)
                [IO.File]::WriteAllLines((Join-Path $settings.Data $detailsName), $details, [Text.Encoding]::UTF8)
            }
            default { throw "There is no step '$($settings.Step)'." }
        }
        if ($settings.Step -in 'Start', 'Private') { $result += "Public=$([int](Test-PublicNetwork))" }
        $result += 'Ok=1'
    }
    catch { $result += "Error=$($_.Exception.Message -replace '\s+', ' ')" }
    [IO.File]::WriteAllLines((Join-Path $exchange 'result.txt'), [string[]]$result, [Text.Encoding]::UTF8)
}

if ($env:VIDEOBOARD_INSTALL_TEST) { return }
if ($Setup) { Invoke-SetupStep $Setup; return }
if (-not (Test-Admin)) {
    # Asks for permission, then goes on in a new window.
    $arguments = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"")
    if ($Port) { $arguments += '-Port', $Port }
    if ($LicenseKey) { $arguments += '-LicenseKey', "`"$LicenseKey`"" }
    if ($EditKey) { $arguments += '-EditKey', "`"$EditKey`"" }
    Start-Process powershell.exe -Verb RunAs -ArgumentList $arguments
    return
}
try { Install-Server }
catch { ''; Write-Host "It didn't work: $($_.Exception.Message)" -ForegroundColor Red; $failed = $true }
''
Read-Host 'Press Enter to close'
if ($failed) { exit 1 }
