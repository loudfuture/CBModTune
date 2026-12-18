// Compte Nexus Mods (page Réglages) et accès à l'API officielle v1, voir docs/launcher.md « Téléchargements Nexus ».
//
// Règles (spec §12, politique d'usage de l'API Nexus) :
// - seulement l'API officielle (api.nexusmods.com), avec la clé personnelle de l'utilisateur ;
// - chaque appel part d'un geste de l'utilisateur (aucun appel automatique au démarrage) ;
// - en-têtes d'identification Application-Name / Application-Version envoyés à chaque appel ;
// - quotas (en-têtes X-RL-*) lus, affichés et respectés : plus rien n'est demandé quand ils sont épuisés ;
// - un compte gratuit n'a pas de lien direct : il faut la clé « key/expires » d'un lien nxm:// obtenu en
//   cliquant « Mod Manager Download » sur le site de Nexus. On l'explique, on ne contourne rien.
// La clé ne va jamais ailleurs qu'à l'API Nexus, n'est jamais écrite dans le profil ni dans le journal.
// Elle est gardée dans localStorage sous « mem.nexus.v1 » (dans l'application : recopiée en clair dans le
// stockage Neutralino du dossier de MEM). Pas de coffre de l'OS avec Neutralino.
//
// Ce fichier ne lit rien au chargement : tout est lu après le démarrage (le stockage de l'application
// est remis en place avant boot).
import { inLauncher, loadClient } from './updater.js';

export const API_BASE = 'https://api.nexusmods.com';
export const APP_NAME = 'MEM';
const APP_VERSION_FALLBACK = '0.1.0'; // version de package.json, pour le prototype web
// Page officielle où chacun trouve sa clé personnelle (documentation de l'API v1).
export const KEY_PAGE = 'https://www.nexusmods.com/users/myaccount?tab=api%20access';
const STORE = 'mem.nexus.v1';
const QUOTA_STORE = 'mem.nexus.quota.v1';

// ---------------------------------------------------------------- textes

export const TXT = {
  required: 'Pas de compte Nexus : ajoute ta clé dans Réglages.',
  premium: 'Premium : MEM télécharge chaque fichier directement, en un clic, à pleine vitesse.',
  free: 'Compte gratuit : Nexus ne donne pas de lien direct aux comptes gratuits. Pour chaque fichier, '
    + 'tu cliques « Mod Manager Download » sur le site de Nexus, puis tu colles le lien dans MEM. '
    + 'La vitesse est limitée par Nexus.',
  badKey: 'Cette clé ne marche pas. Vérifie que tu l\'as copiée en entier.',
  keyRefused: 'Nexus refuse ta clé. Vérifie-la dans Réglages.',
  emptyKey: 'Colle d\'abord ta clé.',
  offline: 'Pas de réponse de Nexus. Vérifie ta connexion et réessaie.',
  tooMany: (when) => `Tu as fait trop de demandes à Nexus. Réessaie ${when}.`,
  premiumOnly: 'Ton compte est gratuit : Nexus demande de cliquer « Mod Manager Download » sur son site pour chaque fichier.',
  linkExpired: 'Ce lien Nexus n\'est plus valable. Reclique sur « Mod Manager Download » sur le site de Nexus.',
  notFound: 'Nexus ne trouve pas ce mod ou ce fichier.',
  server: (s) => `Nexus a répondu par une erreur (code ${s}). Réessaie plus tard.`,
  odd: 'Nexus a répondu quelque chose d\'inattendu. Réessaie plus tard.',
};

// Texte de l'erreur rouge « il faut un compte » (aussi pour la fenêtre d'installation, à brancher).
export const nexusRequiredMessage = () => TXT.required;

export class NexusError extends Error {
  constructor(userMessage, status = 0) { super(userMessage); this.userMessage = userMessage; this.status = status; }
}

// ---------------------------------------------------------------- fonctions pures (tests unitaires)

