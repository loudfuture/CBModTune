// Langue de l'interface (site/js/i18n.js) : anglais par défaut, français au choix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lang, tr, loc, useLang, setLang, DEFAULT_LANG, LANG_KEY } from '../site/js/i18n.js';

test('sans stockage (Node), la langue est l\'anglais', () => {
  useLang(null);
  assert.equal(DEFAULT_LANG, 'en');
  assert.equal(lang(), 'en');
  assert.equal(tr('Bonjour', 'Hello'), 'Hello');
});

test('useLang impose une langue ; une valeur inconnue revient au défaut', () => {
  useLang('fr'); assert.equal(tr('Bonjour', 'Hello'), 'Bonjour');
  useLang('de'); assert.equal(lang(), 'en');
  useLang(null);
});

test('loc : champ _en en anglais s\'il existe, sinon le champ français', () => {
  const d = { name: 'Combat', name_en: 'Fighting', pitch: 'Pour tous' };
  useLang('en'); assert.equal(loc(d, 'name'), 'Fighting'); assert.equal(loc(d, 'pitch'), 'Pour tous'); assert.equal(loc(null, 'name'), '');
  useLang('fr'); assert.equal(loc(d, 'name'), 'Combat');
  useLang(null);
});

test('setLang écrit la clé mem.lang.v1 (recopiée par persist.js dans l\'application)', () => {
  const mem = new Map();
  globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)) };
  try {
    assert.equal(LANG_KEY.startsWith('mem.'), true);
    assert.equal(setLang('fr'), 'fr'); assert.equal(mem.get(LANG_KEY), '"fr"'); assert.equal(lang(), 'fr');
    assert.equal(setLang('xx'), 'en'); assert.equal(lang(), 'en');
  } finally { delete globalThis.localStorage; }
});
