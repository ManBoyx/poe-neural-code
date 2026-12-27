# Contribuer

Eclipse est open source, sous [GPL 3](LICENSE), et les contributions sont bienvenues : un ticket pour un bogue ou une idée, une pull request
pour un changement. Pour un gros changement, ouvrez d'abord un ticket. Votre code reste à vous et il est publié sous la même licence.

## Structure
| Dossier | Contenu |
|---|---|
| `ts/` | Eclipse 5 : moteur et terminal (TypeScript, Bun, OpenTUI) |
| `desktop/` | application de bureau (Tauri 2 : Rust dans `src-tauri/`, interface Preact dans `src/v5/`) |
| `android/` | application Android (Kotlin) |
| `packaging/` | construction du terminal, du moteur et des installateurs Linux et Windows, publication |
| `src/poe_neural_code/` | ancienne version Python, plus publiée |
| `.github/workflows/` | CI, compilation Linux et Windows (`compiler.yml`), publication signée sur tag (`release.yml`) |

## Travailler en local
```sh
(cd ts && bun install && bun x tsc --noEmit && bun test)   # moteur et terminal
packaging/cli-ts/package.sh                 # exécutable du terminal, pour le système où l'on est
packaging/linux/build-local.sh              # bureau Linux dans un conteneur (podman ou docker)
cd desktop && npm ci && npx tsc --noEmit    # interface
```

## Règles
- **Aucun emoji** dans le code ou l'interface : les icônes sont des glyphes Nerd Fonts (`ts/src/ui/theme.ts`, `desktop/src/v5/`).
- **Aucune version Linux sans son `.exe`** : toute partie construite pour Linux l'est aussi pour Windows, avec le même numéro.
- **Différences Linux / Windows** : regroupées dans `ts/src/core/windows.ts` (moteur) et `desktop/src-tauri/` (bureau).
- **Secrets** : aucun secret dans le dépôt, les tests ou les journaux.
- **Tests** : chaque modification est accompagnée de ses tests. La CI doit passer sous Linux ET Windows.

## Publier une version
Voir [docs/DISTRIBUTION.md](docs/DISTRIBUTION.md) : compilation sur GitHub, contrôle du `.exe`, publication.