// Lien « Mod Manager Download » : nxm://<jeu>/mods/<mod>/files/<fichier>?key=…&expires=…&user_id=…
// Rend { game, modId, fileId, key, expires, userId } ou { error } (texte simple).
export function parseNxm(text) {
  const s = String(text ?? '').trim();
  const m = /^nxm:\/\/([a-z0-9_-]{1,64})\/mods\/(\d{1,10})\/files\/(\d{1,12})\/?(?:\?([^#\s]*))?$/i.exec(s);
  if (!m) return { error: 'Ce n\'est pas un lien Nexus « nxm:// » complet. Copie tout le lien, du début à la fin.' };
  const q = new URLSearchParams(m[4] ?? '');
  const key = q.get('key') ?? '';
  const expires = Number(q.get('expires'));
  if (!key || !/^[A-Za-z0-9_\-=+/.~]{1,256}$/.test(key) || !Number.isInteger(expires) || expires <= 0) {
    return { error: 'Ce lien n\'a pas la clé de téléchargement de Nexus. Reclique sur « Mod Manager Download » et copie le nouveau lien.' };
  }
  const userId = q.has('user_id') && /^\d{1,12}$/.test(q.get('user_id')) ? Number(q.get('user_id')) : null;
  return { game: m[1].toLowerCase(), modId: Number(m[2]), fileId: Number(m[3]), key, expires, userId };
}

export const nxmExpired = (link, nowMs = Date.now()) => link.expires * 1000 <= nowMs;

const CAT_HIDDEN = new Set(['OLD_VERSION', 'DELETED', 'ARCHIVED', 'REMOVED']);
const isMain = (f) => f.category_id === 1 || String(f.category_name ?? '').toUpperCase() === 'MAIN';
const fileTime = (f) => (Number.isFinite(f.uploaded_timestamp) ? f.uploaded_timestamp : 0);

// Fichiers proposés au choix : sans les anciennes versions ni les fichiers retirés ; MAIN d'abord, puis du plus récent au plus ancien.
export function visibleFiles(files) {
  if (!Array.isArray(files)) return [];
  return files
    .filter((f) => f && Number.isInteger(f.file_id) && !CAT_HIDDEN.has(String(f.category_name ?? '').toUpperCase()) && ![4, 6, 7].includes(f.category_id))
    .sort((a, b) => (isMain(b) - isMain(a)) || (fileTime(b) - fileTime(a)) || (b.file_id - a.file_id));
}

// Fichier par défaut : le dernier fichier MAIN mis en ligne ; aucun s'il n'y a pas de MAIN.
// Avec des choix (hints : variante, voix, langue…) et plusieurs MAIN, le plus récent dont le nom contient un choix
// (un mod qui met chaque variante dans son propre fichier principal : « Balanced », « Ultra »…).
export function pickMainFile(files, hints = []) {
  const mains = visibleFiles(files).filter(isMain);
  const hs = foldHints(hints);
  return (hs.length ? mains.find((f) => nameHas(f, hs)) : null) ?? mains[0] ?? null;
}

// Fichiers cochés par défaut dans Téléchargements : le dernier fichier MAIN, plus les fichiers optionnels dont le
// nom contient un choix d'installation de l'utilisateur (ex. « Omni Voices », « Français »). Rien d'inventé : seuls
// les vrais fichiers de la liste de Nexus sont cochés, par leur vrai identifiant.
const fold = (s) => String(s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function foldHints(hints) { return (hints ?? []).map(fold).filter((h) => h.length >= 3); }
function nameHas(f, hs) {
  const name = ` ${fold(`${f.name ?? ''} ${f.file_name ?? ''}`)} `;
  return hs.some((h) => name.includes(` ${h} `));
}
export function defaultFileChoice(files, hints = []) {
  const out = new Set();
  const main = pickMainFile(files, hints);
  if (main) out.add(main.file_id);
  const hs = foldHints(hints);
  if (!hs.length) return out;
  for (const f of visibleFiles(files)) {
    if (isMain(f)) continue;
    if (nameHas(f, hs)) out.add(f.file_id);
  }
  return out;
}

// Un choix change (voix, langue, variante) alors que la liste des fichiers est déjà connue : les fichiers que
// l'ancien choix avait cochés tout seuls sont décochés, ceux du nouveau choix cochés ; les cases que
// l'utilisateur a changées lui-même sur d'autres fichiers restent comme elles sont. Rend un nouveau Set.
export function reapplyHints(files, checked, oldHints = [], newHints = []) {
  const before = defaultFileChoice(files, oldHints);
  const after = defaultFileChoice(files, newHints);
  const out = new Set(checked ?? []);
  for (const id of before) if (!after.has(id)) out.delete(id);
  for (const id of after) if (!before.has(id)) out.add(id);
  return out;
}

// Taille en octets : size_in_bytes si Nexus la donne, sinon size_kb (ou size) × 1024 (approchée).
export function fileSize(f) {
  if (!f) return null;
  if (Number.isInteger(f.size_in_bytes) && f.size_in_bytes >= 0) return { bytes: f.size_in_bytes, exact: true };
  const kb = Number.isFinite(f.size_kb) ? f.size_kb : (Number.isFinite(f.size) ? f.size : null);
  return kb === null ? null : { bytes: Math.round(kb * 1024), exact: false };
}

export function formatSize(bytes) {
  if (!Number.isFinite(bytes)) return 'taille inconnue';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} Ko`;
  const mb = bytes / (1024 * 1024);
  return `${(mb < 100 ? mb.toFixed(1) : Math.round(mb).toString()).replace('.', ',')} Mo`;
}

// La taille reçue correspond-elle à celle annoncée par Nexus ? (exacte si connue en octets, ±1 Ko sinon)
export function sizeMatches(expected, got) {
  if (!expected) return true;
  return expected.exact ? got === expected.bytes : Math.abs(got - expected.bytes) < 1024;
}

const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;
// Nom de fichier sûr pour Windows et Linux : lettres, chiffres, espace . _ - ( ) + seulement, pas de chemin,
// pas de nom réservé, pas de point au début ni à la fin, 120 caractères au plus. Sinon : le nom de secours.
export function sanitizeFileName(name, fallback = 'fichier-nexus') {
  let s = String(name ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  s = s.split(/[\\/]/).pop();
  s = s.replace(/[^A-Za-z0-9 ._()+-]/g, '_').replace(/\s+/g, ' ').replace(/\.{2,}/g, '.');
  s = s.replace(/^[ .]+/, '').replace(/[ .]+$/, '');
  if (s.length > 120) {
    const dot = s.lastIndexOf('.');
    const ext = dot > 0 && s.length - dot <= 10 ? s.slice(dot) : '';
    s = s.slice(0, 120 - ext.length).replace(/[ .]+$/, '') + ext;
  }
  // .part est réservé au fichier en cours ; MEM.exe est le seul programme que MEM peut relancer.
  if (/\.part$/i.test(s) || /mem\.exe$/i.test(s)) s += '_';
  if (!s || RESERVED.test(s)) return fallback === name ? 'fichier-nexus' : sanitizeFileName(fallback, 'fichier-nexus');
  return s;
}

// En-têtes de réponse en objet { nom en minuscules: valeur } : Headers (fetch), objet, ou liste de paires.
export function normalizeHeaders(h) {
  const out = {};
  if (!h) return out;
  if (typeof h.forEach === 'function' && !Array.isArray(h)) { h.forEach((v, k) => { out[String(k).toLowerCase()] = String(v); }); return out; }
  const entries = Array.isArray(h) ? h : Object.entries(h);
  for (const e of entries) if (Array.isArray(e) && e.length >= 2) out[String(e[0]).toLowerCase()] = String(e[1]);
  return out;
}

function parseResetDate(s) {
  if (!s) return null;
  let t = String(s).trim();
  // « 2019-02-02 00:00:00 +0000 » (forme documentée) → ISO
  t = t.replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) ?([+-]\d{2}):?(\d{2})$/, '$1T$2$3:$4');
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

// Quotas de l'API (en-têtes documentés X-RL-*). null si Nexus ne les a pas envoyés (ou s'ils sont illisibles,
// comme dans le navigateur : l'API ne les expose pas en CORS).
export function readQuota(headers) {
  const h = normalizeHeaders(headers);
  const num = (k) => (h[k] !== undefined && /^\d+$/.test(h[k].trim()) ? Number(h[k]) : null);
  const q = {
    dailyLimit: num('x-rl-daily-limit'), dailyRemaining: num('x-rl-daily-remaining'), dailyReset: parseResetDate(h['x-rl-daily-reset']),
    hourlyLimit: num('x-rl-hourly-limit'), hourlyRemaining: num('x-rl-hourly-remaining'), hourlyReset: parseResetDate(h['x-rl-hourly-reset']),
  };
  return q.dailyRemaining === null && q.hourlyRemaining === null ? null : q;
}

// Quand Nexus a épuisé le quota du jour, il reste un quota par heure ; bloqué si les deux sont à zéro.
// Rend la date (ISO) à partir de laquelle on peut redemander, ou null si rien ne bloque.
export function quotaBlockedUntil(q, nowMs = Date.now()) {
  if (!q) return null;
  const dailyOut = q.dailyRemaining !== null && q.dailyRemaining <= 0;
  const hourlyOut = q.hourlyRemaining !== null && q.hourlyRemaining <= 0;
  if (!(dailyOut && (hourlyOut || q.hourlyRemaining === null))) return null;
  const until = q.hourlyReset ?? q.dailyReset;
  if (until && Date.parse(until) <= nowMs) return null;
  return until ?? new Date(nowMs + 3600e3).toISOString();
}

// Hôtes acceptés pour un lien de téléchargement venu de l'API : https et CDN/domaine de Nexus.
// testBase (version d'essai seulement) : accepte aussi la même origine que le faux serveur.
export function allowedDownloadUrl(url, testBase = null) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (testBase) { try { if (u.origin === new URL(testBase).origin) return true; } catch { /* base invalide */ } }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
  return /(^|\.)nexus-cdn\.com$/i.test(u.hostname) || /(^|\.)nexusmods\.com$/i.test(u.hostname);
}

// Page des fichiers d'un mod sur Nexus (là où se trouve « Mod Manager Download »).
export function nexusFilesPage(game, modId, fileId = null) {
  const base = `https://www.nexusmods.com/${encodeURIComponent(game)}/mods/${Number(modId)}?tab=files`;
  return fileId ? `${base}&file_id=${Number(fileId)}` : base;
}

const fmtWhen = (iso) => {
  if (!iso) return 'plus tard';
  const d = new Date(iso);
  return `après ${d.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}`;
};

// Réponse HTTP de l'API → données, ou NexusError en mots simples. ctx : 'validate' | 'files' | 'link' | 'link-nxm'.
export function interpretResponse(status, body, ctx, quota = null) {
  if (status === 429) throw new NexusError(TXT.tooMany(fmtWhen(quotaBlockedUntil(quota) ?? quota?.hourlyReset)), 429);
  if (status === 401 || (status === 403 && ctx === 'validate')) throw new NexusError(ctx === 'validate' ? TXT.badKey : TXT.keyRefused, status);
  if (status === 403 || status === 410) {
    if (ctx === 'link') throw new NexusError(TXT.premiumOnly, status);
    if (ctx === 'link-nxm') throw new NexusError(TXT.linkExpired, status);
    throw new NexusError(TXT.server(status), status);
  }
  if (status === 404) throw new NexusError(TXT.notFound, 404);
  if (status < 200 || status >= 300) throw new NexusError(TXT.server(status), status);
  let data;
  try { data = JSON.parse(body); } catch { throw new NexusError(TXT.odd, status); }
  if (ctx === 'validate') {
    if (!data || typeof data.name !== 'string' || typeof data.is_premium !== 'boolean') throw new NexusError(TXT.odd, status);
    return { name: data.name, premium: data.is_premium, supporter: data.is_supporter === true };
  }
  if (ctx === 'files') {
    if (!data || !Array.isArray(data.files)) throw new NexusError(TXT.odd, status);
    return data.files;
  }
  // download_link.json : liste de { name, short_name, URI }, la préférée en premier.
  if (!Array.isArray(data) || !data.length || typeof data[0].URI !== 'string') throw new NexusError(TXT.odd, status);
  return data;
}

// ---------------------------------------------------------------- compte (localStorage « mem.nexus.v1 »)

function readStore(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }
function writeStore(k, v) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch { /* stockage indisponible */ } }

function account() {
  const a = readStore(STORE);
  if (!a || typeof a !== 'object' || typeof a.key !== 'string' || !a.key) return null;
  return a;
}

// État du compte pour l'interface (sans la clé) : { connected, premium, name }.
export function nexusAccount() {
  const a = account();
  const connected = !!(a && typeof a.name === 'string' && typeof a.premium === 'boolean');
  return { connected, premium: connected && a.premium, name: connected ? a.name : null };
}

export function forgetAccount() { writeStore(STORE, null); }

export function currentQuota() { return readStore(QUOTA_STORE); }

// ---------------------------------------------------------------- transport

const testBase = () => (inLauncher() && typeof window.NL_NEXUS_API_BASE === 'string' && window.NL_NEXUS_API_BASE) || null;
export const apiBase = () => testBase() ?? API_BASE;
export const downloadTestBase = testBase;

function appVersion() {
  const v = inLauncher() && typeof window.NL_APPVERSION === 'string' ? window.NL_APPVERSION.split('+')[0] : '';
  return /^\d+\.\d+\.\d+/.test(v) ? v : APP_VERSION_FALLBACK;
}

// Détail technique d'une erreur réseau, pour l'afficher : « Détail : NE_NW_SSLCONN, SSL connection failed ».
// La clé n'y figure jamais (remplacée si un message la contenait).
export function errorDetail(e, key = '') {
  const code = e && typeof e === 'object' && typeof e.code === 'string' ? e.code : '';
  let text = e instanceof Error ? e.message : (e && typeof e === 'object' && typeof e.message === 'string' ? e.message : String(e ?? ''));
  if (key) text = text.split(key).join('•••');
  text = text.replace(/\s+/g, ' ').trim().slice(0, 300);
  const parts = [code, text && text !== code ? text : ''].filter(Boolean);
  return `Détail : ${parts.join(', ') || 'aucun message'}.`;
}

// Un appel GET à l'API. Dans l'application : requête native (pas de CORS, en-têtes de quota lisibles) ;
// dans le navigateur : fetch (l'API autorise toute origine, mais n'expose pas les en-têtes de quota).
async function apiGet(path, key, params = {}) {
  const blocked = quotaBlockedUntil(currentQuota());
  if (blocked && !path.endsWith('/users/validate.json')) throw new NexusError(TXT.tooMany(fmtWhen(blocked)), 429);
  const url = apiBase() + path;
  const headers = { apikey: key, 'Application-Name': APP_NAME, 'Application-Version': appVersion(), Accept: 'application/json' };
  let status, body, rawHeaders;
  const viaFetch = async () => {
    const u = new URL(url);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) u.searchParams.set(k, String(v));
    const h = { ...headers }; delete h['User-Agent'];
    const r = await fetch(u.href, { headers: h, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
    status = r.status; body = await r.text(); rawHeaders = r.headers;
  };
  try {
    if (inLauncher()) {
      const N = await loadClient();
      headers['User-Agent'] = `${APP_NAME}/${appVersion()} (${window.NL_OS ?? 'inconnu'}; Neutralino ${window.NL_VERSION ?? ''})`.replace(/ \)$/, ')');
      const p = {};
      for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) p[k] = String(v);
      // Client 6.11 : net.get(url, options) → net.request { url, method, headers, params, timeout }.
      try {
        const r = await N.net.get(url, { headers, params: p, timeout: 30000 });
        ({ status, body } = r);
        rawHeaders = r.headers;
      } catch (native) {
        // Requête native refusée (ex. certificats HTTPS sous Windows) : seconde voie, le réseau du navigateur
        // intégré (WebView2, pile réseau de Windows). Les en-têtes de quota n'y sont pas lisibles.
        try { await viaFetch(); } catch (web) {
          throw { message: `${errorDetail(native, key).replace(/^Détail : |\.$/g, '')} ; navigateur intégré : ${errorDetail(web, key).replace(/^Détail : |\.$/g, '')}` };
        }
      }
    } else {
      await viaFetch();
    }
  } catch (e) {
    // Erreur affichée en entier (code Neutralino NE_… et message), sans la clé : l'utilisateur peut la transmettre.
    throw new NexusError(`${TXT.offline} ${errorDetail(e, key)}`, 0);
  }
  const quota = readQuota(rawHeaders);
  if (quota) writeStore(QUOTA_STORE, { ...quota, at: new Date().toISOString() });
  return { status, body, quota };
}

const keyOrThrow = () => {
  const a = account();
  if (!a || !nexusAccount().connected) throw new NexusError(TXT.required, 0);
  return a.key;
};

// Vérifie une clé (users/validate.json). Bonne clé : elle est gardée avec le nom et le type de compte.
export async function verifyKey(key) {
  const k = String(key ?? '').trim();
  if (!k) throw new NexusError(TXT.emptyKey, 0);
  if (!/^[\x21-\x7e]{8,512}$/.test(k)) throw new NexusError(TXT.badKey, 0);
  const { status, body, quota } = await apiGet('/v1/users/validate.json', k);
  const info = interpretResponse(status, body, 'validate', quota);
  writeStore(STORE, { key: k, name: info.name, premium: info.premium, supporter: info.supporter, checkedAt: new Date().toISOString() });
  return info;
}

// Revérifie la clé gardée (bouton « Vérifier à nouveau »).
export async function recheckKey() {
  const a = account();
  if (!a) throw new NexusError(TXT.required, 0);
  try { return await verifyKey(a.key); } catch (e) {
    if (e.status === 401 || e.status === 403) forgetAccount();
    throw e;
  }
}

export async function listFiles(game, modId) {
  const { status, body, quota } = await apiGet(`/v1/games/${encodeURIComponent(game)}/mods/${Number(modId)}/files.json`, keyOrThrow());
  return interpretResponse(status, body, 'files', quota);
}

// Liens de téléchargement d'un fichier. Premium : sans lien nxm. Compte gratuit : key et expires du lien nxm.
export async function downloadLinks(game, modId, fileId, nxm = null) {
  const params = nxm ? { key: nxm.key, expires: nxm.expires } : {};
  const { status, body, quota } = await apiGet(`/v1/games/${encodeURIComponent(game)}/mods/${Number(modId)}/files/${Number(fileId)}/download_link.json`, keyOrThrow(), params);
  return interpretResponse(status, body, nxm ? 'link-nxm' : 'link', quota);
}

// ---------------------------------------------------------------- page Réglages

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDate = (iso) => new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
const nb = (n) => n.toLocaleString('fr-FR');

let msg = null; // { tone: 'ok' | 'bad', text }
let busy = false;

// Une ligne sur les demandes restantes (quota), commune à Réglages et Téléchargements.
export function quotaLine() {
  const q = currentQuota();
  if (!q) {
    return inLauncher()
      ? 'Demandes restantes chez Nexus : affichées après la première demande.'
      : 'Demandes restantes chez Nexus : Nexus ne les montre pas au navigateur. Elles s\'affichent dans l\'application.';
  }
  const parts = [];
  if (q.dailyRemaining !== null) parts.push(`${nb(q.dailyRemaining)}${q.dailyLimit !== null ? ` sur ${nb(q.dailyLimit)}` : ''} aujourd'hui`);
  if (q.hourlyRemaining !== null) parts.push(`${nb(q.hourlyRemaining)}${q.hourlyLimit !== null ? ` sur ${nb(q.hourlyLimit)}` : ''} cette heure`);
  const blocked = quotaBlockedUntil(q);
  return `Demandes restantes chez Nexus : ${parts.join(', ')} (vu le ${fmtDate(q.at)}).${blocked ? ` Plus aucune demande ${fmtWhen(blocked).replace('après', 'avant')}.` : ''}`;
}

// extra : sections ajoutées sous le compte Nexus (dossier du jeu, install.js).
export function settingsView(extra = '') {
  const acc = nexusAccount();
  const a = account();
  const msgHtml = msg ? `<p class="notice ${msg.tone === 'bad' ? 'bad' : ''}" role="${msg.tone === 'bad' ? 'alert' : 'status'}" data-nx-msg><b class="${msg.tone}">${esc(msg.text)}</b></p>` : '<p data-nx-msg hidden></p>';
  const where = inLauncher()
    ? 'Ta clé reste sur cet ordinateur, dans les données de MEM (dossier de MEM.exe). Elle y est écrite en clair : MEM ne sait pas encore utiliser le coffre-fort de Windows.'
    : 'Ta clé reste dans ce navigateur, sur cet ordinateur, écrite en clair.';
  const account_ = acc.connected
    ? `<dl class="kv big">
        <dt>Compte</dt><dd><b data-nx-name>${esc(acc.name)}</b></dd>
        <dt>Type</dt><dd data-nx-type>${acc.premium ? '<span class="tag ok">Premium</span>' : '<span class="tag plain">Compte gratuit</span>'}</dd>
        <dt>Ce que ça change</dt><dd>${esc(acc.premium ? TXT.premium : TXT.free)}</dd>
        <dt>Clé</dt><dd>enregistrée, finit par <code>${esc(a.key.slice(-4))}</code> <span class="faint">(vérifiée le ${esc(fmtDate(a.checkedAt))})</span></dd>
      </dl>
      <div class="actions-group nx-actions">
        <button class="btn small" data-nx-action="recheck" ${busy ? 'disabled' : ''}>${busy ? 'Vérification…' : 'Vérifier à nouveau'}</button>
        <button class="btn small" data-nx-action="logout" ${busy ? 'disabled' : ''}>Se déconnecter</button>
      </div>`
    : `<ol class="nx-steps">
        <li>Ouvre <a href="${KEY_PAGE}" target="_blank" rel="noopener noreferrer">la page « API Keys » de Nexus Mods</a>. Connecte-toi si Nexus le demande.</li>
        <li>Descends <b>tout en bas</b> de la page, jusqu'au cadre <b>« Personal API Key »</b>.</li>
        <li>Si tu n'as pas encore de clé, clique <b>« Request Api Key »</b> dans ce cadre. Ta clé apparaît : une longue suite de lettres et de chiffres.</li>
        <li>Copie toute la clé, colle-la ci-dessous, puis clique <b>« Vérifier »</b>. Ton nom et ton type de compte s'affichent.</li>
      </ol>
      <p class="note nx-warn">Prends uniquement la clé du cadre « Personal API Key ». Les autres clés de la page (Vortex, Mod Organizer 2…) appartiennent à d'autres logiciels et ne marchent pas dans MEM.</p>
      <div class="nx-key">
        <label for="nx-key">Ta clé Nexus</label>
        <input type="password" id="nx-key" autocomplete="off" spellcheck="false" placeholder="Colle ta clé ici">
        <button class="btn small" data-nx-action="verify" ${busy ? 'disabled' : ''}>${busy ? 'Vérification…' : 'Vérifier'}</button>
      </div>
      <p class="note">${esc(TXT.premium)}<br>${esc(TXT.free)}</p>`;
  return `<div class="page nx-page">
    <header class="mhead"><div><h1>Réglages</h1><p>Ce qui permet à MEM de télécharger les mods pour toi.</p></div></header>
    <section class="sec nx-sec">
      <h2>Compte Nexus Mods <span>${acc.connected ? 'connecté' : 'pas connecté'}</span></h2>
      <p class="intro">MEM télécharge les mods avec ton compte Nexus Mods. Il lui faut ta clé personnelle.</p>
      ${msgHtml}
      ${account_}
      <p class="note" data-nx-quota>${esc(quotaLine())}</p>
      <h2 class="h2b">Ta clé, en sécurité</h2>
      <ul class="nx-facts">
        <li>${esc(where)}</li>
        <li>Elle n'est envoyée qu'à Nexus (api.nexusmods.com), jamais ailleurs.</li>
        <li>Elle n'est pas dans le fichier du profil, ni dans l'historique.</li>
        <li>« Se déconnecter » l'efface de cet ordinateur.</li>
      </ul>
      <p class="note">MEM est un outil personnel : Nexus accepte la clé personnelle pour ton propre usage. Pour le donner à d'autres joueurs, MEM devra d'abord être enregistré auprès de Nexus.</p>
    </section>
    ${extra}
  </div>`;
}

export function initSettings({ rerender }) {
  async function run(fn) {
    if (busy) return;
    busy = true; msg = null; rerender();
    try { await fn(); } catch (e) {
      msg = { tone: 'bad', text: e instanceof NexusError ? e.userMessage : TXT.odd };
    } finally { busy = false; rerender(); }
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-nx-action]');
    if (!b || b.disabled) return;
    const act = b.dataset.nxAction;
    if (act === 'verify') {
      const key = document.getElementById('nx-key')?.value ?? '';
      run(async () => { const info = await verifyKey(key); msg = { tone: 'ok', text: `Clé vérifiée : bonjour ${info.name} !` }; });
    } else if (act === 'recheck') {
      run(async () => { const info = await recheckKey(); msg = { tone: 'ok', text: `Clé toujours bonne : ${info.premium ? 'Premium' : 'compte gratuit'}.` }; });
    } else if (act === 'logout') {
      forgetAccount();
      msg = { tone: 'ok', text: 'Clé effacée de cet ordinateur.' };
      rerender();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target?.id === 'nx-key') { e.preventDefault(); document.querySelector('[data-nx-action="verify"]')?.click(); }
  });
}
