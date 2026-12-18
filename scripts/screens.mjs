// screens.mjs : captures pour la page de téléchargement et la page GitHub (README.md), dans landing/img/.
//
//   node scripts/screens.mjs        (ou npm run screens)
//
// Sert site/ sur un port local libre, ouvre chrome-headless-shell (playwright-core,
// MEM_CHROME ou le cache ~/.cache/ms-playwright), localStorage vide, fenêtre 1200 x 750.
// Si ImageMagick (magick) est présent, les PNG sont réduits à 256 couleurs pour rester légers.
// Sans réseau ; à relancer quand l'interface change.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.join(ROOT, 'site');
const OUT = path.join(ROOT, 'landing/img');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' };

function findChrome() {
  if (process.env.MEM_CHROME) return process.env.MEM_CHROME;
  const cache = path.join(os.homedir(), '.cache/ms-playwright');
  const dirs = fs.existsSync(cache) ? fs.readdirSync(cache).filter((d) => d.startsWith('chromium_headless_shell-')) : [];
  dirs.sort((a, b) => Number(b.split('-').pop()) - Number(a.split('-').pop()));
  for (const d of dirs) {
    const exe = path.join(cache, d, 'chrome-headless-shell-linux64/chrome-headless-shell');
    if (fs.existsSync(exe)) return exe;
  }
  throw new Error('aucun navigateur : définir MEM_CHROME ou installer chrome-headless-shell dans ~/.cache/ms-playwright');
}

const server = http.createServer((req, res) => {
  let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.resolve(SITE, '.' + rel);
  if (!file.startsWith(SITE + path.sep)) { res.writeHead(403).end(); return; }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' }).end(buf);
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;

const browser = await chromium.launch({ executablePath: findChrome(), headless: true });
const page = await browser.newPage({ viewport: { width: 1200, height: 750 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(base);
await page.evaluate(() => { localStorage.clear(); localStorage.setItem('mem.lang.v1', JSON.stringify('fr')); }); // captures en français (page FR)
await page.reload();
await page.waitForSelector('[data-nav-domain]');
await page.evaluate(() => document.fonts.ready);

const magick = (() => { try { execFileSync('magick', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
fs.mkdirSync(OUT, { recursive: true });
async function shot(name) {
  await page.waitForTimeout(200);
  const file = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: file });
  if (magick) execFileSync('magick', [file, '-strip', '-colors', '256', `PNG8:${file}`]);
  console.log(`${path.relative(ROOT, file)}  ${Math.round(fs.statSync(file).size / 1024)} Ko`);
}

// 1. Un module : la liste des mods (ON / OFF, points) et « Ce qui change dans le jeu ».
await page.click('[data-nav-domain="population"]');
await shot('launcher-module');

// 2. Presets : ESSENTIALS, COMPLETE, Custom ; ici COMPLETE choisi.
await page.click('[data-tab="presets"]');
await page.click('[data-preset="complete"]').catch(() => page.locator('[data-preset]:not([data-preset=""])').last().click());
await page.click('[data-tab="presets"]');
await page.evaluate(() => document.querySelector('#view .page, #view [class*=page], #view')?.scrollTo?.(0, 0));
await shot('launcher-presets');

// 3. Graphismes : trois modes, mods retenus, ce qui change à l'image.
await page.click('[data-preset=""]').catch(() => {});
await page.click('[data-nav-domain="graphismes"]');
await shot('launcher-graphismes');

// Page GitHub (README) : les loadouts tout faits, depuis un premier lancement (ESSENTIALS + Beau cochés d'office).
await page.evaluate(() => { localStorage.clear(); localStorage.setItem('mem.lang.v1', JSON.stringify('fr')); }); // captures en français (page FR)
await page.reload();
await page.waitForSelector('[data-nav-domain]');
await page.evaluate(() => document.fonts.ready);
// Comme au premier lancement de l'exe : rien d'installé (le profil du navigateur note un mod « installé » par défaut).
await page.evaluate(() => { const k = 'mem.profile.v1'; const p = JSON.parse(localStorage.getItem(k) || 'null'); if (p) { p.installed = []; p.installedDeps = []; localStorage.setItem(k, JSON.stringify(p)); } });
await page.reload();
await page.waitForSelector('[data-nav-domain]');
// 4. ESSENTIALS, le départ par défaut.
await page.click('[data-tab="presets"]');
await shot('loadout-essentials');
// 5. Graphismes : Beau, le mode par défaut.
await page.click('[data-nav-domain="graphismes"]');
await shot('loadout-graphismes');
// 6. COMPLETE, pour aller plus loin.
await page.click('[data-tab="presets"]');
await page.click('[data-preset="complete"]');
await page.click('[data-tab="presets"]');
await shot('loadout-complete');

// Mêmes captures en anglais (langue par défaut de l'application), pour la partie anglaise de la page GitHub.
await page.evaluate(() => {
  localStorage.setItem('mem.lang.v1', JSON.stringify('en'));
  const k = 'mem.profile.v1'; const p = JSON.parse(localStorage.getItem(k) || 'null');
  if (p) { delete p.loadoutSaves; delete p.loadoutBase; p.name = 'My profile'; localStorage.setItem(k, JSON.stringify(p)); }
});
await page.reload();
await page.waitForSelector('[data-nav-domain]');
await page.click('[data-tab="presets"]');
await page.click('[data-preset="essentials"]');
await page.click('[data-tab="presets"]');
await shot('loadout-essentials-en');
await page.click('[data-nav-domain="graphismes"]');
await shot('loadout-graphismes-en');
await page.click('[data-tab="presets"]');
await page.click('[data-preset="complete"]');
await page.click('[data-tab="presets"]');
await shot('loadout-complete-en');

await browser.close();
server.close();
if (errors.length) { console.error('erreurs JS :', errors); process.exit(1); }
