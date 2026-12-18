// Bouton « Mettre à jour » (site/js/updater.js) servi depuis site/ : ni manifeste ni version.json.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skipReason, startBench } from './harness.mjs';

const skip = await skipReason();

describe('interface : bouton de mise à jour', { skip: skip ?? false }, () => {
  let bench;
  before(async () => { bench = await startBench(); });
  after(async () => { await bench?.stop(); });

  test('le bouton est dans la barre du haut ; sans fichiers de mise à jour, un clic dit « Vérification impossible ici » sans erreur JS', async () => {
    const page = await bench.open();
    const btn = page.locator('.topbar [data-update]');
    assert.equal(await btn.count(), 1);
    assert.equal((await btn.innerText()).trim(), 'Mettre à jour');
    assert.equal(await page.evaluate(() => typeof window.Neutralino), 'undefined', 'le client Neutralino ne doit pas être chargé dans le navigateur');
    assert.equal(await page.locator('[data-update-dev]').isVisible(), false, 'le bouton dev reste caché hors de l\'application du PC du développeur');

    await btn.click();
    await page.waitForFunction(() => document.querySelector('[data-update-msg]').textContent.trim() !== '');
    assert.equal((await page.innerText('[data-update-msg]')).trim(), 'Vérification impossible ici.');
    assert.equal(await btn.isEnabled(), true);
    // Les 404 attendus (manifeste, version.json) sont des messages réseau, pas des erreurs JS.
    assert.deepEqual(page.errors.filter((e) => !/Failed to load resource/.test(e)), []);
  });
});
