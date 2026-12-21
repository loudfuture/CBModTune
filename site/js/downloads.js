// Onglet « Téléchargements », voir docs/launcher.md. L'ensemble choisi, groupé comme dans le launcher (preset, mode
// graphique, outils : spec §20 point 39, regroupement pur dans dl-core.js), avec un seul contrôle global
// Tout télécharger / Pause / Reprendre / Arrêter ; aucun bouton qui retire un seul mod (la liste suit les choix).
//
// Entrée générique : une liste [{ key, kind, label, nexusId|null, parent?, hints? }] (dans l'application, main.js
// passe resolveInstall(...).items du moteur ; hints = choix d'installation du mod, pour pré-cocher ses fichiers).
// Une ligne par élément ; dans chaque ligne, les VRAIS fichiers du mod donnés par l'API de Nexus (principal,
// optionnels, divers…), cochables : le dernier fichier principal est coché par défaut, plus les optionnels qui
// portent le nom d'un choix d'installation. Chaque fichier coché est téléchargé, avec son propre état.
//
// - Premium : l'API donne le lien, CBModTune télécharge.
// - Compte gratuit : « Ouvrir sur Nexus », l'utilisateur clique « Mod Manager Download » pour chaque fichier,
//   colle le lien nxm:// ici ; CBModTune demande alors le lien à l'API avec la clé du lien nxm (seule voie permise).
// - Dans l'application : curl (programme de Windows) écrit dans <dossier de CBModTune.exe>/downloads/ ; taille vérifiée.
//   Dans le navigateur : un lien que le navigateur télécharge lui-même.
// Une seule demande à la fois (file d'attente), chaque demande part d'un clic.
import { inLauncher, loadClient } from './updater.js';
import {
  nexusAccount, nexusRequiredMessage, listFiles, downloadLinks, visibleFiles, fileSize, formatSize,
  sizeMatches, sanitizeFileName, parseNxm, nxmExpired, allowedDownloadUrl, downloadTestBase, nexusFilesPage,
  quotaLine, NexusError, TXT,
} from './nexus.js';
import { tr, lang } from './i18n.js';
import { groupItems, groupProgress, itemPercent, controls, resumePlan, resumeFailed, readPause } from './dl-core.js';
import * as O from './options-core.js';
import { guide, carryOver, resuggest, defaultLangs, plainText, MOD_LANGS } from './files-core.js';

const STORE = 'mem.downloads.v2';
const STORE_V1 = 'mem.downloads.v1';
const SELF_STORE = 'mem.selfinstalled.v1'; // clés des éléments « installés par toi » (sans CBModTune)

// ---------------------------------------------------------------- fonctions pures (tests unitaires)

// Éléments à télécharger d'après la sélection : d'abord les outils demandés (requires → frameworks), puis les mods.
export function itemsFromSelection(cat, selection) {
  const mods = (selection ?? []).map((id) => cat.mods.find((m) => m.id === id)).filter(Boolean);
  const nid = (x) => (Number.isInteger(x?.nexus_id) && x.nexus_id > 0 ? x.nexus_id : null);
  const fws = [];
  for (const m of mods) for (const f of m.requires ?? []) if (!fws.includes(f)) fws.push(f);
  const tools = fws.map((id) => {
    const fw = (cat.frameworks ?? []).find((x) => x.id === id);
    const users = mods.filter((m) => (m.requires ?? []).includes(id)).map((m) => m.name);
    return { key: `fw:${id}`, kind: 'framework', label: fw?.label ?? id, nexusId: nid(fw), parent: users };
  });
  return [...tools, ...mods.map((m) => ({ key: m.id, kind: 'mod', label: m.name, nexusId: nid(m) }))];
}

// Programme lancé : toujours le même, sans argument variable (la demande passe par l'entrée standard).
// Doit correspondre à commandAllowList (neutralino.config.json).
export const CURL_WINDOWS = 'C:\\Windows\\System32\\curl.exe';
export const CURL_LINUX = '/usr/bin/curl'; // version d'essai seulement (binaire Linux, tests)
export function curlCommand(os) {
  return `"${os === 'Windows' ? CURL_WINDOWS : CURL_LINUX}" --config -`;
}

const cfgStr = (s) => {
  const v = String(s);
  if (/[\u0000-\u001f\u007f]/.test(v)) throw new Error('caractère interdit');
  return `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
};

// Configuration curl envoyée sur l'entrée standard (« curl --config - ») : rien ne passe par la ligne de
// commande ni par cmd.exe. https seulement (redirections comprises), sauf version d'essai (allowHttp).
// resume : reprendre le fichier partiel déjà là (« continue-at = - », curl part de sa taille ; voir resumePlan).
export function buildCurlConfig({ url, output, maxBytes = null, allowHttp = false, resume = false }) {
  const proto = allowHttp ? '=http,https' : '=https';
  const lines = [
    `url = ${cfgStr(url)}`,
    `output = ${cfgStr(output)}`,
    'create-dirs',
    'fail',
    'location',
    'max-redirs = 5',
    `proto = "${proto}"`,
    `proto-redir = "${proto}"`,
    'connect-timeout = 30',
    'speed-limit = 1',
    'speed-time = 120',
    'progress-bar',
    'write-out = "MEMDONE %{http_code} %{size_download}\\n"',
  ];
  if (Number.isInteger(maxBytes) && maxBytes > 0) lines.push(`max-filesize = ${maxBytes}`);
  if (resume) lines.push('continue-at = "-"');
  return lines.join('\n') + '\n';
}

// Dernier pourcentage écrit par la barre de progression de curl dans un morceau de sa sortie d'erreur.
export function curlProgress(chunk) {
  const all = [...String(chunk ?? '').matchAll(/(\d{1,3}(?:[.,]\d)?)\s*%/g)];
  if (!all.length) return null;
  const v = Number(all[all.length - 1][1].replace(',', '.'));
  return v >= 0 && v <= 100 ? v : null;
}

// Ligne finale « MEMDONE <code http> <octets reçus> » (write-out) ; null si absente.
export function parseCurlDone(stdout) {
  const m = /MEMDONE (\d{3}) (\d+)/.exec(String(stdout ?? ''));
  return m ? { http: Number(m[1]), size: Number(m[2]) } : null;
}

// Code de sortie de curl → phrase simple.
export function curlErrorText(code, done, stderr = '') {
  if (code !== 22 && /not recognized|cannot find|n'est pas reconnu|introuvable|no such file|not found/i.test(stderr)) {
    return tr('Le programme curl de Windows est introuvable. Il faut Windows 10 à jour ou Windows 11.', 'Windows\' curl program can\'t be found. You need an up-to-date Windows 10 or Windows 11.');
  }
  if (code === 22) {
    const h = done?.http ?? 0;
    if (h === 403 || h === 410) return tr('Le lien de Nexus a expiré. Clique sur « Réessayer ».', 'The Nexus link has expired. Click "Retry".');
    if (h === 404) return TXT.notFound;
    return tr(`Le serveur de Nexus a refusé le fichier (code ${h || 'inconnu'}).`, `Nexus's server refused the file (code ${h || 'unknown'}).`);
  }
  if ([5, 6, 7, 28, 35, 52, 55, 56].includes(code)) return tr('La connexion s\'est coupée pendant le téléchargement. Réessaie.', 'The connection dropped during the download. Try again.');
  if (code === 23) return tr('CBModTune n\'a pas pu écrire le fichier dans son dossier downloads.', 'CBModTune couldn\'t write the file to its downloads folder.');
  if (code === 63) return tr('Le fichier est plus gros que ce que Nexus annonçait. Il a été effacé.', 'The file is bigger than Nexus announced. It was deleted.');
  if (code === 1) return tr('Le lien n\'est pas sûr (pas en https). Rien n\'a été téléchargé.', 'The link isn\'t safe (not https). Nothing was downloaded.');
  return tr(`Le téléchargement a échoué (code ${code}). Réessaie.`, `The download failed (code ${code}). Try again.`);
}

