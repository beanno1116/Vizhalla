# Makes the two packages to bring to a store, in the dist folder. Needs the .NET 10 SDK and internet access.
#   powershell -ExecutionPolicy Bypass -File install\build.ps1
param([ValidateSet('All', 'Server', 'Pi')][string]$Only = 'All')
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$dist = Join-Path $root 'dist'

function Publish($project, $runtime, $target) {
    # Self-contained: the computers in the store don't need .NET.
    dotnet publish (Join-Path $root "src/$project/$project.csproj") -c Release -r $runtime --self-contained -o (Join-Path $target 'app') --nologo -v quiet
    if ($LASTEXITCODE -ne 0) { throw "Building $project failed." }
}
function New-Folder($name) {
    $folder = Join-Path $dist $name
    if (Test-Path $folder) { Remove-Item $folder -Recurse -Force }
    New-Item $folder -ItemType Directory -Force | Out-Null
    $folder
}

if ($Only -ne 'Pi') {
    $server = New-Folder 'VideoBoardServer'
    Publish 'VideoBoard.Server' 'win-x64' $server
    Copy-Item (Join-Path $PSScriptRoot 'server/*') $server
    Compress-Archive (Join-Path $server '*') (Join-Path $dist 'VideoBoardServer.zip') -Force
    'Made dist\VideoBoardServer.zip for the board server.'
}
if ($Only -ne 'Server') {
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
