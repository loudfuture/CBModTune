// Barre d'action (Installer / Jouer) : la partie PURE, testée par tests/sync.test.mjs. Aucun DOM, aucun disque.
// Voir docs/launcher.md, « Le bouton Installer et le bouton Jouer », et la spec §20 point 32.
//
// Idée : comparer ce que l'utilisateur a choisi dans CBModTune (les fichiers Nexus de chaque élément de la liste) avec ce
// qui est vraiment dans le jeu (manifestes de CBModTune). L'écart donne un nombre de changements, et ce nombre, à lui
// seul, décide des libellés : « Installer (N) », « Installer en + (N) », « Réinstaller (N) » ou « ✓ Installé »
// (en anglais : Install, Install more, Reinstall, Installed ; libellés traduits à chaque appel, site/js/i18n.js).

import { uninstallBlockers, relKey, normPath, catRank } from './install-core.js';
import { tr } from './i18n.js';

// Clés installées que la liste ne connaît pas mais qu'on garde : un mod ajouté par un lien nxm:// collé dans
// Téléchargements (hors de la liste de CBModTune). Il n'y a pas de case pour le « décocher » : on ne le retire que par
// « Désinstaller ». Il ne compte donc jamais comme un changement à faire.
export const LOOSE_PREFIX = 'nxm:';
const isLoose = (key) => String(key).startsWith(LOOSE_PREFIX);

const byKey = (list) => {
  const m = new Map();
  for (const x of list ?? []) { if (!m.has(x.key)) m.set(x.key, []); m.get(x.key).push(x); }
  return m;
};

// Écart entre les choix de CBModTune et le jeu.
// desired   : [{ key, files: number[] | null }] — files = identifiants Nexus des fichiers cochés de l'élément ;
//             null si la liste des fichiers n'est pas encore connue (alors l'élément compte pour un fichier : le
//             fichier principal, que CBModTune prendra par défaut).
// installed : [{ key, fileId: number | null, broken?: boolean }] — un par fichier installé (manifestes) ;
//             fileId null quand on ne connaît que l'élément (navigateur : profile.installed).
// Compte, élément par élément :
//   - pas dans le jeu → ses fichiers choisis (au moins 1) : ajouts ;
//   - dans le jeu mais plus choisi → ses fichiers installés : retraits ;
//   - des deux côtés → fichiers ajoutés et retirés ; un fichier remplacé par un autre (variante, voix, autre
//     version) compte UNE fois (« swap ») : c'est un seul choix changé par l'utilisateur, pas deux ;
//   - installation interrompue d'un fichier encore choisi → 1 (à refaire, donc à retirer puis remettre) ;
//   - « installé par toi » (self: true, l'utilisateur l'a installé lui-même, sans CBModTune) → 0 : CBModTune ne le
//     télécharge pas, ne l'installe pas et ne retire rien de lui (il ne prétend pas savoir ce qu'il y a dans le jeu).
// Rend { total, adds, removes, swaps, nothingInstalled }.
export function pendingChanges(desired, installed) {
  const inst = byKey(installed);
  const wanted = new Set();
  let adds = 0, removes = 0, swaps = 0;
  for (const d of desired ?? []) {
    if (wanted.has(d.key)) continue;
    wanted.add(d.key);
    if (d.self) continue;
    const have = inst.get(d.key);
    const files = Array.isArray(d.files) ? [...new Set(d.files)] : null;
    if (!have) { adds += Math.max(1, files?.length ?? 1); continue; }
    const broken = have.filter((h) => h.broken);
    const ok = have.filter((h) => !h.broken);
    if (files === null || have.some((h) => h.fileId === null || h.fileId === undefined)) {
      // On ne sait pas quels fichiers sont voulus (ou installés) : l'élément est là, c'est conforme,
      // sauf une installation interrompue, qui est à refaire.
      swaps += broken.length;
      continue;
    }
    const want = new Set(files);
    const got = new Set(ok.map((h) => h.fileId));
    let a = files.filter((f) => !got.has(f)).length;
    let r = [...got].filter((f) => !want.has(f)).length;
    for (const b of broken) {
      if (want.has(b.fileId) && !got.has(b.fileId)) { a--; swaps++; } else r++;
    }
    const s = Math.min(a, r);
    swaps += s; adds += a - s; removes += r - s;
  }
  for (const [key, have] of inst) if (!wanted.has(key) && !isLoose(key)) removes += have.length;
  return { total: adds + removes + swaps, adds, removes, swaps, nothingInstalled: !(installed ?? []).length };
}

