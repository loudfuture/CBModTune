// Barre d'action : écart entre les choix de CBModTune et le jeu, libellés, plan d'un clic sur Installer, commande Jouer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pendingChanges, actionState, syncPlan, keepFailedReinstalls, playCommand, PLAY_TXT } from '../site/js/sync-core.js';
import { pickMainFile, defaultFileChoice, reapplyHints } from '../site/js/nexus.js';
import { useLang } from '../site/js/i18n.js';

// Les libellés vérifiés ci-dessous sont en français ; l'anglais (langue par défaut) a son test plus bas.
useLang('fr');

const inst = (key, fileId, extra = {}) => ({ key, fileId, ...extra });

// ---------------------------------------------------------------- pendingChanges

test('pendingChanges : rien de choisi, rien d\'installé → 0', () => {
  assert.deepEqual(pendingChanges([], []), { total: 0, adds: 0, removes: 0, swaps: 0, nothingInstalled: true });
});

test('pendingChanges : élément absent du jeu → ses fichiers choisis, au moins 1', () => {
  const c = pendingChanges([{ key: 'a', files: [1, 2] }, { key: 'b', files: null }, { key: 'c', files: [] }], []);
  assert.equal(c.adds, 4, 'a : 2 fichiers, b : liste inconnue = 1, c : aucun fichier coché = 1');
  assert.equal(c.total, 4);
  assert.equal(c.nothingInstalled, true);
});

test('pendingChanges : élément installé mais plus choisi → ses fichiers installés', () => {
  const c = pendingChanges([], [inst('a', 1), inst('a', 2), inst('fw:x', 9)]);
  assert.deepEqual(c, { total: 3, adds: 0, removes: 3, swaps: 0, nothingInstalled: false });
});

test('pendingChanges : tout est conforme → 0', () => {
  const c = pendingChanges([{ key: 'a', files: [1, 2] }, { key: 'fw:x', files: [9] }], [inst('a', 2), inst('a', 1), inst('fw:x', 9)]);
  assert.equal(c.total, 0);
  assert.equal(c.nothingInstalled, false);
});

test('pendingChanges : une partie ajoutée → 1 ajout ; une partie retirée → 1 retrait', () => {
  assert.deepEqual(pendingChanges([{ key: 'a', files: [1, 2] }], [inst('a', 1)]), { total: 1, adds: 1, removes: 0, swaps: 0, nothingInstalled: false });
  assert.deepEqual(pendingChanges([{ key: 'a', files: [1] }], [inst('a', 1), inst('a', 2)]), { total: 1, adds: 0, removes: 1, swaps: 0, nothingInstalled: false });
});

test('pendingChanges : une variante changée (un fichier remplacé par un autre) compte UNE fois', () => {
  const c = pendingChanges([{ key: 'a', files: [1, 3] }], [inst('a', 1), inst('a', 2)]);
  assert.deepEqual(c, { total: 1, adds: 0, removes: 0, swaps: 1, nothingInstalled: false });
  // deux remplacements et un ajout en plus
  const d = pendingChanges([{ key: 'a', files: [5, 6, 7] }], [inst('a', 1), inst('a', 2)]);
  assert.deepEqual(d, { total: 3, adds: 1, removes: 0, swaps: 2, nothingInstalled: false });
});

test('pendingChanges : liste des fichiers pas encore connue, élément installé → conforme', () => {
  assert.equal(pendingChanges([{ key: 'a', files: null }], [inst('a', 4)]).total, 0);
  // navigateur : on ne connaît que l'élément installé (profile.installed)
  assert.equal(pendingChanges([{ key: 'a', files: [1, 2] }], [inst('a', null)]).total, 0);
  assert.equal(pendingChanges([{ key: 'b', files: [1] }], [inst('a', null)]).total, 2, 'b à ajouter, a à retirer');
});

