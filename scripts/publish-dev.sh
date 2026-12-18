#!/usr/bin/env bash
#
# publish-dev.sh : met en ligne l'état ACTUEL du dossier de développement (même non commité) sur le
# canal dev, pour le bouton « Mettre à jour (dev) » du launcher (visible seulement sur le PC du
# développeur, voir docs/launcher.md). Ne touche ni au canal normal (/update/), ni à la page de
# téléchargement, ni au prototype : seul /update/dev/ change.
#
#   bash scripts/publish-dev.sh
#
# Écrit directement dans la racine servie par nginx (MEM_WWW, par défaut /var/www/cyberlauncher1) :
# MEM.exe.b64 d'abord, manifest.json en dernier (son empreinte doit correspondre au fichier en place).
# La prochaine publication normale (scripts/publish.sh) remet le canal dev à la version normale.
#
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
WWW="${MEM_WWW:-/var/www/cyberlauncher1}"
[ -d "$WWW" ] || { echo "publish-dev: $WWW introuvable (le site a-t-il déjà été publié une fois ?)." >&2; exit 2; }

MEM_CHANNEL=dev bash "$ROOT/scripts/build-launcher.sh"
DEV="$ROOT/dist/launcher-dev"
mkdir -p "$WWW/update/dev"
cp "$DEV/MEM.exe.b64" "$WWW/update/dev/MEM.exe.b64.tmp" && mv "$WWW/update/dev/MEM.exe.b64.tmp" "$WWW/update/dev/MEM.exe.b64"
cp "$DEV/manifest.json" "$WWW/update/dev/manifest.json.tmp" && mv "$WWW/update/dev/manifest.json.tmp" "$WWW/update/dev/manifest.json"
echo "publish-dev: canal dev en ligne, version $(node -p 'require(process.argv[1]).version' "$DEV/manifest.json")"
