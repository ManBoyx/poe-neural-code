<p align="center">
  <img src="docs/images/banniere.png" alt="Eclipse : plusieurs IA de code, une seule interface. Linux, Windows, open source." width="100%">
</p>

<p align="center">
  <a href="https://github.com/ManBoyx/eclipse-releases/releases/latest"><img src="https://img.shields.io/github/v/release/ManBoyx/eclipse-releases?label=version&color=ff4f5e&labelColor=0c1015" alt="Dernière version"></a>
  <img src="https://img.shields.io/badge/open_source-GPL_3-f3efe6?labelColor=0c1015" alt="Open source, licence GPL 3">
  <img src="https://img.shields.io/badge/Linux_%C2%B7_Windows-64_bits-f3efe6?labelColor=0c1015" alt="Linux et Windows, 64 bits">
</p>

**Eclipse est un agent de programmation open source**, dans le terminal ou en application de bureau. Tu y branches Claude Code, Codex,
une clé d'API ou un modèle qui tourne chez toi. Il garde la mémoire de chaque projet, compte tes tokens et, par défaut, te montre chaque modification avant de la faire.

[Installer](#installation) · [Premiers pas](#premiers-pas) · [Fonctions](#ce-queclipse-sait-faire) · [Sécurité](#sécurité) · [Développer](#développement) · [Journal des versions](CHANGELOG.md)

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/bureau-clair.png">
  <img src="docs/images/bureau-sombre.png" alt="Application de bureau : Eclipse montre les lignes retirées et ajoutées, et demande l'accord avant de modifier le fichier">
</picture>

## Installation
**Linux**, dans un terminal :
```sh
curl -fsSL https://github.com/ManBoyx/eclipse-releases/releases/latest/download/install.sh | sh
```
**Windows 10 et 11**, dans PowerShell :
```powershell
irm https://github.com/ManBoyx/eclipse-releases/releases/latest/download/install.ps1 | iex
```
Sans droits administrateur. L'empreinte SHA-256 est contrôlée avant l'installation, et la même commande sert aux mises à jour.

**Application de bureau**

| Système | Téléchargement |
|---|---|
| Linux | [AppImage](https://github.com/ManBoyx/eclipse-releases/releases/latest/download/Eclipse_amd64.AppImage) · [deb](https://github.com/ManBoyx/eclipse-releases/releases/latest/download/Eclipse_amd64.deb) · [rpm](https://github.com/ManBoyx/eclipse-releases/releases/latest/download/Eclipse_x86_64.rpm) |
| Windows | [Installateur .exe](https://github.com/ManBoyx/eclipse-releases/releases/latest/download/Eclipse_x64-setup.exe) · [MSI](https://github.com/ManBoyx/eclipse-releases/releases/latest/download/Eclipse_x64.msi) · [Portable](https://github.com/ManBoyx/eclipse-releases/releases/latest/download/Eclipse_x64_portable.zip) |

Sous Linux, trois paquets conseillés : `libsecret` (clés d'API dans le trousseau), `bubblewrap` (sandbox) et `alsa-utils` (dictée).
Les fichiers Windows ne sont pas signés : au premier lancement, SmartScreen avertit (« Informations complémentaires », puis « Exécuter quand même »).
L'application de bureau ne se met pas encore à jour toute seule.

## Premiers pas
```sh
Eclipse              # ouvre le dossier courant
Eclipse ~/Projets/x  # ouvre un dossier
```
1. `/provider` choisit un fournisseur ou un agent installé, `/connect` enregistre une clé d'API.
2. `/projet NOM` crée ou reprend un projet : un dossier par projet, dans `~/Projets`.
3. Écris ta demande. `@fichier` joint un fichier, `!commande` lance une commande, `/help` liste tout.

![Eclipse dans le terminal : la correction appliquée, son résumé, le modèle, la consommation et la sandbox active](docs/images/terminal.png)

## Claude Code et Codex, ensemble
Avec `/cg`, les deux agents se partagent la demande : un seul écrit à la fois, l'autre relit, et tu reçois un seul résultat.

![Discussion /cg : Claude Code a fait le travail, Codex l'a relu et approuvé](docs/images/claude-et-codex.png)

## Ce qu'Eclipse sait faire
| Domaine | Détail | Commandes |
|---|---|---|
| Modèles | Tout le catalogue de Poe (images, vidéos et sons compris) et ses bots publics par leur nom, OpenRouter, OpenAI, Anthropic, Gemini, Mistral, Groq… et les serveurs locaux LM Studio et Ollama | `/models` `/effort` `/options` `/free` |
| Agents installés | Claude Code et Codex avec ton abonnement. OpenCode et Gemini CLI en sortie texte simple | `/provider` `/detect` `/agent-path` `/power` |
| Claude Code et Codex ensemble | Un seul écrit à la fois, l'autre relit, un seul résultat | `/cg` |
| Mémoire | Décisions, faits et tâches gardés par projet, avec recherche | `/memory` `/verify` `/compact` |
| Consommation | Tokens mesurés, budgets, limites de 5 heures et de la semaine de Claude Code et Codex | `/usage` `/define-token` `/limit` |
| Retour arrière | Retire le dernier échange et restaure les fichiers depuis le dernier instantané Git, pris quand une réponse modifie le projet. `/redo` rétablit les fichiers, pas la discussion | `/undo` `/redo` `/diff` |
| Extensions | Skills, plugins, modes personnalisés, serveurs MCP | `/skills` `/plugins` `/agents` `/mcp` |
| Confort | Dictée, thèmes, français ou anglais | `/voice` `/themes` `/language` |

Raccourcis : `Échap` interrompt, `Maj+Entrée` va à la ligne, `↑` `↓` rappellent les messages, `Maj+Tab` change de mode, `Ctrl+T` règle l'effort,
`Ctrl+X` puis une lettre lance une commande (`M` modèles, `L` sessions, `N` nouvelle discussion, `U` annuler, `B` barre latérale).

## Sécurité
- **Accord avant d'agir** : par défaut, la commande complète ou le diff s'affiche avant chaque commande et chaque modification. Lire un fichier du projet ne demande rien.
  Tu peux accepter une action pour toute la session, ou changer la règle avec `/permissions`.
- **Sandbox active par défaut, si bubblewrap est installé** : les commandes n'écrivent que dans le projet, les dossiers ajoutés avec `/add-dir`, les caches des outils
  de construction et un `/tmp` privé. Sans bubblewrap, elles ne sont pas enfermées.
- **`sudo` et les autres élévations de droits** sont toujours refusés, avec ou sans bubblewrap.
- **Fichiers d'Eclipse protégés** : ses outils refusent d'y écrire, même en bypass. Avec bubblewrap, les commandes et les agents les voient aussi en lecture seule.
- **Bypass encadré** : mot de passe de l'ordinateur demandé, refusé sans bubblewrap, `/bypass off` l'arrête. Le bypass simple reste enfermé dans le projet.
  Le bypass total (`/bypass all`) lève la sandbox et reste actif aux lancements suivants.
- **Sous Windows** : ni sandbox ni bypass, chaque commande est confirmée et tourne avec tes droits. Voir [docs/WINDOWS.md](docs/WINDOWS.md).
- **Clés jamais en clair** : trousseau du système (Gestionnaire d'identification sous Windows), ou variable d'environnement du fournisseur.
- **Projet sans pouvoir sur Eclipse** : ses fichiers `.env` ne sont pas lus, et ses serveurs MCP attendent `/mcp approuver NOM`.

Pour signaler une faille : [SECURITY.md](SECURITY.md).

## Où en est le projet
| Version | État |
|---|---|
| Terminal, Linux et Windows (`.exe`) | publiée (5.0.4) |
| Application de bureau, Linux et Windows (`.exe`) | publiée (5.0.4) ; pas encore de mise à jour automatique |
| Android | écrite et testée à part (`android/`), pas encore reliée à la version 5 ni publiée |
| macOS | pas encore disponible pour la version 5 |
| Python (0.x à 4.x) | ancienne version, plus publiée : [documentation d'archive](docs/ANCIENNE-VERSION-PYTHON.md) |

## Développement
| Dossier | Contenu |
|---|---|
| `ts/` | moteur et terminal (TypeScript, Bun, OpenTUI, SolidJS) ; `ts/src/server.ts` est le moteur de l'application de bureau |
| `desktop/` | application de bureau (Tauri 2, Preact) |
| `android/` | application Android (Kotlin) |
| `packaging/` | construction et publication : [docs/DISTRIBUTION.md](docs/DISTRIBUTION.md) |
| `tests_e2e/` | essais de l'interface de bureau : navigateur sans fenêtre, vrai moteur, fausse IA |
| `src/`, `tests/` | ancienne version Python |

```sh
# depuis la racine du dépôt, avec Bun 1.4 ou plus
(cd ts && bun install && bun run src/main.tsx)   # lancer depuis le code
(cd ts && bun x tsc --noEmit && bun test)        # types et tests du moteur
packaging/test-ui.sh                             # essais de l'interface de bureau
packaging/cli-ts/package.sh                      # construire l'exécutable du système (Python avec pyte ; Windows : pyte et pywinpty, dans Git Bash)
gh workflow run compiler.yml                     # compiler sur GitHub : Linux et .exe, terminal et bureau
```

Pour proposer un changement : [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence
Copyright (c) 2026 ManBoyx. Eclipse est un logiciel libre sous [licence publique générale GNU, version 3](LICENSE) (GPL-3.0-only) : tu peux l'utiliser,
l'étudier, le modifier et le redistribuer. Si tu distribues une version modifiée, son code doit être publié sous la même licence. Il est fourni sans garantie.

Composants tiers, chacun sous sa licence : Tauri, OpenTUI, SolidJS, Preact et le SDK MCP, entre autres ; police JetBrains Mono / Nerd Fonts (SIL OFL 1.1).

<sub>Captures : la vraie application, avec des réponses d'IA écrites pour la démonstration.</sub>
