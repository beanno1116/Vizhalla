# The steps of the player's setup program (setup/VideoBoardPlayer.iss), which asks the questions and copies the files.
# What was chosen is in settings.txt in the Setup folder, and the outcome goes to result.txt, both as "name=value" lines.
param([string]$Setup)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'common.ps1')

# "192.168.1.20" is enough to type.
function Get-ServerAddress([string]$typed) {
    $server = $typed.Trim().TrimEnd('/')
    if ($server -notmatch '^https?://') { $server = "http://$server" }
    if ($server -match '^http://[^/:]+$') { $server = "${server}:5200" }
    if ($server -notmatch '^https?://[A-Za-z0-9.-]+(:\d{1,5})?$') { throw "'$typed' isn't an address. Type one like 192.168.1.20" }
    $server
}

# The screens of that board server, as id and name. Nothing for a server from before it could list them.
function Get-Screen([string]$server) {
    try { $response = Invoke-WebRequest "$server/api/screen-list" -UseBasicParsing -TimeoutSec 10 }
    catch {
        # Any answer at all means that something is there.
        if ($_.Exception.Response) {
            try { $page = (Invoke-WebRequest "$server/" -UseBasicParsing -TimeoutSec 10).Content } catch { $page = '' }
            if ($page -match 'editor\.js') { return }
            throw "There is something at $server, but it isn't a board server."
        }
        throw "There is no answer from $server. Check the address, that the server is on, and that this computer is on the store's own network."
    }
    try { $screens = $response.Content | ConvertFrom-Json } catch { throw "There is something at $server, but it isn't a board server." }
    foreach ($screen in $screens | Where-Object { $_.id }) { [pscustomobject]@{ Id = $screen.id; Name = ("$($screen.name)" -replace '[\s|]+', ' ').Trim() } }
}

function Stop-Player {
    $service = Get-Service $name -ErrorAction SilentlyContinue
    if (-not $service) { return }
    Stop-Service $name
    $service.WaitForStatus('Stopped', [TimeSpan]::FromSeconds(30))
}

# The page is only for this computer, so nobody has to choose a port. It keeps the one it had if that's still free.
function Get-FreePort {
    $ports = 5210..5230
    if ((Get-ItemProperty $registry -ErrorAction SilentlyContinue).ImagePath -match '--Urls=http://localhost:(\d+)') { $ports = @([int]$Matches[1]) + $ports }
    foreach ($port in $ports) { if (-not (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)) { return $port } }
    throw 'The ports 5210 to 5230 of this computer are all in use.'
}

