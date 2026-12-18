#!/usr/bin/env bash
#
# build-launcher.sh : construit le launcher Windows de CBModTune (anciennement MEM, Neutralinojs), voir docs/launcher.md.
#
# Produit dans dist/launcher/ :
#   CBModTune.exe             l'application en UN SEUL fichier (ressources intégrées), Windows 10/11 x64
#   CBModTune.exe.b64         le même en base64 (téléchargé par le bouton Mettre à jour)
#   MEM.exe.b64               copie identique, sous l'ancien nom (anciens clients ; le manifeste pointe vers
#                             CBModTune.exe.b64, voir docs/launcher.md « Renommage en CBModTune »)
#   resources.neu(.b64)       les ressources seules : mise à jour des anciennes installations en zip
#   manifest.json             manifeste de mise à jour (+ tailles et empreintes SHA-256 dans data)
#
# Version : <version de package.json>+<git rev-parse --short HEAD>, inscrite dans la configuration
# Neutralino (NL_APPVERSION) et dans version.json des ressources construites. site/ n'est pas modifié :
# la construction se fait sur une copie dans build/launcher/.
#
# Canal dev (bouton « Mettre à jour (dev) », visible seulement sur le PC du développeur, docs/launcher.md) :
#   (les variables MEM_* gardent l'ancien nom : ce sont des noms internes)
#   MEM_CHANNEL=dev  construit l'état ACTUEL du dossier (même non commité) dans dist/launcher-dev/,
#                    version <version>+<commit>-dev.<horodatage>, fichiers servis sous /update/dev/.
#                    L'exe garde le manifeste normal (/update/manifest.json) pour son bouton « Mettre à jour ».
#                    Utilisé par scripts/publish-dev.sh.
#
# Réservé aux essais (ne pas utiliser pour publier) :
#   MEM_VERSION      remplace la version calculée
#   MEM_UPDATE_BASE  remplace http://100.117.232.60:8328/update
#   MEM_OUT          remplace dist/launcher
#   MEM_NEXUS_API_BASE  remplace https://api.nexusmods.com par un faux serveur Nexus (tests) : la clé d'API
#                    y est alors envoyée, les liens de téléchargement de cette origine sont acceptés (http
#                    compris) et /usr/bin/curl, /usr/bin/unzip (extraction), /usr/bin/pgrep (jeu lancé ?) et
#                    */bin/x64/Cyberpunk2077.exe (Jouer, faux jeu) sont autorisés (binaire Linux). Jamais pour une
#                    version publiée.
#
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

NEU_CLI="@neutralinojs/neu@11.8.0"
NEU_BIN_VERSION="$(node -e 'console.log(JSON.parse(require("fs").readFileSync("neutralino.config.json","utf8")).cli.binaryVersion)')"
UPDATE_BASE="${MEM_UPDATE_BASE:-http://100.117.232.60:8328/update}"
CHANNEL="${MEM_CHANNEL:-release}"
case "$CHANNEL" in release|dev) ;; *) echo "MEM_CHANNEL inconnu : $CHANNEL (release ou dev)" >&2; exit 2 ;; esac
if [ "$CHANNEL" = dev ]; then
  OUT="${MEM_OUT:-$ROOT/dist/launcher-dev}"
  FILES_BASE="$UPDATE_BASE/dev"     # adresses des fichiers dans le manifeste dev
else
  OUT="${MEM_OUT:-$ROOT/dist/launcher}"
  FILES_BASE="$UPDATE_BASE"
fi
STAGE="$ROOT/build/launcher"

pkg_version="$(node -e 'console.log(JSON.parse(require("fs").readFileSync("package.json","utf8")).version)')"
VERSION="${MEM_VERSION:-${pkg_version}+$(git rev-parse --short HEAD)}"
[ "$CHANNEL" = dev ] && [ -z "${MEM_VERSION:-}" ] && VERSION="$VERSION-dev.$(date -u +%Y%m%d%H%M%S)"

