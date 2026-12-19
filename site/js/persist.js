// Données gardées entre deux lancements de l'application Windows (docs/launcher.md, « Port et données »).
//
// Le serveur local de Neutralino prend un port différent à chaque lancement (port 0) : avec un port fixe,
// Windows laissait une deuxième instance prendre le même port (SO_REUSEADDR) et la fenêtre parlait au
// mauvais serveur (NE_CL_IVCTOKN). Mais localStorage dépend de l'adresse, port compris : il repart vide.
// Donc, dans l'application, toutes les clés localStorage « mem.* » sont recopiées dans le stockage de
// Neutralino à chaque écriture, et remises au démarrage, avant que l'application ne lise son profil.
// Ce fichier (« la sauvegarde ») est dans AppData depuis le 19/12/2026 (demande de l'utilisateur) :
// storageLocation « system » → %APPDATA%\mem.cyberlauncher1.launcher\.storage\mem_local.neustorage (Windows),
// ~/.local/share/mem.cyberlauncher1.launcher/.storage/… (Linux). L'ancienne sauvegarde, à côté de l'exe
// (<NL_PATH>/.storage/mem_local.neustorage), est reprise une fois puis renommée en « .migre ».
// Dans le navigateur, rien ne change.
import { inLauncher, loadClient } from './updater.js';
import { lang } from './i18n.js';

const PREFIX = 'mem.';
const BLOB = 'mem_local'; // clé Neutralino.storage : lettres, chiffres, _ et - seulement

// Après « Tout réinitialiser » : plus aucune écriture mem.* (ni localStorage, ni fichier de Neutralino) jusqu'à la
// relance, pour qu'un rendu ou un enregistrement tardif ne remette pas l'ancien profil.
let frozen = false;
let chain = Promise.resolve(); // écritures du fichier, enchaînées : la dernière gagne toujours

// Où est la sauvegarde (ligne « Sauvegarde » de Profil). Neutralino 6.11, storageLocation « system » :
// <sago::getDataHome()>/<applicationId>/.storage/<clé>.neustorage (settings.cpp, api/storage/storage.cpp) ;
// getDataHome = FOLDERID_RoamingAppData sous Windows, $XDG_DATA_HOME ou ~/.local/share sous Linux. Le même
// getDataHome est rendu par os.getPath('data') : le chemin affiché est lu à l'exécution, pas supposé.
// dir : dossier de l'exe (downloads/, installs/, backups/, staging/ restent là) ; old : ancienne sauvegarde.
export function savePaths({ dataHome, appId, nlPath, os } = {}) {
  const trim = (p) => String(p ?? '').replace(/\\/g, '/').replace(/\/+$/, '');
  const dir = trim(nlPath);
  if (!dir) return null;
  const show = (p) => (os === 'Windows' ? p.replace(/\//g, '\\') : p);
  const home = trim(dataHome);
  return {
    file: home && appId ? show(`${home}/${appId}/.storage/${BLOB}.neustorage`) : null,
    dir: show(dir),
    old: `${dir}/.storage/${BLOB}.neustorage`,
  };
}
let dataHome = null; // os.getPath('data'), lu au démarrage
export const saveLocation = () => (inLauncher() ? savePaths({ dataHome, appId: window.NL_APPID, nlPath: window.NL_PATH, os: window.NL_OS }) : null);

// Première ouverture de cette version : la sauvegarde AppData n'existe pas encore et l'ancienne, à côté de l'exe,
// existe → recopiée dans AppData, puis l'ancienne renommée « mem_local.neustorage.migre » (filet de sécurité, jamais
// relu automatiquement). Si l'écriture dans AppData échoue, l'ancienne reste en place et sert quand même ce lancement.
async function migrateOldSave(N) {
  const old = saveLocation()?.old;
  if (!old) return null;
  let text;
  try { text = await N.filesystem.readFile(old); } catch { return null; } // pas d'ancienne sauvegarde
  try { const o = JSON.parse(text); if (!o || typeof o !== 'object') return null; } catch { return null; }
  try { await N.storage.setData(BLOB, text); } catch { return text; }
  try { await N.filesystem.move(old, `${old}.migre`); } catch { /* gardée telle quelle : la copie AppData passe avant */ }
  return text;
}

function snapshot() {
  const out = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(PREFIX)) out[k] = localStorage.getItem(k);
  }
  return out;
}

