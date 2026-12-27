<p align="center">
  <img src="images/banniere.png" alt="Eclipse : plusieurs IA de code, une seule interface. Linux, Windows, open source." width="100%">
</p>

<p align="center">
  <a href="https://github.com/ManBoyx/eclipse-releases/releases/latest"><img src="https://img.shields.io/github/v/release/ManBoyx/eclipse-releases?label=version&color=ff4f5e&labelColor=0c1015" alt="Dernière version"></a>
  <img src="https://img.shields.io/badge/open_source-GPL_3-f3efe6?labelColor=0c1015" alt="Open source, licence GPL 3">
  <img src="https://img.shields.io/badge/Linux_%C2%B7_Windows-64_bits-f3efe6?labelColor=0c1015" alt="Linux et Windows, 64 bits">
</p>

**Eclipse est un agent de programmation open source**, dans le terminal ou en application de bureau : Claude Code, Codex, OpenCode, Gemini CLI et les
fournisseurs par clé d'API (Poe, OpenRouter, OpenAI…) dans une seule interface.

Ici, tu télécharges Eclipse. **Le code source est dans [poe-neural-code](https://github.com/ManBoyx/poe-neural-code).**

<picture>
  <source media="(prefers-color-scheme: light)" srcset="images/bureau-clair.png">
  <img src="images/bureau-sombre.png" alt="Application de bureau : Eclipse montre les lignes retirées et ajoutées, et demande l'accord avant de modifier le fichier">
</picture>

## Installation

### Linux (x86-64) : le CLI, version 5
En une ligne, sans droits administrateur :
```sh
curl -fsSL https://github.com/ManBoyx/eclipse-releases/releases/latest/download/install.sh | sh
```
Puis lancez `Eclipse` dans le dossier de votre projet. À la première ouverture, choisissez votre fournisseur
(`/provider`) ; `/help` liste toutes les commandes.

Le script est court ; lisez-le avant de l'exécuter :
[install.sh](https://github.com/ManBoyx/eclipse-releases/releases/latest/download/install.sh). Dans l'ordre, il :
1. télécharge l'archive et `SHA256SUMS` ;
2. contrôle l'empreinte SHA-256 de l'archive (rien n'est exécuté avant) ;
3. vérifie que le nouvel exécutable démarre sur votre ordinateur ;
4. l'installe dans `~/.local/bin/Eclipse`, en gardant la version précédente sous `~/.local/bin/Eclipse.ancien`.

Relancez la même commande pour mettre Eclipse à jour.

À la main : téléchargez `eclipse-cli_linux-x86_64.tar.gz`, vérifiez-le (`sha256sum -c --ignore-missing SHA256SUMS`),
décompressez-le et copiez `Eclipse` dans un dossier de votre PATH.

Recommandé :
- `secret-tool` (paquet `libsecret-tools` ou `libsecret`) : vos clés d'API restent dans le trousseau du système, jamais en clair ;
- `bubblewrap` : la sandbox des commandes et la protection des fichiers d'Eclipse ;
- `alsa-utils` : la dictée (`/voice`).

### Windows 10 et 11 (64 bits) : le terminal, version 5
Dans PowerShell, sans droits administrateur :
```powershell
irm https://github.com/ManBoyx/eclipse-releases/releases/latest/download/install.ps1 | iex
```
Ouvrez ensuite un nouveau terminal dans le dossier de votre projet et lancez `Eclipse`. Le script
([install.ps1](https://github.com/ManBoyx/eclipse-releases/releases/latest/download/install.ps1)) suit les mêmes étapes que sous Linux : empreinte
SHA-256 contrôlée avant toute exécution, démarrage vérifié, version précédente gardée (`Eclipse.ancien.exe`). Il installe dans
`%LOCALAPPDATA%\Programs\Eclipse`. Relancez la même commande pour mettre Eclipse à jour.

À la main : téléchargez `eclipse-cli_windows-x86_64.exe` et lancez-le dans un terminal. Il n'est pas signé, SmartScreen avertit donc au
premier lancement (« Informations complémentaires », puis « Exécuter quand même »). Pour le contrôler :
`Get-FileHash eclipse-cli_windows-x86_64.exe`, à comparer avec `SHA256SUMS`.

À savoir : vos clés d'API vont dans le Gestionnaire d'identification de Windows. Il n'y a pas de sandbox sous Windows : les commandes
sont confirmées une par une et tournent avec vos droits. Git est conseillé (`winget install Git.Git`) pour `/undo` et `/diff`.

### Application de bureau, version 5
| Système | Fichiers |
|---|---|
| Linux (x86-64) | [Eclipse_amd64.AppImage](https://github.com/ManBoyx/eclipse-releases/releases/latest/download/Eclipse_amd64.AppImage) (sans installation) · [Eclipse_amd64.deb](https://github.com/ManBoyx/eclipse-releases/releases/latest/download/Eclipse_amd64.deb) (Debian, Ubuntu) · [Eclipse_x86_64.rpm](https://github.com/ManBoyx/eclipse-releases/releases/latest/download/Eclipse_x86_64.rpm) (Fedora, openSUSE) |
| Windows 10 et 11 (64 bits) | [Eclipse_x64-setup.exe](https://github.com/ManBoyx/eclipse-releases/releases/latest/download/Eclipse_x64-setup.exe) (conseillé) · [Eclipse_x64.msi](https://github.com/ManBoyx/eclipse-releases/releases/latest/download/Eclipse_x64.msi) · [Eclipse_x64_portable.zip](https://github.com/ManBoyx/eclipse-releases/releases/latest/download/Eclipse_x64_portable.zip) (sans installation) |

L'AppImage se rend exécutable avant le premier lancement : `chmod +x Eclipse_amd64.AppImage`. Les fichiers Windows ne sont pas signés non plus.
L'application partage ses projets, ses sessions et ses clés avec le terminal (sauf la version portable, qui garde ses données dans son dossier
`data`). Elle ne se met pas encore à jour toute seule : téléchargez la nouvelle
version ici. Les empreintes de tous les fichiers sont dans `SHA256SUMS`.

### macOS, Android
Pas encore publiés pour la version 5. Ils arriveront sur cette même page.

## Licence
Copyright (c) 2026 ManBoyx. Eclipse est un logiciel libre sous [licence publique générale GNU, version 3](LICENSE) (GPL-3.0-only) : vous pouvez l'utiliser,
l'étudier, le modifier et le redistribuer. Si vous distribuez une version modifiée, son code doit être publié sous la même licence. Il est fourni sans garantie.

Code source : [poe-neural-code](https://github.com/ManBoyx/poe-neural-code). Failles de sécurité : [SECURITY.md](SECURITY.md).

<sub>Captures : la vraie application, avec des réponses d'IA écrites pour la démonstration.</sub>
