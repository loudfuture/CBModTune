#!/usr/bin/env bash
#
# build-web.sh : assemble le site publié dans dist/www/ (sans réseau, idempotent).
#
#   /                      accueil (landing/index.html) : deux boutons
#   (plus de /prototype/ : CBModTune n'existe qu'en application Windows, choix de l'utilisateur du 18/12/2026)
#   /download/             page de téléchargement (landing/download/index.html)
#   /download/CBModTune.exe                 l'exe autonome, si dist/launcher/ le contient
#   /download/MEM.exe                       le même, pour les anciens liens (il se renomme seul)
#   /download/CBModTune-sources.zip         le code source du commit publié (git archive HEAD)
#   /download/Reinitialiser-CBModTune.bat   remise à zéro « premier lancement » (scripts/), reconnaît aussi MEM.exe
#   /update/manifest.json, CBModTune.exe.b64, MEM.exe.b64 (même fichier, ancien nom), resources.neu(.b64)
#                          si dist/launcher/ les contient
#   /update/dev/           canal dev (dist/launcher-dev/, sinon copie du canal normal), lu par le
#                          bouton « Mettre à jour (dev) » ; refait par scripts/publish-dev.sh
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
EXE_NAME="CBModTune.exe"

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

# 3. Plus de version navigateur publiée (/prototype/ retiré le 18/12/2026) : site/ ne sert plus qu'à l'exe et aux tests.

# 4. Launcher, s'il a été construit.
ZIP=""
MANIFEST=""
if [ -d "$LAUNCHER" ]; then
  if [ -f "$LAUNCHER/$EXE_NAME" ]; then
    cp "$LAUNCHER/$EXE_NAME" "$OUT/download/$EXE_NAME"
    ZIP="$OUT/download/$EXE_NAME"
    cp "$ROOT/scripts/Reinitialiser-CBModTune.bat" "$OUT/download/Reinitialiser-CBModTune.bat"
    # Ancienne adresse /download/MEM.exe (liens déjà partagés) : le même exe ; lancé sous le nom MEM.exe, il se
    # renomme seul en CBModTune.exe au premier démarrage (docs/launcher.md, « Renommage en CBModTune »).
    cp "$LAUNCHER/$EXE_NAME" "$OUT/download/MEM.exe"
  else
    echo "build-web: avertissement: $LAUNCHER/$EXE_NAME absent, page « Pas encore disponible »." >&2
  fi
  if [ -f "$LAUNCHER/manifest.json" ] && [ -f "$LAUNCHER/resources.neu" ]; then
    mkdir -p "$OUT/update"
    # ressources d'abord, manifeste en dernier (son empreinte doit correspondre à ce qui est déjà en place)
    cp "$LAUNCHER/resources.neu" "$OUT/update/"
    [ -f "$LAUNCHER/resources.neu.b64" ] && cp "$LAUNCHER/resources.neu.b64" "$OUT/update/"
    [ -f "$LAUNCHER/CBModTune.exe.b64" ] && cp "$LAUNCHER/CBModTune.exe.b64" "$OUT/update/"
    # ancien nom, même fichier : un ancien client ne lit que le manifeste, mais on garde l'adresse connue
    [ -f "$LAUNCHER/MEM.exe.b64" ] && cp "$LAUNCHER/MEM.exe.b64" "$OUT/update/"
    cp "$LAUNCHER/manifest.json" "$OUT/update/"
    MANIFEST="$OUT/update/manifest.json"
  else
    echo "build-web: avertissement: manifest.json ou resources.neu absent de $LAUNCHER, pas de /update/." >&2
  fi
else
  echo "build-web: pas de dist/launcher/ : page de téléchargement « Pas encore disponible », pas de /update/." >&2
fi

