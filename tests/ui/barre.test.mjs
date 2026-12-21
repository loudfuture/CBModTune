// Barre d'action (spec §20 point 32) : un seul bouton Installer, compteur de changements, Jouer.
// Dans le navigateur, « installé » = ce que le profil note installé (profile.installed et installedDeps) ;
// l'installation réelle et Jouer sont vérifiés de bout en bout avec le binaire Linux (docs/launcher.md).
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skipReason, startBench, goModule, setMod, waitModal } from './harness.mjs';

const skip = await skipReason();
const AIC = 'nexus:cyberpunk2077:35436';
const ALIVE = 'nexus:cyberpunk2077:10395';
const GANGS = 'nexus:cyberpunk2077:7233';
const STREET = 'nexus:cyberpunk2077:40195';
const GOOD = 'GOODKEY123';
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'apikey,application-name,application-version', 'content-type': 'application/json' };

// État de la barre : { state, count, label, plays: [ids], done, msg }
const bar = (page) => page.$eval('#statusbar', (e) => {
  const i = e.querySelector('[data-install]');
  return {
    state: i?.dataset.state ?? null,
    count: i?.dataset.count ? Number(i.dataset.count) : null,
    label: i?.innerText.replace(/\s+/g, ' ').trim() ?? '',
    installDisabled: !!i?.disabled,
    installTitle: i?.title ?? '',
    plays: [...e.querySelectorAll('[data-play]')].map((b) => b.dataset.play),
    playLabels: [...e.querySelectorAll('[data-play]')].map((b) => b.innerText.replace(/[▶\s]+/g, ' ').trim()),
    playDisabled: [...e.querySelectorAll('[data-play]')].map((b) => b.disabled),
    bar: e.querySelector('[data-bar]')?.dataset.bar ?? null,
    text: e.innerText,
    msg: e.querySelector('[data-bar-msg]')?.dataset.barMsg ?? null,
    msgText: e.querySelector('[data-bar-msg]')?.innerText ?? '',
  };
});

// Profil enregistré puis relu (forme gardée par main.js, sanitizeProfile).
async function withProfile(page, p) {
  await page.evaluate((x) => localStorage.setItem('mem.profile.v1', JSON.stringify({ schema: 1, name: 'Test', build: '2.5', pinned: [], excluded: [], variants: {}, ...x })), p);
  await page.reload();
  await page.waitForSelector('[data-nav-domain]');
}
const vanilla = { installed: [], installedDeps: [], selection: [], preset: 'vanilla', gfxMode: 'vanilla' };
const withAccount = (page) => page.evaluate(() => localStorage.setItem('mem.nexus.v1', JSON.stringify({ key: 'cle-de-test', name: 'Testeur', premium: true })));

// Faux Nexus : AI Companions a un fichier principal et deux voix (Pocket, Omni Voices) ; les autres, un principal et une option.
async function fakeNexus(page) {
  await page.route('https://api.nexusmods.com/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: cors });
    const u = new URL(req.url());
    const reply = (status, body) => route.fulfill({ status, headers: cors, body: JSON.stringify(body) });
    if (req.headers().apikey !== GOOD) return reply(401, { message: 'Please provide a valid API Key' });
    if (u.pathname === '/v1/users/validate.json') return reply(200, { user_id: 1, key: GOOD, name: 'Vee', is_premium: true, is_supporter: false });
    const m = /\/mods\/(\d+)\/files\.json$/.exec(u.pathname);
    if (m) {
      const id = Number(m[1]);
      const files = id === 35436
        ? [{ file_id: 1, category_id: 1, category_name: 'MAIN', name: 'AI Companions', file_name: 'AIC.zip', uploaded_timestamp: 10 },
          { file_id: 2, category_id: 3, category_name: 'OPTIONAL', name: 'Pocket voices', file_name: 'AIC-Pocket.zip', uploaded_timestamp: 11 },
          { file_id: 3, category_id: 3, category_name: 'OPTIONAL', name: 'Omni Voices', file_name: 'AIC-Omni.zip', uploaded_timestamp: 12 },
          { file_id: 4, category_id: 3, category_name: 'OPTIONAL', name: 'Patch audio', file_name: 'AIC-Patch.zip', uploaded_timestamp: 13 }]
        : [{ file_id: id * 10 + 1, category_id: 1, category_name: 'MAIN', name: 'Principal', file_name: `M${id}.zip`, uploaded_timestamp: 10 }];
      return reply(200, { file_updates: [], files });
    }
    return reply(404, {});
  });
}

