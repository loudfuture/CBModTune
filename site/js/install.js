// Installation réelle dans le jeu (application CBModTune.exe seulement), voir docs/launcher.md « Installation ».
//
// Parcours : bouton « Installer » de la barre d'action → vérifications (compte Nexus, dossier du jeu, jeu fermé)
// → étape options s'il y a quelque chose à décider jamais confirmé (spec §20 point 38) → téléchargement de ce qui manque → CBModTune ouvre chaque archive dans <CBModTune>/staging/ (tar.exe de Windows, 7-Zip en
// second choix) → retrait de ce qui n'est plus choisi (désinstallation exacte) → copie dans le jeu (outils d'abord,
// puis les mods, puis leurs parties) → récap. Pas de fenêtre de confirmation : une fenêtre ne s'ouvre avant la copie
// que s'il y a un problème (« Installer le reste » / « Annuler »). Le bouton « Jouer » est ici aussi (launchGame).
//
// Garde-fous : un manifeste par fichier téléchargé installé (<CBModTune>/installs/NNNNNN.json) écrit AVANT la copie ;
// chaque fichier du jeu remplacé est d'abord sauvegardé (<CBModTune>/backups/<date>/<n°>/…) ; « Désinstaller » et
// « Tout annuler » remettent l'état exact d'avant ; rien n'est effacé dans le jeu hors du manifeste ; aucune
// écriture hors du dossier du jeu choisi et du dossier de CBModTune (vérifié avant CHAQUE écriture, voir guard()).
// Toutes les décisions viennent de install-core.js (pur, testé) ; ce fichier lit le disque et exécute.
import { inLauncher, loadClient, onDevPc } from './updater.js';
import * as C from './install-core.js';
import * as S from './sync-core.js';
import { downloadedFor, downloadsBusy, processDetail, desiredFiles, ensureDownloads, ensureListed, adoptPresent, optionsToAsk, confirmOptions, hasOptions, optionsSum, optionsLabel, redraw, langsAnswered, modLangs, setModLangs,
  optionBlockHtml, optionsDebug, freshFiles, selfInstalledKeys } from './downloads.js';
import { optionsReport } from './options-core.js';
import { MOD_LANGS, langLabel } from './files-core.js';
import { nexusAccount, nexusRequiredMessage, formatSize } from './nexus.js';
import { tr, lang } from './i18n.js';

const GAME_STORE = 'mem.game.v1';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isWin = () => window.NL_OS === 'Windows';
const ci = () => isWin();
const showPath = (p) => (isWin() ? String(p ?? '').replace(/\//g, '\\') : String(p ?? ''));
const memDir = () => C.normPath(window.NL_PATH);
const kindName = (k) => (k === 'framework' || k === 'tool' ? tr('outil', 'tool') : 'mod');
const plural = (n, word) => `${word}${n > 1 ? 's' : ''}`;
// « (Détail : …) » des messages d'erreur, avec le code ou ce que CBModTune a vu.
const details = (d) => tr(`(Détail : ${d})`, `(Details: ${d})`);

// Textes lus au moment de l'affichage (langue choisie, site/js/i18n.js) : getters, jamais de tr() au chargement.
export const TXT = {
  get browser() { return tr('L\'installation se fait dans l\'application CBModTune.exe.', 'Installing happens in the CBModTune.exe app.'); },
  get noGame() { return tr('Choisis le dossier du jeu dans Réglages.', 'Choose the game folder in Settings.'); },
  get badGame() { return tr('Ce dossier ne contient pas bin\\x64\\Cyberpunk2077.exe. Choisis le dossier principal du jeu (celui qui contient bin, archive et r6).', 'This folder doesn\'t contain bin\\x64\\Cyberpunk2077.exe. Choose the game\'s main folder (the one with bin, archive and r6).'); },
  get gameRunning() { return tr('Cyberpunk 2077 est ouvert. Ferme le jeu, puis réessaie : CBModTune ne copie rien pendant que le jeu tourne.', 'Cyberpunk 2077 is running. Close the game, then try again: CBModTune doesn\'t copy anything while the game is running.'); },
  get gameUnknown() { return tr('CBModTune n\'a pas pu vérifier si le jeu est ouvert. Ferme-le avant de continuer.', 'CBModTune couldn\'t check whether the game is running. Close it before continuing.'); },
  get busy() { return tr('Un téléchargement est en cours. Attends qu\'il finisse, puis réessaie.', 'A download is in progress. Wait for it to finish, then try again.'); },
  get nothing() { return tr('Aucun fichier téléchargé pour ta sélection. Télécharge d\'abord les fichiers.', 'No downloaded files for your selection. Download the files first.'); },
  get outside() { return tr('CBModTune a refusé d\'écrire hors du dossier du jeu et du sien. Rien de plus n\'a été fait.', 'CBModTune refused to write outside the game folder and its own. Nothing more was done.'); },
  get manifestGame() { return tr('Le dossier du jeu noté dans le manifeste ne contient plus bin\\x64\\Cyberpunk2077.exe : CBModTune n\'y touche pas.', 'The game folder recorded in the manifest no longer contains bin\\x64\\Cyberpunk2077.exe: CBModTune won\'t touch it.'); },
  get installing() { return tr('Une installation est déjà en cours.', 'An installation is already in progress.'); },
  get browserPlay() { return tr('Le jeu se lance depuis l\'application CBModTune.exe.', 'The game launches from the CBModTune.exe app.'); },
  get alreadyRunning() { return tr('Le jeu est déjà ouvert.', 'The game is already running.'); },
  get playBadChar() { return tr('Le chemin du dossier du jeu contient un caractère que CBModTune ne peut pas passer à Windows (% ! ^ & " < > | ou $). Renomme le dossier, puis choisis-le à nouveau dans Réglages.', 'The game folder path contains a character CBModTune can\'t pass to Windows (% ! ^ & " < > | or $). Rename the folder, then choose it again in Settings.'); },
  get playFailed() { return tr('CBModTune n\'a pas pu lancer le jeu.', 'CBModTune couldn\'t launch the game.'); },
  get launched() { return tr('Jeu lancé.', 'Game launched.'); },
  get notLaunched() { return tr('Jeu pas lancé : l\'installation n\'a pas tout fait.', 'Game not launched: the installation didn\'t finish everything.'); },
};

class InstallError extends Error { constructor(msg) { super(msg); this.userMessage = msg; } }
const userMsg = (e, fallback) => (e instanceof InstallError ? e.userMessage : fallback);

let ui = { openModal: () => {}, closeModal: () => {}, rerender: () => {}, onChanged: () => {}, journal: () => {}, refreshBar: () => {}, gameBuild: () => '', options: () => ({ items: [], choices: [] }) };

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
  if (!g) return `<span>${tr('pas choisi', 'not set')}</span>`;
  if (gameSeen.path !== g.path) { seeGame(g.path); return `<span>${tr('vérification…', 'checking…')}</span>`; }
  return gameSeen.ok ? `<span class="ok">${tr('✓ jeu trouvé', '✓ game found')}</span>` : `<span class="bad">${tr('introuvable', 'not found')}</span>`;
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
  if (!p) return { ok: false, detail: tr('chemin illisible', 'unreadable path') };
  let N;
  try { N = await loadClient(); } catch (e) { return { ok: false, detail: tr(`fonctions de l'application indisponibles (${errText(e)}), relance l'application`, `app functions unavailable (${errText(e)}), restart the app`) }; }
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
    const names = `${top.slice(0, 8).join(', ')}${top.length > 8 ? '…' : ''}`;
    seen = top.length ? tr(`dans ce dossier, CBModTune voit : ${names}`, `in this folder, CBModTune sees: ${names}`) : tr('ce dossier est vide', 'this folder is empty');
  } catch (e) { seen = tr(`CBModTune ne peut pas ouvrir ce dossier (${errText(e)})`, `CBModTune can't open this folder (${errText(e)})`); }
  return { ok: false, detail: `${seen}${statErr ? `${tr(' ; ', '; ')}${statErr}` : ''}` };
}
function errText(e) {
  const code = e && typeof e === 'object' && typeof e.code === 'string' ? e.code : '';
  const msg = e instanceof Error ? e.message : (e && typeof e.message === 'string' ? e.message : '');
  return [code, msg && msg !== code ? msg : ''].filter(Boolean).join(', ').slice(0, 200) || tr('sans détail', 'no details');
}
async function hasGameExe(dir) { return (await gameCheck(dir)).ok; }

