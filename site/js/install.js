// Installation réelle dans le jeu (application MEM.exe seulement), voir docs/launcher.md « Installation ».
//
// Parcours : « Installer la sélection » → vérifications (compte Nexus, dossier du jeu, jeu fermé, fichiers
// téléchargés) → MEM ouvre chaque archive téléchargée dans <MEM>/staging/ (tar.exe de Windows, 7-Zip en second
// choix) → fenêtre de confirmation avec la liste EXACTE des fichiers et où ils vont → copie dans le jeu
// (outils d'abord, puis les mods, puis leurs parties) → récap.
//
// Garde-fous : un manifeste par fichier téléchargé installé (<MEM>/installs/NNNNNN.json) écrit AVANT la copie ;
// chaque fichier du jeu remplacé est d'abord sauvegardé (<MEM>/backups/<date>/<n°>/…) ; « Désinstaller » et
// « Tout annuler » remettent l'état exact d'avant ; rien n'est effacé dans le jeu hors du manifeste ; aucune
// écriture hors du dossier du jeu choisi et du dossier de MEM (vérifié avant CHAQUE écriture, voir guard()).
// Toutes les décisions viennent de install-core.js (pur, testé) ; ce fichier lit le disque et exécute.
import { inLauncher, loadClient } from './updater.js';
import * as C from './install-core.js';
import { downloadedFor, downloadsBusy, processDetail } from './downloads.js';
import { nexusAccount, nexusRequiredMessage } from './nexus.js';

