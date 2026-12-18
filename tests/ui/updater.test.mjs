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
    assert.equal(await page.locator('.topbar #updater button').count(), 1, 'un seul bouton de mise à jour');

    await btn.click();
    await page.waitForFunction(() => document.querySelector('[data-update-msg]').textContent.trim() !== '');
    assert.equal((await page.innerText('[data-update-msg]')).trim(), 'Vérification impossible ici.');
    assert.equal(await btn.isEnabled(), true);
    // Les 404 attendus (manifeste, version.json) sont des messages réseau, pas des erreurs JS.
    assert.deepEqual(page.errors.filter((e) => !/Failed to load resource/.test(e)), []);
  });

  test('un bouton « Page GitHub » à côté de « Mettre à jour » ouvre le dépôt dans un nouvel onglet', async () => {
    const page = await bench.open();
    const gh = page.locator('.topbar #updater a[data-github]');
    assert.equal(await gh.count(), 1);
    assert.equal((await gh.innerText()).trim(), 'Page GitHub');
    assert.equal(await gh.getAttribute('href'), 'https://github.com/loudfuture/CBModTune');
    assert.equal(await gh.getAttribute('target'), '_blank');
    assert.match(await gh.getAttribute('rel'), /noopener/);
    assert.match(await gh.getAttribute('class'), /\bbtn\b/);
    // Juste après « Mettre à jour », sur la même ligne.
    const [u, g] = await Promise.all([page.locator('[data-update]').boundingBox(), gh.boundingBox()]);
    assert.ok(g.x > u.x && Math.abs((g.y + g.height / 2) - (u.y + u.height / 2)) < 4, `positions ${JSON.stringify({ u, g })}`);
  });
});
