// Installation réelle, partie pure (site/js/install-core.js) : racine d'archive, ordre, plan de copie,
// manifeste, désinstallation exacte, commandes lancées ; et choix des fichiers (site/js/nexus.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normPath, isInside, joinPath, safeRelPath, relativeTo, detectLayout, installOrder, planCopies, dirsToCreate,
  newManifest, readManifest, sameStats, uninstallPlan, uninstallBlockers, extractCommand, extractOk,
  gameRunningCommand, parseGameRunning, stamp, manifestName, backupRel, relKey,
} from '../site/js/install-core.js';
import { guide } from '../site/js/files-core.js';
import { useLang } from '../site/js/i18n.js';

// Les attentes ci-dessous sont en français (langue au choix) ; l'anglais (langue par défaut) a son test à la fin.
useLang('fr');

test('chemins : normalisés, jamais de « .. », dedans ou dehors (casse ignorée sous Windows)', () => {
  assert.equal(normPath('C:\\GOG Games\\Cyberpunk 2077\\'), 'C:/GOG Games/Cyberpunk 2077');
  assert.equal(normPath('/home/v/./mem//x'), '/home/v/mem/x');
  assert.equal(normPath('C:/a/../b'), null);
  assert.equal(normPath(''), null);
  assert.equal(isInside('C:/Games/CP/archive/pc/mod/a.archive', 'C:/Games/CP'), true);
  assert.equal(isInside('C:/Games/CP', 'C:/Games/CP'), true);
  assert.equal(isInside('C:/Games/CP2/x', 'C:/Games/CP'), false, 'un dossier voisin au nom proche est dehors');
  assert.equal(isInside('c:/games/cp/x', 'C:/Games/CP'), false);
  assert.equal(isInside('c:/games/cp/x', 'C:/Games/CP', true), true);
  assert.equal(isInside('C:/Games/CP/../Windows/x', 'C:/Games/CP'), false);
  assert.equal(joinPath('C:/Games/CP', 'r6/scripts/a.reds'), 'C:/Games/CP/r6/scripts/a.reds');
  assert.equal(joinPath('C:/Games/CP', '../x'), null);
  assert.equal(relativeTo('/m/staging/1/A/archive/x', '/m/staging/1'), 'A/archive/x');
  assert.equal(relativeTo('/m/other', '/m/staging/1'), null);
});

test('chemin relatif sûr : refuse absolu, lecteur, « .. », « : », noms réservés', () => {
  assert.equal(safeRelPath('A\\archive\\pc\\mod\\x.archive'), 'A/archive/pc/mod/x.archive');
  for (const bad of ['/etc/passwd', 'C:/x', '../x', 'a/../../x', 'a/b:c', 'a/CON', 'a/nul.txt', 'a/b./c', 'a/b /c', 'x\u0001', ''])
    assert.equal(safeRelPath(bad), null, bad);
});

test('racine d\'archive : dossiers connus au premier niveau, dans un sous-dossier, lisez-moi laissés de côté', () => {
  const a = detectLayout(['archive/pc/mod/a.archive', 'r6/scripts/A/a.reds', 'readme.txt']);
  assert.equal(a.ok, true);
  assert.equal(a.kind, 'root');
  assert.equal(a.prefix, '');
  assert.deepEqual(a.files.map((f) => f.to), ['archive/pc/mod/a.archive', 'r6/scripts/A/a.reds']);
  assert.deepEqual(a.skipped, ['readme.txt']);

  const b = detectLayout(['Mon Mod 1.2/bin/x64/plugins/cyber_engine_tweaks/mods/M/init.lua', 'Mon Mod 1.2/red4ext/plugins/M/M.dll', 'Mon Mod 1.2/LISEZMOI.md', '__MACOSX/._x']);
  assert.equal(b.ok, true);
  assert.equal(b.prefix, 'Mon Mod 1.2');
  assert.deepEqual(b.files, [
    { from: 'Mon Mod 1.2/bin/x64/plugins/cyber_engine_tweaks/mods/M/init.lua', to: 'bin/x64/plugins/cyber_engine_tweaks/mods/M/init.lua' },
    { from: 'Mon Mod 1.2/red4ext/plugins/M/M.dll', to: 'red4ext/plugins/M/M.dll' },
  ]);
  assert.deepEqual(b.skipped, ['Mon Mod 1.2/LISEZMOI.md'], '__MACOSX ignoré');

  // casse : « Archive » est reconnu, la casse du chemin est gardée
  assert.equal(detectLayout(['Archive/PC/Mod/x.archive']).files[0].to, 'Archive/PC/Mod/x.archive');
  // un dossier « mods » plus profond dans r6 ne change pas la racine
  assert.equal(detectLayout(['r6/scripts/mods/x.reds']).prefix, '');
});

