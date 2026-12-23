# Essai de install.ps1 (CI Windows) : un petit serveur local remplace la page des versions. Installe avec Windows
# PowerShell 5.1, met à jour avec PowerShell 7, puis vérifie le refus d'un fichier modifié. Modifie le PATH de la machine de CI.
$ErrorActionPreference = "Stop"
$files = Resolve-Path build/cli-ts/release
$served = Join-Path $env:RUNNER_TEMP "publication"
Copy-Item -Recurse $files $served
$server = Start-Process python -ArgumentList "-m", "http.server", "8099", "--bind", "127.0.0.1", "--directory", $served -PassThru -WindowStyle Hidden
$env:ECLIPSE_BASE_URL = "http://127.0.0.1:8099"
$run = 'irm "$env:ECLIPSE_BASE_URL/install.ps1" | iex'
$dir = Join-Path $env:LOCALAPPDATA "Programs\Eclipse"
try {
  Start-Sleep 2
  powershell -NoProfile -ExecutionPolicy Bypass -Command $run
  if ($LASTEXITCODE -ne 0) { throw "installation en échec (PowerShell 5.1)" }
  if (-not (& "$dir\Eclipse.exe" --version).StartsWith("Eclipse ")) { throw "programme installé inutilisable" }
  $path = (Get-Item HKCU:\Environment).GetValue("Path", "", "DoNotExpandEnvironmentNames")
  if (($path -split ";") -notcontains $dir) { throw "dossier absent du PATH" }

  pwsh -NoProfile -Command $run
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path "$dir\Eclipse.ancien.exe")) { throw "mise à jour en échec, ou version précédente perdue" }
  $path = (Get-Item HKCU:\Environment).GetValue("Path", "", "DoNotExpandEnvironmentNames")
  if (@(($path -split ";") -eq $dir).Count -ne 1) { throw "dossier ajouté plusieurs fois au PATH" }

  $before = (Get-FileHash "$dir\Eclipse.exe").Hash
  Add-Content -Path (Join-Path $served "eclipse-cli_windows-x86_64.exe") -Value "modifie"
  pwsh -NoProfile -Command $run 2>&1 | Out-Null
  if ($LASTEXITCODE -eq 0) { throw "un fichier modifié a été accepté" }
  if ((Get-FileHash "$dir\Eclipse.exe").Hash -ne $before) { throw "un fichier refusé a remplacé Eclipse" }
  if (Get-ChildItem $dir -Filter "Eclipse.nouveau-*") { throw "fichier temporaire oublié" }
  Write-Host "install.ps1 : installation, mise à jour et refus vérifiés"
} finally { Stop-Process -Id $server.Id -Force }
exit 0