export function gameFolderSection() {
  const g = readGame();
  if (!inLauncher()) {
    return `<section class="sec nx-sec game-sec"><h2>${tr('Dossier du jeu', 'Game folder')}</h2>
      <p class="note">${esc(TXT.browser)}</p></section>`;
  }
  const status = gameStatus(g);
  const lost = g && gameSeen.path === g.path && gameSeen.ok === false && !gameMsg
    ? { tone: 'bad', text: `${tr('bin\\x64\\Cyberpunk2077.exe n\'est plus dans ce dossier : choisis à nouveau le dossier du jeu.', 'bin\\x64\\Cyberpunk2077.exe is no longer in this folder: choose the game folder again.')} ${details(`${gameSeen.detail}.`)}` } : null;
  const m = gameMsg ?? lost;
  const msg = m ? `<p class="notice ${m.tone === 'bad' ? 'bad' : ''}" role="${m.tone === 'bad' ? 'alert' : 'status'}" data-game-msg><b class="${m.tone}">${esc(m.text)}</b></p>` : '';
  const list = found === null ? '' : found.length
    ? `<ul class="game-found">${found.map((p) => `<li><code>${esc(showPath(p))}</code> <button class="btn small" data-game-action="use" data-game-path="${esc(p)}">${tr('Utiliser', 'Use')}</button></li>`).join('')}</ul>`
    : `<p class="note">${tr('Aucun des emplacements courants (GOG, Steam, Epic) ne contient le jeu. Choisis le dossier à la main.', 'None of the usual locations (GOG, Steam, Epic) contains the game. Choose the folder yourself.')}</p>`;
  return `<section class="sec nx-sec game-sec">
    <h2 title="${esc(tr('CBModTune copie les mods dans ce dossier, qui doit contenir bin\\x64\\Cyberpunk2077.exe. Il n\'écrit que dans ce dossier et dans le sien, et sauvegarde tout fichier du jeu qu\'il remplace.', 'CBModTune copies mods into this folder, which must contain bin\\x64\\Cyberpunk2077.exe. It only writes to this folder and its own, and backs up any game file it replaces.'))}">${tr('Dossier du jeu', 'Game folder')} ${status}</h2>
    ${msg}
    <dl class="kv"><dt>${tr('Dossier', 'Folder')}</dt><dd data-game-path-now>${g ? `<code>${esc(showPath(g.path))}</code>` : `<span class="tag bad">${tr('pas choisi', 'not set')}</span>`}</dd></dl>
    <div class="actions-group nx-actions">
      <button class="btn small" data-game-action="choose" ${gameBusy ? 'disabled' : ''}>${tr('Choisir le dossier…', 'Choose folder…')}</button>
      <button class="btn small" data-game-action="search" ${gameBusy ? 'disabled' : ''}>${tr('Chercher le jeu', 'Find the game')}</button>
      ${g ? `<button class="btn small" data-game-action="forget">${tr('Oublier ce dossier', 'Forget this folder')}</button>` : ''}
    </div>
    <div class="nx-key">
      <label for="game-path">${g ? tr('Ou un autre dossier', 'Or another folder') : tr('Ou colle le chemin', 'Or paste the path')}</label>
      <input type="text" id="game-path" autocomplete="off" spellcheck="false" placeholder="${esc(tr('Colle un chemin, ex. D:\\Jeux\\Cyberpunk 2077', 'Paste a path, e.g. D:\\Games\\Cyberpunk 2077'))}">
      <button class="btn small" data-game-action="check" ${gameBusy ? 'disabled' : ''}>${tr('Vérifier', 'Check')}</button>
    </div>
    ${list}
  </section>`;
}

