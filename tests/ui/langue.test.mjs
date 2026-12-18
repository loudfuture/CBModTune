// Langue : anglais par défaut, sélecteur en haut à droite, choix gardé (site/js/i18n.js, spec §20 point 37).
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skipReason, startBench } from './harness.mjs';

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