const GAME_STORE = 'mem.game.v1';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isWin = () => window.NL_OS === 'Windows';
const ci = () => isWin();
const showPath = (p) => (isWin() ? String(p ?? '').replace(/\//g, '\\') : String(p ?? ''));
const memDir = () => C.normPath(window.NL_PATH);
const KIND_FR = { framework: 'outil', tool: 'outil', mod: 'mod' };

export const TXT = {
  browser: 'L\'installation se fait dans l\'application MEM.exe.',
  noGame: 'Choisis le dossier du jeu dans Réglages.',
  badGame: 'Ce dossier ne contient pas bin\\x64\\Cyberpunk2077.exe. Choisis le dossier principal du jeu (celui qui contient bin, archive et r6).',
  gameRunning: 'Cyberpunk 2077 est ouvert. Ferme le jeu, puis réessaie : MEM ne copie rien pendant que le jeu tourne.',
  gameUnknown: 'MEM n\'a pas pu vérifier si le jeu est ouvert. Ferme-le avant de continuer.',
  busy: 'Un téléchargement est en cours. Attends qu\'il finisse, puis réessaie.',
  nothing: 'Aucun fichier téléchargé pour ta sélection. Télécharge d\'abord les fichiers.',
  outside: 'MEM a refusé d\'écrire hors du dossier du jeu et du sien. Rien de plus n\'a été fait.',
  manifestGame: 'Le dossier du jeu noté dans le manifeste ne contient plus bin\\x64\\Cyberpunk2077.exe : MEM n\'y touche pas.',
};

class InstallError extends Error { constructor(msg) { super(msg); this.userMessage = msg; } }
const userMsg = (e, fallback) => (e instanceof InstallError ? e.userMessage : fallback);

let ui = { openModal: () => {}, closeModal: () => {}, rerender: () => {}, onChanged: () => {}, journal: () => {} };

// ---------------------------------------------------------------- dossier du jeu (Réglages)

function readGame() { try { const g = JSON.parse(localStorage.getItem(GAME_STORE)); return g && typeof g.path === 'string' && C.normPath(g.path) ? g : null; } catch { return null; } }
function writeGame(v) { try { if (v) localStorage.setItem(GAME_STORE, JSON.stringify(v)); else localStorage.removeItem(GAME_STORE); } catch { /* stockage indisponible */ } }
export const gameDir = () => (inLauncher() ? C.normPath(readGame()?.path) : null);

let gameMsg = null;   // { tone, text }
let found = null;     // emplacements courants qui contiennent le jeu
let gameBusy = false;

async function stats(path) {
  try { const N = await loadClient(); return await N.filesystem.getStats(path); } catch { return null; }
}
async function hasGameExe(dir) {
  const p = C.joinPath(dir, C.GAME_EXE_REL);
  const s = p ? await stats(p) : null;
  return !!s?.isFile;
}

export function gameFolderSection() {
  const g = readGame();
  if (!inLauncher()) {
    return `<section class="sec nx-sec game-sec"><h2>Dossier du jeu</h2>
      <p class="intro">Le dossier du jeu se choisit dans l'application MEM.exe. ${esc(TXT.browser)}</p></section>`;
  }
  const msg = gameMsg ? `<p class="notice ${gameMsg.tone === 'bad' ? 'bad' : ''}" role="${gameMsg.tone === 'bad' ? 'alert' : 'status'}" data-game-msg><b class="${gameMsg.tone}">${esc(gameMsg.text)}</b></p>` : '';
  const list = found === null ? '' : found.length
    ? `<ul class="game-found">${found.map((p) => `<li><code>${esc(showPath(p))}</code> <button class="btn small" data-game-action="use" data-game-path="${esc(p)}">Utiliser</button></li>`).join('')}</ul>`
    : '<p class="note">Aucun des emplacements courants (GOG, Steam, Epic) ne contient le jeu. Choisis le dossier à la main.</p>';
  return `<section class="sec nx-sec game-sec">
    <h2>Dossier du jeu <span>${g ? 'choisi' : 'pas choisi'}</span></h2>
    <p class="intro">MEM copie les mods dans ce dossier. Il doit contenir <code>bin\\x64\\Cyberpunk2077.exe</code>.</p>
    ${msg}
    <dl class="kv"><dt>Dossier</dt><dd data-game-path-now>${g ? `<code>${esc(showPath(g.path))}</code>` : '<span class="tag bad">pas choisi</span>'}</dd></dl>
    <div class="actions-group nx-actions">
      <button class="btn small" data-game-action="choose" ${gameBusy ? 'disabled' : ''}>Choisir le dossier…</button>
      <button class="btn small" data-game-action="search" ${gameBusy ? 'disabled' : ''}>Chercher le jeu</button>
      ${g ? '<button class="btn small" data-game-action="forget">Oublier ce dossier</button>' : ''}
    </div>
    <div class="nx-key">
      <label for="game-path">Ou colle le chemin</label>
      <input type="text" id="game-path" autocomplete="off" spellcheck="false" placeholder="C:\\GOG Games\\Cyberpunk 2077">
      <button class="btn small" data-game-action="check" ${gameBusy ? 'disabled' : ''}>Vérifier</button>
    </div>
    ${list}
    <p class="note">MEM n'écrit que dans ce dossier et dans le sien (là où est MEM.exe). Avant de remplacer un fichier du jeu, il le sauvegarde.</p>
  </section>`;
}

async function setGame(path) {
  const p = C.normPath(String(path ?? '').trim().replace(/^"|"$/g, ''));
  if (!p || !(/^[A-Za-z]:\//.test(p) || p.startsWith('/'))) { gameMsg = { tone: 'bad', text: TXT.badGame }; return; }
  if (!(await hasGameExe(p))) { gameMsg = { tone: 'bad', text: TXT.badGame }; return; }
  writeGame({ path: p, checkedAt: new Date().toISOString() });
  gameMsg = { tone: 'ok', text: `Jeu trouvé : ${showPath(p)}` };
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
    } else if (act === 'check') await setGame(typed);
    else if (act === 'use') await setGame(b.dataset.gamePath);
    else if (act === 'search') {
      found = [];
      for (const d of C.COMMON_GAME_DIRS) if (await hasGameExe(d)) found.push(d);
      gameMsg = null;
    } else if (act === 'forget') { writeGame(null); gameMsg = { tone: 'ok', text: 'Dossier du jeu oublié.' }; }
  } catch {
    gameMsg = { tone: 'bad', text: 'MEM n\'a pas pu ouvrir la fenêtre de choix du dossier. Colle le chemin à la place.' };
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
  if (!s.isFile) throw new InstallError(`MEM n'efface que des fichiers qu'il a copiés : ${showPath(path)}`);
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
// Dossier de travail de MEM (staging/ ou backups/) : seul cas où un dossier entier est effacé.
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
  if (!manifestsLoading) manifestsLoading = loadManifests().catch(() => { manifestsLoaded = true; }).finally(() => { manifestsLoading = null; ui.rerender(); });
}
// Clés des éléments installés par MEM (pour profile.installed / installedDeps).
export function installedKeys() { return [...new Set(manifests.map((m) => m.key))]; }

// ---------------------------------------------------------------- préparation (rien n'est écrit dans le jeu)

let prepared = null;
let running = false;

const progressHtml = (text) => `<p class="lead" data-inst-progress role="status">${esc(text)}</p>`;
function progress(text) { const el = document.querySelector('[data-inst-progress]'); if (el) el.textContent = text; }

function failModal(text, extra = '') {
  ui.openModal('Installer la sélection', `<div class="notice bad" role="alert" data-inst-error><b>${esc(text)}</b> ${extra}</div>`,
    '<button class="btn" data-close>Fermer</button>');
}

// Point d'entrée du bouton « Installer » de la fenêtre « Installer la sélection ».
// ctx : { items (liste du gestionnaire de téléchargements), deps, missing, choices } venus du moteur.
// Rend { error, html? } quand l'installation ne peut pas commencer (affiché dans la fenêtre par main.js).
export async function startInstall(ctx) {
  if (!nexusAccount().connected) return { error: nexusRequiredMessage(), settings: true };
  if (!inLauncher()) return { error: TXT.browser, info: true };
  if (running) return { error: 'Une installation est déjà en cours.' };
  const gd = gameDir();
  if (!gd) return { error: TXT.noGame, settings: true };
  if (!(await hasGameExe(gd))) return { error: TXT.badGame, settings: true };
  if (downloadsBusy()) return { error: TXT.busy };
  const run = await gameRunning();
  if (run === true) return { error: TXT.gameRunning };

  // Fichiers téléchargés, élément par élément, dans l'ordre du plan.
  const units = [];
  const notInstalled = [];
  ctx.items.forEach((it, order) => {
    const files = downloadedFor(it);
    if (!files.length) { notInstalled.push({ key: it.key, label: it.label, kind: it.kind, why: it.nexusId ? 'pas téléchargé' : 'pas de lien Nexus' }); return; }
    for (const f of files) {
      units.push({ key: it.key, kind: it.kind, label: it.label, nexusId: it.nexusId, fileId: f.fileId, fileLabel: f.label, category: f.category,
        archivePath: f.path, archiveName: f.path.slice(f.path.lastIndexOf('/') + 1), order });
    }
  });
  if (!units.length) return { error: TXT.nothing, downloads: true };

  running = true;
  try {
    ui.openModal('Préparation de l\'installation', `${progressHtml('Lecture des fichiers téléchargés…')}<p class="note">Rien n'est encore copié dans le jeu.</p>`);
    await loadManifests();
    prepared = await prepare(C.installOrder(units).map((u, i) => ({ ...u, id: i + 1 })), gd, ctx, notInstalled, run);
    showConfirm();
  } catch (e) {
    failModal(userMsg(e, 'La préparation a échoué. Rien n\'a été copié dans le jeu.'));
    await cleanup();
  } finally { running = false; }
  return { started: true };
}

async function extract(u, runId) {
  const m = memDir();
  const rel = C.relativeTo(u.archivePath, m, ci());
  if (!rel || !rel.startsWith('downloads/')) throw new InstallError('Ce fichier n\'est pas dans le dossier downloads de MEM.');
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
    if (!isWin()) throw new InstallError(`MEM n'a pas pu ouvrir cette archive.${detail}`);
    throw new InstallError(tools.includes('7z')
      ? `MEM n'a pas pu ouvrir cette archive, même avec 7-Zip. Elle est peut-être abîmée : télécharge-la à nouveau.${detail}`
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

async function prepare(units, gd, ctx, notInstalled, runState) {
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
    } catch (e) { u.error = userMsg(e, 'MEM n\'a pas pu ouvrir cette archive.'); }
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
  const owned = new Map();
  for (const m of manifests) if (C.normPath(m.gameDir) === gd) for (const f of m.files) owned.set(C.relKey(f.to), m.label);
  const ok = units.filter((u) => !u.error);
  const plan = C.planCopies(ok, existing, owned);
  return { runId, gameDir: gd, units, plan, notInstalled, ctx, gameUnknown: runState === null };
}

// Outils nécessaires : présents (installés par MEM, maintenant ou avant, ou prévus dans cette installation) ou manquants.
function depsState(ctx, keysNow) {
  return (ctx.deps ?? []).map((d) => ({ label: d.label, neededBy: d.neededBy ?? [], present: keysNow.has(`fw:${d.id}`), place: d.place }));
}

const MAX_SHOWN = 200;
function unitTitle(u, i) {
  const part = u.kind === 'mod' && String(u.category ?? '').toUpperCase() !== 'MAIN' ? 'partie du mod' : KIND_FR[u.kind] ?? 'mod';
  return `<span class="cnum">${i}.</span> <b>${esc(u.label)}</b> <span class="faint">· ${esc(part)} · fichier « ${esc(u.fileLabel ?? u.archiveName)} »</span>`;
}

function confirmHtml(p) {
  const okUnits = p.plan.units;
  const planned = new Set([...installedKeys(), ...okUnits.map((u) => u.key)]);
  const deps = depsState(p.ctx, planned);
  const missDeps = deps.filter((d) => !d.present);
  const failed = p.units.filter((u) => u.error);
  const memShown = showPath(memDir());
  const unitsHtml = okUnits.map((u, i) => {
    const ops = u.ops.slice(0, MAX_SHOWN).map((o) => `<li><code>${esc(o.to)}</code>${o.action === 'new' ? '' : ` <span class="${o.action === 'replace-game' ? 'warn' : 'faint'}">${esc(C.ACTION_FR[o.action])}${o.by ? ` : ${esc(o.by)}` : ''}</span>`}</li>`).join('');
    const more = u.ops.length > MAX_SHOWN ? `<li class="faint">+ ${u.ops.length - MAX_SHOWN} autres fichiers</li>` : '';
    const skipped = u.skipped?.length ? `<p class="faint cskip">Laissés de côté (pas pour le jeu) : ${esc(u.skipped.slice(0, 8).join(', '))}${u.skipped.length > 8 ? `, + ${u.skipped.length - 8}` : ''}.</p>` : '';
    return `<div class="cunit" data-inst-unit="${esc(u.key)}"><div class="chead">${unitTitle(u, i + 1)} <span class="tag plain">${u.ops.length} fichier${u.ops.length > 1 ? 's' : ''}</span></div>
      <ul class="cfiles">${ops}${more}</ul>${skipped}</div>`;
  }).join('');
  return `<p class="lead">Voici exactement ce qui va être copié dans le jeu, et où. <b>Rien n'est encore écrit.</b></p>
    <dl class="kv"><dt>Dossier du jeu</dt><dd><code>${esc(showPath(p.gameDir))}</code></dd>
      <dt>Fichiers</dt><dd><b>${p.plan.total}</b> à copier${p.plan.replaced ? `, dont <b class="warn">${p.plan.replaced}</b> qui remplacent un fichier déjà là (sauvegardé avant)` : ''}</dd></dl>
    ${p.gameUnknown ? `<div class="notice warn"><b class="warn">${esc(TXT.gameUnknown)}</b></div>` : ''}
    ${missDeps.length ? `<div class="notice bad" data-inst-missing><b>Outils manquants</b><ul>${missDeps.map((d) => `<li class="bad">${esc(d.label)} : pas téléchargé${d.place === 'outside' ? ' (outil hors du jeu, à installer toi-même)' : ''}, nécessaire pour ${esc(d.neededBy.join(', '))}</li>`).join('')}</ul></div>` : ''}
    ${failed.length ? `<div class="notice bad" data-inst-failed><b>Pas installés (rien ne sera copié pour eux)</b><ul>${failed.map((u) => `<li><b>${esc(u.label)}</b> (${esc(u.fileLabel ?? u.archiveName)}) : ${esc(u.error)}</li>`).join('')}</ul></div>` : ''}
    ${p.notInstalled.length ? `<div class="notice"><b>Pas dans cette installation</b><ul>${p.notInstalled.map((x) => `<li>${esc(x.label)} : ${esc(x.why)}</li>`).join('')}</ul></div>` : ''}
    <h3 class="sub">Dans l'ordre <span>outils d'abord, puis les mods, puis leurs parties</span></h3>
    <div class="cunits">${unitsHtml || '<p class="empty">Rien à copier.</p>'}</div>
    <h3 class="sub">Les garde-fous</h3>
    <ul class="nx-facts">
      <li>Chaque fichier du jeu remplacé est d'abord sauvegardé dans <code>${esc(memShown)}${isWin() ? '\\' : '/'}backups</code>.</li>
      <li>La liste de tout ce qui est écrit est gardée dans <code>${esc(memShown)}${isWin() ? '\\' : '/'}installs</code> : « Désinstaller » remet le jeu exactement comme avant.</li>
      <li>MEM n'écrit que dans le dossier du jeu et dans le sien, et n'efface jamais un fichier qu'il n'a pas copié.</li>
      <li>Une sauvegarde de partie modifiée par un mod n'est pas remise par la désinstallation.</li>
    </ul>`;
}

function showConfirm() {
  const p = prepared;
  const n = p.plan.units.length;
  ui.openModal('Confirmer l\'installation', confirmHtml(p),
    `<button class="btn" data-inst-cancel>Annuler</button>
     <button class="btn primary" data-inst-confirm ${n ? '' : 'disabled'}>Copier dans le jeu</button>`);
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
  ui.openModal('Installation', `${progressHtml('Copie dans le jeu…')}<p class="note">Ne ferme pas MEM pendant la copie.</p>`);
  const done = [];
  const failed = p.units.filter((u) => u.error).map((u) => ({ label: u.label, file: u.fileLabel ?? u.archiveName, why: u.error }));
  let stopped = null;
  try {
    roots = [p.gameDir, memDir()];
    if ((await gameRunning()) === true) throw new InstallError(TXT.gameRunning);
    await loadManifests();
    let seq = manifests.reduce((a, m) => Math.max(a, m.seq), 0);
    let i = 0;
    for (const u of p.plan.units) {
      progress(`Copie ${++i} sur ${p.plan.units.length} : ${u.label} (${u.ops.length} fichier${u.ops.length > 1 ? 's' : ''})…`);
      try {
        const rec = await installUnit(u, ++seq, p);
        manifests.push(rec);
        done.push({ label: u.label, kind: u.kind, key: u.key, file: u.fileLabel ?? u.archiveName, part: u.kind === 'mod' && String(u.category ?? '').toUpperCase() !== 'MAIN',
          files: u.ops.slice(0, 300).map((o) => ({ to: o.to, replaced: o.action !== 'new' })), count: u.ops.length, skipped: u.skipped?.length ?? 0 });
      } catch (e) {
        stopped = { label: u.label, why: userMsg(e, 'La copie a échoué.') };
        failed.push({ label: u.label, file: u.fileLabel ?? u.archiveName, why: `${stopped.why} Ce fichier a été remis comme avant.` });
        break;
      }
    }
  } catch (e) {
    stopped = { label: '', why: userMsg(e, 'L\'installation a échoué.') };
  }
  const rest = stopped ? p.plan.units.slice(done.length + (stopped.label ? 1 : 0)).map((u) => ({ label: u.label, kind: u.kind, why: 'pas installé : arrêt après une erreur' })) : [];
  await loadManifests().catch(() => {});
  const keysNow = new Set(installedKeys());
  const recap = {
    date: new Date().toISOString(), real: true, gameDir: p.gameDir, done, failed, stopped,
    notInstalled: [...p.notInstalled.map((x) => ({ label: x.label, kind: x.kind, why: x.why })), ...rest],
    deps: depsState(p.ctx, keysNow),
    choices: (p.ctx.choices ?? []).map((c) => ({ modName: c.modName, label: c.label, selected: c.options.filter((o) => o.selected).map((o) => o.label), isDefault: c.isDefault })),
    backups: done.reduce((a, d) => a + d.files.filter((f) => f.replaced).length, 0),
  };
  await cleanup();
  running = false;
  ui.journal('installation', `Installé dans le jeu : ${done.length} fichier${done.length > 1 ? 's' : ''} téléchargé${done.length > 1 ? 's' : ''}, ${done.reduce((a, d) => a + d.count, 0)} fichiers copiés${failed.length ? `, ${failed.length} en échec` : ''}.`);
  ui.onChanged(recap);
  ui.openModal('Récap de l\'installation', recapHtml(recap), '<button class="btn" data-close>Fermer</button>');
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
      ? { tone: 'warn', text: `${what} : désinstallé. Laissés tels quels car changés depuis (leur sauvegarde reste dans MEM) : ${kept.slice(0, 6).join(', ')}${kept.length > 6 ? '…' : ''}.` }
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
    <h2>Installé dans le jeu par MEM <span>${byKey.size}</span></h2>
    ${msg}
    ${!manifestsLoaded ? '<p class="faint">Lecture…</p>' : byKey.size ? `<ul class="inst-list">${rowsHtml}</ul>
      <div class="actions-group"><button class="btn small" data-inst-undo-all ${running ? 'disabled' : ''}>Tout annuler</button>
      <span class="faint">remet le jeu comme avant la première installation par MEM</span></div>` : '<p class="empty">Rien d\'installé par MEM pour l\'instant.</p>'}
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
  const tone = !li.done.length ? 'bad' : li.failed.length ? 'warn' : 'ok';
  return `<div class="notice ${tone === 'ok' ? '' : tone}"><b class="${tone}">${li.done.length ? `Installé : ${total} fichier${total > 1 ? 's' : ''} copié${total > 1 ? 's' : ''} dans le jeu${li.failed.length ? ' (une partie seulement : voir « En échec »)' : ''}.` : 'Rien n\'a été copié.'}</b>${li.backups ? ` ${li.backups} fichier${li.backups > 1 ? 's' : ''} du jeu remplacé${li.backups > 1 ? 's' : ''}, sauvegardé${li.backups > 1 ? 's' : ''} avant.` : ''}</div>
    <p class="note">Le ${esc(new Date(li.date).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }))} · dossier du jeu <code>${esc(showPath(li.gameDir))}</code></p>
    ${li.failed.length ? `<div class="notice bad"><b>En échec</b><ul>${li.failed.map((f) => `<li><b>${esc(f.label)}</b> (${esc(f.file)}) : ${esc(f.why)}</li>`).join('')}</ul></div>` : ''}
    <h3 class="sub">Copié où</h3>
    <div class="cunits">${done || '<p class="empty">Rien.</p>'}</div>
    <h3 class="sub">Dépendances</h3>
    <ol class="deplist">${deps || '<li class="empty">Aucun outil nécessaire.</li>'}</ol>
    ${li.notInstalled.length ? `<h3 class="sub">Pas installés</h3><ul class="inst">${li.notInstalled.map((x) => `<li><span class="iname">${esc(x.label)}</span><span class="${x.kind === 'mod' ? 'faint' : 'bad'}">${esc(x.why)}</span></li>`).join('')}</ul>` : ''}
    ${li.choices.length ? `<h3 class="sub">Tes choix</h3><ul class="recap-choices">${choices}</ul>` : ''}
    <p class="note">Pour revenir en arrière : Téléchargements, « Installé dans le jeu par MEM », bouton « Désinstaller » ou « Tout annuler ».</p>`;
}

// ---------------------------------------------------------------- branchement

export function initInstall(o) {
  ui = { ...ui, ...o };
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
      if (!confirm('Tout annuler ? MEM retire tout ce qu\'il a copié dans le jeu et remet les fichiers sauvegardés.')) return;
      uninstall([...manifests], 'Toutes les installations de MEM');
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target?.id === 'game-path') { e.preventDefault(); document.querySelector('[data-game-action="check"]')?.click(); }
  });
}
