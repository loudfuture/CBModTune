// Problèmes bloquants : conflit confirmé et version du jeu non prise en charge.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skipReason, startBench, goModule, problemCount, setMod, waitModal, closeModal, modName } from './harness.mjs';

const GANGS = 'nexus:cyberpunk2077:7233';
const STREET = 'nexus:cyberpunk2077:40195';
const REINF = 'nexus:cyberpunk2077:24243';
const skip = await skipReason();

describe('interface : blocages', { skip: skip ?? false }, () => {
  let bench;
  before(async () => { bench = await startBench(); });
  after(async () => { await bench?.stop(); });

  test('conflit Gangs of Night City × Street Life : bloquant, listé à l\'installation', async () => {
    const page = await bench.open();
    await goModule(page, 'population');
    assert.equal(await problemCount(page), 0, 'le profil de démonstration ne doit rien bloquer au départ');
    await setMod(page, STREET, false);
    await setMod(page, GANGS, false);
    assert.equal(await problemCount(page), 0);

    assert.equal(await setMod(page, GANGS, true), true);
    assert.equal(await setMod(page, STREET, true), true);
    assert.ok(await problemCount(page) >= 1, 'un problème bloquant attendu dans la barre d\'état');

    await page.locator('#statusbar [data-problems]').first().click();
    await waitModal(page, true);
    const txt = await page.innerText('#modal');
    for (const id of [GANGS, STREET]) assert.ok(txt.includes(modName(id)), `${modName(id)} absent de la fenêtre d'installation`);
    await closeModal(page);

    await setMod(page, STREET, false);
    assert.equal(await problemCount(page), 0, 'décocher l\'un des deux lève le blocage');
    assert.deepEqual(page.errors, []);
  });

  test('Reinforcements coché en version 2.5 : signalé bloquant', async () => {
    const page = await bench.open();
    await page.selectOption('#build-select', '2.5');
    await goModule(page, 'population');
    await setMod(page, REINF, false);
    const base = await problemCount(page);
    assert.equal(await setMod(page, REINF, true), true);
    assert.equal(await problemCount(page), base + 1, 'Reinforcements doit ajouter un problème bloquant');

    await page.locator('#statusbar [data-problems]').first().click();
    await waitModal(page, true);
    const txt = await page.innerText('#modal');
    assert.ok(txt.includes(modName(REINF)), 'Reinforcements absent de la fenêtre d\'installation');
    assert.match(txt, /2\.5/, 'la version bloquante doit être citée');
    await closeModal(page);
    assert.deepEqual(page.errors, []);
  });
});
