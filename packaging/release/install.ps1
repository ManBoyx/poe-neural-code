# Installe Eclipse (terminal) sous Windows depuis https://github.com/ManBoyx/eclipse-releases, sans droits administrateur :
#   irm https://github.com/ManBoyx/eclipse-releases/releases/latest/download/install.ps1 | iex
# Etapes : telecharge Eclipse et SHA256SUMS -> verifie l'empreinte SHA-256 -> verifie que le programme demarre -> installe
# dans %LOCALAPPDATA%\Programs\Eclipse, ajoute au PATH de l'utilisateur. Rien n'est execute avant la verification.
# Fichier en ASCII pur : Windows PowerShell 5.1 lit mal les accents d'un script telecharge ($e sert aux messages).
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  $e = [char]0xE9
  $file = 'eclipse-cli_windows-x86_64.exe'
  $base = if ($env:ECLIPSE_BASE_URL) { $env:ECLIPSE_BASE_URL } else { 'https://github.com/ManBoyx/eclipse-releases/releases/latest/download' }  # surcharge reservee aux tests
  function Say($text) { Write-Host "> $text" }

  if (-not [Environment]::Is64BitOperatingSystem) { throw 'Eclipse demande un Windows 64 bits.' }
  $dir = Join-Path $env:LOCALAPPDATA 'Programs\Eclipse'
  $dest = Join-Path $dir 'Eclipse.exe'
  $old = Join-Path $dir 'Eclipse.ancien.exe'
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $new = Join-Path $dir ('Eclipse.nouveau-' + [guid]::NewGuid().ToString('N') + '.exe')
  try {
    Say "T${e}l${e}chargement de $file"
    Invoke-WebRequest -UseBasicParsing -Uri "$base/$file" -OutFile $new
    $sums = (Invoke-WebRequest -UseBasicParsing -Uri "$base/SHA256SUMS").Content
    if ($sums -is [byte[]]) { $sums = [Text.Encoding]::UTF8.GetString($sums) }

    Say "V${e}rification de l'empreinte SHA-256"
    $line = @($sums -split "`r?`n" | Where-Object { $_ -match ('^[0-9a-f]{64}  ' + [regex]::Escape($file) + '$') })
    if ($line.Count -ne 1) { throw "empreinte de $file absente de SHA256SUMS : installation annul${e}e." }
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $new).Hash -ne $line[0].Substring(0, 64)) { throw "empreinte SHA-256 diff${e}rente : installation annul${e}e." }

    $version = (& $new --version | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or -not $version.StartsWith('Eclipse ')) { throw "le nouvel ex${e}cutable ne d${e}marre pas sur cet ordinateur : rien n'a ${e}t${e} remplac${e}." }

    # un .exe en cours d'utilisation ne peut pas etre efface, mais il peut etre renomme : Eclipse peut rester ouvert
    if (Test-Path -LiteralPath $dest) {
      if (Test-Path -LiteralPath $old) { Remove-Item -Force -LiteralPath $old }
      Move-Item -LiteralPath $dest -Destination $old
      Say "Version pr${e}c${e}dente gard${e}e : $old"
    }
    try { Move-Item -LiteralPath $new -Destination $dest }
    catch { if (Test-Path -LiteralPath $old) { Move-Item -LiteralPath $old -Destination $dest }; throw }
  } finally {
    if (Test-Path -LiteralPath $new) { Remove-Item -Force -LiteralPath $new }
  }

  # PATH de l'utilisateur, lu et ecrit sans remplacer les variables qu'il contient (%USERPROFILE%...)
  $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
  $path = [string]$key.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
  if (($path -split ';') -notcontains $dir) {
    $key.SetValue('Path', (@($path.TrimEnd(';'), $dir) | Where-Object { $_ }) -join ';', 'ExpandString')
    [Environment]::SetEnvironmentVariable('ECLIPSE_INSTALL', $null, 'User')  # previent les programmes ouverts du changement
    Say "Dossier ajout${e} au PATH : ouvrez un nouveau terminal pour utiliser la commande Eclipse"
  }
  $key.Close()
  if (($env:Path -split ';') -notcontains $dir) { $env:Path = "$env:Path;$dir" }

  Say "Install${e} : $dest ($version)"
  if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Say "Conseil : installez Git (winget install Git.Git) pour /undo et /diff." }
  Say "Termin${e}. Dans le dossier de votre projet, lancez : Eclipse"
}
