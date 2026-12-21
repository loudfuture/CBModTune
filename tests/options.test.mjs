// Étape « options » d'Installer et fichiers déjà présents (site/js/options-core.js, pur) ; spec §20 point 38.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localNames, canAdopt, fileState, needsOptions, confirmRecord, newFileIds, sizeProblem, optionsReport } from '../site/js/options-core.js';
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
  assert.deepEqual(conf, { at: '2026-12-18T00:00:00Z', rules: 2, files: [11, 12], choices: ['voice'] }, 'les fichiers vus (sans anciennes versions) et les choix');
  assert.equal(needsOptions({ choiceIds: ['voice'], files, confirmed: conf }), false, 'déjà confirmé : pas redemandé');
  assert.equal(needsOptions({ choiceIds: ['voice', 'lang'], files, confirmed: conf }), true, 'un nouveau choix dans le catalogue : redemandé');
  const NEW = { file_id: 13, category_id: 3, category_name: 'OPTIONAL', name: 'Patch audio', file_name: 'p.zip', size_in_bytes: 1, uploaded_timestamp: 12 };
  assert.equal(needsOptions({ choiceIds: ['voice'], files: [...files, NEW], confirmed: conf }), true, 'un nouveau fichier sur Nexus : redemandé');
  assert.equal(needsOptions({ choiceIds: ['voice'], files, confirmed: { ...conf, rules: undefined } }), true, 'confirmé avec les anciennes règles : redemandé une fois');
  assert.equal(needsOptions({ files, confirmed: null, worth: false }), false, 'rien d\'utile à décider : pas de page');
  assert.deepEqual(newFileIds([...files, NEW], conf), [13]);
  assert.deepEqual(newFileIds([...files, NEW], null), [], 'jamais confirmé : rien n\'est « nouveau »');
  assert.equal(needsOptions({ choiceIds: ['voice'], files: files.filter((f) => f !== POCKET), confirmed: conf }), false, 'un fichier retiré de Nexus : pas redemandé');
  const blind = confirmRecord(null, ['voice'], 'x');
  assert.equal(blind.files, null);
  assert.equal(needsOptions({ choiceIds: ['voice'], files, confirmed: blind }), true, 'confirmé sans la liste des fichiers : redemandé quand elle est lue');
  assert.equal(needsOptions({ choiceIds: ['voice'], files: [MAIN], confirmed: blind }), false, 'sauf si elle n\'a qu\'un fichier');
});

test('bouton Copy (PC de développement) : ce qui est coché ou non, l\'état des fichiers, et une question à compléter', () => {
  useLang('fr');
  const text = optionsReport({ version: '0.1.0+abc', lang: 'fr', build: '2.5', langs: ['fr', 'en'] }, [
    { label: 'AI Companions', nexusId: 35436, self: false,
      choices: [{ label: 'Voix', pick: 'one', options: [{ label: 'Omni Voices', selected: false, recommended: false }, { label: 'Pocket', selected: true, recommended: true }] }],
      files: [
        { id: 11, name: 'Principal', version: '1.0', category: 'MAIN', fileName: 'AIC.zip', checked: true, state: 'downloaded', size: 1228800, fresh: false },
        { id: 12, name: 'LLM', version: null, category: 'OPTIONAL', fileName: 'LLM.zip', checked: false, state: 'todo', size: null, fresh: true, section: 'À toi de voir' },
      ] },
    { label: 'Perso', nexusId: 5, self: true, choices: [], files: [] },
    { label: 'Sans liste', nexusId: 6, self: false, choices: [], files: null, error: 'Pas de réponse' },
  ]);
  const lines = text.split('\n');
  assert.equal(lines[0], 'CBModTune, Installation : options');
  assert.equal(lines[1], 'version 0.1.0+abc | jeu 2.5 | langue fr | contenu en fr, en');
  assert.ok(lines.includes('## AI Companions (Nexus 35436)'));
  assert.ok(lines.includes('Voix (un seul choix)'));
  assert.ok(lines.includes('[ ] Omni Voices'));
  assert.ok(lines.includes('[x] Pocket | conseillé'));
  assert.ok(lines.includes('[x] Principal 1.0 | MAIN | déjà téléchargé | 1,2 Mo | fichier 11 | AIC.zip'), text);
  assert.ok(lines.includes('[ ] LLM | OPTIONAL | à télécharger | nouveau | fichier 12 | LLM.zip'), text);
  assert.ok(text.includes('À toi de voir\n[ ] LLM'), 'le fichier est sous sa rubrique');
  assert.ok(text.includes('## Perso (Nexus 5)\nInstallé par toi'));
  assert.ok(text.includes('Fichiers : liste Nexus pas lue (Pas de réponse)'));
  assert.equal(lines.at(-1), 'Ma question : ');
});
