// Données gardées entre deux lancements de l'application Windows (docs/launcher.md, « Port et données »).
//
// Le serveur local de Neutralino prend un port différent à chaque lancement (port 0) : avec un port fixe,
// Windows laissait une deuxième instance prendre le même port (SO_REUSEADDR) et la fenêtre parlait au
// mauvais serveur (NE_CL_IVCTOKN). Mais localStorage dépend de l'adresse, port compris : il repart vide.
// Donc, dans l'application, toutes les clés localStorage « mem.* » sont recopiées dans le stockage de
// Neutralino (un fichier dans le dossier de l'application) à chaque écriture, et remises au démarrage,
// avant que l'application ne lise son profil. Dans le navigateur, rien ne change.
import { inLauncher, loadClient } from './updater.js';
import { lang } from './i18n.js';

const PREFIX = 'mem.';
const BLOB = 'mem_local'; // clé Neutralino.storage : lettres, chiffres, _ et - seulement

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
  try {
    const saved = JSON.parse(await N.storage.getData(BLOB));
    if (saved && typeof saved === 'object') for (const [k, v] of Object.entries(saved)) if (k.startsWith(PREFIX) && typeof v === 'string') set.call(localStorage, k, v);
  } catch { /* premier lancement : rien de gardé */ }
  // La langue gardée (« mem.lang.v1 ») revient avec le reste : ce qui s'est affiché avant (bouton Mettre à jour,
  // posé avant le démarrage) se remet dans la bonne langue (événement « mem:lang », site/js/i18n.js).
  if (lang() !== before) document.dispatchEvent(new CustomEvent('mem:lang', { detail: lang() }));
  // Écritures enchaînées : la dernière gagne toujours, sans écritures concurrentes du fichier.
  let chain = Promise.resolve();
  const persist = () => { const data = JSON.stringify(snapshot()); chain = chain.then(() => N.storage.setData(BLOB, data)).catch(() => {}); };
  proto.setItem = function (k, v) { set.call(this, k, v); if (this === localStorage && String(k).startsWith(PREFIX)) persist(); };
  proto.removeItem = function (k) { rem.call(this, k); if (this === localStorage && String(k).startsWith(PREFIX)) persist(); };
  return true;
}