async function setGame(path) {
  const p = C.normPath(String(path ?? '').trim().replace(/^"|"$/g, ''));
  if (!p || !(/^[A-Za-z]:\//.test(p) || p.startsWith('/'))) { gameMsg = { tone: 'bad', text: TXT.badGame }; return; }
  const chk = await gameCheck(p);
  if (!chk.ok) { gameMsg = { tone: 'bad', text: `${TXT.badGame} ${details(`${showPath(p)} — ${chk.detail}.`)}` }; return; }
  writeGame({ path: p, checkedAt: new Date().toISOString() });
  gameSeen = { path: p, ok: true, detail: '' };
  gameMsg = { tone: 'ok', text: tr(`✓ Jeu trouvé : ${showPath(p)}`, `✓ Game found: ${showPath(p)}`) };
  ui.journal('installation', tr('Dossier du jeu choisi.', 'Game folder chosen.'));
}

async function gameAction(act, b) {
  if (gameBusy) return;
  const typed = document.getElementById('game-path')?.value ?? ''; // lu avant de redessiner la page
  gameBusy = true; ui.rerender();
  try {
    if (act === 'choose') {
      const N = await loadClient();
      const dir = await N.os.showFolderDialog(tr('Dossier de Cyberpunk 2077', 'Cyberpunk 2077 folder'), readGame() ? { defaultPath: readGame().path } : {});
      if (dir) await setGame(dir);
    } else if (act === 'check') {
      // Champ vide : on vérifie le dossier déjà choisi (c'est ce que l'utilisateur attend de « Vérifier »).
      if (typed.trim()) await setGame(typed);
      else if (readGame()) await setGame(readGame().path);
      else gameMsg = { tone: 'bad', text: tr('Choisis le dossier du jeu, ou colle son chemin dans le champ.', 'Choose the game folder, or paste its path in the field.') };
    }
    else if (act === 'use') await setGame(b.dataset.gamePath);
    else if (act === 'search') {
      found = [];
      for (const d of C.COMMON_GAME_DIRS) if (await hasGameExe(d)) found.push(d);
      gameMsg = null;
    } else if (act === 'forget') { writeGame(null); gameMsg = { tone: 'ok', text: tr('Dossier du jeu oublié.', 'Game folder forgotten.') }; }
  } catch {
    gameMsg = { tone: 'bad', text: tr('CBModTune n\'a pas pu ouvrir la fenêtre de choix du dossier. Colle le chemin à la place.', 'CBModTune couldn\'t open the folder picker. Paste the path instead.') };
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
  if (s) throw new InstallError(tr(`Un fichier porte le nom d'un dossier à créer : ${showPath(path)}`, `A file has the same name as a folder to create: ${showPath(path)}`));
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
  if (!s.isFile) throw new InstallError(tr(`CBModTune n'efface que des fichiers qu'il a copiés : ${showPath(path)}`, `CBModTune only deletes files it copied: ${showPath(path)}`));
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
  { const chk = await gameCheck(gd); if (!chk.ok) return { error: `${TXT.badGame} ${details(`${showPath(gd)} — ${chk.detail}.`)}`, settings: true }; }
  const r = await gameRunning();
  if (r === true) { gameOpen = true; ui.refreshBar(); return { error: TXT.alreadyRunning }; }
  const cmd = S.playCommand(window.NL_OS, gd);
  if (cmd.error) return { error: cmd.error === 'caractere' ? TXT.playBadChar : TXT.badGame, settings: true };
  try {
    const N = await loadClient();
    const proc = await N.os.spawnProcess(cmd.command, { cwd: cmd.cwd });
    N.os.updateSpawnedProcess(proc.id, 'stdInEnd').catch(() => {});
  } catch (e) {
    return { error: `${TXT.playFailed} ${details(processDetail(e?.code ?? -1, e?.message ?? ''))}` };
  }
  ui.journal('jeu', TXT.launched);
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
    `<button class="btn" data-close>${tr('Fermer', 'Close')}</button>`);
}

// ---------------------------------------------------------------- étape « options » (avant de télécharger)

// Un parcours, une page par décision (spec §20 point 42) : tes langues (une seule fois), puis chaque mod qui a quelque
// chose à choisir, puis le résumé. La fenêtre s'ouvre dès le clic : les listes Nexus se lisent pendant qu'on répond,
// les pages s'ajoutent à la suite quand elles sont prêtes. « Annuler » (ou la croix) arrête tout, rien n'est
// téléchargé ni écrit. En relecture (review, bouton « Options des mods ») : mêmes pages, sans rien installer.
let optStep = null; // { keys, pages: [{ id, key? }], at, seen: Map(clé → fichiers nouveaux), load: { done, total } | null, wait, review, resolve }
const LANG_PAGE = 'langues', SUM_PAGE = 'resume';
const optSum = () => optStep.pages.filter((p) => p.key).length > 1;

async function runOptions(keys, choiceIdsOf, review = false) {
  // Les mods d'abord : les outils (CET, redscript…) n'ont rien à décider, leurs listes peuvent attendre.
  const order = [...keys.filter((k) => !k.startsWith('fw:')), ...(review ? [] : keys.filter((k) => k.startsWith('fw:')))];
  let finish;
  const over = new Promise((r) => { finish = r; });
  const st = { keys: order, pages: review || !langsAnswered() ? [{ id: LANG_PAGE }] : [], at: 0, seen: new Map(), load: { done: 0, total: order.length }, wait: false, skip: false, review, done: false };
  st.resolve = (ok) => {
    if (st.done) return;
    st.done = true; optStep = null;
    if (ok) { if (!langsAnswered()) setModLangs(modLangs()); confirmOptions(st.pages.filter((p) => p.key).map((p) => p.key), choiceIdsOf); }
    finish(ok);
  };
  optStep = st;
  paintOptions();
  const reading = ensureListed(order, {
    stop: () => st.done,
    onProgress: (pr) => { st.load = pr; if (!st.done) paintOptions(false); },
    onReady: async (key) => {
      await adoptPresent([key]);
      if (st.done || !(review ? hasOptions(key, choiceIdsOf(key)) : optionsToAsk([key], choiceIdsOf).length)) return;
      st.seen.set(key, freshFiles(key));
      st.pages.push({ id: key, key });
      if (st.wait) st.wait = false;
    },
  }).then(() => {
    st.load = null;
    if (st.done) return;
    // Tout est lu : rien (ou plus rien) à décider, on continue sans fenêtre de plus.
    if (st.skip || (!st.pages.length && !review)) return st.resolve(true);
    if (st.wait) { st.wait = false; if (!optSum()) return st.resolve(true); }
    paintOptions();
  });
  const ok = await over;
  await reading;
  return ok;
}

// Pages connues, plus le résumé quand tout est lu et qu'il y a au moins deux mods.
const optPages = () => [...optStep.pages, ...(!optStep.load && optSum() ? [{ id: SUM_PAGE }] : [])];
function optPageHtml(p) {
  if (!p) return `<div class="opt-wait" role="status"><p class="lead">${tr('Lecture des options de tes mods sur Nexus…', 'Reading your mods\' options on Nexus…')}</p></div>`;
  if (p.id === LANG_PAGE) {
    const on = modLangs();
    const box = (l) => `<label class="iopt${on.includes(l.id) ? ' on' : ''}"><input type="checkbox" data-modlang="${l.id}" ${on.includes(l.id) ? 'checked' : ''}><span class="ol"><span class="oname2">${esc(l.label)}</span></span></label>`;
    return `<section class="opt-mod" data-opt-langs><h3 class="opt-title">${tr('Dans quelles langues veux-tu tes mods ?', 'Which languages do you want your mods in?')}</h3>
      <p class="opt-lead">${tr('Pour les voix et les traductions. Valable pour tous les mods.', 'For voices and translations. Applies to every mod.')}</p>
      <div class="iopts opt-langs">${MOD_LANGS.filter((l) => l.european).map(box).join('')}</div>
      <div class="opt-sh"><b>${tr('Autres langues', 'Other languages')}</b></div><div class="iopts opt-langs">${MOD_LANGS.filter((l) => !l.european).map(box).join('')}</div></section>`;
  }
  if (p.id === SUM_PAGE) {
    let todo = 0;
    const rows = optStep.pages.map((x, i) => {
      if (!x.key) return `<li><span class="opt-fn">${tr('Langues', 'Languages')}</span><span class="faint">${esc(modLangs().map(langLabel).join(', '))}</span><button class="linkbtn" data-opt-go="${i}">${tr('Modifier', 'Edit')}</button></li>`;
      const m = optionsSum(x.key);
      todo += m.todo;
      const state = m.self ? tr('installé par toi', 'installed by you') : `${tr(`${m.files} fichier${m.files > 1 ? 's' : ''}`, `${m.files} file${m.files === 1 ? '' : 's'}`)}${m.todo ? ` · ${formatSize(m.todo)}` : ''}`;
      return `<li><span class="opt-fn">${esc(optionsLabel(x.key))}</span><span class="${m.noCore ? 'bad' : 'faint'}">${esc(state)}${m.noCore ? ` · ${tr('sans fichier principal', 'without the main file')}` : ''}</span><button class="linkbtn" data-opt-go="${i}">${tr('Modifier', 'Edit')}</button></li>`;
    }).join('');
    return `<section class="opt-mod" data-opt-sum><h3 class="opt-title">${optStep.review ? tr('Tes options', 'Your options') : tr('Prêt à installer', 'Ready to install')}</h3>
      ${todo ? `<p class="opt-lead">${tr(`À télécharger pour ces mods : ${formatSize(todo)}`, `To download for these mods: ${formatSize(todo)}`)}</p>` : ''}<ul class="opt-sum">${rows}</ul></section>`;
  }
  return optionBlockHtml(p.key, { fresh: optStep.seen.get(p.key) });
}
function optHeadHtml() {
  const { load, at, wait } = optStep;
  const pages = optPages();
  const name = (p) => (p.id === LANG_PAGE ? tr('Langues', 'Languages') : p.id === SUM_PAGE ? tr('Résumé', 'Summary') : optionsLabel(p.key));
  const reading = load && load.total ? tr(`lecture des mods ${load.done} sur ${load.total}`, `reading mods ${load.done} of ${load.total}`) : '';
  const where = wait || !pages.length ? '' : load ? tr(`Étape ${at + 1}`, `Step ${at + 1}`) : tr(`Étape ${at + 1} sur ${pages.length}`, `Step ${at + 1} of ${pages.length}`);
  return `<div class="opt-where"><span data-opt-where>${where}</span><span class="faint" role="status">${reading}</span></div>
    <div class="opt-steps">${pages.map((p, i) => `<button class="opt-dot${!wait && i === at ? ' on' : i < at || wait ? ' past' : ''}" data-opt-go="${i}" title="${esc(name(p))}" aria-label="${esc(name(p))}" ${!wait && i === at ? 'aria-current="step"' : ''}></button>`).join('')}</div>`;
}
function optFootHtml() {
  const { at, wait, review, load } = optStep;
  const last = !load && !wait && at >= optPages().length - 1;
  const canSkip = !review && !last;
  return `${onDevPc() ? `<button class="btn opt-copy" data-opt-copy title="${tr('PC de développement : copie ce qui est coché ou non', 'Dev PC: copies what is checked or not')}">Copy</button>` : ''}
    ${canSkip ? `<button class="linkbtn opt-skip" data-opt-skip ${optStep.skip ? 'disabled' : ''}>${tr('Prendre le conseillé partout', 'Use recommended for everything')}</button>` : ''}
    <button class="btn" data-opt-cancel>${review ? tr('Fermer', 'Close') : tr('Annuler', 'Cancel')}</button>
    ${at > 0 || wait ? `<button class="btn" data-opt-back>${tr('Retour', 'Back')}</button>` : ''}
    <button class="btn primary" data-opt-next ${wait || (!optPages().length) ? 'disabled' : ''}>${last ? (review ? tr('Terminé', 'Done') : tr('Installer', 'Install')) : tr('Suivant', 'Next')}</button>`;
}
// full = false : seulement l'en-tête et les boutons (la lecture avance), la page affichée ne bouge pas.
function paintOptions(full = true) {
  if (!optStep) return;
  const page = optStep.wait ? null : optPages()[optStep.at];
  const id = page?.id ?? '';
  const box = document.querySelector('#modal[open] [data-inst-options]');
  if (!box) {
    ui.openModal(optStep.review ? tr('Options des mods', 'Mod options') : tr('Installation : options', 'Installation: options'),
      `<div class="opt-step" data-inst-options><header data-opt-head></header><div data-opt-page></div></div>`, '<span></span>');
    return paintOptions();
  }
  const head = box.querySelector('[data-opt-head]'), body = box.querySelector('[data-opt-page]'), foot = document.getElementById('modal-foot');
  redrawKeep(head, optHeadHtml());
  redrawKeep(foot, optFootHtml());
  if (full || body.dataset.optPage !== id) {
    const moved = body.dataset.optPage !== id;
    redraw(body, optPageHtml(page));
    body.dataset.optPage = id;
    if (moved) document.getElementById('modal-body').scrollTop = 0;
  }
}
// En-tête et boutons redessinés pendant la lecture : le bouton qui avait le focus le garde.
function redrawKeep(el, html) {
  if (el.dataset.html === html) return;
  const a = el.contains(document.activeElement) ? Object.keys(document.activeElement.dataset).find((k) => k.startsWith('opt')) : null;
  const go = a === 'optGo' ? document.activeElement.dataset.optGo : null;
  el.innerHTML = html;
  el.dataset.html = html;
  if (a) el.querySelector(`[data-${a.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}${go !== null ? `="${go}"` : ''}]`)?.focus();
}
function optNext() {
  const st = optStep;
  if (st.pages[st.at]?.id === LANG_PAGE && !langsAnswered()) setModLangs(modLangs());
  if (st.at < optPages().length - 1) st.at++;
  else if (st.load) { st.at++; st.wait = true; } // la page suivante n'est pas encore lue
  else return st.resolve(true);
  paintOptions();
}
function optGo(i) {
  optStep.wait = false;
  optStep.at = Math.max(0, Math.min(i, optPages().length - 1));
  paintOptions();
}
function refreshOptions() { paintOptions(); }

// « Options des mods » (Téléchargements, récap) : revoir les choix de tous les mods, à tout moment, sans installer.
async function reviewOptions() {
  if (running || optStep) return;
  if (!nexusAccount().connected) { ui.openModal(tr('Options des mods', 'Mod options'), `<div class="notice bad" role="alert">${esc(nexusRequiredMessage())}</div>`, `<button class="btn" data-close>${tr('Fermer', 'Close')}</button>`); return; }
  const { items, choices } = ui.options();
  const ids = (key) => choices.filter((c) => c.mod === key).map((c) => c.id);
  await runOptions(items.filter((i) => i.nexusId && i.kind !== 'framework').map((i) => i.key), ids, true);
  ui.closeModal();
  document.querySelector('#modal [data-inst-options]')?.remove();
  ui.refreshBar();
}

// « Copy » (PC de développement seulement) : l'état de l'étape en texte, dans le presse-papiers.
async function copyOptions(b) {
  if (!optStep) return;
  const keys = optStep.pages.filter((p) => p.key).map((p) => p.key), fresh = optStep.seen;
  const ok = await copyText(optionsReport({ version: window.NL_APPVERSION, lang: lang(), build: ui.gameBuild(), langs: modLangs() }, optionsDebug(keys, (k) => fresh.get(k))));
  b.textContent = ok ? tr('Copié ✓', 'Copied ✓') : tr('Échec de la copie', 'Copy failed');
  setTimeout(() => { b.textContent = 'Copy'; }, 1800);
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* refusé par WebView2 : ancienne méthode */ }
  // Dans la fenêtre modale : en dehors, rien ne peut prendre le focus.
  const t = document.createElement('textarea');
  t.value = text; t.style.cssText = 'position:fixed;opacity:0';
  (document.querySelector('#modal[open]') ?? document.body).append(t);
  t.select();
  try { return document.execCommand('copy'); } catch { return false; } finally { t.remove(); }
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
  { const chk = await gameCheck(gd); if (!chk.ok) return { error: `${TXT.badGame} ${details(`${showPath(gd)} — ${chk.detail}.`)}`, settings: true }; }
  if (downloadsBusy()) return { error: TXT.busy, downloads: true };
  const run = await gameRunning();
  if (run === true) { gameOpen = true; ui.refreshBar(); return { error: TXT.gameRunning }; }

  running = true;
  ui.refreshBar();
  try {
    ui.openModal('Installation', `${progressHtml(tr('Lecture de ce qui est dans le jeu…', 'Reading what\'s in the game…'))}<p class="note">${tr('Rien n\'est encore copié dans le jeu.', 'Nothing has been copied to the game yet.')}</p>`);
    await loadManifests();
    let items = o.items();
    let plan = S.syncPlan(desiredFiles(gameItems(items)), manifests);
    // 0. Options : liste des fichiers Nexus lue si besoin (rien d'autre n'est demandé), fichiers déjà dans downloads/
    //    reconnus, puis l'étape options s'il y a quelque chose à décider qui n'a pas encore été confirmé.
    const toAdd = [...new Set(plan.add.filter((a) => !a.reinstall && itemFor(items, a.key)?.nexusId).map((a) => a.key))];
    if (toAdd.length) {
      const choiceIdsOf = (key) => [...new Set((o.ctx().choices ?? []).filter((c) => c.mod === key).map((c) => c.id))];
      if (!(await runOptions(toAdd, choiceIdsOf))) {
        running = false; ui.closeModal(); document.querySelector('#modal [data-inst-options]')?.remove(); ui.refreshBar();
        return { started: true };
      }
      ui.openModal('Installation', `${progressHtml(tr('Préparation…', 'Preparing…'))}<p class="note">${tr('Rien n\'est encore copié dans le jeu.', 'Nothing has been copied to the game yet.')}</p>`);
      items = o.items();
      plan = S.syncPlan(desiredFiles(gameItems(items)), manifests);
    }
    // 1. Télécharger ce qui manque (liste des fichiers d'abord si besoin).
    const missing = [...new Set(plan.add.filter((a) => {
      const it = itemFor(items, a.key);
      return it?.nexusId && (a.fileId === null || !downloadedFor(it).some((f) => f.fileId === a.fileId));
    }).map((a) => a.key))];
    let dlProblems = [];
    if (missing.length) {
      const dl = await ensureDownloads(missing, (pr) => {
        const n = Math.min(pr.done + 1, pr.total);
        progress(tr(`Téléchargement ${n} sur ${pr.total}${pr.label ? ` : ${pr.label}` : ''}${pr.percent !== null ? ` (${pr.percent} %)` : ''}…`,
          `Downloading ${n} of ${pr.total}${pr.label ? `: ${pr.label}` : ''}${pr.percent !== null ? ` (${pr.percent}%)` : ''}…`));
      });
      dlProblems = dl.problems;
    }
    // 2. La liste des fichiers est maintenant connue : on refait le plan.
    items = o.items();
    plan = S.syncPlan(desiredFiles(gameItems(items)), manifests);
    const units = [];
    const notInstalled = [];
    const why = (key, it) => dlProblems.find((x) => x.key === key)?.why ?? (it?.nexusId ? tr('pas téléchargé', 'not downloaded') : tr('pas de lien Nexus', 'no Nexus link'));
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
    failModal(userMsg(e, tr('La préparation a échoué. Rien n\'a été copié dans le jeu.', 'Preparation failed. Nothing was copied to the game.')));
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
  if (!rel || !rel.startsWith('downloads/')) throw new InstallError(tr('Ce fichier n\'est pas dans le dossier downloads de CBModTune.', 'This file isn\'t in CBModTune\'s downloads folder.'));
  if (!(await stats(u.archivePath))?.isFile) throw new InstallError(tr('Le fichier téléchargé a disparu du dossier downloads. Télécharge-le à nouveau.', 'The downloaded file is gone from the downloads folder. Download it again.'));
  const destRel = `staging/${runId}/${u.id}`;
  const dest = `${m}/${destRel}`;
  const tools = isWin() ? ['tar'] : ['unzip'];
  if (isWin() && (await stats(C.SEVENZIP_PATH))?.isFile) tools.push('7z');
  let cmdOk = false;
  const tried = [];
  for (const tool of tools) {
    await removeMemTree(dest).catch(() => {});
    await mkdirp(dest);
    let cmd;
    try { cmd = C.extractCommand(tool, rel, destRel); } catch { throw new InstallError(tr('Le nom de ce fichier n\'est pas pris en charge. Télécharge-le à nouveau.', 'This file name isn\'t supported. Download it again.')); }
    const r = await runProcess(cmd, m);
    if (C.extractOk(tool, r.code)) { cmdOk = true; break; }
    tried.push(`${tool} ${processDetail(r.code, r.err || r.out)}`);
  }
  const detail = ` ${details(tried.join(tr(' ; ', '; ')))}`;
  if (!cmdOk) {
    if (!isWin()) throw new InstallError(`${tr('CBModTune n\'a pas pu ouvrir cette archive.', 'CBModTune couldn\'t open this archive.')}${detail}`);
    throw new InstallError(tools.includes('7z')
      ? `${tr('CBModTune n\'a pas pu ouvrir cette archive, même avec 7-Zip. Elle est peut-être abîmée : télécharge-la à nouveau.', 'CBModTune couldn\'t open this archive, even with 7-Zip. It may be damaged: download it again.')}${detail}`
      : `${tr('Format non pris en charge : installe 7-Zip (7-zip.org), puis réessaie.', 'Unsupported format: install 7-Zip (7-zip.org), then try again.')}${detail}`);
  }
  const N = await loadClient();
  const entries = await N.filesystem.readDirectory(dest, { recursive: true });
  const files = [];
  for (const e of entries) {
    if (e.type === 'DIRECTORY') continue;
    if (e.type !== 'FILE') throw new InstallError(tr('L\'archive contient des liens ou des fichiers spéciaux. Rien n\'est copié.', 'The archive contains links or special files. Nothing is copied.'));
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
    i++;
    progress(tr(`Ouverture de l'archive ${i} sur ${units.length} : ${u.label}…`, `Opening archive ${i} of ${units.length}: ${u.label}…`));
    try {
      const x = await extract(u, runId);
      u.staging = x.dest;
      const layout = C.detectLayout(x.files);
      if (!layout.ok) { u.error = layout.message; continue; }
      u.files = layout.files; u.skipped = layout.skipped; u.layout = { kind: layout.kind, prefix: layout.prefix };
    } catch (e) { u.error = userMsg(e, tr('CBModTune n\'a pas pu ouvrir cette archive.', 'CBModTune couldn\'t open this archive.')); }
  }
  progress(tr('Comparaison avec les fichiers du jeu…', 'Comparing with the game files…'));
  const existing = new Set();
  const seen = new Set();
  for (const u of units.filter((x) => !x.error)) {
    for (const f of u.files) {
      const k = C.relKey(f.to);
      if (seen.has(k)) continue;
      seen.add(k);
      const s = await stats(C.joinPath(gd, f.to));
      if (s?.isDirectory) { u.error = tr(`Un dossier du jeu porte le nom d'un fichier du mod (${f.to}). Rien n'est copié pour ce fichier téléchargé.`, `A game folder has the same name as a mod file (${f.to}). Nothing is copied for this downloaded file.`); break; }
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
  const planned = new Set([...manifests.filter((m) => !removing.has(m.seq)).map((m) => m.key), ...p.plan.units.map((u) => u.key), ...selfInstalledKeys()]);
  const missDeps = depsState(p.ctx, planned).filter((d) => !d.present);
  return [
    ...p.units.filter((u) => u.error).map((u) => ({ kind: 'failed', label: u.label, file: u.fileLabel ?? u.archiveName, why: u.error })),
    ...p.notInstalled.map((x) => ({ kind: 'not', label: x.label, why: x.why })),
    ...missDeps.map((d) => ({ kind: 'dep', label: d.label, why: `${d.place === 'outside' ? tr('outil hors du jeu, à installer toi-même', 'tool outside the game, install it yourself') : tr('pas téléchargé', 'not downloaded')}, ${tr('nécessaire pour', 'needed by')} ${d.neededBy.join(', ')}` })),
    ...p.keptBack.map((m) => ({ kind: 'kept', label: m.label, file: m.fileLabel ?? m.archive, why: tr('laissé dans le jeu : un fichier qui devait être remis après lui n\'a pas pu être préparé', 'left in the game: a file that had to be put back after it couldn\'t be prepared') })),
  ];
}

function problemsHtml(p) {
  const probs = problemsOf(p);
  const list = (kind) => probs.filter((x) => x.kind === kind).map((x) => `<li><b>${esc(x.label)}</b>${x.file ? ` (${esc(x.file)})` : ''} : ${esc(x.why)}</li>`).join('');
  const failed = list('failed'), not = list('not'), deps = list('dep'), kept = list('kept');
  const nCopy = p.plan.total, nRemove = p.remove.filter((m) => !p.reinstallSeqs.has(m.seq)).length;
  const rest = tr(`<b>${nCopy}</b> ${plural(nCopy, 'fichier')} à copier${nRemove ? `, <b>${nRemove}</b> ${plural(nRemove, 'fichier')} ${plural(nRemove, 'téléchargé')} à retirer` : ''}`,
    `<b>${nCopy}</b> ${plural(nCopy, 'file')} to copy${nRemove ? `, <b>${nRemove}</b> downloaded ${plural(nRemove, 'file')} to remove` : ''}`);
  return `<p class="lead">${tr('Une partie ne peut pas être installée. Rien n\'est encore écrit dans le jeu.', 'Some of it can\'t be installed. Nothing has been written to the game yet.')}</p>
    ${failed ? `<div class="notice bad" data-inst-failed><b>${tr('Pas installés', 'Not installed')}</b><ul>${failed}</ul></div>` : ''}
    ${not ? `<div class="notice bad" data-inst-not><b>${tr('Pas de fichier à installer', 'No file to install')}</b><ul>${not}</ul></div>` : ''}
    ${deps ? `<div class="notice bad" data-inst-missing><b>${tr('Outils manquants', 'Missing tools')}</b><ul>${deps}</ul></div>` : ''}
    ${kept ? `<div class="notice warn" data-inst-kept><b>${tr('Gardés', 'Kept')}</b><ul>${kept}</ul></div>` : ''}
    ${p.gameUnknown ? `<div class="notice warn"><b class="warn">${esc(TXT.gameUnknown)}</b></div>` : ''}
    <dl class="kv"><dt>${tr('Le reste', 'The rest')}</dt><dd data-inst-rest-count>${rest}</dd></dl>`;
}

function showProblems() {
  const p = prepared;
  const n = p.plan.units.length + p.remove.length;
  ui.openModal(tr('Installation : à vérifier', 'Installation: please review'), problemsHtml(p),
    `<button class="btn" data-inst-cancel>${tr('Annuler', 'Cancel')}</button>
     <button class="btn primary" data-inst-confirm ${n ? '' : 'disabled'}>${tr('Installer le reste', 'Install the rest')}</button>`);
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
    if (s?.isDirectory) throw new InstallError(tr(`Un dossier du jeu porte le nom d'un fichier du mod (${to}).`, `A game folder has the same name as a mod file (${to}).`));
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
        if (!sb || !st || sb.size !== st.size) throw new InstallError(tr(`La sauvegarde de ${o.to} n'a pas pu être faite. Rien de plus n'est copié.`, `Couldn't back up ${o.to}. Nothing more is copied.`));
      }
      await mkdirp(parent(target));
      await copyFile(C.joinPath(u.staging, o.from), target);
      const s = await stats(target);
      if (!s?.isFile) throw new InstallError(tr(`La copie de ${o.to} a échoué.`, `Copying ${o.to} failed.`));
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
  ui.openModal('Installation', `${progressHtml(tr('Copie dans le jeu…', 'Copying to the game…'))}<p class="note">${tr('Ne ferme pas CBModTune pendant la copie.', 'Don\'t close CBModTune while copying.')}</p>`);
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
      i++;
      progress(tr(`Retrait ${i} sur ${p.remove.length} : ${m.label}…`, `Removing ${i} of ${p.remove.length}: ${m.label}…`));
      try {
        const kept = await uninstallOne(m);
        if (!p.reinstallSeqs.has(m.seq)) removed.push({ label: m.label, kind: m.kind, file: m.fileLabel ?? m.archive ?? '', count: m.files.length, kept: kept.length });
      } catch (e) {
        stopped = { label: m.label, why: userMsg(e, tr('Le retrait a échoué.', 'Removal failed.')) };
        failed.push({ label: m.label, file: m.fileLabel ?? m.archive ?? '', why: `${stopped.why} ${tr('Le manifeste est gardé : réessaie.', 'The manifest is kept: try again.')}` });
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
        i++;
        const nf = u.ops.length;
        progress(tr(`Copie ${i} sur ${p.plan.units.length} : ${u.label} (${nf} ${plural(nf, 'fichier')})…`, `Copying ${i} of ${p.plan.units.length}: ${u.label} (${nf} ${plural(nf, 'file')})…`));
        try {
          const rec = await installUnit(u, ++seq, p);
          manifests.push(rec);
          done.push({ label: u.label, kind: u.kind, key: u.key, file: u.fileLabel ?? u.archiveName, part: u.kind === 'mod' && String(u.category ?? '').toUpperCase() !== 'MAIN',
            files: u.ops.slice(0, 300).map((o, k) => ({ to: o.to, replaced: !!rec.files[k]?.backup })), count: u.ops.length, skipped: u.skipped?.length ?? 0 });
        } catch (e) {
          stopped = { label: u.label, why: userMsg(e, tr('La copie a échoué.', 'Copying failed.')) };
          failed.push({ label: u.label, file: u.fileLabel ?? u.archiveName, why: `${stopped.why} ${tr('Ce fichier a été remis comme avant.', 'This download was put back as it was.')}` });
          break;
        }
      }
    }
  } catch (e) {
    stopped = { label: '', why: userMsg(e, tr('L\'installation a échoué.', 'Installation failed.')) };
  }
  const rest = stopped ? p.plan.units.slice(copyStarted ? done.length + (stopped.label ? 1 : 0) : 0).map((u) => ({ label: u.label, kind: u.kind, why: tr('pas installé : arrêt après une erreur', 'not installed: stopped after an error') })) : [];
  await loadManifests().catch(() => {});
  const keysNow = new Set([...installedKeys(), ...selfInstalledKeys()]);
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
  const nd = done.length, nr = removed.length, nx = failed.length;
  ui.journal('installation', tr(`Installé dans le jeu : ${nd} ${plural(nd, 'fichier')} ${plural(nd, 'téléchargé')}, ${nFiles} fichiers copiés${nr ? `, ${nr} ${plural(nr, 'retiré')}` : ''}${nx ? `, ${nx} en échec` : ''}.`,
    `Installed in the game: ${nd} downloaded ${plural(nd, 'file')}, ${nFiles} ${plural(nFiles, 'file')} copied${nr ? `, ${nr} removed` : ''}${nx ? `, ${nx} failed` : ''}.`));
  ui.onChanged(recap);
  // « Installer puis Jouer » : le jeu ne part que si tout a réussi, sans échec ni élément laissé de côté.
  let launch = null;
  if (play) launch = !stopped && !failed.length && !recap.notInstalled.length ? await launchGame() : { error: TXT.notLaunched };
  ui.openModal(tr('Récap de l\'installation', 'Installation summary'), (launch ? `<div class="notice ${launch.ok ? '' : 'bad'}" data-inst-launch="${launch.ok ? 'ok' : 'bad'}" role="status"><b class="${launch.ok ? 'ok' : 'bad'}">${esc(launch.ok ? TXT.launched : launch.error)}</b></div>` : '') + recapHtml(recap),
    `<button class="btn" data-opt-review>${tr('Options des mods', 'Mod options')}</button><button class="btn" data-close>${tr('Fermer', 'Close')}</button>`);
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
      else if (m.status === 'installé') kept.push(`${op.to} ${tr('(sauvegarde introuvable)', '(backup not found)')}`);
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
    const first = [...new Set(blockers.map((b) => b.label))].join(', ');
    instMsg = { tone: 'bad', text: tr(`Désinstalle d'abord ${first} : installé après, il a remplacé des fichiers de ${what}.`, `Uninstall ${first} first: installed later, it replaced files from ${what}.`) };
    ui.rerender(); return;
  }
  running = true;
  instMsg = { tone: 'plain', text: tr('Désinstallation…', 'Uninstalling…') }; ui.rerender();
  try {
    if ((await gameRunning()) === true) throw new InstallError(TXT.gameRunning);
    const kept = [];
    for (const m of [...list].sort((a, b) => b.seq - a.seq)) kept.push(...(await uninstallOne(m)));
    const keptList = `${kept.slice(0, 6).join(', ')}${kept.length > 6 ? '…' : ''}`;
    instMsg = kept.length
      ? { tone: 'warn', text: tr(`${what} : désinstallé. Laissés tels quels car changés depuis (leur sauvegarde reste dans CBModTune) : ${keptList}.`, `${what}: uninstalled. Left as is because they changed since (their backup stays in CBModTune): ${keptList}.`) }
      : { tone: 'ok', text: tr(`${what} : désinstallé, le jeu est revenu comme avant.`, `${what}: uninstalled, the game is back to how it was.`) };
    ui.journal('installation', tr(`Désinstallé : ${what}.`, `Uninstalled: ${what}.`));
  } catch (e) {
    instMsg = { tone: 'bad', text: userMsg(e, tr('La désinstallation a échoué. Le manifeste est gardé : réessaie.', 'Uninstall failed. The manifest is kept: try again.')) };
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
    return `<li class="inst-row" data-inst-key="${esc(key)}"><div><b>${esc(ms[0].label)}</b> <span class="faint">· ${esc(kindName(ms[0].kind))} · ${n} ${plural(n, tr('fichier', 'file'))} · ${ms.map((m) => esc(m.fileLabel ?? m.archive ?? '')).join(', ')}</span>
      ${broken ? ` <span class="tag warn">${tr('installation interrompue', 'installation interrupted')}</span>` : ''}</div>
      <button class="btn small" data-inst-uninstall="${esc(key)}" ${running ? 'disabled' : ''}>${tr('Désinstaller', 'Uninstall')}</button></li>`;
  }).join('');
  return `<section class="sec inst-sec" data-inst-section>
    <h2>${tr('Installé dans le jeu par CBModTune', 'Installed in the game by CBModTune')} <span>${byKey.size}</span></h2>
    ${msg}
    ${!manifestsLoaded ? `<p class="faint">${tr('Lecture…', 'Reading…')}</p>` : byKey.size ? `<ul class="inst-list">${rowsHtml}</ul>
      <div class="actions-group"><button class="btn small" data-inst-undo-all ${running ? 'disabled' : ''} title="${esc(tr('Remet le jeu comme avant la première installation par CBModTune', 'Puts the game back as it was before CBModTune\'s first install'))}">${tr('Tout annuler', 'Undo everything')}</button></div>` : `<p class="empty">${tr('Rien d\'installé par CBModTune pour l\'instant.', 'Nothing installed by CBModTune yet.')}</p>`}
  </section>`;
}