// Ce que montre la barre, d'après l'écart et la situation.
// ctx : { loading (manifestes pas encore lus), busy (installation en cours), running (jeu ouvert : true / false /
//         null si on ne sait pas), blocking (nombre de problèmes bloquants), hasRecap (un récap à rouvrir) }
// Rend { install: { state, label, count, tone, disabled, title }, play: [{ id, label, tone, disabled, title }] }
//   state : 'install' | 'more' | 'reinstall' | 'done' | 'loading' | 'busy'
//   tone  : 'pending' (rose : il reste des changements) | 'done' (vert : le jeu suit tes choix) | 'busy'
//   play  : total > 0 → « Jouer sans les modifications » (raw, discret) puis « Installer puis Jouer » (after) ;
//           total = 0 → un seul « Jouer » (play, vert).
// Textes lus à chaque appel (la langue peut changer pendant l'exécution, site/js/i18n.js).
export const PLAY_TXT = {
  get running() { return tr('Le jeu est déjà ouvert.', 'The game is already running.'); },
  get blocking() { return tr('Règle d\'abord les problèmes en rouge.', 'Fix the problems in red first.'); },
  get busy() { return tr('Installation en cours.', 'Installation in progress.'); },
  get closeGame() { return tr('Ferme le jeu pour installer.', 'Close the game to install.'); },
};
const L = {
  get install() { return tr('Installer', 'Install'); },
  get more() { return tr('Installer en +', 'Install more'); },
  get reinstall() { return tr('Réinstaller', 'Reinstall'); },
  get done() { return tr('Installé', 'Installed'); },
  get busy() { return tr('Installation…', 'Installing…'); },
  get play() { return tr('Jouer', 'Play'); },
  get raw() { return tr('Jouer sans les modifications', 'Play without changes'); },
  get after() { return tr('Installer puis Jouer', 'Install then Play'); },
  get recap() { return tr('Revoir le récap de la dernière installation', 'See the summary of the last install'); },
};
export function actionState(changes, ctx = {}) {
  const total = changes?.total ?? 0;
  const running = ctx.running === true;
  const blocked = (ctx.blocking ?? 0) > 0;
  if (ctx.busy) {
    return {
      install: { state: 'busy', label: L.busy, count: null, tone: 'busy', disabled: true, title: PLAY_TXT.busy },
      play: total > 0
        ? [{ id: 'raw', label: L.raw, tone: 'quiet', disabled: true, title: PLAY_TXT.busy },
          { id: 'after', label: L.after, tone: 'normal', disabled: true, title: PLAY_TXT.busy }]
        : [{ id: 'play', label: L.play, tone: 'go', disabled: true, title: PLAY_TXT.busy }],
    };
  }
  if (ctx.loading) {
    return {
      install: { state: 'loading', label: L.install, count: null, tone: 'pending', disabled: true, title: '' },
      play: [{ id: 'play', label: L.play, tone: 'normal', disabled: true, title: '' }],
    };
  }
  if (total === 0) {
    return {
      install: { state: 'done', label: L.done, count: 0, tone: 'done', disabled: !ctx.hasRecap, title: ctx.hasRecap ? L.recap : '' },
      play: [{ id: 'play', label: L.play, tone: 'go', disabled: running, title: running ? PLAY_TXT.running : '' }],
    };
  }
  const state = changes.nothingInstalled ? 'install' : (changes.removes + changes.swaps > 0 ? 'reinstall' : 'more');
  const label = L[state];
  const installTitle = blocked ? PLAY_TXT.blocking : running ? PLAY_TXT.closeGame : '';
  return {
    install: { state, label, count: total, tone: 'pending', disabled: blocked || running, title: installTitle },
    play: [
      { id: 'raw', label: L.raw, tone: 'quiet', disabled: running, title: running ? PLAY_TXT.running : '' },
      { id: 'after', label: L.after, tone: 'normal', disabled: blocked || running, title: running ? PLAY_TXT.running : installTitle },
    ],
  };
}