if [ -z "${MEM_VERSION:-}" ] && [ "$CHANNEL" = release ] && [ -n "$(git status --porcelain -- site neutralino.config.json)" ]; then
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
node - "$STAGE" "$VERSION" "$UPDATE_BASE" "${MEM_NEXUS_API_BASE:-}" <<'JS'
const fs = require('fs');
const [stage, version, base, nexusBase] = process.argv.slice(2);
fs.writeFileSync(`${stage}/site/version.json`, JSON.stringify({ version }) + '\n');
const conf = JSON.parse(fs.readFileSync('neutralino.config.json', 'utf8'));
conf.version = version;
conf.globalVariables = { ...(conf.globalVariables || {}), UPDATE_MANIFEST_URL: `${base}/manifest.json` };
if (nexusBase) {
  // Version d'essai seulement : faux serveur Nexus et curl de Linux (binaire Linux des tests).
  conf.globalVariables.NEXUS_API_BASE = nexusBase;
  conf.commandAllowList = [...conf.commandAllowList, '/usr/bin/curl', '/usr/bin/unzip', '/usr/bin/pgrep', '*/bin/x64/Cyberpunk2077.exe'];
}
fs.writeFileSync(`${stage}/neutralino.config.json`, JSON.stringify(conf, null, 2) + '\n');
JS

# 3. Construction Neutralino, deux fois :
#    a) normale : resources.neu seul, pour mettre à jour les anciennes installations (zip MEM.exe + resources.neu) ;
#    b) --embed-resources : CBModTune.exe autonome, ressources intégrées dans l'exe (Neutralino lit alors
#       uniquement ses ressources intégrées : sa mise à jour remplace l'exe entier, voir docs/launcher.md).
BUILT="$STAGE/dist/CBModTune"
rm -rf "$OUT"
mkdir -p "$OUT"
echo "== neu build (ressources seules)"
( cd "$STAGE" && neu build )
[ -f "$BUILT/resources.neu" ] || { echo "neu build n'a pas produit resources.neu" >&2; exit 1; }
cp "$BUILT/resources.neu" "$OUT/resources.neu"
echo "== neu build --embed-resources (exe unique)"
( cd "$STAGE" && neu build --embed-resources )
[ -f "$BUILT/CBModTune-win_x64.exe" ] || { echo "neu build --embed-resources n'a pas produit CBModTune-win_x64.exe" >&2; exit 1; }
cp "$BUILT/CBModTune-win_x64.exe" "$OUT/CBModTune.exe"
# Binaire Linux de la même construction : sert seulement aux essais (mêmes ressources intégrées).
[ -f "$BUILT/CBModTune-linux_x64" ] && cp "$BUILT/CBModTune-linux_x64" "$STAGE/CBModTune-linux_x64-embedded"
base64 -w0 "$OUT/resources.neu" > "$OUT/resources.neu.b64"
base64 -w0 "$OUT/CBModTune.exe" > "$OUT/CBModTune.exe.b64"
cp "$OUT/CBModTune.exe.b64" "$OUT/MEM.exe.b64"   # ancien nom : même fichier, pour les anciens clients

node - "$OUT" "$VERSION" "$FILES_BASE" <<'JS'
const fs = require('fs');
const crypto = require('crypto');
const [out, version, base] = process.argv.slice(2);
const conf = JSON.parse(fs.readFileSync('neutralino.config.json', 'utf8'));
const res = fs.readFileSync(`${out}/resources.neu`);
const exe = fs.readFileSync(`${out}/CBModTune.exe`);
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
// sha256 / size / resourcesBase64URL : ressources seules (anciennes installations en zip, mode bundle).
// exe : l'exe autonome (mode embedded), remplacé en entier par le bouton Mettre à jour. Les anciens clients (MEM.exe)
// lisent aussi ce champ et écrivent le fichier sous MEM.exe ; le nouveau code se renomme alors en CBModTune.exe.
const manifest = {
  applicationId: conf.applicationId,
  version,
  resourcesURL: `${base}/resources.neu`,
  data: {
    sha256: sha(res),
    size: res.length,
    resourcesBase64URL: `${base}/resources.neu.b64`,
    exe: { name: 'CBModTune.exe', sha256: sha(exe), size: exe.length, base64URL: `${base}/CBModTune.exe.b64` },
    download: 'CBModTune.exe',
  },
};
fs.writeFileSync(`${out}/manifest.json`, JSON.stringify(manifest, null, 2) + '\n');
JS

echo "== terminé : $OUT"
ls -l "$OUT"
