// Guide des fichiers d'un mod (site/js/files-core.js, pur) : rôle de chaque fichier Nexus et ce qui est coché
// d'avance ; spec §20 point 42. Les listes viennent de la capture de l'utilisateur (21/12/2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guide, fileLangs, nameBuilds, resuggest, carryOver, plainText, defaultLangs } from '../site/js/files-core.js';
import { useLang } from '../site/js/i18n.js';

let n = 0;
const f = (name, cat = 'OPTIONAL', o = {}) => ({ file_id: o.id ?? ++n + 1000, name, category_name: cat, category_id: { MAIN: 1, UPDATE: 2, OPTIONAL: 3, OLD_VERSION: 4, MISCELLANEOUS: 5 }[cat], file_name: `${name}.zip`, uploaded_timestamp: o.t ?? 1000 - n, ...o });
const names = (files, set) => files.filter((x) => set.has(x.file_id)).map((x) => x.name);
const sec = (g, name) => g.sections.find((s) => s.files.some((x) => x.file.name === name));
useLang('fr');

test('Night City Allies : le fichier principal et le contenu sont cochés, les exemples pour créateurs rangés à part', () => {
  const L = [f('Night City Allies - Core Mod', 'MAIN'), f('Jackie Unlocked', 'MISCELLANEOUS'), f('InkGUI Examples', 'MISCELLANEOUS'), f('Animations - NCA Animations'),
    f('NightCityAllies Lore Characters Pack'), f('Characters - Royca and Brick Character Pack'), f('Locations - Outdoor Locations'), f('Locations - Afterlife'),
    f('Locations - Japan Town Apartment'), f('Animations - Female Female Kiss', 'MISCELLANEOUS'), f('Reed Character Pack (No lore)', 'MISCELLANEOUS')];
  const g = guide(L, { label: 'Night City Allies', langs: ['fr', 'en'], build: '2.5' });
  assert.deepEqual(names(L, g.suggested), ['Night City Allies - Core Mod', 'Animations - NCA Animations', 'NightCityAllies Lore Characters Pack',
    'Characters - Royca and Brick Character Pack', 'Locations - Outdoor Locations', 'Locations - Afterlife', 'Locations - Japan Town Apartment']);
  assert.equal(sec(g, 'Night City Allies - Core Mod').id, 'core');
  assert.equal(sec(g, 'Locations - Afterlife').title, 'Lieux');
  assert.equal(sec(g, 'Locations - Japan Town Apartment').title, 'Lieux', '« Japan Town » n\'est pas une langue');
  assert.equal(sec(g, 'Reed Character Pack (No lore)').title, 'Personnages', 'même thème, même sans préfixe');
  assert.equal(sec(g, 'Jackie Unlocked').id, 'ask');
  assert.equal(sec(g, 'Jackie Unlocked').folded, false, 'jamais caché : c\'est peut-être du contenu');
  assert.equal(sec(g, 'InkGUI Examples').id, 'dev');
  assert.equal(sec(g, 'InkGUI Examples').folded, true);
  assert.deepEqual(L.filter((x) => !g.all.has(x.file_id)).map((x) => x.name), ['InkGUI Examples'], '« Tout prendre » : tout le contenu, pas les outils de créateurs');
  assert.deepEqual(names(L, g.min), ['Night City Allies - Core Mod']);
  assert.equal(g.worth, true);
  assert.equal(g.sections.flatMap((s) => s.files).length, L.length, 'chaque fichier est montré une fois');
});

test('Cyberbane : les extensions mises en « fichier principal » sont du contenu, cochées avec le mod', () => {
  const L = [f('Cyberbane', 'MAIN'), f('Cyberbane - Corpo Expansion', 'MAIN', { t: 5000 }), f('Cyberbane - Nomad Expansion', 'MAIN')];
  const g = guide(L, { label: 'CyberBane', langs: ['en'] });
  assert.equal(g.suggested.size, 3);
  assert.equal(sec(g, 'Cyberbane').id, 'core');
  assert.equal(sec(g, 'Cyberbane - Nomad Expansion').id, 'extra');
});

