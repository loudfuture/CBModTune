// Fenêtre « Installer la sélection » : choix d'AI Companions, outils nécessaires, récap par dossier,
// essai d'installation et récap gardé dans le profil. Rien n'est écrit dans le jeu.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skipReason, startBench, waitModal, closeModal } from './harness.mjs';

const skip = await skipReason();
const AIC = 'nexus:cyberpunk2077:35436';
const voice = (page, id) => page.locator(`input[data-ichoice-mod="${AIC}"][data-ichoice-id="voice"][value="${id}"]`);
const lang = (page, id) => page.locator(`input[data-ichoice-mod="${AIC}"][data-ichoice-id="lang"][value="${id}"]`);
const modalText = (page) => page.innerText('#modal');
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('mem.profile.v1')));

// Compte Nexus simulé (forme gardée par nexus.js) : « Installer » en demande un.
const withAccount = (page) => page.evaluate(() => localStorage.setItem('mem.nexus.v1', JSON.stringify({ key: 'cle-de-test', name: 'Testeur', premium: false })));

async function openPlan(page) {
  await page.locator('#statusbar [data-plan]').first().click();
  await waitModal(page, true);
}

describe('interface : installation', { skip: skip ?? false }, () => {
  let bench;
  before(async () => { bench = await startBench(); });
  after(async () => { await bench?.stop(); });

  test('la fenêtre montre les choix d\'AI Companions, les outils et où vont les fichiers', async () => {
    const page = await bench.open();
    await openPlan(page);
    const txt = await modalText(page);
    for (const s of ['Tes choix', 'AI Companions : Voix', 'Omni Voices', 'Pocket', 'Packs de langue', 'Cerveau de l\'IA', 'conseillé pour toi', 'exemple inventé',
      'Les outils nécessaires', 'RED4ext', 'Ce qui sera copié, et où', 'Dans le dossier du jeu', 'Dossiers trouvés à l\'installation'])
      assert.ok(txt.includes(s), `« ${s} » absent de la fenêtre`);
    // Navigateur de test : carte graphique non trouvée, donc Pocket et le service en ligne sont conseillés.
    assert.equal(await voice(page, 'pocket').isChecked(), true);
    assert.match(txt, /voices\/pocket/);
    assert.ok(!txt.includes('omni-voices'), 'pas d\'outil Omni Voices avec Pocket');
    assert.ok((await page.locator('#modal [data-commit-profile]').innerText()).includes('Installer (essai)'));
    assert.deepEqual(page.errors, []);
  });

  test('changer la voix change les outils et le récap des fichiers, et reste dans le profil', async () => {
    const page = await bench.open();
    await openPlan(page);
    await voice(page, 'omni').check();
    await page.waitForFunction(() => document.querySelector('#modal').innerText.includes('omni-voices'));
    const txt = await modalText(page);
    assert.ok(txt.includes('Moteur de voix Omni Voices'), 'l\'outil d\'Omni Voices doit apparaître dans les dépendances');
    assert.ok(txt.includes('Hors du jeu'), 'un outil hors du jeu doit être listé à part');
    assert.ok(!/voices\/pocket/.test(txt), 'les voix Pocket ne sont plus copiées');
    assert.match(txt, /Tu as choisi autre chose/);
    assert.equal((await stored(page)).installChoices[AIC].voice, 'omni');
    // Packs de langue : jamais moins d'un.
    const on = [];
    for (const id of ['fr', 'en', 'de', 'es']) if (await lang(page, id).isChecked()) on.push(id);
    for (const id of on.slice(0, -1)) { await lang(page, id).uncheck(); await page.waitForTimeout(50); }
    await lang(page, on.at(-1)).click();
    assert.equal(await lang(page, on.at(-1)).isChecked(), true, 'le dernier pack de langue ne peut pas être enlevé');
    const saved = (await stored(page)).installChoices[AIC].lang;
    assert.ok(saved === undefined || saved.length >= 1, `jamais zéro pack de langue enregistré (obtenu ${JSON.stringify(saved)})`);
    await closeModal(page);
    await openPlan(page);
    assert.equal(await voice(page, 'omni').isChecked(), true, 'le choix est gardé');
    assert.deepEqual(page.errors, []);
  });

  test('sans compte Nexus, « Installer » affiche l\'erreur rouge et mène à Réglages ; « Télécharger les fichiers » mène aux téléchargements', async () => {
    const page = await bench.open();
    await openPlan(page);
    await page.click('#modal [data-commit-profile]');
    const err = page.locator('#modal .nexus-required');
    assert.equal(await err.isVisible(), true, 'erreur rouge visible');
    assert.match(await err.innerText(), /Pas de compte Nexus : ajoute ta clé dans Réglages/);
    assert.ok(!(await page.innerText('#modal-title')).includes('Récap'), 'pas de récap sans compte');
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('mem.profile.v1'))?.lastInstall ?? null), null, 'rien noté comme installé');
    await page.click('#modal .nexus-required [data-tab="reglages"]');
    await waitModal(page, false);
    assert.ok((await page.innerText('main')).includes('Réglages'), 'la page Réglages est ouverte');
    await openPlan(page);
    await page.click('#modal [data-tab="telechargements"]');
    await waitModal(page, false);
    const dl = await page.innerText('main');
    for (const s of ['Téléchargements', 'RED4ext', 'AI Companions']) assert.ok(dl.includes(s), `« ${s} » absent des téléchargements`);
    assert.ok(!dl.includes('Pocket'), 'les options d\'un mod ne sont pas des fichiers à part');
    assert.deepEqual(page.errors, []);
  });

  test('« Installer (essai) » ouvre le récap ; il se rouvre depuis le profil', async () => {
    const page = await bench.open();
    await openPlan(page);
    await withAccount(page);
    await page.click('#modal [data-commit-profile]');
    await page.waitForFunction(() => document.querySelector('#modal-title').textContent.includes('Récap'));
    const txt = await modalText(page);
    for (const s of ['Essai : rien n\'a été écrit dans le jeu', 'Copié où', 'Dépendances vérifiées', 'présent', 'RED4ext', 'Tes choix', 'AI Companions : Voix'])
      assert.ok(txt.includes(s), `« ${s} » absent du récap`);
    assert.match(txt, /archive\/pc\/mod|r6\/scripts/, 'des dossiers du jeu doivent être cités');
    const p = await stored(page);
    assert.ok(p.installedDeps.includes('red4ext'), 'outils notés présents');
    assert.ok(p.lastInstall?.byFolder.length > 0, 'récap gardé dans le profil');
    await closeModal(page);
    await page.click('[data-tab="profil"]');
    assert.ok((await page.innerText('#view')).includes('Dernière installation'));
    await page.click('[data-open-last-install]');
    await waitModal(page, true);
    assert.ok((await modalText(page)).includes('Dépendances vérifiées'));
    assert.deepEqual(page.errors, []);
  });

  test('un ancien profil sans ces champs se relit sans erreur', async () => {
    const page = await bench.open();
    await page.evaluate((aic) => localStorage.setItem('mem.profile.v1', JSON.stringify({ schema: 1, name: 'Ancien', build: '2.5', installed: [aic], selection: [aic], pinned: [aic], excluded: [],
      installChoices: { [aic]: { voice: 'inconnue', lang: ['xx'] }, 'mod:fantome': { a: 'b' } }, installedDeps: ['red4ext', 'fantome'], lastInstall: { date: 'pas une date' } })), AIC);
    await page.reload();
    await page.waitForSelector('[data-nav-domain]');
    await openPlan(page);
    assert.equal(await voice(page, 'pocket').isChecked(), true, 'choix inconnu écarté : conseil appliqué');
    const p = await stored(page);
    assert.deepEqual(p.installedDeps, ['red4ext']);
    assert.equal(p.lastInstall, null);
    assert.deepEqual(page.errors, []);
  });

  test('mobile 390 px : la fenêtre et le récap tiennent dans la largeur', async () => {
    const page = await bench.open({ width: 390, height: 844 });
    await openPlan(page);
    const fits = () => page.evaluate(() => {
      const b = document.querySelector('#modal-body');
      return { doc: document.documentElement.scrollWidth, body: b.scrollWidth - b.clientWidth };
    });
    let f = await fits();
    assert.ok(f.doc <= 390 && f.body <= 0, `fenêtre : ${JSON.stringify(f)}`);
    await withAccount(page);
    await page.click('#modal [data-commit-profile]');
    await page.waitForFunction(() => document.querySelector('#modal-title').textContent.includes('Récap'));
    f = await fits();
    assert.ok(f.doc <= 390 && f.body <= 0, `récap : ${JSON.stringify(f)}`);
    assert.deepEqual(page.errors, []);
  });
});
