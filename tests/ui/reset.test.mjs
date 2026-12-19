// Profil : « Tout réinitialiser » (efface toutes les clés mem.*, revient au premier lancement), ligne « Sauvegarde »,
// anciens noms de profil par défaut (« Profil démo ») affichés comme le nom par défaut traduit.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skipReason, startBench } from './harness.mjs';

const skip = await skipReason();
const memKeys = (page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('mem.')).sort());

describe('interface : remise à zéro', { skip: skip ?? false }, () => {
  let bench;
  before(async () => { bench = await startBench(); });
  after(async () => { await bench?.stop(); });

  test('ligne Sauvegarde : « dans ce navigateur » (français et anglais)', async () => {
    let page = await bench.open();
    await page.click('[data-tab="profil"]');
    assert.match(await page.innerText('[data-save-location]'), /dans ce navigateur/);
    assert.match(await page.innerText('#view'), /Sauvegarde/);
    page = await bench.open(undefined, { lang: 'en' });
    await page.click('[data-tab="profil"]');
    assert.match(await page.innerText('[data-save-location]'), /in this browser/);
    assert.match(await page.innerText('#view'), /Save data/);
    assert.equal(await page.locator('[data-reset-all]').innerText(), 'Reset everything');
    assert.deepEqual(page.errors, []);
  });

  test('Tout réinitialiser, confirmé : profil neuf, langue anglaise, plus de dossier du jeu ni de clé Nexus', async () => {
    const page = await bench.open(); // en français
    await page.click('[data-tab="profil"]');
    await page.fill('#profile-name', 'Alice');
    await page.press('#profile-name', 'Enter');
    await page.locator('#profile-name').blur();
    await page.evaluate(() => {
      localStorage.setItem('mem.game.v1', JSON.stringify({ path: 'C:/Jeux/Cyberpunk 2077' }));
      localStorage.setItem('mem.nexus.v1', JSON.stringify({ key: 'cle-factice' }));
      localStorage.setItem('autre.cle', 'gardee');
    });
    assert.match(JSON.parse(await page.evaluate(() => localStorage.getItem('mem.profile.v1'))).name, /Alice/);
    assert.equal((await page.locator('[data-reset-all]').innerText()).trim(), 'Tout réinitialiser');

    let message = '';
    page.once('dialog', (d) => { message = d.message(); d.accept(); });
    await Promise.all([page.waitForEvent('load'), page.click('[data-reset-all]')]);
    await page.waitForSelector('[data-nav-domain]');
    assert.match(message, /Tout réinitialiser/);
    assert.match(message, /installs/);

    assert.equal(await page.getAttribute('html', 'lang'), 'en');
    const keys = await memKeys(page);
    assert.ok(!keys.includes('mem.game.v1'), 'dossier du jeu encore là');
    assert.ok(!keys.includes('mem.nexus.v1'), 'clé Nexus encore là');
    assert.ok(!keys.includes('mem.lang.v1'), 'langue encore là');
    assert.equal(await page.evaluate(() => localStorage.getItem('autre.cle')), 'gardee', 'seules les clés mem.* sont effacées');
    await page.click('[data-tab="profil"]');
    assert.equal(await page.inputValue('#profile-name'), 'My profile');
    assert.doesNotMatch(await page.innerText('#view'), /Alice/);
    assert.deepEqual(page.errors, []);
  });

  test('Tout réinitialiser, refusé : rien ne change', async () => {
    const page = await bench.open();
    await page.click('[data-tab="profil"]');
    await page.fill('#profile-name', 'Bob');
    await page.locator('#profile-name').blur();
    page.once('dialog', (d) => d.dismiss());
    await page.click('[data-reset-all]');
    await page.waitForTimeout(200);
    assert.equal(await page.inputValue('#profile-name'), 'Bob');
    assert.equal(await page.getAttribute('html', 'lang'), 'fr');
    assert.ok((await memKeys(page)).includes('mem.lang.v1'));
    assert.deepEqual(page.errors, []);
  });

  test('ancien nom par défaut « Profil démo » : affiché « Mon profil » / « My profile », sans être réécrit', async () => {
    const page = await bench.open();
    await page.evaluate(() => {
      const p = JSON.parse(localStorage.getItem('mem.profile.v1'));
      localStorage.setItem('mem.profile.v1', JSON.stringify({ ...p, name: 'Profil démo' }));
    });
    await page.reload(); await page.waitForSelector('[data-nav-domain]');
    await page.click('[data-tab="profil"]');
    assert.equal(await page.inputValue('#profile-name'), 'Mon profil');
    assert.doesNotMatch(await page.innerText('body'), /démo/);
    await page.locator('#lang-select').selectOption('en');
    assert.equal(await page.inputValue('#profile-name'), 'My profile');
    assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem('mem.profile.v1'))).name, 'Profil démo');
    assert.deepEqual(page.errors, []);
  });
});