test('version du jeu dans le nom : celle du profil est prise, les autres sont rangées à part', () => {
  assert.deepEqual(nameBuilds('AI Companions (LLM) for game 2.5'), [{ v: 2.5, plus: false }]);
  assert.deepEqual(nameBuilds('Mod 2.5 beta'), [], 'une version de mod n\'est pas une version du jeu');
  assert.deepEqual(nameBuilds('Works with patch 2.3+'), [{ v: 2.3, plus: true }]);
  const L = [f('AI Companions (LLM) for game 2.31', 'MAIN', { t: 9000 }), f('AI Companions (LLM) for game 2.5', 'MAIN', { t: 1 })];
  const g = guide(L, { label: 'AI Companions', langs: ['en'], build: '2.5' });
  assert.deepEqual(names(L, g.suggested), ['AI Companions (LLM) for game 2.5'], 'même si l\'autre est plus récent');
  assert.equal(sec(g, L[0].name).id, 'build');
  const old = guide([L[0]], { build: '2.5', langs: ['en'] });
  assert.equal(old.suggested.size, 1, 'le seul fichier principal reste coché');
  assert.match(old.sections[0].files[0].note, /2\.31/, 'mais la version écrite dans le nom est dite');
});

test('langues : les tiennes seulement, les autres rangées ; voix dans toutes tes langues, traduction dans une seule', () => {
  const L = [f('AI Companions', 'MAIN'), ...['English', 'French', 'German', 'Spanish', 'Japanese', 'Korean'].map((l) => f(`Pocket Voice - ${l}`))];
  const g = guide(L, { label: 'AI Companions', hints: ['Pocket', 'Français', 'English'], avoid: ['Omni Voices'], langs: ['fr', 'en', 'de'] });
  assert.deepEqual(names(L, g.suggested), ['AI Companions', 'Pocket Voice - English', 'Pocket Voice - French'], 'le choix de langues du mod gagne sur les langues générales');
  assert.equal(sec(g, 'Pocket Voice - Japanese').folded, true);
  const T = [f('Mod', 'MAIN'), f('French translation'), f('English translation'), f('[DE] Übersetzung'), f('pt-BR')];
  assert.deepEqual(names(T, guide(T, { langs: ['fr', 'en'] }).suggested), ['Mod', 'French translation'], 'deux traductions écrivent les mêmes textes');
  assert.deepEqual(names(T, guide(T, { langs: ['en'] }).suggested), ['Mod', 'English translation']);
  assert.deepEqual(fileLangs('Voix françaises'), ['fr']);
  assert.deepEqual(fileLangs('Pack [FR]'), ['fr']);
  assert.deepEqual(fileLangs('localization pt-BR'), ['pt']);
  assert.deepEqual(fileLangs('Make it pretty'), [], 'les mots courants ne sont pas des codes de langue');
  const J = [f('Mod', 'MAIN'), f('Japanese Restaurant Interior Location')];
  assert.notEqual(sec(guide(J, { langs: ['en'] }), J[1].name).id, 'lang-other', 'un lieu japonais n\'est pas une langue');
});

test('variantes du même fichier : une seule, celle du choix sinon la version normale', () => {
  const L = [f('Nova LUT Balanced', 'MAIN', { id: 1, t: 10 }), f('Nova LUT Ultra', 'MAIN', { id: 2, t: 20 }), f('Textures 2K', 'OPTIONAL', { id: 3 }), f('Textures 4K', 'OPTIONAL', { id: 4 })];
  const g = guide(L, { hints: ['Ultra'], langs: ['en'] });
  assert.deepEqual([...g.suggested], [2]);
  assert.equal(sec(g, 'Nova LUT Ultra').one, true);
  assert.equal(sec(g, 'Nova LUT Ultra').none, false, 'le mod lui-même : il en faut une');
  assert.equal(sec(g, 'Textures 4K').none, true, 'en plus du mod : on peut n\'en prendre aucune');
  assert.deepEqual([...guide(L, { langs: ['en'] }).suggested], [1]);
  assert.deepEqual([...g.all].sort(), [2], '« Tout prendre » ne coche jamais deux variantes');
});