test('pendingChanges : installation interrompue → à refaire (1), ou à retirer si plus choisie', () => {
  assert.deepEqual(pendingChanges([{ key: 'a', files: [1] }], [inst('a', 1, { broken: true })]), { total: 1, adds: 0, removes: 0, swaps: 1, nothingInstalled: false });
  assert.deepEqual(pendingChanges([{ key: 'a', files: [2] }], [inst('a', 1, { broken: true })]), { total: 1, adds: 0, removes: 0, swaps: 1, nothingInstalled: false });
  assert.deepEqual(pendingChanges([{ key: 'a', files: null }], [inst('a', 1, { broken: true })]).swaps, 1);
  assert.deepEqual(pendingChanges([], [inst('a', 1, { broken: true })]).removes, 1);
});

test('pendingChanges : un mod ajouté par un lien nxm:// collé n\'est jamais compté à retirer', () => {
  assert.equal(pendingChanges([], [inst('nxm:123', 5)]).total, 0);
  assert.equal(pendingChanges([{ key: 'nxm:123', files: [5, 6] }], [inst('nxm:123', 5)]).total, 1);
});

test('pendingChanges : doublons ignorés', () => {
  assert.equal(pendingChanges([{ key: 'a', files: [1, 1] }, { key: 'a', files: [7] }], [inst('a', 1)]).total, 0);
});

// ---------------------------------------------------------------- actionState

const ch = (o) => ({ total: 0, adds: 0, removes: 0, swaps: 0, nothingInstalled: false, ...o });

test('actionState : rien d\'installé → « Installer (N) », rose, et les deux façons de jouer', () => {
  const s = actionState(ch({ total: 5, adds: 5, nothingInstalled: true }));
  assert.deepEqual([s.install.state, s.install.label, s.install.count, s.install.tone, s.install.disabled], ['install', 'Installer', 5, 'pending', false]);
  assert.deepEqual(s.play.map((p) => [p.id, p.label, p.tone]), [['raw', 'Jouer sans les modifications', 'quiet'], ['after', 'Installer puis Jouer', 'normal']]);
});

test('actionState : déjà quelque chose et seulement des ajouts → « Installer en + (N) »', () => {
  const s = actionState(ch({ total: 2, adds: 2 }));
  assert.deepEqual([s.install.state, s.install.label, s.install.count], ['more', 'Installer en +', 2]);
});

test('actionState : un retrait ou un remplacement → « Réinstaller (N) »', () => {
  assert.equal(actionState(ch({ total: 3, adds: 2, removes: 1 })).install.label, 'Réinstaller');
  assert.equal(actionState(ch({ total: 1, swaps: 1 })).install.label, 'Réinstaller');
  assert.equal(actionState(ch({ total: 1, removes: 1 })).install.state, 'reinstall');
});

test('actionState : conforme → « ✓ Installé » calme et vert, un seul « Jouer » vert', () => {
  const s = actionState(ch({ total: 0 }), { hasRecap: true });
  assert.deepEqual([s.install.state, s.install.label, s.install.tone, s.install.disabled], ['done', 'Installé', 'done', false]);
  assert.deepEqual(s.play.map((p) => [p.id, p.label, p.tone, p.disabled]), [['play', 'Jouer', 'go', false]]);
  assert.equal(actionState(ch({ total: 0 }), {}).install.disabled, true, 'sans récap, rien à rouvrir');
});

test('actionState : jeu déjà ouvert → Jouer grisé avec une info-bulle ; Installer aussi', () => {
  const done = actionState(ch({ total: 0 }), { running: true });
  assert.equal(done.play[0].disabled, true);
  assert.equal(done.play[0].title, PLAY_TXT.running);
  const todo = actionState(ch({ total: 1, adds: 1 }), { running: true });
  assert.ok(todo.play.every((p) => p.disabled && p.title === PLAY_TXT.running));
  assert.equal(todo.install.disabled, true);
  assert.equal(actionState(ch({ total: 0 }), { running: null }).play[0].disabled, false, 'on ne sait pas : pas grisé');
});

test('actionState : problèmes bloquants → Installer et Installer puis Jouer grisés, Jouer sans les modifications reste', () => {
  const s = actionState(ch({ total: 2, adds: 2 }), { blocking: 1 });
  assert.equal(s.install.disabled, true);
  assert.equal(s.install.title, PLAY_TXT.blocking);
  assert.equal(s.play.find((p) => p.id === 'after').disabled, true);
  assert.equal(s.play.find((p) => p.id === 'raw').disabled, false);
});

