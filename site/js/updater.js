// Bouton « Mettre à jour » de la barre du haut (docs/launcher.md).
//
// Deux cas :
// - dans l'application Windows (Neutralino, reconnue à son user agent) : lit le manifeste de mise à jour,
//   télécharge la nouvelle version, vérifie son empreinte SHA-256, remplace CBModTune.exe (exe autonome)
//   ou resources.neu (ancienne installation en zip) dans le dossier de l'application, puis redémarre ;
// - dans le navigateur (prototype web) : compare ../update/manifest.json au version.json du site
//   et recharge la page sans cache si la version diffère.
// Rien n'est écrit ailleurs que dans le dossier de l'application, et rien dans le jeu.
// Une réponse absente, non JSON ou sans « version » (le serveur renvoie sa page d'accueil en 200
// pour une adresse inconnue) donne « Vérification impossible », jamais une installation.

import { tr } from './i18n.js';

export const DEFAULT_MANIFEST_URL = 'http://100.117.232.60:8328/update/manifest.json';
// Identifiant interne, gardé depuis l'ancien nom (MEM) : le changer casserait inLauncher() dans les fenêtres déjà
// ouvertes et ne servirait à rien (docs/launcher.md, « Renommage en CBModTune »).
const UA_MARK = 'MEM-launcher/neutralino'; // modes.window.extendUserAgentWith (neutralino.config.json)

export const inLauncher = () => navigator.userAgent.includes(UA_MARK);

// Getters : lus à chaque affichage, dans la langue du moment (site/js/i18n.js).
const MSG = {
  get idle() { return tr('Mettre à jour', 'Update'); },
  get search() { return tr('Recherche…', 'Checking…'); },
  get download() { return tr('Téléchargement…', 'Downloading…'); },
  get restart() { return tr('Redémarrage…', 'Restarting…'); },
  get reload() { return tr('Rechargement…', 'Reloading…'); },
  upToDate: (v) => tr(`Déjà à jour (version ${v}).`, `Up to date (version ${v}).`),
  get unavailable() { return tr('Vérification impossible ici.', 'Can\'t check for updates here.'); },
  get offline() { return tr('Pas de réponse du serveur de mise à jour. Vérifie ta connexion et réessaie.', 'No response from the update server. Check your connection and try again.'); },
  get notOnline() { return tr('La nouvelle version n\'est pas encore en ligne. Réessaie plus tard.', 'The new version isn\'t online yet. Try again later.'); },
  get unchecked() { return tr('Cette mise à jour ne peut pas être vérifiée. Rien n\'a été changé.', 'This update can\'t be verified. Nothing was changed.'); },
  get damaged() { return tr('Le fichier reçu est abîmé. Rien n\'a été changé.', 'The downloaded file is damaged. Nothing was changed.'); },
  get failed() { return tr('La mise à jour n\'a pas pu s\'installer. Réessaie plus tard.', 'The update couldn\'t be installed. Try again later.'); },
  get devMode() { return tr('Mise à jour impossible dans ce mode de lancement.', 'Can\'t update in this launch mode.'); },
  get installedRestartByHand() { return tr('Mise à jour installée. Ferme CBModTune et rouvre-le pour la voir.', 'Update installed. Close CBModTune and reopen it to see it.'); },
  get badName() { return tr('Pour se mettre à jour, le fichier doit s\'appeler CBModTune.exe. Renomme-le puis réessaie.', 'To update, the file must be named CBModTune.exe. Rename it and try again.'); },
};

// Lit un document de version : un objet JSON avec un champ « version » texte non vide, sinon null.
export function parseVersionDoc(text) {
  let doc;
  try { doc = JSON.parse(text); } catch { return null; }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return null;
  if (typeof doc.version !== 'string' || !doc.version.trim()) return null;
  return doc;
}

const isHex64 = (s) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
const sameOrigin = (url, ref) => { try { return new URL(url).origin === new URL(ref).origin; } catch { return false; } };