test('traductions pour créateurs, compatibilité, outils : rien d\'inutile coché', () => {
  const L = [f('World Events', 'MAIN'), f('WORLD EVENTS TranslationKit', 'MISCELLANEOUS')];
  const g = guide(L, { langs: ['fr', 'en'] });
  assert.equal(sec(g, L[1].name).id, 'dev');
  assert.equal(g.worth, false, 'rien à décider : pas de page');
  const C = [f('Crowd', 'MAIN'), f('Night City Alive compatibility patch'), f('Other Mod Name compat'), f('Translation json')];
  const c = guide(C, { langs: ['en'], mods: () => ['Night City Alive', 'Crowd'] });
  assert.deepEqual(names(C, c.suggested), ['Crowd', 'Night City Alive compatibility patch']);
  assert.equal(sec(c, 'Translation json').id, 'ask', 'traduction sans langue : montrée, à l\'utilisateur de voir');
  const T = guide([f('CET', 'MAIN'), f('Extra stuff')], { kind: 'framework', langs: ['en'] });
  assert.equal(T.suggested.size, 1); assert.equal(T.worth, false, 'un outil : le fichier principal, sans question');
  assert.equal(guide([], {}).suggested.size, 0);
});

test('mise à jour d\'un fichier sur Nexus : la case cochée suit le nouveau fichier', () => {
  const old = [f('Core Mod', 'MAIN', { id: 10 }), f('Pack A', 'OPTIONAL', { id: 11 }), f('Pack B', 'OPTIONAL', { id: 12 })];
  const now = [f('Core Mod', 'MAIN', { id: 20, replaces: [15] }), { ...f('Core Mod', 'OLD_VERSION', { id: 10 }) }, f('Core Mod', 'OLD_VERSION', { id: 15, replaces: [10] }), f('Pack A 2.0', 'OPTIONAL', { id: 21 }), f('Pack B', 'OPTIONAL', { id: 12 })];
  assert.deepEqual([...carryOver([10, 11, 12], old, now)].sort(), [12, 20, 21], 'file_updates de Nexus (en chaîne), sinon le même nom');
  // Pack B décoché à la main avant : le reste après.
  const g = guide(now, { langs: ['en'] });
  assert.deepEqual([...resuggest(carryOver([10, 11], old, now), carryOver([10, 11, 12], old, now), g)].sort(), [20, 21]);
});

test('resuggest : ce qui était conseillé suit le conseil, ce que l\'utilisateur a fait reste ; anciennes données corrigées', () => {
  const L = [f('Mod', 'MAIN', { id: 1 }), f('Pocket Voice - German', 'OPTIONAL', { id: 2 }), f('Pocket Voice - English', 'OPTIONAL', { id: 3 }), f('Divers', 'MISCELLANEOUS', { id: 4 })];
  const g = guide(L, { langs: ['en'], hints: ['Pocket'] });
  assert.deepEqual([...resuggest([2, 3, 4], null, g)].sort(), [1, 3, 4], 'avant la règle : principal ajouté, allemand retiré, choix gardé');
  assert.deepEqual([...resuggest([1, 2, 3], [1, 3], g)].sort(), [1, 2, 3], 'allemand coché à la main : il reste');
  assert.deepEqual([...resuggest([1, 3], [1, 3], guide(L, { langs: ['de'], hints: ['Pocket'] }))].sort(), [1, 2]);
});

test('description Nexus en texte simple, langues de départ', () => {
  assert.equal(plainText('[b]Adds[/b] <i>12</i> places<br />&amp; more'), 'Adds 12 places & more');
  assert.equal(plainText(null), '');
  assert.deepEqual(defaultLangs(['fr-FR', 'xx'], 'en'), ['fr', 'en']);
  assert.deepEqual(defaultLangs(['en-US'], 'en'), ['en']);
});
