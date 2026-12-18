// Bouton « Mettre à jour » de la barre du haut (docs/launcher.md).
//
// Deux cas :
// - dans l'application Windows (Neutralino, reconnue à son user agent) : lit le manifeste de mise à jour,
//   télécharge la nouvelle version, vérifie son empreinte SHA-256, remplace MEM.exe (exe autonome)
//   ou resources.neu (ancienne installation en zip) dans le dossier de l'application, puis redémarre ;
// - dans le navigateur (prototype web) : compare ../update/manifest.json au version.json du site
//   et recharge la page sans cache si la version diffère.
// Rien n'est écrit ailleurs que dans le dossier de l'application, et rien dans le jeu.
// Une réponse absente, non JSON ou sans « version » (le serveur renvoie sa page d'accueil en 200
// pour une adresse inconnue) donne « Vérification impossible », jamais une installation.

export const DEFAULT_MANIFEST_URL = 'http://100.117.232.60:8328/update/manifest.json';
const UA_MARK = 'MEM-launcher/neutralino'; // modes.window.extendUserAgentWith (neutralino.config.json)

export const inLauncher = () => navigator.userAgent.includes(UA_MARK);

const MSG = {
  idle: 'Mettre à jour',
  search: 'Recherche…',
  download: 'Téléchargement…',
  restart: 'Redémarrage…',
  reload: 'Rechargement…',
  upToDate: (v) => `Déjà à jour (version ${v}).`,
  unavailable: 'Vérification impossible ici.',
  offline: 'Pas de réponse du serveur de mise à jour. Vérifie ta connexion et réessaie.',
  notOnline: 'La nouvelle version n\'est pas encore en ligne. Réessaie plus tard.',
  unchecked: 'Cette mise à jour ne peut pas être vérifiée. Rien n\'a été changé.',
  damaged: 'Le fichier reçu est abîmé. Rien n\'a été changé.',
  failed: 'La mise à jour n\'a pas pu s\'installer. Réessaie plus tard.',
  devMode: 'Mise à jour impossible dans ce mode de lancement.',
  installedRestartByHand: 'Mise à jour installée. Ferme MEM et rouvre-le pour la voir.',
  badName: 'Pour se mettre à jour, le fichier doit s\'appeler MEM.exe. Renomme-le puis réessaie.',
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

class UpdateError extends Error {
  constructor(msg) { super(msg); this.userMessage = msg; }
}

// ---------------------------------------------------------------- application (Neutralino)

let clientPromise = null;
// Le client est chargé au démarrage de l'application : le serveur Neutralino préfixe js/neutralino.js
// par les variables NL_* et ne donne le jeton d'accès qu'une fois (tokenSecurity one-time).
// Exporté : un seul chargement du client pour toute l'application (persist.js, téléchargements…).
// L'adresse change à chaque chargement (?t=…) : jamais de copie en cache portant le jeton d'un ancien lancement.
// Sans jeton (page rechargée alors que le serveur l'a déjà donné), on n'appelle pas init() : le client
// afficherait sa barre rouge NE_CL_IVCTOKN ; MEM reste utilisable, sans les fonctions natives.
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

// Bouton « Mettre à jour (dev) » : seulement sur le PC du développeur, reconnu à son nom Windows
// (COMPUTERNAME). Comparaison sans casse, en confondant 1 / I / l (nom relevé sur une capture d'écran).
export const DEV_PCS = ['DESKTOP-IV1TLLB'];
const pcKey = (s) => String(s || '').trim().toUpperCase().replace(/[1IL]/g, 'I');
export const isDevPc = (name) => DEV_PCS.some((p) => pcKey(p) === pcKey(name));

async function checkInLauncher(ui, manifestURL = releaseManifestURL()) {
  const N = await loadClient().catch(() => null);
  if (!N) throw new UpdateError(MSG.unavailable);
  const current = window.NL_APPVERSION;
  ui.setVersion(current);

  ui.busy(MSG.search);
  let res;
  // net.request (côté natif) : pas de CORS, contrairement à fetch() dans la fenêtre.
  try { res = await N.net.get(manifestURL); } catch { throw new UpdateError(MSG.offline); }
  const manifest = res && res.status === 200 ? parseVersionDoc(res.body) : null;
  if (!manifest || manifest.applicationId !== window.NL_APPID || typeof manifest.resourcesURL !== 'string') {
    throw new UpdateError(MSG.unavailable);
  }
  if (manifest.version === current) return ui.done(MSG.upToDate(current));

  const data = manifest.data && typeof manifest.data === 'object' ? manifest.data : {};
  if (window.NL_RESMODE === 'embedded') return updateExe(N, ui, manifest, data, manifestURL);
  if (window.NL_RESMODE !== 'bundle') throw new UpdateError(MSG.devMode);
  if (!isHex64(data.sha256) || !Number.isInteger(data.size)) throw new UpdateError(MSG.unchecked);

  ui.busy(MSG.download);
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
      throw new UpdateError(MSG.unchecked);
    }
  } catch (e) {
    if (e instanceof UpdateError) throw e;
    // Du HTML à la place du base64 : atob échoue, c'est un fichier abîmé.
    throw new UpdateError(e instanceof DOMException ? MSG.damaged : MSG.offline);
  }
  if (bytes.length !== data.size || (await sha256hex(bytes)) !== data.sha256) throw new UpdateError(MSG.damaged);

  // Écriture à côté puis renommage : resources.neu n'est remplacé que par un fichier complet.
  // filesystemScopes n'autorise que ces deux chemins.
  const target = `${window.NL_PATH}/resources.neu`;
  try {
    await N.filesystem.writeBinaryFile(`${target}.new`, bytes.buffer);
  } catch { throw new UpdateError(MSG.failed); }
  try {
    await N.filesystem.move(`${target}.new`, target);
  } catch {
    try { await N.filesystem.writeBinaryFile(target, bytes.buffer); } catch { throw new UpdateError(MSG.failed); }
  }
  ui.busy(MSG.restart);
  ui.setVersion(manifest.version);
  try { await restart(N); } catch { throw new UpdateError(MSG.installedRestartByHand); }
}

