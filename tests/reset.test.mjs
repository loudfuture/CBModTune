// Remise à zéro (docs/launcher.md « Remise à zéro ») : chemin de la sauvegarde affiché dans Profil, et
// scripts/Reinitialiser-CBModTune.bat (ASCII, CRLF, sans chcp, syntaxe cmd relue par ces règles).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { savePaths } from '../site/js/persist.js';

test('sauvegarde : dans AppData (storageLocation « system » : <données>/<applicationId>/.storage), dossier de l\'exe à part', () => {
  // Windows : os.getPath('data') = FOLDERID_RoamingAppData, en barres obliques (Neutralino normalise).
  assert.deepEqual(savePaths({ dataHome: 'C:/Users/Léa/AppData/Roaming', appId: 'mem.cyberlauncher1.launcher', nlPath: 'C:/Jeux/CBModTune/', os: 'Windows' }), {
    file: 'C:\\Users\\Léa\\AppData\\Roaming\\mem.cyberlauncher1.launcher\\.storage\\mem_local.neustorage',
    dir: 'C:\\Jeux\\CBModTune',
    old: 'C:/Jeux/CBModTune/.storage/mem_local.neustorage',
  });
  assert.deepEqual(savePaths({ dataHome: '/home/u/.local/share/', appId: 'mem.cyberlauncher1.launcher', nlPath: '/opt/app', os: 'Linux' }), {
    file: '/home/u/.local/share/mem.cyberlauncher1.launcher/.storage/mem_local.neustorage',
    dir: '/opt/app',
    old: '/opt/app/.storage/mem_local.neustorage',
  });
  // Chemin des données inconnu : pas de chemin inventé pour la sauvegarde.
  assert.equal(savePaths({ dataHome: '', appId: 'x', nlPath: '/opt/app', os: 'Linux' }).file, null);
  assert.equal(savePaths({ dataHome: '/d', appId: '', nlPath: '/opt/app', os: 'Linux' }).file, null);
  assert.equal(savePaths({ dataHome: '/d', appId: 'x', nlPath: '', os: 'Linux' }), null);
});

test('neutralino.config.json : sauvegarde dans AppData (storageLocation system), données de fenêtre à côté de l\'exe (dataLocation app)', () => {
  const cfg = JSON.parse(fs.readFileSync(new URL('../neutralino.config.json', import.meta.url), 'utf8'));
  assert.equal(cfg.storageLocation, 'system');
  assert.equal(cfg.dataLocation, 'app');
  assert.equal(cfg.applicationId, 'mem.cyberlauncher1.launcher');
  assert.ok(cfg.nativeAllowList.includes('os.getPath'), 'os.getPath : chemin réel de la sauvegarde');
  assert.ok(!cfg.nativeAllowList.includes('storage.clear') && !cfg.nativeAllowList.includes('storage.removeData'));
});

// ---------------------------------------------------------------- le .bat

const BAT_URL = new URL('../scripts/Reinitialiser-CBModTune.bat', import.meta.url);
const raw = () => fs.readFileSync(BAT_URL);
const lines = () => raw().toString('latin1').split('\r\n');

test('.bat : présent, l\'ancien .cmd retiré', () => {
  assert.ok(fs.existsSync(BAT_URL), 'scripts/Reinitialiser-CBModTune.bat manque');
  assert.ok(!fs.existsSync(new URL('../scripts/Reinitialiser-CBModTune.cmd', import.meta.url)), 'l\'ancien .cmd est encore là');
});

test('.bat : fins de ligne CRLF partout, ASCII seulement, pas de chcp, pas de « ! »', () => {
  const buf = raw();
  for (let i = 0; i < buf.length; i++) {
    assert.ok(buf[i] < 0x80, `octet non ASCII à la position ${i}`);
    if (buf[i] === 0x0a) assert.equal(buf[i - 1], 0x0d, `LF sans CR à la position ${i}`);
    if (buf[i] === 0x0d) assert.equal(buf[i + 1], 0x0a, `CR seul à la position ${i}`);
  }
  const text = buf.toString('latin1');
  assert.ok(text.endsWith('\r\n'));
  assert.doesNotMatch(text, /chcp/i);
  assert.doesNotMatch(text, /!/, 'pas de « ! » : sans delayed expansion il disparaît, avec il casse les chemins');
  assert.match(text, /DisableDelayedExpansion/);
});

