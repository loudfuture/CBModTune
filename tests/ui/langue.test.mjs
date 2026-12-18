// Langue : anglais par défaut, sélecteur en haut à droite, choix gardé (site/js/i18n.js, spec §20 point 37).
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skipReason, startBench, goModule, waitModal, catalog } from './harness.mjs';

const skip = await skipReason();

describe('interface : langue', { skip: skip ?? false }, () => {
  let bench;
  before(async () => { bench = await startBench(); });
  after(async () => { await bench?.stop(); });

  test('premier lancement en anglais ; le sélecteur en haut à droite passe en français, et le choix reste', async () => {
    const page = await bench.open(undefined, { lang: null });
    assert.equal(await page.getAttribute('html', 'lang'), 'en');
    const sel = page.locator('.topbar #lang-select');
    assert.equal(await sel.count(), 1);
    assert.equal(await sel.inputValue(), 'en');
    assert.equal((await page.innerText('[data-t-game]')).trim(), 'Your game');
    assert.equal((await page.innerText('[data-github]')).trim(), 'GitHub page');
    assert.match(await page.innerText('#build-select'), /intended version/);
    // En haut à droite : à droite de « Mettre à jour ».
    const [u, l] = await Promise.all([page.locator('[data-update]').boundingBox(), sel.boundingBox()]);
    assert.ok(l.x > u.x, 'le sélecteur est à droite du bouton de mise à jour');

    await sel.selectOption('fr');
    assert.equal(await page.getAttribute('html', 'lang'), 'fr');
    assert.equal((await page.innerText('[data-t-game]')).trim(), 'Ton jeu');
    assert.equal((await page.innerText('[data-github]')).trim(), 'Page GitHub');
    assert.match(await page.innerText('#build-select'), /version prévue/);

    await page.reload(); await page.waitForSelector('[data-nav-domain]');
    assert.equal(await page.locator('#lang-select').inputValue(), 'fr');
    assert.equal((await page.innerText('[data-t-game]')).trim(), 'Ton jeu');
    assert.deepEqual(page.errors, []);
  });
});

// ---------------------------------------------------------------- écran principal en anglais (main.js)
// Chaque écran : des libellés anglais clés, et AUCUN mot français dans tout ce qui se lit (texte, infobulles title,
// aria-label, options des listes), moteur, catalogue et autres fichiers compris (tous traduits et fusionnés).
// Seuls sont retirés avant la recherche : noms des mods, de leurs variantes et des presets, le choix « Français »
// du sélecteur de langue, et les chemins (<code>).
const AIC = 'nexus:cyberpunk2077:35436'; // AI Companions, épinglé dans un profil neuf
const NAMES = [...catalog.mods.map((m) => m.name), ...catalog.mods.flatMap((m) => (m.variants ?? []).map((v) => v.name)), ...catalog.presets.map((p) => p.name), 'Français']
  .sort((a, b) => b.length - a.length);
const FRENCH = /[éèêëàâîïôûùçœ]|\b(le|la|les|des|du|une|et|est|pas|avec|sans|ton|tes|ta|pour|dans|sur|qui|que|aux|cette|mais|très|jeu|choix|aucun|aucune|rien|cocher|fiche|réglage|mods? cochés?)\b/i;

// Tout le texte lisible de la page, noms propres retirés.
async function readable(page) {
  const raw = await page.evaluate(() => {
    const out = [document.body.innerText];
    document.querySelectorAll('[title], [aria-label]').forEach((e) => { if (e.title) out.push(e.title); if (e.getAttribute('aria-label')) out.push(e.getAttribute('aria-label')); });
    document.querySelectorAll('code').forEach((e) => out.push(`\u0000${e.innerText}`));
    return out.join('\n');
  });
  let text = raw.split('\n').filter((l) => !l.startsWith('\u0000')).join('\n');
  for (const n of NAMES) text = text.split(n).join(' ');
  return text;
}
async function frenchLines(page) {
  const lines = (await readable(page)).split('\n').map((l) => l.trim()).filter(Boolean);
  return [...new Set(lines.filter((l) => FRENCH.test(l)))];
}
const shown = (page, sel) => page.locator(sel).evaluateAll((l) => l.map((e) => e.innerText.trim()));
const openAll = (page) => page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; }));

