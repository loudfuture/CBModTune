#!/usr/bin/env bash
#
# build-web.sh : assemble le site publié dans dist/www/ (sans réseau, idempotent).
#
#   /                      accueil (landing/index.html) : deux boutons
#   /prototype/            copie de site/ + version.json {"version": "..."}
#   /download/             page de téléchargement (landing/download/index.html)
#   /download/MEM-launcher-win-x64.zip      si dist/launcher/ le contient
#   /update/manifest.json, /update/resources.neu(.b64)  si dist/launcher/ les contient
#   /fonts/                Inter, copiée depuis site/fonts/ (pas dupliquée dans le dépôt)
#   /img/                  captures du launcher (landing/img/, produites par scripts/screens.mjs)
#
# VERSION = <version de package.json>+<git rev-parse --short HEAD>, ex. 0.1.0+f06c851.
# dist/launcher/ est produit par scripts/build-launcher.sh ; sans lui, la page de
# téléchargement affiche « Pas encore disponible ».
#
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
OUT="$ROOT/dist/www"
LAUNCHER="$ROOT/dist/launcher"
ZIP_NAME="MEM-launcher-win-x64.zip"

command -v node >/dev/null || { echo "build-web: node est requis." >&2; exit 1; }

PKG_VERSION="$(node -p "require(process.argv[1]).version" "$ROOT/package.json")"
REV="$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo inconnu)"
VERSION="$PKG_VERSION+$REV"

# Repartir de zéro : rien d'une assemblée précédente ne doit survivre.
case "$OUT" in "$ROOT"/dist/www) ;; *) echo "build-web: chemin de sortie inattendu: $OUT" >&2; exit 1 ;; esac
rm -rf "$OUT"
mkdir -p "$OUT"

# 1. Accueil et page de téléchargement (gabarit traité plus bas).
cp -a "$ROOT/landing/." "$OUT/"

# 2. Polices de l'accueil, prises dans site/fonts/.
mkdir -p "$OUT/fonts"
cp -a "$ROOT/site/fonts/." "$OUT/fonts/"

# 3. Prototype sous /prototype/ (site/ n'utilise que des chemins relatifs).
mkdir -p "$OUT/prototype"
cp -a "$ROOT/site/." "$OUT/prototype/"
node -e 'require("fs").writeFileSync(process.argv[1], JSON.stringify({ version: process.argv[2] }) + "\n")' \
  "$OUT/prototype/version.json" "$VERSION"

# 4. Launcher, s'il a été construit.
ZIP=""
MANIFEST=""
if [ -d "$LAUNCHER" ]; then
  if [ -f "$LAUNCHER/$ZIP_NAME" ]; then
    cp "$LAUNCHER/$ZIP_NAME" "$OUT/download/$ZIP_NAME"
    ZIP="$OUT/download/$ZIP_NAME"
  else
    echo "build-web: avertissement: $LAUNCHER/$ZIP_NAME absent, page « Pas encore disponible »." >&2
  fi
  if [ -f "$LAUNCHER/manifest.json" ] && [ -f "$LAUNCHER/resources.neu" ]; then
    mkdir -p "$OUT/update"
    # ressources d'abord, manifeste en dernier (son empreinte doit correspondre à ce qui est déjà en place)
    cp "$LAUNCHER/resources.neu" "$OUT/update/"
    [ -f "$LAUNCHER/resources.neu.b64" ] && cp "$LAUNCHER/resources.neu.b64" "$OUT/update/"
    cp "$LAUNCHER/manifest.json" "$OUT/update/"
    MANIFEST="$OUT/update/manifest.json"
  else
    echo "build-web: avertissement: manifest.json ou resources.neu absent de $LAUNCHER, pas de /update/." >&2
  fi
else
  echo "build-web: pas de dist/launcher/ : page de téléchargement « Pas encore disponible », pas de /update/." >&2
fi

# 5. Page de téléchargement : on garde un seul des deux blocs.
#    Version affichée = celle du manifeste du launcher s'il en donne une, sinon VERSION.
node - "$OUT/download/index.html" "$ZIP" "$MANIFEST" "$VERSION" <<'JS'
const fs = require('fs');
const [page, zip, manifest, fallback] = process.argv.slice(2);
let html = fs.readFileSync(page, 'utf8');
const keep = zip ? 'disponible' : 'absent';
const drop = zip ? 'absent' : 'disponible';
const block = (name) => new RegExp(`[ \\t]*<!-- @${name} -->\\n([\\s\\S]*?)[ \\t]*<!-- /@${name} -->\\n`, 'g');
if (!block(keep).test(html) || !block(drop).test(html)) throw new Error('gabarit: blocs @disponible / @absent introuvables');
html = html.replace(block(drop), '').replace(block(keep), '$1');
html = html.replace(/[ \t]*<!-- Gabarit :[\s\S]*?-->\n/, '');
if (zip) {
  let version = fallback;
  if (manifest) {
    try {
      const v = JSON.parse(fs.readFileSync(manifest, 'utf8')).version;
      if (typeof v === 'string' && v.trim()) version = v.trim();
    } catch (e) { console.error(`build-web: avertissement: manifest.json illisible (${e.message}), version ${fallback}.`); }
  }
  const bytes = fs.statSync(zip).size;
  const fr = (n) => n.toLocaleString('fr-FR', { maximumFractionDigits: 1 });
  const size = bytes >= 1e6 ? `${fr(bytes / 1e6)} Mo` : `${Math.max(1, Math.round(bytes / 1e3))} Ko`;
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  html = html.replaceAll('@VERSION@', esc(version)).replaceAll('@TAILLE@', esc(size));
}
if (/@(VERSION|TAILLE|disponible|absent)@?/.test(html)) throw new Error('gabarit: marqueur non remplacé');
fs.writeFileSync(page, html);
JS

echo "build-web: $OUT assemblé (prototype $VERSION, launcher: $([ -n "$ZIP" ] && echo disponible || echo "pas encore disponible"))"
