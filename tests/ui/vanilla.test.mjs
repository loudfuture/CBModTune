// Vanilla : premier choix dans Presets et dans Graphismes ; le jeu de base, tout sur OFF.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skipReason, startBench, goModule } from './harness.mjs';

const skip = await skipReason();
const checked = (page) => page.$$eval('input[data-toggle]:checked', (l) => l.length);
const sideLabel = (page, sel) => page.$eval(sel, (e) => e.querySelector('.dn')?.textContent.trim());

describe('interface : vanilla', { skip: skip ?? false }, () => {
  let bench;
  before(async () => { bench = await startBench(); });
  after(async () => { await bench?.stop(); });

  test('Presets : Vanilla en premier, tout sur OFF, graphismes compris ; cocher un mod passe en Custom', async () => {
    const page = await bench.open();
    await page.click('[data-tab="presets"]');
    const order = await page.$$eval('[data-preset]', (l) => l.map((e) => e.dataset.preset));
    assert.equal(order[0], 'vanilla', `Vanilla doit être le premier choix, obtenu ${order}`);
    assert.equal(order.at(-1), '', 'Custom reste tout à droite');
    await page.click('[data-preset="vanilla"]');
    assert.equal(await page.getAttribute('[data-preset="vanilla"]', 'aria-pressed'), 'true');
    assert.equal(await checked(page), 0, 'aucun mod ne doit rester coché');
    assert.ok(await page.$$eval('.pmod.off', (l) => l.length) > 0, 'les mods restent visibles, sur OFF');
    assert.equal(await sideLabel(page, '[data-tab="presets"]'), 'Vanilla');
    assert.equal(await sideLabel(page, '[data-nav-domain="graphismes"]'), 'Vanilla');
    await page.locator('input[data-toggle]').first().click();
    assert.equal(await page.getAttribute('[data-preset=""]', 'aria-pressed'), 'true', 'cocher un mod doit passer en Custom');
    assert.equal(await checked(page), 1, 'seul le mod coché à la main est actif');
    await page.click('[data-preset="vanilla"]');
    await page.click('[data-preset="essentials"]');
    assert.notEqual(await sideLabel(page, '[data-nav-domain="graphismes"]'), 'Vanilla', 'en sortant de Vanilla, les graphismes reprennent un mode');
    assert.deepEqual(page.errors, []);
  });

  test('au départ : preset ESSENTIALS et graphismes Beau', async () => {
    const page = await bench.open();
    await page.click('[data-tab="presets"]');
    assert.equal(await page.getAttribute('[data-preset="essentials"]', 'aria-pressed'), 'true', 'ESSENTIALS choisi');
    await goModule(page, 'graphismes');
    assert.equal(await page.getAttribute('[data-mode="essential"][aria-pressed]', 'aria-pressed'), 'true', 'mode Beau choisi');
    assert.equal(await sideLabel(page, '[data-nav-domain="graphismes"]'), 'Beau');
    assert.equal((await page.locator('#build-select option:checked').innerText()).trim(), '2.5 · version prévue', 'CBModTune est pensé pour la 2.5');
    // Finition : la souris ne surligne pas le contenu ; les champs restent sélectionnables.
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('main, .page, body')).userSelect), 'none');
    await page.click('[data-tab="reglages"]');
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#nx-key')).userSelect), 'text', 'la clé Nexus se colle et se sélectionne');
    assert.deepEqual(page.errors, []);
  });

  test('Graphismes : Vanilla en premier, aucun mod graphique', async () => {
    const page = await bench.open();
    await goModule(page, 'graphismes');
    const order = await page.$$eval('[data-mode][aria-pressed]', (l) => l.map((e) => e.dataset.mode));
    assert.equal(order[0], 'vanilla', `Vanilla doit être le premier mode, obtenu ${order}`);
    await page.click('[data-mode="vanilla"][aria-pressed]');
    assert.equal(await page.getAttribute('[data-mode="vanilla"][aria-pressed]', 'aria-pressed'), 'true');
    assert.equal(await page.$$eval('.glist input[data-toggle]:checked', (l) => l.length), 0);
    assert.equal(await sideLabel(page, '[data-nav-domain="graphismes"]'), 'Vanilla');
    assert.deepEqual(page.errors, []);
  });
});