function Set-Player([string]$folder, [string]$server, [string]$screen, [int]$port) {
    # Downloaded files can be marked as unsafe, which would stop the service from starting.
    Get-ChildItem $folder -Recurse -File | Unblock-File

    $command = "`"$(Join-Path $folder 'app\VideoBoard.Player.exe')`" --Urls=http://localhost:$port --Player:ServerUrl=$server --Player:ScreenId=$screen"
    if (Get-Service $name -ErrorAction SilentlyContinue) { Set-ItemProperty $registry -Name ImagePath -Value $command }
    else { New-Service $name -BinaryPathName $command -DisplayName $title -Description 'Gets the slides for this screen from the board server.' -StartupType Automatic | Out-Null }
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
    Invoke-Tool 'icacls.exe' @($data, '/inheritance:r', '/grant:r', '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F', "${account}:(OI)(CI)F")
    if (Get-ChildItem $data) { Invoke-Tool 'icacls.exe' @("$data\*", '/reset', '/T', '/C', '/Q') }

    Start-Service $name
    $ready = $false
    for ($i = 0; $i -lt 60 -and -not $ready; $i++) {
        try { $ready = (Invoke-WebRequest "http://localhost:$port/" -UseBasicParsing -TimeoutSec 5).StatusCode -eq 200 } catch { Start-Sleep -Milliseconds 500 }
    }
    if (-not $ready) { throw "The player was installed but doesn't answer. Look in Event Viewer, under Windows Logs, Application, for '$title'." }
}

function New-Password {
    $bytes = New-Object byte[] 24
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    $random.GetBytes($bytes)
    $random.Dispose()
    # The end is there for computers that ask for every kind of character.
    [Convert]::ToBase64String($bytes) + 'aA1!'
}

# Makes this a computer for the TV alone: it signs in by itself, shows the slides and never sleeps.
function Set-Screen([string]$folder) {
    $user = Get-Person
    $password = New-Password
    $secret = ConvertTo-SecureString $password -AsPlainText -Force
    if ($user) { Set-LocalUser $person -Password $secret; Enable-LocalUser $person }
    else {
        New-LocalUser $person -Password $secret -FullName 'Video Board' -Description $personNote -PasswordNeverExpires -UserMayNotChangePassword | Out-Null
        # An ordinary user, in any language of Windows.
        Add-LocalGroupMember -SID 'S-1-5-32-545' -Member $person
    }
    Set-SignInPassword $password
    Set-ItemProperty $winlogon -Name AutoAdminLogon -Value '1'
    Set-ItemProperty $winlogon -Name DefaultUserName -Value $person
    Set-ItemProperty $winlogon -Name DefaultDomainName -Value $env:COMPUTERNAME
    # An older automatic sign-in may have left these. They would go before the password that Windows keeps.
    Remove-ItemProperty $winlogon -Name DefaultPassword, AutoLogonCount -ErrorAction SilentlyContinue
    foreach ($policy in $policies) {
        if (-not (Test-Path $policy.Path)) { New-Item $policy.Path -Force | Out-Null }
        New-ItemProperty $policy.Path -Name $policy.Name -Value $policy.Value -PropertyType DWord -Force | Out-Null
    }

    $run = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$(Join-Path $folder 'screen.ps1')`" -KeepOpen"
    $when = New-ScheduledTaskTrigger -AtLogOn -User "$env:COMPUTERNAME\$person"
    $who = New-ScheduledTaskPrincipal -UserId "$env:COMPUTERNAME\$person" -LogonType Interactive
    $how = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
    Register-ScheduledTask -TaskName $task -Action $run -Trigger $when -Principal $who -Settings $how -Force | Out-Null

    foreach ($setting in 'monitor-timeout-ac', 'monitor-timeout-dc', 'standby-timeout-ac', 'standby-timeout-dc', 'hibernate-timeout-ac', 'hibernate-timeout-dc') { powercfg.exe /change $setting 0 | Out-Null }
}

# What to look at when Windows shows something before it signs in.
function Get-SignInWarning {
    $system = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System' -ErrorAction SilentlyContinue
    if ("$($system.legalnoticecaption)$($system.legalnoticetext)".Trim()) { 'This computer shows a notice before signing in, so someone has to press OK after each start. Ask whoever manages the computer to turn that off.' }
}

function Get-Status([string]$server, [string]$screen) {
    try { Invoke-WebRequest "$server/api/screens/$screen/release" -UseBasicParsing -TimeoutSec 10 | Out-Null; 'The board server has slides for this screen.' }
    catch {
        if ($_.Exception.Response) { 'The board server has no slides for this screen yet. In the editor press Deploy, choose a deck for it and deploy.' }
        else { "There is no answer from the board server right now. The player keeps trying." }
    }
}

function Invoke-SetupStep([string]$exchange) {
    $settings = @{}
    foreach ($line in [IO.File]::ReadAllLines((Join-Path $exchange 'settings.txt'))) { $key, $value = $line -split '=', 2; $settings[$key] = $value }
    $result = @()
    try {
        switch ($settings.Step) {
            'Server' {
                $server = Get-ServerAddress $settings.Server
                # Also when it doesn't answer, because someone can go on anyway.
                $result += "Server=$server"
                foreach ($screen in Get-Screen $server) { $result += "Screen=$($screen.Id)|$($screen.Name)" }
            }
            'Stop' { Stop-Player }
            'Start' {
                # When trying again, it may already be running.
                Stop-Player
                $port = Get-FreePort
                Set-Player $settings.Folder $settings.Server $settings.Screen $port
                if ($settings.OnlyScreen -eq '1') { Set-Screen $settings.Folder; $result += "Warning=$(Get-SignInWarning)" } else { Remove-Screen }
                $result += "Status=$(Get-Status $settings.Server $settings.Screen)"
            }
            default { throw "There is no step '$($settings.Step)'." }
        }
        $result += 'Ok=1'
    }
    catch { $result += "Error=$($_.Exception.Message -replace '\s+', ' ')" }
    [IO.File]::WriteAllLines((Join-Path $exchange 'result.txt'), [string[]]$result, [Text.Encoding]::UTF8)
}

if ($Setup) { Invoke-SetupStep $Setup }