// Récap après une vraie installation (gardé dans le profil : Profil, « Dernière installation »).
export function recapHtml(li) {
  if (!li?.real) return `<p class="empty">${tr('Pas de récap.', 'No summary.')}</p>`;
  const total = li.done.reduce((a, d) => a + d.count, 0);
  const fileWord = (n) => plural(n, tr('fichier', 'file'));
  const quoted = (s) => tr(`« ${esc(s)} »`, `"${esc(s)}"`);
  const done = li.done.map((d) => `<div class="cunit"><div class="chead"><b>${esc(d.label)}</b> <span class="faint">· ${d.part ? tr('partie du mod', 'part of the mod') : esc(kindName(d.kind))} · ${tr('fichier', 'file')} ${quoted(d.file)} · ${d.count} ${fileWord(d.count)}</span></div>
      <ul class="cfiles">${d.files.map((f) => `<li><code>${esc(f.to)}</code>${f.replaced ? ` <span class="warn">${tr('a remplacé un fichier (sauvegardé)', 'replaced a file (backed up)')}</span>` : ''}</li>`).join('')}${d.count > d.files.length ? `<li class="faint">+ ${d.count - d.files.length} ${tr('autres', 'more')}</li>` : ''}</ul></div>`).join('');
  const deps = li.deps.map((d) => `<li><span class="dname">${esc(d.label)}</span>
      <span class="dmeta">${d.present ? `<span class="ok">${tr('présent', 'present')}</span>` : `<b class="bad">${tr('manque', 'missing')}</b>`}${d.place === 'outside' ? ` · ${tr('hors du jeu', 'outside the game')}` : ''}</span>
      <small>${tr('nécessaire pour', 'needed by')} ${esc(d.neededBy.join(', '))}</small></li>`).join('');
  const choices = li.choices.map((c) => `<li><b>${esc(c.modName)}${tr(' : ', ': ')}${esc(c.label)}</b> ${esc(c.selected.join(' + '))} <span class="faint">· ${c.isDefault ? tr('conseillé pour toi', 'recommended for you') : tr('ton choix', 'your choice')}</span></li>`).join('');
  const tone = !li.done.length && !li.removed?.length ? 'bad' : li.failed.length ? 'warn' : 'ok';
  const nRem = li.removed?.length ?? 0;
  const p = plural;
  const head = li.done.length
    ? tr(`Installé : ${total} ${p(total, 'fichier')} ${p(total, 'copié')} dans le jeu${li.failed.length ? ' (une partie seulement : voir « En échec »)' : ''}.`,
      `Installed: ${total} ${p(total, 'file')} copied to the game${li.failed.length ? ' (only part of it: see "Failed")' : ''}.`)
    : nRem ? tr(`Retiré du jeu : ${nRem} ${p(nRem, 'fichier')} ${p(nRem, 'téléchargé')}.`, `Removed from the game: ${nRem} downloaded ${p(nRem, 'file')}.`)
      : tr('Rien n\'a été copié.', 'Nothing was copied.');
  const nb = li.backups;
  const backups = nb ? ` ${tr(`${nb} ${p(nb, 'fichier')} du jeu ${p(nb, 'remplacé')}, ${p(nb, 'sauvegardé')} avant.`, `${nb} game ${p(nb, 'file')} replaced, backed up first.`)}` : '';
  const when = new Date(li.date).toLocaleString(lang() === 'fr' ? 'fr-FR' : 'en-US', { dateStyle: 'short', timeStyle: 'short' });
  const removedMeta = (r) => `${r.file ? `${tr('fichier', 'file')} ${quoted(r.file)} · ` : ''}${r.count} ${fileWord(r.count)}${r.kept
    ? ` · ${tr(`${r.kept} ${p(r.kept, 'laissé')} ${p(r.kept, 'tel')} ${p(r.kept, 'quel')} car ${p(r.kept, 'changé')} depuis`, `${r.kept} left as is because changed since`)}` : ''}`;
  return `<div class="notice ${tone === 'ok' ? '' : tone}"><b class="${tone}">${head}</b>${backups}</div>
    <p class="note">${tr('Le', 'On')} ${esc(when)} · ${tr('dossier du jeu', 'game folder')} <code>${esc(showPath(li.gameDir))}</code></p>
    ${li.failed.length ? `<div class="notice bad"><b>${tr('En échec', 'Failed')}</b><ul>${li.failed.map((f) => `<li><b>${esc(f.label)}</b> (${esc(f.file)})${tr(' : ', ': ')}${esc(f.why)}</li>`).join('')}</ul></div>` : ''}
    <h3 class="sub">${tr('Copié où', 'Copied where')}</h3>
    <div class="cunits">${done || `<p class="empty">${tr('Rien.', 'Nothing.')}</p>`}</div>
    ${li.removed?.length ? `<h3 class="sub">${tr('Retiré du jeu', 'Removed from the game')}</h3><ul class="inst" data-recap-removed>${li.removed.map((r) => `<li><span class="iname">${esc(r.label)}</span><span class="faint">${removedMeta(r)}</span></li>`).join('')}</ul>` : ''}
    <h3 class="sub">${tr('Dépendances', 'Dependencies')}</h3>
    <ol class="deplist">${deps || `<li class="empty">${tr('Aucun outil nécessaire.', 'No tools needed.')}</li>`}</ol>
    ${li.notInstalled.length ? `<h3 class="sub">${tr('Pas installés', 'Not installed')}</h3><ul class="inst">${li.notInstalled.map((x) => `<li><span class="iname">${esc(x.label)}</span><span class="${x.kind === 'mod' ? 'faint' : 'bad'}">${esc(x.why)}</span></li>`).join('')}</ul>` : ''}
    ${li.choices.length ? `<h3 class="sub">${tr('Tes choix', 'Your choices')}</h3><ul class="recap-choices">${choices}</ul>` : ''}
    <p class="note">${tr('Pour revenir en arrière : Téléchargements, « Installé dans le jeu par CBModTune », bouton « Désinstaller » ou « Tout annuler ».', 'To go back: Downloads, "Installed in the game by CBModTune", then "Uninstall" or "Undo everything".')}</p>`;
}