// ---------------------------------------------------------------- ce que fait un clic sur Installer

// Quoi retirer et quoi ajouter pour que le jeu suive les choix.
// desired   : comme pendingChanges, plus categories : { fileId: 'MAIN' | 'OPTIONAL' | … } (catégorie Nexus).
// manifests : [{ seq, key, fileId, status, category?, files: [{ to }] }] (install.js, relus du disque).
// Rend { remove: [manifeste…] (du plus récent au plus ancien), add: [{ key, fileId|null, reinstall? }], reinstall: [seq] }
//   - retiré : fichier plus choisi, élément plus choisi, installation interrompue ;
//   - ajouté : fichier choisi pas encore installé (fileId null : élément dont on ne connaît pas encore les fichiers) ;
//   - « réinstallé » (retiré puis remis, sans compter comme un changement) :
//       · un fichier gardé qu'un autre mod, installé APRÈS lui, n'écrase plus : impossible de retirer un manifeste
//         dont un plus récent a remplacé des fichiers (uninstallBlockers) ; le plus récent est retiré puis remis ;
//       · une partie d'un mod (optionnel, correctif) quand son fichier principal change : la partie doit passer
//         après le principal (installOrder), elle est donc remise après lui.
export function syncPlan(desired, manifests) {
  const want = new Map();
  const cats = new Map();
  const self = new Set(); // « installé par toi » : ni ajouté, ni retiré
  for (const d of desired ?? []) {
    if (want.has(d.key)) continue;
    if (d.self) self.add(d.key);
    want.set(d.key, Array.isArray(d.files) ? [...new Set(d.files)] : null);
    cats.set(d.key, d.categories ?? {});
  }
  const all = [...(manifests ?? [])];
  const removeSeqs = new Set();
  for (const m of all) {
    if ((isLoose(m.key) && !want.has(m.key)) || self.has(m.key)) continue;
    const files = want.get(m.key);
    if (!want.has(m.key) || m.status !== 'installé' || (files !== null && files !== undefined && !files.includes(m.fileId))) removeSeqs.add(m.seq);
  }
  // Fichiers à ajouter (avant les réinstallations).
  const keptIds = new Map(); // key → Set(fileId) installés et gardés
  for (const m of all) if (!removeSeqs.has(m.seq)) { if (!keptIds.has(m.key)) keptIds.set(m.key, new Set()); keptIds.get(m.key).add(m.fileId); }
  const add = [];
  for (const [key, files] of want) {
    if (self.has(key)) continue;
    const kept = keptIds.get(key);
    if (files === null) { if (!all.some((m) => m.key === key && !removeSeqs.has(m.seq))) add.push({ key, fileId: null }); continue; }
    for (const f of files) if (!kept?.has(f)) add.push({ key, fileId: f });
  }
  const reinstall = new Set();
  // Une partie gardée passe après un fichier ajouté du même élément s'il est de rang inférieur (principal avant parties).
  const addRank = new Map();
  for (const a of add) {
    const r = a.fileId === null ? 0 : catRank(cats.get(a.key)?.[a.fileId]);
    addRank.set(a.key, Math.min(addRank.get(a.key) ?? 99, r));
  }
  for (const m of all) {
    if (removeSeqs.has(m.seq) || !addRank.has(m.key)) continue;
    if (catRank(m.category) > addRank.get(m.key)) { removeSeqs.add(m.seq); reinstall.add(m.seq); }
  }
  // Fermeture : un manifeste gardé, plus récent, qui a écrit par-dessus un manifeste retiré, est retiré puis remis.
  for (let guard = 0; guard < all.length + 1; guard++) {
    const blockers = uninstallBlockers(all, all.filter((m) => removeSeqs.has(m.seq)));
    if (!blockers.length) break;
    for (const b of blockers) { removeSeqs.add(b.seq); reinstall.add(b.seq); }
  }
  for (const m of all) if (reinstall.has(m.seq)) add.push({ key: m.key, fileId: m.fileId, reinstall: true });
  return {
    remove: all.filter((m) => removeSeqs.has(m.seq)).sort((a, b) => b.seq - a.seq),
    add,
    reinstall: [...reinstall],
  };
}