# 4 bis. Canal dev : la dernière construction dev si elle existe, sinon la même chose que le canal normal
#        (publish.sh efface dist/launcher-dev/ : après une publication normale, dev = normal).
DEV_SRC=""
if [ -f "$ROOT/dist/launcher-dev/manifest.json" ] && [ -f "$ROOT/dist/launcher-dev/CBModTune.exe.b64" ]; then DEV_SRC="$ROOT/dist/launcher-dev"
elif [ -n "$MANIFEST" ] && [ -f "$LAUNCHER/CBModTune.exe.b64" ]; then DEV_SRC="$LAUNCHER"; fi
if [ -n "$DEV_SRC" ]; then
  mkdir -p "$OUT/update/dev"
  cp "$DEV_SRC/CBModTune.exe.b64" "$OUT/update/dev/"
  cp "$DEV_SRC/CBModTune.exe.b64" "$OUT/update/dev/MEM.exe.b64"
  if [ "$DEV_SRC" = "$LAUNCHER" ]; then
    # même construction que le canal normal : manifeste réécrit pour pointer vers /update/dev/
    node -e 'const fs=require("fs");const m=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));m.data.exe.base64URL=m.data.exe.base64URL.replace(/\/update\/CBModTune\.exe\.b64$/,"/update/dev/CBModTune.exe.b64");fs.writeFileSync(process.argv[2],JSON.stringify(m,null,2)+"\n")' "$LAUNCHER/manifest.json" "$OUT/update/dev/manifest.json"
  else
    cp "$DEV_SRC/manifest.json" "$OUT/update/dev/"
  fi
fi

# 5. Code source du commit publié : fichiers suivis par git seulement (pas de node_modules, dist, bin,
#    ni de fichiers locaux non commités). Les modifications non commitées n'y sont pas : on prévient.
SOURCES=""
if git -C "$ROOT" rev-parse --verify -q HEAD >/dev/null; then
  git -C "$ROOT" archive --format=zip --prefix=CBModTune-sources/ -o "$OUT/download/CBModTune-sources.zip" HEAD
  SOURCES="$OUT/download/CBModTune-sources.zip"
  [ -z "$(git -C "$ROOT" status --porcelain --untracked-files=no)" ] \
    || echo "build-web: avertissement: modifications non commitées, absentes de CBModTune-sources.zip ($REV)." >&2
else
  echo "build-web: avertissement: pas de dépôt git, pas de CBModTune-sources.zip." >&2
fi

# 6. Page de téléchargement : on garde un seul des deux blocs (et le bloc sources s'il y a une archive).
#    Version affichée = celle du manifeste du launcher s'il en donne une, sinon VERSION.
node - "$OUT/download/index.html" "$ZIP" "$MANIFEST" "$VERSION" "$SOURCES" <<'JS'
const fs = require('fs');
const [page, zip, manifest, fallback, sources] = process.argv.slice(2);
let html = fs.readFileSync(page, 'utf8');
const keep = zip ? 'disponible' : 'absent';
const drop = zip ? 'absent' : 'disponible';
const block = (name) => new RegExp(`[ \\t]*<!-- @${name} -->\\n([\\s\\S]*?)[ \\t]*<!-- /@${name} -->\\n`, 'g');
if (!block(keep).test(html) || !block(drop).test(html)) throw new Error('gabarit: blocs @disponible / @absent introuvables');
html = html.replace(block(drop), '').replace(block(keep), '$1');
html = html.replace(block('sources'), sources ? '$1' : '');
html = html.replace(/[ \t]*<!-- Gabarit :[\s\S]*?-->\n/, '');
const fr = (n) => n.toLocaleString('fr-FR', { maximumFractionDigits: 1 });
const sizeOf = (f) => { const bytes = fs.statSync(f).size; return bytes >= 1e6 ? `${fr(bytes / 1e6)} Mo` : `${Math.max(1, Math.round(bytes / 1e3))} Ko`; };
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
if (sources) html = html.replaceAll('@SOURCES_TAILLE@', esc(sizeOf(sources)));
let version = fallback;
if (zip) {
  if (manifest) {
    try {
      const v = JSON.parse(fs.readFileSync(manifest, 'utf8')).version;
      if (typeof v === 'string' && v.trim()) version = v.trim();
    } catch (e) { console.error(`build-web: avertissement: manifest.json illisible (${e.message}), version ${fallback}.`); }
  }
  html = html.replaceAll('@TAILLE@', esc(sizeOf(zip)));
}
html = html.replaceAll('@VERSION@', esc(version));
if (/@(VERSION|TAILLE|SOURCES_TAILLE|disponible|absent|sources)@?/.test(html)) throw new Error('gabarit: marqueur non remplacé');
fs.writeFileSync(page, html);
JS

echo "build-web: $OUT assemblé (version $VERSION, launcher: $([ -n "$ZIP" ] && echo disponible || echo "pas encore disponible"), sources: $([ -n "$SOURCES" ] && echo oui || echo non))"