describe('interface : barre d\'action (Installer, Jouer)', { skip: skip ?? false }, () => {
  let bench;
  before(async () => { bench = await startBench(); });
  after(async () => { await bench?.stop(); });

  test('une seule barre, la même partout : plus de « Installer la sélection » ni de « Appliquer »', async () => {
    const page = await bench.open();
    const seen = [];
    const go = async (sel) => { await page.click(sel); seen.push(await bar(page)); };
    seen.push(await bar(page));
    await go('[data-nav-domain="graphismes"]');
    await go('[data-tab="presets"]');
    await go('[data-tab="impact"]');
    await go('[data-tab="telechargements"]');
    await go('[data-tab="reglages"]');
    await go('[data-tab="profil"]');
    for (const s of seen) {
      assert.ok(!/Installer la sélection|Appliquer/.test(s.text), `ancien bouton encore là : ${s.text}`);
      assert.deepEqual([s.state, s.count, s.plays], [seen[0].state, seen[0].count, seen[0].plays], 'la barre est la même sur tous les écrans');
    }
    // Départ : AI Companions est noté installé (navigateur), le reste est à ajouter.
    assert.equal(seen[0].state, 'more');
    assert.match(seen[0].label, /^Installer en \+ \d+$/);
    assert.ok(seen[0].count > 5, `compteur ${seen[0].count}`);
    assert.deepEqual(seen[0].plays, ['raw', 'after']);
    assert.deepEqual(seen[0].playLabels, ['Jouer sans les modifications', 'Installer puis Jouer']);
    assert.equal(seen[0].bar, 'pending');
    assert.ok(!/à installer|à enlever|à jour/i.test(seen[0].text), `faits redondants dans la barre : ${seen[0].text}`);
    assert.match(seen[0].text, /\d+ mods choisis/);
    assert.equal(await page.locator('#modal').evaluate((d) => d.open), false);
    assert.deepEqual(page.errors, []);
  });

  test('le compteur bouge tout de suite : cocher un mod, changer de mode graphique, de preset', async () => {
    const page = await bench.open();
    await goModule(page, 'population');
    const n0 = (await bar(page)).count;
    const id = await page.locator('.mrow [data-toggle]:not(:checked):not(:disabled)').first().getAttribute('data-toggle');
    await setMod(page, id, true);
    const n1 = (await bar(page)).count;
    assert.ok(n1 > n0, `cocher un mod : ${n0} → ${n1}`);
    await setMod(page, id, false);
    assert.equal((await bar(page)).count, n0, 'décocher rend le compte de départ');
    await page.click('[data-nav-domain="graphismes"]');
    await page.click('[data-mode="vanilla"]');
    const n2 = (await bar(page)).count;
    assert.equal(n2, n0 - 3, `graphismes Vanilla : les 3 mods de Beau ne sont plus à installer (${n0} → ${n2})`);
    await page.click('[data-mode="premium"]');
    assert.ok((await bar(page)).count > n0, 'mode Spectaculaire : plus de mods à installer');
    // Preset Vanilla : plus rien de choisi, mais AI Companions est installé → il est à retirer.
    await page.click('[data-tab="presets"]');
    await page.click('[data-preset="vanilla"]');
    const v = await bar(page);
    assert.deepEqual([v.state, v.count], ['reinstall', 1]);
    assert.match(v.label, /^Réinstaller 1$/);
    assert.deepEqual(page.errors, []);
  });

  test('jeu conforme aux choix : « ✓ Installé » calme et vert, un seul gros « Jouer » vert ; cocher un mod repasse en « Installer (N) »', async () => {
    const page = await bench.open();
    await withProfile(page, vanilla);
    let b = await bar(page);
    assert.deepEqual([b.state, b.bar, b.plays, b.playLabels], ['done', 'done', ['play'], ['Jouer']]);
    assert.match(b.label, /^✓ Installé$/);
    assert.equal(await page.locator('#statusbar [data-install]').getAttribute('aria-disabled'), 'true', 'sans récap, rien à rouvrir');
    assert.equal(await page.locator('#statusbar [data-play="play"]').evaluate((e) => getComputedStyle(e).backgroundColor), 'rgb(47, 158, 91)', 'Jouer est vert');
    await page.$eval('#statusbar [data-install]', (e) => e.click());
    assert.equal(await page.locator('#modal').evaluate((d) => d.open), false, 'pas de fenêtre');
    // rien d'installé par CBModTune : « Installer (N) »
    await goModule(page, 'population');
    await setMod(page, ALIVE, true);
    b = await bar(page);
    assert.equal(b.state, 'install');
    assert.match(b.label, /^Installer \d+$/);
    assert.ok(b.count >= 2, 'Night City Alive et ses outils');
    assert.equal(await page.locator('#statusbar [data-install]').evaluate((e) => getComputedStyle(e).backgroundColor), 'rgb(212, 34, 99)', 'Installer reste rose');
    assert.deepEqual(page.errors, []);
  });

  test('« Réinstaller (N) » dès qu\'il faut retirer quelque chose ; « Installer en + » s\'il n\'y a que des ajouts', async () => {
    const page = await bench.open();
    await withProfile(page, { ...vanilla, preset: null, gfxMode: 'vanilla', selection: [AIC], installed: [AIC, ALIVE], installedDeps: ['cet', 'red4ext', 'redscript', 'archivexl', 'tweakxl'] });
    let b = await bar(page);
    // Night City Alive et ArchiveXL / TweakXL (ses outils) ne sont plus choisis
    assert.equal(b.state, 'reinstall');
    assert.equal(b.count, 3);
    await page.evaluate(() => {});
    await withProfile(page, { ...vanilla, preset: null, selection: [AIC, ALIVE], installed: [AIC], installedDeps: ['cet', 'red4ext', 'redscript'] });
    b = await bar(page);
    assert.equal(b.state, 'more');
    assert.equal(b.count, 3, 'Night City Alive + ArchiveXL + TweakXL');
    assert.deepEqual(page.errors, []);
  });

  test('les parties d\'un mod comptent : cocher un fichier en plus dans Téléchargements ajoute 1, changer de voix ne change pas le total', async () => {
    const page = await bench.open();
    await fakeNexus(page);
    await page.evaluate(() => localStorage.setItem('mem.nexus.v1', JSON.stringify({ key: 'GOODKEY123', name: 'Vee', premium: true })));
    await withProfile(page, { ...vanilla, preset: null, selection: [AIC], installed: [], installedDeps: ['cet', 'red4ext', 'redscript'] });
    assert.deepEqual([(await bar(page)).state, (await bar(page)).count], ['more', 1], 'liste inconnue : AI Companions compte pour un fichier (ses outils sont déjà là)');
    await page.click('[data-tab="telechargements"]');
    const row = page.locator(`[data-dl-row="${AIC}"]`);
    // Tes choix : résumés sur la ligne du mod ; choix et fichiers se changent dans la fenêtre « Fichiers ».
    assert.match(await row.innerText(), /Voix : Pocket/);
    await row.locator('[data-dl-action="files"]').click();
    const win = '#modal[open] [data-opt-window]';
    await page.locator(`${win} [data-opt-file]`).first().waitFor();
    const checked = () => page.locator(`${win} [data-opt-file]:checked`).evaluateAll((l) => l.map((e) => Number(e.value)).sort());
    assert.deepEqual(await checked(), [1, 2, 4], 'principal + Pocket voices (choix Pocket) + contenu optionnel');
    assert.equal((await bar(page)).count, 3, 'trois fichiers à installer');
    await page.locator(`${win} [data-opt-file][value="4"]`).uncheck();
    assert.equal((await bar(page)).count, 2, 'une partie de moins : -1, tout de suite');
    await page.locator(`${win} [data-opt-file][value="4"]`).check();
    assert.equal((await bar(page)).count, 3, 'une partie de plus : +1, tout de suite');
    // La voix passe à Omni : le fichier Pocket est décoché, Omni coché ; le reste ne bouge pas.
    await page.locator(`${win} input[data-ichoice-mod="${AIC}"][data-ichoice-id="voice"][value="omni"]`).check();
    await page.waitForFunction((w) => document.querySelector(`${w} [data-opt-file][value="3"]`)?.checked, win);
    assert.deepEqual(await checked(), [1, 3, 4]);
    assert.equal((await bar(page)).count, 3);
    await page.click('#modal .modal-head [data-close]');
    // Les cases et la liste survivent à un rechargement, sans redemander à Nexus.
    await page.reload();
    await page.waitForSelector('[data-nav-domain]');
    assert.equal((await bar(page)).count, 3);
    assert.deepEqual(page.errors.filter((e) => !/Failed to load resource/.test(e)), []);
  });

  test('navigateur : Installer demande un compte Nexus (rouge, bouton Réglages), puis dit que c\'est dans l\'application ; Jouer aussi', async () => {
    const page = await bench.open();
    await page.click('#statusbar [data-install]');
    let b = await bar(page);
    assert.equal(b.msg, 'bad');
    assert.match(b.msgText, /Pas de compte Nexus : ajoute ta clé dans Réglages/);
    assert.equal(await page.locator('#modal').evaluate((d) => d.open), false, 'aucune fenêtre');
    await page.click('#statusbar [data-bar-msg] [data-tab="reglages"]');
    assert.ok((await page.innerText('main')).includes('Réglages'));
    assert.equal((await bar(page)).msg, null, 'le message part avec le changement de page');
    await withAccount(page);
    await page.click('#statusbar [data-install]');
    await page.waitForSelector('#statusbar [data-bar-msg="info"]');
    assert.equal((await bar(page)).msgText.split('\n')[0].trim(), 'L\'installation se fait dans l\'application CBModTune.exe.');
    await page.click('#statusbar [data-bar-msg-close]');
    assert.equal((await bar(page)).msg, null);
    await page.click('#statusbar [data-play="raw"]');
    await page.waitForSelector('#statusbar [data-bar-msg="info"]');
    assert.match((await bar(page)).msgText, /Le jeu se lance depuis l'application CBModTune\.exe/);
    await page.click('#statusbar [data-play="after"]');
    await page.waitForFunction(() => /L'installation se fait dans l'application/.test(document.querySelector('#statusbar [data-bar-msg]')?.innerText ?? ''));
    const p = await page.evaluate(() => JSON.parse(localStorage.getItem('mem.profile.v1')));
    assert.deepEqual(p.installed, [AIC], 'rien noté comme installé');
    assert.equal(p.lastInstall, null);
    assert.deepEqual(page.errors, []);
  });

  test('problème bloquant : Installer et Installer puis Jouer grisés, Jouer sans les modifications reste ; la fenêtre dit pourquoi', async () => {
    const page = await bench.open();
    await goModule(page, 'population');
    await setMod(page, GANGS, true);
    await setMod(page, STREET, true);
    const b = await bar(page);
    assert.equal(b.installDisabled, true);
    assert.match(b.installTitle, /Règle d'abord les problèmes/);
    assert.deepEqual(b.playDisabled, [false, true]);
    await page.click('#statusbar [data-problems]');
    await waitModal(page, true);
    assert.match(await page.innerText('#modal'), /se disputent/);
    assert.deepEqual(page.errors, []);
  });

  test('Profil : « Enregistrer la liste » est là', async () => {
    const page = await bench.open();
    await page.click('[data-tab="profil"]');
    assert.equal(await page.locator('#view [data-export-plan]').innerText(), 'Enregistrer la liste');
    assert.deepEqual(page.errors, []);
  });

  test('390 px : la barre tient dans la largeur, avec son message', async () => {
    const page = await bench.open({ width: 390, height: 844 });
    const fits = () => page.evaluate(() => ({ doc: document.documentElement.scrollWidth, bar: document.querySelector('#statusbar').scrollWidth - document.querySelector('#statusbar').clientWidth,
      h: document.querySelector('#statusbar').getBoundingClientRect().height }));
    let f = await fits();
    assert.ok(f.doc <= 390 && f.bar <= 0, JSON.stringify(f));
    assert.ok(f.h < 200, `barre trop haute : ${f.h}px`);
    await page.click('#statusbar [data-install]');
    await page.waitForSelector('#statusbar [data-bar-msg]');
    f = await fits();
    assert.ok(f.doc <= 390 && f.bar <= 0, JSON.stringify(f));
    await withProfile(page, vanilla);
    f = await fits();
    assert.ok(f.doc <= 390 && f.bar <= 0, JSON.stringify(f));
    assert.deepEqual(page.errors, []);
  });

  test('en anglais : « Install more (N) », « Play without changes », « Install then Play » ; « ✓ Installed » et « Play » ; le sélecteur change la barre tout de suite', async () => {
    const page = await bench.open(undefined, { lang: 'en' });
    let b = await bar(page);
    assert.equal(b.state, 'more');
    assert.match(b.label, /^Install more \d+$/);
    assert.deepEqual(b.playLabels, ['Play without changes', 'Install then Play']);
    await page.selectOption('#lang-select', 'fr');
    b = await bar(page);
    assert.match(b.label, /^Installer en \+ \d+$/);
    assert.deepEqual(b.playLabels, ['Jouer sans les modifications', 'Installer puis Jouer']);
    await page.selectOption('#lang-select', 'en');
    await withProfile(page, vanilla);
    b = await bar(page);
    assert.match(b.label, /^✓ Installed$/);
    assert.deepEqual(b.playLabels, ['Play']);
    await goModule(page, 'population');
    await setMod(page, ALIVE, true);
    b = await bar(page);
    assert.match(b.label, /^Install \d+$/);
    await withProfile(page, { ...vanilla, preset: null, selection: [], installed: [AIC] });
    b = await bar(page);
    assert.match(b.label, /^Reinstall 1$/);
    assert.deepEqual(page.errors, []);
  });

  test('en anglais : problème bloquant → infobulle en anglais', async () => {
    const page = await bench.open(undefined, { lang: 'en' });
    await goModule(page, 'population');
    await setMod(page, GANGS, true);
    await setMod(page, STREET, true);
    assert.equal((await bar(page)).installTitle, 'Fix the problems in red first.');
    assert.deepEqual(page.errors, []);
  });

  test('en anglais : la section Nexus de Réglages n\'a plus un mot de français (pas connecté, puis connecté)', async () => {
    const FR = /\b(ta|ton|tes|clé|cl[ée]s|compte|connecté|Vérifier|Réglages|ordinateur|Colle|Ouvre|Descends|cadre|page « |gratuit|écrite|enregistrée|vérifiée|envoyée|Se déconnecter|Ce que ça change)\b|[«»éèàç]/i;
    const page = await bench.open(undefined, { lang: 'en' });
    await page.click('[data-tab="reglages"]');
    assert.equal((await page.innerText('.nx-page h1')).trim(), 'Settings');
    const sec = page.locator('.nx-sec:not(.game-sec)');
    let text = await sec.innerText();
    assert.match(text, /Nexus Mods account/);
    assert.match(text, /"Personal API Key"/);
    assert.match(text, /"Request Api Key"/);
    assert.match(text, /"API Keys" page/);
    assert.doesNotMatch(text, FR, text);
    assert.doesNotMatch(await sec.locator('.nx-safe').getAttribute('title'), FR);
    assert.equal(await page.getAttribute('#nx-key', 'placeholder'), 'Paste your key here');
    // Clé vide : l'erreur est en anglais.
    await page.click('[data-nx-action="verify"]');
    await page.waitForSelector('[data-nx-msg] b.bad');
    assert.equal((await page.innerText('[data-nx-msg]')).trim(), 'Paste your key first.');
    // Compte enregistré (gratuit).
    await page.evaluate(() => localStorage.setItem('mem.nexus.v1', JSON.stringify({ key: 'cle-de-test-abcd', name: 'Testeur', premium: false, checkedAt: '2026-12-18T10:00:00Z' })));
    await page.reload(); await page.waitForSelector('[data-nav-domain]');
    await page.click('[data-tab="reglages"]');
    text = await sec.innerText();
    assert.match(text, /Free account/);
    assert.match(text, /ends in abcd/);
    assert.match(text, /Check again/);
    assert.match(text, /Log out/);
    assert.doesNotMatch(text, FR, text);
    await page.click('[data-nx-action="logout"]');
    assert.equal((await page.innerText('[data-nx-msg]')).trim(), 'Key erased from this computer.');
    // Le message déjà affiché suit le changement de langue.
    await page.selectOption('#lang-select', 'fr');
    assert.equal((await page.innerText('[data-nx-msg]')).trim(), 'Clé effacée de cet ordinateur.');
    assert.equal((await page.innerText('.nx-page h1')).trim(), 'Réglages');
    assert.deepEqual(page.errors, []);
  });
});
