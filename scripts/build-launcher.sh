#!/usr/bin/env bash
#
# build-launcher.sh : construit le launcher Windows de MEM (Neutralinojs), voir docs/launcher.md.
#
# Produit dans dist/launcher/ :
#   MEM-launcher-win-x64.zip  MEM/MEM.exe + MEM/resources.neu, à dézipper et lancer (Windows 10/11 x64)
#   resources.neu             les ressources seules (mise à jour)
#   resources.neu.b64         les mêmes en base64 (téléchargées par le launcher, voir docs/launcher.md)
#   manifest.json             manifeste de mise à jour Neutralino (+ empreinte SHA-256 dans data)
#
# Version : <version de package.json>+<git rev-parse --short HEAD>, inscrite dans la configuration
# Neutralino (NL_APPVERSION) et dans version.json des ressources construites. site/ n'est pas modifié :
# la construction se fait sur une copie dans build/launcher/.
#
# Réservé aux essais (ne pas utiliser pour publier) :
#   MEM_VERSION      remplace la version calculée
#   MEM_UPDATE_BASE  remplace http://100.117.232.60:8328/update
#   MEM_OUT          remplace dist/launcher
#
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

NEU_CLI="@neutralinojs/neu@11.8.0"
NEU_BIN_VERSION="$(node -e 'console.log(JSON.parse(require("fs").readFileSync("neutralino.config.json","utf8")).cli.binaryVersion)')"
UPDATE_BASE="${MEM_UPDATE_BASE:-http://100.117.232.60:8328/update}"
OUT="${MEM_OUT:-$ROOT/dist/launcher}"
STAGE="$ROOT/build/launcher"
ZIP_NAME="MEM-launcher-win-x64.zip"

pkg_version="$(node -e 'console.log(JSON.parse(require("fs").readFileSync("package.json","utf8")).version)')"
VERSION="${MEM_VERSION:-${pkg_version}+$(git rev-parse --short HEAD)}"

if [ -z "${MEM_VERSION:-}" ] && [ -n "$(git status --porcelain -- site neutralino.config.json)" ]; then
  echo "attention : site/ ou neutralino.config.json a des modifications non commitées ;" >&2
  echo "            la version $VERSION ne décrira pas exactement ce qui est construit." >&2
fi

neu() { npx --yes "$NEU_CLI" "$@"; }

# 1. Binaires Neutralino (bin/, non commité), téléchargés une fois par version.
if [ ! -f bin/neutralino-win_x64.exe ] || [ "$(cat bin/.version 2>/dev/null)" != "$NEU_BIN_VERSION" ]; then
  echo "== téléchargement des binaires Neutralino $NEU_BIN_VERSION"
  neu update
  echo "$NEU_BIN_VERSION" > bin/.version
  rm -f site/js/neutralino.d.ts   # déposé par « neu update », inutile au site
fi

# 2. Copie de travail : site/ + version.json + configuration versionnée.
echo "== préparation de $VERSION"
rm -rf "$STAGE"
mkdir -p "$STAGE"
cp -r site "$STAGE/site"
rm -f "$STAGE/site/js/neutralino.d.ts"
ln -s "$ROOT/bin" "$STAGE/bin"
node - "$STAGE" "$VERSION" "$UPDATE_BASE" <<'JS'
const fs = require('fs');
const [stage, version, base] = process.argv.slice(2);
fs.writeFileSync(`${stage}/site/version.json`, JSON.stringify({ version }) + '\n');
const conf = JSON.parse(fs.readFileSync('neutralino.config.json', 'utf8'));
conf.version = version;
conf.globalVariables = { ...(conf.globalVariables || {}), UPDATE_MANIFEST_URL: `${base}/manifest.json` };
fs.writeFileSync(`${stage}/neutralino.config.json`, JSON.stringify(conf, null, 2) + '\n');
JS

# 3. Construction Neutralino (resources.neu + binaires de toutes les plateformes).
echo "== neu build"
( cd "$STAGE" && neu build )
BUILT="$STAGE/dist/MEM"
[ -f "$BUILT/resources.neu" ] && [ -f "$BUILT/MEM-win_x64.exe" ] || { echo "neu build n'a pas produit les fichiers attendus" >&2; exit 1; }

# 4. Sorties.
rm -rf "$OUT"
mkdir -p "$OUT"
cp "$BUILT/resources.neu" "$OUT/resources.neu"
base64 -w0 "$OUT/resources.neu" > "$OUT/resources.neu.b64"

PKG="$STAGE/zip/MEM"
mkdir -p "$PKG"
cp "$BUILT/MEM-win_x64.exe" "$PKG/MEM.exe"
cp "$BUILT/resources.neu" "$PKG/resources.neu"
stamp="$(git log -1 --format=%ct)"
touch -d "@$stamp" "$PKG" "$PKG"/*
( cd "$STAGE/zip" && rm -f "$OUT/$ZIP_NAME" && zip -q -X -r "$OUT/$ZIP_NAME" MEM )

node - "$OUT" "$VERSION" "$UPDATE_BASE" <<'JS'
const fs = require('fs');
const crypto = require('crypto');
const [out, version, base] = process.argv.slice(2);
const conf = JSON.parse(fs.readFileSync('neutralino.config.json', 'utf8'));
const res = fs.readFileSync(`${out}/resources.neu`);
const manifest = {
  applicationId: conf.applicationId,
  version,
  resourcesURL: `${base}/resources.neu`,
  data: {
    sha256: crypto.createHash('sha256').update(res).digest('hex'),
    size: res.length,
    resourcesBase64URL: `${base}/resources.neu.b64`,
    download: 'MEM-launcher-win-x64.zip',
  },
};
fs.writeFileSync(`${out}/manifest.json`, JSON.stringify(manifest, null, 2) + '\n');
JS

echo "== terminé : $OUT"
ls -l "$OUT"