describe('interface : écran principal en anglais', { skip: skip ?? false }, () => {
  let bench;
  before(async () => { bench = await startBench(); });
  after(async () => { await bench?.stop(); });

  test('barre latérale, Vue d\'ensemble et barre d\'état', async () => {
    const page = await bench.open(undefined, { lang: 'en' });
    await page.click('[data-tab="impact"]');
    assert.equal((await page.innerText('#view h1')).trim(), 'Overview');
    assert.equal((await page.innerText('[data-tab="impact"]')).trim(), 'Overview');
    assert.equal((await page.innerText('[data-tab="telechargements"]')).trim(), 'Downloads');
    assert.equal((await page.innerText('[data-tab="reglages"]')).trim(), 'Settings');
    assert.equal((await page.innerText('[data-tab="profil"]')).trim(), 'My profile');
    const view = await page.innerText('#view');
    assert.match(view, /What changes in the game/);
    assert.match(view, /Load on your PC/);
    assert.match(await page.innerText('#statusbar .facts'), /\d+ mods picked/);
    const text = `${await page.innerText('#side')}\n${view}\n${await page.innerText('#statusbar .facts')}`;
    assert.deepEqual(await frenchLines(page), []);
    assert.equal(await page.getAttribute('#side', 'aria-label'), 'Main navigation');
    assert.equal(await page.getAttribute('#modal [data-close]', 'aria-label'), 'Close');
    assert.deepEqual(page.errors, []);
  });

  test('un module : objectif, conseil, liste des mods, ce qui change', async () => {
    const page = await bench.open(undefined, { lang: 'en' });
    await goModule(page, 'population');
    assert.match(await page.innerText('#view .mhead p'), /^Goal: /);
    assert.match(await page.innerText('#view .reco'), /^(Recommended: |No mod group)/);
    assert.match(await page.innerText('#view table.mods thead'), /Verdict/);
    const verdicts = await shown(page, '#view table.mods .st');
    const EN = ['clashes', 'picked', 'can add', "doesn't work", 'possible clash', 'duplicate', 'replaced', 'set aside', 'not rated'];
    assert.ok(verdicts.length && verdicts.every((v) => EN.includes(v)), `avis : ${verdicts}`);
    const view = await page.innerText('#view');
    assert.match(view, /The mods/);
    assert.match(view, /What changes in the game/);
    assert.deepEqual(await frenchLines(page), []);
    assert.deepEqual(page.errors, []);
  });

  test('Presets : cartes, liste ON/OFF, par catégorie', async () => {
    const page = await bench.open(undefined, { lang: 'en' });
    await page.click('[data-tab="presets"]');
    assert.equal((await page.innerText('#view h1')).trim(), 'Presets');
    const offers = await page.innerText('#view .offers');
    assert.match(offers, /mods on/);
    assert.match(offers, /The base game: no mods, everything OFF\./);
    assert.deepEqual([...new Set(await shown(page, '#view .offers .ochoose'))], ['Choose']);
    assert.deepEqual(await shown(page, '#view .offers .onow'), ['✓ your current pick']);
    assert.match(await page.innerText('#view .mlayout h2'), /^ESSENTIALS mods/);
    assert.equal((await page.innerText('#view .pgrp-h [data-open-module="graphismes"]')).trim(), 'Graphics');
    const view = await page.innerText('#view');
    assert.match(view, /By category/);
    assert.deepEqual(await frenchLines(page), []);
    assert.deepEqual(page.errors, []);
  });

  test('Graphismes : modes, carte graphique, liste, qui passe avant qui', async () => {
    const page = await bench.open(undefined, { lang: 'en' });
    await goModule(page, 'graphismes');
    assert.match(await page.innerText('#view .mhead p'), /^Goal: /);
    assert.match(await page.innerText('#view .gpu'), /^Graphics card/);
    const offers = await page.innerText('#view .offers');
    assert.match(offers, /The base game's look, with no graphics mods\./);
    assert.match(offers, /all graphics cards/);
    assert.match(offers, /recommended for you/);
    const view = await page.innerText('#view');
    assert.match(view, /Picked mods/);
    assert.match(view, /Not picked \(\d+\)/);
    assert.match(view, /Smoothness: /);
    assert.match(view, /Memory: /);
    await openAll(page);
    assert.deepEqual(await frenchLines(page), []);
    assert.deepEqual(page.errors, []);
  });

  test('fiche d\'un mod', async () => {
    const page = await bench.open(undefined, { lang: 'en' });
    await goModule(page, 'relations');
    await page.click(`#view [data-sheet="${AIC}"]`);
    await waitModal(page);
    const body = await page.innerText('#modal-body');
    for (const en of ['Mod version', 'Needs', 'Link', 'What it changes on its own in the game', 'With the other mods', 'With your mods', 'All its links', 'Your study']) {
      assert.ok(body.includes(en), `fiche : « ${en} » manque`);
    }
    assert.deepEqual(await frenchLines(page), []);
    assert.deepEqual(page.errors, []);
  });

  test('Profil : sections, boutons, nouvelles entrées du journal', async () => {
    const page = await bench.open(undefined, { lang: 'en' });
    await page.click('[data-tab="profil"]');
    assert.equal((await page.innerText('#view h1')).trim(), 'Profile');
    const view = await page.innerText('#view');
    for (const en of ['History', 'Last install', 'Installed mods', 'Always kept', 'Set aside', 'Save to a file', 'Open a file', 'Reset everything', 'Profile created']) {
      assert.ok(view.includes(en), `profil : « ${en} » manque`);
    }
    assert.equal(await page.inputValue('#profile-name'), 'My profile');
    assert.deepEqual(await frenchLines(page), []);
    assert.deepEqual(page.errors, []);
  });

  test('tous les écrans, chaque loadout, fenêtres de la note et des autres choix, fiches dans les deux portées : aucun mot français', async () => {
    const page = await bench.open(undefined, { lang: 'en' });
    const found = new Set();
    const collect = async (where) => { for (const l of await frenchLines(page)) found.add(`${where} : ${l}`); };
    const modal = async (sel, where) => {
      if (!(await page.evaluate((s) => { const e = document.querySelector(s); e?.click(); return !!e; }, sel))) return;
      await waitModal(page); await collect(where);
      await page.evaluate(() => document.querySelector('#modal').close());
    };
    const screens = [['impact', () => page.click('[data-tab="impact"]')], ['presets', () => page.click('[data-tab="presets"]')],
      ['profil', () => page.click('[data-tab="profil"]')], ['telechargements', () => page.click('[data-tab="telechargements"]')],
      ['reglages', () => page.click('[data-tab="reglages"]')],
      ...(await page.$$eval('[data-nav-domain]', (l) => l.map((e) => e.dataset.navDomain))).map((d) => [d, () => goModule(page, d)])];
    for (const preset of ['', 'vanilla', 'complete', 'essentials']) {
      await page.click('[data-tab="presets"]');
      await page.evaluate((p) => document.querySelector(`[data-preset="${p}"]`)?.click(), preset);
      for (const [name, go] of screens) {
        await go(); await openAll(page);
        await collect(`${preset || 'custom'}/${name}`);
        await modal('[data-score-detail]', `${name}/note`);
        await modal('[data-alternatives]', `${name}/autres choix`);
        await modal('[data-problems]', `${name}/problèmes`);
      }
    }
    for (const m of catalog.mods) {
      await goModule(page, m.domains[0]); await openAll(page);
      if (!(await page.evaluate((id) => { const b = document.querySelector(`#view [data-sheet="${CSS.escape(id)}"]`); b?.click(); return !!b; }, m.id))) continue;
      await waitModal(page); await collect(`fiche ${m.name}`);
      await page.click('#modal [data-scope="mod"]'); await collect(`fiche ${m.name}, tous ses liens`);
      await page.click('#modal [data-scope="combo"]');
      await page.evaluate(() => document.querySelector('#modal').close());
    }
    assert.deepEqual([...found], []);
    assert.deepEqual(page.errors, []);
  });

  test('barre d\'action : le message d\'Installer garde des boutons anglais', async () => {
    const page = await bench.open(undefined, { lang: 'en' });
    await page.click('#statusbar [data-install]');
    await page.waitForSelector('#statusbar [data-bar-msg]');
    assert.equal((await page.innerText('#statusbar [data-bar-msg] [data-tab="reglages"]')).trim(), 'Open Settings');
    assert.equal((await page.innerText('#statusbar [data-bar-msg-close]')).trim(), 'Close');
    assert.deepEqual(page.errors, []);
  });

  test('basculer en français puis en anglais redessine l\'écran courant', async () => {
    const page = await bench.open(undefined, { lang: 'en' });
    await goModule(page, 'population');
    await page.selectOption('#lang-select', 'fr');
    assert.match(await page.innerText('#view .mhead p'), /^Objectif : /);
    assert.equal((await page.innerText('[data-tab="impact"]')).trim(), "Vue d'ensemble");
    assert.match(await page.innerText('#statusbar .facts'), /mods choisis/);
    await page.selectOption('#lang-select', 'en');
    assert.match(await page.innerText('#view .mhead p'), /^Goal: /);
    assert.equal((await page.innerText('[data-tab="impact"]')).trim(), 'Overview');
    await page.click('[data-tab="presets"]');
    await page.selectOption('#lang-select', 'fr');
    assert.match(await page.innerText('#view .offers'), /mods activés/);
    await page.selectOption('#lang-select', 'en');
    assert.match(await page.innerText('#view .offers'), /mods on/);
    assert.deepEqual(page.errors, []);
  });

  for (const vw of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    test(`rien ne déborde en anglais à ${vw.width} px`, async () => {
      const page = await bench.open(vw, { lang: 'en' });
      const width = () => page.evaluate(() => document.documentElement.scrollWidth);
      const screens = [['impact', () => page.click('[data-tab="impact"]')], ['population', () => goModule(page, 'population')],
        ['presets', () => page.click('[data-tab="presets"]')], ['graphismes', () => goModule(page, 'graphismes')], ['profil', () => page.click('[data-tab="profil"]')]];
      for (const [name, go] of screens) {
        await go();
        assert.ok(await width() <= vw.width, `${name} : scrollWidth ${await width()} > ${vw.width}`);
      }
      assert.deepEqual(page.errors, []);
    });
  }
});
