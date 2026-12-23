# Eclipse 5 sous Windows

Règle du projet : **toute version Linux a son `.exe`**, pour le terminal comme pour l'application de bureau.
Windows 10 (1809 ou plus récent) ou Windows 11, 64 bits.

## Les fichiers
| Partie | Linux | Windows |
|---|---|---|
| Terminal | `eclipse-cli_linux-x86_64.tar.gz` | `eclipse-cli_windows-x86_64.exe` (un seul fichier, rien à installer à côté) |
| Bureau | `Eclipse_amd64.AppImage`, `.deb`, `Eclipse_x86_64.rpm` | `Eclipse_x64-setup.exe`, `Eclipse_x64.msi`, `Eclipse_x64_portable.zip` |
| Installateur en une ligne | `install.sh` | `install.ps1` |

## Installer le terminal
Dans PowerShell, sans droits administrateur :
```powershell
irm https://github.com/ManBoyx/eclipse-releases/releases/latest/download/install.ps1 | iex
```
Le script contrôle l'empreinte SHA-256, vérifie que le programme démarre, l'installe dans `%LOCALAPPDATA%\Programs\Eclipse` et l'ajoute au
PATH. La même commande met Eclipse à jour ; la version précédente reste dans `Eclipse.ancien.exe`.

Un `.exe` téléchargé avec un navigateur déclenche l'avertissement SmartScreen, car les fichiers ne sont pas signés :
« Informations complémentaires », puis « Exécuter quand même ».

Conseillé : [Git](https://git-scm.com) (`winget install Git.Git`) pour `/undo` et `/diff`, et Windows Terminal pour l'affichage.

## Ce qui change par rapport à Linux
| Sujet | Sous Windows |
|---|---|
| Clés d'API | Gestionnaire d'identification de Windows, jamais en clair |
| Commandes des modèles | PowerShell 7 s'il est installé, sinon Windows PowerShell 5.1 ; le modèle est prévenu de la syntaxe |
| Sandbox | **aucune** : une commande acceptée a les mêmes droits que toi. Chaque commande est confirmée avant d'être lancée ; « toujours pour cette session » ne vaut que pour la même commande exacte |
| Bypass | indisponible, puisque rien n'enferme les commandes |
| Fichiers d'Eclipse | les outils d'Eclipse refusent d'y écrire, mais une commande ou un agent que tu as accepté le pourrait |
| Droits administrateur | `runas` et `sudo` refusés aux modèles, comme `sudo` sous Linux |
| Agents installés par npm | lancés directement avec Node, sans passer par `cmd.exe` |
| Dictée (`/voice`) | pas encore disponible |
| Arrêt d'une commande | avec tout ce qu'elle a lancé. Exception rare : un programme lancé dans les tout premiers instants d'une commande déjà terminée peut continuer |
| Données | `%APPDATA%\poe-neural-code` ; dossier `data` à côté du programme pour la version portable |

## Vérifié automatiquement sur un vrai Windows, à chaque compilation
- Types et tests du moteur : PowerShell et accents, arrêt d'une commande avec ses enfants, lanceurs npm avec texte piégé, coffre des clés,
  dossiers protégés.
- `Eclipse.exe` : l'accueil s'affiche dans un terminal et le programme reste ouvert.
- `install.ps1` : installation avec PowerShell 5.1, mise à jour avec PowerShell 7, refus d'un fichier modifié.
- Bureau : installation silencieuse, fenêtre ouverte, moteur démarré, plus aucun processus après la fermeture.

## À essayer à la main (non couvert par les essais automatiques)
1. Terminal : `/provider`, une clé d'API par `/connect`, puis une demande qui crée un fichier avec des accents.
2. Claude Code et Codex installés sur la machine : trouvés par `/detect`, une réponse chacun, puis `/cg`.
3. Clavier AZERTY : `@`, `#`, `{`, `}`, `[`, `]`, `\`, `|`, `~` ; `Maj+Entrée`, collage, sélection à la souris.
4. Bureau : écran à 125 % et 150 %, thème clair et sombre, icônes, image glissée dans la fenêtre.
5. MSI et version portable : installation, désinstallation, dossier `data`.
