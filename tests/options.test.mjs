// Étape « options » d'Installer et fichiers déjà présents (site/js/options-core.js, pur) ; spec §20 point 38.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localNames, canAdopt, fileState, needsOptions, confirmRecord, newFileIds, sizeProblem } from '../site/js/options-core.js';
import { useLang } from '../site/js/i18n.js';

const MAIN = { file_id: 11, category_id: 1, category_name: 'MAIN', name: 'Principal', file_name: 'AI Companions 1.0.zip', size_in_bytes: 5000, uploaded_timestamp: 10 };
const POCKET = { file_id: 12, category_id: 3, category_name: 'OPTIONAL', name: 'Pocket voices', file_name: 'AIC Pocket voices.zip', size_kb: 3, uploaded_timestamp: 11 };
const OLD = { file_id: 9, category_id: 4, category_name: 'OLD_VERSION', name: 'Vieux', file_name: 'old.zip', size_in_bytes: 10, uploaded_timestamp: 1 };

test('nom attendu dans downloads/ : le nom Nexus nettoyé, puis la forme préfixée (nom déjà pris)', () => {
  assert.deepEqual(localNames(MAIN, 35436), ['AI Companions 1.0.zip', '35436-11 AI Companions 1.0.zip']);
  assert.deepEqual(localNames({ file_id: 3, file_name: '../x/é?.7z' }, 5), ['e_.7z', '5-3 e_.7z']);
  assert.deepEqual(localNames({ file_id: 3 }, 5), ['nexus-5-3.zip', '5-3 nexus-5-3.zip']);
});

test('adopter un fichier présent : seulement si Nexus annonce une taille et qu\'elle correspond', () => {
  assert.equal(canAdopt(MAIN, 5000), true);
  assert.equal(canAdopt(MAIN, 4999), false);
  assert.equal(canAdopt(POCKET, 3 * 1024 + 300), true, 'taille en Ko : à 1 Ko près');
  assert.equal(canAdopt(POCKET, 5000), false);
  assert.equal(canAdopt({ file_id: 1, file_name: 'x.zip' }, 5000), false, 'taille inconnue : jamais adopté (rien à vérifier)');
  assert.equal(canAdopt(MAIN, null), false);
});

test('« J\'ai déjà ce fichier » : la taille refusée est dite en toutes lettres', () => {
  useLang('fr');
  assert.equal(sizeProblem(MAIN, 5000), null);
  assert.match(sizeProblem(MAIN, 1234), /pas le bon fichier/);
  assert.match(sizeProblem({ file_id: 1 }, 1234), /ne donne pas la taille/);
  assert.match(sizeProblem({ file_id: 1, size_in_bytes: 1290 }, 50), /il fait 50 octets, Nexus annonce 1290 octets/, 'tailles qui s\'écriraient pareil en Ko : en octets');
  useLang('en');
  assert.match(sizeProblem(MAIN, 1234), /not the right file/);
  useLang(null);
});

test('état d\'un fichier : dans le jeu (manifeste) > déjà téléchargé > à télécharger', () => {
  assert.equal(fileState(11, { inGame: new Set([11]), downloaded: new Set([11]) }), 'game');
  assert.equal(fileState(11, { inGame: new Set(), downloaded: new Set([11]) }), 'downloaded');
  assert.equal(fileState(12, { inGame: new Set([11]), downloaded: new Set([11]) }), 'todo');
  assert.equal(fileState(12, {}), 'todo');
});

test('étape options : seulement s\'il y a quelque chose à décider, et seulement une fois', () => {
  const files = [MAIN, POCKET, OLD];
  assert.equal(needsOptions({ choiceIds: [], files: [MAIN, OLD], confirmed: null }), false, 'un seul fichier visible, aucun choix : rien à décider');
  assert.equal(needsOptions({ choiceIds: [], files, confirmed: null }), true, 'un fichier optionnel : à décider');
  assert.equal(needsOptions({ choiceIds: ['voice'], files: [MAIN], confirmed: null }), true, 'un choix du catalogue : à décider');
  assert.equal(needsOptions({ choiceIds: ['voice'], files: null, confirmed: null }), true, 'liste pas lue mais des choix');
  assert.equal(needsOptions({ choiceIds: [], files: null, confirmed: null }), false, 'liste pas lue, aucun choix : rien à montrer');
  assert.equal(needsOptions({ choiceIds: ['voice'], files, confirmed: null, self: true }), false, 'installé par toi : jamais demandé');
  const conf = confirmRecord(files, ['voice'], '2026-12-18T00:00:00Z');
  assert.deepEqual(conf, { at: '2026-12-18T00:00:00Z', files: [11, 12], choices: ['voice'] }, 'les fichiers vus (sans anciennes versions) et les choix');
  assert.equal(needsOptions({ choiceIds: ['voice'], files, confirmed: conf }), false, 'déjà confirmé : pas redemandé');
  assert.equal(needsOptions({ choiceIds: ['voice', 'lang'], files, confirmed: conf }), true, 'un nouveau choix dans le catalogue : redemandé');
  const NEW = { file_id: 13, category_id: 3, category_name: 'OPTIONAL', name: 'Patch audio', file_name: 'p.zip', size_in_bytes: 1, uploaded_timestamp: 12 };
  assert.equal(needsOptions({ choiceIds: ['voice'], files: [...files, NEW], confirmed: conf }), true, 'un nouveau fichier sur Nexus : redemandé');
  assert.deepEqual(newFileIds([...files, NEW], conf), [13]);
  assert.deepEqual(newFileIds([...files, NEW], null), [], 'jamais confirmé : rien n\'est « nouveau »');
  assert.equal(needsOptions({ choiceIds: ['voice'], files: files.filter((f) => f !== POCKET), confirmed: conf }), false, 'un fichier retiré de Nexus : pas redemandé');
  const blind = confirmRecord(null, ['voice'], 'x');
  assert.equal(blind.files, null);
  assert.equal(needsOptions({ choiceIds: ['voice'], files, confirmed: blind }), true, 'confirmé sans la liste des fichiers : redemandé quand elle est lue');
  assert.equal(needsOptions({ choiceIds: ['voice'], files: [MAIN], confirmed: blind }), false, 'sauf si elle n\'a qu\'un fichier');
});
