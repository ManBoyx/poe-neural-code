# Essai de l'application de bureau (CI Windows) : installation silencieuse, lancement, moteur démarré, arrêt sans reste.
param([Parameter(Mandatory = $true)][string]$Setup)
$ErrorActionPreference = "Stop"
Start-Process (Resolve-Path $Setup) -ArgumentList "/S" -Wait
$dir = Join-Path $env:LOCALAPPDATA "Eclipse"
$exe = Join-Path $dir "eclipse-terminal.exe"
foreach ($f in $exe, (Join-Path $dir "engine\eclipse-engine.exe")) { if (-not (Test-Path $f)) { throw "absent après installation : $f" } }

$app = Start-Process $exe -PassThru
foreach ($i in 1..60) { Start-Sleep 1; if ($app.HasExited -or (Get-Process eclipse-engine -ErrorAction SilentlyContinue)) { break } }
Start-Sleep 5
if ($app.HasExited) { throw "l'application s'est arrêtée (code $($app.ExitCode))" }
if (-not (Get-Process eclipse-engine -ErrorAction SilentlyContinue)) { throw "le moteur n'a pas démarré" }
$app.Refresh()
if ($app.MainWindowTitle -notlike "*Eclipse*") { throw "fenêtre absente (titre : '$($app.MainWindowTitle)')" }

$app.CloseMainWindow() | Out-Null
foreach ($i in 1..15) { Start-Sleep 1; if ($app.HasExited -and -not (Get-Process eclipse-engine -ErrorAction SilentlyContinue)) { break } }
if (-not $app.HasExited) { throw "l'application ne se ferme pas" }
if (Get-Process eclipse-engine -ErrorAction SilentlyContinue) { throw "le moteur survit à l'application" }
Write-Host "application de bureau : installation, fenêtre, moteur et arrêt vérifiés"
exit 0
