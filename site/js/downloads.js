// Gestionnaire de téléchargements par mod (onglet « Téléchargements »), voir docs/launcher.md.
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
  nexusAccount, nexusRequiredMessage, listFiles, downloadLinks, defaultFileChoice, reapplyHints, visibleFiles, fileSize, formatSize,
  sizeMatches, sanitizeFileName, parseNxm, nxmExpired, allowedDownloadUrl, downloadTestBase, nexusFilesPage,
  quotaLine, NexusError, TXT,
} from './nexus.js';
import { tr } from './i18n.js';
import * as O from './options-core.js';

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
export function buildCurlConfig({ url, output, maxBytes = null, allowHttp = false }) {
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
const BUSY = new Set(['queued', 'linking', 'downloading']);
export function rowStatus({ nexusId, listing, rowQueued, error, checked, states, self = false }) {
  if (self) return 'self'; // « installé par toi » : rien à télécharger
  if (!nexusId) return 'nolink';
  if (listing) return 'listing';
  const st = [...checked].map((id) => states.get(id)?.status ?? 'idle');
  if (st.includes('downloading')) return 'downloading';
  if (st.includes('linking')) return 'linking';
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
// élément dans le jeu (manifestes de CBModTune, install.js).
let opts = { getItems: () => [], game: 'cyberpunk2077', rerender: () => {}, extraHtml: () => '', changed: () => {}, choicesHtml: () => '',
  openModal: () => {}, inGame: () => new Set() };
const rows = new Map();   // key → état de la ligne
const extra = [];         // éléments ajoutés par un lien nxm d'un mod hors de la liste
const queue = [];         // { key, fileId|null, nxm, force }
let working = false;
let banner = null;        // { tone: 'bad' | 'warn' | 'ok', text, settings?: true }
let pasteMsg = null;      // { tone, text }
let loaded = false;
let done = {};            // téléchargements terminés (mem.downloads.v2)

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
    }
    rows.set(item.key, r);
  }
  r.item = item;
  // Un choix d'installation (voix, langue, variante) a changé : les cases suivent, si la liste est connue.
  const hints = item.hints ?? [];
  if (JSON.stringify(hints) !== JSON.stringify(r.hints)) {
    if (r.files) { r.checked = reapplyHints(r.files, r.checked, r.hints, hints); r.hints = hints; saveChecked(r); }
    else r.hints = hints;
  }
  r.status = rowStatus({ nexusId: item.nexusId, listing: r.listing, rowQueued: r.rowQueued, error: r.error, checked: r.checked, states: r.states, self: isSelfInstalled(item.key) });
  return r;
}
const statusOf = (r) => (r.status = rowStatus({ nexusId: r.item.nexusId, listing: r.listing, rowQueued: r.rowQueued, error: r.error, checked: r.checked, states: r.states, self: isSelfInstalled(r.key) }));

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
// Un téléchargement est-il en cours ? (l'installation attend qu'il n'y en ait plus)
export const downloadsBusy = () => working || queue.length > 0;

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
  while (working || queue.length) { await new Promise((res) => setTimeout(res, 250)); report(); }
  const problems = [];
  for (const it of list) {
    const r = rows.get(it.key);
    statusOf(r);
    if (r.status === 'done') continue;
    let why;
    if (r.status === 'needs-nxm') why = tr('compte gratuit : télécharge ce fichier dans Téléchargements (« Ouvrir sur Nexus », puis colle le lien)', 'free account: download this file in Downloads ("Open on Nexus", then paste the link)');
    else if (r.status === 'error') why = r.error ?? [...r.checked].map((id) => r.states.get(id)).find((s) => s?.status === 'error')?.error ?? tr('le téléchargement a échoué', 'the download failed');
    else if (r.status === 'cancelled') why = tr('téléchargement annulé', 'download canceled');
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

function fileStateHtml(r, f) {
  const s = r.states.get(f.file_id);
  if (!s || s.status === 'idle') return '';
  const t = (tone, word, more = '') => `<span class="tag ${tone}">${esc(word)}</span>${more ? `<span class="dl-more"> · ${more}</span>` : ''}`;
  switch (s.status) {
    case 'queued': return t('plain', tr('Dans la file', 'Queued'));
    case 'linking': return t('plain', tr('Demande du lien…', 'Requesting link…'));
    case 'downloading': {
      const p = s.progress ?? 0;
      return `${t('plain', tr(`Téléchargement ${Math.floor(p)} %`, `Downloading ${Math.floor(p)}%`))}<div class="dl-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.floor(p)}"><span style="width:${p}%"></span></div>`;
    }
    case 'needs-nxm': return t('warn', tr('À ouvrir sur Nexus', 'Open on Nexus'), tr('« Mod Manager Download », puis colle le lien en haut.', '"Mod Manager Download", then paste the link at the top.'));
    case 'link-ready': return t('ok', tr('Lien prêt', 'Link ready'), `<a href="${attr(s.link)}" target="_blank" rel="noopener noreferrer" data-dl-link>${tr('Télécharger le fichier', 'Download the file')}</a>`);
    case 'done': return t('ok', tr('Terminé', 'Done'), `<code>${esc(showPath(s.path))}</code>`);
    case 'cancelled': return t('plain', tr('Annulé', 'Canceled'));
    case 'error': return t('bad', tr('Erreur', 'Error'), `<span class="bad">${esc(s.error)}</span>`);
    default: return '';
  }
}

function filesHtml(r) {
  if (!r.item.nexusId) return '';
  const list = shownFiles(r);
  const see = `<button class="linkbtn" data-dl-action="files" data-dl-key="${attr(r.key)}" ${r.status === 'listing' ? 'disabled' : ''}>${tr('Voir les fichiers', 'See files')}</button>`;
  if (r.status === 'self') return `<div class="dl-file">${see}</div>`;
  if (!list.length) {
    return `<div class="dl-file">${r.files ? `<span class="faint">${tr('Nexus ne propose aucun fichier pour ce mod.', 'Nexus has no files for this mod.')}</span>` : `<span class="faint">${tr('Fichier : le dernier fichier principal', 'File: the latest main file')}</span> ${see}`}</div>`;
  }
  const li = list.map((f) => {
    const sz = fileSize(f);
    const st = r.states.get(f.file_id)?.status ?? 'idle';
    return `<li class="dl-f" data-dl-f="${f.file_id}" data-dl-fstatus="${st}">
      <label class="dl-fl"><input type="checkbox" data-dl-check="${attr(r.key)}" value="${f.file_id}" ${r.checked.has(f.file_id) ? 'checked' : ''} ${BUSY.has(st) ? 'disabled' : ''}>
        <span class="dl-fn">${esc(f.name ?? f.file_name ?? fileNo(f.file_id))}${f.version ? ` <span class="faint">${esc(f.version)}</span>` : ''}</span>
        <span class="dl-fc faint">${esc(catFr(f))}${sz ? `, ${esc(formatSize(sz.bytes))}` : ''}</span></label>
      <span class="dl-fs" data-dl-fstate>${fileStateHtml(r, f)}</span></li>`;
  }).join('');
  return `<div class="dl-file">${r.files ? `<span class="faint">${tr('Fichiers de Nexus : coche ceux que tu veux.', 'Files from Nexus: check the ones you want.')}</span>` : `<span class="faint">${tr('Déjà téléchargés.', 'Already downloaded.')}</span>`} ${see}</div><ul class="dl-flist">${li}</ul>`;
}

function stateHtml(r) {
  const t = (tone, word, more = '') => `<span class="tag ${tone}">${esc(word)}</span>${more ? `<span class="dl-more"> · ${more}</span>` : ''}`;
  const n = r.checked.size;
  const nDone = [...r.checked].filter((id) => r.states.get(id)?.status === 'done').length;
  const count = n > 1 ? tr(`${nDone} fichier${nDone > 1 ? 's' : ''} sur ${n}`, `${nDone} of ${n} files`) : '';
  switch (r.status) {
    case 'nolink': return t('plain', tr('Sans lien Nexus', 'No Nexus link'), tr('pas d\'adresse Nexus connue pour ce mod', 'no known Nexus page for this mod'));
    case 'self': return t('ok', tr('Installé par toi', 'Installed by you'));
    case 'idle': return t('plain', tr('En attente', 'Pending'), n ? '' : (r.files ? tr('aucun fichier coché', 'no file checked') : ''));
    case 'queued': return t('plain', tr('Dans la file', 'Queued'));
    case 'listing': return t('plain', tr('Lecture des fichiers…', 'Reading files…'));
    case 'linking': return t('plain', tr('Demande du lien…', 'Requesting link…'), count);
    case 'downloading': {
      const s = [...r.states.values()].find((x) => x.status === 'downloading');
      const p = s?.progress ?? 0;
      return `${t('plain', tr(`Téléchargement ${Math.floor(p)} %`, `Downloading ${Math.floor(p)}%`), count)}<div class="dl-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.floor(p)}"><span style="width:${p}%"></span></div>`;
    }
    case 'needs-nxm': return t('warn', tr('À ouvrir sur Nexus', 'Open on Nexus'), tr('puis « Mod Manager Download » pour chaque fichier, et colle le lien en haut.', 'then "Mod Manager Download" for each file, and paste the link at the top.'));
    case 'link-ready': return t('ok', tr('Lien prêt', 'Link ready'), tr('clique « Télécharger le fichier » : ton navigateur le range dans son dossier Téléchargements.', 'click "Download the file": your browser saves it to its Downloads folder.'));
    case 'done': return t('ok', tr('Terminé', 'Done'), n > 1 ? tr(`${n} fichiers`, `${n} files`) : '');
    case 'cancelled': return t('plain', tr('Annulé', 'Canceled'));
    case 'error': return t('bad', tr('Erreur', 'Error'), `<span class="bad">${esc(r.error ?? [...r.checked].map((id) => r.states.get(id)).find((s) => s?.status === 'error')?.error ?? '')}</span>`);
    default: return '';
  }
}

function buttons(r) {
  if (!r.item.nexusId || r.status === 'self') return '';
  const k = attr(r.key);
  const acc = nexusAccount();
  const nexusBtn = `<a class="btn small" href="${attr(nexusFilesPage(opts.game, r.item.nexusId))}" target="_blank" rel="noopener noreferrer" data-dl-nexus>${tr('Ouvrir sur Nexus', 'Open on Nexus')}</a>`;
  const freeExtra = acc.connected && !acc.premium ? nexusBtn : '';
  if (BUSY.has(r.status) || r.status === 'listing') return `<button class="btn small" data-dl-action="cancel" data-dl-key="${k}">${tr('Annuler', 'Cancel')}</button>`;
  if (r.status === 'needs-nxm') return nexusBtn;
  if (r.status === 'error') return `<button class="btn small" data-dl-action="start" data-dl-key="${k}">${tr('Réessayer', 'Retry')}</button>${freeExtra}`;
  if (r.status === 'done' || r.status === 'link-ready') return `<button class="btn small" data-dl-action="start" data-dl-key="${k}" data-dl-force>${tr('Télécharger à nouveau', 'Download again')}</button>`;
  return `<button class="btn small" data-dl-action="start" data-dl-key="${k}">${tr('Télécharger', 'Download')}</button>${freeExtra}`;
}

function rowHtml(r) {
  const it = r.item;
  statusOf(r);
  // Un seul mod : son nom ; plusieurs : leur nombre, la liste en info-bulle.
  const parents = Array.isArray(it.parent) ? it.parent : it.parent ? [it.parent] : [];
  const parentHtml = !parents.length ? ''
    : parents.length === 1 ? `<span class="dl-for">${tr('Outil nécessaire pour', 'Tool needed by')} ${esc(parents[0])}</span>`
    : `<span class="dl-for" title="${attr(parents.join(', '))}">${tr(`Outil nécessaire pour ${parents.length} mods`, `Tool needed by ${parents.length} mods`)}</span>`;
  const choices = opts.choicesHtml(it) ?? ''; // choix d'installation du mod : sous sa ligne, au-dessus de ses fichiers
  return `<div class="dl-row" data-dl-row="${attr(r.key)}" data-dl-status="${r.status}">
    <div class="dl-main">
      <div class="dl-name"><b>${esc(it.label)}</b>${it.nexusId ? ` <span class="faint">${tr(`Nexus n°${it.nexusId}`, `Nexus #${it.nexusId}`)}</span>` : ''}${parentHtml}</div>
      ${choices ? '' : filesHtml(r)}
    </div>
    <div class="dl-state" data-dl-state>${stateHtml(r)}</div>
    <div class="dl-btns">${buttons(r)}</div>
    ${choices ? `<div class="dl-wide">${choices}${filesHtml(r)}</div>` : ''}
  </div>`;
}

function bannerHtml() {
  if (!banner) return '';
  const tone = banner.tone === 'bad' ? 'bad' : banner.tone === 'warn' ? 'warn' : 'ok';
  return `<div class="notice dl-banner ${tone === 'bad' ? 'bad' : ''}" role="${tone === 'bad' ? 'alert' : 'status'}" data-dl-banner-msg="${tone}">
    <b class="${tone}">${esc(banner.text)}</b>${banner.settings ? ` <button class="btn small" data-tab="reglages">${tr('Ouvrir Réglages', 'Open Settings')}</button>` : ''}</div>`;
}

function pasteHtml() {
  const acc = nexusAccount();
  if (!acc.connected || acc.premium) return '';
  return `<section class="sec dl-paste">
    <h2>${tr('Compte gratuit : colle le lien de Nexus', 'Free account: paste the Nexus link')}</h2>
    <ol class="nx-steps">
      <li>${tr('Clique « Ouvrir sur Nexus » sur la ligne du mod : la page de ses fichiers s\'ouvre dans ton navigateur.', 'Click "Open on Nexus" on the mod\'s row: its files page opens in your browser.')}</li>
      <li>${tr('Sur Nexus, clique « Mod Manager Download » pour le fichier voulu (une fois par fichier).', 'On Nexus, click "Mod Manager Download" for the file you want (once per file).')}</li>
      <li>${tr('Copie le lien qui commence par <code>nxm://</code> (si rien ne se passe, fais un clic droit sur le lien de téléchargement de Nexus et copie son adresse), puis colle-le ici.',
    'Copy the link that starts with <code>nxm://</code> (if nothing happens, right-click the Nexus download link and copy its address), then paste it here.')}</li>
    </ol>
    <div class="nx-key">
      <label for="dl-nxm">${tr('Lien nxm://', 'nxm:// link')}</label>
      <input type="text" id="dl-nxm" autocomplete="off" spellcheck="false" placeholder="nxm://cyberpunk2077/mods/…">
      <button class="btn small" data-dl-action="nxm">${tr('Utiliser ce lien', 'Use this link')}</button>
    </div>
    <div data-dl-paste-msg>${pasteMsg ? `<p class="notice ${pasteMsg.tone === 'bad' ? 'bad' : ''}" role="${pasteMsg.tone === 'bad' ? 'alert' : 'status'}"><b class="${pasteMsg.tone}">${esc(pasteMsg.text)}</b></p>` : ''}</div>
  </section>`;
}

function accountHtml() {
  const acc = nexusAccount();
  if (!acc.connected) return `<span class="tag bad">${tr('Pas connecté', 'Not connected')}</span> <button class="linkbtn" data-tab="reglages">${tr('Ajouter ta clé dans Réglages', 'Add your key in Settings')}</button>`;
  return `${esc(acc.name)}, ${acc.premium ? '<span class="tag ok">Premium</span>' : `<span class="tag plain">${tr('Compte gratuit', 'Free account')}</span>`} · <button class="linkbtn" data-tab="reglages">${tr('Réglages', 'Settings')}</button>`;
}

export function downloadsView() {
  loadDone();
  const items = allItems();
  const list = items.map((it) => rowHtml(rowFor(it))).join('');
  const dir = downloadDir();
  return `<div class="page dl-page">
    <header class="mhead"><div><h1>${tr('Téléchargements', 'Downloads')}</h1></div>
      <div class="actions-group"><button class="btn primary" data-dl-action="all">${tr('Tout télécharger', 'Download all')}</button></div></header>
    <div data-dl-banner>${bannerHtml()}</div>
    <dl class="kv dl-facts">
      <dt>${tr('Compte Nexus', 'Nexus account')}</dt><dd data-dl-account>${accountHtml()}</dd>
      <dt>${tr('Dossier', 'Folder')}</dt><dd>${dir ? `<code>${esc(showPath(dir))}</code>` : tr('le dossier Téléchargements de ton navigateur', 'your browser\'s Downloads folder')}</dd>
      <dt>Quota</dt><dd data-dl-quota>${esc(quotaLine(true))}</dd>
    </dl>
    ${pasteHtml()}
    <div class="dl-list" data-dl-list>${list || `<p class="empty">${tr('Ta sélection est vide : coche des mods pour les voir ici.', 'Your selection is empty: check some mods to see them here.')}</p>`}</div>
    ${opts.extraHtml()}
  </div>`;
}

// Met à jour une ligne (ou seulement les états) et l'en-tête, sans tout redessiner.
function refresh(key, onlyState = false) {
  const view = document.querySelector('.dl-page');
  if (!view) { if (!onlyState) opts.changed(); return; }
  const r = rows.get(key);
  const el = r && view.querySelector(`[data-dl-row="${CSS.escape(key)}"]`);
  if (el) {
    statusOf(r);
    if (onlyState) {
      el.querySelector('[data-dl-state]').innerHTML = stateHtml(r);
      el.dataset.dlStatus = r.status;
      for (const li of el.querySelectorAll('[data-dl-f]')) {
        const f = fileOf(r, Number(li.dataset.dlF));
        if (!f) continue;
        li.dataset.dlFstatus = r.states.get(f.file_id)?.status ?? 'idle';
        li.querySelector('[data-dl-fstate]').innerHTML = fileStateHtml(r, f);
      }
    } else el.outerHTML = rowHtml(r);
  } else if (r) {
    opts.rerender();
    return;
  }
  refreshHead();
  if (!onlyState) opts.changed();
}
function refreshHead() {
  const view = document.querySelector('.dl-page');
  if (!view) return;
  const b = view.querySelector('[data-dl-banner]'); if (b) b.innerHTML = bannerHtml();
  const q = view.querySelector('[data-dl-quota]'); if (q) q.textContent = quotaLine(true);
  const p = view.querySelector('[data-dl-paste-msg]');
  if (p) p.innerHTML = pasteMsg ? `<p class="notice ${pasteMsg.tone === 'bad' ? 'bad' : ''}" role="${pasteMsg.tone === 'bad' ? 'alert' : 'status'}"><b class="${pasteMsg.tone}">${esc(pasteMsg.text)}</b></p>` : '';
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
  if (working) return;
  working = true;
  try {
    while (queue.length) {
      const job = queue.shift();
      const r = rows.get(job.key);
      if (!r) continue;
      await processJob(r, job);
      refresh(r.key);
    }
  } finally { working = false; }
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
        r.files = await listFiles(opts.game, id); r.listedAt = Date.now();
        r.listing = false;
        for (const fid of defaultFileChoice(r.files, r.item.hints)) r.checked.add(fid);
        r.hints = r.item.hints ?? [];
        saveChecked(r);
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

async function curlDownload(r, fileId, url) {
  const N = await loadClient();
  if (!listening) { await N.events.on('spawnedProcess', onProcEvent); listening = true; }
  const f = fstate(r, fileId);
  const file = fileOf(r, fileId);
  const expected = fileSize(file);
  const name = targetName(r, fileId, file);
  const final = `${downloadDir()}/${name}`;
  const part = `${final}.part`;
  const cfg = buildCurlConfig({ url, output: part, maxBytes: expected ? expected.bytes + 1024 * 1024 : null, allowHttp: !!downloadTestBase() });
  f.status = 'downloading'; f.progress = 0; refresh(r.key, true);

  const res = await new Promise((resolve) => {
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
  const { code } = res;
  f.procId = null;
  const info = parseCurlDone(res.out);
  const removePart = async () => { try { await N.filesystem.remove(part); } catch { /* absent */ } };
  if (code === -1) throw new NexusError(tr(`CBModTune n'a pas pu lancer le téléchargement (programme curl refusé ou absent). (Détail : ${res.err || 'aucun'})`, `CBModTune couldn't start the download (curl program refused or missing). (Details: ${res.err || 'none'})`));
  if (f.cancelled) { await removePart(); f.status = 'cancelled'; return; }
  if (code !== 0 || !info || info.http < 200 || info.http >= 300) {
    await removePart();
    throw new NexusError(`${curlErrorText(code, info, res.err)} (${tr('Détail : ', 'Details: ')}${processDetail(code, res.err)})`);
  }
  if (!sizeMatches(expected, info.size)) {
    await removePart();
    throw new NexusError(tr('Le fichier reçu n\'a pas la taille annoncée par Nexus. Il a été effacé. Réessaie.', 'The file received isn\'t the size Nexus announced. It was deleted. Try again.'));
  }
  try { await N.filesystem.remove(final); } catch { /* pas d'ancien fichier */ }
  try { await N.filesystem.move(part, final); } catch {
    await removePart();
    throw new NexusError(tr('CBModTune n\'a pas pu ranger le fichier dans son dossier downloads.', 'CBModTune couldn\'t move the file into its downloads folder.'));
  }
  const at = new Date().toISOString();
  Object.assign(f, { status: 'done', path: final, progress: 100, doneAt: at });
  const d = (done[r.key] = done[r.key] && done[r.key].nexusId === r.item.nexusId ? done[r.key] : { nexusId: r.item.nexusId, files: {}, checked: [] });
  d.files[fileId] = { name, fileName: name, label: file?.name ?? name, category: file?.category_name ?? null, version: file?.version ?? null, path: final, size: info.size, at };
  saveChecked(r);
}

async function cancel(key) {
  const r = rows.get(key);
  if (!r) return;
  if (r.listing) r.cancelled = true;
  for (let i = queue.length - 1; i >= 0; i--) {
    if (queue[i].key !== key) continue;
    const [j] = queue.splice(i, 1);
    if (j.fileId !== null) { const s = r.states.get(j.fileId); if (s) s.status = 'cancelled'; }
  }
  r.rowQueued = false;
  for (const s of r.states.values()) {
    if (!BUSY.has(s.status)) continue;
    s.cancelled = true;
    if (s.status === 'queued') s.status = 'cancelled';
    if (s.procId !== null && inLauncher()) {
      try { const N = await loadClient(); await N.os.updateSpawnedProcess(s.procId, 'exit'); } catch { /* déjà fini */ }
    }
  }
  refresh(key);
}

// Fenêtre des fichiers d'un mod : ses choix, ses fichiers Nexus avec leur état (dans le jeu, téléchargé, à
// télécharger), « J'ai déjà ce fichier » et « Je l'ai déjà installé moi-même ». La liste est lue si besoin.
let filesOpen = null; // clé du mod dont la fenêtre des fichiers est ouverte
async function showFiles(key) {
  const r = rows.get(key);
  if (!r || r.listing) return;
  if (!r.files && !isSelfInstalled(key)) {
    if (needAccount()) return;
    r.listing = true; r.error = null; refresh(key);
    try {
      r.files = await listFiles(opts.game, r.item.nexusId); r.listedAt = Date.now();
      for (const fid of defaultFileChoice(r.files, r.item.hints)) r.checked.add(fid);
      r.hints = r.item.hints ?? [];
      saveChecked(r);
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
function refreshFilesWindow() {
  const el = filesOpen && document.querySelector(`#modal[open] [data-opt-window="${CSS.escape(filesOpen)}"]`);
  if (!el) { filesOpen = null; return; }
  el.innerHTML = optionBlockHtml(filesOpen);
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
// (un nouveau fichier sur Nexus redemande alors les options) ; rien d'autre n'est demandé à Nexus, un appel à la
// fois. Première lecture : les fichiers par défaut sont cochés comme dans Téléchargements ; relecture : les cases
// ne bougent pas. Rend { problems }.
export const LIST_MAX_AGE = 24 * 3600 * 1000;
export async function ensureListed(keys, onProgress = () => {}, maxAge = LIST_MAX_AGE) {
  loadDone();
  const stale = (r) => !r.files || !Number.isFinite(r.listedAt) || Date.now() - r.listedAt > maxAge;
  const list = keys.map(rowOfKey).filter((r) => r && r.item.nexusId && stale(r) && !r.listing && !isSelfInstalled(r.key) && !BUSY.has(statusOf(r)));
  const problems = [];
  let i = 0;
  for (const r of list) {
    onProgress({ done: i++, total: list.length, label: r.item.label });
    const first = !r.files;
    r.listing = true; r.error = null;
    try {
      r.files = await listFiles(opts.game, r.item.nexusId); r.listedAt = Date.now();
      if (first) { for (const fid of defaultFileChoice(r.files, r.item.hints)) r.checked.add(fid); r.hints = r.item.hints ?? []; }
      saveChecked(r);
    } catch (e) {
      r.error = e instanceof NexusError ? e.userMessage : TXT.odd;
      problems.push({ key: r.key, label: r.item.label, why: r.error });
      if (e instanceof NexusError && e.status === 429) { r.listing = false; break; }
    }
    r.listing = false;
    refresh(r.key);
  }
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
    return O.needsOptions({ choiceIds: choiceIdsOf(key), files: r.files, confirmed: d?.confirmed ?? null, self: isSelfInstalled(key) });
  });
}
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
  const files = !r.files && !list.length
    ? `<p class="faint">${r.error ? `<span class="bad">${esc(r.error)}</span>` : tr('Fichier : le dernier fichier principal', 'File: the latest main file')}</p>`
    : `<ul class="opt-files">${list.map((f) => {
      const st = O.fileState(f.file_id, { inGame, downloaded });
      const busy = BUSY.has(r.states.get(f.file_id)?.status);
      const sz = fileSize(f);
      const tag = st === 'game' ? `<span class="tag ok">${tr('Déjà dans le jeu', 'Already in the game')}</span>`
        : st === 'downloaded' ? `<span class="tag ok">${tr('Déjà téléchargé', 'Already downloaded')}</span>`
          : `<span class="tag plain">${sz ? tr(`À télécharger (${formatSize(sz.bytes)})`, `To download (${formatSize(sz.bytes)})`) : tr('À télécharger', 'To download')}</span>`;
      const own = st === 'todo' && downloadDir() && r.files?.some((x) => x.file_id === f.file_id)
        ? ` <button class="linkbtn" data-opt-own="${attr(key)}" data-opt-fid="${f.file_id}" ${busy ? 'disabled' : ''}>${tr('J\'ai déjà ce fichier', 'I already have this file')}</button>` : '';
      return `<li class="opt-f" data-opt-f="${f.file_id}" data-opt-fstate="${st}">
        <label class="opt-fl"><input type="checkbox" data-opt-file="${attr(key)}" value="${f.file_id}" ${r.checked.has(f.file_id) ? 'checked' : ''} ${busy ? 'disabled' : ''}>
          <span class="opt-fn">${esc(f.name ?? f.file_name ?? fileNo(f.file_id))}${f.version ? ` <span class="faint">${esc(f.version)}</span>` : ''}</span>
          <span class="faint">${esc(catFr(f))}</span>${fresh.has(f.file_id) ? ` <span class="tag warn">${tr('Nouveau', 'New')}</span>` : ''}</label>
        <span class="opt-fs">${tag}${own}</span></li>`;
    }).join('')}</ul>`;
  const m = ownMsg.get(key);
  const msg = m ? `<p class="opt-msg ${m.tone}" role="${m.tone === 'bad' ? 'alert' : 'status'}" data-opt-msg="${m.tone}">${esc(m.text)}</p>` : '';
  return `<section class="opt-mod" data-opt-mod="${attr(key)}" data-opt-self-on="0">${head}${opts.choicesHtml(it, true) ?? ''}${files}${msg}</section>`;
}
// Fichiers apparus sur Nexus depuis la dernière confirmation de cet élément.
export function freshFiles(key) {
  loadDone();
  const r = rowOfKey(key);
  const d = r && done[key]?.nexusId === r.item.nexusId ? done[key] : null;
  return O.newFileIds(r?.files ?? null, d?.confirmed ?? null);
}

function useNxm(text) {
  const link = parseNxm(text);
  if (link.error) { pasteMsg = { tone: 'bad', text: link.error }; refreshHead(); return; }
  if (link.game !== opts.game) { pasteMsg = { tone: 'bad', text: tr(`Ce lien est pour un autre jeu (${link.game}). CBModTune ne gère que ${opts.game}.`, `This link is for another game (${link.game}). CBModTune only handles ${opts.game}.`) }; refreshHead(); return; }
  if (nxmExpired(link)) { pasteMsg = { tone: 'bad', text: TXT.linkExpired }; refreshHead(); return; }
  let item = allItems().find((i) => i.nexusId === link.modId);
  if (!item) {
    // Libellé lu à chaque affichage (getter) : il suit la langue choisie.
    const modId = link.modId;
    item = { key: `nxm:${modId}`, kind: 'mod', get label() { return tr(`Mod Nexus n°${modId}`, `Nexus mod #${modId}`); }, nexusId: modId };
    extra.push(item);
  }
  const r = rowFor(item);
  if (r.listing || r.rowQueued || BUSY.has(r.states.get(link.fileId)?.status)) { pasteMsg = { tone: 'bad', text: tr(`« ${item.label} » est déjà en cours.`, `"${item.label}" is already in progress.`) }; refreshHead(); return; }
  pasteMsg = { tone: 'ok', text: tr(`Lien reçu pour « ${item.label} ».`, `Link received for "${item.label}".`) };
  const input = document.getElementById('dl-nxm'); if (input) input.value = '';
  if (!document.querySelector(`[data-dl-row="${CSS.escape(item.key)}"]`)) opts.rerender();
  enqueue(item.key, { nxm: link });
}

// Garde les cases cochées, les choix qui les ont cochées et la liste des fichiers (sans l'appel à refaire).
const LISTED_KEYS = ['file_id', 'category_id', 'category_name', 'name', 'version', 'file_name', 'size_kb', 'size_in_bytes', 'uploaded_timestamp'];
function saveChecked(r) {
  if (!r.item?.nexusId) return;
  loadDone();
  const d = (done[r.key] = done[r.key] && done[r.key].nexusId === r.item.nexusId ? done[r.key] : { nexusId: r.item.nexusId, files: {}, checked: [] });
  d.checked = [...r.checked];
  d.hints = [...(r.hints ?? [])];
  if (Number.isFinite(r.listedAt)) d.listedAt = r.listedAt;
  if (r.files) d.listed = visibleFiles(r.files).map((f) => Object.fromEntries(LISTED_KEYS.filter((k) => f[k] !== undefined).map((k) => [k, f[k]])));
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
      enqueue(key, { force: 'dlForce' in b.dataset });
    } else if (act === 'all') {
      if (needAccount()) return;
      const items = allItems().map(rowFor).filter((r) => r.item.nexusId && !BUSY.has(r.status) && r.status !== 'listing' && r.status !== 'done' && r.status !== 'self');
      const acc = nexusAccount();
      banner = items.length
        ? (acc.premium ? null : { tone: 'warn', text: tr('Compte gratuit : CBModTune lit la liste des fichiers, puis il faut ouvrir chaque fichier sur Nexus (« Mod Manager Download ») et coller le lien ici.', 'Free account: CBModTune reads the file list, then you need to open each file on Nexus ("Mod Manager Download") and paste the link here.') })
        : { tone: 'ok', text: tr('Rien à télécharger : tout est déjà fait, ou aucun mod n\'a de lien Nexus.', 'Nothing to download: everything is already done, or no mod has a Nexus link.') };
      refreshHead();
      for (const r of items) enqueue(r.key);
    } else if (act === 'cancel') cancel(key);
    else if (act === 'files') showFiles(key);
    else if (act === 'nxm') {
      if (needAccount()) return;
      useNxm(document.getElementById('dl-nxm')?.value ?? '');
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
    const b = e.target.closest?.('[data-opt-self], [data-opt-own]');
    if (!b || b.disabled) return;
    if (b.dataset.optSelf) { ownMsg.delete(b.dataset.optSelf); setSelfInstalled(b.dataset.optSelf, b.dataset.optOn === '1'); return; }
    if (b.dataset.optOwn) pickOwnFile(b.dataset.optOwn, Number(b.dataset.optFid));
  });
  document.addEventListener('change', (e) => {
    const key = e.target?.dataset?.optFile;
    if (key !== undefined) {
      const r = rowOfKey(key);
      if (!r) return;
      const id = Number(e.target.value);
      if (e.target.checked) r.checked.add(id); else r.checked.delete(id);
      saveChecked(r);
      refresh(key);
      optChanged();
    } else if (e.target?.dataset?.ichoiceMod && e.target.closest?.('#modal')) {
      // Un choix (voix, langue…) changé dans la fenêtre : main.js l'enregistre d'abord, puis les cases suivent.
      setTimeout(optChanged, 0);
    }
  });
  document.addEventListener('mem:opt', refreshFilesWindow);
  // Fenêtre des fichiers fermée : son contenu part avec elle (ses cases doublent celles de la page).
  document.getElementById('modal')?.addEventListener('close', () => {
    const body = filesOpen && document.querySelector('#modal [data-opt-window]');
    if (body) body.remove();
    filesOpen = null;
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target?.id === 'dl-nxm') { e.preventDefault(); document.querySelector('[data-dl-action="nxm"]')?.click(); }
  });
}
