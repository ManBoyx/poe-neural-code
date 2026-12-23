#!/bin/sh
# Construit, essaie et empaquette le terminal Eclipse (TypeScript) pour le système où il est lancé : build/cli-ts/release/
#   Linux x86-64  : eclipse-cli_linux-x86_64.tar.gz (Eclipse + LICENSE + LISEZMOI), install.sh, SHA256SUMS
#   Windows x86-64 (Git Bash) : eclipse-cli_windows-x86_64.exe, install.ps1, SHA256SUMS
# Une version Linux ne se publie jamais sans son .exe : le workflow « Compilation Linux et Windows » fabrique les deux.
set -eu
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) WIN=1; TARGET=windows-x64-baseline; NAME=Eclipse.exe; DEPS="pyte, winpty"; PIP="pyte pywinpty" ;;
  *) WIN=""; TARGET=linux-x64-baseline; NAME=Eclipse; DEPS=pyte; PIP=pyte ;; esac
export PATH="$HOME/.bun/bin:$PATH"
# test de démarrage de l'interface : Python avec pyte (PYTHON=… pour en choisir un ; sinon .venv du dépôt, puis python3)
if [ -z "${PYTHON:-}" ]; then
  if [ -x "$ROOT/.venv/bin/python" ]; then PYTHON="$ROOT/.venv/bin/python"; else PYTHON=python3; fi
fi
case "$PYTHON" in /*) ;; */*) PYTHON="$(pwd)/$PYTHON" ;; *) PYTHON=$(command -v "$PYTHON" || echo "$PYTHON") ;; esac  # chemin absolu
"$PYTHON" -c "import $DEPS" 2>/dev/null || { echo "module manquant pour le test de démarrage : $PYTHON -m pip install $PIP" >&2; exit 1; }
cd "$ROOT/ts"
bun install --frozen-lockfile >/dev/null
LOG=$(mktemp); trap 'rm -f "$LOG"' EXIT
bun test >"$LOG" 2>&1 || { grep -vE '^\((pass|skip)\)' "$LOG" | tail -200 >&2; echo "tests en échec : rien n'est empaqueté" >&2; exit 1; }
cd "$ROOT"
BIN="$ROOT/build/cli-ts/$TARGET/$NAME"
rm -f "$BIN"
if ! bun packaging/cli-ts/build.ts "bun-$TARGET" >"$LOG" 2>&1; then
  grep -v '^Downloading' "$LOG" | tail -20 >&2; echo "construction en échec : rien n'est empaqueté" >&2; exit 1
fi
"$BIN" --version
"$BIN" --recherche "$ROOT/ts" "opentui/solid" package.json | grep -q "^package.json:" || { echo "recherche intégrée en échec" >&2; exit 1; }
# l'interface démarre-t-elle vraiment ? (--version s'arrête avant de charger OpenTUI)
"$PYTHON" "$ROOT/packaging/cli-ts/smoke.py" "$BIN"
OUT="$ROOT/build/cli-ts/release"; STAGE="$ROOT/build/cli-ts/stage"
rm -rf "$OUT" "$STAGE"; mkdir -p "$OUT" "$STAGE"
if [ -n "$WIN" ]; then
  cp "$BIN" "$OUT/eclipse-cli_windows-x86_64.exe"; cp "$ROOT/packaging/release/install.ps1" "$OUT/install.ps1"
  (cd "$OUT" && sha256sum -t eclipse-cli_windows-x86_64.exe install.ps1 | sed 's/ \*/  /' > SHA256SUMS)
  ls -la "$OUT"; cat "$OUT/SHA256SUMS"
  exit 0
fi
cp "$BIN" "$STAGE/Eclipse"; cp "$ROOT/LICENSE" "$STAGE/LICENSE"
cat > "$STAGE/LISEZMOI.txt" <<'TXT'
Eclipse (CLI) : agent de programmation dans le terminal.
Installation : copiez « Eclipse » dans un dossier du PATH (par exemple ~/.local/bin), puis lancez : Eclipse
Ou en une ligne : curl -fsSL https://github.com/ManBoyx/eclipse-releases/releases/latest/download/install.sh | sh
Recommandé : secret-tool (trousseau, pour les clés d'API), bubblewrap (sandbox), alsa-utils (voix).
TXT
tar -C "$STAGE" -czf "$OUT/eclipse-cli_linux-x86_64.tar.gz" Eclipse LICENSE LISEZMOI.txt
cp "$ROOT/packaging/release/install.sh" "$OUT/install.sh"
(cd "$OUT" && sha256sum eclipse-cli_linux-x86_64.tar.gz install.sh > SHA256SUMS)
ls -la "$OUT"; cat "$OUT/SHA256SUMS"
