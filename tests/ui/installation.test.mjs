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
// Mots témoins du français (« a » et « ou » exclus : faux positifs) ; le texte est coupé en mots, accents compris.
const FR_WORDS = new Set(['le', 'la', 'les', 'des', 'du', 'de', 'un', 'une', 'ton', 'ta', 'pour', 'dans', 'sur', 'et', 'est', 'à', 'ce',
  'fichier', 'fichiers', 'dossier', 'jeu', 'colle', 'aucun', 'rien', 'choisir', 'chercher', 'vérifier', 'oublier', 'choisi', 'chemin', 'installé', 'tout', 'annuler']);
const frenchIn = (text) => text.split(/[^\p{L}']+/u).map((w) => w.toLowerCase()).filter((w) => FR_WORDS.has(w) || w.startsWith('télécharg') || /^(l|d|n|qu|s|c|j|t)'/.test(w));
// Mode application imité (signature du launcher dans le navigateur, sans Neutralino) : affichage seulement.
async function fakeLauncher(page) {
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 test MEM-launcher/neutralino' }));
  await page.reload();
  await page.waitForSelector('[data-nav-domain]');
}

// Les choix d'un mod : résumé d'une ligne sous son nom dans Téléchargements ; un clic ouvre la fenêtre des fichiers.
async function openChoices(page) {
  await page.click('[data-tab="telechargements"]');
  await page.click(`[data-dl-choices-sum="${AIC}"]`);
  await page.locator(`#modal[open] [data-opt-choices="${AIC}"]`).waitFor();
}

describe('interface : choix d\'installation', { skip: skip ?? false }, () => {
  let bench;
  before(async () => { bench = await startBench(); });
  after(async () => { await bench?.stop(); });

  test('Téléchargements résume les choix d\'AI Companions en une ligne ; un clic ouvre la fenêtre, avec le conseil', async () => {
    const page = await bench.open();
    await page.click('[data-tab="telechargements"]');
    assert.equal((await page.innerText(`[data-dl-row="${AIC}"] [data-dl-choices-sum]`)).trim(), 'Voix : Pocket · Packs de langue : Français + English · Cerveau de l\'IA : Service en ligne');
    assert.equal(await page.locator('[data-dl-choices-sum]').count(), 1, 'seul AI Companions a des choix');
    assert.equal(await page.locator('.dl-page [data-dl-choices]').count(), 0, 'plus de gros bloc de choix dans l\'onglet');
    await openChoices(page);
    const txt = await page.innerText('#modal[open] [data-opt-window]');
    for (const s of ['Voix', 'Omni Voices', 'Pocket', 'Packs de langue', 'Cerveau de l\'IA', 'conseillé'])
      assert.ok(txt.includes(s), `« ${s} » absent de la fenêtre d'AI Companions`);
    // Navigateur de test : carte graphique non trouvée, donc Pocket et le service en ligne sont conseillés.
    assert.equal(await voice(page, 'pocket').isChecked(), true);
    assert.equal(await page.locator('[data-dl-row="fw:omni-voices-engine"]').count(), 0, 'pas d\'outil Omni Voices avec Pocket');
    assert.ok(!/Installer la sélection/.test(await page.innerText('main')));
    assert.deepEqual(page.errors, []);
  });

  test('changer la voix ajoute l\'outil hors du jeu, reste dans le profil ; jamais zéro pack de langue', async () => {
    const page = await bench.open();
    await openChoices(page);
    const n0 = await page.$eval('#statusbar [data-install]', (e) => Number(e.dataset.count));
    await voice(page, 'omni').check();
    await page.locator('[data-dl-group="tools"] [data-dl-row="fw:omni-voices-engine"]').waitFor();
    assert.match(await page.innerText('[data-dl-row="fw:omni-voices-engine"]'), /pour AI Companions : Omni Voices/);
    assert.match(await rowText(page), /Voix : Omni Voices/, 'le résumé suit');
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
    await voice(page, 'pocket').check();
    assert.equal(await voice(page, 'pocket').isChecked(), true, 'retour au conseil');
    assert.deepEqual(page.errors, []);
  });

  test('en anglais : Réglages, dossier du jeu dans le navigateur (l\'application seulement), sans mot français', async () => {
    const page = await bench.open(undefined, { lang: 'en' });
    await page.click('[data-tab="reglages"]');
    assert.equal((await page.innerText('.game-sec h2')).trim(), 'Game folder');
    assert.equal((await page.innerText('.game-sec .note')).trim(), 'Installing happens in the CBModTune.exe app.');
    assert.deepEqual(frenchIn(await page.innerText('.game-sec')), []);
    assert.deepEqual(page.errors, []);
  });

  test('en anglais : dossier du jeu et « Installé dans le jeu » en mode application (imité), sans mot français', async () => {
    const page = await bench.open(undefined, { lang: 'en' });
    await fakeLauncher(page);
    await page.click('[data-tab="reglages"]');
    const sec = page.locator('.game-sec');
    assert.match(await sec.locator('h2').innerText(), /^Game folder\s+not set$/);
    assert.match(await sec.locator('h2').getAttribute('title'), /^CBModTune copies mods into this folder/);
    assert.deepEqual(await sec.locator('button').allInnerTexts(), ['Choose folder…', 'Find the game', 'Check']);
    assert.equal((await sec.locator('label[for="game-path"]').innerText()).trim(), 'Or paste the path');
    assert.equal(await sec.locator('#game-path').getAttribute('placeholder'), 'Paste a path, e.g. D:\\Games\\Cyberpunk 2077');
    assert.match(await sec.locator('.kv').innerText(), /^Folder\s+not set$/);
    assert.deepEqual(frenchIn(await sec.innerText()), []);
    await sec.locator('[data-game-action="check"]').click();
    await page.waitForSelector('[data-game-msg]');
    assert.equal((await page.innerText('[data-game-msg]')).trim(), 'Choose the game folder, or paste its path in the field.');
    await page.fill('#game-path', 'D:\\Games\\Cyberpunk 2077');
    await page.click('[data-game-action="check"]');
    await page.waitForFunction(() => /Details:/.test(document.querySelector('[data-game-msg]')?.innerText ?? ''));
    assert.match(await page.innerText('[data-game-msg]'), /^This folder doesn't contain bin\\x64\\Cyberpunk2077\.exe\. Choose the game's main folder \(the one with bin, archive and r6\)\. \(Details: D:\/Games\/Cyberpunk 2077 — app functions unavailable \(.*\), restart the app\.\)$/);

    await page.click('[data-tab="telechargements"]');
    await page.waitForSelector('[data-inst-section] .empty');
    assert.match(await page.innerText('[data-inst-section] h2'), /^Installed in the game by CBModTune\s*0$/);
    assert.equal((await page.innerText('[data-inst-section] .empty')).trim(), 'Nothing installed by CBModTune yet.');
    assert.deepEqual(frenchIn(await page.innerText('[data-inst-section]')), []);
    // Changer de langue efface le message d'une action précédente (il était dans l'ancienne langue).
    await page.click('[data-tab="reglages"]');
    await page.click('[data-game-action="check"]');
    await page.waitForSelector('[data-game-msg]');
    await page.selectOption('#lang-select', 'fr');
    assert.equal((await page.innerText('.game-sec h2')).trim().startsWith('Dossier du jeu'), true);
    assert.equal(await page.locator('[data-game-msg]').count(), 0);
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
    const f = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, row: (() => { const r = document.querySelector('#modal [data-opt-choices]'); return r.scrollWidth - r.clientWidth; })(),
      sum: (() => { const r = document.querySelector('[data-dl-choices-sum]'); return r.getBoundingClientRect().right - window.innerWidth; })() }));
    assert.ok(f.doc <= 390 && f.row <= 0 && f.sum <= 0, JSON.stringify(f));
    assert.deepEqual(page.errors, []);
  });
});
