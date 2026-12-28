# Adds the animated sample menu to the editor's deck list. Nothing is deployed.
param(
    [string]$Server = "http://localhost:5200",
    [string]$EditKey = "demo"
)
$ErrorActionPreference = "Stop"
$body = [IO.File]::ReadAllBytes((Join-Path $PSScriptRoot "grill-animated.json"))
Invoke-RestMethod "$Server/api/decks/grill-animated" -Method Put -Headers @{ "X-Edit-Key" = $EditKey } -ContentType "application/json" -Body $body | Out-Null
"Added. Refresh the editor and pick 'Grill menu, animated' from the list."
