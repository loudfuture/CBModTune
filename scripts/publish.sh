#!/usr/bin/env bash
#
# publish.sh : construit le launcher (si possible), assemble dist/www/ et le publie
# sur http://100.117.232.60:8328/ via ~/bin/publier-site.sh.
#
#   /            accueil : « Essayer dans le navigateur » ou « Télécharger le launcher »
#   /prototype/  le prototype web (site/)
#   /download/   page de présentation : MEM.exe (exe unique) et code source
#   /update/     manifest.json + resources.neu, lus par le bouton Mettre à jour du launcher
#
# À lancer depuis le dépôt principal (~/DEV/CYBERLAUNCHER1) : publier-site.sh refuse
# un dossier hors du projet, et un worktree publierait autre chose que ce qu'il a construit.
#
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
PROJET="CYBERLAUNCHER1"
PROJET_DIR="$(cd "${DEV_ROOT:-$HOME/DEV}/$PROJET" 2>/dev/null && pwd -P || true)"
PUBLIER="${PUBLIER_SITE:-$HOME/bin/publier-site.sh}"

if [ "$ROOT" != "$PROJET_DIR" ]; then
  echo "publish: à lancer depuis ${PROJET_DIR:-~/DEV/$PROJET} (ici: $ROOT)." >&2
  exit 2
fi
[ -x "$PUBLIER" ] || { echo "publish: $PUBLIER introuvable." >&2; exit 2; }

# 1. Launcher Windows (Neutralinojs) : produit dist/launcher/. Le canal dev repart de cette version.
rm -rf "$ROOT/dist/launcher-dev"
if [ -f "$ROOT/scripts/build-launcher.sh" ]; then
  bash "$ROOT/scripts/build-launcher.sh"
else
  echo "publish: avertissement: scripts/build-launcher.sh absent, publication sans .exe (« Pas encore disponible »)." >&2
fi

# 2. Site assemblé.
bash "$ROOT/scripts/build-web.sh"

# 3. Copie vers la racine servie par nginx.
"$PUBLIER" "$PROJET" dist/www
