// Installation réelle dans le jeu (application CBModTune.exe seulement), voir docs/launcher.md « Installation ».
//
// Parcours : bouton « Installer » de la barre d'action → vérifications (compte Nexus, dossier du jeu, jeu fermé)
// → téléchargement de ce qui manque → CBModTune ouvre chaque archive dans <CBModTune>/staging/ (tar.exe de Windows, 7-Zip en
// second choix) → retrait de ce qui n'est plus choisi (désinstallation exacte) → copie dans le jeu (outils d'abord,
// puis les mods, puis leurs parties) → récap. Pas de fenêtre de confirmation : une fenêtre ne s'ouvre avant la copie
// que s'il y a un problème (« Installer le reste » / « Annuler »). Le bouton « Jouer » est ici aussi (launchGame).
//
// Garde-fous : un manifeste par fichier téléchargé installé (<CBModTune>/installs/NNNNNN.json) écrit AVANT la copie ;
// chaque fichier du jeu remplacé est d'abord sauvegardé (<CBModTune>/backups/<date>/<n°>/…) ; « Désinstaller » et
// « Tout annuler » remettent l'état exact d'avant ; rien n'est effacé dans le jeu hors du manifeste ; aucune
// écriture hors du dossier du jeu choisi et du dossier de CBModTune (vérifié avant CHAQUE écriture, voir guard()).
// Toutes les décisions viennent de install-core.js (pur, testé) ; ce fichier lit le disque et exécute.
import { inLauncher, loadClient } from './updater.js';
import * as C from './install-core.js';
import * as S from './sync-core.js';
import { downloadedFor, downloadsBusy, processDetail, desiredFiles, ensureDownloads } from './downloads.js';
import { nexusAccount, nexusRequiredMessage } from './nexus.js';