test('actionState : installation en cours, ou manifestes pas encore lus → tout grisé', () => {
  const b = actionState(ch({ total: 2, adds: 2 }), { busy: true });
  assert.equal(b.install.state, 'busy');
  assert.ok(b.install.disabled && b.play.every((p) => p.disabled));
  const l = actionState(ch({ total: 2, adds: 2 }), { loading: true });
  assert.equal(l.install.state, 'loading');
  assert.equal(l.install.count, null);
  assert.ok(l.install.disabled && l.play.every((p) => p.disabled));
});

test('actionState en anglais : Install / Install more / Reinstall / Installed, Play, infobulles', () => {
  useLang('en');
  try {
    const first = actionState(ch({ total: 5, adds: 5, nothingInstalled: true }));
    assert.equal(first.install.label, 'Install');
    assert.deepEqual(first.play.map((p) => p.label), ['Play without changes', 'Install then Play']);
    assert.equal(actionState(ch({ total: 2, adds: 2 })).install.label, 'Install more');
    assert.equal(actionState(ch({ total: 1, swaps: 1 })).install.label, 'Reinstall');
    const done = actionState(ch({ total: 0 }), { hasRecap: true });
    assert.equal(done.install.label, 'Installed');
    assert.equal(done.install.title, 'See the summary of the last install');
    assert.deepEqual(done.play.map((p) => p.label), ['Play']);
    assert.equal(actionState(ch({ total: 0 }), { running: true }).play[0].title, 'The game is already running.');
    assert.equal(actionState(ch({ total: 2, adds: 2 }), { blocking: 1 }).install.title, 'Fix the problems in red first.');
    assert.equal(actionState(ch({ total: 2, adds: 2 }), { running: true }).install.title, 'Close the game to install.');
    const busy = actionState(ch({ total: 2, adds: 2 }), { busy: true });
    assert.equal(busy.install.label, 'Installing…');
    assert.equal(busy.install.title, 'Installation in progress.');
    assert.equal(actionState(ch({ total: 2, adds: 2 }), { loading: true }).install.label, 'Install');
    assert.equal(PLAY_TXT.running, 'The game is already running.');
    // La langue se lit à chaque appel, pas au chargement du module.
    useLang('fr');
    assert.equal(PLAY_TXT.running, 'Le jeu est déjà ouvert.');
    assert.equal(actionState(ch({ total: 0 })).install.label, 'Installé');
  } finally { useLang('fr'); }
});

// ---------------------------------------------------------------- syncPlan

const man = (seq, key, fileId, files, extra = {}) => ({ seq, key, fileId, status: 'installé', files: files.map((to) => ({ to })), ...extra });

test('syncPlan : ajouts, retraits, liste inconnue', () => {
  const ms = [man(1, 'a', 1, ['archive/pc/mod/a.archive']), man(2, 'old', 7, ['archive/pc/mod/o.archive'])];
  const p = syncPlan([{ key: 'a', files: [1, 2] }, { key: 'b', files: null }], ms);
  assert.deepEqual(p.remove.map((m) => m.seq), [2]);
  assert.deepEqual(p.add, [{ key: 'a', fileId: 2 }, { key: 'b', fileId: null }]);
  assert.deepEqual(p.reinstall, []);
});

test('syncPlan : rien à faire quand tout est conforme ; liste inconnue d\'un élément installé = gardé', () => {
  const ms = [man(1, 'a', 1, ['x/a'])];
  assert.deepEqual(syncPlan([{ key: 'a', files: [1] }], ms), { remove: [], add: [], reinstall: [] });
  assert.deepEqual(syncPlan([{ key: 'a', files: null }], ms), { remove: [], add: [], reinstall: [] });
});

test('syncPlan : installation interrompue → retirée puis remise si encore choisie', () => {
  const p = syncPlan([{ key: 'a', files: [1] }], [man(1, 'a', 1, ['x/a'], { status: 'en cours' })]);
  assert.deepEqual(p.remove.map((m) => m.seq), [1]);
  assert.deepEqual(p.add, [{ key: 'a', fileId: 1 }]);
});

