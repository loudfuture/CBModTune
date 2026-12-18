// Saves des loadouts (§20 point 36) : on modifie un loadout, on en change, on revient → on choisit sa version
// ou la version d'origine, sur la carte du loadout dans Presets.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skipReason, startBench, statusText } from './harness.mjs';

const skip = await skipReason();
const isOn = (page, id) => page.locator(`[data-toggle="${id}"]`).first().isChecked();
const pressed = (page, k) => page.getAttribute(`[data-preset="${k}"]`, 'aria-pressed');
// Un mod ON, décochable (pas épinglé), dans la liste du loadout actif.
const firstOnMod = (page) => page.$eval('.pmod.on input[data-toggle]:not(:disabled)', (e) => e.dataset.toggle);
const barLine = async (page) => (await statusText(page)).replace(/\s+/g, ' ');

async function roundTrip(page, key, other) {
  await page.click(`[data-preset="${key}"]`);
  assert.equal(await pressed(page, key), 'true');
  // Rien changé : en revenant, un seul bouton, comme avant.
  await page.click(`[data-preset="${other}"]`);
  assert.equal(await page.locator(`[data-preset-resume="${key}"]`).count(), 0, 'pas de save sans changement');
  await page.click(`[data-preset="${key}"]`);

  const id = await firstOnMod(page);
  await page.locator(`[data-toggle="${id}"]`).first().click();
  assert.equal(await isOn(page, id), false);
  assert.equal(await pressed(page, key), 'true', 'décocher un mod ne change pas de loadout');
  const barMine = await barLine(page);

  await page.click(`[data-preset="${other}"]`);
  const resume = page.locator(`[data-preset-resume="${key}"]`);
  assert.equal(await resume.count(), 1, 'au retour, « Reprendre ma version » est proposé');
  assert.match(await resume.innerText(), /Reprendre ma version\s+\(1 changement\)/);
  assert.match(await page.locator(`[data-preset="${key}"]`).innerText(), /Version d'origine/);

  // Gardé dans le profil : survit à un rechargement.
  await page.reload();
  await page.waitForSelector('[data-preset-resume]');

  await page.click(`[data-preset-resume="${key}"]`);
  assert.equal(await pressed(page, key), 'true');
  assert.equal(await isOn(page, id), false, '« Reprendre » remet le mod décoché');
  assert.equal(await barLine(page), barMine, 'la barre d\'action suit la sélection reprise');

  await page.click(`[data-preset="${other}"]`);
  assert.equal(await page.locator(`[data-preset-resume="${key}"]`).count(), 1, 'la version reprise est de nouveau gardée');
  await page.click(`[data-preset="${key}"]`); // Version d'origine
  assert.equal(await pressed(page, key), 'true');
  assert.equal(await isOn(page, id), true, '« Version d\'origine » remet l\'original');

  // Version d'origine n'efface pas la save tant qu'on ne la remplace pas par de nouveaux changements.
  await page.click(`[data-preset="${other}"]`);
  assert.equal(await page.locator(`[data-preset-resume="${key}"]`).count(), 1, 'la save reste après « Version d\'origine »');
  await page.click(`[data-preset-resume="${key}"]`);
  assert.equal(await isOn(page, id), false);
  return id;
}

describe('interface : saves des loadouts', { skip: skip ?? false }, () => {
  let bench;
  before(async () => { bench = await startBench(); });
  after(async () => { await bench?.stop(); });

  test('ESSENTIALS : décocher, passer à COMPLETE, revenir → reprendre ma version ou l\'origine', async () => {
    const page = await bench.open();
    await page.click('[data-tab="presets"]');
    await roundTrip(page, 'essentials', 'complete');
    assert.deepEqual(page.errors, []);
  });

  test('Custom : même chose', async () => {
    const page = await bench.open();
    await page.click('[data-tab="presets"]');
    await roundTrip(page, '', 'essentials');
    assert.deepEqual(page.errors, []);
  });

  test('en anglais : « Resume my version (N changes) » et « Original version »', async () => {
    const page = await bench.open(undefined, { lang: 'en' });
    await page.click('[data-tab="presets"]');
    const id = await firstOnMod(page);
    await page.locator(`[data-toggle="${id}"]`).first().click();
    const id2 = await page.$eval('.pmod.on input[data-toggle]:not(:disabled)', (e) => e.dataset.toggle);
    await page.locator(`[data-toggle="${id2}"]`).first().click();
    await page.click('[data-preset="complete"]');
    assert.match(await page.locator('[data-preset-resume="essentials"]').innerText(), /Resume my version\s+\(2 changes\)/);
    assert.match(await page.locator('[data-preset="essentials"]').innerText(), /Original version/);
    assert.deepEqual(page.errors, []);
  });

  test('la save garde aussi le mode graphique', async () => {
    const page = await bench.open();
    await page.click('[data-nav-domain="graphismes"]');
    await page.click('[data-mode="premium"][aria-pressed]');
    await page.click('[data-tab="presets"]');
    await page.click('[data-preset="complete"]');
    await page.click('[data-nav-domain="graphismes"]');
    await page.click('[data-mode="essential"][aria-pressed]');
    await page.click('[data-tab="presets"]');
    assert.equal(await page.locator('[data-preset-resume="essentials"]').count(), 1);
    await page.click('[data-preset-resume="essentials"]');
    await page.click('[data-nav-domain="graphismes"]');
    assert.equal(await page.getAttribute('[data-mode="premium"][aria-pressed]', 'aria-pressed'), 'true', 'mode Superbe repris');
    assert.deepEqual(page.errors, []);
  });
});
