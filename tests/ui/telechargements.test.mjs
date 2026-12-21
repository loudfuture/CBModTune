// Compte Nexus (Réglages) et gestionnaire de téléchargements, dans le navigateur.
// L'API Nexus est imitée par page.route (forme documentée des réponses de l'API v1) : aucune vraie clé,
// aucun appel réel à Nexus. Le téléchargement suivi par curl est testé avec l'application (docs/launcher.md).
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skipReason, startBench } from './harness.mjs';

const skip = await skipReason();
const GOOD = 'GOODKEY123';
const AIC = 'nexus:cyberpunk2077:35436'; // AI Companions, toujours dans la sélection par défaut
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'apikey,application-name,application-version', 'content-type': 'application/json' };

// Faux Nexus : clé GOOD seulement ; premium ou gratuit ; options pour forcer une réponse.
async function fakeNexus(page, { premium = true, filesStatus = 200, delay = 0 } = {}) {
  const calls = [];
  await page.route('https://api.nexusmods.com/**', async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    const h = req.headers();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 200, headers: cors });
    calls.push({ path: u.pathname, params: Object.fromEntries(u.searchParams), headers: h });
    const reply = (status, body) => route.fulfill({ status, headers: cors, body: JSON.stringify(body) });
    if (h.apikey !== GOOD) return reply(401, { message: 'Please provide a valid API Key' });
    if (u.pathname === '/v1/users/validate.json') {
      return reply(200, { user_id: 1, key: GOOD, name: 'Vee', is_premium: premium, is_supporter: false, email: 'v@example.invalid', profile_url: '' });
    }
    let m = /^\/v1\/games\/cyberpunk2077\/mods\/(\d+)\/files\.json$/.exec(u.pathname);
    if (m) {
      if (delay) await new Promise((r) => setTimeout(r, delay));
      if (filesStatus !== 200) return reply(filesStatus, { message: 'x' });
      const id = Number(m[1]);
      return reply(200, { file_updates: [], files: [
        { file_id: id * 10 + 2, category_id: 1, category_name: 'MAIN', name: 'Ancien principal', version: '1.0', file_name: `Mod-${id}-1-0.zip`, size_kb: 1100, uploaded_timestamp: 1700000100 },
        { file_id: id * 10 + 1, category_id: 1, category_name: 'MAIN', name: 'Principal', version: '2.0', file_name: `Mod-${id}-2-0.zip`, size_kb: 1200, size_in_bytes: 1228800, uploaded_timestamp: 1700000300 },
        { file_id: id * 10 + 3, category_id: 3, category_name: 'OPTIONAL', name: 'Option', version: '2.0', file_name: `Opt-${id}.7z`, size_kb: 30, uploaded_timestamp: 1700000400 },
        { file_id: id * 10 + 4, category_id: 4, category_name: 'OLD_VERSION', name: 'Vieille', version: '0.1', file_name: `Old-${id}.zip`, size_kb: 30, uploaded_timestamp: 1600000000 },
      ] });
    }
    m = /^\/v1\/games\/cyberpunk2077\/mods\/(\d+)\/files\/(\d+)\/download_link\.json$/.exec(u.pathname);
    if (m) {
      const nxm = u.searchParams.get('key') && u.searchParams.get('expires');
      if (!premium && !nxm) return reply(403, { message: 'premium only' });
      return reply(200, [{ name: 'Nexus CDN', short_name: 'Nexus CDN', URI: `https://supporter-files.nexus-cdn.com/1/${m[1]}/${m[2]}.zip?md5=a&expires=9` }]);
    }
    return reply(404, {});
  });
  return calls;
}

// « Voir les fichiers » ouvre la fenêtre des fichiers du mod (spec §20 point 38) ; on la ferme pour la ligne.
// Fenêtre des fichiers d'un mod (seul endroit où l'on voit et coche ses fichiers).
const WIN = '#modal[open] [data-opt-window]';
async function openFilesWindow(page, key) {
  await page.click(`[data-dl-row="${key}"] [data-dl-action="files"]`);
  await page.locator(`${WIN} [data-opt-file]`).first().waitFor();
}
async function closeFilesWindow(page) {
  await page.locator('#modal[open] [data-opt-window]').waitFor();
  await page.click('#modal .modal-head [data-close]');
  await page.waitForFunction(() => !document.querySelector('#modal').open);
}
const jsErrors = (page) => page.errors.filter((e) => !/Failed to load resource/.test(e));
const futureTs = () => Math.floor(Date.now() / 1000) + 3600;

