# Puts a different sample on two screens, "front" and "deli". The board server must be running.
# To use your own food photo: two-screens.ps1 -Photo C:\Pictures\burger.png
param(
    [string]$Server = "http://localhost:5200",
    [string]$EditKey = "demo",
    [string]$Photo
)
$ErrorActionPreference = "Stop"
$headers = @{ "X-Edit-Key" = $EditKey }

function Send($method, $path, $json) {
    # Send bytes, because Windows PowerShell would otherwise garble characters outside plain English.
    $body = [Text.Encoding]::UTF8.GetBytes($json)
    Invoke-RestMethod "$Server/api/$path" -Method $method -Headers $headers -ContentType "application/json" -Body $body
}

$menu = [IO.File]::ReadAllText((Join-Path $PSScriptRoot "grill-menu.json")) | ConvertFrom-Json
if ($Photo) {
    $file = (Resolve-Path $Photo).Path
    $upload = Invoke-RestMethod "$Server/api/media" -Method Post -Headers $headers -ContentType "application/octet-stream" -InFile $file
    $slide = $menu.slides[0]
    $slide.elements = @($slide.elements | Where-Object { $_.id -notin "photo", "photo-note" })
    $slide.elements += [pscustomobject]@{ id = "photo"; type = "image"; x = 3; y = 75; w = 35; h = 24; mediaId = $upload.id; fit = "contain" }
}

Send Put "decks/grill-menu" ($menu | ConvertTo-Json -Depth 20) | Out-Null
Send Put "decks/deli" ([IO.File]::ReadAllText((Join-Path $PSScriptRoot "deli.json"))) | Out-Null
Send Put "screens/front" '{"name":"Front counter","deckId":"grill-menu"}' | Out-Null
Send Put "screens/deli" '{"name":"Deli","deckId":"deli"}' | Out-Null
Send Post "deploy" '{"screens":["front","deli"]}' | Format-Table screenId, version
