// Fenêtre des fichiers d'un mod (Téléchargements, « Voir les fichiers ») et « Je l'ai déjà installé moi-même »
// (spec §20 point 38). Dans le navigateur : pas de dossier downloads, donc ni « déjà téléchargé » ni « J'ai déjà ce
// fichier » ; ceux-là, l'étape options d'Installer et « déjà dans le jeu » sont vérifiés avec le binaire Linux.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skipReason, startBench } from './harness.mjs';

const skip = await skipReason();
const AIC = 'nexus:cyberpunk2077:35436';
const GOOD = 'GOODKEY123';
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'apikey,application-name,application-version', 'content-type': 'application/json' };

async function fakeNexus(page) {
  const calls = [];
  await page.route('https://api.nexusmods.com/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: cors });
    const u = new URL(req.url());
    calls.push(u.pathname);
    const reply = (status, body) => route.fulfill({ status, headers: cors, body: JSON.stringify(body) });
    if (req.headers().apikey !== GOOD) return reply(401, { message: 'Please provide a valid API Key' });
    const m = /\/mods\/(\d+)\/files\.json$/.exec(u.pathname);
    if (m) {
      const id = Number(m[1]);
      return reply(200, { file_updates: [], files: [
        { file_id: id * 10 + 1, category_id: 1, category_name: 'MAIN', name: 'Principal', version: '2.0', file_name: `Mod-${id}.zip`, size_kb: 1200, size_in_bytes: 1228800, uploaded_timestamp: 10 },
        { file_id: id * 10 + 2, category_id: 3, category_name: 'OPTIONAL', name: 'Pocket voices', file_name: `Pocket-${id}.zip`, size_kb: 30, uploaded_timestamp: 11 },
        { file_id: id * 10 + 3, category_id: 3, category_name: 'OPTIONAL', name: 'Omni Voices', file_name: `Omni-${id}.zip`, size_kb: 40, uploaded_timestamp: 12 },
      ] });
    }
    return reply(404, {});
  });
  return calls;
}
async function setup(page) {
  await page.evaluate((k) => {
    localStorage.setItem('mem.nexus.v1', JSON.stringify({ key: k, name: 'Vee', premium: true }));
    localStorage.setItem('mem.profile.v1', JSON.stringify({ schema: 1, name: 'Test', build: '2.5', pinned: [], excluded: [], variants: {},
      installed: [], installedDeps: ['cet', 'red4ext', 'redscript'], selection: ['nexus:cyberpunk2077:35436'], preset: null, gfxMode: 'vanilla' }));
  }, GOOD);
  await page.reload();
  await page.waitForSelector('[data-nav-domain]');
}
const count = (page) => page.$eval('#statusbar [data-install]', (e) => ({ state: e.dataset.state, n: e.dataset.count ? Number(e.dataset.count) : 0 }));
const win = '#modal[open] [data-opt-window]';
const jsErrors = (page) => page.errors.filter((e) => !/Failed to load resource/.test(e));