const GAME_STORE = 'mem.game.v1';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isWin = () => window.NL_OS === 'Windows';
const ci = () => isWin();
const showPath = (p) => (isWin() ? String(p ?? '').replace(/\//g, '\\') : String(p ?? ''));
const memDir = () => C.normPath(window.NL_PATH);
const KIND_FR = { framework: 'outil', tool: 'outil', mod: 'mod' };

export const TXT = {
  browser: 'L\'installation se fait dans l\'application CBModTune.exe.',
  noGame: 'Choisis le dossier du jeu dans Réglages.',
  badGame: 'Ce dossier ne contient pas bin\\x64\\Cyberpunk2077.exe. Choisis le dossier principal du jeu (celui qui contient bin, archive et r6).',
  gameRunning: 'Cyberpunk 2077 est ouvert. Ferme le jeu, puis réessaie : CBModTune ne copie rien pendant que le jeu tourne.',
  gameUnknown: 'CBModTune n\'a pas pu vérifier si le jeu est ouvert. Ferme-le avant de continuer.',
  busy: 'Un téléchargement est en cours. Attends qu\'il finisse, puis réessaie.',
  nothing: 'Aucun fichier téléchargé pour ta sélection. Télécharge d\'abord les fichiers.',
  outside: 'CBModTune a refusé d\'écrire hors du dossier du jeu et du sien. Rien de plus n\'a été fait.',
  manifestGame: 'Le dossier du jeu noté dans le manifeste ne contient plus bin\\x64\\Cyberpunk2077.exe : CBModTune n\'y touche pas.',
  installing: 'Une installation est déjà en cours.',
  browserPlay: 'Le jeu se lance depuis l\'application CBModTune.exe.',
  alreadyRunning: 'Le jeu est déjà ouvert.',
  playBadChar: 'Le chemin du dossier du jeu contient un caractère que CBModTune ne peut pas passer à Windows (% ! ^ & " < > | ou $). Renomme le dossier, puis choisis-le à nouveau dans Réglages.',
  playFailed: 'CBModTune n\'a pas pu lancer le jeu.',
  launched: 'Jeu lancé.',
  notLaunched: 'Jeu pas lancé : l\'installation n\'a pas tout fait.',
};

class InstallError extends Error { constructor(msg) { super(msg); this.userMessage = msg; } }
const userMsg = (e, fallback) => (e instanceof InstallError ? e.userMessage : fallback);

let ui = { openModal: () => {}, closeModal: () => {}, rerender: () => {}, onChanged: () => {}, journal: () => {}, refreshBar: () => {} };

// ---------------------------------------------------------------- dossier du jeu (Réglages)

function readGame() { try { const g = JSON.parse(localStorage.getItem(GAME_STORE)); return g && typeof g.path === 'string' && C.normPath(g.path) ? g : null; } catch { return null; } }
function writeGame(v) { try { if (v) localStorage.setItem(GAME_STORE, JSON.stringify(v)); else localStorage.removeItem(GAME_STORE); } catch { /* stockage indisponible */ } }
export const gameDir = () => (inLauncher() ? C.normPath(readGame()?.path) : null);

let gameMsg = null;   // { tone, text }
// Dernier contrôle du dossier enregistré (fait tout seul à l'ouverture de Réglages) : le titre dit « ✓ jeu trouvé »
// ou « introuvable », sans que l'utilisateur ait à cliquer.
let gameSeen = { path: null, ok: null, detail: '' };
let gameSeeing = null;
function seeGame(path) {
  if (gameSeeing === path) return;
  gameSeeing = path;
  gameCheck(path).then((r) => { gameSeen = { path, ok: r.ok, detail: r.detail ?? '' }; },
    (e) => { gameSeen = { path, ok: false, detail: errText(e) }; })
    .finally(() => { gameSeeing = null; ui.rerender(); });
}
// À chaque ouverture de Réglages : contrôle à neuf et plus de message d'une action précédente.
export function freshGameView() { gameSeen = { path: null, ok: null, detail: '' }; gameMsg = null; found = null; }
function gameStatus(g) {
  if (!g) return '<span>pas choisi</span>';
  if (gameSeen.path !== g.path) { seeGame(g.path); return '<span>vérification…</span>'; }
  return gameSeen.ok ? '<span class="ok">✓ jeu trouvé</span>' : '<span class="bad">introuvable</span>';
}
let found = null;     // emplacements courants qui contiennent le jeu
let gameBusy = false;

async function stats(path) {
  try { const N = await loadClient(); return await N.filesystem.getStats(path); } catch { return null; }
}
// Le dossier contient-il bin/x64/Cyberpunk2077.exe ? Deux façons de le voir (getStats, puis la liste de bin/x64,
// sans tenir compte des majuscules) ; sinon, un détail de ce que CBModTune voit, pour que l'utilisateur sache quoi corriger.
async function gameCheck(dir) {
  const p = C.joinPath(dir, C.GAME_EXE_REL);
  if (!p) return { ok: false, detail: 'chemin illisible' };
  let N;
  try { N = await loadClient(); } catch (e) { return { ok: false, detail: `fonctions de l'application indisponibles (${errText(e)}), relance l'application` }; }
  let statErr = '';
  try { if ((await N.filesystem.getStats(p))?.isFile) return { ok: true }; } catch (e) { statErr = errText(e); }
  const x64 = C.joinPath(dir, 'bin/x64');
  try {
    const list = await N.filesystem.readDirectory(x64);
    if (list.some((e) => e.type === 'FILE' && String(e.entry).toLowerCase() === 'cyberpunk2077.exe')) return { ok: true };
  } catch { /* bin/x64 absent ou illisible : détail ci-dessous */ }
  let seen = '';
  try {
    const top = (await N.filesystem.readDirectory(C.normPath(dir))).map((e) => e.entry).filter((n) => n !== '.' && n !== '..');
    seen = top.length ? `dans ce dossier, CBModTune voit : ${top.slice(0, 8).join(', ')}${top.length > 8 ? '…' : ''}` : 'ce dossier est vide';
  } catch (e) { seen = `CBModTune ne peut pas ouvrir ce dossier (${errText(e)})`; }
  return { ok: false, detail: `${seen}${statErr ? ` ; ${statErr}` : ''}` };
}
function errText(e) {
  const code = e && typeof e === 'object' && typeof e.code === 'string' ? e.code : '';
  const msg = e instanceof Error ? e.message : (e && typeof e.message === 'string' ? e.message : '');
  return [code, msg && msg !== code ? msg : ''].filter(Boolean).join(', ').slice(0, 200) || 'sans détail';
}
async function hasGameExe(dir) { return (await gameCheck(dir)).ok; }

export function gameFolderSection() {
  const g = readGame();
  if (!inLauncher()) {
    return `<section class="sec nx-sec game-sec"><h2>Dossier du jeu</h2>
      <p class="note">${esc(TXT.browser)}</p></section>`;
  }
  const status = gameStatus(g);
  const lost = g && gameSeen.path === g.path && gameSeen.ok === false && !gameMsg
    ? { tone: 'bad', text: `bin\\x64\\Cyberpunk2077.exe n'est plus dans ce dossier : choisis à nouveau le dossier du jeu. (Détail : ${gameSeen.detail}.)` } : null;
  const m = gameMsg ?? lost;
  const msg = m ? `<p class="notice ${m.tone === 'bad' ? 'bad' : ''}" role="${m.tone === 'bad' ? 'alert' : 'status'}" data-game-msg><b class="${m.tone}">${esc(m.text)}</b></p>` : '';
  const list = found === null ? '' : found.length
    ? `<ul class="game-found">${found.map((p) => `<li><code>${esc(showPath(p))}</code> <button class="btn small" data-game-action="use" data-game-path="${esc(p)}">Utiliser</button></li>`).join('')}</ul>`
    : '<p class="note">Aucun des emplacements courants (GOG, Steam, Epic) ne contient le jeu. Choisis le dossier à la main.</p>';
  return `<section class="sec nx-sec game-sec">
    <h2 title="CBModTune copie les mods dans ce dossier, qui doit contenir bin\\x64\\Cyberpunk2077.exe. Il n'écrit que dans ce dossier et dans le sien, et sauvegarde tout fichier du jeu qu'il remplace.">Dossier du jeu ${status}</h2>
    ${msg}
    <dl class="kv"><dt>Dossier</dt><dd data-game-path-now>${g ? `<code>${esc(showPath(g.path))}</code>` : '<span class="tag bad">pas choisi</span>'}</dd></dl>
    <div class="actions-group nx-actions">
      <button class="btn small" data-game-action="choose" ${gameBusy ? 'disabled' : ''}>Choisir le dossier…</button>
      <button class="btn small" data-game-action="search" ${gameBusy ? 'disabled' : ''}>Chercher le jeu</button>
      ${g ? '<button class="btn small" data-game-action="forget">Oublier ce dossier</button>' : ''}
    </div>
    <div class="nx-key">
      <label for="game-path">${g ? 'Ou un autre dossier' : 'Ou colle le chemin'}</label>
      <input type="text" id="game-path" autocomplete="off" spellcheck="false" placeholder="Colle un chemin, ex. D:\\Jeux\\Cyberpunk 2077">
      <button class="btn small" data-game-action="check" ${gameBusy ? 'disabled' : ''}>Vérifier</button>
    </div>
    ${list}
  </section>`;
}

async function setGame(path) {
  const p = C.normPath(String(path ?? '').trim().replace(/^"|"$/g, ''));
  if (!p || !(/^[A-Za-z]:\//.test(p) || p.startsWith('/'))) { gameMsg = { tone: 'bad', text: TXT.badGame }; return; }
  const chk = await gameCheck(p);
  if (!chk.ok) { gameMsg = { tone: 'bad', text: `${TXT.badGame} (Détail : ${showPath(p)} — ${chk.detail}.)` }; return; }
  writeGame({ path: p, checkedAt: new Date().toISOString() });
  gameSeen = { path: p, ok: true, detail: '' };
  gameMsg = { tone: 'ok', text: `✓ Jeu trouvé : ${showPath(p)}` };
  ui.journal('installation', 'Dossier du jeu choisi.');
}

async function gameAction(act, b) {
  if (gameBusy) return;
  const typed = document.getElementById('game-path')?.value ?? ''; // lu avant de redessiner la page
  gameBusy = true; ui.rerender();
  try {
    if (act === 'choose') {
      const N = await loadClient();
      const dir = await N.os.showFolderDialog('Dossier de Cyberpunk 2077', readGame() ? { defaultPath: readGame().path } : {});
      if (dir) await setGame(dir);
    } else if (act === 'check') {
      // Champ vide : on vérifie le dossier déjà choisi (c'est ce que l'utilisateur attend de « Vérifier »).
      if (typed.trim()) await setGame(typed);
      else if (readGame()) await setGame(readGame().path);
      else gameMsg = { tone: 'bad', text: 'Choisis le dossier du jeu, ou colle son chemin dans le champ.' };
    }
    else if (act === 'use') await setGame(b.dataset.gamePath);
    else if (act === 'search') {
      found = [];
      for (const d of C.COMMON_GAME_DIRS) if (await hasGameExe(d)) found.push(d);
      gameMsg = null;
    } else if (act === 'forget') { writeGame(null); gameMsg = { tone: 'ok', text: 'Dossier du jeu oublié.' }; }
  } catch {
    gameMsg = { tone: 'bad', text: 'CBModTune n\'a pas pu ouvrir la fenêtre de choix du dossier. Colle le chemin à la place.' };
  } finally { gameBusy = false; ui.rerender(); }
}

// ---------------------------------------------------------------- processus (tar, 7-Zip, tasklist)

let procListening = false;
const procs = new Map();   // id → { out, err, finish }
const orphans = new Map(); // événements reçus avant que l'id soit connu (un processus rapide peut finir avant)
function onProc(evt) {
  const { id, action, data } = evt.detail ?? {};
  const p = procs.get(id);
  if (!p) { if (!orphans.has(id)) orphans.set(id, []); orphans.get(id).push({ action, data }); if (orphans.size > 50) orphans.delete(orphans.keys().next().value); return; }
  if (action === 'stdOut') p.out = (p.out + data).slice(-20000);
  else if (action === 'stdErr') p.err = (p.err + data).slice(-8000);
  else if (action === 'exit') { procs.delete(id); p.finish({ code: Number(data), out: p.out, err: p.err }); }
}
async function runProcess(command, cwd) {
  const N = await loadClient();
  if (!procListening) { await N.events.on('spawnedProcess', onProc); procListening = true; }
  return new Promise((resolve) => {
    N.os.spawnProcess(command, { cwd }).then((proc) => {
      const p = { out: '', err: '', finish: resolve };
      procs.set(proc.id, p);
      for (const e of orphans.get(proc.id) ?? []) onProc({ detail: { id: proc.id, ...e } });
      orphans.delete(proc.id);
      N.os.updateSpawnedProcess(proc.id, 'stdInEnd').catch(() => {});
    }, (e) => resolve({ code: -1, out: '', err: String(e?.code ?? e?.message ?? '') }));
  });
}

async function gameRunning() {
  try {
    const r = await runProcess(C.gameRunningCommand(window.NL_OS), memDir());
    return C.parseGameRunning(window.NL_OS, r.code, r.out);
  } catch { return null; }
}

// ---------------------------------------------------------------- disque, avec garde-fou

let roots = []; // dossiers où l'opération en cours a le droit d'écrire
function guard(path) {
  if (!roots.length || !roots.some((r) => C.isInside(path, r, ci()))) throw new InstallError(`${TXT.outside} (${showPath(path)})`);
  return path;
}
const parent = (p) => p.slice(0, p.lastIndexOf('/'));
async function mkdirp(path) {
  guard(path);
  const s = await stats(path);
  if (s?.isDirectory) return;
  if (s) throw new InstallError(`Un fichier porte le nom d'un dossier à créer : ${showPath(path)}`);
  const N = await loadClient();
  await N.filesystem.createDirectory(path);
}
async function copyFile(src, dst) {
  guard(dst);
  const N = await loadClient();
  await N.filesystem.copy(src, dst, { recursive: false, overwrite: true });
}
async function removeFile(path) {
  guard(path);
  const s = await stats(path);
  if (!s) return;
  if (!s.isFile) throw new InstallError(`CBModTune n'efface que des fichiers qu'il a copiés : ${showPath(path)}`);
  const N = await loadClient();
  await N.filesystem.remove(path);
}
async function removeEmptyDir(path) {
  guard(path);
  const s = await stats(path);
  if (!s?.isDirectory) return;
  const N = await loadClient();
  const entries = await N.filesystem.readDirectory(path);
  if (entries.filter((e) => e.entry !== '.' && e.entry !== '..').length) return;
  await N.filesystem.remove(path);
}
// Dossier de travail de CBModTune (staging/ ou backups/) : seul cas où un dossier entier est effacé.
async function removeMemTree(path) {
  const m = memDir();
  if (!C.isInside(path, `${m}/staging`, ci()) && !C.isInside(path, `${m}/backups`, ci())) throw new InstallError(TXT.outside);
  if (C.normPath(path) === `${m}/staging` || C.normPath(path) === `${m}/backups`) throw new InstallError(TXT.outside);
  guard(path);
  if (!(await stats(path))) return;
  const N = await loadClient();
  await N.filesystem.remove(path);
}
async function writeJson(path, obj) {
  guard(path);
  const N = await loadClient();
  await N.filesystem.writeFile(path, JSON.stringify(obj, null, 1));
}

// ---------------------------------------------------------------- manifestes

let manifests = [];
let manifestsLoaded = false;
let manifestsLoading = null;

async function loadManifests() {
  const N = await loadClient();
  const dir = `${memDir()}/installs`;
  const out = [];
  let entries = [];
  try { entries = await N.filesystem.readDirectory(dir); } catch { entries = []; }
  for (const e of entries) {
    if (e.type !== 'FILE' || !/^\d{6}\.json$/.test(e.entry)) continue;
    try {
      const m = C.readManifest(JSON.parse(await N.filesystem.readFile(`${dir}/${e.entry}`)));
      if (m) out.push({ ...m, file: `${dir}/${e.entry}` });
    } catch { /* manifeste illisible : ignoré, jamais effacé */ }
  }
  manifests = out.sort((a, b) => a.seq - b.seq);
  manifestsLoaded = true;
  return manifests;
}
function ensureManifests() {
  if (manifestsLoaded || !inLauncher()) return;
  if (!manifestsLoading) manifestsLoading = loadManifests().catch(() => { manifestsLoaded = true; }).finally(() => { manifestsLoading = null; ui.onChanged(null); });
}
// Clés des éléments installés par CBModTune (pour profile.installed / installedDeps).
export function installedKeys() { return [...new Set(manifests.map((m) => m.key))]; }
// Ce qui est dans le jeu, fichier par fichier, pour la barre d'action ; null tant que les manifestes ne sont pas lus.
export function installedFiles() {
  if (!inLauncher()) return null;
  ensureManifests();
  return manifestsLoaded ? manifests.map((m) => ({ key: m.key, fileId: m.fileId ?? null, broken: m.status !== 'installé' })) : null;
}
export const installBusy = () => running;

// ---------------------------------------------------------------- jeu ouvert ? (Jouer grisé) et Jouer

let gameOpen = null; // true / false / null (on ne sait pas)
export const gameIsRunning = () => gameOpen;
async function pollGame() {
  if (!inLauncher() || running || !gameDir()) return;
  const r = await gameRunning();
  if (r !== gameOpen) { gameOpen = r; ui.refreshBar(); }
}

// « Jouer » : lance <dossier du jeu>/bin/x64/Cyberpunk2077.exe, chemin reconstruit depuis le dossier vérifié
// (playCommand, sync-core.js). Rend { ok } ou { error, settings?, info? } (affiché près de la barre par main.js).
export async function launchGame() {
  if (!inLauncher()) return { error: TXT.browserPlay, info: true };
  if (running) return { error: TXT.installing };
  const gd = gameDir();
  if (!gd) return { error: TXT.noGame, settings: true };
  { const chk = await gameCheck(gd); if (!chk.ok) return { error: `${TXT.badGame} (Détail : ${showPath(gd)} — ${chk.detail}.)`, settings: true }; }
  const r = await gameRunning();
  if (r === true) { gameOpen = true; ui.refreshBar(); return { error: TXT.alreadyRunning }; }
  const cmd = S.playCommand(window.NL_OS, gd);
  if (cmd.error) return { error: cmd.error === 'caractere' ? TXT.playBadChar : TXT.badGame, settings: true };
  try {
    const N = await loadClient();
    const proc = await N.os.spawnProcess(cmd.command, { cwd: cmd.cwd });
    N.os.updateSpawnedProcess(proc.id, 'stdInEnd').catch(() => {});
  } catch (e) {
    return { error: `${TXT.playFailed} (Détail : ${processDetail(e?.code ?? -1, e?.message ?? '')})` };
  }
  ui.journal('jeu', 'Jeu lancé.');
  gameOpen = true;
  ui.refreshBar();
  for (const ms of [4000, 12000, 30000]) setTimeout(pollGame, ms);
  return { ok: true };
}

// ---------------------------------------------------------------- un clic sur Installer

let prepared = null;
let running = false;

const progressHtml = (text) => `<p class="lead" data-inst-progress role="status">${esc(text)}</p>`;
function progress(text) { const el = document.querySelector('[data-inst-progress]'); if (el) el.textContent = text; }

function failModal(text, extra = '') {
  ui.openModal('Installation', `<div class="notice bad" role="alert" data-inst-error><b>${esc(text)}</b> ${extra}</div>`,
    '<button class="btn" data-close>Fermer</button>');
}

// Point d'entrée du bouton « Installer » (et « Installer puis Jouer ») de la barre d'action.
// o : { items: () => liste du gestionnaire de téléchargements (relue après les téléchargements),
//       ctx: () => { deps, missing, choices } venus du moteur, play: lancer le jeu si tout a réussi }.
// Fait, sans fenêtre de confirmation : vérifications → téléchargement de ce qui manque → préparation (rien n'est
// encore écrit dans le jeu) → retrait de ce qui n'est plus choisi → copie → récap. Une fenêtre ne s'ouvre avant la
// copie que s'il y a un problème (archive non reconnue, variantes, FOMOD, outil manquant, pas téléchargé…).
// Rend { error, settings?, downloads?, info? } quand l'installation ne peut pas commencer (affiché par main.js).
export async function startSync(o) {
  if (!nexusAccount().connected) return { error: nexusRequiredMessage(), settings: true };
  if (!inLauncher()) return { error: TXT.browser, info: true };
  if (running) return { error: TXT.installing };
  const gd = gameDir();
  if (!gd) return { error: TXT.noGame, settings: true };
  { const chk = await gameCheck(gd); if (!chk.ok) return { error: `${TXT.badGame} (Détail : ${showPath(gd)} — ${chk.detail}.)`, settings: true }; }
  if (downloadsBusy()) return { error: TXT.busy, downloads: true };
  const run = await gameRunning();
  if (run === true) { gameOpen = true; ui.refreshBar(); return { error: TXT.gameRunning }; }

  running = true;
  ui.refreshBar();
  try {
    ui.openModal('Installation', `${progressHtml('Lecture de ce qui est dans le jeu…')}<p class="note">Rien n'est encore copié dans le jeu.</p>`);
    await loadManifests();
    let items = o.items();
    let plan = S.syncPlan(desiredFiles(gameItems(items)), manifests);
    // 1. Télécharger ce qui manque (liste des fichiers d'abord si besoin).
    const missing = [...new Set(plan.add.filter((a) => {
      const it = itemFor(items, a.key);
      return it?.nexusId && (a.fileId === null || !downloadedFor(it).some((f) => f.fileId === a.fileId));
    }).map((a) => a.key))];
    let dlProblems = [];
    if (missing.length) {
      const dl = await ensureDownloads(missing, (pr) => progress(`Téléchargement ${Math.min(pr.done + 1, pr.total)} sur ${pr.total}${pr.label ? ` : ${pr.label}` : ''}${pr.percent !== null ? ` (${pr.percent} %)` : ''}…`));
      dlProblems = dl.problems;
    }
    // 2. La liste des fichiers est maintenant connue : on refait le plan.
    items = o.items();
    plan = S.syncPlan(desiredFiles(gameItems(items)), manifests);
    const units = [];
    const notInstalled = [];
    const why = (key, it) => dlProblems.find((x) => x.key === key)?.why ?? (it?.nexusId ? 'pas téléchargé' : 'pas de lien Nexus');
    plan.add.forEach((a) => {
      const it = itemFor(items, a.key) ?? looseItem(a.key);
      const order = Math.max(0, items.findIndex((x) => x.key === a.key));
      const f = it && a.fileId !== null ? downloadedFor(it).find((x) => x.fileId === a.fileId) : null;
      const seq = a.reinstall ? manifests.find((m) => m.key === a.key && m.fileId === a.fileId)?.seq ?? null : null;
      if (!f) { notInstalled.push({ key: a.key, label: it?.label ?? a.key, kind: it?.kind ?? 'mod', why: why(a.key, it), reinstallSeq: seq }); return; }
      units.push({ key: a.key, kind: it.kind, label: it.label, nexusId: it.nexusId, fileId: f.fileId, fileLabel: f.label, category: f.category,
        archivePath: f.path, archiveName: f.path.slice(f.path.lastIndexOf('/') + 1), order: order < 0 ? items.length : order, reinstallSeq: seq });
    });
    // un même élément sans fichier : une seule ligne
    const seen = new Set();
    const notInst = notInstalled.filter((x) => (seen.has(x.key) ? false : seen.add(x.key)));
    // 3. Préparer (rien n'est écrit dans le jeu).
    const ordered = C.installOrder(units).map((u, i) => ({ ...u, id: i + 1 }));
    prepared = await prepare(ordered, gd, o.ctx(), notInst, run, plan);
    prepared.play = !!o.play;
    // Un fichier à remettre qui n'a pas pu être préparé : son manifeste (et ce qu'il protège) n'est pas retiré.
    const failedSeqs = [...prepared.units.filter((u) => u.error && u.reinstallSeq), ...notInst.filter((x) => x.reinstallSeq)].map((u) => u.reinstallSeq);
    const rem = S.keepFailedReinstalls(manifests, plan.remove, failedSeqs);
    prepared.remove = rem.remove;
    prepared.keptBack = rem.kept;
    const keptSeqs = new Set(rem.kept.map((m) => m.seq));
    prepared.plan = C.planCopies(prepared.plan.units.filter((u) => !(u.reinstallSeq && keptSeqs.has(u.reinstallSeq))), prepared.existing, prepared.owned);
    if (problemsOf(prepared).length) { running = false; ui.refreshBar(); showProblems(); return { started: true }; }
    running = false;
    await execute();
  } catch (e) {
    running = false;
    failModal(userMsg(e, 'La préparation a échoué. Rien n\'a été copié dans le jeu.'));
    await cleanup();
    ui.refreshBar();
  }
  return { started: true };
}

// Éléments qui comptent pour le jeu : pas les outils hors du jeu (CBModTune ne les installe pas, spec §20 point 30).
export const gameItems = (items) => (items ?? []).filter((i) => i.place !== 'outside');
const itemFor = (items, key) => items.find((i) => i.key === key) ?? null;
// Mod ajouté par un lien nxm:// collé, à remettre : on le retrouve par son manifeste.
function looseItem(key) {
  const m = manifests.find((x) => x.key === key);
  return m ? { key, kind: m.kind, label: m.label, nexusId: m.nexusId } : null;
}

async function extract(u, runId) {
  const m = memDir();
  const rel = C.relativeTo(u.archivePath, m, ci());
  if (!rel || !rel.startsWith('downloads/')) throw new InstallError('Ce fichier n\'est pas dans le dossier downloads de CBModTune.');
  if (!(await stats(u.archivePath))?.isFile) throw new InstallError('Le fichier téléchargé a disparu du dossier downloads. Télécharge-le à nouveau.');
  const destRel = `staging/${runId}/${u.id}`;
  const dest = `${m}/${destRel}`;
  const tools = isWin() ? ['tar'] : ['unzip'];
  if (isWin() && (await stats(C.SEVENZIP_PATH))?.isFile) tools.push('7z');
  let cmdOk = false;
  const details = [];
  for (const tool of tools) {
    await removeMemTree(dest).catch(() => {});
    await mkdirp(dest);
    let cmd;
    try { cmd = C.extractCommand(tool, rel, destRel); } catch { throw new InstallError('Le nom de ce fichier n\'est pas pris en charge. Télécharge-le à nouveau.'); }
    const r = await runProcess(cmd, m);
    if (C.extractOk(tool, r.code)) { cmdOk = true; break; }
    details.push(`${tool} ${processDetail(r.code, r.err || r.out)}`);
  }
  const detail = ` (Détail : ${details.join(' ; ')})`;
  if (!cmdOk) {
    if (!isWin()) throw new InstallError(`CBModTune n'a pas pu ouvrir cette archive.${detail}`);
    throw new InstallError(tools.includes('7z')
      ? `CBModTune n'a pas pu ouvrir cette archive, même avec 7-Zip. Elle est peut-être abîmée : télécharge-la à nouveau.${detail}`
      : `Format non pris en charge : installe 7-Zip (7-zip.org), puis réessaie.${detail}`);
  }
  const N = await loadClient();
  const entries = await N.filesystem.readDirectory(dest, { recursive: true });
  const files = [];
  for (const e of entries) {
    if (e.type === 'DIRECTORY') continue;
    if (e.type !== 'FILE') throw new InstallError('L\'archive contient des liens ou des fichiers spéciaux. Rien n\'est copié.');
    const r = C.relativeTo(e.path, dest, ci());
    if (!r) throw new InstallError(C.LAYOUT_TXT.unsafe);
    files.push(r);
  }
  return { dest, files: files.sort() };
}

async function prepare(units, gd, ctx, notInstalled, runState, sync) {
  const runId = C.stamp();
  let i = 0;
  roots = [memDir()];
  for (const u of units) {
    progress(`Ouverture de l'archive ${++i} sur ${units.length} : ${u.label}…`);
    try {
      const x = await extract(u, runId);
      u.staging = x.dest;
      const layout = C.detectLayout(x.files);
      if (!layout.ok) { u.error = layout.message; continue; }
      u.files = layout.files; u.skipped = layout.skipped; u.layout = { kind: layout.kind, prefix: layout.prefix };
    } catch (e) { u.error = userMsg(e, 'CBModTune n\'a pas pu ouvrir cette archive.'); }
  }
  progress('Comparaison avec les fichiers du jeu…');
  const existing = new Set();
  const seen = new Set();
  for (const u of units.filter((x) => !x.error)) {
    for (const f of u.files) {
      const k = C.relKey(f.to);
      if (seen.has(k)) continue;
      seen.add(k);
      const s = await stats(C.joinPath(gd, f.to));
      if (s?.isDirectory) { u.error = `Un dossier du jeu porte le nom d'un fichier du mod (${f.to}). Rien n'est copié pour ce fichier téléchargé.`; break; }
      if (s) existing.add(k);
    }
  }
  const removing = new Set((sync?.remove ?? []).map((m) => m.seq));
  const owned = new Map();
  for (const m of manifests) if (!removing.has(m.seq) && C.normPath(m.gameDir) === gd) for (const f of m.files) owned.set(C.relKey(f.to), m.label);
  const ok = units.filter((u) => !u.error);
  const plan = C.planCopies(ok, existing, owned);
  return { runId, gameDir: gd, units, plan, existing, owned, notInstalled, ctx, gameUnknown: runState === null, reinstallSeqs: new Set(sync?.reinstall ?? []) };
}

// Outils nécessaires : présents (installés par CBModTune, maintenant ou avant, ou prévus dans cette installation) ou manquants.
function depsState(ctx, keysNow) {
  return (ctx.deps ?? []).map((d) => ({ label: d.label, neededBy: d.neededBy ?? [], present: keysNow.has(`fw:${d.id}`), place: d.place }));
}

// Ce qui empêche de tout faire : rien n'est encore écrit dans le jeu quand on le montre.
function problemsOf(p) {
  const removing = new Set(p.remove.map((m) => m.seq));
  const planned = new Set([...manifests.filter((m) => !removing.has(m.seq)).map((m) => m.key), ...p.plan.units.map((u) => u.key)]);
  const missDeps = depsState(p.ctx, planned).filter((d) => !d.present);
  return [
    ...p.units.filter((u) => u.error).map((u) => ({ kind: 'failed', label: u.label, file: u.fileLabel ?? u.archiveName, why: u.error })),
    ...p.notInstalled.map((x) => ({ kind: 'not', label: x.label, why: x.why })),
    ...missDeps.map((d) => ({ kind: 'dep', label: d.label, why: `${d.place === 'outside' ? 'outil hors du jeu, à installer toi-même' : 'pas téléchargé'}, nécessaire pour ${d.neededBy.join(', ')}` })),
    ...p.keptBack.map((m) => ({ kind: 'kept', label: m.label, file: m.fileLabel ?? m.archive, why: 'laissé dans le jeu : un fichier qui devait être remis après lui n\'a pas pu être préparé' })),
  ];
}

function problemsHtml(p) {
  const probs = problemsOf(p);
  const list = (kind) => probs.filter((x) => x.kind === kind).map((x) => `<li><b>${esc(x.label)}</b>${x.file ? ` (${esc(x.file)})` : ''} : ${esc(x.why)}</li>`).join('');
  const failed = list('failed'), not = list('not'), deps = list('dep'), kept = list('kept');
  const nCopy = p.plan.total, nRemove = p.remove.filter((m) => !p.reinstallSeqs.has(m.seq)).length;
  return `<p class="lead">Une partie ne peut pas être installée. Rien n'est encore écrit dans le jeu.</p>
    ${failed ? `<div class="notice bad" data-inst-failed><b>Pas installés</b><ul>${failed}</ul></div>` : ''}
    ${not ? `<div class="notice bad" data-inst-not><b>Pas de fichier à installer</b><ul>${not}</ul></div>` : ''}
    ${deps ? `<div class="notice bad" data-inst-missing><b>Outils manquants</b><ul>${deps}</ul></div>` : ''}
    ${kept ? `<div class="notice warn" data-inst-kept><b>Gardés</b><ul>${kept}</ul></div>` : ''}
    ${p.gameUnknown ? `<div class="notice warn"><b class="warn">${esc(TXT.gameUnknown)}</b></div>` : ''}
    <dl class="kv"><dt>Le reste</dt><dd data-inst-rest-count><b>${nCopy}</b> fichier${nCopy > 1 ? 's' : ''} à copier${nRemove ? `, <b>${nRemove}</b> fichier${nRemove > 1 ? 's' : ''} téléchargé${nRemove > 1 ? 's' : ''} à retirer` : ''}</dd></dl>`;
}

function showProblems() {
  const p = prepared;
  const n = p.plan.units.length + p.remove.length;
  ui.openModal('Installation : à vérifier', problemsHtml(p),
    `<button class="btn" data-inst-cancel>Annuler</button>
     <button class="btn primary" data-inst-confirm ${n ? '' : 'disabled'}>Installer le reste</button>`);
}

async function cleanup() {
  if (!prepared) return;
  try { roots = [memDir()]; await removeMemTree(`${memDir()}/staging/${prepared.runId}`); } catch { /* reste dans staging, sans gêne */ }
  prepared = null;
}

// ---------------------------------------------------------------- copie (écrit dans le jeu)

async function installUnit(u, seq, p) {
  const gd = p.gameDir;
  const tos = u.ops.map((o) => o.to);
  const exist = new Set();
  for (const to of tos) {
    const s = await stats(C.joinPath(gd, to));
    if (s?.isDirectory) throw new InstallError(`Un dossier du jeu porte le nom d'un fichier du mod (${to}).`);
    if (s) exist.add(C.relKey(to));
  }
  const dirCache = new Map();
  const dirExists = async (rel) => {
    const k = C.relKey(rel);
    if (!dirCache.has(k)) dirCache.set(k, !!(await stats(C.joinPath(gd, rel)))?.isDirectory);
    return dirCache.get(k);
  };
  const anc = [...new Set(tos.flatMap((to) => to.split('/').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('/'))))];
  for (const d of anc) await dirExists(d);
  const dirs = C.dirsToCreate(tos, (d) => dirCache.get(C.relKey(d)) === true);
  const m = C.newManifest({ seq, run: p.runId, date: new Date().toISOString(), unit: u, gameDir: gd, ops: u.ops, existing: exist, dirs });
  const file = `${memDir()}/installs/${C.manifestName(seq)}`;
  await mkdirp(`${memDir()}/installs`);
  await writeJson(file, m); // AVANT toute copie
  const rec = { ...m, file };
  try {
    for (let i = 0; i < u.ops.length; i++) {
      const o = u.ops[i], f = m.files[i];
      const target = C.joinPath(gd, o.to);
      if (f.backup) {
        const b = C.joinPath(memDir(), f.backup);
        await mkdirp(parent(b));
        await copyFile(target, b);
        const [sb, st] = [await stats(b), await stats(target)];
        if (!sb || !st || sb.size !== st.size) throw new InstallError(`La sauvegarde de ${o.to} n'a pas pu être faite. Rien de plus n'est copié.`);
      }
      await mkdirp(parent(target));
      await copyFile(C.joinPath(u.staging, o.from), target);
      const s = await stats(target);
      if (!s?.isFile) throw new InstallError(`La copie de ${o.to} a échoué.`);
      f.size = s.size; f.modifiedAt = s.modifiedAt;
    }
    m.status = 'installé';
    await writeJson(file, m);
    rec.status = 'installé';
    rec.files = m.files;
    return rec;
  } catch (e) {
    // Échec au milieu : ce fichier téléchargé est remis comme avant grâce au manifeste (statut « en cours »).
    try { await uninstallOne({ ...m, file, status: 'en cours' }); } catch { /* le manifeste reste : « Désinstaller » pourra finir */ }
    throw e;
  }
}

async function execute() {
  const p = prepared;
  if (!p || running) return;
  running = true;
  ui.refreshBar();
  ui.openModal('Installation', `${progressHtml('Copie dans le jeu…')}<p class="note">Ne ferme pas CBModTune pendant la copie.</p>`);
  const done = [];
  const removed = [];
  const failed = p.units.filter((u) => u.error).map((u) => ({ label: u.label, file: u.fileLabel ?? u.archiveName, why: u.error }));
  let stopped = null;
  let copyStarted = false;
  try {
    roots = [p.gameDir, memDir()];
    if ((await gameRunning()) === true) throw new InstallError(TXT.gameRunning);
    // Retirer d'abord ce qui n'est plus choisi (du plus récent au plus ancien : désinstallation exacte).
    let i = 0;
    for (const m of p.remove) {
      progress(`Retrait ${++i} sur ${p.remove.length} : ${m.label}…`);
      try {
        const kept = await uninstallOne(m);
        if (!p.reinstallSeqs.has(m.seq)) removed.push({ label: m.label, kind: m.kind, file: m.fileLabel ?? m.archive ?? '', count: m.files.length, kept: kept.length });
      } catch (e) {
        stopped = { label: m.label, why: userMsg(e, 'Le retrait a échoué.') };
        failed.push({ label: m.label, file: m.fileLabel ?? m.archive ?? '', why: `${stopped.why} Le manifeste est gardé : réessaie.` });
        break;
      }
    }
    if (!stopped) {
      copyStarted = true;
      roots = [p.gameDir, memDir()];
      await loadManifests();
      let seq = manifests.reduce((a, m) => Math.max(a, m.seq), 0);
      i = 0;
      for (const u of p.plan.units) {
        progress(`Copie ${++i} sur ${p.plan.units.length} : ${u.label} (${u.ops.length} fichier${u.ops.length > 1 ? 's' : ''})…`);
        try {
          const rec = await installUnit(u, ++seq, p);
          manifests.push(rec);
          done.push({ label: u.label, kind: u.kind, key: u.key, file: u.fileLabel ?? u.archiveName, part: u.kind === 'mod' && String(u.category ?? '').toUpperCase() !== 'MAIN',
            files: u.ops.slice(0, 300).map((o, k) => ({ to: o.to, replaced: !!rec.files[k]?.backup })), count: u.ops.length, skipped: u.skipped?.length ?? 0 });
        } catch (e) {
          stopped = { label: u.label, why: userMsg(e, 'La copie a échoué.') };
          failed.push({ label: u.label, file: u.fileLabel ?? u.archiveName, why: `${stopped.why} Ce fichier a été remis comme avant.` });
          break;
        }
      }
    }
  } catch (e) {
    stopped = { label: '', why: userMsg(e, 'L\'installation a échoué.') };
  }
  const rest = stopped ? p.plan.units.slice(copyStarted ? done.length + (stopped.label ? 1 : 0) : 0).map((u) => ({ label: u.label, kind: u.kind, why: 'pas installé : arrêt après une erreur' })) : [];
  await loadManifests().catch(() => {});
  const keysNow = new Set(installedKeys());
  const recap = {
    date: new Date().toISOString(), real: true, gameDir: p.gameDir, done, removed, failed, stopped,
    notInstalled: [...p.notInstalled.map((x) => ({ label: x.label, kind: x.kind, why: x.why })), ...rest],
    deps: depsState(p.ctx, keysNow),
    choices: (p.ctx.choices ?? []).map((c) => ({ modName: c.modName, label: c.label, selected: c.options.filter((o) => o.selected).map((o) => o.label), isDefault: c.isDefault })),
    backups: done.reduce((a, d) => a + d.files.filter((f) => f.replaced).length, 0),
  };
  const play = p.play;
  await cleanup();
  running = false;
  const nFiles = done.reduce((a, d) => a + d.count, 0);
  ui.journal('installation', `Installé dans le jeu : ${done.length} fichier${done.length > 1 ? 's' : ''} téléchargé${done.length > 1 ? 's' : ''}, ${nFiles} fichiers copiés${removed.length ? `, ${removed.length} retiré${removed.length > 1 ? 's' : ''}` : ''}${failed.length ? `, ${failed.length} en échec` : ''}.`);
  ui.onChanged(recap);
  // « Installer puis Jouer » : le jeu ne part que si tout a réussi, sans échec ni élément laissé de côté.
  let launch = null;
  if (play) launch = !stopped && !failed.length && !recap.notInstalled.length ? await launchGame() : { error: TXT.notLaunched };
  ui.openModal('Récap de l\'installation', (launch ? `<div class="notice ${launch.ok ? '' : 'bad'}" data-inst-launch="${launch.ok ? 'ok' : 'bad'}" role="status"><b class="${launch.ok ? 'ok' : 'bad'}">${esc(launch.ok ? TXT.launched : launch.error)}</b></div>` : '') + recapHtml(recap),
    '<button class="btn" data-close>Fermer</button>');
}

// ---------------------------------------------------------------- désinstallation

async function uninstallOne(m) {
  const gd = C.normPath(m.gameDir);
  // Le manifeste dit où écrire : on ne le croit que si ce dossier contient bien le jeu.
  if (!(await stats(C.joinPath(gd, C.GAME_EXE_REL)))?.isFile) throw new InstallError(`${TXT.manifestGame} (${showPath(gd)})`);
  roots = [gd, memDir()];
  const current = new Map();
  for (const f of m.files) {
    const s = await stats(C.joinPath(gd, f.to));
    current.set(C.relKey(f.to), s?.isFile ? { size: s.size, modifiedAt: s.modifiedAt } : null);
  }
  const plan = C.uninstallPlan(m, current);
  const kept = [...plan.kept];
  for (const op of plan.ops) {
    const target = C.joinPath(gd, op.to);
    if (op.type === 'remove') await removeFile(target);
    else if (op.type === 'restore') {
      const b = C.joinPath(memDir(), op.backup);
      if ((await stats(b))?.isFile) { await mkdirp(parent(target)); await copyFile(b, target); }
      else if (m.status === 'installé') kept.push(`${op.to} (sauvegarde introuvable)`);
    }
  }
  for (const d of plan.dirs) await removeEmptyDir(C.joinPath(gd, d));
  if (!kept.length) {
    await removeMemTree(`${memDir()}/backups/${m.run}/${m.seq}`).catch(() => {});
    await removeEmptyDir(`${memDir()}/backups/${m.run}`).catch(() => {});
  }
  await removeFile(m.file);
  manifests = manifests.filter((x) => x.seq !== m.seq);
  return kept;
}

let instMsg = null; // { tone, text }

async function uninstall(list, what) {
  if (running) return;
  instMsg = null;
  const blockers = C.uninstallBlockers(manifests, list);
  if (blockers.length) {
    instMsg = { tone: 'bad', text: `Désinstalle d'abord ${[...new Set(blockers.map((b) => b.label))].join(', ')} : installé après, il a remplacé des fichiers de ${what}.` };
    ui.rerender(); return;
  }
  running = true;
  instMsg = { tone: 'plain', text: 'Désinstallation…' }; ui.rerender();
  try {
    if ((await gameRunning()) === true) throw new InstallError(TXT.gameRunning);
    const kept = [];
    for (const m of [...list].sort((a, b) => b.seq - a.seq)) kept.push(...(await uninstallOne(m)));
    instMsg = kept.length
      ? { tone: 'warn', text: `${what} : désinstallé. Laissés tels quels car changés depuis (leur sauvegarde reste dans CBModTune) : ${kept.slice(0, 6).join(', ')}${kept.length > 6 ? '…' : ''}.` }
      : { tone: 'ok', text: `${what} : désinstallé, le jeu est revenu comme avant.` };
    ui.journal('installation', `Désinstallé : ${what}.`);
  } catch (e) {
    instMsg = { tone: 'bad', text: userMsg(e, 'La désinstallation a échoué. Le manifeste est gardé : réessaie.') };
  } finally {
    running = false;
    await loadManifests().catch(() => {});
    ui.onChanged(null);
  }
}

// ---------------------------------------------------------------- rendu : installé, récap

export function installedSectionHtml() {
  if (!inLauncher()) return '';
  ensureManifests();
  const byKey = new Map();
  for (const m of manifests) { if (!byKey.has(m.key)) byKey.set(m.key, []); byKey.get(m.key).push(m); }
  const msg = instMsg ? `<p class="notice ${instMsg.tone === 'bad' ? 'bad' : ''}" role="${instMsg.tone === 'bad' ? 'alert' : 'status'}" data-inst-msg><b class="${instMsg.tone}">${esc(instMsg.text)}</b></p>` : '';
  const rowsHtml = [...byKey.entries()].map(([key, ms]) => {
    const n = ms.reduce((a, m) => a + m.files.length, 0);
    const broken = ms.some((m) => m.status !== 'installé');
    return `<li class="inst-row" data-inst-key="${esc(key)}"><div><b>${esc(ms[0].label)}</b> <span class="faint">· ${esc(KIND_FR[ms[0].kind] ?? 'mod')} · ${n} fichier${n > 1 ? 's' : ''} · ${ms.map((m) => esc(m.fileLabel ?? m.archive ?? '')).join(', ')}</span>
      ${broken ? ' <span class="tag warn">installation interrompue</span>' : ''}</div>
      <button class="btn small" data-inst-uninstall="${esc(key)}" ${running ? 'disabled' : ''}>Désinstaller</button></li>`;
  }).join('');
  return `<section class="sec inst-sec" data-inst-section>
    <h2>Installé dans le jeu par CBModTune <span>${byKey.size}</span></h2>
    ${msg}
    ${!manifestsLoaded ? '<p class="faint">Lecture…</p>' : byKey.size ? `<ul class="inst-list">${rowsHtml}</ul>
      <div class="actions-group"><button class="btn small" data-inst-undo-all ${running ? 'disabled' : ''} title="Remet le jeu comme avant la première installation par CBModTune">Tout annuler</button></div>` : '<p class="empty">Rien d\'installé par CBModTune pour l\'instant.</p>'}
  </section>`;
}

// Récap après une vraie installation (gardé dans le profil : Profil, « Dernière installation »).
export function recapHtml(li) {
  if (!li?.real) return '<p class="empty">Pas de récap.</p>';
  const total = li.done.reduce((a, d) => a + d.count, 0);
  const done = li.done.map((d) => `<div class="cunit"><div class="chead"><b>${esc(d.label)}</b> <span class="faint">· ${d.part ? 'partie du mod' : esc(KIND_FR[d.kind] ?? 'mod')} · fichier « ${esc(d.file)} » · ${d.count} fichier${d.count > 1 ? 's' : ''}</span></div>
      <ul class="cfiles">${d.files.map((f) => `<li><code>${esc(f.to)}</code>${f.replaced ? ' <span class="warn">a remplacé un fichier (sauvegardé)</span>' : ''}</li>`).join('')}${d.count > d.files.length ? `<li class="faint">+ ${d.count - d.files.length} autres</li>` : ''}</ul></div>`).join('');
  const deps = li.deps.map((d) => `<li><span class="dname">${esc(d.label)}</span>
      <span class="dmeta">${d.present ? '<span class="ok">présent</span>' : '<b class="bad">manque</b>'}${d.place === 'outside' ? ' · hors du jeu' : ''}</span>
      <small>nécessaire pour ${esc(d.neededBy.join(', '))}</small></li>`).join('');
  const choices = li.choices.map((c) => `<li><b>${esc(c.modName)} : ${esc(c.label)}</b> ${esc(c.selected.join(' + '))} <span class="faint">· ${c.isDefault ? 'conseillé pour toi' : 'ton choix'}</span></li>`).join('');
  const tone = !li.done.length && !li.removed?.length ? 'bad' : li.failed.length ? 'warn' : 'ok';
  const nRem = li.removed?.length ?? 0;
  const head = li.done.length ? `Installé : ${total} fichier${total > 1 ? 's' : ''} copié${total > 1 ? 's' : ''} dans le jeu${li.failed.length ? ' (une partie seulement : voir « En échec »)' : ''}.`
    : nRem ? `Retiré du jeu : ${nRem} fichier${nRem > 1 ? 's' : ''} téléchargé${nRem > 1 ? 's' : ''}.` : 'Rien n\'a été copié.';
  return `<div class="notice ${tone === 'ok' ? '' : tone}"><b class="${tone}">${head}</b>${li.backups ? ` ${li.backups} fichier${li.backups > 1 ? 's' : ''} du jeu remplacé${li.backups > 1 ? 's' : ''}, sauvegardé${li.backups > 1 ? 's' : ''} avant.` : ''}</div>
    <p class="note">Le ${esc(new Date(li.date).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }))} · dossier du jeu <code>${esc(showPath(li.gameDir))}</code></p>
    ${li.failed.length ? `<div class="notice bad"><b>En échec</b><ul>${li.failed.map((f) => `<li><b>${esc(f.label)}</b> (${esc(f.file)}) : ${esc(f.why)}</li>`).join('')}</ul></div>` : ''}
    <h3 class="sub">Copié où</h3>
    <div class="cunits">${done || '<p class="empty">Rien.</p>'}</div>
    ${li.removed?.length ? `<h3 class="sub">Retiré du jeu</h3><ul class="inst" data-recap-removed>${li.removed.map((r) => `<li><span class="iname">${esc(r.label)}</span><span class="faint">${r.file ? `fichier « ${esc(r.file)} » · ` : ''}${r.count} fichier${r.count > 1 ? 's' : ''}${r.kept ? ` · ${r.kept} laissé${r.kept > 1 ? 's' : ''} tel${r.kept > 1 ? 's' : ''} quel${r.kept > 1 ? 's' : ''} car changé${r.kept > 1 ? 's' : ''} depuis` : ''}</span></li>`).join('')}</ul>` : ''}
    <h3 class="sub">Dépendances</h3>
    <ol class="deplist">${deps || '<li class="empty">Aucun outil nécessaire.</li>'}</ol>
    ${li.notInstalled.length ? `<h3 class="sub">Pas installés</h3><ul class="inst">${li.notInstalled.map((x) => `<li><span class="iname">${esc(x.label)}</span><span class="${x.kind === 'mod' ? 'faint' : 'bad'}">${esc(x.why)}</span></li>`).join('')}</ul>` : ''}
    ${li.choices.length ? `<h3 class="sub">Tes choix</h3><ul class="recap-choices">${choices}</ul>` : ''}
    <p class="note">Pour revenir en arrière : Téléchargements, « Installé dans le jeu par CBModTune », bouton « Désinstaller » ou « Tout annuler ».</p>`;
}

// ---------------------------------------------------------------- branchement

export function initInstall(o) {
  ui = { ...ui, ...o };
  if (inLauncher()) {
    ensureManifests();
    // Jeu ouvert ? (Jouer grisé) : au démarrage, quand CBModTune revient au premier plan, et toutes les 10 s.
    setTimeout(pollGame, 1500);
    window.addEventListener('focus', () => pollGame());
    setInterval(() => { if (document.visibilityState !== 'hidden') pollGame(); }, 10000);
  }
  // Fenêtre « à vérifier » fermée par la croix : comme « Annuler ».
  document.getElementById('modal')?.addEventListener('close', () => { if (prepared && !running) cleanup(); });
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-game-action], [data-inst-confirm], [data-inst-cancel], [data-inst-uninstall], [data-inst-undo-all]');
    if (!b || b.disabled) return;
    if (b.dataset.gameAction) return gameAction(b.dataset.gameAction, b);
    if ('instConfirm' in b.dataset) return execute();
    if ('instCancel' in b.dataset) { cleanup(); ui.closeModal(); return; }
    if (b.dataset.instUninstall) {
      const list = manifests.filter((m) => m.key === b.dataset.instUninstall);
      if (list.length) uninstall(list, list[0].label);
      return;
    }
    if ('instUndoAll' in b.dataset) {
      if (!manifests.length) return;
      if (!confirm('Tout annuler ? CBModTune retire tout ce qu\'il a copié dans le jeu et remet les fichiers sauvegardés.')) return;
      uninstall([...manifests], 'Toutes les installations de CBModTune');
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target?.id === 'game-path') { e.preventDefault(); document.querySelector('[data-game-action="check"]')?.click(); }
  });
}
