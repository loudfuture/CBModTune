// Parcours des options, une page par décision (spec §20 point 42), ouvert par « Options des mods » : dans le
// navigateur il n'installe rien, mais ce sont les mêmes pages que celles d'Installer (essai de bout en bout avec le
// binaire : docs/launcher.md). Noms de fichiers : la liste envoyée par l'utilisateur le 21/12/2026.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skipReason, startBench } from './harness.mjs';

const skip = await skipReason();
const key = (n) => `nexus:cyberpunk2077:${n}`;
const NCA = 27625, BANE = 35847, EVENTS = 40937, AIC = 35436;
const LISTS = {
  [NCA]: [['Night City Allies - Core Mod', 1], ['Jackie Unlocked', 5], ['InkGUI Examples', 5], ['Animations - NCA Animations', 3], ['Characters - Royca and Brick Character Pack', 3],
    ['Locations - Afterlife', 3, 'Adds the [b]Afterlife[/b] as a place to meet.'], ['Locations - Lizzies', 3], ['Reed Character Pack (No lore)', 5]],
  [BANE]: [['Cyberbane', 1], ['Cyberbane - Corpo Expansion', 1], ['Cyberbane - Nomad Expansion', 1]],
  [EVENTS]: [['World Events', 1], ['WORLD EVENTS TranslationKit', 5]],
  [AIC]: [['AI Companions (LLM) for game 2.5', 1], ['Pocket Voice - English', 3], ['Pocket Voice - French', 3], ['Pocket Voice - German', 3], ['Pocket Voice - Japanese', 3], ['Omni Voices', 3]],
};
const CAT = { 1: 'MAIN', 3: 'OPTIONAL', 5: 'MISCELLANEOUS' };
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'apikey,application-name,application-version', 'content-type': 'application/json' };

async function start(bench, viewport, opts) {
  const page = await bench.open(viewport, opts);
  let gate = null;
  await page.route('https://api.nexusmods.com/**', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: cors });
    const id = Number(/\/mods\/(\d+)\/files\.json$/.exec(new URL(route.request().url()).pathname)?.[1]);
    if (gate) await gate;
    const files = (LISTS[id] ?? [['Principal', 1]]).map(([name, c, description], i) => ({ file_id: id * 100 + i, category_id: c, category_name: CAT[c], name, version: '1.0', file_name: `${name}.zip`, size_kb: 100, uploaded_timestamp: 100 - i, description }));
    return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ files, file_updates: [] }) });
  });
  await page.evaluate((sel) => {
    localStorage.setItem('mem.nexus.v1', JSON.stringify({ key: 'GOODKEY123', name: 'Vee', premium: true }));
    localStorage.setItem('mem.profile.v1', JSON.stringify({ schema: 1, name: 'Test', build: '2.5', pinned: [], excluded: [], variants: {}, installed: [], installedDeps: [], selection: sel, preset: null, gfxMode: 'vanilla' }));
  }, [NCA, BANE, EVENTS, AIC].map(key));
  await page.reload();
  await page.waitForSelector('[data-nav-domain]');
  return { page, hold: () => { let free; gate = new Promise((r) => { free = r; }); return () => { gate = null; free(); }; } };
}
const checked = (page) => page.$$eval('#modal [data-opt-file]:checked', (l) => l.map((e) => e.closest('li').querySelector('.opt-fn').firstChild.textContent.trim()));
const current = (page) => page.getAttribute('#modal [data-opt-page]', 'data-opt-page');
const next = (page) => page.click('#modal [data-opt-next]');
const saved = async (page, n) => JSON.parse(await page.evaluate(() => localStorage.getItem('mem.downloads.v2')))[key(n)];