// Mots témoins du français (« a » et « ou » exclus : faux positifs) ; le texte est coupé en mots, accents compris.
const FR_WORDS = new Set(['le', 'la', 'les', 'des', 'du', 'de', 'un', 'une', 'ton', 'ta', 'tes', 'pour', 'dans', 'sur', 'et', 'est', 'à',
  'fichier', 'fichiers', 'dossier', 'jeu', 'coche', 'colle', 'aucun', 'rien', 'lien', 'réglages', 'annuler', 'ouvrir', 'compte',
  'gratuit', 'connecté', 'attente', 'terminé', 'erreur', 'lecture', 'principal', 'optionnel', 'divers', 'outil', 'nécessaire', 'réessayer', 'clé']);
const frenchIn = (text) => text.split(/[^\p{L}']+/u).map((w) => w.toLowerCase()).filter((w) => FR_WORDS.has(w) || w.startsWith('télécharg') || /^(l|d|n|qu|s|c|j|t)'/.test(w));
// Texte d'une zone sans les parties qui viennent d'autres fichiers (noms de mods et de fichiers, choix d'installation, quotas).
const ownText = (page, sel, skip) => page.$eval(sel, (el, skip) => {
  const c = el.cloneNode(true);
  for (const x of c.querySelectorAll(skip)) x.remove();
  document.body.append(c); const t = c.innerText; c.remove();
  return t;
}, skip);

async function connect(page, key = GOOD) {
  await page.click('[data-tab="reglages"]');
  await page.fill('#nx-key', key);
  await page.click('[data-nx-action="verify"]');
  await page.waitForFunction(() => !document.querySelector('[data-nx-action="verify"]')?.disabled || document.querySelector('[data-nx-name]'));
  await page.waitForSelector('[data-nx-name], [data-nx-msg] b.bad');
}

describe('interface : compte Nexus et téléchargements', { skip: skip ?? false }, () => {
  let bench;
  before(async () => { bench = await startBench(); });
  after(async () => { await bench?.stop(); });

  test('par loadout : groupes Preset ESSENTIALS, Graphismes Beau et Outils, chacun avec son avancement ; aucun bouton qui retire un mod', async () => {
    const page = await bench.open();
    const calls = await fakeNexus(page);
    assert.equal(await page.locator('.side-foot [data-tab="telechargements"]').innerText(), 'Téléchargements');
    assert.equal(await page.locator('.side-foot [data-tab="reglages"]').innerText(), 'Réglages');
    await page.click('[data-tab="telechargements"]');
    assert.deepEqual(await page.$$eval('[data-dl-group]', (l) => l.map((e) => e.dataset.dlGroup)), ['preset', 'graphics', 'tools']);
    assert.equal((await page.innerText('[data-dl-group="preset"] [data-dl-gname]')).trim(), 'ESSENTIALS');
    assert.equal((await page.innerText('[data-dl-group="graphics"] [data-dl-gname]')).trim(), 'Beau');
    assert.ok(await page.locator(`[data-dl-group="preset"] [data-dl-row="${AIC}"]`).count(), 'AI Companions dans le groupe du preset');
    assert.ok(await page.locator('[data-dl-group="tools"] [data-dl-row="fw:cet"]').count(), 'les outils demandés dans leur groupe');
    assert.match(await page.innerText('[data-dl-row="fw:cet"] .dl-for'), /^pour \d+ mods$/);
    const gfxRows = await page.locator('[data-dl-group="graphics"] [data-dl-row]').count();
    assert.equal(gfxRows, 3, 'les 3 mods du mode Beau');
    for (const g of ['preset', 'graphics', 'tools']) {
      const linked = await page.locator(`[data-dl-group="${g}"] [data-dl-row]:not([data-dl-status="nolink"])`).count();
      assert.match(await page.innerText(`[data-dl-group="${g}"] [data-dl-gprog]`), new RegExp(`^0 / ${linked} prêt`), g);
      assert.equal(await page.locator(`[data-dl-group="${g}"] [data-dl-gprog] [role="progressbar"]`).count(), 1, `barre du groupe ${g}`);
    }
    const nolink = page.locator('[data-dl-status="nolink"]');
    if (await nolink.count()) assert.match(await nolink.first().innerText(), /Sans lien Nexus/);
    assert.match(await page.innerText(`[data-dl-row="${AIC}"] [data-dl-state]`), /^À télécharger/);
    // Pas de retrait mod par mod : ni Annuler, ni Télécharger, ni Retirer sur une ligne.
    assert.equal(await page.locator('[data-dl-row] [data-dl-action="cancel"], [data-dl-row] [data-dl-action="start"], [data-dl-row] [data-dl-action="remove"]').count(), 0);
    const rowWords = await page.$$eval('[data-dl-row] .dl-btns', (l) => l.map((e) => e.innerText).join(' '));
    assert.doesNotMatch(rowWords, /Annuler|Retirer|Enlever|Supprimer|Télécharger/);
    // Un seul contrôle global.
    assert.deepEqual(await page.$$eval('.dl-page [data-dl-control] button', (l) => l.map((e) => e.dataset.dlAction)), ['all']);

    await page.evaluate(() => { document.querySelector('[data-dl-banner]').innerHTML = ''; });
    await page.click('[data-dl-action="all"]');
    const msg = page.locator('[data-dl-banner-msg="bad"]');
    await msg.waitFor();
    assert.equal((await msg.locator('b').innerText()).trim(), 'Pas de compte Nexus : ajoute ta clé dans Réglages.');
    assert.equal(await msg.getAttribute('role'), 'alert');
    assert.equal(await msg.locator('b').evaluate((el) => getComputedStyle(el).color), 'rgb(238, 93, 85)', 'texte rouge');
    await page.click('[data-dl-banner-msg="bad"] [data-tab="reglages"]');
    assert.equal((await page.innerText('.page h1')).trim(), 'Réglages');
    assert.equal(await page.locator('#nx-key').isVisible(), true);
    assert.equal(await page.locator('a[href*="nexusmods.com/users/myaccount"]').count(), 1, 'lien vers la page de la clé');
    const steps = await page.innerText('.nx-steps');
    for (const t of ['API Keys', 'tout en bas', 'Personal API Key', 'Request Api Key', 'Vérifier']) assert.ok(steps.includes(t), `tuto : « ${t} » absent`);
    assert.match(await page.innerText('.nx-warn'), /uniquement la clé du cadre « Personal API Key »/);
    assert.deepEqual(calls, [], 'aucun appel à Nexus sans clé');
    assert.deepEqual(jsErrors(page), []);
  });

  test('la liste suit les choix : changer de preset ou de mode graphique change les groupes ; « Changer » mène à Presets', async () => {
    const page = await bench.open();
    await page.click('[data-tab="telechargements"]');
    const n0 = await page.locator('[data-dl-group="preset"] [data-dl-row]').count();
    await page.click('[data-dl-group="preset"] .dl-change');
    assert.equal((await page.innerText('.mhead h1')).trim(), 'Presets');
    await page.click('[data-preset="complete"]');
    await page.click('[data-tab="telechargements"]');
    assert.equal((await page.innerText('[data-dl-group="preset"] [data-dl-gname]')).trim(), 'COMPLETE');
    assert.ok(await page.locator('[data-dl-group="preset"] [data-dl-row]').count() > n0, 'COMPLETE a plus de mods qu\'ESSENTIALS');
    await page.click('[data-dl-group="graphics"] .dl-change');
    await page.click('[data-mode="full"]');
    await page.click('[data-tab="telechargements"]');
    assert.equal((await page.innerText('[data-dl-group="graphics"] [data-dl-gname]')).trim(), 'Spectaculaire');
    assert.equal(await page.locator('[data-dl-group="graphics"] [data-dl-row]').count(), 10);
    await page.click('[data-tab="presets"]');
    await page.click('[data-preset="vanilla"]');
    await page.click('[data-tab="telechargements"]');
    assert.equal(await page.locator('[data-dl-group]').count(), 0, 'Vanilla : rien à télécharger');
    assert.match(await page.innerText('[data-dl-list]'), /sélection est vide/);
    assert.deepEqual(jsErrors(page), []);
  });

  test('Réglages : clé invalide → erreur rouge ; bonne clé premium → nom, Premium et ce que ça change ; la clé ne va qu\'à Nexus ; se déconnecter l\'efface', async () => {
    const page = await bench.open();
    const calls = await fakeNexus(page, { premium: true });
    const elsewhere = [];
    page.on('request', (r) => {
      if (new URL(r.url()).hostname === 'api.nexusmods.com') return;
      if (r.url().includes(GOOD) || JSON.stringify(r.headers()).includes(GOOD)) elsewhere.push(r.url());
    });
    await connect(page, 'BADKEY000');
    assert.match(await page.innerText('[data-nx-msg] b.bad'), /Cette clé ne marche pas/);
    assert.equal(await page.evaluate(() => localStorage.getItem('mem.nexus.v1')), null, 'une mauvaise clé n\'est pas gardée');

    await connect(page);
    assert.equal(await page.innerText('[data-nx-name]'), 'Vee');
    assert.equal((await page.innerText('[data-nx-type]')).trim(), 'Premium');
    assert.match(await page.innerText('.nx-sec'), /directement, en un clic/);
    assert.match(await page.innerText('.nx-sec'), /écrite en clair/);
    assert.doesNotMatch(await page.innerText('.nx-sec'), new RegExp(GOOD), 'la clé n\'est pas affichée en entier');

    const v = calls.find((c) => c.path === '/v1/users/validate.json' && c.headers.apikey === GOOD);
    assert.equal(v.headers['application-name'], 'CBModTune');
    assert.match(v.headers['application-version'], /^\d+\.\d+\.\d+$/);
    assert.equal(await page.evaluate(() => localStorage.getItem('mem.profile.v1').includes('GOODKEY')), false, 'pas dans le profil');

    await page.click('[data-nx-action="logout"]');
    assert.equal(await page.evaluate(() => localStorage.getItem('mem.nexus.v1')), null);
    assert.equal(await page.locator('#nx-key').isVisible(), true);
    assert.deepEqual(elsewhere, [], 'la clé n\'est envoyée nulle part ailleurs');
    assert.deepEqual(jsErrors(page), []);
  });

  test('premium : les vrais fichiers du mod sont listés, le dernier MAIN coché ; chaque fichier coché reçoit son lien', async () => {
    const page = await bench.open();
    const calls = await fakeNexus(page, { premium: true });
    await connect(page);
    await page.click('[data-tab="telechargements"]');
    assert.match(await page.innerText('[data-dl-account]'), /Vee, Premium/);
    assert.match(await page.innerText('[data-dl-quota]'), /navigateur/);
    const row = page.locator(`[data-dl-row="${AIC}"]`);
    await openFilesWindow(page, AIC);
    const boxes = () => page.$$eval(`${WIN} input[data-opt-file]`, (l) => l.map((o) => [o.value, o.checked]));
    assert.deepEqual(await boxes(), [['354361', true], ['354362', false], ['354363', true]], 'MAIN d\'abord (le plus récent coché), contenu optionnel coché, pas d\'ancienne version');
    assert.match(await page.innerText(WIN), /1,2 Mo/);
    assert.match(await page.innerText(WIN), /optionnel/);
    assert.equal(await row.locator('input').count(), 0, 'aucune case sur la ligne : les fichiers sont dans la fenêtre');

    // Une partie seulement : l'optionnel (déjà coché). Sans le principal, la fenêtre prévient.
    await page.locator(`${WIN} input[data-opt-file][value="354361"]`).uncheck();
    await page.locator(`${WIN} [data-opt-nocore]`).waitFor();
    await closeFilesWindow(page);
    await page.click('[data-dl-action="all"]');
    await page.waitForSelector(`[data-dl-row="${AIC}"][data-dl-status="link-ready"]`);
    assert.equal(await page.getAttribute(`[data-dl-row="${AIC}"] a[data-dl-link][data-dl-fid="354363"]`, 'href'), 'https://supporter-files.nexus-cdn.com/1/35436/354363.zip?md5=a&expires=9');
    assert.deepEqual(calls.find((c) => c.path.endsWith('/354363/download_link.json')).params, {}, 'premium : ni key ni expires');
    assert.equal(calls.filter((c) => c.path.endsWith('/354361/download_link.json')).length, 0, 'un fichier décoché n\'est pas demandé');

    // On recoche le principal : seul lui est demandé (l'optionnel a déjà son lien), chacun garde son état.
    await page.waitForSelector('.dl-page [data-dl-control] [data-dl-action="all"]');
    await openFilesWindow(page, AIC);
    await page.locator(`${WIN} input[data-opt-file][value="354361"]`).check();
    await closeFilesWindow(page);
    await page.click('[data-dl-action="all"]');
    await page.waitForSelector(`[data-dl-row="${AIC}"] a[data-dl-link][data-dl-fid="354361"]`);
    assert.equal(await page.locator(`[data-dl-row="${AIC}"] a[data-dl-link]`).count(), 2);
    assert.equal(calls.filter((c) => c.path.endsWith('/354363/download_link.json')).length, 1, 'pas redemandé');
    assert.equal(calls.filter((c) => c.path.endsWith('/files.json') && c.path.includes('/35436/')).length, 1, 'liste lue une fois');
    assert.deepEqual(jsErrors(page), []);
  });

  test('gratuit : « Ouvrir sur Nexus », état « À ouvrir sur Nexus », collage d\'un lien nxm (mauvais → rouge, bon → lien demandé avec key et expires)', async () => {
    const page = await bench.open();
    const calls = await fakeNexus(page, { premium: false });
    await connect(page);
    assert.equal((await page.innerText('[data-nx-type]')).trim(), 'Compte gratuit');
    assert.match(await page.innerText('.nx-sec'), /Mod Manager Download/);
    await page.click('[data-tab="telechargements"]');
    const row = page.locator(`[data-dl-row="${AIC}"]`);
    const nexus = row.locator('a[data-dl-nexus]');
    assert.equal(await nexus.getAttribute('href'), 'https://www.nexusmods.com/cyberpunk2077/mods/35436?tab=files');
    assert.equal(await nexus.getAttribute('target'), '_blank');

    await page.click('[data-dl-action="all"]');
    await page.waitForSelector(`[data-dl-row="${AIC}"][data-dl-status="needs-nxm"]`);
    assert.match(await row.locator('[data-dl-state]').innerText(), /Compte gratuit : à ouvrir sur Nexus/);
    assert.equal(calls.filter((c) => c.path.endsWith('download_link.json')).length, 0, 'aucun lien demandé sans nxm');
    // Le lien se colle sur la ligne du mod (dans son groupe).
    const input = row.locator('[data-dl-nxm-input]');
    const use = row.locator('[data-dl-action="nxm"]');
    await input.fill('https://www.nexusmods.com/cyberpunk2077/mods/35436');
    await use.click();
    assert.match(await row.locator('[data-dl-paste-msg-row] b.bad').innerText(), /nxm/);
    await input.fill('nxm://cyberpunk2077/mods/35436/files/354361?key=abc&expires=1000');
    await use.click();
    assert.match(await row.locator('[data-dl-paste-msg-row] b.bad').innerText(), /plus valable/);

    const ts = futureTs();
    await input.fill(`nxm://cyberpunk2077/mods/35436/files/354362?key=Kx_9-a&expires=${ts}&user_id=1`);
    await input.press('Enter');
    for (let i = 0; i < 100 && !calls.some((c) => c.path.endsWith('/354362/download_link.json')); i++) await page.waitForTimeout(100);
    await page.waitForTimeout(300);
    const link = calls.find((c) => c.path.endsWith('/354362/download_link.json'));
    assert.deepEqual(link.params, { key: 'Kx_9-a', expires: String(ts) });
    assert.equal(await page.getAttribute(`[data-dl-row="${AIC}"]`, 'data-dl-status'), 'needs-nxm', 'le principal attend toujours son lien nxm');
    await openFilesWindow(page, AIC);
    assert.equal(await page.isChecked(`${WIN} input[data-opt-file][value="354362"]`), true, 'le fichier du lien est coché');
    await closeFilesWindow(page);

    // Lien d'un mod absent de la liste : une ligne s'ajoute.
    await page.fill('#dl-nxm', `nxm://cyberpunk2077/mods/990001/files/9900011?key=k&expires=${ts}`);
    await page.click('.dl-paste [data-dl-action="nxm"]');
    await page.waitForSelector('[data-dl-row="nxm:990001"][data-dl-status="link-ready"]');
    assert.match(await page.innerText('[data-dl-row="nxm:990001"]'), /Mod Nexus n°990001/);
    assert.ok(await page.locator('[data-dl-group="other"] [data-dl-row="nxm:990001"]').count(), 'groupe « Ajoutés par lien nxm:// »');
    assert.deepEqual(jsErrors(page), []);
  });

  test('en anglais : Téléchargements sans clé puis compte gratuit, aucun mot français dans les textes de l\'onglet', async () => {
    const page = await bench.open(undefined, { lang: 'en' });
    await fakeNexus(page, { premium: false });
    await page.click('[data-tab="telechargements"]');
    assert.equal((await page.innerText('.dl-page h1')).trim(), 'Downloads');
    assert.equal((await page.innerText('[data-dl-action="all"]')).trim(), 'Download all');
    assert.deepEqual((await page.$$eval('.dl-facts dt', (l) => l.map((e) => e.innerText.trim()))), ['Nexus account', 'Folder', 'Quota']);
    assert.match(await page.innerText('[data-dl-account]'), /^Not connected\s+Add your key in Settings$/);
    assert.match(await page.innerText('.dl-facts'), /your browser's Downloads folder/);
    assert.equal((await page.innerText('[data-dl-group="preset"] .dl-gk')).trim().toLowerCase(), 'preset');
    assert.equal((await page.innerText('[data-dl-group="graphics"] [data-dl-gname]')).trim(), 'Nice');
    assert.match(await page.innerText('[data-dl-group="tools"] .dl-gt'), /tools needed/i);
    assert.match(await page.innerText('[data-dl-group="preset"] [data-dl-gprog]'), /^0 \/ \d+ ready$/);
    assert.equal((await page.innerText('[data-dl-group="preset"] .dl-change')).trim(), 'Change');
    await page.click('[data-dl-action="all"]');
    await page.locator('[data-dl-banner-msg="bad"]').waitFor();
    assert.equal((await page.innerText('[data-dl-banner-msg="bad"] [data-tab="reglages"]')).trim(), 'Open Settings');
    const nolink = page.locator('[data-dl-status="nolink"] [data-dl-state]');
    if (await nolink.count()) assert.equal((await nolink.first().innerText()).trim(), 'No Nexus link');
    assert.match(await page.innerText('[data-dl-row="fw:cet"] .dl-for'), /^for \d+ mods$/);

    await connect(page);
    await page.click('[data-tab="telechargements"]');
    assert.match(await page.innerText('[data-dl-account]'), /^Vee, Free account · Settings$/);
    assert.equal((await page.innerText('.dl-paste label')).trim(), 'nxm:// link');
    assert.match(await page.getAttribute('.dl-paste', 'title'), /Mod Manager Download/);
    assert.equal((await page.innerText('.dl-paste [data-dl-action="nxm"]')).trim(), 'Use this link');
    const row = page.locator(`[data-dl-row="${AIC}"]`);
    assert.equal((await row.locator('[data-dl-action="files"]').innerText()).trim(), 'Files');
    assert.equal((await row.locator('a[data-dl-nexus]').innerText()).trim(), 'Open on Nexus');
    assert.match(await row.locator('[data-dl-choices-sum]').innerText(), /^Voice: Pocket/);
    await openFilesWindow(page, AIC);
    assert.match(await page.innerText(WIN), /To download \(1\.2 MB\)/);
    assert.match(await page.innerText(WIN), /optional/);
    await closeFilesWindow(page);
    await page.click('[data-dl-action="all"]');
    await page.waitForSelector(`[data-dl-row="${AIC}"][data-dl-status="needs-nxm"]`);
    assert.equal((await row.locator('[data-dl-state]').innerText()).trim(), 'Free account: open on Nexus');
    assert.equal((await row.locator('[data-dl-action="nxm"]').innerText()).trim(), 'Use this link');
    assert.match(await row.locator('[data-dl-nxm-input]').getAttribute('title'), /^On Nexus, "Mod Manager Download"/);
    await page.fill('#dl-nxm', `nxm://cyberpunk2077/mods/990001/files/9900011?key=k&expires=${futureTs()}`);
    await page.click('.dl-paste [data-dl-action="nxm"]');
    await page.waitForSelector('[data-dl-row="nxm:990001"][data-dl-status="link-ready"]');
    assert.equal((await page.innerText('[data-dl-paste-msg]')).trim(), 'Link received for "Nexus mod #990001".');
    assert.match(await page.innerText('[data-dl-row="nxm:990001"]'), /Nexus mod #990001/);
    assert.match((await page.innerText('[data-dl-row="nxm:990001"] [data-dl-state]')).trim(), /^Link ready\s*· Download the file$/);
    assert.match(await page.innerText('[data-dl-group="other"] .dl-gt'), /Added by nxm:\/\/ link/i);

    const text = await ownText(page, '.dl-page', '.dl-name, .dl-fn, [data-dl-choices], [data-dl-quota], [data-dl-gname]');
    assert.deepEqual(frenchIn(text), [], text);
    // Le choix de langue redessine l'onglet en français, message collé compris.
    await page.selectOption('#lang-select', 'fr');
    assert.equal((await page.innerText('.dl-page h1')).trim(), 'Téléchargements');
    assert.equal((await page.innerText('[data-dl-row="nxm:990001"] .dl-name b')).trim(), 'Mod Nexus n°990001');
    assert.deepEqual(jsErrors(page), []);
  });

  test('quota épuisé (429) : erreur en mots simples, la file s\'arrête', async () => {
    const page = await bench.open();
    await fakeNexus(page, { premium: true, filesStatus: 429 });
    await connect(page);
    await page.click('[data-tab="telechargements"]');
    await page.click('[data-dl-action="all"]');
    await page.waitForSelector('[data-dl-banner-msg="bad"]');
    assert.match(await page.innerText('[data-dl-banner-msg="bad"]'), /trop de demandes/);
    assert.equal(await page.locator('[data-dl-status="error"]').count(), 1, 'une seule demande, puis arrêt');
    assert.equal(await page.locator('[data-dl-status="queued"], [data-dl-status="listing"]').count(), 0);
    assert.deepEqual(jsErrors(page), []);
  });

  test('Pause / Reprendre pour tout l\'ensemble : la file est gardée, rien ne part en pause, la pause survit à un rechargement', async () => {
    const page = await bench.open();
    const calls = await fakeNexus(page, { premium: true, delay: 300 });
    await connect(page);
    await page.click('[data-tab="telechargements"]');
    await page.click('[data-dl-action="all"]');
    await page.waitForSelector('.dl-page [data-dl-control] [data-dl-action="pause"]');
    assert.deepEqual(await page.$$eval('.dl-page [data-dl-control] button', (l) => l.map((e) => e.dataset.dlAction)), ['pause', 'stop']);
    await page.click('[data-dl-action="pause"]');
    assert.deepEqual(await page.$$eval('.dl-page [data-dl-control] button', (l) => l.map((e) => e.dataset.dlAction)), ['resume', 'stop']);
    assert.equal((await page.innerText('[data-dl-paused]')).trim(), 'En pause');
    const saved = JSON.parse(await page.evaluate(() => localStorage.getItem('mem.downloads.pause.v1')));
    assert.equal(saved.paused, true);
    assert.ok(saved.keys.length > 1, 'les lignes qui attendaient sont gardées');
    // Le travail en cours finit, puis plus rien ne part.
    await page.waitForTimeout(500);
    const n = calls.length;
    await page.waitForTimeout(900);
    assert.equal(calls.length, n, 'aucune demande à Nexus pendant la pause');
    assert.ok(await page.locator('[data-dl-row][data-dl-status="paused"]').count() > 0);
    assert.equal(await page.locator('[data-dl-row][data-dl-status="queued"]').count(), 0);
    assert.match(await page.innerText('[data-dl-row][data-dl-status="paused"] [data-dl-state]'), /En pause/);

    await page.reload();
    await page.waitForSelector('[data-nav-domain]');
    await page.click('[data-tab="telechargements"]');
    assert.deepEqual(await page.$$eval('.dl-page [data-dl-control] button', (l) => l.map((e) => e.dataset.dlAction)), ['resume', 'stop'], 'pause gardée');
    const pausedRows = await page.locator('[data-dl-row][data-dl-status="paused"]').count();
    assert.ok(pausedRows > 0, 'les lignes en attente restent « En pause » après un rechargement');

    await page.click('[data-dl-action="resume"]');
    await page.waitForFunction(() => !document.querySelector('[data-dl-row][data-dl-status="paused"], [data-dl-row][data-dl-status="queued"], [data-dl-row][data-dl-status="listing"], [data-dl-row][data-dl-status="linking"]')
      && document.querySelector('.dl-page [data-dl-control] [data-dl-action="all"]'), null, { timeout: 30000 });
    assert.equal(await page.evaluate(() => localStorage.getItem('mem.downloads.pause.v1')), null);
    assert.ok(calls.length > n, 'Reprendre relance les demandes');
    assert.equal(await page.locator('[data-dl-row][data-dl-status="link-ready"]').count(), await page.locator('[data-dl-row]:not([data-dl-status="nolink"])').count(), 'tout l\'ensemble est prêt');
    assert.match(await page.innerText('[data-dl-group="preset"] [data-dl-gprog]'), /✓/);
    assert.deepEqual(jsErrors(page), []);
  });

  test('Arrêter vide la file (en cours ou en pause) ; les lignes redeviennent « À télécharger »', async () => {
    const page = await bench.open();
    const calls = await fakeNexus(page, { premium: true, delay: 300 });
    await connect(page);
    await page.click('[data-tab="telechargements"]');
    await page.click('[data-dl-action="all"]');
    await page.waitForSelector('.dl-page [data-dl-control] [data-dl-action="stop"]');
    await page.click('[data-dl-action="stop"]');
    await page.waitForSelector('.dl-page [data-dl-control] [data-dl-action="all"]');
    await page.waitForTimeout(500);
    const n = calls.length;
    await page.waitForTimeout(700);
    assert.equal(calls.length, n, 'plus rien ne part après Arrêter');
    assert.equal(await page.locator('[data-dl-row][data-dl-status="queued"], [data-dl-row][data-dl-status="paused"]').count(), 0);
    assert.ok(await page.locator('[data-dl-row][data-dl-status="idle"]').count() > 0);

    // En pause, puis Arrêter.
    await page.click('[data-dl-action="all"]');
    await page.click('[data-dl-action="pause"]');
    await page.click('[data-dl-action="stop"]');
    await page.waitForSelector('.dl-page [data-dl-control] [data-dl-action="all"]');
    assert.equal(await page.evaluate(() => localStorage.getItem('mem.downloads.pause.v1')), null);
    assert.equal(await page.locator('[data-dl-paused]').count(), 0);
    await page.waitForTimeout(500);
    assert.equal(await page.locator('[data-dl-row][data-dl-status="paused"], [data-dl-row][data-dl-status="queued"]').count(), 0);
    assert.deepEqual(jsErrors(page), []);
  });

  test('390 px : Réglages et Téléchargements tiennent sans débordement', async () => {
    const page = await bench.open({ width: 390, height: 844 });
    await fakeNexus(page, { premium: false });
    await connect(page);
    const over = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.equal(await over(), 0, 'Réglages');
    await page.click('[data-tab="telechargements"]');
    await openFilesWindow(page, AIC);
    assert.equal(await page.evaluate(() => { const b = document.querySelector('#modal-body'); return b.scrollWidth - b.clientWidth; }), 0, 'fenêtre des fichiers');
    await closeFilesWindow(page);
    assert.equal(await over(), 0, 'Téléchargements');
    const wide = await page.$$eval('.dl-page *', (l) => l.filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).map((e) => e.className || e.tagName).slice(0, 5));
    assert.deepEqual(wide, []);
    assert.deepEqual(jsErrors(page), []);
  });
});
