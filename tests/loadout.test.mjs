// Saves des loadouts (§20 point 36) : chaque preset garde la version de l'utilisateur quand il le quitte,
// et au retour il choisit entre « sa version » et la version d'origine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadoutKey, takeState, changeCount, leaveLoadout, resumeChanges, popSave, sanitizeSaves, sanitizeState } from '../site/js/loadout-core.js';

const st = (selection, variants = {}, gfxMode = null) => ({ selection, variants, gfxMode });

test('loadoutKey : Custom (aucun preset) a sa propre clé', () => {
  assert.equal(loadoutKey(null), 'custom');
  assert.equal(loadoutKey(''), 'custom');
  assert.equal(loadoutKey(undefined), 'custom');
  assert.equal(loadoutKey('essentials'), 'essentials');
  assert.equal(loadoutKey('vanilla'), 'vanilla');
});

test('takeState : copie triée, sans doublon, indépendante du profil', () => {
  const p = { selection: ['b', 'a', 'b'], variants: { g: 'Ultra' }, gfxMode: 'premium', pinned: ['a'], journal: [1] };
  const s = takeState(p);
  assert.deepEqual(s, { selection: ['a', 'b'], variants: { g: 'Ultra' }, gfxMode: 'premium' });
  p.selection.push('c'); p.variants.g = 'Balanced';
  assert.deepEqual(s.selection, ['a', 'b']);
  assert.equal(s.variants.g, 'Ultra');
  assert.deepEqual(takeState({ selection: [], variants: undefined }), { selection: [], variants: {}, gfxMode: null });
});

test('changeCount : chaque mod coché ou décoché compte 1', () => {
  assert.equal(changeCount(st(['a', 'b']), st(['a', 'b'])), 0);
  assert.equal(changeCount(st(['a']), st(['a', 'b'])), 1);
  assert.equal(changeCount(st(['a', 'c']), st(['a', 'b'])), 2);
});

test('changeCount : une variante changée sur un mod gardé compte 1 ; le défaut explicite ne compte pas', () => {
  const dv = (id) => ({ g: 'Balanced' }[id] ?? null);
  assert.equal(changeCount(st(['g'], { g: 'Ultra' }), st(['g'], {}), dv), 1);
  assert.equal(changeCount(st(['g'], { g: 'Balanced' }), st(['g'], {}), dv), 0, 'Balanced est le défaut');
  assert.equal(changeCount(st(['a'], { g: 'Ultra' }), st(['a'], {}), dv), 0, 'variante d\'un mod non coché : sans effet');
  assert.equal(changeCount(st(['g'], { g: 'Ultra' }), st([], {}), dv), 1, 'le mod ajouté compte déjà');
});

test('changeCount : le nom du mode graphique seul ne compte pas (les mods le disent)', () => {
  assert.equal(changeCount(st(['a'], {}, 'premium'), st(['a'], {}, null)), 0);
});

test('leaveLoadout : version modifiée → gardée avec sa base ; rien changé → saves inchangées', () => {
  const base = st(['a', 'b']);
  const saves = leaveLoadout({}, 'essentials', st(['a']), base);
  assert.deepEqual(saves, { essentials: { mine: st(['a']), base } });
  const same = { complete: { mine: st(['x']), base: st(['y']) } };
  assert.equal(leaveLoadout(same, 'essentials', st(['a', 'b']), base), same, 'pas de changement : même objet');
});

test('leaveLoadout : « Version d\'origine » puis départ sans rien changer → l\'ancienne save reste', () => {
  const base = st(['a', 'b']);
  const saves = { essentials: { mine: st(['a']), base } };
  assert.deepEqual(leaveLoadout(saves, 'essentials', st(['a', 'b']), base), saves);
});

test('leaveLoadout : de nouveaux changements écrasent l\'ancienne save', () => {
  const base = st(['a', 'b']);
  const saves = { essentials: { mine: st(['a']), base } };
  assert.deepEqual(leaveLoadout(saves, 'essentials', st(['a', 'b', 'c']), base).essentials.mine, st(['a', 'b', 'c']));
});

test('leaveLoadout : ne modifie pas l\'objet reçu', () => {
  const saves = {};
  leaveLoadout(saves, 'essentials', st(['a']), st(['a', 'b']));
  assert.deepEqual(saves, {});
});

test('resumeChanges : nombre de changements entre la save et la version d\'origine actuelle ; 0 sans save', () => {
  const saves = { essentials: { mine: st(['a']), base: st(['a', 'b']) } };
  assert.equal(resumeChanges(saves, 'essentials', st(['a', 'b'])), 1);
  assert.equal(resumeChanges(saves, 'essentials', st(['a'])), 0, 'save identique à l\'origine : un seul bouton');
  assert.equal(resumeChanges(saves, 'complete', st(['a'])), 0);
  assert.equal(resumeChanges(undefined, 'complete', st(['a'])), 0);
});

test('resumeChanges : la save est d\'abord ajustée (fit), par ex. un mod exclu depuis ne compte plus', () => {
  const saves = { essentials: { mine: st(['a', 'x']), base: st(['a', 'b']) } };
  const fit = (s) => ({ ...s, selection: s.selection.filter((id) => id !== 'x') });
  assert.equal(resumeChanges(saves, 'essentials', st(['a', 'b'])), 2, 'x en plus, b en moins');
  assert.equal(resumeChanges(saves, 'essentials', st(['a', 'b']), undefined, fit), 1);
});

test('popSave : renvoie la save et les saves sans elle (elle redevient l\'état actif)', () => {
  const save = { mine: st(['a']), base: st(['a', 'b']) };
  const saves = { essentials: save, complete: { mine: st(['x']), base: st([]) } };
  const r = popSave(saves, 'essentials');
  assert.deepEqual(r.save, save);
  assert.deepEqual(Object.keys(r.saves), ['complete']);
  assert.ok(saves.essentials, 'objet reçu intact');
  assert.deepEqual(popSave(saves, 'vanilla'), { save: null, saves });
});

const known = {
  keys: ['vanilla', 'essentials', 'complete', 'custom'],
  isMod: (id) => ['a', 'b', 'g'].includes(id),
  isVariant: (id, v) => id === 'g' && ['Balanced', 'Ultra'].includes(v),
  isMode: (m) => ['vanilla', 'essential', 'premium'].includes(m),
};

test('sanitizeState : mods, variantes et mode inconnus écartés ; illisible → null', () => {
  assert.deepEqual(sanitizeState({ selection: ['b', 'zz', 'a', 'a'], variants: { g: 'Ultra', a: 'X', zz: 'Ultra' }, gfxMode: 'nope' }, known),
    { selection: ['a', 'b'], variants: { g: 'Ultra' }, gfxMode: null });
  assert.equal(sanitizeState(null, known), null);
  assert.equal(sanitizeState({ selection: 'a' }, known), null);
});

test('sanitizeSaves : profils anciens (champ absent) → aucune save ; clés et saves illisibles écartées', () => {
  assert.deepEqual(sanitizeSaves(undefined, known), {});
  assert.deepEqual(sanitizeSaves('x', known), {});
  const out = sanitizeSaves({
    essentials: { mine: { selection: ['a'], variants: {}, gfxMode: 'essential' }, base: { selection: ['a', 'b'], variants: {}, gfxMode: 'essential' } },
    inconnu: { mine: { selection: ['a'] }, base: { selection: [] } },
    complete: { mine: { selection: ['a'] } }, // base absente
  }, known);
  assert.deepEqual(Object.keys(out), ['essentials']);
  assert.deepEqual(out.essentials.mine, { selection: ['a'], variants: {}, gfxMode: 'essential' });
});