describe('interface : parcours des options', { skip: skip ?? false }, () => {
  let bench;
  before(async () => { bench = await startBench(); });
  after(async () => { await bench?.stop(); });

  test('langues tout de suite, puis une page par mod qui a un choix, puis le résumé ; le contenu est coché, rien n\'est oublié', async () => {
    const { page, hold } = await start(bench);
    await page.click('[data-tab="telechargements"]');
    const free = hold();
    await page.click('[data-opt-review]');
    // La question des langues est là avant que Nexus ait répondu.
    await page.waitForSelector('#modal [data-opt-langs]');
    assert.deepEqual(await page.$$eval('#modal [data-modlang]:checked', (l) => l.map((e) => e.dataset.modlang)), ['en', 'fr']);
    await next(page);
    await page.waitForSelector('#modal .opt-wait');
    assert.equal(await page.isDisabled('#modal [data-opt-next]'), true);
    free();
    await page.waitForFunction(() => /^Étape 2 sur/.test(document.querySelector('#modal [data-opt-where]')?.textContent ?? ''));
    const seen = {};
    for (let i = 0; i < 6 && await current(page) !== 'resume'; i++) { seen[await current(page)] = { on: await checked(page), text: await page.innerText('#modal-body') }; await next(page); }
    assert.deepEqual(Object.keys(seen).sort(), [NCA, BANE, AIC].map(key).sort(), 'World Events n\'a rien à décider : pas de page');
    assert.deepEqual(seen[key(BANE)].on, ['Cyberbane', 'Cyberbane - Corpo Expansion', 'Cyberbane - Nomad Expansion']);
    assert.deepEqual(seen[key(AIC)].on, ['AI Companions (LLM) for game 2.5', 'Pocket Voice - English', 'Pocket Voice - French']);
    assert.deepEqual(seen[key(NCA)].on, ['Night City Allies - Core Mod', 'Animations - NCA Animations', 'Characters - Royca and Brick Character Pack', 'Locations - Afterlife', 'Locations - Lizzies']);
    for (const s of ['Personnages', 'Lieux', 'Animations', 'À toi de voir', 'Jackie Unlocked', 'Pour les créateurs de mods', 'Adds the Afterlife as a place to meet.']) assert.ok(seen[key(NCA)].text.includes(s), `« ${s} » absent`);
    assert.ok(!seen[key(NCA)].text.includes('InkGUI'), 'les fichiers pour créateurs sont repliés');
    const sum = await page.innerText('#modal [data-opt-sum]');
    assert.match(sum, /Night City Allies\s+5 fichiers · 500 Ko/);
    assert.match(sum, /Langues\s+English, Français/);
    assert.equal((await page.innerText('#modal [data-opt-next]')).trim(), 'Terminé');
    await next(page);
    assert.equal(await page.locator('#modal').evaluate((d) => d.open), false);
    assert.equal((await saved(page, NCA)).confirmed.rules, 2);
    assert.deepEqual(page.errors.filter((e) => !/Failed to load/.test(e)), []);
  });

  test('« Tout prendre », « Juste l\'essentiel », « Conseillé » ; retour, langues changées, fichier principal décoché signalé', async () => {
    const { page } = await start(bench);
    await page.click('[data-tab="telechargements"]');
    await page.click('[data-opt-review]');
    await page.waitForFunction(() => /sur/.test(document.querySelector('#modal [data-opt-where]')?.textContent ?? ''));
    const goto = async (n) => { const i = await page.$$eval('#modal [data-opt-steps], #modal .opt-dot', (l, t) => l.findIndex((e) => e.title === t), n); await page.click(`#modal .opt-dot[data-opt-go="${i}"]`); };
    await goto('Night City Allies');
    await page.click('#modal [data-opt-set="all"]');
    assert.equal((await checked(page)).length, 7, 'tout le contenu, sauf l\'exemple pour créateurs');
    await page.click('#modal [data-opt-set="min"]');
    assert.deepEqual(await checked(page), ['Night City Allies - Core Mod']);
    await page.click('#modal [data-opt-set="advice"]');
    assert.equal((await checked(page)).length, 5);
    assert.equal(await page.getAttribute('#modal [data-opt-set="advice"]', 'aria-pressed'), 'true');
    await page.locator(`#modal [data-opt-file][value="${NCA}00"]`).uncheck();
    assert.match(await page.innerText('#modal [data-opt-nocore]'), /ce mod ne marchera pas/);
    await page.locator(`#modal [data-opt-file][value="${NCA}00"]`).check();
    assert.equal(await page.locator('#modal [data-opt-nocore]').count(), 0);
    // Une langue de plus : la voix allemande d'AI Companions suit, et son choix du catalogue aussi.
    await goto('Langues');
    await page.locator('#modal [data-modlang="de"]').check();
    await goto('AI Companions');
    assert.ok((await checked(page)).includes('Pocket Voice - German'));
    assert.equal(await page.locator('#modal input[data-ichoice-id="lang"][value="de"]').isChecked(), true);
    assert.equal(await page.locator('#modal [data-opt-sec="lang-other"]').evaluate((d) => d.open), false);
    await page.click('#modal [data-opt-sec="lang-other"] summary');
    await page.locator('#modal [data-opt-sec="lang-other"] [data-opt-file]').check();
    assert.equal(await page.locator('#modal [data-opt-sec="lang-other"]').evaluate((d) => d.open), true, 'la rubrique reste ouverte');
    await page.click('#modal [data-opt-back]');
    await page.click('#modal .modal-head [data-close]');
    assert.ok((await saved(page, AIC)).checked.includes(AIC * 100 + 4), 'japonais coché à la main : gardé');
    assert.deepEqual(page.errors.filter((e) => !/Failed to load/.test(e)), []);
  });

  test('anciennes cases (principal oublié, langues en trop) corrigées toutes seules ; mise à jour Nexus suivie', async () => {
    const { page } = await start(bench);
    await page.evaluate(({ k, id }) => localStorage.setItem('mem.downloads.v2', JSON.stringify({ [k]: { nexusId: id, files: {}, listedAt: Date.now(), hints: [], confirmed: { files: [], choices: [] },
      checked: [id * 100 + 3, id * 100 + 4], listed: [[0, 'AI Companions (LLM) for game 2.5', 1], [2, 'Pocket Voice - French', 3], [3, 'Pocket Voice - German', 3], [4, 'Pocket Voice - Japanese', 3]].map(([i, name, c]) => ({ file_id: id * 100 + i, name, category_id: c, category_name: c === 1 ? 'MAIN' : 'OPTIONAL', file_name: `${name}.zip` })) } })), { k: key(AIC), id: AIC });
    await page.reload();
    await page.waitForSelector('[data-nav-domain]');
    assert.deepEqual((await saved(page, AIC)).checked.sort(), [AIC * 100, AIC * 100 + 2], 'principal et français cochés, allemand et japonais retirés');
  });

  test('en anglais, à 390 px : pages sans mot français ni débordement', async () => {
    const { page } = await start(bench, { width: 390, height: 844 }, { lang: 'en' });
    await page.click('[data-tab="telechargements"]');
    await page.click('[data-opt-review]');
    await page.waitForFunction(() => /of/.test(document.querySelector('#modal [data-opt-where]')?.textContent ?? ''));
    for (let i = 0; i < 6; i++) {
      const txt = await page.innerText('#modal');
      for (const s of ['Étape', 'Suivant', 'Retour', 'Conseillé', 'fichier', 'Télécharger', 'Langues', 'Lieux']) assert.ok(!txt.includes(s), `« ${s} » en français`);
      assert.equal(await page.$eval('#modal-body', (b) => b.scrollWidth - b.clientWidth), 0);
      if (await current(page) === 'resume') break;
      await next(page);
    }
    assert.equal(await current(page), 'resume');
  });
});
