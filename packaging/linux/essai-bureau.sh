#!/bin/bash
# Essai de l'application de bureau (CI Linux, écran virtuel) : fenêtre ouverte, moteur démarré, plus de moteur après l'arrêt.
# Usage : essai-bureau.sh PROGRAMME...   ex. : essai-bureau.sh eclipse-terminal ./Eclipse_amd64.AppImage
# Demande Xvfb, xdotool et dbus. ECLIPSE_CAPTURE=image.xwd garde une image de la fenêtre.
set -euo pipefail
TMP=$(mktemp -d)
# écran virtuel seulement : sans cela, l'application s'ouvrirait sur le vrai bureau Wayland de la personne
unset WAYLAND_DISPLAY WAYLAND_SOCKET XAUTHORITY DBUS_SESSION_BUS_ADDRESS XDG_CONFIG_HOME XDG_DATA_HOME XDG_CACHE_HOME XDG_STATE_HOME
export HOME="$TMP/maison" XDG_RUNTIME_DIR="$TMP/run" DISPLAY=:97 GDK_BACKEND=x11 XDG_SESSION_TYPE=x11
export APPIMAGE_EXTRACT_AND_RUN=1 WEBKIT_DISABLE_DMABUF_RENDERER=1 NO_AT_BRIDGE=1
mkdir -p "$HOME" "$XDG_RUNTIME_DIR"; chmod 700 "$XDG_RUNTIME_DIR"
Xvfb :97 -screen 0 1280x900x24 >/dev/null 2>&1 & XVFB=$!
APP=""
trap '[ -z "$APP" ] || pkill -s $APP || true; kill $XVFB || true; rm -rf "$TMP"' EXIT
die() { echo "échec : $*" >&2; tail -30 "$TMP/app.log" >&2 || true; exit 1; }
sleep 2

essai() {
  local nom=$1; shift
  setsid dbus-run-session -- "$@" >"$TMP/app.log" 2>&1 & APP=$! # session à part : un autre Eclipse ouvert n'est ni compté ni touché
  for _ in $(seq 60); do sleep 1; pgrep -s $APP -x eclipse-engine >/dev/null && xdotool search --name '^Eclipse$' >/dev/null 2>&1 && break; kill -0 $APP 2>/dev/null || die "$nom : l'application s'est arrêtée"; done
  sleep 4
  kill -0 $APP 2>/dev/null || die "$nom : l'application s'est arrêtée"
  pgrep -s $APP -x eclipse-engine >/dev/null || die "$nom : le moteur n'a pas démarré"
  xdotool search --name '^Eclipse$' >/dev/null || die "$nom : fenêtre absente"
  [ -z "${ECLIPSE_CAPTURE:-}" ] || xwd -root -silent -out "$ECLIPSE_CAPTURE"
  pkill -s $APP -x eclipse-termina || true # nom coupé à 15 caractères par Linux
  for _ in $(seq 15); do sleep 1; pgrep -s $APP -x eclipse-engine >/dev/null || break; done
  pgrep -s $APP -x eclipse-engine >/dev/null && die "$nom : le moteur survit à l'application"
  for _ in $(seq 10); do pgrep -s $APP -x eclipse-termina >/dev/null || break; sleep 1; done
  pgrep -s $APP -x eclipse-termina >/dev/null && die "$nom : l'application ne s'arrête pas"
  pkill -s $APP || true # bus et portails de la session d'essai
  echo "$nom : fenêtre et moteur démarrés, rien ne reste après l'arrêt"
}
for p in "$@"; do essai "$(basename "$p")" "$p"; done