test('syncPlan : un mod plus récent qui a écrasé un fichier du mod retiré est retiré puis remis', () => {
  const ms = [man(1, 'alive', 10, ['archive/pc/mod/shared.archive', 'archive/pc/mod/alive.archive']), man(2, 'gangers', 20, ['archive/pc/mod/shared.archive']), man(3, 'autre', 30, ['r6/x'])];
  const p = syncPlan([{ key: 'gangers', files: [20] }, { key: 'autre', files: [30] }], ms);
  assert.deepEqual(p.remove.map((m) => m.seq), [2, 1], 'du plus récent au plus ancien');
  assert.deepEqual(p.reinstall, [2]);
  assert.deepEqual(p.add, [{ key: 'gangers', fileId: 20, reinstall: true }]);
});

test('syncPlan : le fichier principal change → les parties gardées sont remises après lui', () => {
  const ms = [man(1, 'a', 1, ['x/main'], { category: 'MAIN' }), man(2, 'a', 3, ['x/opt'], { category: 'OPTIONAL' })];
  const p = syncPlan([{ key: 'a', files: [2, 3], categories: { 2: 'MAIN', 3: 'OPTIONAL' } }], ms);
  assert.deepEqual(p.remove.map((m) => m.seq).sort(), [1, 2]);
  assert.deepEqual(p.add, [{ key: 'a', fileId: 2 }, { key: 'a', fileId: 3, reinstall: true }]);
  // une partie ajoutée ne fait rien remettre
  const q = syncPlan([{ key: 'a', files: [1, 3, 4], categories: { 4: 'OPTIONAL' } }], ms);
  assert.deepEqual(q.remove, []);
  assert.deepEqual(q.add, [{ key: 'a', fileId: 4 }]);
});

test('pendingChanges : un élément « installé par toi » (self) ne compte jamais, ni à ajouter ni à retirer', () => {
  assert.deepEqual(pendingChanges([{ key: 'a', files: [1, 2], self: true }, { key: 'b', files: null, self: true }], []),
    { total: 0, adds: 0, removes: 0, swaps: 0, nothingInstalled: true });
  assert.equal(pendingChanges([{ key: 'a', files: [3], self: true }], [inst('a', 1)]).total, 0, 'un ancien fichier installé par CBModTune n\'est pas retiré');
  assert.equal(pendingChanges([{ key: 'a', files: [1], self: true }, { key: 'c', files: [5] }], []).total, 1, 'les autres comptent');
});

test('syncPlan : un élément « installé par toi » n\'est ni téléchargé, ni installé, ni retiré', () => {
  const ms = [man(1, 'a', 1, ['x/a'])];
  assert.deepEqual(syncPlan([{ key: 'b', files: [2], self: true }], []), { remove: [], add: [], reinstall: [] });
  assert.deepEqual(syncPlan([{ key: 'b', files: null, self: true }], []), { remove: [], add: [], reinstall: [] });
  assert.deepEqual(syncPlan([{ key: 'a', files: [3], self: true }], ms), { remove: [], add: [], reinstall: [] });
});

test('syncPlan : un mod ajouté par un lien nxm:// n\'est pas retiré', () => {
  assert.deepEqual(syncPlan([], [man(1, 'nxm:5', 50, ['x'])]).remove, []);
});

test('keepFailedReinstalls : un fichier à remettre qui n\'a pas pu être préparé reste, et protège ce qu\'il a écrasé', () => {
  const ms = [man(1, 'alive', 10, ['s', 'a']), man(2, 'gangers', 20, ['s']), man(3, 'autre', 30, ['r'])];
  const remove = [ms[1], ms[0], ms[2]];
  const r = keepFailedReinstalls(ms, remove, [2]);
  assert.deepEqual(r.remove.map((m) => m.seq), [3]);
  assert.deepEqual(r.kept.map((m) => m.seq).sort(), [1, 2]);
  assert.deepEqual(keepFailedReinstalls(ms, remove, []).remove.map((m) => m.seq), [2, 1, 3]);
});

// ---------------------------------------------------------------- Jouer

