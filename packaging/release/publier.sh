#!/bin/sh
# Publie une version dans ManBoyx/eclipse-releases à partir des fichiers compilés par GitHub pour CE commit
# (workflow « Compilation Linux et Windows »). Refuse si un fichier Linux n'a pas son .exe. À lancer après accord :
#   packaging/release/publier.sh terminal   le terminal seul, Linux et Windows
#   packaging/release/publier.sh tout       avec l'application de bureau
set -eu
cd "$(dirname "$0")/../.."
REPO="ManBoyx/eclipse-releases"
die() { printf 'Erreur : %s\n' "$*" >&2; exit 1; }
case "${1:-}" in terminal|tout) ;; *) die "usage : packaging/release/publier.sh terminal|tout" ;; esac
[ -z "$(git status --porcelain)" ] || die "des modifications ne sont pas enregistrées."
V=$(python3 -c "import json;print(json.load(open('ts/package.json'))['version'])")
gh release view "v$V" -R "$REPO" >/dev/null 2>&1 && die "la version $V est déjà publiée."
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
python3 - "$V" > "$TMP/notes.md" <<'PY' || die "pas de section « ## $V » datée dans CHANGELOG.md"
import re, sys
text = open("CHANGELOG.md", encoding="utf-8").read()
m = re.search(rf"^## {re.escape(sys.argv[1])}(?!\S)([^\n]*)\n(.*?)(?=^## |\Z)", text, re.M | re.S)
if not m or "pas encore" in m.group(1): sys.exit(1)
print(m.group(2).strip())
PY
RUN=$(gh run list --workflow compiler.yml --commit "$(git rev-parse HEAD)" --status success --limit 1 --json databaseId -q '.[0].databaseId')
[ -n "$RUN" ] || die "aucune compilation réussie pour ce commit : gh workflow run compiler.yml, puis attendre la fin."
gh run download "$RUN" -n "eclipse-$V" -D "$TMP/out"
(cd "$TMP/out" && sha256sum -c --quiet SHA256SUMS) || die "un fichier téléchargé est abîmé."
[ "$1" = tout ] || rm -f "$TMP"/out/Eclipse_*
[ "$1" = terminal ] || [ -f "$TMP/out/Eclipse_amd64.AppImage" ] || die "cette compilation ne contient pas l'application de bureau."
python3 packaging/release/verifier_exe.py "$TMP/out" --sommes
gh release create "v$V" -R "$REPO" --title "Eclipse $V" --notes-file "$TMP/notes.md" "$TMP"/out/*
# page du dépôt public : README, licence, journal et politique de sécurité à jour
git -c credential.helper='!gh auth git-credential' clone -q --depth 1 "https://github.com/$REPO.git" "$TMP/public"
cp packaging/release/public/README.md LICENSE CHANGELOG.md SECURITY.md "$TMP/public/"
AUTEUR=$(git config user.name); ADRESSE=$(git config user.email) # le dépôt cloné n'a pas d'identité à lui
cd "$TMP/public"
git config user.name "$AUTEUR"; git config user.email "$ADRESSE"
git add -A
git diff --cached --quiet || { git commit -qm "Version $V"; git -c credential.helper='!gh auth git-credential' push -q; }
echo "Publié : https://github.com/$REPO/releases/tag/v$V"
