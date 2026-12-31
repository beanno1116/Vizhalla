# What the installers, the uninstaller and the details window share.
$name = 'GldsVideoBoardServer'
$title = 'GLDS Video Board Server'
$account = "NT SERVICE\$name"
$registry = "HKLM:\SYSTEM\CurrentControlSet\Services\$name"
$defaultFolder = Join-Path $env:ProgramFiles 'GLDS\VideoBoardServer'
$defaultData = Join-Path $env:ProgramData 'GLDS\VideoBoard\Server'
$detailsName = 'Video Board details.txt'

# The same as in src/VideoBoard.Server/LicenseServer.cs. A test makes sure of that.
$licenseServer = 'https://license.gldstools.com/license'
$screensKey = 'boardly.screens.max'

# The license key that the board server uses, or nothing if it has none.
function Get-LicenseKey([string]$data) {
    try { ([IO.File]::ReadAllText((Join-Path $data 'license.json')) | ConvertFrom-Json).key } catch { }
}

# Asks the license server about a key, before anything is installed. Stops if the key isn't valid.
# Returns $true if it is, and $false if the license server can't be reached. The board server then checks it later.
function Test-License([string]$key) {
    if ($key -notmatch '^[A-Za-z0-9-]{8,100}$') { throw 'A license key has only letters, digits and hyphens. Copy it as you got it from GLDS.' }
    try {
        # Older versions of Windows don't use this by themselves.
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
        $answer = Invoke-WebRequest "${licenseServer}?licenseKey=$key&type=app" -UseBasicParsing -TimeoutSec 15
        $reply = $answer.Content | ConvertFrom-Json
    }
    catch {
        if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 400) { throw "The license server doesn't know this license key. Check it, or contact GLDS." }
        return $false
    }
    # Something else answered, such as the sign-in page of a guest network. Or the license server couldn't look it up, which says nothing about the key.
    $license = $reply.data
    if ($reply.success -ne $true -or $license.licenseKey -ne $key) { return $false }
    if ($license.isActive -ne $true) { throw 'This license is turned off, or it has ended. Contact GLDS.' }
    if ($license.plan.isActive -ne $true) { throw "The plan of this license isn't active. Contact GLDS." }
    $screens = ($license.values | Where-Object { $_.entitlementKey -eq $screensKey } | Select-Object -First 1).value
    if ("$screens" -notmatch '^\d+$') { throw "This license doesn't say how many screens it has. Contact GLDS." }
    $true
}

function Test-Admin { ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) }

# The command that the service runs also says where everything is.
function Get-ServiceCommand([string]$folder, [int]$port, [string]$data) {
    $command = "`"$(Join-Path $folder 'app\VideoBoard.Server.exe')`" --Urls=http://0.0.0.0:$port"
    if ($data -and $data -ne $defaultData) { $command += " `"--Board:DataDirectory=$data`"" }
    $command
}

# The board server on this computer as { Folder, Port, Data }, or nothing if there is none.
function Get-Board {
    if (-not (Get-Service $name -ErrorAction SilentlyContinue)) { return }
    $command = (Get-ItemProperty $registry).ImagePath
    $board = @{ Folder = $defaultFolder; Port = 5200; Data = $defaultData }
    if ($command -match '^"(.+?)\\app\\VideoBoard\.Server\.exe"') { $board.Folder = $Matches[1] }
    if ($command -match '--Urls=http://0\.0\.0\.0:(\d+)') { $board.Port = [int]$Matches[1] }
    if ($command -match '"--Board:DataDirectory=([^"]+)"') { $board.Data = $Matches[1] }
    [pscustomobject]$board
}

# This computer's addresses on the store network as { Address, Mac }. Virtual networks have no way out, so they're left out.
function Get-StoreAddress {
    $all = @(Get-NetIPConfiguration | Where-Object { $_.IPv4Address })
    $connected = @($all | Where-Object { $_.IPv4DefaultGateway })
    if (-not $connected) { $connected = $all }
    foreach ($network in $connected) {
        foreach ($address in $network.IPv4Address) {
            if ($address.IPAddress -notmatch '^(127|169\.254)\.') { [pscustomobject]@{ Address = $address.IPAddress; Mac = $network.NetAdapter.MacAddress } }
        }
    }
}

# Everything someone needs to know later, as lines of text.
function Get-Details($board) {
    $addresses = @(Get-StoreAddress)
    $port = $board.Port
    'GLDS VIDEO BOARD SERVER'
    "Computer:  $env:COMPUTERNAME"
    "Version:   $((Get-Item (Join-Path $board.Folder 'app\VideoBoard.Server.exe')).VersionInfo.ProductVersion)"
    "Date:      $(Get-Date -Format 'yyyy-MM-dd HH:mm')"
    ''
    'THE EDITOR'
    "On this computer:      http://localhost:$port"
    foreach ($a in $addresses) { "On other computers:    http://$($a.Address):$port" }
    "Edit key:              $([IO.File]::ReadAllText((Join-Path $board.Data 'edit-key.txt')).Trim())"
    'Anyone with the edit key can change the screens, so keep this page private.'
    ''
    'THE SCREENS'
    if ($addresses) { foreach ($a in $addresses) { "Server address for each player:  http://$($a.Address):$port" } }
    else { 'This computer has no network connection yet. Connect it, then open Video Board Details from the Start menu.' }
    ''
    if ($addresses) {
        'THE ROUTER'
        'Reserve this address in the store''s router, so the screens can always find this computer:'
        foreach ($a in $addresses) { "$($a.Address)  for  $($a.Mac)" }
        ''
    }
    'FOLDERS'
    "Program:                     $($board.Folder)"
    "Decks, pictures and videos:  $($board.Data)"
}