// ---------------------------------------------------------------- branchement

export function initInstall(o) {
  ui = { ...ui, ...o };
  // Changement de langue : les messages d'une action précédente sont effacés (ils étaient dans l'ancienne langue)
  // et le dossier du jeu est revérifié, pour que son détail soit écrit dans la nouvelle.
  document.addEventListener('mem:lang', () => { gameMsg = null; instMsg = null; gameSeen = { path: null, ok: null, detail: '' }; });
  if (inLauncher()) {
    ensureManifests();
    // Jeu ouvert ? (Jouer grisé) : au démarrage, quand CBModTune revient au premier plan, et toutes les 10 s.
    setTimeout(pollGame, 1500);
    window.addEventListener('focus', () => pollGame());
    setInterval(() => { if (document.visibilityState !== 'hidden') pollGame(); }, 10000);
  }
  // Fenêtre « à vérifier » fermée par la croix : comme « Annuler » ; de même pour l'étape options.
  document.getElementById('modal')?.addEventListener('close', () => { if (optStep) optStep.resolve(false); if (prepared && !running) cleanup(); });
  document.addEventListener('mem:opt', refreshOptions);
  document.addEventListener('change', (e) => {
    const id = e.target?.dataset?.modlang;
    if (!id) return;
    const ids = [...document.querySelectorAll('#modal [data-modlang]')].filter((x) => x.checked).map((x) => x.dataset.modlang);
    if (!ids.length) { e.target.checked = true; return; } // au moins une langue
    setModLangs(ids);
  });
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-game-action], [data-inst-confirm], [data-inst-cancel], [data-inst-uninstall], [data-inst-undo-all], [data-opt-next], [data-opt-back], [data-opt-go], [data-opt-skip], [data-opt-cancel], [data-opt-copy], [data-opt-review]');
    if (!b || b.disabled) return;
    if ('optReview' in b.dataset) { reviewOptions(); return; }
    if ('optNext' in b.dataset) { if (optStep) optNext(); return; }
    if ('optBack' in b.dataset) { if (optStep) optGo(optStep.at - 1); return; }
    if ('optGo' in b.dataset) { if (optStep) optGo(Number(b.dataset.optGo)); return; }
    if ('optSkip' in b.dataset) { // tout au conseillé : on attend la fin de la lecture, puis on continue
      if (!optStep) return;
      optStep.skip = true;
      if (optStep.load) { optStep.at = optStep.pages.length; optStep.wait = true; paintOptions(); } else optStep.resolve(true);
      return;
    }
    if ('optCopy' in b.dataset) { copyOptions(b); return; }
    if ('optCancel' in b.dataset) { optStep?.resolve(false); return; }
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
      if (!confirm(tr('Tout annuler ? CBModTune retire tout ce qu\'il a copié dans le jeu et remet les fichiers sauvegardés.', 'Undo everything? CBModTune removes everything it copied into the game and puts back the backed-up files.'))) return;
      uninstall([...manifests], tr('Toutes les installations de CBModTune', 'All CBModTune installations'));
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target?.id === 'game-path') { e.preventDefault(); document.querySelector('[data-game-action="check"]')?.click(); }
  });
}