export async function sha256hex(bytes) {
  const d = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function b64ToBytes(b64) {
  const bin = atob(b64.replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// key : une clé de MSG ; le texte est relu dans la langue du moment (userMessage, ou text() pour l'affichage).
class UpdateError extends Error {
  constructor(key) { super(key); this.key = key; }
  get userMessage() { return MSG[this.key]; }
  text() { return MSG[this.key]; }
}

// ---------------------------------------------------------------- application (Neutralino)

let clientPromise = null;
// Le client est chargé au démarrage de l'application : le serveur Neutralino préfixe js/neutralino.js
// par les variables NL_* et ne donne le jeton d'accès qu'une fois (tokenSecurity one-time).
// Exporté : un seul chargement du client pour toute l'application (persist.js, téléchargements…).
// L'adresse change à chaque chargement (?t=…) : jamais de copie en cache portant le jeton d'un ancien lancement.
// Sans jeton (page rechargée alors que le serveur l'a déjà donné), on n'appelle pas init() : le client
// afficherait sa barre rouge NE_CL_IVCTOKN ; CBModTune reste utilisable, sans les fonctions natives.
export function loadClient() {
  if (!clientPromise) {
    clientPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = `${new URL('./neutralino.js', import.meta.url).href}?t=${Date.now()}`;
      s.onload = () => {
        if (!window.NL_TOKEN && !sessionStorage.getItem('NL_TOKEN')) { reject(new Error('jeton Neutralino absent')); return; }
        try { window.Neutralino.init(); resolve(window.Neutralino); } catch (e) { reject(e); }
      };
      s.onerror = () => reject(new Error('client Neutralino introuvable'));
      document.head.append(s);
    });
  }
  return clientPromise;
}

const releaseManifestURL = () => window.NL_UPDATE_MANIFEST_URL || DEFAULT_MANIFEST_URL;
// Canal dev : même serveur, /update/dev/manifest.json (scripts/publish-dev.sh).
const devManifestURL = () => releaseManifestURL().replace(/\/manifest\.json$/, '/dev/manifest.json');

// PC du développeur, reconnu à son nom Windows (COMPUTERNAME) : le même bouton « Mettre à jour » y prend
// le canal dev (dernière construction du dossier de développement) au lieu de la version publiée.
// Comparaison sans casse, en confondant 1 / I / l (nom relevé sur une capture d'écran).
export const DEV_PCS = ['DESKTOP-IV1TLLB'];
const pcKey = (s) => String(s || '').trim().toUpperCase().replace(/[1IL]/g, 'I');
export const isDevPc = (name) => DEV_PCS.some((p) => pcKey(p) === pcKey(name));
// Sommes-nous sur ce PC ? (application seulement ; faux tant que le nom n'est pas lu) — outils de dev, ex. « Copy ».
let onDev = false;
export const onDevPc = () => onDev;

async function checkInLauncher(ui, manifestURL = releaseManifestURL()) {
  const N = await loadClient().catch(() => null);
  if (!N) throw new UpdateError('unavailable');
  const current = window.NL_APPVERSION;
  ui.setVersion(current);

  ui.busy('search');
  let res;
  // net.request (côté natif) : pas de CORS, contrairement à fetch() dans la fenêtre.
  try { res = await N.net.get(manifestURL); } catch { throw new UpdateError('offline'); }
  const manifest = res && res.status === 200 ? parseVersionDoc(res.body) : null;
  if (!manifest || manifest.applicationId !== window.NL_APPID || typeof manifest.resourcesURL !== 'string') {
    throw new UpdateError('unavailable');
  }
  if (manifest.version === current) return ui.done(() => MSG.upToDate(current));

  const data = manifest.data && typeof manifest.data === 'object' ? manifest.data : {};
  if (window.NL_RESMODE === 'embedded') return updateExe(N, ui, manifest, data, manifestURL);
  if (window.NL_RESMODE !== 'bundle') throw new UpdateError('devMode');
  if (!isHex64(data.sha256) || !Number.isInteger(data.size)) throw new UpdateError('unchecked');

  ui.busy('download');
  let bytes;
  try {
    const b64URL = data.resourcesBase64URL;
    if (typeof b64URL === 'string' && sameOrigin(b64URL, manifestURL)) {
      const r = await N.net.get(b64URL);
      if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
      bytes = b64ToBytes(r.body);
    } else if (sameOrigin(manifest.resourcesURL, manifestURL)) {
      // Secours : demande que le serveur autorise l'origine locale (CORS).
      const r = await fetch(manifest.resourcesURL, { cache: 'no-store' });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      bytes = new Uint8Array(await r.arrayBuffer());
    } else {
      throw new UpdateError('unchecked');
    }
  } catch (e) {
    if (e instanceof UpdateError) throw e;
    // Du HTML à la place du base64 : atob échoue, c'est un fichier abîmé.
    throw new UpdateError(e instanceof DOMException ? 'damaged' : 'offline');
  }
  if (bytes.length !== data.size || (await sha256hex(bytes)) !== data.sha256) throw new UpdateError('damaged');

  // Écriture à côté puis renommage : resources.neu n'est remplacé que par un fichier complet.
  // filesystemScopes n'autorise que ces deux chemins.
  const target = `${window.NL_PATH}/resources.neu`;
  try {
    await N.filesystem.writeBinaryFile(`${target}.new`, bytes.buffer);
  } catch { throw new UpdateError('failed'); }
  try {
    await N.filesystem.move(`${target}.new`, target);
  } catch {
    try { await N.filesystem.writeBinaryFile(target, bytes.buffer); } catch { throw new UpdateError('failed'); }
  }
  ui.busy('restart');
  ui.setVersion(manifest.version);
  try { await restart(N); } catch { throw new UpdateError('installedRestartByHand'); }
}

// Exe autonome (ressources intégrées, NL_RESMODE « embedded ») : Neutralino ne lit que ce qu'il a
// intégré, un resources.neu posé à côté serait ignoré. On remplace donc l'exe entier :
// CBModTune.exe.new est écrit et vérifié, l'exe en cours est renommé <son nom>.old (Windows autorise à renommer
// un programme qui tourne, pas à l'écraser), CBModTune.exe.new devient CBModTune.exe, puis relance de CBModTune.exe.
// Les .old sont effacés au lancement suivant (cleanupOldExe).
//
// Renommage (18/12/2026, ancien nom MEM) : l'exe s'appelle désormais CBModTune.exe. Un exe lancé sous l'ancien nom
// (MEM.exe, ou « MEM (1).exe » enregistré par un navigateur) se renomme tout seul au démarrage puis se relance
// (migrateExeName) ; la mise à jour accepte les deux noms et installe toujours sous CBModTune.exe.
// Voir docs/launcher.md, « Renommage en CBModTune ».
export const EXE = 'CBModTune.exe';
export const OLD_EXE = 'MEM.exe';
const baseName = (p) => String(p).split(/[\\/]/).pop();
const NAME_RE = /^(MEM|CBModTune)(?: \(\d{1,3}\))?\.exe$/i;

// Nom de l'exe lancé : 'new' (CBModTune.exe ou une copie « CBModTune (1).exe »), 'old' (MEM.exe ou « MEM (1).exe »),
// ou null (autre nom : on ne touche à rien).
export function exeNameKind(name) {
  const m = NAME_RE.exec(String(name ?? '').trim());
  if (!m) return null;
  return m[1].toLowerCase() === 'mem' ? 'old' : 'new';
}

// Chemin d'un fichier voisin de l'exe lancé, écrit comme le chemin de lancement (mêmes séparateurs) : sert à
// relancer par une commande qui passe commandAllowList (*CBModTune.exe). arg0 sans dossier : NL_PATH.
export function siblingPath(arg0, name, nlPath, os) {
  const a = String(arg0 ?? '');
  if (/[\\/]/.test(a)) return a.replace(/[^\\/]+$/, name);
  const p = `${String(nlPath ?? '.').replace(/[\\/]+$/, '')}/${name}`;
  return os === 'Windows' ? p.replace(/\//g, '\\') : p;
}

// Restes d'une mise à jour à effacer au lancement : <nom de l'exe, ancien ou nouveau>.old.
export const isOldLeftover = (entry) => /\.old$/i.test(String(entry)) && exeNameKind(String(entry).replace(/\.old$/i, '')) !== null;

async function updateExe(N, ui, manifest, data, manifestURL) {
  const exe = data.exe && typeof data.exe === 'object' ? data.exe : null;
  if (!exe || !isHex64(exe.sha256) || !Number.isInteger(exe.size) || typeof exe.base64URL !== 'string' || !sameOrigin(exe.base64URL, manifestURL)) {
    throw new UpdateError('unchecked');
  }
  // Le fichier lancé doit être dans NL_PATH et porter l'un des deux noms (copies « (1) » d'un navigateur comprises).
  const running = baseName(window.NL_ARGS[0]);
  if (!exeNameKind(running)) throw new UpdateError('badName');

  ui.busy('download');
  let bytes;
  try {
    const r = await N.net.get(exe.base64URL);
    if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
    bytes = b64ToBytes(r.body);
  } catch (e) {
    throw new UpdateError(e instanceof DOMException ? 'damaged' : 'offline');
  }
  if (bytes.length !== exe.size || (await sha256hex(bytes)) !== exe.sha256) throw new UpdateError('damaged');

  const dir = window.NL_PATH;
  const target = `${dir}/${EXE}`;
  const self = `${dir}/${running}`;
  const isSelf = running.toLowerCase() === EXE.toLowerCase();
  const moved = []; // [de, vers] déjà faits, pour tout remettre en cas d'échec
  const move = async (a, b) => { await N.filesystem.move(a, b); moved.push([a, b]); };
  const exists = async (p) => { try { await N.filesystem.getStats(p); return true; } catch { return false; } };
  try { await N.filesystem.writeBinaryFile(`${target}.new`, bytes.buffer); } catch { throw new UpdateError('failed'); }
  try { await N.filesystem.remove(`${target}.old`); } catch { /* absent : normal */ }
  try {
    // L'exe en cours laisse la place ; sous l'ancien nom, un CBModTune.exe déjà là (qui ne tourne pas) aussi.
    if (!isSelf) {
      try { await N.filesystem.remove(`${self}.old`); } catch { /* absent : normal */ }
      if (await exists(target)) await move(target, `${target}.old`);
    }
    await move(self, `${self}.old`);
    await move(`${target}.new`, target);
  } catch {
    // tout remettre en place : l'application doit toujours pouvoir redémarrer
    for (const [a, b] of moved.reverse()) { try { await N.filesystem.move(b, a); } catch { /* rien de plus à tenter */ } }
    throw new UpdateError('failed');
  }
  ui.busy('restart');
  ui.setVersion(manifest.version);
  try { await restart(N, EXE); } catch { throw new UpdateError('installedRestartByHand'); }
}

// Au lancement : les anciens exe laissés par la dernière mise à jour ne tournent plus, on peut les effacer
// (MEM.exe.old, CBModTune.exe.old, et leurs copies « (1) »). Rien d'autre n'est effacé.
async function cleanupOldExe(N) {
  if (window.NL_RESMODE !== 'embedded') return;
  let names = [`${EXE}.old`, `${OLD_EXE}.old`];
  try {
    const list = await N.filesystem.readDirectory(window.NL_PATH);
    names = [...new Set([...names, ...list.filter((e) => e.type === 'FILE').map((e) => e.entry).filter(isOldLeftover)])];
  } catch { /* lecture impossible : les deux noms connus suffisent */ }
  for (const n of names) { try { await N.filesystem.remove(`${window.NL_PATH}/${n}`); } catch { /* absent : normal */ } }
}

// Au démarrage, avant tout le reste (main.js) : un exe lancé sous l'ancien nom (MEM.exe, « MEM (1).exe ») se renomme
// en CBModTune.exe si ce nom est libre, puis se relance sous ce nom. Windows permet de renommer un programme qui
// tourne. Profil, clé Nexus, téléchargements et installations sont dans le dossier de l'exe (.storage/, downloads/,
// installs/…), dont le nom ne dépend pas de celui de l'exe : rien n'est perdu.
// Rend true si l'application va se fermer pour se relancer sous le nouveau nom.
export async function migrateExeName() {
  if (!inLauncher()) return false;
  const N = await loadClient().catch(() => null);
  if (!N || window.NL_RESMODE !== 'embedded') return false;
  const running = baseName(window.NL_ARGS?.[0] ?? '');
  if (exeNameKind(running) !== 'old') return false;
  const target = `${window.NL_PATH}/${EXE}`;
  try { await N.filesystem.getStats(target); return false; } catch { /* nom libre */ }
  try { await N.filesystem.move(`${window.NL_PATH}/${running}`, target); } catch { return false; }
  try {
    await restart(N, EXE);
    return true;
  } catch {
    // relance impossible : on continue sous l'ancien processus ; le prochain lancement se fera sous le nouveau nom.
    return false;
  }
}

// Même principe que Neutralino.app.restartProcess (relancer NL_ARGS en arrière-plan, puis quitter), mais
// chaque argument est entre guillemets : le chemin Windows (C:\...) passe alors commandAllowList, qui
// refuse les « \ » hors guillemets et n'autorise que *CBModTune.exe (et *MEM.exe, pendant la transition).
// name : relancer ce fichier, voisin de l'exe en cours (CBModTune.exe), avec les mêmes arguments.
async function restart(N, name) {
  const args = [...window.NL_ARGS];
  if (name) args[0] = siblingPath(args[0], name, window.NL_PATH, window.NL_OS);
  const cmd = args.map((a) => `"${String(a).replace(/"/g, '')}"`).join(' ');
  await N.os.execCommand(cmd, { background: true });
  await N.app.exit();
}

// Relance de l'exe en cours, mêmes arguments (« Tout réinitialiser », main.js) : le même mécanisme que la mise à jour.
// Lève une erreur si la relance n'a pas pu être lancée (l'application reste alors ouverte).
export async function relaunchApp() {
  const N = await loadClient();
  await restart(N);
}

// ---------------------------------------------------------------- navigateur (prototype web)

async function getVersionDoc(url) {
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return null;
    return parseVersionDoc(await res.text());
  } catch { return null; }
}

async function checkInBrowser(ui) {
  ui.busy('search');
  const [remote, local] = await Promise.all([
    getVersionDoc(new URL('../update/manifest.json', location.href).href),
    getVersionDoc(new URL('version.json', location.href).href),
  ]);
  if (!remote || !local) throw new UpdateError('unavailable');
  ui.setVersion(local.version);
  if (remote.version === local.version) return ui.done(() => MSG.upToDate(local.version));

  const target = new URL(location.href);
  // Déjà rechargé pour cette version et toujours en retard : le site n'est pas encore à jour.
  if (target.searchParams.get('v') === remote.version) throw new UpdateError('notOnline');
  ui.busy('reload');
  // Rafraîchit le cache HTTP des fichiers du site, puis recharge avec une adresse nouvelle.
  const files = ['./main.js', './updater.js', './persist.js', './nexus.js', './downloads.js', './install.js', './install-core.js', './sync-core.js', './loadout-core.js', './options-core.js', './files-core.js', './dl-core.js', './i18n.js', '../engine/engine.js', '../css/app.css', '../css/downloads.css', '../css/options.css', '../data/catalog.demo.json']
    .map((f) => new URL(f, import.meta.url).href);
  await Promise.allSettled(files.map((f) => fetch(f, { cache: 'reload' })));
  target.searchParams.set('v', remote.version);
  location.replace(target.href);
}

// ---------------------------------------------------------------- bouton

// Le bouton et son message sont hors du rendu de main.js : ils se remettent eux-mêmes dans la langue choisie
// (événement « mem:lang »), sans toucher à une vérification en cours (le bouton reste occupé, dans la nouvelle langue).
export function initUpdater(root) {
  if (!root) return;
  const btn = root.querySelector('[data-update]');
  let devPc = false;
  const msg = root.querySelector('[data-update-msg]');
  const ver = root.querySelector('[data-update-version]');
  const launcher = inLauncher();
  let running = false;
  // Ce qui est affiché, gardé en clés et fonctions pour être redit dans l'autre langue.
  const shown = { version: null, busy: null, text: null }; // busy : clé de MSG ; text : () => texte du message

  const paint = () => {
    btn.textContent = shown.busy ? MSG[shown.busy] : MSG.idle;
    msg.textContent = shown.text ? shown.text() : '';
    const v = shown.version;
    if (v) { ver.textContent = `version ${v}`; ver.hidden = false; }
    btn.title = (v ? tr(`Ta version : ${v}. Clique pour chercher une version plus récente.`, `Your version: ${v}. Click to check for a newer version.`)
      : tr('Clique pour chercher une version plus récente.', 'Click to check for a newer version.'))
      + (devPc ? tr(' PC de développement : la mise à jour vient du dossier de dev.', ' Dev PC: updates come from the dev folder.') : '');
  };
  const ui = {
    setVersion(v) { if (!v) return; shown.version = v; paint(); },
    busy(key) { shown.busy = key; shown.text = null; btn.disabled = true; paint(); },
    done(text) { shown.busy = null; shown.text = typeof text === 'function' ? text : () => String(text ?? ''); btn.disabled = false; paint(); },
  };
  paint();
  document.addEventListener('mem:lang', paint);

  if (launcher) {
    loadClient().then(async (N) => {
      ui.setVersion(window.NL_APPVERSION);
      await cleanupOldExe(N);
      let pc = '';
      try { pc = await N.os.getEnv('COMPUTERNAME'); } catch { /* droit absent : version publiée */ }
      devPc = onDev = isDevPc(pc);
      paint();
    }).catch(() => {});
  }

  btn.addEventListener('click', async () => {
    if (running) return;
    running = true;
    try {
      // PC du développeur : canal dev (scripts/publish-dev.sh) ; ailleurs : version publiée.
      if (launcher) await checkInLauncher(ui, devPc ? devManifestURL() : releaseManifestURL());
      else await checkInBrowser(ui);
    } catch (e) {
      ui.done(e instanceof UpdateError ? () => e.text() : () => (launcher ? MSG.failed : MSG.unavailable));
    } finally {
      running = false;
    }
  });
}