// Exe autonome (ressources intégrées, NL_RESMODE « embedded ») : Neutralino ne lit que ce qu'il a
// intégré, un resources.neu posé à côté serait ignoré. On remplace donc l'exe entier :
// MEM.exe.new est écrit et vérifié, l'exe en cours est renommé MEM.exe.old (Windows autorise à renommer
// un programme qui tourne, pas à l'écraser), MEM.exe.new prend sa place, puis relance.
// MEM.exe.old est supprimé au lancement suivant (cleanupOldExe). filesystemScopes n'autorise que ces chemins.
const EXE = 'MEM.exe';
const baseName = (p) => String(p).split(/[\\/]/).pop();

async function updateExe(N, ui, manifest, data, manifestURL) {
  const exe = data.exe && typeof data.exe === 'object' ? data.exe : null;
  if (!exe || !isHex64(exe.sha256) || !Number.isInteger(exe.size) || typeof exe.base64URL !== 'string' || !sameOrigin(exe.base64URL, manifestURL)) {
    throw new UpdateError(MSG.unchecked);
  }
  // Le fichier lancé doit être NL_PATH/MEM.exe (un navigateur peut l'avoir enregistré en « MEM (1).exe »).
  if (baseName(window.NL_ARGS[0]).toLowerCase() !== EXE.toLowerCase()) throw new UpdateError(MSG.badName);

  ui.busy(MSG.download);
  let bytes;
  try {
    const r = await N.net.get(exe.base64URL);
    if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
    bytes = b64ToBytes(r.body);
  } catch (e) {
    throw new UpdateError(e instanceof DOMException ? MSG.damaged : MSG.offline);
  }
  if (bytes.length !== exe.size || (await sha256hex(bytes)) !== exe.sha256) throw new UpdateError(MSG.damaged);

  const target = `${window.NL_PATH}/${EXE}`;
  try { await N.filesystem.writeBinaryFile(`${target}.new`, bytes.buffer); } catch { throw new UpdateError(MSG.failed); }
  try { await N.filesystem.remove(`${target}.old`); } catch { /* absent : normal */ }
  try {
    await N.filesystem.move(target, `${target}.old`);
  } catch { throw new UpdateError(MSG.failed); }
  try {
    await N.filesystem.move(`${target}.new`, target);
  } catch {
    // remettre l'exe en place : MEM doit toujours pouvoir redémarrer
    try { await N.filesystem.move(`${target}.old`, target); } catch { /* rien de plus à tenter */ }
    throw new UpdateError(MSG.failed);
  }
  ui.busy(MSG.restart);
  ui.setVersion(manifest.version);
  try { await restart(N); } catch { throw new UpdateError(MSG.installedRestartByHand); }
}

