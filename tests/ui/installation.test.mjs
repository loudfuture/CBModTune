// Fenêtre « Installer la sélection » dans le navigateur : choix d'AI Companions, outils nécessaires, ce qui sera
// copié ; « Installer » demande un compte Nexus puis dit que l'installation se fait dans l'application MEM.exe.
// L'installation réelle (application) est vérifiée de bout en bout avec le binaire Linux (docs/launcher.md).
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
    for (const s of ['Tes choix', 'AI Companions : Voix', 'Omni Voices', 'Pocket', 'Packs de langue', 'Cerveau de l\'IA', 'conseillé pour toi',
      'Les outils nécessaires', 'RED4ext', 'Ce qui sera copié, et où', 'Dans le dossier du jeu', 'Dossiers trouvés à l\'installation'])
      assert.ok(txt.includes(s), `« ${s} » absent de la fenêtre`);
    // Navigateur de test : carte graphique non trouvée, donc Pocket et le service en ligne sont conseillés.
    assert.equal(await voice(page, 'pocket').isChecked(), true);
    assert.match(txt, /voices\/pocket/);
    assert.ok(!txt.includes('omni-voices'), 'pas d\'outil Omni Voices avec Pocket');
    assert.equal((await page.locator('#modal [data-commit-profile]').innerText()).trim(), 'Installer');
    assert.match(txt, /L'installation se fait dans l'application MEM\.exe/);
    assert.ok(!/\(essai\)|C'est un essai/.test(txt), 'plus de mention « essai »');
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

  test('navigateur, avec un compte : « Installer » dit que l\'installation se fait dans MEM.exe, rien n\'est noté installé', async () => {
    const page = await bench.open();
    await openPlan(page);
    await withAccount(page);
    const before = (await stored(page)).installed;
    await page.click('#modal [data-commit-profile]');
    const msg = page.locator('#modal [data-install-msg="info"]');
    await msg.waitFor();
    assert.equal((await msg.innerText()).trim(), 'L\'installation se fait dans l\'application MEM.exe.');
    assert.equal(await page.locator('#modal [data-install-msg="bad"]').count(), 0, 'pas une erreur rouge');
    assert.ok(!(await page.innerText('#modal-title')).includes('Récap'), 'pas de récap dans le navigateur');
    const p = await stored(page);
    assert.deepEqual(p.installed, before, 'rien noté comme installé');
    assert.equal(p.lastInstall, null);
    // Réglages : le dossier du jeu se choisit dans l'application.
    await page.click('#modal [data-close]');
    await page.click('[data-tab="reglages"]');
    assert.match(await page.innerText('.game-sec'), /Le dossier du jeu se choisit dans l'application MEM\.exe/);
    await page.click('[data-tab="profil"]');
    assert.match(await page.innerText('#view'), /se choisit dans l'application MEM\.exe/);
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
    await openPlan(page);
    assert.equal(await voice(page, 'pocket').isChecked(), true, 'choix inconnu écarté : conseil appliqué');
    const p = await stored(page);
    assert.deepEqual(p.installedDeps, ['red4ext']);
    assert.equal(p.lastInstall, null);
    assert.deepEqual(page.errors, []);
  });

  test('mobile 390 px : la fenêtre et son message tiennent dans la largeur', async () => {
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
    await page.locator('#modal [data-install-msg]').waitFor();
    f = await fits();
    assert.ok(f.doc <= 390 && f.body <= 0, `message : ${JSON.stringify(f)}`);
    assert.deepEqual(page.errors, []);
  });
});