// Détail technique ajouté à une erreur (pour comprendre un échec sous Windows) : code de sortie et dernière
// ligne utile de la sortie d'erreur, sans barre de progression, raccourcie. Jamais la clé : elle n'est jamais
// donnée à curl ni aux autres programmes, et toute suite qui y ressemblerait (apikey=…, key=…) est masquée.
export function processDetail(code, stderr = '') {
  const lines = String(stderr ?? '').replace(/\r/g, '\n').split('\n').map((l) => l.trim())
    .filter((l) => l && !/^[#\s\d.,%O=-]*$/.test(l) && !/^\s*%\s+Total/.test(l));
  let last = (lines[lines.length - 1] ?? '').replace(/((?:api)?key|expires|md5)=([^&\s"]+)/gi, '$1=…').slice(0, 200);
  return `code ${code}${last ? `${tr(' : ', ': ')}${last}` : ''}`;
}

// Anciennes données (un fichier par mod, mem.downloads.v1) → nouvelle forme (plusieurs fichiers par mod).
export function migrateDone(v1) {
  const out = {};
  if (!v1 || typeof v1 !== 'object' || Array.isArray(v1)) return out;
  for (const [key, d] of Object.entries(v1)) {
    if (!d || !Number.isInteger(d.fileId) || typeof d.path !== 'string') continue;
    out[key] = { nexusId: d.nexusId ?? null, checked: [d.fileId], files: { [d.fileId]: { name: d.name, fileName: d.name, path: d.path, size: d.size ?? null, at: d.at ?? null, category: 'MAIN', label: d.name } } };
  }
  return out;
}

// État d'une ligne (un mot pour data-dl-status) d'après l'état de ses fichiers cochés.
// paused : les téléchargements sont en pause (contrôle global) ; pausedKey : la ligne attendait quand la pause a été
// gardée (après un redémarrage, la file est vide). Une ligne en pause n'est jamais « done » tant qu'il lui manque un fichier.
const BUSY = new Set(['queued', 'linking', 'downloading']);
export function rowStatus({ nexusId, listing, rowQueued, error, checked, states, paused = false, pausedKey = false, self = false }) {
  if (self) return 'self'; // « installé par toi » : rien à télécharger, jamais en pause
  if (!nexusId) return 'nolink';
  if (listing) return 'listing';
  const st = [...checked].map((id) => states.get(id)?.status ?? 'idle');
  if (st.includes('downloading')) return 'downloading';
  if (st.includes('linking')) return 'linking';
  if (paused && (rowQueued || st.includes('queued') || (pausedKey && !st.includes('error') && !(st.length && st.every((s) => s === 'done'))))) return 'paused';
  if (rowQueued || st.includes('queued')) return 'queued';
  if (error || st.includes('error')) return 'error';
  if (st.includes('needs-nxm')) return 'needs-nxm';
  if (st.length && st.every((s) => s === 'done')) return 'done';
  if (st.length && st.every((s) => s === 'done' || s === 'link-ready')) return 'link-ready';
  if (st.includes('cancelled')) return 'cancelled';
  return 'idle';
}

// ---------------------------------------------------------------- état

// changed : appelé quand les fichiers choisis ou leur état changent (la barre d'action recompte tout de suite) ;
// choicesHtml(item) : les choix d'installation d'un mod (voix, langues…), affichés sous sa ligne.
// openModal(title, body, foot) : fenêtre des fichiers d'un mod ; inGame(key) : identifiants des fichiers de cet
// élément dans le jeu (manifestes de CBModTune, install.js) ; choicesSummary(item) : ses choix en une ligne ;
// groupLinks : cible du lien « Changer » de chaque groupe.
let opts = { getItems: () => [], game: 'cyberpunk2077', rerender: () => {}, extraHtml: () => '', changed: () => {}, choicesHtml: () => '', choicesOf: () => [], build: () => null, setLangs: () => {},
  openModal: () => {}, inGame: () => new Set(), choicesSummary: () => '', groupLinks: {} };
const rows = new Map();   // key → état de la ligne
const extra = [];         // éléments ajoutés par un lien nxm d'un mod hors de la liste
const queue = [];         // { key, fileId|null, nxm, force }
let working = false;
let banner = null;        // { tone: 'bad' | 'warn' | 'ok', text, settings?: true }
let pasteMsg = null;      // { tone, text }
let loaded = false;
let done = {};            // téléchargements terminés (mem.downloads.v2)
// Pause / Reprendre / Arrêter, pour tout l'ensemble (spec §20 point 39). En pause, la file est gardée et rien ne part ;
// un fichier interrompu garde son .part (repris par curl si c'est sûr, sinon recommencé). La pause est gardée entre deux
// lancements (mem.downloads.pause.v1 : les lignes qui attendaient), la file elle-même ne l'est pas.
const PAUSE_STORE = 'mem.downloads.pause.v1';
let paused = false;
let pausedKeys = new Set();
let pauseLoaded = false;
let currentJob = null;    // travail en cours (pour remettre un fichier interrompu en tête de file)

function loadDone() {
  if (loaded) return;
  loaded = true;
  try { done = JSON.parse(localStorage.getItem(STORE)); } catch { done = null; }
  if (!done || typeof done !== 'object' || Array.isArray(done)) {
    let v1 = null;
    try { v1 = JSON.parse(localStorage.getItem(STORE_V1)); } catch { v1 = null; }
    done = migrateDone(v1);
    if (Object.keys(done).length) saveDone();
  }
}
function loadPause() {
  if (pauseLoaded) return;
  pauseLoaded = true;
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem(PAUSE_STORE)); } catch { raw = null; }
  const st = readPause(raw);
  paused = st.paused; pausedKeys = new Set(st.keys);
}
function savePause() {
  try {
    if (paused && pausedKeys.size) localStorage.setItem(PAUSE_STORE, JSON.stringify({ paused: true, keys: [...pausedKeys] }));
    else localStorage.removeItem(PAUSE_STORE);
  } catch { /* stockage indisponible */ }
}
function saveDone() { try { localStorage.setItem(STORE, JSON.stringify(done)); } catch { /* stockage indisponible */ } }

// « Je l'ai déjà installé moi-même » : CBModTune ne le télécharge pas, ne l'installe pas, ne le compte pas
// (desiredFiles → self, sync-core.js). Réversible. CBModTune ne vérifie pas ce qu'il y a dans le jeu.
let selfKeys = null;
function loadSelf() {
  if (selfKeys) return selfKeys;
  try { const a = JSON.parse(localStorage.getItem(SELF_STORE)); selfKeys = new Set(Array.isArray(a) ? a.filter((k) => typeof k === 'string') : []); } catch { selfKeys = new Set(); }
  return selfKeys;
}
export const isSelfInstalled = (key) => loadSelf().has(key);
export const selfInstalledKeys = () => [...loadSelf()];
export function setSelfInstalled(key, on) {
  const s = loadSelf();
  if (on) s.add(key); else s.delete(key);
  try { localStorage.setItem(SELF_STORE, JSON.stringify([...s])); } catch { /* stockage indisponible */ }
  if (rows.has(key)) refresh(key); else opts.changed();
  optChanged();
}
// Quelque chose a changé dans un bloc d'options (fenêtre des fichiers, étape options d'Installer) : on le redessine.
function optChanged() { document.dispatchEvent(new CustomEvent('mem:opt')); }

function allItems() {
  const items = opts.getItems() ?? [];
  const keys = new Set(items.map((i) => i.key));
  return [...items, ...extra.filter((i) => !keys.has(i.key))];
}

function fstate(r, fileId) {
  let f = r.states.get(fileId);
  if (!f) { f = { status: 'idle', progress: null, error: null, path: null, link: null, procId: null, cancelled: false }; r.states.set(fileId, f); }
  return f;
}

function rowFor(item) {
  let r = rows.get(item.key);
  if (!r) {
    r = { key: item.key, files: null, checked: new Set(), states: new Map(), listing: false, rowQueued: false, error: null, cancelled: false, hints: item.hints ?? [] };
    const d = done[item.key];
    if (d && d.nexusId === item.nexusId) {
      // La liste des fichiers lue la dernière fois et les cases cochées sont gardées (mem.downloads.v2) : les choix
      // de parties survivent à un redémarrage, sans redemander la liste à Nexus.
      if (Array.isArray(d.listed)) { r.files = d.listed; r.listedAt = d.listedAt ?? null; }
      if (inLauncher()) for (const [id, f] of Object.entries(d.files ?? {})) Object.assign(fstate(r, Number(id)), { status: 'done', path: f.path, doneAt: f.at });
      const ids = Array.isArray(d.checked) ? d.checked : Object.keys(d.files ?? {}).map(Number);
      r.checked = new Set(ids.filter((id) => Number.isInteger(id) && (r.states.has(id) || r.files?.some((f) => f.file_id === id))));
      if (Array.isArray(d.hints)) r.hints = d.hints;
      if (Array.isArray(d.sug)) r.sug = d.sug;
    }
    rows.set(item.key, r);
  }
  r.item = item;
  // Un choix d'installation (voix, langue, variante) a changé : les cases suivent, si la liste est connue.
  const hints = item.hints ?? [];
  const moved = JSON.stringify(hints) !== JSON.stringify(r.hints);
  r.hints = hints;
  // Aussi : cases gardées d'une version d'avant le guide des fichiers (sug absent) — principal oublié, langues en trop.
  if (r.files && (moved || !r.sug)) { applyGuide(r); saveChecked(r); }
  r.status = rowStatus({ nexusId: item.nexusId, listing: r.listing, rowQueued: r.rowQueued, error: r.error, checked: r.checked, states: r.states, self: isSelfInstalled(item.key) });
  return r;
}
// Rôle de chaque fichier et cases conseillées (files-core.js), pour ce mod, ces choix, ces langues.
function guideOf(r) {
  const it = r.item;
  return guide(r.files ?? [], { kind: extra.some((x) => x.key === it.key) ? 'loose' : it.kind, label: it.label, hints: it.hints, avoid: it.avoid, langs: modLangs(), build: opts.build(),
    mods: () => allItems().filter((i) => i.kind !== 'framework').map((i) => i.label) });
}
function applyGuide(r) {
  const g = guideOf(r);
  r.checked = resuggest(r.checked, r.sug ?? null, g);
  r.sug = [...g.suggested];
}
// Liste lue (ou relue) chez Nexus : les cases passent aux fichiers qui remplacent les anciens, puis suivent le conseil.
async function readFiles(r) {
  const before = r.files;
  const files = await listFiles(opts.game, r.item.nexusId);
  if (before) {
    r.checked = carryOver(r.checked, before, files);
    if (r.sug) r.sug = [...carryOver(r.sug, before, files)];
  }
  r.files = files; r.listedAt = Date.now(); r.hints = r.item.hints ?? [];
  applyGuide(r);
  saveChecked(r);
}

// Langues du contenu des mods (voix, traductions) : une seule question, pour tous les mods (mem.modlangs.v1).
const LANGS_STORE = 'mem.modlangs.v1';
let langsCache = null;
function savedLangs() {
  if (langsCache) return langsCache;
  let a = null;
  try { a = JSON.parse(localStorage.getItem(LANGS_STORE)); } catch { a = null; }
  a = Array.isArray(a) ? MOD_LANGS.map((l) => l.id).filter((id) => a.includes(id)) : [];
  return (langsCache = a.length ? a : null);
}
export const langsAnswered = () => !!savedLangs();
export const modLangs = () => savedLangs() ?? defaultLangs(navigator.languages?.length ? [...navigator.languages] : [navigator.language], lang());
export function setModLangs(ids) {
  const list = MOD_LANGS.map((l) => l.id).filter((id) => ids.includes(id));
  if (!list.length) return;
  langsCache = list;
  try { localStorage.setItem(LANGS_STORE, JSON.stringify(list)); } catch { /* stockage indisponible */ }
  opts.setLangs(list); // les choix de langue du catalogue suivent (main.js)
  for (const it of allItems()) { const r = rowFor(it); if (r.files) { applyGuide(r); saveChecked(r); } }
  refreshAll();
  optChanged();
}
const statusOf = (r) => (r.status = rowStatus({ nexusId: r.item.nexusId, listing: r.listing, rowQueued: r.rowQueued, error: r.error, checked: r.checked, states: r.states, paused, pausedKey: pausedKeys.has(r.key), self: isSelfInstalled(r.key) }));

export function downloadDir() {
  return inLauncher() && window.NL_PATH ? `${window.NL_PATH}/downloads` : null;
}
const showPath = (p) => (window.NL_OS === 'Windows' ? String(p).replace(/\//g, '\\') : String(p));

// Fichiers téléchargés d'un élément (dans l'application), cochés seulement : c'est ce que l'installation copiera.
// [{ fileId, label, fileName, category, version, path, size }]
export function downloadedFor(item) {
  loadDone();
  if (!inLauncher() || !item?.nexusId) return [];
  const d = done[item.key];
  if (!d || d.nexusId !== item.nexusId) return [];
  const r = rows.get(item.key);
  const checked = r ? r.checked : new Set(Array.isArray(d.checked) ? d.checked : Object.keys(d.files ?? {}).map(Number));
  return Object.entries(d.files ?? {}).map(([id, f]) => ({ fileId: Number(id), label: f.label ?? f.name, fileName: f.fileName ?? f.name, category: f.category ?? null, version: f.version ?? null, path: f.path, size: f.size ?? null }))
    .filter((f) => checked.has(f.fileId) && typeof f.path === 'string');
}
// Un téléchargement est-il en cours ? (l'installation attend qu'il n'y en ait plus). En pause, rien ne tourne :
// Installer peut partir, et reprend lui-même les téléchargements (ensureDownloads).
export const downloadsBusy = () => { loadPause(); return !paused && (working || queue.length > 0); };

// Ce que l'utilisateur a choisi pour chaque élément : les fichiers cochés (identifiants Nexus), avec leur catégorie ;
// files = null si la liste des fichiers n'est pas encore connue (CBModTune prendra le fichier principal).
// [{ key, kind, label, nexusId, files: number[] | null, categories: { id: 'MAIN'… } }] — sert à la barre d'action.
export function desiredFiles(items) {
  loadDone();
  return (items ?? []).map((it) => {
    const base = { key: it.key, kind: it.kind, label: it.label, nexusId: it.nexusId ?? null, ...(isSelfInstalled(it.key) ? { self: true } : {}) };
    if (!it.nexusId) return { ...base, files: null, categories: {} };
    const r = rowFor(it);
    const d = done[it.key]?.nexusId === it.nexusId ? done[it.key] : null;
    if (!r.files && !r.checked.size) return { ...base, files: null, categories: {} };
    const categories = {};
    for (const id of r.checked) {
      const f = r.files?.find((x) => x.file_id === id);
      categories[id] = String(f?.category_name ?? d?.files?.[id]?.category ?? '').toUpperCase() || null;
    }
    return { ...base, files: [...r.checked], categories };
  });
}

// Installer : télécharge tout seul ce qui manque pour ces éléments (liste des fichiers d'abord si besoin, puis
// chaque fichier coché pas encore téléchargé), en suivant la file habituelle (un appel à la fois, quotas lus).
// onProgress({ done, total, label, percent }) ; rend { problems: [{ key, label, why }] } une fois la file vide.
export async function ensureDownloads(keys, onProgress = () => {}) {
  loadDone();
  loadPause();
  // Installer lancé pendant une pause : c'est une demande de télécharger, on reprend (spec §20 point 39).
  if (paused) resumeAll();
  const items = allItems();
  const list = keys.map((k) => items.find((i) => i.key === k)).filter((i) => i && i.nexusId && !isSelfInstalled(i.key));
  for (const it of list) {
    const r = rowFor(it);
    if (BUSY.has(statusOf(r)) || r.listing) continue;
    const missing = !r.files || [...r.checked].some((id) => r.states.get(id)?.status !== 'done') || !r.checked.size;
    if (missing) enqueue(it.key);
  }
  const report = () => {
    const rs = list.map((it) => rows.get(it.key));
    const finished = rs.filter((r) => !BUSY.has(statusOf(r)) && !r.listing);
    const cur = rs.find((r) => BUSY.has(r.status) || r.listing);
    const st = cur ? [...cur.checked].map((id) => cur.states.get(id)).filter(Boolean) : [];
    const percent = st.length ? Math.floor(st.reduce((a, s) => a + (s.status === 'done' ? 100 : s.progress ?? 0), 0) / st.length) : null;
    onProgress({ done: finished.length, total: rs.length, label: cur?.item.label ?? '', percent });
  };
  report();
  // Fenêtre de progression d'Installer : le même contrôle Pause / Reprendre / Arrêter, sous la ligne de progression.
  const host = document.querySelector('#modal [data-inst-progress]');
  if (host && active() && !host.parentElement.querySelector('[data-dl-control]')) host.insertAdjacentHTML('afterend', `<div class="dl-control" data-dl-control>${controlHtml(true)}</div>`);
  while (working || queue.length) { await new Promise((res) => setTimeout(res, 250)); report(); }
  for (const el of document.querySelectorAll('#modal [data-dl-control]')) el.remove();
  const problems = [];
  for (const it of list) {
    const r = rows.get(it.key);
    statusOf(r);
    if (r.status === 'done') continue;
    let why;
    if (r.status === 'needs-nxm') why = tr('compte gratuit : télécharge ce fichier dans Téléchargements (« Ouvrir sur Nexus », puis colle le lien)', 'free account: download this file in Downloads ("Open on Nexus", then paste the link)');
    else if (r.status === 'error') why = r.error ?? [...r.checked].map((id) => r.states.get(id)).find((s) => s?.status === 'error')?.error ?? tr('le téléchargement a échoué', 'the download failed');
    else if (r.status === 'cancelled') why = tr('téléchargement arrêté', 'download stopped');
    else if (r.status === 'link-ready') why = tr('dans le navigateur, le fichier se télécharge à la main', 'in the browser, you download the file yourself');
    else if (!r.checked.size) why = tr('aucun fichier coché', 'no file checked');
    else why = tr('pas téléchargé', 'not downloaded');
    problems.push({ key: it.key, label: it.label, why });
  }
  return { problems };
}

// ---------------------------------------------------------------- rendu

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const attr = esc;
const CAT_FR = { MAIN: ['principal', 'main'], UPDATE: ['mise à jour', 'update'], OPTIONAL: ['optionnel', 'optional'], OPTION: ['optionnel', 'optional'], MISCELLANEOUS: ['divers', 'misc'], PATCH: ['correctif', 'patch'] };
const catFr = (f) => {
  const c = CAT_FR[String(f.category_name ?? f.category ?? '').toUpperCase()];
  return c ? tr(...c) : String(f.category_name ?? f.category ?? tr('autre', 'other')).toLowerCase();
};
const fileNo = (id) => tr(`Fichier n°${id}`, `File #${id}`);

// Fichiers à montrer : ceux de Nexus (sans anciennes versions), plus ceux déjà téléchargés qui n'y sont plus.
function shownFiles(r) {
  const list = r.files ? visibleFiles(r.files) : [];
  const d = done[r.key]?.files ?? {};
  const ids = new Set(list.map((f) => f.file_id));
  for (const [id, f] of Object.entries(d)) {
    if (ids.has(Number(id))) continue;
    if (!r.files || r.states.get(Number(id))?.status === 'done') list.push({ file_id: Number(id), name: f.label ?? f.name, file_name: f.fileName, category_name: f.category ?? '', version: f.version, size_in_bytes: f.size ?? undefined });
  }
  for (const id of r.checked) if (!list.some((f) => f.file_id === id)) list.push({ file_id: id, name: fileNo(id), category_name: '' });
  return list;
}
const fileOf = (r, id) => r.files?.find((f) => f.file_id === id) ?? shownFiles(r).find((f) => f.file_id === id) ?? null;

const barHtml = (p, cls = '') => `<div class="dl-bar${cls}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.floor(p)}"><span style="width:${Math.max(0, Math.min(100, p))}%"></span></div>`;

// Navigateur : un fichier dont le lien est prêt se télécharge par le navigateur (lien sur la ligne).
// Les fichiers d'un mod se voient et se choisissent dans la fenêtre « Fichiers » (showFiles), seulement là.
function linksHtml(r) {
  const ready = [...r.checked].map((id) => [id, r.states.get(id)]).filter(([, s]) => s?.status === 'link-ready' && s.link);
  if (!ready.length) return '';
  return ready.map(([id, s]) => {
    const f = fileOf(r, id);
    const name = ready.length > 1 ? ` (${esc(f?.name ?? f?.file_name ?? fileNo(id))})` : '';
    return `<a href="${attr(s.link)}" target="_blank" rel="noopener noreferrer" data-dl-link data-dl-fid="${id}">${tr('Télécharger le fichier', 'Download the file')}${name}</a>`;
  }).join(' ');
}

// État d'un élément en un mot (couleur doublée du mot, §3) : Prêt ou Installé par toi (vert), N % ou En pause (gris),
// À ouvrir sur Nexus (ambre), Erreur (rouge).
function stateHtml(r) {
  const t = (tone, word, more = '', title = '') => `<span class="tag ${tone}"${title ? ` title="${attr(title)}"` : ''}>${esc(word)}</span>${more ? `<span class="dl-more"> · ${more}</span>` : ''}`;
  const n = r.checked.size;
  const files = [...r.checked].map((id) => r.states.get(id)).filter(Boolean);
  const pct = itemPercent(r.status, files);
  switch (r.status) {
    case 'nolink': return t('plain', tr('Sans lien Nexus', 'No Nexus link'), '', tr('pas d\'adresse Nexus connue pour ce mod', 'no known Nexus page for this mod'));
    case 'self': return t('ok', tr('Installé par toi', 'Installed by you'));
    case 'idle': return t('plain', tr('À télécharger', 'To download'), n || !r.files ? '' : tr('aucun fichier coché', 'no file checked'));
    case 'queued': return t('plain', tr('Dans la file', 'Queued'));
    case 'paused': return `${t('plain', pct ? tr(`En pause ${pct} %`, `Paused ${pct}%`) : tr('En pause', 'Paused'))}${pct ? barHtml(pct) : ''}`;
    case 'listing': return t('plain', tr('Lecture des fichiers…', 'Reading files…'));
    case 'linking': return t('plain', tr('Demande du lien…', 'Requesting link…'));
    case 'downloading': return `${t('plain', `${pct}${tr(' %', '%')}`)}${barHtml(pct)}`;
    case 'needs-nxm': return t('warn', tr('Compte gratuit : à ouvrir sur Nexus', 'Free account: open on Nexus'));
    case 'link-ready': return t('ok', tr('Lien prêt', 'Link ready'), linksHtml(r));
    case 'done': return t('ok', tr('Prêt', 'Ready'), n > 1 ? tr(`${n} fichiers`, `${n} files`) : '');
    case 'cancelled': return t('plain', tr('Arrêté', 'Stopped'));
    case 'error': return t('bad', tr('Erreur', 'Error'), `<span class="bad">${esc(r.error ?? files.find((s) => s.status === 'error')?.error ?? '')}</span>`);
    default: return '';
  }
}

// Boutons d'une ligne : aucun qui retire ou annule ce mod (la liste suit les choix ; Pause / Arrêter sont globaux).
// Restent : Fichiers (ouvre la fenêtre des fichiers du mod), Réessayer après une erreur, Ouvrir sur Nexus (compte
// gratuit). « Installé par toi » : seulement Fichiers (la fenêtre permet de le confier de nouveau à CBModTune).
function buttons(r) {
  if (!r.item.nexusId) return '';
  const k = attr(r.key);
  const out = [];
  if (r.status !== 'self') {
    const acc = nexusAccount();
    if (r.status === 'error') out.push(`<button class="btn small" data-dl-action="start" data-dl-key="${k}">${tr('Réessayer', 'Retry')}</button>`);
    if (acc.connected && !acc.premium && !['done', 'link-ready'].includes(r.status)) {
      out.push(`<a class="btn small" href="${attr(nexusFilesPage(opts.game, r.item.nexusId))}" target="_blank" rel="noopener noreferrer" data-dl-nexus>${tr('Ouvrir sur Nexus', 'Open on Nexus')}</a>`);
    }
  }
  out.push(`<button class="linkbtn dl-fbtn" data-dl-action="files" data-dl-key="${k}" ${r.status === 'listing' ? 'disabled' : ''}>${tr('Fichiers', 'Files')}</button>`);
  return out.join('');
}

const pasteTip = () => tr('Sur Nexus, « Mod Manager Download » pour le fichier voulu, copie le lien nxm://, colle-le ici.',
  'On Nexus, "Mod Manager Download" for the file you want, copy the nxm:// link, paste it here.');
const pasteMsgHtml = (key = null) => (pasteMsg && (pasteMsg.key ?? null) === key
  ? `<p class="notice ${pasteMsg.tone === 'bad' ? 'bad' : ''}" role="${pasteMsg.tone === 'bad' ? 'alert' : 'status'}"><b class="${pasteMsg.tone}">${esc(pasteMsg.text)}</b></p>` : '');

// Compte gratuit, ligne « À ouvrir sur Nexus » : le lien nxm:// se colle sur la ligne même du mod.
function rowPasteHtml(r) {
  const acc = nexusAccount();
  if (!acc.connected || acc.premium || r.status !== 'needs-nxm') return '';
  const k = attr(r.key);
  return `<div class="dl-wide dl-nxm-row nx-key"><input type="text" data-dl-nxm-input="${k}" autocomplete="off" spellcheck="false" placeholder="nxm://${attr(opts.game)}/mods/${r.item.nexusId}/files/…" title="${attr(pasteTip())}" aria-label="${tr('Lien nxm://', 'nxm:// link')}">
    <button class="btn small" data-dl-action="nxm" data-dl-key="${k}">${tr('Utiliser ce lien', 'Use this link')}</button>
    <div data-dl-paste-msg-row="${k}">${pasteMsgHtml(r.key)}</div></div>`;
}

function rowHtml(r) {
  const it = r.item;
  statusOf(r);
  // Outil : pour quel mod (un seul : son nom ; plusieurs : leur nombre, la liste en info-bulle).
  const parents = Array.isArray(it.parent) ? it.parent : it.parent ? [it.parent] : [];
  const parentHtml = !parents.length ? ''
    : parents.length === 1 ? `<span class="dl-for">${tr('pour', 'for')} ${esc(parents[0])}</span>`
    : `<span class="dl-for" title="${attr(parents.join(', '))}">${tr(`pour ${parents.length} mods`, `for ${parents.length} mods`)}</span>`;
  // Choix d'installation du mod (voix, langues…) : une ligne de résumé ; un clic ouvre la fenêtre des fichiers, où ils
  // se changent (comme dans l'étape options d'Installer).
  const sum = r.status === 'self' ? '' : opts.choicesSummary(it) ?? '';
  const sumHtml = sum ? `<button class="linkbtn dl-chsum" data-dl-action="choices" data-dl-key="${attr(r.key)}" data-dl-choices-sum="${attr(r.key)}">${esc(sum)}</button>` : '';
  return `<div class="dl-row" data-dl-row="${attr(r.key)}" data-dl-status="${r.status}">
    <div class="dl-name"><b>${esc(it.label)}</b>${it.nexusId ? ` <span class="faint dl-nid">${tr(`Nexus n°${it.nexusId}`, `Nexus #${it.nexusId}`)}</span>` : ''}${parentHtml}${sumHtml}</div>
    <div class="dl-state" data-dl-state>${stateHtml(r)}</div>
    <div class="dl-btns">${buttons(r)}</div>
    ${rowPasteHtml(r)}
  </div>`;
}

// ---- groupes : l'ensemble choisi (preset, mode graphique, outils), chacun avec son avancement

function groupHead(g) {
  const link = (l) => (l?.tab ? `data-tab="${attr(l.tab)}"` : l?.module ? `data-open-module="${attr(l.module)}"` : '');
  const change = (id) => { const a = link(opts.groupLinks?.[id]); return a ? ` <button class="linkbtn dl-change" ${a}>${tr('Changer', 'Change')}</button>` : ''; };
  switch (g.id) {
    case 'preset': return `<span class="dl-gk">Preset</span> <b data-dl-gname>${esc(g.name || 'Custom')}</b>${change('preset')}`;
    case 'graphics': return `<span class="dl-gk">${tr('Graphismes', 'Graphics')}</span> <b data-dl-gname>${esc(g.name)}</b>${change('graphics')}`;
    case 'tools': return `<span class="dl-gk">${tr('Outils nécessaires', 'Tools needed')}</span>`;
    default: return `<span class="dl-gk">${tr('Ajoutés par lien nxm://', 'Added by nxm:// link')}</span>`;
  }
}

function groupProgOf(g) {
  return groupProgress(g.items.map((it) => {
    const r = rowFor(it);
    statusOf(r);
    return { linked: !!it.nexusId, status: r.status, percent: itemPercent(r.status, [...r.checked].map((id) => r.states.get(id)).filter(Boolean)) };
  }));
}

function groupProgHtml(g) {
  const p = groupProgOf(g);
  if (!p.total) return `<span class="tag plain">${tr('Sans lien Nexus', 'No Nexus link')}</span>`;
  const word = tr(`${p.ready} / ${p.total} prêt${p.ready > 1 ? 's' : ''}`, `${p.ready} / ${p.total} ready`);
  return `<span class="tag ${p.complete ? 'ok' : 'plain'}">${p.complete ? '✓ ' : ''}${esc(word)}</span>${barHtml(p.percent, ` dl-gbar${p.complete ? ' full' : ''}`)}`;
}

function groupHtml(g) {
  const p = groupProgOf(g);
  return `<section class="dl-group" data-dl-group="${g.id}" data-dl-complete="${p.complete}">
    <header class="dl-gh"><div class="dl-gt">${groupHead(g)}</div><div class="dl-gp" data-dl-gprog>${groupProgHtml(g)}</div></header>
    <div class="dl-gl">${g.items.map((it) => rowHtml(rowFor(it))).join('')}</div>
  </section>`;
}

// ---- contrôle global : Tout télécharger, ou Pause + Arrêter, ou Reprendre + Arrêter

const active = () => working || queue.length > 0;
function controlHtml(inModal = false) {
  const c = controls({ paused, active: active() });
  if (inModal && c[0] === 'all') return '';
  const b = {
    all: `<button class="btn primary" data-dl-action="all">${tr('Tout télécharger', 'Download all')}</button>`,
    pause: `<button class="btn" data-dl-action="pause">${tr('Pause', 'Pause')}</button>`,
    resume: `<button class="btn primary" data-dl-action="resume">${tr('Reprendre', 'Resume')}</button>`,
    stop: `<button class="btn" data-dl-action="stop" title="${attr(tr('Vide la file ; les fichiers finis restent.', 'Empties the queue; finished files stay.'))}">${tr('Arrêter', 'Stop')}</button>`,
  };
  return `${paused ? `<span class="tag plain dl-paused" data-dl-paused>${tr('En pause', 'Paused')}</span>` : ''}${c.map((x) => b[x]).join('')}`;
}

function bannerHtml() {
  if (!banner) return '';
  const tone = banner.tone === 'bad' ? 'bad' : banner.tone === 'warn' ? 'warn' : 'ok';
  return `<div class="notice dl-banner ${tone === 'bad' ? 'bad' : ''}" role="${tone === 'bad' ? 'alert' : 'status'}" data-dl-banner-msg="${tone}">
    <b class="${tone}">${esc(banner.text)}</b>${banner.settings ? ` <button class="btn small" data-tab="reglages">${tr('Ouvrir Réglages', 'Open Settings')}</button>` : ''}</div>`;
}

// Compte gratuit : un champ pour coller un lien nxm:// de n'importe quel mod (hors de la liste aussi) ; les étapes
// sont dans l'info-bulle. Chaque ligne « À ouvrir sur Nexus » a aussi le sien.
function pasteHtml() {
  const acc = nexusAccount();
  if (!acc.connected || acc.premium) return '';
  return `<div class="dl-paste nx-key" title="${attr(pasteTip())}">
      <label for="dl-nxm">${tr('Lien nxm://', 'nxm:// link')}</label>
      <input type="text" id="dl-nxm" autocomplete="off" spellcheck="false" placeholder="nxm://cyberpunk2077/mods/…">
      <button class="btn small" data-dl-action="nxm">${tr('Utiliser ce lien', 'Use this link')}</button>
    </div>
    <div data-dl-paste-msg>${pasteMsgHtml()}</div>`;
}

function accountHtml() {
  const acc = nexusAccount();
  if (!acc.connected) return `<span class="tag bad">${tr('Pas connecté', 'Not connected')}</span> <button class="linkbtn" data-tab="reglages">${tr('Ajouter ta clé dans Réglages', 'Add your key in Settings')}</button>`;
  return `${esc(acc.name)}, ${acc.premium ? '<span class="tag ok">Premium</span>' : `<span class="tag plain">${tr('Compte gratuit', 'Free account')}</span>`} · <button class="linkbtn" data-tab="reglages">${tr('Réglages', 'Settings')}</button>`;
}

export function downloadsView() {
  loadDone();
  loadPause();
  const groups = groupItems(allItems());
  const dir = downloadDir();
  return `<div class="page dl-page">
    <header class="mhead"><div><h1>${tr('Téléchargements', 'Downloads')}</h1></div>
      <div class="actions-group"><button class="btn" data-opt-review>${tr('Options des mods', 'Mod options')}</button><div class="actions-group dl-control" data-dl-control>${controlHtml()}</div></div></header>
    <div data-dl-banner>${bannerHtml()}</div>
    <dl class="kv dl-facts">
      <dt>${tr('Compte Nexus', 'Nexus account')}</dt><dd data-dl-account>${accountHtml()}</dd>
      <dt>${tr('Dossier', 'Folder')}</dt><dd>${dir ? `<code>${esc(showPath(dir))}</code>` : tr('le dossier Téléchargements de ton navigateur', 'your browser\'s Downloads folder')}</dd>
      <dt>Quota</dt><dd data-dl-quota>${esc(quotaLine(true))}</dd>
    </dl>
    ${pasteHtml()}
    <div class="dl-list" data-dl-list>${groups.map(groupHtml).join('') || `<p class="empty">${tr('Ta sélection est vide : coche des mods pour les voir ici.', 'Your selection is empty: check some mods to see them here.')}</p>`}</div>
    ${opts.extraHtml()}
  </div>`;
}

// Met à jour une ligne (ou seulement les états) et l'en-tête, sans tout redessiner.
function refresh(key, onlyState = false) {
  const view = document.querySelector('.dl-page');
  if (!view) { refreshControls(); if (!onlyState) opts.changed(); return; }
  const r = rows.get(key);
  const el = r && view.querySelector(`[data-dl-row="${CSS.escape(key)}"]`);
  if (el) {
    statusOf(r);
    if (onlyState) {
      el.querySelector('[data-dl-state]').innerHTML = stateHtml(r);
      el.dataset.dlStatus = r.status;
    } else el.outerHTML = rowHtml(r);
  } else if (r) {
    opts.rerender();
    return;
  }
  refreshHead();
  if (!onlyState) opts.changed();
}
// Toutes les lignes visibles (pause, reprise, arrêt changent l'état de plusieurs lignes).
function refreshAll() {
  const view = document.querySelector('.dl-page');
  if (view) {
    for (const el of view.querySelectorAll('[data-dl-row]')) {
      const r = rows.get(el.dataset.dlRow);
      if (r?.item) { statusOf(r); el.outerHTML = rowHtml(r); }
    }
  }
  refreshHead();
  opts.changed();
}
function refreshControls() {
  for (const el of document.querySelectorAll('[data-dl-control]')) el.innerHTML = controlHtml(!el.closest('.dl-page'));
}
function refreshHead() {
  refreshControls();
  const view = document.querySelector('.dl-page');
  if (!view) return;
  const b = view.querySelector('[data-dl-banner]'); if (b) b.innerHTML = bannerHtml();
  const q = view.querySelector('[data-dl-quota]'); if (q) q.textContent = quotaLine(true);
  const p = view.querySelector('[data-dl-paste-msg]'); if (p) p.innerHTML = pasteMsgHtml();
  for (const el of view.querySelectorAll('[data-dl-paste-msg-row]')) el.innerHTML = pasteMsgHtml(el.dataset.dlPasteMsgRow);
  const groups = groupItems(allItems());
  for (const sec of view.querySelectorAll('[data-dl-group]')) {
    const g = groups.find((x) => x.id === sec.dataset.dlGroup);
    if (!g) continue;
    sec.querySelector('[data-dl-gprog]').innerHTML = groupProgHtml(g);
    sec.dataset.dlComplete = String(groupProgOf(g).complete);
  }
}

// ---------------------------------------------------------------- actions

function needAccount() {
  if (nexusAccount().connected) return false;
  banner = { tone: 'bad', text: nexusRequiredMessage(), settings: true };
  refreshHead();
  return true;
}

// Met une ligne en file : la liste des fichiers d'abord si besoin, puis chaque fichier coché.
function enqueue(key, { nxm = null, force = false } = {}) {
  const r = rows.get(key);
  if (!r || !r.item.nexusId || r.listing || r.rowQueued) return;
  if (!nxm && (BUSY.has(statusOf(r)))) return;
  r.error = null; r.cancelled = false; r.rowQueued = true;
  queue.push({ key, fileId: null, nxm, force });
  refresh(key);
  pump();
}

async function pump() {
  if (working || paused) return;
  working = true;
  refreshControls();
  try {
    while (queue.length && !paused) {
      const job = queue.shift();
      const r = rows.get(job.key);
      if (!r) continue;
      currentJob = job;
      await processJob(r, job);
      currentJob = null;
      refresh(r.key);
    }
  } finally { working = false; currentJob = null; refreshControls(); }
}

function stopAll(r, err) {
  // Quota épuisé : on arrête tout ce qui attendait (plus aucune demande jusqu'à la remise à zéro).
  for (const j of queue.splice(0)) {
    const q = rows.get(j.key);
    if (!q) continue;
    q.rowQueued = false;
    if (j.fileId !== null) { const s = q.states.get(j.fileId); if (s?.status === 'queued') s.status = 'idle'; }
    refresh(q.key);
  }
  banner = { tone: 'bad', text: err };
}

async function processJob(r, job) {
  const id = r.item.nexusId;
  if (job.fileId === null) {
    // Étape 1 : la liste des fichiers (si besoin), puis un travail par fichier coché.
    r.rowQueued = false;
    try {
      if (!r.files) {
        r.listing = true; refresh(r.key);
        await readFiles(r);
        r.listing = false;
        if (r.cancelled) { r.cancelled = false; return; }
      }
      if (job.nxm) r.checked.add(job.nxm.fileId);
      let targets = job.nxm ? [job.nxm.fileId] : [...r.checked];
      if (!job.nxm && !job.force) targets = targets.filter((fid) => !['done', 'link-ready'].includes(r.states.get(fid)?.status));
      if (!r.checked.size) throw new NexusError(r.files.length ? tr('Coche au moins un fichier.', 'Check at least one file.') : tr('Ce mod n\'a pas de fichier principal. Coche un fichier dans la liste.', 'This mod has no main file. Check a file in the list.'));
      const jobs = targets.map((fid) => ({ key: r.key, fileId: fid, nxm: job.nxm && job.nxm.fileId === fid ? job.nxm : null, force: !!job.force }));
      for (const j of jobs) Object.assign(fstate(r, j.fileId), { status: 'queued', error: null, progress: null, cancelled: false, link: null });
      queue.unshift(...jobs);
    } catch (e) {
      r.listing = false;
      r.error = e instanceof NexusError ? e.userMessage : TXT.odd;
      if (e instanceof NexusError && e.status === 429) stopAll(r, r.error);
    }
    return;
  }
  // Étape 2 : un fichier.
  const f = fstate(r, job.fileId);
  if (f.status !== 'queued') return;
  // Déjà dans downloads/ avec la taille annoncée par Nexus : adopté, sans demander de lien ni télécharger.
  // « Télécharger à nouveau » (force) et un lien nxm collé passent outre.
  if (!job.force && !job.nxm && await tryAdopt(r, job.fileId)) return;
  try {
    const acc = nexusAccount();
    if (!acc.connected) throw new NexusError(nexusRequiredMessage());
    if (!acc.premium && !job.nxm) { f.status = 'needs-nxm'; return; }
    if (job.nxm && nxmExpired(job.nxm)) throw new NexusError(TXT.linkExpired);
    f.status = 'linking'; refresh(r.key, true);
    const links = await downloadLinks(opts.game, id, job.fileId, job.nxm);
    if (f.cancelled) { f.status = 'cancelled'; return; }
    const url = links[0].URI;
    if (!allowedDownloadUrl(url, downloadTestBase())) throw new NexusError(tr('Le lien donné par Nexus n\'est pas à une adresse connue de Nexus. Rien n\'a été téléchargé.', 'The link Nexus gave isn\'t at a known Nexus address. Nothing was downloaded.'));
    if (inLauncher()) await curlDownload(r, job.fileId, url);
    else { f.status = 'link-ready'; f.link = url; }
  } catch (e) {
    f.status = 'error';
    f.error = e instanceof NexusError ? e.userMessage : tr('Le téléchargement a échoué. Réessaie.', 'The download failed. Try again.');
    if (e instanceof NexusError && e.status === 429) stopAll(r, f.error);
  }
}

// ---------------------------------------------------------------- application : curl

const procs = new Map(); // id du processus Neutralino → { r, f, out, err, finish }
let listening = false;

function onProcEvent(evt) {
  const { id, action, data } = evt.detail ?? {};
  const p = procs.get(id);
  if (!p) return;
  if (action === 'stdOut') p.out += data;
  else if (action === 'stdErr') {
    p.err = (p.err + data).slice(-4000);
    const v = curlProgress(data);
    if (v !== null && v !== p.f.progress) { p.f.progress = v; refresh(p.r.key, true); }
  } else if (action === 'exit') {
    procs.delete(id);
    p.finish({ code: Number(data), out: p.out, err: p.err });
  }
}

// Nom du fichier rangé dans downloads/ : le nom donné par Nexus, nettoyé ; préfixé du mod et du fichier
// s'il est déjà pris par un autre téléchargement.
function targetName(r, fileId, file) {
  let name = sanitizeFileName(file?.file_name, `nexus-${r.item.nexusId}-${fileId}.zip`);
  const taken = Object.entries(done).some(([k, d]) => Object.entries(d.files ?? {}).some(([fid, x]) => x.fileName === name && (k !== r.key || Number(fid) !== fileId)));
  if (taken) name = sanitizeFileName(`${r.item.nexusId}-${fileId} ${name}`, name);
  return name;
}

// Fichier partiel d'un fichier Nexus (dans downloads/) : le même nom à chaque essai, pour pouvoir le reprendre.
const partPath = (r, fileId) => `${downloadDir()}/${targetName(r, fileId, fileOf(r, fileId))}.part`;

// Lance curl avec cette configuration ; rend { code, out, err } à la sortie du processus (code -1 : pas lancé).
function runCurl(N, r, f, cfg) {
  return new Promise((resolve) => {
    N.os.spawnProcess(curlCommand(window.NL_OS)).then(async (proc) => {
      procs.set(proc.id, { r, f, out: '', err: '', finish: resolve });
      f.procId = proc.id;
      try {
        await N.os.updateSpawnedProcess(proc.id, 'stdIn', cfg);
        await N.os.updateSpawnedProcess(proc.id, 'stdInEnd');
      } catch {
        try { await N.os.updateSpawnedProcess(proc.id, 'exit'); } catch { /* déjà fini */ }
      }
    }, (e) => resolve({ code: -1, out: '', err: String(e?.code ?? e?.message ?? '') }));
  });
}

async function curlDownload(r, fileId, url) {
  const job = currentJob;
  const N = await loadClient();
  if (!listening) { await N.events.on('spawnedProcess', onProcEvent); listening = true; }
  const f = fstate(r, fileId);
  // Pause demandée pendant la demande du lien : le fichier reprend sa place en tête de file, rien n'est lancé.
  const requeue = () => { f.status = 'queued'; f.pausing = false; if (job) queue.unshift({ ...job }); };
  if (paused) { requeue(); return; }
  const file = fileOf(r, fileId);
  const expected = fileSize(file);
  const name = targetName(r, fileId, file);
  const final = `${downloadDir()}/${name}`;
  const part = `${final}.part`;
  const removePart = async () => { try { await N.filesystem.remove(part); } catch { /* absent */ } };
  // Un morceau déjà là (pause, coupure) : repris si la taille attendue est connue et qu'il est plus petit, sinon effacé.
  let offset = 0;
  try { offset = (await N.filesystem.getStats(part))?.size ?? 0; } catch { offset = 0; }
  let plan = resumePlan({ partBytes: offset, expectedBytes: expected?.bytes ?? null });
  if (plan === 'restart') { await removePart(); offset = 0; }
  const cfgFor = (resume) => buildCurlConfig({ url, output: part, maxBytes: expected ? expected.bytes + 1024 * 1024 : null, allowHttp: !!downloadTestBase(), resume });
  f.status = 'downloading'; f.part = part;
  f.progress = plan === 'resume' && expected?.bytes ? Math.floor((offset * 100) / expected.bytes) : 0;
  refresh(r.key, true);

  let res = await runCurl(N, r, f, cfgFor(plan === 'resume'));
  if (plan === 'resume' && !f.pausing && !f.cancelled && resumeFailed(res.code, parseCurlDone(res.out))) {
    // Le serveur ne sait pas reprendre : on recommence le fichier depuis zéro.
    await removePart(); offset = 0; plan = 'fresh'; f.progress = 0; refresh(r.key, true);
    res = await runCurl(N, r, f, cfgFor(false));
  }
  const { code } = res;
  f.procId = null;
  const info = parseCurlDone(res.out);
  if (code === -1) throw new NexusError(tr(`CBModTune n'a pas pu lancer le téléchargement (programme curl refusé ou absent). (Détail : ${res.err || 'aucun'})`, `CBModTune couldn't start the download (curl program refused or missing). (Details: ${res.err || 'none'})`));
  // Arrêter : le morceau est effacé, le fichier redevient « à télécharger ».
  if (f.cancelled) { await removePart(); Object.assign(f, { status: 'idle', progress: null, part: null, cancelled: false, pausing: false }); return; }
  // Pause : le processus a été arrêté ; le morceau reste (repris au départ suivant), le fichier attend en tête de file.
  if (f.pausing && code !== 0) { requeue(); return; }
  f.pausing = false;
  if (code !== 0 || !info || info.http < 200 || info.http >= 300) {
    await removePart(); f.part = null;
    throw new NexusError(`${curlErrorText(code, info, res.err)} (${tr('Détail : ', 'Details: ')}${processDetail(code, res.err)})`);
  }
  // Repris : curl n'a compté que la fin ; la taille vérifiée est celle du fichier entier.
  const total = (plan === 'resume' ? offset : 0) + info.size;
  if (!sizeMatches(expected, total)) {
    await removePart(); f.part = null;
    throw new NexusError(tr('Le fichier reçu n\'a pas la taille annoncée par Nexus. Il a été effacé. Réessaie.', 'The file received isn\'t the size Nexus announced. It was deleted. Try again.'));
  }
  try { await N.filesystem.remove(final); } catch { /* pas d'ancien fichier */ }
  try { await N.filesystem.move(part, final); } catch {
    await removePart(); f.part = null;
    throw new NexusError(tr('CBModTune n\'a pas pu ranger le fichier dans son dossier downloads.', 'CBModTune couldn\'t move the file into its downloads folder.'));
  }
  const at = new Date().toISOString();
  Object.assign(f, { status: 'done', path: final, progress: 100, doneAt: at, part: null });
  const d = (done[r.key] = done[r.key] && done[r.key].nexusId === r.item.nexusId ? done[r.key] : { nexusId: r.item.nexusId, files: {}, checked: [] });
  d.files[fileId] = { name, fileName: name, label: file?.name ?? name, category: file?.category_name ?? null, version: file?.version ?? null, path: final, size: total, at };
  saveChecked(r);
}

// ---------------------------------------------------------------- pause, reprise, arrêt (pour tout l'ensemble)

async function killAll(mark) {
  if (!procs.size || !inLauncher()) return;
  let N;
  try { N = await loadClient(); } catch { return; }
  for (const [id, p] of procs) {
    p.f[mark] = true;
    try { await N.os.updateSpawnedProcess(id, 'exit'); } catch { /* déjà fini */ }
  }
}

// Pause : plus rien ne part, la file est gardée ; curl est arrêté proprement, le .part reste.
function pauseAll() {
  loadPause();
  if (paused || !active()) return;
  const keys = new Set(queue.map((j) => j.key));
  if (currentJob) keys.add(currentJob.key);
  for (const r of rows.values()) if (r.rowQueued || r.listing || [...r.states.values()].some((s) => BUSY.has(s.status))) keys.add(r.key);
  paused = true; pausedKeys = keys; savePause();
  killAll('pausing');
  refreshAll();
}

// Reprendre : la file repart ; une ligne gardée d'un lancement précédent (file vide) est remise en file.
function resumeAll() {
  loadPause();
  if (!paused) return;
  const keys = [...pausedKeys];
  paused = false; pausedKeys = new Set(); savePause();
  const items = allItems();
  for (const k of keys) {
    const it = items.find((i) => i.key === k);
    if (!it || !it.nexusId) continue;
    const r = rowFor(it);
    const waiting = r.rowQueued || r.listing || queue.some((j) => j.key === k) || [...r.states.values()].some((s) => BUSY.has(s.status));
    if (!waiting && statusOf(r) !== 'done') enqueue(k);
  }
  refreshAll();
  pump();
}

// Arrêter : la file est vidée, le téléchargement en cours arrêté, les morceaux effacés ; les fichiers finis restent.
async function stopDownloads() {
  loadPause();
  const was = new Set(pausedKeys);
  paused = false; pausedKeys = new Set(); savePause();
  for (const j of queue.splice(0)) was.add(j.key);
  for (const r of rows.values()) {
    if (r.listing) r.cancelled = true;
    r.rowQueued = false;
    for (const s of r.states.values()) {
      if (s.status === 'queued') s.status = 'idle';
      if (s.status === 'linking' || s.status === 'downloading') s.cancelled = true;
    }
  }
  await killAll('cancelled');
  // Morceaux laissés par une pause (même d'un lancement précédent) : effacés.
  if (inLauncher() && downloadDir()) {
    let N = null;
    try { N = await loadClient(); } catch { N = null; }
    for (const r of rows.values()) {
      if (!r.item?.nexusId) continue;
      for (const id of new Set([...r.checked, ...r.states.keys()])) {
        const s = r.states.get(id);
        if (s && ['done', 'downloading', 'linking'].includes(s.status)) continue;
        if (!s?.part && !was.has(r.key)) continue;
        try { await N?.filesystem.remove(s?.part ?? partPath(r, id)); } catch { /* absent */ }
        if (s) { s.part = null; s.progress = null; }
      }
    }
  }
  refreshAll();
}

// Fenêtre des fichiers d'un mod : ses choix, ses fichiers Nexus avec leur état (dans le jeu, téléchargé, à
// télécharger), « J'ai déjà ce fichier » et « Je l'ai déjà installé moi-même ». La liste est lue si besoin.
let filesOpen = null; // clé du mod dont la fenêtre des fichiers est ouverte
// list = false : ouvrir sans lire la liste chez Nexus (résumé des choix cliqué sans compte Nexus : les choix viennent
// du catalogue, la fenêtre s'ouvre quand même).
async function showFiles(key, { list = true } = {}) {
  const r = rows.get(key);
  if (!r || r.listing) return;
  if (list && !r.files && !isSelfInstalled(key)) {
    if (needAccount()) return;
    r.listing = true; r.error = null; refresh(key);
    try {
      await readFiles(r);
    } catch (e) {
      r.error = e instanceof NexusError ? e.userMessage : TXT.odd;
    }
    r.listing = false;
    refresh(key);
  }
  if (r.files) await adoptPresent([key]);
  filesOpen = key;
  opts.openModal(tr(`Fichiers : ${r.item.label}`, `Files: ${r.item.label}`), `<div data-opt-window="${attr(key)}">${optionBlockHtml(key)}</div>`,
    `<button class="btn" data-close>${tr('Fermer', 'Close')}</button>`);
}
// Redessine un bloc d'options sans perdre le focus du clavier.
export function redraw(el, html) {
  const a = el.contains(document.activeElement) ? document.activeElement : null;
  const sel = !a ? null : a.dataset.optFile ? `[data-opt-file="${CSS.escape(a.dataset.optFile)}"][value="${CSS.escape(a.value)}"]`
    : a.dataset.optSet ? `[data-opt-set="${a.dataset.optSet}"]` : a.dataset.ichoiceId ? `[data-ichoice-id="${CSS.escape(a.dataset.ichoiceId)}"][value="${CSS.escape(a.value)}"]` : a.dataset.modlang ? `[data-modlang="${a.dataset.modlang}"]` : null;
  el.innerHTML = html;
  if (sel) el.querySelector(sel)?.focus({ preventScroll: true });
}
function refreshFilesWindow() {
  const el = filesOpen && document.querySelector(`#modal[open] [data-opt-window="${CSS.escape(filesOpen)}"]`);
  if (!el) { filesOpen = null; return; }
  redraw(el, optionBlockHtml(filesOpen));
}

// ---------------------------------------------------------------- options : fichiers déjà là, étape d'Installer

const itemOf = (key) => allItems().find((i) => i.key === key) ?? null;
const rowOfKey = (key) => { const it = itemOf(key); return it ? rowFor(it) : rows.get(key) ?? null; };

// Un fichier de downloads/ est-il déjà noté pour un autre téléchargement ?
function claimedByOther(r, fileId, name) {
  return Object.entries(done).some(([k, d]) => Object.entries(d.files ?? {}).some(([fid, x]) => x.fileName === name && (k !== r.key || Number(fid) !== fileId)));
}
// Note un fichier comme téléchargé (how : 'found' trouvé dans downloads/, 'own' donné par l'utilisateur).
function recordDone(r, fileId, file, name, path, size, how) {
  const at = new Date().toISOString();
  Object.assign(fstate(r, fileId), { status: 'done', path, progress: 100, doneAt: at, error: null });
  const d = (done[r.key] = done[r.key] && done[r.key].nexusId === r.item.nexusId ? done[r.key] : { nexusId: r.item.nexusId, files: {}, checked: [] });
  d.files[fileId] = { name, fileName: name, label: file?.name ?? name, category: file?.category_name ?? null, version: file?.version ?? null, path, size, at, how };
  saveChecked(r);
}

// Fichier déjà dans <CBModTune>/downloads/ (téléchargé avant, oublié par l'état, ou posé à la main) : même nom que
// celui que CBModTune lui donnerait et taille annoncée par Nexus → adopté (« téléchargé ») sans réseau.
async function tryAdopt(r, fileId) {
  const dir = downloadDir();
  if (!dir || !r.item?.nexusId) return false;
  if (r.states.get(fileId)?.status === 'done') return true;
  const file = r.files?.find((f) => f.file_id === fileId);
  if (!file || !fileSize(file)) return false;
  let N;
  try { N = await loadClient(); } catch { return false; }
  for (const name of O.localNames(file, r.item.nexusId)) {
    if (claimedByOther(r, fileId, name)) continue;
    const path = `${dir}/${name}`;
    let st = null;
    try { st = await N.filesystem.getStats(path); } catch { st = null; }
    if (st?.isFile && O.canAdopt(file, st.size)) { recordDone(r, fileId, file, name, path, st.size, 'found'); return true; }
  }
  return false;
}

// Adopte les fichiers déjà présents de ces éléments (liste Nexus connue). Rend le nombre de fichiers adoptés.
export async function adoptPresent(keys) {
  loadDone();
  if (!downloadDir()) return 0;
  let n = 0;
  for (const key of keys) {
    const r = rowOfKey(key);
    if (!r?.files || isSelfInstalled(key)) continue;
    for (const f of visibleFiles(r.files)) {
      const s = r.states.get(f.file_id)?.status;
      if (s === 'done' || BUSY.has(s)) continue;
      if (await tryAdopt(r, f.file_id)) { n++; refresh(key, true); }
    }
  }
  if (n) opts.changed();
  return n;
}

// Lit la liste des fichiers Nexus des éléments qui ne l'ont pas encore, ou dont la liste gardée a plus de maxAge ms
// (un nouveau fichier sur Nexus redemande alors les options) ; rien d'autre n'est demandé à Nexus. Trois listes à la
// fois, dans l'ordre : la première page d'options s'ouvre tout de suite. onReady(key) : la liste est prête (ou l'était
// déjà) ; stop() : rend true pour s'arrêter là. Rend { problems }.
export const LIST_MAX_AGE = 24 * 3600 * 1000;
const LIST_AT_ONCE = 3;
export async function ensureListed(keys, { onProgress = () => {}, onReady = async () => {}, stop = () => false, maxAge = LIST_MAX_AGE } = {}) {
  loadDone();
  const stale = (r) => !r.files || !Number.isFinite(r.listedAt) || Date.now() - r.listedAt > maxAge;
  const list = keys.map(rowOfKey).filter((r) => r?.item.nexusId);
  const problems = [];
  let next = 0, finished = 0, blocked = false;
  const one = async (r) => {
    if (stale(r) && !r.listing && !blocked && !isSelfInstalled(r.key) && !BUSY.has(statusOf(r))) {
      r.listing = true; r.error = null;
      try { await readFiles(r); } catch (e) {
        r.error = e instanceof NexusError ? e.userMessage : TXT.odd;
        problems.push({ key: r.key, label: r.item.label, why: r.error });
        if (e instanceof NexusError && e.status === 429) blocked = true; // limite de Nexus : plus aucun appel
      }
      r.listing = false;
      refresh(r.key);
    }
  };
  const worker = async () => {
    while (next < list.length && !stop()) {
      const r = list[next++];
      await one(r);
      if (stop()) return;
      await onReady(r.key);
      onProgress({ done: ++finished, total: list.length });
    }
  };
  onProgress({ done: 0, total: list.length });
  await Promise.all(Array.from({ length: LIST_AT_ONCE }, worker));
  return { problems };
}

// Éléments dont les options sont à demander avant de télécharger (options-core.js, needsOptions).
// choiceIdsOf(key) : points de choix du catalogue pour cet élément.
export function optionsToAsk(keys, choiceIdsOf = () => []) {
  loadDone();
  return keys.filter((key) => {
    const r = rowOfKey(key);
    if (!r?.item.nexusId) return false;
    const d = done[key]?.nexusId === r.item.nexusId ? done[key] : null;
    return O.needsOptions({ choiceIds: choiceIdsOf(key), files: r.files, confirmed: d?.confirmed ?? null, self: isSelfInstalled(key), worth: !!r.files && guideOf(r).worth });
  });
}
// Ce mod a-t-il quelque chose à régler, déjà confirmé ou non ? (« Options des mods », à tout moment)
export function hasOptions(key, choiceIds = []) {
  const r = rowOfKey(key);
  return !!r?.item.nexusId && r.item.kind !== 'framework' && (choiceIds.length > 0 || (!!r.files && guideOf(r).worth));
}
// Pour le dernier écran : [fichiers cochés, octets encore à télécharger].
export function optionsSum(key) {
  const r = rowOfKey(key);
  if (!r || isSelfInstalled(key)) return { files: 0, todo: 0, self: !!r };
  const inGame = opts.inGame(key) ?? new Set();
  const todo = [...r.checked].filter((id) => !inGame.has(id) && r.states.get(id)?.status !== 'done');
  return { files: r.checked.size, todo: todo.reduce((a, id) => a + (fileSize(fileOf(r, id))?.bytes ?? 0), 0), self: false, noCore: missingCore(r) };
}
export const optionsLabel = (key) => rowOfKey(key)?.item.label ?? key;
const missingCore = (r, g = r.files ? guideOf(r) : null) => !!g?.core.size && ![...g.core].some((id) => r.checked.has(id));
// « Continuer » : ces choix sont confirmés, ils ne seront plus demandés (sauf nouveau fichier ou nouveau choix).
export function confirmOptions(keys, choiceIdsOf = () => []) {
  loadDone();
  for (const key of keys) {
    const r = rowOfKey(key);
    if (!r?.item.nexusId || isSelfInstalled(key)) continue;
    saveChecked(r);
    done[key].confirmed = O.confirmRecord(r.files, choiceIdsOf(key), new Date().toISOString());
  }
  saveDone();
}

// « J'ai déjà ce fichier » : l'archive choisie sur le PC est vérifiée (taille annoncée par Nexus), puis copiée dans
// <CBModTune>/downloads/ sous le nom que CBModTune lui donne (jamais d'écriture ailleurs) et notée téléchargée.
// Rend { ok: true, path } ou { error }. Fonction séparée de la fenêtre de choix (testable sans elle).
export async function importOwnFile(key, fileId, src) {
  loadDone();
  const r = rowOfKey(key);
  const dir = downloadDir();
  if (!r || !dir) return { error: tr('Possible seulement dans l\'application CBModTune.exe.', 'Only possible in the CBModTune.exe app.') };
  const file = r.files?.find((f) => f.file_id === fileId);
  if (!file) return { error: tr('Ce fichier n\'est pas dans la liste de Nexus.', 'This file isn\'t in the Nexus list.') };
  let N;
  try { N = await loadClient(); } catch { return { error: TXT.odd }; }
  let st = null;
  try { st = await N.filesystem.getStats(src); } catch { st = null; }
  if (!st?.isFile) return { error: tr('CBModTune ne trouve pas ce fichier.', 'CBModTune can\'t find this file.') };
  const bad = O.sizeProblem(file, st.size);
  if (bad) return { error: bad };
  const name = targetName(r, fileId, file);
  const dest = `${dir}/${name}`;
  if (!name || name.includes('/') || name.includes('\\')) return { error: TXT.odd };
  const same = String(src).replace(/\\/g, '/') === dest;
  if (!same) {
    try {
      const d = await N.filesystem.getStats(dir).catch(() => null);
      if (!d) await N.filesystem.createDirectory(dir);
      await N.filesystem.copy(src, dest, { recursive: false, overwrite: true });
    } catch { return { error: tr('CBModTune n\'a pas pu copier ce fichier dans son dossier downloads.', 'CBModTune couldn\'t copy this file into its downloads folder.') }; }
    const got = await N.filesystem.getStats(dest).catch(() => null);
    if (!got?.isFile || got.size !== st.size) {
      try { await N.filesystem.remove(dest); } catch { /* absent */ }
      return { error: tr('La copie dans le dossier downloads a échoué.', 'Copying into the downloads folder failed.') };
    }
  }
  recordDone(r, fileId, file, name, dest, st.size, 'own');
  r.checked.add(fileId);
  saveChecked(r);
  refresh(key);
  optChanged();
  return { ok: true, path: dest };
}

const openFolds = new Set(); // rubriques repliées que l'utilisateur a ouvertes (redessinées ouvertes)
const ownMsg = new Map(); // clé → { tone, text } : résultat du dernier « J'ai déjà ce fichier »
async function pickOwnFile(key, fileId) {
  let path = null;
  try {
    const N = await loadClient();
    const sel = await N.os.showOpenDialog(tr('Choisis le fichier déjà téléchargé', 'Choose the file you already downloaded'),
      { filters: [{ name: tr('Archives', 'Archives'), extensions: ['zip', '7z', 'rar'] }, { name: tr('Tous les fichiers', 'All files'), extensions: ['*'] }] });
    path = Array.isArray(sel) ? sel[0] : sel;
  } catch {
    ownMsg.set(key, { tone: 'bad', text: tr('CBModTune n\'a pas pu ouvrir la fenêtre de choix du fichier.', 'CBModTune couldn\'t open the file picker.') });
    optChanged(); return;
  }
  if (!path) return;
  const res = await importOwnFile(key, fileId, path);
  ownMsg.set(key, res.ok ? { tone: 'ok', text: tr('Fichier ajouté.', 'File added.') } : { tone: 'bad', text: res.error });
  optChanged();
}

// Bloc d'options d'un élément (fenêtre des fichiers et étape options d'Installer) : « Je l'ai déjà installé
// moi-même », ses choix (voix, langues…), ses fichiers Nexus cochables, chacun avec son état.
// o.fresh : fichiers apparus sur Nexus depuis la dernière confirmation (marqués « Nouveau »).
export function optionBlockHtml(key, o = {}) {
  loadDone();
  const it = itemOf(key);
  const r = it ? rowFor(it) : null;
  if (!r) return '';
  const self = isSelfInstalled(key);
  // Déjà installé par CBModTune (manifestes) : pas de « Je l'ai déjà installé moi-même », ce serait faux.
  const inGame = opts.inGame(key) ?? new Set();
  const head = `<div class="opt-h"><b>${esc(it.label)}</b>${!self && inGame.size ? '' : self
    ? ` <span class="tag ok" data-opt-selfstate>${tr('Installé par toi', 'Installed by you')}</span> <button class="linkbtn" data-opt-self="${attr(key)}" data-opt-on="0">${tr('Le confier à CBModTune', 'Let CBModTune handle it')}</button>`
    : ` <button class="linkbtn" data-opt-self="${attr(key)}" data-opt-on="1">${tr('Je l\'ai déjà installé moi-même', 'I already installed it myself')}</button>`}</div>`;
  if (self) return `<section class="opt-mod" data-opt-mod="${attr(key)}" data-opt-self-on="1">${head}</section>`;
  const downloaded = new Set([...r.states].filter(([, s]) => s.status === 'done').map(([id]) => id));
  const fresh = new Set(o.fresh ?? []);
  const list = shownFiles(r);
  const g = r.files ? guideOf(r) : null;
  // Fichiers hors de la liste Nexus (téléchargés avant, collés par un lien) : une rubrique à part.
  const known = new Set((g?.sections ?? []).flatMap((x) => x.files.map((y) => y.file.file_id)));
  const rest = list.filter((f) => !known.has(f.file_id));
  const sections = [...(g?.sections ?? []), ...(rest.length ? [{ id: 'rest', key: 'rest', title: g ? tr('Déjà téléchargés', 'Already downloaded') : tr('Fichiers', 'Files'), why: '', files: rest.map((file) => ({ file, note: '' })) }] : [])];
  const fileHtml = ({ file: f, note }, sec) => {
    const st = O.fileState(f.file_id, { inGame, downloaded });
    const busy = BUSY.has(r.states.get(f.file_id)?.status);
    const sz = fileSize(f);
    const tag = st === 'game' ? `<span class="tag ok">${tr('Déjà dans le jeu', 'Already in the game')}</span>`
      : st === 'downloaded' ? `<span class="tag ok">${tr('Déjà téléchargé', 'Already downloaded')}</span>`
        : `<span class="tag plain">${sz ? tr(`À télécharger (${formatSize(sz.bytes)})`, `To download (${formatSize(sz.bytes)})`) : tr('À télécharger', 'To download')}</span>`;
    const own = st === 'todo' && downloadDir() && r.files?.some((x) => x.file_id === f.file_id)
      ? ` <button class="linkbtn" data-opt-own="${attr(key)}" data-opt-fid="${f.file_id}" ${busy ? 'disabled' : ''}>${tr('J\'ai déjà ce fichier', 'I already have this file')}</button>` : '';
    const about = plainText(f.description);
    const on = r.checked.has(f.file_id);
    return `<li class="opt-f${on ? ' on' : ''}" data-opt-f="${f.file_id}" data-opt-fstate="${st}">
      <label class="opt-fl"><input type="${sec.one ? 'radio' : 'checkbox'}" ${sec.one ? `name="optv-${attr(key)}-${attr(sec.key)}"` : ''} data-opt-file="${attr(key)}" value="${f.file_id}" ${on ? 'checked' : ''} ${busy ? 'disabled' : ''}>
        <span class="opt-ft"><span class="opt-fn">${esc(f.name ?? f.file_name ?? fileNo(f.file_id))}${f.version ? ` <span class="faint">${esc(f.version)}</span>` : ''} <span class="faint">${esc(catFr(f))}</span>${note ? ` <span class="opt-note">${esc(note)}</span>` : ''}${fresh.has(f.file_id) ? ` <span class="tag warn">${tr('Nouveau', 'New')}</span>` : ''}</span>
        ${about ? `<small class="opt-about" title="${attr(about)}">${esc(about)}</small>` : ''}</span></label>
      <span class="opt-fs">${tag}${own}</span></li>`;
  };
  const secHtml = (sec) => {
    const n = sec.files.filter((x) => r.checked.has(x.file.file_id)).length;
    const none = sec.none ? `<li class="opt-f${n ? '' : ' on'}"><label class="opt-fl"><input type="radio" name="optv-${attr(key)}-${attr(sec.key)}" data-opt-file="${attr(key)}" data-opt-none="${attr(sec.key)}" value="0" ${n ? '' : 'checked'}><span class="opt-ft">${tr('Aucune', 'None')}</span></label></li>` : '';
    const ul = `<ul class="opt-files">${none}${sec.files.map((x) => fileHtml(x, sec)).join('')}</ul>`;
    const head = `<b>${esc(sec.title)}</b>${sec.why ? ` <span class="faint">${esc(sec.why)}</span>` : ''}`;
    const count = `<span class="faint opt-n">${tr(`${n} sur ${sec.files.length}`, `${n} of ${sec.files.length}`)}</span>`;
    const id = `${key}|${sec.key}`;
    if (sec.folded) return `<details class="opt-sec" data-opt-sec="${attr(sec.id)}" data-opt-fold="${attr(id)}" ${openFolds.has(id) ? 'open' : ''}><summary>${head} ${count}</summary>${ul}</details>`;
    return `<div class="opt-sec" data-opt-sec="${attr(sec.id)}"><div class="opt-sh">${head}${sec.one || sec.files.length < 2 ? '' : count}</div>${ul}</div>`;
  };
  const files = sections.length ? sections.map(secHtml).join('')
    : `<p class="faint">${r.error ? `<span class="bad">${esc(r.error)}</span>` : tr('Fichier : le dernier fichier principal', 'File: the latest main file')}</p>`;
  // Trois façons rapides de cocher toute la page ; seulement si elles donnent des résultats différents.
  const same = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
  const sets = g ? [['advice', tr('Conseillé', 'Recommended'), g.suggested], ['all', tr('Tout prendre', 'Take everything'), g.all], ['min', tr('Juste l\'essentiel', 'Just the essentials'), g.min]] : [];
  const shown = sets.filter(([, , x], i) => sets.findIndex(([, , y]) => same(x, y)) === i);
  const quick = shown.length > 1 ? `<div class="opt-quick" role="group" aria-label="${attr(tr('Cocher pour moi', 'Check for me'))}">${shown.map(([id, label, x]) => `<button class="btn small${same(x, r.checked) ? ' on' : ''}" aria-pressed="${same(x, r.checked)}" data-opt-set="${id}" data-opt-key="${attr(key)}">${label}</button>`).join('')}</div>` : '';
  const noCore = missingCore(r, g) ? `<p class="opt-msg bad" role="alert" data-opt-nocore>${tr('Le fichier principal n\'est pas coché : sans lui, ce mod ne marchera pas.', 'The main file is not checked: this mod won\'t work without it.')}</p>` : '';
  const m = ownMsg.get(key);
  const msg = m ? `<p class="opt-msg ${m.tone}" role="${m.tone === 'bad' ? 'alert' : 'status'}" data-opt-msg="${m.tone}">${esc(m.text)}</p>` : '';
  return `<section class="opt-mod" data-opt-mod="${attr(key)}" data-opt-self-on="0">${head}${quick}${noCore}${opts.choicesHtml(it, true) ?? ''}${files}${msg}</section>`;
}
// Les mêmes données que optionBlockHtml, pour le bouton « Copy » du PC de développement (options-core.js, optionsReport).
export function optionsDebug(keys, freshOf = () => []) {
  loadDone();
  return keys.map(rowOfKey).filter(Boolean).map((r) => {
    const inGame = opts.inGame(r.key) ?? new Set();
    const downloaded = new Set([...r.states].filter(([, s]) => s.status === 'done').map(([id]) => id));
    const fresh = new Set(freshOf(r.key) ?? []);
    const g = r.files ? guideOf(r) : null;
    const secOf = new Map((g?.sections ?? []).flatMap((x, i) => x.files.map((y) => [y.file.file_id, { title: x.title, i }])));
    const list = shownFiles(r).sort((a, b) => (secOf.get(a.file_id)?.i ?? 99) - (secOf.get(b.file_id)?.i ?? 99));
    return { label: r.item.label, nexusId: r.item.nexusId, self: isSelfInstalled(r.key), error: r.error,
      choices: opts.choicesOf(r.item).map((c) => ({ label: c.label, pick: c.pick, options: c.options.map((o) => ({ label: o.label, selected: !!o.selected, recommended: !!o.isDefaultOption })) })),
      files: !r.files && !list.length ? null : list.map((f) => ({ id: f.file_id, name: f.name ?? f.file_name ?? fileNo(f.file_id), version: f.version ?? null,
        category: f.category_name ?? f.category ?? null, fileName: f.file_name ?? f.fileName ?? null, checked: r.checked.has(f.file_id),
        state: O.fileState(f.file_id, { inGame, downloaded }), size: fileSize(f)?.bytes ?? null, fresh: fresh.has(f.file_id), section: secOf.get(f.file_id)?.title })) };
  });
}
// Fichiers apparus sur Nexus depuis la dernière confirmation de cet élément.
export function freshFiles(key) {
  loadDone();
  const r = rowOfKey(key);
  const d = r && done[key]?.nexusId === r.item.nexusId ? done[key] : null;
  return O.newFileIds(r?.files ?? null, d?.confirmed ?? null);
}

// rowKey : le lien a été collé sur la ligne de ce mod (son message s'affiche là), sinon dans le champ du haut.
function useNxm(text, rowKey = null) {
  const say = (tone, t) => { pasteMsg = { tone, text: t, key: rowKey }; refreshHead(); };
  const link = parseNxm(text);
  if (link.error) { say('bad', link.error); return; }
  if (link.game !== opts.game) { say('bad', tr(`Ce lien est pour un autre jeu (${link.game}). CBModTune ne gère que ${opts.game}.`, `This link is for another game (${link.game}). CBModTune only handles ${opts.game}.`)); return; }
  if (nxmExpired(link)) { say('bad', TXT.linkExpired); return; }
  let item = allItems().find((i) => i.nexusId === link.modId);
  if (!item) {
    // Libellé lu à chaque affichage (getter) : il suit la langue choisie.
    const modId = link.modId;
    item = { key: `nxm:${modId}`, kind: 'mod', get label() { return tr(`Mod Nexus n°${modId}`, `Nexus mod #${modId}`); }, nexusId: modId };
    extra.push(item);
  }
  const r = rowFor(item);
  if (r.listing || r.rowQueued || BUSY.has(r.states.get(link.fileId)?.status)) { say('bad', tr(`« ${item.label} » est déjà en cours.`, `"${item.label}" is already in progress.`)); return; }
  pasteMsg = { tone: 'ok', text: tr(`Lien reçu pour « ${item.label} ».`, `Link received for "${item.label}".`), key: rowKey };
  const input = rowKey === null ? document.getElementById('dl-nxm') : document.querySelector(`[data-dl-nxm-input="${CSS.escape(rowKey)}"]`);
  if (input) input.value = '';
  if (!document.querySelector(`[data-dl-row="${CSS.escape(item.key)}"]`)) opts.rerender();
  enqueue(item.key, { nxm: link });
}

// Garde les cases cochées, les choix qui les ont cochées et la liste des fichiers (sans l'appel à refaire).
const LISTED_KEYS = ['file_id', 'category_id', 'category_name', 'name', 'version', 'file_name', 'size_kb', 'size_in_bytes', 'uploaded_timestamp', 'description'];
function saveChecked(r) {
  if (!r.item?.nexusId) return;
  loadDone();
  const d = (done[r.key] = done[r.key] && done[r.key].nexusId === r.item.nexusId ? done[r.key] : { nexusId: r.item.nexusId, files: {}, checked: [] });
  d.checked = [...r.checked];
  d.hints = [...(r.hints ?? [])];
  if (r.sug) d.sug = [...r.sug];
  if (Number.isFinite(r.listedAt)) d.listedAt = r.listedAt;
  if (r.files) d.listed = visibleFiles(r.files).map((f) => Object.fromEntries(LISTED_KEYS.filter((k) => f[k] !== undefined && f[k] !== null).map((k) => [k, k === 'description' ? plainText(f[k]).slice(0, 300) : f[k]])));
  saveDone();
}

// ---------------------------------------------------------------- branchement

export function initDownloads(o) {
  opts = { ...opts, ...o };
  // Changement de langue : les messages d'une action précédente (bandeau, lien collé) étaient dans l'ancienne langue.
  document.addEventListener('mem:lang', () => { banner = null; pasteMsg = null; });
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-dl-action]');
    if (!b || b.disabled) return;
    const act = b.dataset.dlAction, key = b.dataset.dlKey;
    if (act === 'start') {
      if (needAccount()) return;
      if (banner?.settings) banner = null;
      enqueue(key);
    } else if (act === 'all') {
      if (needAccount()) return;
      const items = allItems().map(rowFor).filter((r) => r.item.nexusId && !BUSY.has(r.status) && r.status !== 'listing' && r.status !== 'done' && r.status !== 'self');
      const acc = nexusAccount();
      banner = items.length
        ? (acc.premium ? null : { tone: 'warn', text: tr('Compte gratuit : CBModTune lit la liste des fichiers, puis il faut ouvrir chaque fichier sur Nexus (« Mod Manager Download ») et coller le lien ici.', 'Free account: CBModTune reads the file list, then you need to open each file on Nexus ("Mod Manager Download") and paste the link here.') })
        : { tone: 'ok', text: tr('Rien à télécharger : tout est déjà fait, ou aucun mod n\'a de lien Nexus.', 'Nothing to download: everything is already done, or no mod has a Nexus link.') };
      refreshHead();
      for (const r of items) enqueue(r.key);
    } else if (act === 'pause') pauseAll();
    else if (act === 'resume') {
      if (needAccount()) return;
      resumeAll();
    } else if (act === 'stop') stopDownloads();
    else if (act === 'files') showFiles(key); // la fenêtre des fichiers (et des choix) du mod
    else if (act === 'choices') showFiles(key, { list: nexusAccount().connected });
    else if (act === 'nxm') {
      if (needAccount()) return;
      if (key) useNxm(document.querySelector(`[data-dl-nxm-input="${CSS.escape(key)}"]`)?.value ?? '', key);
      else useNxm(document.getElementById('dl-nxm')?.value ?? '');
    }
  });
  document.addEventListener('change', (e) => {
    const key = e.target?.dataset?.dlCheck;
    if (key === undefined) return;
    const r = rows.get(key);
    if (!r) return;
    const id = Number(e.target.value);
    if (e.target.checked) r.checked.add(id); else r.checked.delete(id);
    saveChecked(r);
    refresh(key);
  });
  // Blocs d'options (fenêtre des fichiers, étape options d'Installer).
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-opt-self], [data-opt-own], [data-opt-set]');
    if (!b || b.disabled) return;
    if (b.dataset.optSet) {
      const r = rowOfKey(b.dataset.optKey);
      if (!r?.files) return;
      const g = guideOf(r);
      r.checked = new Set({ all: g.all, min: g.min }[b.dataset.optSet] ?? g.suggested);
      saveChecked(r); refresh(r.key); optChanged();
      return;
    }
    if (b.dataset.optSelf) { ownMsg.delete(b.dataset.optSelf); setSelfInstalled(b.dataset.optSelf, b.dataset.optOn === '1'); return; }
    if (b.dataset.optOwn) pickOwnFile(b.dataset.optOwn, Number(b.dataset.optFid));
  });
  document.addEventListener('change', (e) => {
    const key = e.target?.dataset?.optFile;
    if (key !== undefined) {
      const r = rowOfKey(key);
      if (!r) return;
      const id = Number(e.target.value);
      if (e.target.type === 'radio') { // une version parmi plusieurs : les autres de la rubrique sont décochées
        const sec = guideOf(r).sections.find((x) => (e.target.dataset.optNone ? x.key === e.target.dataset.optNone : x.files.some((y) => y.file.file_id === id)));
        for (const x of sec?.files ?? []) r.checked.delete(x.file.file_id);
        if (id) r.checked.add(id);
      } else if (e.target.checked) r.checked.add(id); else r.checked.delete(id);
      saveChecked(r);
      refresh(key);
      optChanged();
    } else if (e.target?.dataset?.ichoiceMod && e.target.closest?.('#modal')) {
      // Un choix (voix, langue…) changé dans la fenêtre : main.js l'enregistre d'abord, puis les cases suivent.
      setTimeout(optChanged, 0);
    }
  });
  document.addEventListener('mem:opt', refreshFilesWindow);
  document.addEventListener('toggle', (e) => {
    const id = e.target?.dataset?.optFold;
    if (id) { if (e.target.open) openFolds.add(id); else openFolds.delete(id); }
  }, true);
  // Fenêtre des fichiers fermée : son contenu part avec elle (ses cases doublent celles de la page).
  document.getElementById('modal')?.addEventListener('close', () => {
    const body = filesOpen && document.querySelector('#modal [data-opt-window]');
    if (body) body.remove();
    filesOpen = null;
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    if (e.target?.id === 'dl-nxm') { e.preventDefault(); document.querySelector('.dl-paste [data-dl-action="nxm"]')?.click(); }
    const rk = e.target?.dataset?.dlNxmInput;
    if (rk !== undefined) { e.preventDefault(); document.querySelector(`[data-dl-action="nxm"][data-dl-key="${CSS.escape(rk)}"]`)?.click(); }
  });
}
