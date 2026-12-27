# Distribution

## Règle : aucune version Linux sans son `.exe`
Le terminal et l'application de bureau sortent toujours pour les deux systèmes, avec le même numéro. `packaging/release/verifier_exe.py`
le contrôle : il échoue si un `.exe` manque ou n'est pas un vrai programme Windows. La compilation et la publication passent par lui.

## Compiler
Onglet **Actions** du dépôt > « Compilation Linux et Windows » > **Run workflow**, ou :
```sh
gh workflow run compiler.yml                    # terminal et bureau
gh workflow run compiler.yml -f bureau=false    # terminal seul
```
Les fichiers sont en bas de la page de l'exécution, dans **Artifacts** : `eclipse-VERSION` (gardé 30 jours, compte GitHub nécessaire).
Rien n'est publié. Le terminal Linux et son `.exe` sont aussi compilés et essayés à chaque envoi de code.

| Partie | Linux | Windows |
|---|---|---|
| Terminal | `eclipse-cli_linux-x86_64.tar.gz`, `install.sh` | `eclipse-cli_windows-x86_64.exe`, `install.ps1` |
| Bureau | `Eclipse_amd64.AppImage`, `Eclipse_amd64.deb`, `Eclipse_x86_64.rpm` | `Eclipse_x64-setup.exe`, `Eclipse_x64.msi`, `Eclipse_x64_portable.zip` |

Un `.exe` se construit sur Windows : la bibliothèque d'affichage du terminal et l'icône du fichier n'y sont disponibles que là.

## Publier
1. Même numéro dans `ts/package.json`, `desktop/package.json`, `desktop/package-lock.json`, `desktop/src-tauri/tauri.conf.json`, `Cargo.toml` et `Cargo.lock` (un test le vérifie).
2. Dater la section de la version dans `CHANGELOG.md`, envoyer, lancer la compilation et attendre qu'elle soit verte.
3. `packaging/release/publier.sh terminal` (ou `tout`, avec le bureau) : reprend les fichiers compilés pour ce commit, contrôle les empreintes
   et la règle du `.exe`, puis crée la version dans `eclipse-releases`.

Le workflow `release.yml` (tag `vX.Y.Z`) publie en plus des paquets signés et l'APK, avec mise à jour automatique. Il demande le même numéro dans
`android/gradle.properties` et attend les secrets ci-dessous, qui ne sont pas encore créés : jusque-là, l'application de bureau se met à jour en téléchargeant la nouvelle version.

## Deux dépôts
| Dépôt | Visibilité | Contenu |
|---|---|---|
| `ManBoyx/poe-neural-code` | public | code, CI, compilation |
| `ManBoyx/eclipse-releases` | public | README d'installation, LICENSE, CHANGELOG, SECURITY, `bucket/` (Scoop), Releases (programmes, `SHA256SUMS`, installateurs) |

À chaque tag `vX.Y.Z`, `release.yml` :
1. construit et signe les paquets ;
2. crée la release dans le dépôt public ;
3. met à jour le manifeste du canal bêta ;
4. pour une version stable seulement, met à jour le README, le CHANGELOG et le manifeste Scoop du dépôt public.

## Secrets GitHub Actions (pour `release.yml` seulement)
| Secret | Rôle | Qui le crée |
|---|---|---|
| `TAURI_SIGNING_PRIVATE_KEY` | signature des mises à jour et de SHA256SUMS | vous (docs/MISES-A-JOUR.md) |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | mot de passe de cette clé | vous |
| `RELEASES_TOKEN` | publier dans `eclipse-releases` | vous (voir ci-dessous) |
| `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` | signature de l'APK | vous (docs/ANDROID.md) |

`RELEASES_TOKEN` se crée dans GitHub > Settings > Developer settings > Fine-grained tokens, avec ces réglages :
- **Repository access :** `ManBoyx/eclipse-releases` uniquement ;
- **Permissions :** Contents en lecture et écriture ;
- **Expiration :** 1 an (pensez à le renouveler).

## Coût des GitHub Actions
Le dépôt est public : les minutes sont gratuites, Windows compris. S'il devenait privé, l'offre gratuite donne 2 000 minutes par mois et
les minutes Windows comptent double.

## winget (gratuit)
La première soumission se fait à la main, depuis un Windows et une fois une version stable publiée :
```powershell
winget install wingetcreate
wingetcreate new https://github.com/ManBoyx/eclipse-releases/releases/download/vX.Y.Z/Eclipse_x64-setup.exe
```
L'identifiant à indiquer est `ManBoyx.Eclipse`. `wingetcreate` ouvre une demande de fusion dans `microsoft/winget-pkgs`,
que Microsoft valide (analyse antivirus et installation automatique). Les installateurs non signés sont acceptés.
Les versions suivantes peuvent être soumises automatiquement (action `vedantmgoyal9/winget-releaser`, avec un jeton
personnel `public_repo`). Elle n'est pas activée tant que la première version n'a pas été acceptée.

## Scoop (gratuit)
Le dépôt public peut servir de « bucket » : `bucket/eclipse.json` est écrit par `release.yml` à chaque version stable (pas par `publier.sh`).
Il pointe vers la version portable, dont l'empreinte SHA-256 est vérifiée par Scoop.

## Windows SmartScreen et signature de code
Sans certificat de signature de code, SmartScreen avertit au premier lancement. Cet avertissement s'estompe à mesure
qu'un même fichier est téléchargé (réputation). Options :

| Option | Coût | Limite |
|---|---|---|
| SignPath Foundation | gratuit | **réservé aux projets open source** (licence OSI, code public) : possible depuis le passage à la GPL 3, demande à faire |
| Azure Trusted Signing (Artifact Signing) | environ 10 $/mois | conditions d'éligibilité (ancienneté de l'entreprise, ou particuliers selon les pays) à vérifier au moment de l'inscription |
| Certificat OV classique (Sectigo, SSL.com…) | environ 200 à 400 $/an | clé sur jeton matériel ou HSM cloud ; ne supprime pas l'avertissement tant que la réputation n'est pas établie |
| Ne pas signer | 0 | avertissement SmartScreen ; documenté dans le README avec la vérification SHA-256 |
