# Makes what to bring to a store, in the dist folder. Needs the .NET 10 SDK and internet access, and Inno Setup for the setup program.
#   powershell -ExecutionPolicy Bypass -File install\build.ps1
param([ValidateSet('All', 'Server', 'Player', 'Pi')][string]$Only = 'All')
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$dist = Join-Path $root 'dist'
# The same number that the programs get.
$version = ([xml][IO.File]::ReadAllText((Join-Path $root 'Directory.Build.props'))).SelectSingleNode('//Version').InnerText

function Publish($project, $runtime, $target) {
    # Self-contained: the computers in the store don't need .NET.
    dotnet publish (Join-Path $root "src/$project/$project.csproj") -c Release -r $runtime --self-contained -o (Join-Path $target 'app') --nologo -v quiet
    if ($LASTEXITCODE -ne 0) { throw "Building $project failed." }
}
# Inno Setup makes the setup program. It can be installed for everyone or for one person.
function Find-InnoSetup {
    foreach ($place in $env:ProgramFiles, ${env:ProgramFiles(x86)}, "$env:LOCALAPPDATA\Programs") {
        foreach ($version in 7, 6) {
            $file = "$place\Inno Setup $version\ISCC.exe"
            if (Test-Path $file) { return $file }
        }
    }
}
function New-SetupProgram($name) {
    $compiler = Find-InnoSetup
    if (-not $compiler) { Write-Warning "dist\${name}Setup.exe was not made, because Inno Setup is not on this computer. Install it once with: winget install JRSoftware.InnoSetup"; return }
    & $compiler /Qp "/DAppVersion=$version" (Join-Path $PSScriptRoot "setup\$name.iss")
    if ($LASTEXITCODE -ne 0) { throw 'Making the setup program failed.' }
    "Made dist\${name}Setup.exe, version $version."
}
function New-Folder($name) {
    $folder = Join-Path $dist $name
    if (Test-Path $folder) { Remove-Item $folder -Recurse -Force }
    New-Item $folder -ItemType Directory -Force | Out-Null
    $folder
}

if ($Only -in 'All', 'Server') {
    $server = New-Folder 'VideoBoardServer'
    Publish 'VideoBoard.Server' 'win-x64' $server
    Copy-Item (Join-Path $PSScriptRoot 'server/*') $server
    Compress-Archive (Join-Path $server '*') (Join-Path $dist 'VideoBoardServer.zip') -Force
    'Made dist\VideoBoardServer.zip, to install the board server from a command window.'

    New-SetupProgram 'VideoBoardServer'
}
if ($Only -in 'All', 'Player') {
    Publish 'VideoBoard.Player' 'win-x64' (New-Folder 'VideoBoardPlayer')
    New-SetupProgram 'VideoBoardPlayer'
}
if ($Only -in 'All', 'Pi') {
    $pi = New-Folder 'videoboard-player'
    Publish 'VideoBoard.Player' 'linux-arm64' $pi
    foreach ($file in Get-ChildItem (Join-Path $PSScriptRoot 'pi') -File) {
        # Git may have given these Windows line endings, which Linux can't run.
        $text = [IO.File]::ReadAllText($file.FullName).Replace("`r`n", "`n")
        [IO.File]::WriteAllText((Join-Path $pi $file.Name), $text)
    }
    tar -czf (Join-Path $dist 'videoboard-player-pi.tar.gz') -C $dist 'videoboard-player'
    if ($LASTEXITCODE -ne 0) { throw 'Packing the player failed.' }
    'Made dist\videoboard-player-pi.tar.gz for the Raspberry Pis.'
}