test('racine d\'archive : fichiers .archive seuls → archive/pc/mod ; variantes, FOMOD, inconnu, dangereux → rien', () => {
  const a = detectLayout(['MonMod/MonMod.archive', 'MonMod/MonMod.archive.xl', 'MonMod/preview.png']);
  assert.equal(a.ok, true);
  assert.equal(a.kind, 'archive');
  assert.deepEqual(a.files.map((f) => f.to), ['archive/pc/mod/MonMod.archive', 'archive/pc/mod/MonMod.archive.xl']);
  assert.deepEqual(a.skipped, ['MonMod/preview.png']);

  const v = detectLayout(['Version A/archive/pc/mod/a.archive', 'Version B/archive/pc/mod/b.archive']);
  assert.equal(v.ok, false);
  assert.equal(v.reason, 'ambiguous');
  assert.match(v.message, /Version A, Version B/);
  assert.equal(detectLayout(['A/x.archive', 'B/y.archive']).reason, 'ambiguous');
  assert.equal(detectLayout(['fomod/ModuleConfig.xml', 'Option1/archive/pc/mod/a.archive']).reason, 'fomod');
  assert.equal(detectLayout(['readme.txt', 'image.png']).reason, 'unknown');
  assert.equal(detectLayout(['../../Windows/evil.dll']).reason, 'unsafe');
  assert.equal(detectLayout(['__MACOSX/x']).reason, 'empty');
  assert.match(detectLayout(['x.txt']).message, /Rien n'est copié/);
});

test('ordre : outils d\'abord, puis les fichiers principaux des mods, puis leurs parties', () => {
  const u = (id, kind, order, category) => ({ id, kind, order, category });
  const sorted = installOrder([u('opt', 'mod', 2, 'OPTIONAL'), u('modB', 'mod', 3, 'MAIN'), u('cet', 'framework', 0, 'MAIN'),
    u('modA', 'mod', 2, 'MAIN'), u('red', 'framework', 1, 'MAIN'), u('patchB', 'mod', 3, 'MISCELLANEOUS')]);
  assert.deepEqual(sorted.map((x) => x.id), ['cet', 'red', 'modA', 'modB', 'opt', 'patchB']);
});

test('plan de copie : nouveau, remplace le jeu, remplace MEM, remplace un fichier de la même installation', () => {
  const plan = planCopies([
    { id: 1, label: 'Outil', files: [{ from: 'a', to: 'bin/x64/version.dll' }, { from: 'b', to: 'r6/x.reds' }] },
    { id: 2, label: 'Mod', files: [{ from: 'c', to: 'R6/X.reds' }, { from: 'd', to: 'archive/pc/mod/m.archive' }, { from: 'e', to: 'engine/config/a.ini' }] },
  ], new Set(['bin/x64/version.dll', 'engine/config/a.ini']), new Map([['archive/pc/mod/m.archive', 'Ancien mod']]));
  assert.deepEqual(plan.units[0].ops.map((o) => o.action), ['replace-game', 'new']);
  assert.deepEqual(plan.units[1].ops.map((o) => [o.action, o.by]), [['replace-run', 'Outil'], ['replace-mem', 'Ancien mod'], ['replace-game', undefined]]);
  assert.equal(plan.replaced, 4);
  assert.equal(plan.total, 5);
});

test('dossiers à créer : seulement ceux qui manquent, du moins profond au plus profond', () => {
  const have = new Set(['bin', 'bin/x64', 'archive', 'archive/pc']);
  const d = dirsToCreate(['bin/x64/plugins/cet/a.lua', 'archive/pc/mod/a.archive', 'archive/pc/mod/b.archive'], (x) => have.has(x));
  assert.deepEqual(d, ['bin/x64/plugins', 'archive/pc/mod', 'bin/x64/plugins/cet']);
});

const unit = { key: 'nexus:cyberpunk2077:1', kind: 'mod', label: 'Mod 1', nexusId: 1, fileId: 11, fileLabel: 'Principal', archiveName: 'Mod-1.zip', layout: { kind: 'root', prefix: '' } };

test('manifeste : écrit avant la copie, sauvegardes prévues pour les fichiers remplacés, relu prudemment', () => {
  const ops = [{ to: 'r6/x.reds' }, { to: 'bin/x64/version.dll' }];
  const m = newManifest({ seq: 3, run: '2026-12-18_10-00-00', date: '2026-12-18T10:00:00.000Z', unit, gameDir: 'C:/G', ops, existing: new Set(['bin/x64/version.dll']), dirs: ['r6'] });
  assert.equal(m.status, 'en cours');
  assert.deepEqual(m.files.map((f) => f.backup), [null, 'backups/2026-12-18_10-00-00/3/bin/x64/version.dll']);
  assert.equal(backupRel('r', 3, 'a/b'), 'backups/r/3/a/b');
  assert.equal(manifestName(3), '000003.json');
  assert.match(stamp(new Date(2026, 11, 18, 9, 5, 7)), /^2026-12-18_09-05-07$/);
  const back = readManifest(JSON.parse(JSON.stringify(m)));
  assert.deepEqual(back.files, m.files);
  assert.equal(readManifest({ ...m, files: [{ to: '../../Windows/x' }] }), null, 'chemin dangereux : manifeste refusé');
  assert.equal(readManifest({ ...m, files: [{ to: 'a', backup: 'C:/x' }] }), null, 'sauvegarde hors de backups/ : refusé');
  assert.equal(readManifest({ ...m, schema: 99 }), null);
  assert.equal(readManifest({ ...m, gameDir: '' }), null);
});

test('désinstallation : remet la sauvegarde, retire le nouveau, laisse un fichier changé depuis, retire les dossiers vides', () => {
  const m = {
    seq: 1, status: 'installé', dirs: ['r6', 'r6/scripts', 'r6/scripts/M'],
    files: [
      { to: 'r6/scripts/M/a.reds', backup: null, size: 10, modifiedAt: 1000 },
      { to: 'bin/x64/version.dll', backup: 'backups/r/1/bin/x64/version.dll', size: 20, modifiedAt: 1000 },
      { to: 'engine/a.ini', backup: null, size: 5, modifiedAt: 1000 },
      { to: 'archive/pc/mod/gone.archive', backup: 'backups/r/1/archive/pc/mod/gone.archive', size: 7, modifiedAt: 1000 },
      { to: 'archive/pc/mod/new-gone.archive', backup: null, size: 7, modifiedAt: 1000 },
    ],
  };
  const cur = new Map([
    ['r6/scripts/m/a.reds', { size: 10, modifiedAt: 1500 }],
    ['bin/x64/version.dll', { size: 20, modifiedAt: 1000 }],
    ['engine/a.ini', { size: 6, modifiedAt: 9000 }],
  ]);
  const p = uninstallPlan(m, cur);
  assert.deepEqual(p.ops, [
    { type: 'restore', to: 'archive/pc/mod/gone.archive', backup: 'backups/r/1/archive/pc/mod/gone.archive' },
    { type: 'keep', to: 'engine/a.ini', backup: null },
    { type: 'restore', to: 'bin/x64/version.dll', backup: 'backups/r/1/bin/x64/version.dll' },
    { type: 'remove', to: 'r6/scripts/M/a.reds' },
  ]);
  assert.deepEqual(p.kept, ['engine/a.ini']);
  assert.deepEqual(p.dirs, ['r6/scripts/M', 'r6/scripts', 'r6']);
  assert.equal(sameStats({ size: 10, modifiedAt: 3001 }, { size: 10, modifiedAt: 1000 }), false);
  assert.equal(sameStats({ size: 10, modifiedAt: 2900 }, { size: 10, modifiedAt: 1000 }), true);
});

test('désinstallation d\'une installation interrompue : chaque sauvegarde remise, chaque nouveau fichier présent retiré', () => {
  const m = { seq: 2, status: 'en cours', dirs: [], files: [
    { to: 'a', backup: 'backups/r/2/a', size: null, modifiedAt: null },
    { to: 'b', backup: null, size: null, modifiedAt: null },
    { to: 'c', backup: null, size: null, modifiedAt: null },
  ] };
  const p = uninstallPlan(m, new Map([['a', { size: 1, modifiedAt: 1 }], ['b', { size: 2, modifiedAt: 2 }]]));
  assert.deepEqual(p.ops, [{ type: 'remove', to: 'b' }, { type: 'restore', to: 'a', backup: 'backups/r/2/a' }]);
});

test('désinstaller un mod remplacé ensuite par un autre est bloqué ; tout annuler (ordre inverse) ne l\'est pas', () => {
  const m1 = { seq: 1, files: [{ to: 'archive/pc/mod/a.archive' }, { to: 'r6/x' }] };
  const m2 = { seq: 2, files: [{ to: 'ARCHIVE/pc/mod/a.archive' }] };
  const m3 = { seq: 3, files: [{ to: 'other' }] };
  assert.deepEqual(uninstallBlockers([m1, m2, m3], [m1]), [m2]);
  assert.deepEqual(uninstallBlockers([m1, m2, m3], [m2]), []);
  assert.deepEqual(uninstallBlockers([m1, m2, m3], [m1, m2, m3]), []);
});

test('commandes : programme fixe, chemins relatifs sûrs entre guillemets, rien d\'interprétable par cmd.exe', () => {
  assert.equal(extractCommand('tar', 'downloads/Mod 1 (v2).zip', 'staging/2026-12-18_10-00-00/1'),
    '"C:\\Windows\\System32\\tar.exe" -x -f "downloads/Mod 1 (v2).zip" -C "staging/2026-12-18_10-00-00/1"');
  assert.equal(extractCommand('7z', 'downloads/a.7z', 'staging/r/2'), '"C:\\Program Files\\7-Zip\\7z.exe" x -y -o"staging/r/2" -- "downloads/a.7z"');
  assert.equal(extractCommand('unzip', 'downloads/a.zip', 'staging/r/2'), '"/usr/bin/unzip" -q -o "downloads/a.zip" -d "staging/r/2"');
  for (const bad of ['downloads/a%PATH%.zip', 'downloads/a&b.zip', 'downloads/a".zip', '../a.zip', 'C:/a.zip', 'downloads/a^b.zip', 'downloads/a!b.zip'])
    assert.throws(() => extractCommand('tar', bad, 'staging/r/1'), /refusé/, bad);
  assert.throws(() => extractCommand('powershell', 'downloads/a.zip', 'staging/r/1'));
  assert.equal(extractOk('tar', 0), true);
  assert.equal(extractOk('tar', 1), false);
  assert.equal(extractOk('7z', 1), true);
  assert.equal(extractOk('7z', 2), false);
});

test('jeu lancé : tasklist sous Windows (CSV), pgrep dans la version d\'essai Linux', () => {
  assert.equal(gameRunningCommand('Windows'), '"C:\\Windows\\System32\\tasklist.exe" /FI "IMAGENAME eq Cyberpunk2077.exe" /FO CSV /NH');
  assert.equal(parseGameRunning('Windows', 0, '"Cyberpunk2077.exe","4242","Console","1","4 000 000 K"\r\n'), true);
  assert.equal(parseGameRunning('Windows', 0, 'INFORMATION : aucune tâche en service ne correspond aux critères spécifiés.\r\n'), false);
  assert.equal(parseGameRunning('Windows', 0, 'INFO: No tasks are running which match the specified criteria.'), false);
  assert.equal(parseGameRunning('Windows', -1, ''), null);
  assert.equal(parseGameRunning('Linux', 0, '123'), true);
  assert.equal(parseGameRunning('Linux', 1, ''), false);
  assert.equal(parseGameRunning('Linux', 2, ''), null);
});

test('fichiers cochés par défaut : le dernier MAIN, le contenu optionnel, les langues choisies', () => {
  const files = [
    { file_id: 1, category_id: 1, category_name: 'MAIN', name: 'AI Companions', file_name: 'AIC-1.zip', uploaded_timestamp: 100 },
    { file_id: 2, category_id: 1, category_name: 'MAIN', name: 'AI Companions', file_name: 'AIC-2.zip', uploaded_timestamp: 200 },
    { file_id: 3, category_id: 3, category_name: 'OPTIONAL', name: 'Omni Voices pack', file_name: 'omni.7z', uploaded_timestamp: 150 },
    { file_id: 4, category_id: 3, category_name: 'OPTIONAL', name: 'Pack de langue Français', file_name: 'fr.zip', uploaded_timestamp: 150 },
    { file_id: 5, category_id: 4, category_name: 'OLD_VERSION', name: 'Omni Voices old', file_name: 'old.zip', uploaded_timestamp: 10 },
    { file_id: 6, category_id: 5, category_name: 'MISCELLANEOUS', name: 'Omnivoices-ish', file_name: 'x.zip', uploaded_timestamp: 10 },
  ];
  assert.deepEqual([...guide(files).suggested].sort(), [2, 3], 'sans choix : le contenu en plus est coché, pas une langue qui n\'est pas la tienne');
  assert.deepEqual([...guide(files, { avoid: ['Omni Voices'] }).suggested], [2], 'un choix écarté n\'est pas coché');
  assert.deepEqual([...guide(files, { hints: ['Omni Voices', 'Francais'] }).suggested].sort(), [2, 3, 4], 'accents ignorés, ancienne version jamais cochée');
  assert.deepEqual([...guide([]).suggested], []);
  assert.equal(relKey('A/B'), 'a/b');
});

test('détail d\'erreur d\'un programme : code et dernière ligne utile, sans barre de progression ni clé', async () => {
  const { processDetail } = await import('../site/js/downloads.js');
  assert.equal(processDetail(22, '\r####  45.2%\r######## 100.0%\ncurl: (22) The requested URL returned error: 403\n'), 'code 22 : curl: (22) The requested URL returned error: 403');
  assert.equal(processDetail(2, 'tar.exe: Error opening archive: Unrecognized archive format\r\n'), 'code 2 : tar.exe: Error opening archive: Unrecognized archive format');
  assert.doesNotMatch(processDetail(6, 'curl: (6) x?key=SECRET&expires=1&apikey=ABC'), /SECRET|ABC/);
  assert.equal(processDetail(0, ''), 'code 0');
});

test('anciens téléchargements (un fichier par mod) relus dans la nouvelle forme', async () => {
  const { migrateDone, rowStatus } = await import('../site/js/downloads.js');
  const v2 = migrateDone({ 'nexus:cyberpunk2077:1': { nexusId: 1, fileId: 11, name: 'a.zip', path: '/m/downloads/a.zip', size: 3, at: 'x' }, bad: { fileId: 'x' } });
  assert.deepEqual(Object.keys(v2), ['nexus:cyberpunk2077:1']);
  assert.deepEqual(v2['nexus:cyberpunk2077:1'].checked, [11]);
  assert.equal(v2['nexus:cyberpunk2077:1'].files[11].path, '/m/downloads/a.zip');
  const st = (m) => new Map(Object.entries(m).map(([k, v]) => [Number(k), { status: v }]));
  const base = { nexusId: 1, listing: false, rowQueued: false, error: null };
  assert.equal(rowStatus({ ...base, nexusId: null, checked: new Set(), states: new Map() }), 'nolink');
  assert.equal(rowStatus({ ...base, checked: new Set([1, 2]), states: st({ 1: 'done', 2: 'downloading' }) }), 'downloading');
  assert.equal(rowStatus({ ...base, checked: new Set([1, 2]), states: st({ 1: 'done', 2: 'done', 3: 'error' }) }), 'done', 'un fichier décoché ne compte pas');
  assert.equal(rowStatus({ ...base, checked: new Set([1, 2]), states: st({ 1: 'done', 2: 'error' }) }), 'error');
  assert.equal(rowStatus({ ...base, checked: new Set([1]), states: st({ 1: 'needs-nxm' }) }), 'needs-nxm');
  assert.equal(rowStatus({ ...base, checked: new Set([1, 2]), states: st({ 1: 'done' }) }), 'idle');
  assert.equal(rowStatus({ ...base, checked: new Set([1, 2]), states: st({ 1: 'link-ready' }) }), 'idle', 'un fichier coché pas encore demandé : la ligne attend');
  assert.equal(rowStatus({ ...base, checked: new Set([1, 2]), states: st({ 1: 'link-ready', 2: 'done' }) }), 'link-ready');
  assert.equal(rowStatus({ ...base, self: true, checked: new Set([1]), states: st({ 1: 'idle' }) }), 'self', 'installé par toi : rien à télécharger');
});

test('en anglais (langue par défaut) : messages d\'archive et détail d\'erreur', async () => {
  const { processDetail } = await import('../site/js/downloads.js');
  useLang('en');
  try {
    assert.equal(detectLayout(['x.txt']).message, 'CBModTune doesn\'t recognize this archive\'s layout (no archive, bin, r6, red4ext, engine or mods folder, and no .archive file). Nothing is copied.');
    assert.equal(detectLayout(['__MACOSX/x']).message, 'The archive is empty: nothing to copy.');
    assert.match(detectLayout(['fomod/ModuleConfig.xml', 'a/archive/pc/mod/a.archive']).message, /FOMOD.*can't read yet\. Nothing is copied\./);
    assert.match(detectLayout(['../../Windows/evil.dll']).message, /dangerous paths/);
    assert.equal(detectLayout(['Version A/archive/pc/mod/a.archive', 'Version B/archive/pc/mod/b.archive']).message,
      'The archive contains several variants (Version A, Version B): CBModTune doesn\'t know which one to pick. Nothing is copied.');
    assert.match(detectLayout(['x.archive', 'B/y.archive']).message, /\(root\)/);
    assert.equal(processDetail(2, 'tar.exe: Error opening archive\r\n'), 'code 2: tar.exe: Error opening archive');
  } finally { useLang('fr'); }
});
