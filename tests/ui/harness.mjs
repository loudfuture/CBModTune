// Banc commun des tests d'interface : serveur statique Node sur site/, chromium headless,
// localStorage vidé à chaque page. Sélecteurs : data-*, id, .mrow, .modal-head uniquement.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../site');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
};

export const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/catalog.demo.json'), 'utf8'));
export const modName = (id) => catalog.mods.find((m) => m.id === id)?.name ?? id;

function startServer() {
  const server = http.createServer((req, res) => {
    let rel;
    try { rel = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(ROOT, '.' + rel);
    if (file !== ROOT && !file.startsWith(ROOT + path.sep)) { res.writeHead(403).end(); return; }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404, { 'content-type': 'text/plain' }).end('not found'); return; }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(buf);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

// MEM_CHROME, sinon (Windows) Chrome ou Edge installés, sinon le chrome-headless-shell le plus récent du cache Playwright.
const WINDOWS_BROWSERS = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];
function findChrome() {
  if (process.env.MEM_CHROME) return fs.existsSync(process.env.MEM_CHROME) ? process.env.MEM_CHROME : null;
  if (process.platform === 'win32') {
    const found = WINDOWS_BROWSERS.find((p) => fs.existsSync(p));
    if (found) return found;
  }
  const cache = path.join(os.homedir(), '.cache/ms-playwright');
  let dirs = [];
  try { dirs = fs.readdirSync(cache).filter((d) => d.startsWith('chromium_headless_shell-')); } catch { return null; }
  dirs.sort((a, b) => Number(b.split('-').pop()) - Number(a.split('-').pop()));
  for (const d of dirs) {
    const exe = path.join(cache, d, 'chrome-headless-shell-linux64/chrome-headless-shell');
    if (fs.existsSync(exe)) return exe;
  }
  return null;
}

// Raison de sauter les tests (string) ou null si tout est disponible.
let chromium = null;
export async function skipReason() {
  try { ({ chromium } = await import('playwright-core')); } catch {
    return 'playwright-core absent : lancer « npm install » (devDependency) pour activer les tests d\'interface.';
  }
  if (!findChrome()) {
    return process.env.MEM_CHROME
      ? `MEM_CHROME=${process.env.MEM_CHROME} introuvable.`
      : 'aucun navigateur : définir MEM_CHROME (chemin d\'un Chromium) ou installer chrome-headless-shell dans ~/.cache/ms-playwright.';
  }
  return null;
}

export async function startBench() {
  const server = await startServer();
  const browser = await chromium.launch({ executablePath: findChrome(), headless: true });
  const base = `http://127.0.0.1:${server.address().port}/`;

  // Nouvelle page, contexte isolé, localStorage vide ; les erreurs JS sont collectées dans page.errors.
  async function open(viewport = { width: 1440, height: 900 }, opts = {}) {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') page.errors.push(`console.error: ${m.text()}`); });
    await page.goto(base);
    await page.evaluate(() => localStorage.clear());
    // Les tests existants lisent les textes français : on les ouvre en français (l'anglais est la langue par
    // défaut de l'application, voir site/js/i18n.js) ; open({ lang: 'en' }) pour tester l'anglais.
    await page.evaluate((l) => { if (l) localStorage.setItem('mem.lang.v1', JSON.stringify(l)); }, opts.lang === undefined ? 'fr' : opts.lang);
    await page.reload();
    await page.waitForSelector('[data-nav-domain]');
    return page;
  }

  async function stop() {
    await browser.close().catch(() => {});
    await new Promise((r) => server.close(r));
  }
  return { base, open, stop };
}

// ---------------------------------------------------------------- aides

export const statusText = (page) => page.innerText('#statusbar');
// Nombre de problèmes bloquants annoncés dans la barre d'état (0 si aucun).
export async function problemCount(page) {
  const m = (await statusText(page)).match(/(\d+)\s*probl[eè]mes?/i);
  return m ? Number(m[1]) : 0;
}
export const modalOpen = (page) => page.$eval('#modal', (d) => d.open);
export async function waitModal(page, open = true) {
  await page.waitForFunction((o) => document.querySelector('#modal').open === o, open);
}
export async function closeModal(page) {
  await page.click('#modal .modal-head [data-close]');
  await waitModal(page, false);
}
export const navDomains = (page) => page.$$eval('[data-nav-domain]', (l) => l.map((e) => e.dataset.navDomain));
export async function goModule(page, d) {
  await page.click(`[data-nav-domain="${d}"]`);
}
// Coche / décoche un mod visible ; renvoie l'état final de la case.
export async function setMod(page, id, on) {
  const box = page.locator(`[data-toggle="${id}"]`).first();
  if ((await box.isChecked()) !== on) await box.click();
  return page.locator(`[data-toggle="${id}"]`).first().isChecked();
}