// Au lancement : l'ancien exe laissé par la dernière mise à jour ne tourne plus, on peut l'effacer.
async function cleanupOldExe(N) {
  if (window.NL_RESMODE !== 'embedded') return;
  try { await N.filesystem.remove(`${window.NL_PATH}/${EXE}.old`); } catch { /* absent : normal */ }
}

// Même principe que Neutralino.app.restartProcess (relancer NL_ARGS en arrière-plan, puis quitter), mais
// chaque argument est entre guillemets : le chemin Windows (C:\...) passe alors commandAllowList, qui
// refuse les « \ » hors guillemets et n'autorise que *MEM.exe.
async function restart(N) {
  const cmd = window.NL_ARGS.map((a) => `"${String(a).replace(/"/g, '')}"`).join(' ');
  await N.os.execCommand(cmd, { background: true });
  await N.app.exit();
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
  ui.busy(MSG.search);
  const [remote, local] = await Promise.all([
    getVersionDoc(new URL('../update/manifest.json', location.href).href),
    getVersionDoc(new URL('version.json', location.href).href),
  ]);
  if (!remote || !local) throw new UpdateError(MSG.unavailable);
  ui.setVersion(local.version);
  if (remote.version === local.version) return ui.done(MSG.upToDate(local.version));

  const target = new URL(location.href);
  // Déjà rechargé pour cette version et toujours en retard : le site n'est pas encore à jour.
  if (target.searchParams.get('v') === remote.version) throw new UpdateError(MSG.notOnline);
  ui.busy(MSG.reload);
  // Rafraîchit le cache HTTP des fichiers du site, puis recharge avec une adresse nouvelle.
  const files = ['./main.js', './updater.js', '../engine/engine.js', '../css/app.css', '../data/catalog.demo.json']
    .map((f) => new URL(f, import.meta.url).href);
  await Promise.allSettled(files.map((f) => fetch(f, { cache: 'reload' })));
  target.searchParams.set('v', remote.version);
  location.replace(target.href);
}

// ---------------------------------------------------------------- bouton

export function initUpdater(root) {
  if (!root) return;
  const btn = root.querySelector('[data-update]');
  const devBtn = root.querySelector('[data-update-dev]');
  const msg = root.querySelector('[data-update-msg]');
  const ver = root.querySelector('[data-update-version]');
  const launcher = inLauncher();
  let running = false;

  const ui = {
    setVersion(v) {
      if (!v) return;
      ver.textContent = `version ${v}`;
      ver.hidden = false;
      btn.title = `Ta version : ${v}. Clique pour chercher une version plus récente.`;
    },
    busy(text) { btn.textContent = text; btn.disabled = true; msg.textContent = ''; },
    done(text) { btn.textContent = MSG.idle; btn.disabled = false; msg.textContent = text; },
  };
  btn.textContent = MSG.idle;
  btn.title = 'Clique pour chercher une version plus récente.';

  if (launcher) {
    loadClient().then(async (N) => {
      ui.setVersion(window.NL_APPVERSION);
      await cleanupOldExe(N);
      if (devBtn) {
        let pc = '';
        try { pc = await N.os.getEnv('COMPUTERNAME'); } catch { /* droit absent : pas de bouton dev */ }
        devBtn.hidden = !isDevPc(pc);
      }
    }).catch(() => {});
  }

  const run = async (b, check) => {
    if (running) return;
    running = true;
    const label = b.textContent;
    try {
      await check();
    } catch (e) {
      ui.done(e instanceof UpdateError ? e.userMessage : (launcher ? MSG.failed : MSG.unavailable));
    } finally {
      running = false;
      if (b !== btn) { b.textContent = label; b.disabled = false; }
    }
  };
  btn.addEventListener('click', () => run(btn, () => (launcher ? checkInLauncher(ui) : checkInBrowser(ui))));
  // Canal dev : installe la dernière construction du dossier de développement (scripts/publish-dev.sh).
  devBtn?.addEventListener('click', () => run(devBtn, () => checkInLauncher(ui, devManifestURL())));
}
