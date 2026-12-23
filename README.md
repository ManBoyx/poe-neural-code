# Eclipse 5

**Eclipse** est un agent de programmation dans le terminal. Il réunit Claude Code, Codex et les modèles par clé d'API (Poe, OpenRouter, OpenAI…)
dans une seule interface, garde la mémoire de tes projets, suit ta consommation et enferme ses commandes dans une sandbox (sous Linux).

Version publiée : **5.0.4** (23 décembre 2026), Linux et Windows 64 bits, dans le terminal ou en application de bureau. [Journal des versions](CHANGELOG.md) · [Page de présentation](docs/presentation.html)

## Installation
### Linux
Un seul exécutable, sans Python ni Node à installer, placé dans `~/.local/bin/Eclipse` après vérification de son empreinte SHA-256 :
```sh
curl -fsSL https://github.com/ManBoyx/eclipse-releases/releases/latest/download/install.sh | sh
```
La même commande met Eclipse à jour. La version précédente reste sous `~/.local/bin/Eclipse.ancien`.

Paquets conseillés : `libsecret` (clés d'API dans le trousseau du système), `bubblewrap` (sandbox) et `alsa-utils` (dictée).

### Windows
Windows 10 ou 11, 64 bits. Dans PowerShell, sans droits administrateur :
```powershell
irm https://github.com/ManBoyx/eclipse-releases/releases/latest/download/install.ps1 | iex
```
Différences avec Linux : [docs/WINDOWS.md](docs/WINDOWS.md).

### Application de bureau
| Système | Fichiers |
|---|---|
| Linux | [AppImage](https://github.com/ManBoyx/eclipse-releases/releases/latest/download/Eclipse_amd64.AppImage) · [deb](https://github.com/ManBoyx/eclipse-releases/releases/latest/download/Eclipse_amd64.deb) · [rpm](https://github.com/ManBoyx/eclipse-releases/releases/latest/download/Eclipse_x86_64.rpm) |
| Windows | [installateur .exe](https://github.com/ManBoyx/eclipse-releases/releases/latest/download/Eclipse_x64-setup.exe) · [MSI](https://github.com/ManBoyx/eclipse-releases/releases/latest/download/Eclipse_x64.msi) · [portable](https://github.com/ManBoyx/eclipse-releases/releases/latest/download/Eclipse_x64_portable.zip) |

Les fichiers Windows ne sont pas signés : SmartScreen avertit au premier lancement (« Informations complémentaires », puis « Exécuter quand même »).

Toute version Linux a son `.exe`, pour le terminal comme pour l'application de bureau.

## Premiers pas
```sh
Eclipse              # ouvre le dossier courant
Eclipse ~/Projets/x  # ouvre un dossier
```
1. `/provider` choisit un fournisseur ou un agent installé, `/connect` enregistre une clé d'API.
2. `/projet NOM` crée ou reprend un projet : un dossier par projet, dans `~/Projets`.
3. Écris ta demande. `@fichier` joint un fichier, `!commande` lance une commande, `/help` liste tout.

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

## État des autres versions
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

## Licence
Logiciel propriétaire, gratuit : voir [LICENSE](LICENSE).