describe('interface : fenêtre des fichiers et « installé par toi »', { skip: skip ?? false }, () => {
  let bench;
  before(async () => { bench = await startBench(); });
  after(async () => { await bench?.stop(); });

  test('« Voir les fichiers » : une fenêtre avec les choix, les fichiers de Nexus, leur état et leur taille ; les cases suivent la ligne', async () => {
    const page = await bench.open();
    const calls = await fakeNexus(page);
    await setup(page);
    await page.click('[data-tab="telechargements"]');
    await page.click(`[data-dl-row="${AIC}"] [data-dl-action="files"]`);
    await page.locator(win).waitFor();
    assert.equal(await page.textContent('#modal-title'), 'Fichiers : AI Companions');
    const txt = await page.innerText(win);
    for (const s of ['Je l\'ai déjà installé moi-même', 'Voix', 'Pocket', 'conseillé', 'Principal', 'À télécharger (1,2 Mo)', 'À télécharger (30 Ko)', 'optionnel'])
      assert.ok(txt.includes(s), `« ${s} » absent de la fenêtre`);
    assert.equal(await page.locator(`${win} [data-opt-own]`).count(), 0, 'navigateur : pas de « J\'ai déjà ce fichier » (pas de dossier downloads)');
    const states = await page.$$eval(`${win} [data-opt-f]`, (l) => l.map((e) => [Number(e.dataset.optF), e.dataset.optFstate, e.querySelector('input').checked]));
    assert.deepEqual(states.sort((a, b) => a[0] - b[0]), [[354361, 'todo', true], [354362, 'todo', true], [354363, 'todo', false]], 'principal + Pocket (choix Pocket) cochés');
    assert.deepEqual(await count(page), { state: 'more', n: 2 });
    // Cocher Omni dans la fenêtre : +1 dans la barre, la ligne derrière suit.
    await page.locator(`${win} [data-opt-file][value="354363"]`).check();
    assert.deepEqual(await count(page), { state: 'more', n: 3 });
    assert.ok(JSON.parse(await page.evaluate(() => localStorage.getItem('mem.downloads.v2')))[AIC].checked.includes(354363), 'le choix est gardé (la fenêtre est le seul endroit des fichiers)');
    // Changer la voix dans la fenêtre : Pocket décoché, Omni coché (choix enregistré dans le profil).
    await page.locator(`${win} input[data-ichoice-id="voice"][value="pocket"]`).check(); // déjà conseillé : rien ne change
    await page.locator(`${win} input[data-ichoice-id="voice"][value="omni"]`).check();
    await page.waitForFunction(() => !document.querySelector('#modal[open] [data-opt-file][value="354362"]')?.checked);
    assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem('mem.profile.v1'))).installChoices[AIC].voice, 'omni');
    assert.equal(await page.locator(`${win} input[data-ichoice-id="voice"][value="omni"]`).isChecked(), true);
    assert.equal(calls.filter((p) => p.endsWith('/files.json')).length, 1, 'la liste est lue une fois');
    assert.ok(!calls.some((p) => /download_link/.test(p)), 'rien n\'est téléchargé en ouvrant la fenêtre');
    await page.click('#modal .modal-head [data-close]');
    // L'événement close du navigateur arrive juste après la fermeture.
    await page.waitForFunction(() => !document.querySelector('#modal [data-opt-window]'), null, { timeout: 5000 }); // ses cases partent avec elle
    assert.deepEqual(jsErrors(page), []);
  });

  test('« Je l\'ai déjà installé moi-même » : plus compté ni téléchargé, « Installé par toi », gardé, réversible', async () => {
    const page = await bench.open();
    await fakeNexus(page);
    await setup(page);
    await page.click('[data-tab="telechargements"]');
    assert.deepEqual(await count(page), { state: 'more', n: 1 }, 'liste inconnue : AI Companions compte pour un fichier');
    await page.click(`[data-dl-row="${AIC}"] [data-dl-action="files"]`);
    await page.locator(win).waitFor();
    await page.click(`${win} [data-opt-self="${AIC}"]`);
    await page.locator(`${win} [data-opt-selfstate]`).waitFor();
    assert.match(await page.innerText(win), /Installé par toi/);
    assert.equal(await page.locator(`${win} [data-opt-file]`).count(), 0, 'plus de fichiers à choisir');
    assert.deepEqual(await count(page), { state: 'done', n: 0 }, 'plus rien à installer');
    await page.click('#modal .modal-head [data-close]');
    assert.equal(await page.getAttribute(`[data-dl-row="${AIC}"]`, 'data-dl-status'), 'self');
    assert.match(await page.innerText(`[data-dl-row="${AIC}"] [data-dl-state]`), /Installé par toi/);
    assert.equal(await page.locator(`[data-dl-row="${AIC}"] [data-dl-action="start"]`).count(), 0, 'pas de bouton Télécharger');
    await page.click('[data-dl-action="all"]');
    assert.equal(await page.getAttribute(`[data-dl-row="${AIC}"]`, 'data-dl-status'), 'self', 'Tout télécharger le laisse');
    assert.deepEqual(JSON.parse(await page.evaluate(() => localStorage.getItem('mem.selfinstalled.v1'))), [AIC]);
    await page.reload();
    await page.waitForSelector('[data-nav-domain]');
    assert.deepEqual(await count(page), { state: 'done', n: 0 }, 'gardé après un rechargement');
    // Réversible
    await page.click('[data-tab="telechargements"]');
    await page.click(`[data-dl-row="${AIC}"] [data-dl-action="files"]`);
    await page.locator(win).waitFor();
    await page.click(`${win} [data-opt-self="${AIC}"]`);
    await page.locator(`${win} [data-opt-file]`).first().waitFor();
    assert.deepEqual(await count(page), { state: 'more', n: 2 });
    assert.deepEqual(jsErrors(page), []);
  });

  test('en anglais, à 390 px : la fenêtre des fichiers sans mot français ni débordement', async () => {
    const page = await bench.open({ width: 390, height: 844 }, { lang: 'en' });
    await fakeNexus(page);
    await setup(page);
    await page.click('[data-tab="telechargements"]');
    await page.click(`[data-dl-row="${AIC}"] [data-dl-action="files"]`);
    await page.locator(win).waitFor();
    const txt = await page.innerText(win);
    for (const s of ['I already installed it myself', 'Voice', 'recommended', 'To download (1.2 MB)', 'optional']) assert.ok(txt.includes(s), `« ${s} » absent`);
    for (const s of ['Je l', 'télécharger', 'conseillé', 'Voix']) assert.ok(!txt.includes(s), `« ${s} » en français`);
    assert.equal(await page.textContent('#modal-title'), 'Files: AI Companions');
    const wide = await page.$$eval('#modal *', (l) => l.filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).map((e) => e.className || e.tagName).slice(0, 5));
    assert.deepEqual(wide, []);
    assert.equal(await page.$eval('#modal-body', (b) => b.scrollWidth - b.clientWidth), 0);
    assert.deepEqual(jsErrors(page), []);
  });
});