test('playCommand : chemin reconstruit depuis le dossier du jeu, Windows et Linux', () => {
  assert.deepEqual(playCommand('Windows', 'D:/Jeux/Cyberpunk 2077'), { command: '"D:\\Jeux\\Cyberpunk 2077\\bin\\x64\\Cyberpunk2077.exe"', cwd: 'D:\\Jeux\\Cyberpunk 2077\\bin\\x64' });
  assert.deepEqual(playCommand('Windows', 'C:\\GOG Games\\Cyberpunk 2077\\'), { command: '"C:\\GOG Games\\Cyberpunk 2077\\bin\\x64\\Cyberpunk2077.exe"', cwd: 'C:\\GOG Games\\Cyberpunk 2077\\bin\\x64' });
  assert.deepEqual(playCommand('Linux', '/home/v/jeu'), { command: '"/home/v/jeu/bin/x64/Cyberpunk2077.exe"', cwd: '/home/v/jeu/bin/x64' });
  assert.ok(playCommand('Windows', 'E:/Jeux (x86)/Épique, l\'édition [GOG]').command.endsWith('\\bin\\x64\\Cyberpunk2077.exe"'), 'accents, parenthèses, virgule, apostrophe, crochets acceptés');
});

test('playCommand : refuse ce que cmd.exe ou sh interpréteraient, et les chemins douteux', () => {
  for (const bad of ['C:/Jeux/100%/CP', 'C:/a&b', 'C:/a^b', 'C:/a!b', 'C:/a"b', 'C:/a|b', 'C:/a<b', '/home/$HOME/x', '/home/`id`/x', 'C:/a:b'])
    assert.equal(playCommand('Windows', bad).error ?? playCommand('Linux', bad).error, 'caractere', bad);
  for (const bad of ['', null, 'Jeux/CP', 'C:/a/../b'])
    assert.equal(playCommand('Windows', bad).error, 'dossier', String(bad));
  assert.equal(playCommand('Windows', '/home/v/jeu').error, 'dossier', 'un chemin Linux sous Windows');
  assert.equal(playCommand('Linux', 'C:/Jeux').error, 'dossier', 'un chemin Windows sous Linux');
});

// ---------------------------------------------------------------- fichiers cochés par les choix

const F = [
  { file_id: 1, category_id: 1, category_name: 'MAIN', name: 'Nova LUT Balanced', uploaded_timestamp: 10 },
  { file_id: 2, category_id: 1, category_name: 'MAIN', name: 'Nova LUT Ultra', uploaded_timestamp: 20 },
  { file_id: 3, category_id: 3, category_name: 'OPTIONAL', name: 'Pocket voices', uploaded_timestamp: 5 },
  { file_id: 4, category_id: 3, category_name: 'OPTIONAL', name: 'Omni Voices', uploaded_timestamp: 6 },
];

test('pickMainFile : avec plusieurs fichiers principaux, celui de la variante choisie', () => {
  assert.equal(pickMainFile(F).file_id, 2, 'sans choix : le plus récent');
  assert.equal(pickMainFile(F, ['Balanced']).file_id, 1);
  assert.equal(pickMainFile(F, ['Rien de tel']).file_id, 2);
  assert.deepEqual([...defaultFileChoice(F, ['Balanced', 'Pocket'])].sort(), [1, 3]);
});

test('reapplyHints : changer de choix décoche les fichiers de l\'ancien, coche ceux du nouveau, garde le reste', () => {
  const checked = new Set([2, 3]); // défaut avec Pocket
  assert.deepEqual([...reapplyHints(F, checked, ['Pocket'], ['Omni Voices'])].sort(), [2, 4]);
  // l'utilisateur avait aussi coché Omni lui-même : il reste coché
  assert.deepEqual([...reapplyHints(F, new Set([2, 3, 4]), ['Pocket'], ['Omni Voices'])].sort(), [2, 4]);
  // variante : Ultra → Balanced change le fichier principal
  assert.deepEqual([...reapplyHints(F, new Set([2]), ['Ultra'], ['Balanced'])], [1]);
  // même choix : rien ne bouge
  assert.deepEqual([...reapplyHints(F, new Set([3]), ['Pocket'], ['Pocket'])], [3]);
});
