// Gestionnaire de téléchargements par mod (onglet « Téléchargements »), voir docs/launcher.md.
//
// Entrée générique : une liste [{ key, label, nexusId|null, parent? }] (aujourd'hui : la sélection et les
// outils qu'elle demande, itemsFromSelection ; dans l'application, main.js passe resolveInstall(...).items du moteur).
// Une ligne par élément : fichier choisi (dernier fichier MAIN par défaut), taille, état, boutons.
//
// - Premium : l'API donne le lien, MEM télécharge.
// - Compte gratuit : « Ouvrir sur Nexus », l'utilisateur clique « Mod Manager Download », colle le lien nxm://
//   ici ; MEM demande alors le lien à l'API avec la clé du lien nxm (seule voie permise par Nexus).
// - Dans l'application : curl (programme de Windows) écrit dans <dossier de MEM.exe>/downloads/, jamais
//   dans le jeu ; taille vérifiée. Dans le navigateur : un lien que le navigateur télécharge lui-même.
// Une seule demande à la fois (file d'attente), chaque demande part d'un clic.
import { inLauncher, loadClient } from './updater.js';
import {
  nexusAccount, nexusRequiredMessage, listFiles, downloadLinks, pickMainFile, visibleFiles, fileSize, formatSize,
  sizeMatches, sanitizeFileName, parseNxm, nxmExpired, allowedDownloadUrl, downloadTestBase, nexusFilesPage,
  quotaLine, NexusError, TXT,
} from './nexus.js';

const STORE = 'mem.downloads.v1';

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
    return 'Le programme curl de Windows est introuvable. Il faut Windows 10 à jour ou Windows 11.';
  }
  if (code === 22) {
    const h = done?.http ?? 0;
    if (h === 403 || h === 410) return 'Le lien de Nexus a expiré. Clique sur « Réessayer ».';
    if (h === 404) return TXT.notFound;
    return `Le serveur de Nexus a refusé le fichier (code ${h || 'inconnu'}).`;
  }
  if ([5, 6, 7, 28, 35, 52, 55, 56].includes(code)) return 'La connexion s\'est coupée pendant le téléchargement. Réessaie.';
  if (code === 23) return 'MEM n\'a pas pu écrire le fichier dans son dossier downloads.';
  if (code === 63) return 'Le fichier est plus gros que ce que Nexus annonçait. Il a été effacé.';
  if (code === 1) return 'Le lien n\'est pas sûr (pas en https). Rien n\'a été téléchargé.';
  return `Le téléchargement a échoué (code ${code}). Réessaie.`;
}

// ---------------------------------------------------------------- état

let opts = { getItems: () => [], game: 'cyberpunk2077', rerender: () => {} };
const rows = new Map();   // key → état de la ligne
const extra = [];         // éléments ajoutés par un lien nxm d'un mod hors de la liste
const queue = [];         // { key, nxm }
let working = false;
let banner = null;        // { tone: 'bad' | 'warn' | 'ok', text, settings?: true }
let pasteMsg = null;      // { tone, text }
let loaded = false;
let done = {};            // téléchargements terminés (mem.downloads.v1)

function loadDone() {
  if (loaded) return;
  loaded = true;
  try { done = JSON.parse(localStorage.getItem(STORE)) ?? {}; } catch { done = {}; }
  if (!done || typeof done !== 'object' || Array.isArray(done)) done = {};
}
function saveDone() { try { localStorage.setItem(STORE, JSON.stringify(done)); } catch { /* stockage indisponible */ } }

function allItems() {
  const items = opts.getItems() ?? [];
  const keys = new Set(items.map((i) => i.key));
  return [...items, ...extra.filter((i) => !keys.has(i.key))];
}

function rowFor(item) {
  let r = rows.get(item.key);
  if (!r) {
    r = { key: item.key, status: 'idle', files: null, fileId: null, progress: null, error: null, path: null, link: null, procId: null, cancelled: false };
    const d = done[item.key];
    if (inLauncher() && d && d.nexusId === item.nexusId) Object.assign(r, { status: 'done', path: d.path, fileId: d.fileId, doneName: d.name, doneAt: d.at });
    rows.set(item.key, r);
  }
  r.item = item;
  if (!item.nexusId) r.status = 'nolink';
  else if (r.status === 'nolink') r.status = 'idle';
  return r;
}

