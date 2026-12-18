// Choix d'installation (voix, langues…) : dans Téléchargements, sous la ligne du mod (spec §20 point 32 ; avant :
// fenêtre « Installer la sélection », retirée). Le bouton Installer de la barre est vérifié dans barre.test.mjs ;
// l'installation réelle (application) de bout en bout avec le binaire Linux (docs/launcher.md).
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skipReason, startBench } from './harness.mjs';

const skip = await skipReason();
const AIC = 'nexus:cyberpunk2077:35436';
const voice = (page, id) => page.locator(`input[data-ichoice-mod="${AIC}"][data-ichoice-id="voice"][value="${id}"]`);
const lang = (page, id) => page.locator(`input[data-ichoice-mod="${AIC}"][data-ichoice-id="lang"][value="${id}"]`);
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('mem.profile.v1')));
const rowText = (page) => page.innerText(`[data-dl-row="${AIC}"]`);

async function openChoices(page) {
  await page.click('[data-tab="telechargements"]');
  await page.locator(`[data-dl-choices="${AIC}"]`).waitFor();
}

describe('interface : choix d\'installation', { skip: skip ?? false }, () => {
  let bench;
  before(async () => { bench = await startBench(); });
  after(async () => { await bench?.stop(); });

  test('Téléchargements montre les choix d\'AI Companions sous sa ligne, avec le conseil', async () => {
    const page = await bench.open();
    await openChoices(page);
    const txt = await rowText(page);
    for (const s of ['AI Companions : Voix', 'Omni Voices', 'Pocket', 'Packs de langue', 'Cerveau de l\'IA', 'conseillé pour toi'])
      assert.ok(txt.includes(s), `« ${s} » absent de la ligne d'AI Companions`);
    // Navigateur de test : carte graphique non trouvée, donc Pocket et le service en ligne sont conseillés.
    assert.equal(await voice(page, 'pocket').isChecked(), true);
    assert.equal(await page.locator('[data-dl-choices]').count(), 1, 'seul AI Companions a des choix');
    assert.equal(await page.locator('[data-dl-row="fw:omni-voices-engine"]').count(), 0, 'pas d\'outil Omni Voices avec Pocket');
    assert.ok(!/Installer la sélection/.test(await page.innerText('main')));
    assert.deepEqual(page.errors, []);
  });

  test('changer la voix ajoute l\'outil hors du jeu, reste dans le profil ; jamais zéro pack de langue', async () => {
    const page = await bench.open();
    await openChoices(page);
    const n0 = await page.$eval('#statusbar [data-install]', (e) => Number(e.dataset.count));
    await voice(page, 'omni').check();
    await page.locator('[data-dl-row="fw:omni-voices-engine"]').waitFor();
    assert.match(await page.innerText('[data-dl-row="fw:omni-voices-engine"]'), /Outil nécessaire pour AI Companions : Omni Voices/);
    assert.match(await rowText(page), /Tu as choisi autre chose/);
    assert.equal((await stored(page)).installChoices[AIC].voice, 'omni');
    assert.equal(await page.$eval('#statusbar [data-install]', (e) => Number(e.dataset.count)), n0, 'un outil hors du jeu ne compte pas : CBModTune ne l\'installe pas');
    const on = [];
    for (const id of ['fr', 'en', 'de', 'es']) if (await lang(page, id).isChecked()) on.push(id);
    for (const id of on.slice(0, -1)) { await lang(page, id).uncheck(); await page.waitForTimeout(50); }
    await lang(page, on.at(-1)).click();
    assert.equal(await lang(page, on.at(-1)).isChecked(), true, 'le dernier pack de langue ne peut pas être enlevé');
    const saved = (await stored(page)).installChoices[AIC].lang;
    assert.ok(saved === undefined || saved.length >= 1, `jamais zéro pack de langue enregistré (obtenu ${JSON.stringify(saved)})`);
    await page.reload();
    await page.waitForSelector('[data-nav-domain]');
    await openChoices(page);
    assert.equal(await voice(page, 'omni').isChecked(), true, 'le choix est gardé');
    await page.click(`[data-ichoice-reset="${AIC}"][data-ichoice-id="voice"]`);
    assert.equal(await voice(page, 'pocket').isChecked(), true, 'Revenir au conseil');
    assert.deepEqual(page.errors, []);
  });

  test('un ancien récap d\'essai (avant l\'installation réelle) est oublié sans erreur', async () => {
    const page = await bench.open();
    await page.evaluate((aic) => localStorage.setItem('mem.profile.v1', JSON.stringify({ schema: 1, name: 'Ancien', build: '2.5', installed: [aic], selection: [aic], pinned: [aic], excluded: [],
      lastInstall: { date: '2026-12-18T10:00:00.000Z', build: '2.5', added: 1, removed: 0, demo: true, choices: [], deps: [], missing: [], reserves: [], byFolder: [] } })), AIC);
    await page.reload();
    await page.waitForSelector('[data-nav-domain]');
    assert.equal((await stored(page)).lastInstall, null);
    await page.click('[data-tab="profil"]');
    assert.match(await page.innerText('#view'), /Aucune pour l'instant/);
    assert.deepEqual(page.errors, []);
  });

  test('un ancien profil sans ces champs se relit sans erreur', async () => {
    const page = await bench.open();
    await page.evaluate((aic) => localStorage.setItem('mem.profile.v1', JSON.stringify({ schema: 1, name: 'Ancien', build: '2.5', installed: [aic], selection: [aic], pinned: [aic], excluded: [],
      installChoices: { [aic]: { voice: 'inconnue', lang: ['xx'] }, 'mod:fantome': { a: 'b' } }, installedDeps: ['red4ext', 'fantome'], lastInstall: { date: 'pas une date' } })), AIC);
    await page.reload();
    await page.waitForSelector('[data-nav-domain]');
    await openChoices(page);
    assert.equal(await voice(page, 'pocket').isChecked(), true, 'choix inconnu écarté : conseil appliqué');
    const p = await stored(page);
    assert.deepEqual(p.installedDeps, ['red4ext']);
    assert.equal(p.lastInstall, null);
    assert.deepEqual(page.errors, []);
  });

  test('mobile 390 px : les choix tiennent dans la largeur', async () => {
    const page = await bench.open({ width: 390, height: 844 });
    await openChoices(page);
    const f = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, row: (() => { const r = document.querySelector('[data-dl-choices]'); return r.scrollWidth - r.clientWidth; })() }));
    assert.ok(f.doc <= 390 && f.row <= 0, JSON.stringify(f));
    assert.deepEqual(page.errors, []);
  });
});