export async function restoreLauncherStorage() {
  if (!inLauncher()) return false;
  let N;
  try { N = await loadClient(); } catch { return false; }
  const proto = Storage.prototype;
  const set = proto.setItem, rem = proto.removeItem;
  const before = lang();
  try { dataHome = await N.os.getPath('data'); } catch { dataHome = null; }
  let text = null;
  try { text = await N.storage.getData(BLOB); } catch { text = null; } // pas encore de sauvegarde dans AppData
  if (text === null || text === '') text = (await migrateOldSave(N)) ?? text;
  try {
    const saved = JSON.parse(text);
    if (saved && typeof saved === 'object') for (const [k, v] of Object.entries(saved)) if (k.startsWith(PREFIX) && typeof v === 'string') set.call(localStorage, k, v);
  } catch { /* premier lancement : rien de gardé */ }
  // La langue gardée (« mem.lang.v1 ») revient avec le reste : ce qui s'est affiché avant (bouton Mettre à jour,
  // posé avant le démarrage) se remet dans la bonne langue (événement « mem:lang », site/js/i18n.js).
  if (lang() !== before) document.dispatchEvent(new CustomEvent('mem:lang', { detail: lang() }));
  // Écritures enchaînées : la dernière gagne toujours, sans écritures concurrentes du fichier.
  const persist = () => { if (frozen) return; const data = JSON.stringify(snapshot()); chain = chain.then(() => N.storage.setData(BLOB, data)).catch(() => {}); };
  proto.setItem = function (k, v) { set.call(this, k, v); if (this === localStorage && String(k).startsWith(PREFIX)) persist(); };
  proto.removeItem = function (k) { rem.call(this, k); if (this === localStorage && String(k).startsWith(PREFIX)) persist(); };
  return true;
}

// « Tout réinitialiser » (Profil) : efface toutes les clés mem.* de localStorage et, dans l'application, vide la
// sauvegarde gardée par Neutralino dans AppData (mem_local.neustorage réécrit en « {} » ; storage.clear/removeData ne
// sont pas dans nativeAllowList, setData suffit) et efface l'ancienne sauvegarde à côté de l'exe et sa copie
// « .migre » s'il en reste (sinon elle pourrait revenir). Sauvegarde AppData présente (« {} ») : rien n'est repris. Ne touche à aucun fichier : downloads/, installs/ et backups/ restent (les
// manifestes servent à désinstaller, les archives sont reconnues par nom et taille). Ensuite, plus rien n'est écrit
// sous mem.* jusqu'à la relance (main.js relance l'exe, ou recharge la page dans le navigateur).
// Rend 'launcher' ou 'browser' ; lève une erreur si le fichier de Neutralino n'a pas pu être vidé.
export async function resetEverything() {
  const proto = Storage.prototype;
  if (!frozen) {
    frozen = true;
    const set = proto.setItem;
    proto.setItem = function (k, v) { if (this === localStorage && String(k).startsWith(PREFIX)) return; set.call(this, k, v); };
  }
  const keys = [];
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(PREFIX)) keys.push(k); }
  for (const k of keys) localStorage.removeItem(k); // persist() ne réécrit plus rien (frozen)
  if (!inLauncher()) return 'browser';
  const N = await loadClient();
  const done = chain.catch(() => {}).then(() => N.storage.setData(BLOB, '{}'));
  chain = done.catch(() => {});
  await done;
  const old = saveLocation()?.old;
  if (old) for (const f of [old, `${old}.migre`]) await N.filesystem.remove(f).catch(() => {}); // absent : rien à faire
  return 'launcher';
}