export function downloadDir() {
  return inLauncher() && window.NL_PATH ? `${window.NL_PATH}/downloads` : null;
}
const showPath = (p) => (window.NL_OS === 'Windows' ? String(p).replace(/\//g, '\\') : String(p));

// ---------------------------------------------------------------- rendu

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const attr = esc;
const CAT_FR = { MAIN: 'principal', UPDATE: 'mise à jour', OPTIONAL: 'optionnel', OPTION: 'optionnel', MISCELLANEOUS: 'divers', PATCH: 'correctif' };
const catFr = (f) => CAT_FR[String(f.category_name ?? '').toUpperCase()] ?? String(f.category_name ?? 'autre').toLowerCase();
const busyStates = new Set(['queued', 'listing', 'linking', 'downloading']);

function chosenFile(r) { return r.files?.find((f) => f.file_id === r.fileId) ?? null; }

function fileControl(r) {
  if (!r.item.nexusId) return '';
  if (!r.files) {
    return `<span class="faint">Fichier : le dernier fichier principal</span>
      <button class="linkbtn" data-dl-action="files" data-dl-key="${attr(r.key)}" ${busyStates.has(r.status) ? 'disabled' : ''}>Voir les fichiers</button>`;
  }
  const files = visibleFiles(r.files);
  if (!files.length) return '<span class="faint">Nexus ne propose aucun fichier pour ce mod.</span>';
  const opt = (f) => {
    const sz = fileSize(f);
    return `<option value="${f.file_id}" ${f.file_id === r.fileId ? 'selected' : ''}>${esc(f.name ?? f.file_name)}${f.version ? ` ${esc(f.version)}` : ''} (${esc(catFr(f))}${sz ? `, ${esc(formatSize(sz.bytes))}` : ''})</option>`;
  };
  const none = r.fileId === null ? '<option value="" selected>Choisis un fichier</option>' : '';
  return `<label class="dl-pick">Fichier <select data-dl-file="${attr(r.key)}" ${busyStates.has(r.status) ? 'disabled' : ''}>${none}${files.map(opt).join('')}</select></label>`;
}

function stateHtml(r) {
  const t = (tone, word, more = '') => `<span class="tag ${tone}">${esc(word)}</span>${more ? `<span class="dl-more"> · ${more}</span>` : ''}`;
  switch (r.status) {
    case 'nolink': return t('plain', 'Sans lien Nexus', 'pas d\'adresse Nexus dans la liste de démo');
    case 'idle': return t('plain', 'En attente');
    case 'queued': return t('plain', 'Dans la file');
    case 'listing': return t('plain', 'Lecture des fichiers…');
    case 'linking': return t('plain', 'Demande du lien…');
    case 'downloading': {
      const p = r.progress ?? 0;
      return `${t('plain', `Téléchargement ${Math.floor(p)} %`)}<div class="dl-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.floor(p)}"><span style="width:${p}%"></span></div>`;
    }
    case 'needs-nxm': return t('warn', 'À ouvrir sur Nexus', 'puis « Mod Manager Download », et colle le lien en haut.');
    case 'link-ready': return t('ok', 'Lien prêt', `<a href="${attr(r.link)}" target="_blank" rel="noopener noreferrer" data-dl-link>Télécharger le fichier</a> : ton navigateur le range dans son dossier Téléchargements.`);
    case 'done': return t('ok', 'Terminé', `Rangé dans <code>${esc(showPath(r.path))}</code>`);
    case 'cancelled': return t('plain', 'Annulé');
    case 'error': return t('bad', 'Erreur', `<span class="bad">${esc(r.error)}</span>`);
    default: return '';
  }
}

function buttons(r) {
  if (!r.item.nexusId) return '';
  const k = attr(r.key);
  const acc = nexusAccount();
  const nexusBtn = `<a class="btn small" href="${attr(nexusFilesPage(opts.game, r.item.nexusId, r.fileId))}" target="_blank" rel="noopener noreferrer" data-dl-nexus>Ouvrir sur Nexus</a>`;
  const freeExtra = acc.connected && !acc.premium ? nexusBtn : '';
  if (busyStates.has(r.status)) return `<button class="btn small" data-dl-action="cancel" data-dl-key="${k}">Annuler</button>`;
  if (r.status === 'needs-nxm') return nexusBtn;
  if (r.status === 'error') return `<button class="btn small" data-dl-action="start" data-dl-key="${k}">Réessayer</button>${freeExtra}`;
  if (r.status === 'done' || r.status === 'link-ready') return `<button class="btn small" data-dl-action="start" data-dl-key="${k}">Télécharger à nouveau</button>`;
  return `<button class="btn small" data-dl-action="start" data-dl-key="${k}">Télécharger</button>${freeExtra}`;
}

function rowHtml(r) {
  const it = r.item;
  const parent = Array.isArray(it.parent) ? it.parent.join(', ') : it.parent;
  const sz = fileSize(chosenFile(r));
  return `<div class="dl-row" data-dl-row="${attr(r.key)}" data-dl-status="${r.status}">
    <div class="dl-main">
      <div class="dl-name"><b>${esc(it.label)}</b>${it.nexusId ? ` <span class="faint">Nexus n°${it.nexusId}</span>` : ''}${parent ? `<span class="dl-for">Outil nécessaire pour ${esc(parent)}</span>` : ''}</div>
      ${it.nexusId ? `<div class="dl-file">${fileControl(r)}${sz ? ` <span class="dl-size">${esc(formatSize(sz.bytes))}</span>` : ''}</div>` : ''}
    </div>
    <div class="dl-state" data-dl-state>${stateHtml(r)}</div>
    <div class="dl-btns">${buttons(r)}</div>
  </div>`;
}

function bannerHtml() {
  if (!banner) return '';
  const tone = banner.tone === 'bad' ? 'bad' : banner.tone === 'warn' ? 'warn' : 'ok';
  return `<div class="notice dl-banner ${tone === 'bad' ? 'bad' : ''}" role="${tone === 'bad' ? 'alert' : 'status'}" data-dl-banner-msg="${tone}">
    <b class="${tone}">${esc(banner.text)}</b>${banner.settings ? ' <button class="btn small" data-tab="reglages">Ouvrir Réglages</button>' : ''}</div>`;
}

function pasteHtml() {
  const acc = nexusAccount();
  if (!acc.connected || acc.premium) return '';
  return `<section class="sec dl-paste">
    <h2>Compte gratuit : colle le lien de Nexus</h2>
    <ol class="nx-steps">
      <li>Clique « Ouvrir sur Nexus » sur la ligne du mod : la page de ses fichiers s'ouvre dans ton navigateur.</li>
      <li>Sur Nexus, clique « Mod Manager Download » pour le fichier voulu.</li>
      <li>Copie le lien qui commence par <code>nxm://</code> (si rien ne se passe, fais un clic droit sur le lien de téléchargement de Nexus et copie son adresse), puis colle-le ici.</li>
    </ol>
    <div class="nx-key">
      <label for="dl-nxm">Lien nxm://</label>
      <input type="text" id="dl-nxm" autocomplete="off" spellcheck="false" placeholder="nxm://cyberpunk2077/mods/…">
      <button class="btn small" data-dl-action="nxm">Utiliser ce lien</button>
    </div>
    <div data-dl-paste-msg>${pasteMsg ? `<p class="notice ${pasteMsg.tone === 'bad' ? 'bad' : ''}" role="${pasteMsg.tone === 'bad' ? 'alert' : 'status'}"><b class="${pasteMsg.tone}">${esc(pasteMsg.text)}</b></p>` : ''}</div>
  </section>`;
}

function accountHtml() {
  const acc = nexusAccount();
  if (!acc.connected) return '<span class="tag bad">Pas connecté</span> <button class="linkbtn" data-tab="reglages">Ajouter ta clé dans Réglages</button>';
  return `${esc(acc.name)}, ${acc.premium ? '<span class="tag ok">Premium</span>' : '<span class="tag plain">Compte gratuit</span>'} · <button class="linkbtn" data-tab="reglages">Réglages</button>`;
}

export function downloadsView() {
  loadDone();
  const items = allItems();
  const list = items.map((it) => rowHtml(rowFor(it))).join('');
  const dir = downloadDir();
  const tools = items.filter((i) => i.kind === 'framework').length;
  return `<div class="page dl-page">
    <header class="mhead"><div><h1>Téléchargements</h1><p>Une ligne par mod de ta sélection${tools ? ' et par outil dont ils ont besoin' : ''}.</p></div>
      <div class="actions-group"><button class="btn primary" data-dl-action="all">Tout télécharger</button></div></header>
    <div data-dl-banner>${bannerHtml()}</div>
    <dl class="kv dl-facts">
      <dt>Compte Nexus</dt><dd data-dl-account>${accountHtml()}</dd>
      <dt>Dossier</dt><dd>${dir ? `<code>${esc(showPath(dir))}</code>` : 'le dossier Téléchargements de ton navigateur'}</dd>
      <dt>Quota</dt><dd data-dl-quota>${esc(quotaLine().replace(/^Demandes restantes chez Nexus : /, ''))}</dd>
    </dl>
    <p class="note">Rien n'est installé et rien n'est copié dans le jeu : les fichiers restent dans ce dossier.${inLauncher() ? '' : ' Dans le navigateur, MEM prépare les liens ; le téléchargement suivi ligne par ligne est dans l\'application.'}</p>
    ${pasteHtml()}
    <div class="dl-list" data-dl-list>${list || '<p class="empty">Ta sélection est vide : coche des mods pour les voir ici.</p>'}</div>
  </div>`;
}

// Met à jour une ligne (ou seulement son état) et l'en-tête, sans tout redessiner.
function refresh(key, onlyState = false) {
  const view = document.querySelector('.dl-page');
  if (!view) return;
  const r = rows.get(key);
  const el = r && view.querySelector(`[data-dl-row="${CSS.escape(key)}"]`);
  if (el) {
    if (onlyState) { el.querySelector('[data-dl-state]').innerHTML = stateHtml(r); el.dataset.dlStatus = r.status; }
    else el.outerHTML = rowHtml(r);
  } else if (r) {
    opts.rerender();
    return;
  }
  refreshHead();
}
function refreshHead() {
  const view = document.querySelector('.dl-page');
  if (!view) return;
  const b = view.querySelector('[data-dl-banner]'); if (b) b.innerHTML = bannerHtml();
  const q = view.querySelector('[data-dl-quota]'); if (q) q.textContent = quotaLine().replace(/^Demandes restantes chez Nexus : /, '');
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

function enqueue(key, nxm = null) {
  const r = rows.get(key);
  if (!r || !r.item.nexusId || busyStates.has(r.status)) return;
  Object.assign(r, { status: 'queued', error: null, progress: null, cancelled: false, link: null });
  queue.push({ key, nxm });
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
      if (!r || r.status !== 'queued') continue;
      await processJob(r, job);
      refresh(r.key);
    }
  } finally { working = false; }
}

async function processJob(r, job) {
  const id = r.item.nexusId;
  try {
    if (!r.files) {
      r.status = 'listing'; refresh(r.key);
      r.files = await listFiles(opts.game, id);
      if (r.fileId === null) r.fileId = pickMainFile(r.files)?.file_id ?? null;
      if (r.cancelled) { r.status = 'cancelled'; return; }
    }
    if (job.nxm) r.fileId = job.nxm.fileId;
    if (r.fileId === null) throw new NexusError('Ce mod n\'a pas de fichier principal. Choisis un fichier dans la liste.');
    const acc = nexusAccount();
    if (!acc.connected) throw new NexusError(nexusRequiredMessage());
    if (!acc.premium && !job.nxm) { r.status = 'needs-nxm'; return; }
    if (job.nxm && nxmExpired(job.nxm)) throw new NexusError(TXT.linkExpired);
    r.status = 'linking'; refresh(r.key);
    const links = await downloadLinks(opts.game, id, r.fileId, job.nxm);
    if (r.cancelled) { r.status = 'cancelled'; return; }
    const url = links[0].URI;
    if (!allowedDownloadUrl(url, downloadTestBase())) throw new NexusError('Le lien donné par Nexus n\'est pas à une adresse connue de Nexus. Rien n\'a été téléchargé.');
    if (inLauncher()) await curlDownload(r, url);
    else { r.status = 'link-ready'; r.link = url; }
  } catch (e) {
    r.status = 'error';
    r.error = e instanceof NexusError ? e.userMessage : 'Le téléchargement a échoué. Réessaie.';
    if (e instanceof NexusError && e.status === 429) {
      // Quota épuisé : on arrête tout ce qui attendait (plus aucune demande jusqu'à la remise à zéro).
      for (const j of queue.splice(0)) { const q = rows.get(j.key); if (q) { q.status = 'idle'; refresh(q.key); } }
      banner = { tone: 'bad', text: r.error };
    }
  }
}

// ---------------------------------------------------------------- application : curl

const procs = new Map(); // id du processus Neutralino → { r, out, err, finish }
let listening = false;

function onProcEvent(evt) {
  const { id, action, data } = evt.detail ?? {};
  const p = procs.get(id);
  if (!p) return;
  if (action === 'stdOut') p.out += data;
  else if (action === 'stdErr') {
    p.err = (p.err + data).slice(-4000);
    const v = curlProgress(data);
    if (v !== null && v !== p.r.progress) { p.r.progress = v; refresh(p.r.key, true); }
  } else if (action === 'exit') {
    procs.delete(id);
    p.finish({ code: Number(data), out: p.out, err: p.err });
  }
}

async function curlDownload(r, url) {
  const N = await loadClient();
  if (!listening) { await N.events.on('spawnedProcess', onProcEvent); listening = true; }
  const file = chosenFile(r);
  const expected = fileSize(file);
  const name = sanitizeFileName(file?.file_name, `nexus-${r.item.nexusId}-${r.fileId}.zip`);
  const final = `${downloadDir()}/${name}`;
  const part = `${final}.part`;
  const cfg = buildCurlConfig({ url, output: part, maxBytes: expected ? expected.bytes + 1024 * 1024 : null, allowHttp: !!downloadTestBase() });
  r.status = 'downloading'; r.progress = 0; refresh(r.key);

  const res = await new Promise((resolve) => {
    N.os.spawnProcess(curlCommand(window.NL_OS)).then(async (proc) => {
      const p = { r, out: '', err: '', finish: resolve };
      procs.set(proc.id, p);
      r.procId = proc.id;
      try {
        await N.os.updateSpawnedProcess(proc.id, 'stdIn', cfg);
        await N.os.updateSpawnedProcess(proc.id, 'stdInEnd');
      } catch {
        try { await N.os.updateSpawnedProcess(proc.id, 'exit'); } catch { /* déjà fini */ }
      }
    }, () => resolve({ code: -1, out: '', err: '' }));
  });
  const { code } = res;
  r.procId = null;
  const info = parseCurlDone(res.out);
  const removePart = async () => { try { await N.filesystem.remove(part); } catch { /* absent */ } };
  if (code === -1) throw new NexusError('MEM n\'a pas pu lancer le téléchargement (programme curl refusé ou absent).');
  if (r.cancelled) { await removePart(); r.status = 'cancelled'; return; }
  if (code !== 0 || !info || info.http < 200 || info.http >= 300) {
    await removePart();
    throw new NexusError(curlErrorText(code, info, res.err));
  }
  if (!sizeMatches(expected, info.size)) {
    await removePart();
    throw new NexusError('Le fichier reçu n\'a pas la taille annoncée par Nexus. Il a été effacé. Réessaie.');
  }
  try { await N.filesystem.remove(final); } catch { /* pas d'ancien fichier */ }
  try { await N.filesystem.move(part, final); } catch {
    await removePart();
    throw new NexusError('MEM n\'a pas pu ranger le fichier dans son dossier downloads.');
  }
  Object.assign(r, { status: 'done', path: final, progress: 100, doneName: name, doneAt: new Date().toISOString() });
  done[r.key] = { nexusId: r.item.nexusId, fileId: r.fileId, name, path: final, size: info.size, at: r.doneAt };
  saveDone();
}
async function cancel(key) {
  const r = rows.get(key);
  if (!r) return;
  r.cancelled = true;
  const i = queue.findIndex((j) => j.key === key);
  if (i >= 0) { queue.splice(i, 1); r.status = 'cancelled'; refresh(key); return; }
  if (r.procId !== null && inLauncher()) {
    try { const N = await loadClient(); await N.os.updateSpawnedProcess(r.procId, 'exit'); } catch { /* déjà fini */ }
  }
}

async function showFiles(key) {
  const r = rows.get(key);
  if (!r || busyStates.has(r.status) || needAccount()) return;
  const before = r.status;
  r.status = 'listing'; refresh(key);
  try {
    r.files = await listFiles(opts.game, r.item.nexusId);
    if (r.fileId === null) r.fileId = pickMainFile(r.files)?.file_id ?? null;
    r.status = before;
  } catch (e) {
    r.status = 'error';
    r.error = e instanceof NexusError ? e.userMessage : TXT.odd;
  }
  refresh(key);
}

function useNxm(text) {
  const link = parseNxm(text);
  if (link.error) { pasteMsg = { tone: 'bad', text: link.error }; refreshHead(); return; }
  if (link.game !== opts.game) { pasteMsg = { tone: 'bad', text: `Ce lien est pour un autre jeu (${link.game}). MEM ne gère que ${opts.game}.` }; refreshHead(); return; }
  if (nxmExpired(link)) { pasteMsg = { tone: 'bad', text: TXT.linkExpired }; refreshHead(); return; }
  let item = allItems().find((i) => i.nexusId === link.modId);
  if (!item) {
    item = { key: `nxm:${link.modId}`, kind: 'mod', label: `Mod Nexus n°${link.modId}`, nexusId: link.modId };
    extra.push(item);
  }
  const r = rowFor(item);
  if (busyStates.has(r.status)) { pasteMsg = { tone: 'bad', text: `« ${item.label} » est déjà en cours.` }; refreshHead(); return; }
  pasteMsg = { tone: 'ok', text: `Lien reçu pour « ${item.label} ».` };
  const input = document.getElementById('dl-nxm'); if (input) input.value = '';
  if (!document.querySelector(`[data-dl-row="${CSS.escape(item.key)}"]`)) opts.rerender();
  enqueue(item.key, link);
}

// ---------------------------------------------------------------- branchement

export function initDownloads(o) {
  opts = { ...opts, ...o };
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
      const items = allItems().map(rowFor).filter((r) => r.item.nexusId && !busyStates.has(r.status) && r.status !== 'done');
      const acc = nexusAccount();
      banner = items.length
        ? (acc.premium ? null : { tone: 'warn', text: 'Compte gratuit : MEM lit la liste des fichiers, puis il faut ouvrir chaque fichier sur Nexus (« Mod Manager Download ») et coller le lien ici.' })
        : { tone: 'ok', text: 'Rien à télécharger : tout est déjà fait, ou aucun mod n\'a de lien Nexus.' };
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
    const key = e.target?.dataset?.dlFile;
    if (key === undefined) return;
    const r = rows.get(key);
    if (!r) return;
    r.fileId = e.target.value ? Number(e.target.value) : null;
    if (r.status === 'done' || r.status === 'link-ready') r.status = 'idle';
    refresh(key);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target?.id === 'dl-nxm') { e.preventDefault(); document.querySelector('[data-dl-action="nxm"]')?.click(); }
  });
}