// Après la préparation : certains fichiers à remettre n'ont pas pu être préparés (archive disparue, abîmée…).
// On ne retire alors pas leur manifeste (sinon ils disparaîtraient du jeu), ni aucun manifeste plus ancien
// qu'ils ont écrasé (sinon l'état ne serait plus exact). Rend la liste des manifestes à retirer pour de vrai,
// et ceux qu'on a dû garder.
export function keepFailedReinstalls(manifests, remove, failedSeqs) {
  const keep = new Set(failedSeqs ?? []);
  let rem = (remove ?? []).filter((m) => !keep.has(m.seq));
  for (let changed = true; changed;) {
    changed = false;
    const kept = (manifests ?? []).filter((m) => !rem.some((r) => r.seq === m.seq));
    for (const m of rem) {
      const mine = new Set(m.files.map((f) => relKey(f.to)));
      if (kept.some((o) => o.seq > m.seq && o.files.some((f) => mine.has(relKey(f.to))))) {
        rem = rem.filter((x) => x.seq !== m.seq); keep.add(m.seq); changed = true; break;
      }
    }
  }
  return { remove: rem, kept: (remove ?? []).filter((m) => keep.has(m.seq)) };
}

// ---------------------------------------------------------------- Jouer

// Le jeu se lance par os.spawnProcess avec le chemin de l'exe, reconstruit ici depuis le dossier du jeu vérifié
// (jamais une chaîne venue d'ailleurs). Neutralino n'autorise que les programmes de commandAllowList ; il compare
// le PREMIER mot de la commande à des motifs (« * » permis) : le motif « *\bin\x64\Cyberpunk2077.exe » ne laisse
// lancer qu'un fichier qui s'appelle Cyberpunk2077.exe dans un dossier bin\x64. Sous Windows, Neutralino passe la
// commande à « cmd.exe /c "…" » : le chemin, entre guillemets, ne doit contenir aucun caractère que cmd.exe
// interprète (% ! ^ " & < > |) ; sinon CBModTune refuse et le dit. Rend { command, cwd } ou { error }.
export const PLAY_EXE_REL = 'bin/x64/Cyberpunk2077.exe';
const SAFE_GAME_DIR = /^[\p{L}\p{N} ._()+,'\-[\]~#@{}=;/:]+$/u;
export function playCommand(os, gameDir) {
  const g = normPath(gameDir);
  if (!g || !(/^[A-Za-z]:\//.test(g) || g.startsWith('/'))) return { error: 'dossier' };
  if (!SAFE_GAME_DIR.test(g) || /[%!^"&<>|`$]/.test(g) || g.slice(2).includes(':')) return { error: 'caractere' };
  if (os === 'Windows') {
    if (!/^[A-Za-z]:\//.test(g)) return { error: 'dossier' };
    const win = g.replace(/\//g, '\\').replace(/\\$/, '');
    return { command: `"${win}\\bin\\x64\\Cyberpunk2077.exe"`, cwd: `${win}\\bin\\x64` };
  }
  if (!g.startsWith('/')) return { error: 'dossier' };
  const base = g === '/' ? '' : g;
  return { command: `"${base}/bin/x64/Cyberpunk2077.exe"`, cwd: `${base}/bin/x64` };
}