test('.bat : syntaxe cmd — rien d\'affiché ni de variable dans un bloc ( … ), étiquettes appelées présentes', () => {
  const ls = lines();
  let depth = 0;
  const labels = new Set(ls.filter((l) => /^:[A-Za-z_]/.test(l)).map((l) => l.slice(1).trim().toLowerCase()));
  for (const [n, l] of ls.entries()) {
    const t = l.trim();
    if (/^rem\b/i.test(t) || t.startsWith('::')) continue;
    // Blocs entre parenthèses : interdits (un « ) » venu d'un chemin, « Program Files (x86) », les fermerait).
    if (/\(\s*$/.test(t) || /^\)/.test(t)) depth++;
    assert.equal(depth, 0, `ligne ${n + 1} : bloc ( … ) — utiliser goto : ${t}`);
    // Toute variable affichée par echo est entre guillemets (& ou ) dans un chemin).
    if (/^echo\b/i.test(t)) {
      const unquoted = t.replace(/"[^"]*"/g, '');
      assert.doesNotMatch(unquoted, /%~?[A-Za-z0-9_]+%?/, `ligne ${n + 1} : variable affichée hors guillemets : ${t}`);
      assert.doesNotMatch(unquoted, /[&|<>]/, `ligne ${n + 1} : caractère spécial non protégé : ${t}`);
    }
    for (const m of t.matchAll(/\b(?:goto|call)\s+:?([A-Za-z_][\w]*)/gi)) {
      if (m[1].toLowerCase() === 'eof') continue;
      assert.ok(labels.has(m[1].toLowerCase()), `ligne ${n + 1} : étiquette :${m[1]} introuvable`);
    }
  }
});

test('.bat : trouve l\'exe à côté de lui ou glissé dessus, ferme CBModTune s\'il tourne, garde /oui', () => {
  const text = raw().toString('latin1');
  assert.match(text, /%~dp0/);
  assert.match(text, /%~1/);
  assert.match(text, /\/oui/i);
  assert.match(text, /CBModTune\.exe/);
  assert.match(text, /MEM\.exe/);
  assert.match(text, /tasklist/i);
  assert.match(text, /taskkill/i);
  assert.match(text, /choice /i);
  assert.match(text, /^if not defined AUTO pause\r?$/m); // pause en fin de course, sauf /oui
});

test('.bat : efface profil, caches et dossiers WebView2 possibles ; garde installs, backups, downloads', () => {
  const text = raw().toString('latin1');
  for (const p of ['%APPDATA%\\mem.cyberlauncher1.launcher\\.storage', '%DIR%.storage', '%DIR%.tmp', '%DIR%staging', '%DIR%CBModTune.exe.WebView2', '%DIR%MEM.exe.WebView2',
    '%APPDATA%\\CBModTune.exe', '%APPDATA%\\MEM.exe', '%LOCALAPPDATA%\\CBModTune.exe', '%LOCALAPPDATA%\\MEM.exe',
    '%APPDATA%\\mem.cyberlauncher1.launcher', '%LOCALAPPDATA%\\mem.cyberlauncher1.launcher', 'resources.neu.new']) {
    assert.ok(text.includes(p), `« ${p} » n'est pas traité`);
  }
  for (const keep of ['installs', 'backups', 'downloads']) {
    assert.doesNotMatch(text, new RegExp(`(\\b(rmdir|rd|del)\\b|call :dossier|call :fichier)[^\\r\\n]*%DIR%${keep}`, 'i'), `${keep} ne doit pas être effacé`);
  }
  // Chaque effacement passe par les sous-routines qui disent « efface », « absent » ou « ECHEC ».
  assert.match(text, /efface/);
  assert.match(text, /absent/);
  assert.match(text, /ECHEC/);
  // Vérification finale : .storage n'existe plus.
  assert.match(text, /if exist "%DIR%\.storage\\?"/i);
  assert.match(text, /if exist "%APPDATA%\\mem\.cyberlauncher1\.launcher\\\.storage\\?"/i);
  // Jamais de rmdir hors des sous-routines (un seul rmdir, un seul del).
  assert.equal((text.match(/^\s*rmdir\b/gim) ?? []).length, 1);
  assert.equal((text.match(/^\s*del\b/gim) ?? []).length, 1);
});

test('.bat : .gitattributes le garde en CRLF', () => {
  const ga = fs.readFileSync(new URL('../.gitattributes', import.meta.url), 'utf8');
  assert.match(ga, /^\*\.bat text eol=crlf$/m);
});
