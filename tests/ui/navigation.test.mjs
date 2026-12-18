// Parcours sans erreur JS, cocher / décocher, presets, fiche d'un mod.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skipReason, startBench, navDomains, goModule, statusText, waitModal, closeModal } from './harness.mjs';

const skip = await skipReason();

describe('interface : navigation', { skip: skip ?? false }, () => {
  let bench;
  before(async () => { bench = await startBench(); });
  after(async () => { await bench?.stop(); });

  test('chaque module, Vue d\'ensemble et Profil : aucune erreur JS ; plus de menu Combinaisons', async () => {
    const page = await bench.open();
    const domains = await navDomains(page);
    assert.ok(domains.length >= 2, `menu des modules attendu, obtenu ${domains.length} entrée(s)`);
    for (const d of domains) {
      await goModule(page, d);
      assert.ok(await page.$('#view *'), `module ${d} : vue vide`);
    }
    assert.equal(await page.locator('[data-tab="combinaisons"]').count(), 0, 'le menu Combinaisons est retiré');
    for (const t of ['impact', 'profil']) {
      await page.click(`[data-tab="${t}"]`);
      assert.ok(await page.$('#view *'), `onglet ${t} : vue vide`);
    }
    assert.deepEqual(page.errors, []);
  });

  test('cocher puis décocher un mod change la sélection', async () => {
    const page = await bench.open();
    await goModule(page, 'population');
    const box = page.locator('.mrow [data-toggle]:not(:checked):not(:disabled)').first();
    const id = await box.getAttribute('data-toggle');
    assert.ok(id, 'aucun mod décoché disponible dans Population');
    const num = (s) => Number(s.match(/(\d+)\s*mods?\b/i)?.[1] ?? NaN);
    const before0 = await statusText(page);

    await page.click(`[data-toggle="${id}"]`);
    assert.equal(await page.locator(`[data-toggle="${id}"]`).isChecked(), true);
    const after1 = await statusText(page);
    assert.notEqual(after1, before0, 'la barre d\'état doit refléter l\'ajout');
    if (!Number.isNaN(num(before0))) assert.equal(num(after1), num(before0) + 1, `sélection : ${before0} → ${after1}`);

    await page.click(`[data-toggle="${id}"]`);
    assert.equal(await page.locator(`[data-toggle="${id}"]`).isChecked(), false);
    assert.equal(await statusText(page), before0, 'décocher doit rendre l\'état initial');
    assert.deepEqual(page.errors, []);
  });

  test('fiche d\'un mod : [data-sheet] ouvre la fenêtre, la croix la ferme', async () => {
    const page = await bench.open();
    await goModule(page, 'population');
    await page.locator('[data-sheet]').first().click();
    await waitModal(page, true);
    assert.ok((await page.innerText('#modal')).trim().length > 0, 'fiche vide');
    await closeModal(page);
    assert.deepEqual(page.errors, []);
  });

  test('presets : choisis dans l\'onglet Presets, un preset réduit la liste des mods affichés', async () => {
    const page = await bench.open();
    assert.equal(await page.locator('#preset-select').count(), 0, 'plus de menu déroulant des presets en haut');
    await page.click('[data-tab="presets"]');
    const values = await page.$$eval('[data-preset]', (l) => l.map((o) => o.dataset.preset));
    assert.ok(values.includes(''), 'offre Custom attendue');
    assert.ok(values.some((v) => v), 'au moins un preset attendu');
    const domains = await navDomains(page);
    const visibleRows = async () => {
      let n = 0;
      for (const d of domains) { await goModule(page, d); n += await page.locator('.mrow').count(); }
      return n;
    };
    const choose = async (v) => {
      await page.click('[data-tab="presets"]');
      await page.click(`[data-preset="${v}"]`);
      assert.equal(await page.getAttribute(`[data-preset="${v}"]`, 'aria-pressed'), 'true', `offre ${v || 'Custom'} active`);
    };
    // Au départ : ESSENTIALS (et graphismes Beau). On part de Custom pour avoir toute la liste.
    assert.equal(await page.getAttribute('[data-preset="essentials"]', 'aria-pressed'), 'true', 'ESSENTIALS choisi au départ');
    await choose('');
    const full = await visibleRows();
    assert.ok(full > 0, 'aucune ligne de mod sans preset');
    // Vanilla montre tous les mods (sur OFF, voir vanilla.test.mjs) : il ne réduit pas la liste.
    for (const v of values.filter((x) => x && x !== 'vanilla')) {
      await choose(v);
      const n = await visibleRows();
      assert.ok(n < full, `preset ${v} : ${n} mods affichés, attendu moins que ${full}`);
    }
    await choose('');
    assert.equal(await visibleRows(), full, 'revenir à Custom rend toute la liste');
    assert.deepEqual(page.errors, []);
  });
});
