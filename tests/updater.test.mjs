// Bouton « Mettre à jour » : reconnaissance du PC du développeur (canal dev) (site/js/updater.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isDevPc, DEV_PCS } from '../site/js/updater.js';

test('le PC du développeur est reconnu, sans casse et en confondant 1 / I / l', () => {
  assert.ok(DEV_PCS.length >= 1);
  for (const n of ['DESKTOP-IV1TLLB', 'desktop-iv1tllb', 'DESKTOP-IVITLLB', ' DESKTOP-IV1TLLB ']) assert.ok(isDevPc(n), n);
});

test('les autres PC, et un nom absent, restent sur la version publiée', () => {
  for (const n of ['DESKTOP-AB12CDE', 'DESKTOP-IV1TLL', '', null, undefined]) assert.equal(isDevPc(n), false, String(n));
});

// Renommage en CBModTune (anciennement MEM) : docs/launcher.md « Renommage en CBModTune ».
import fs from 'node:fs';
import { exeNameKind, siblingPath, isOldLeftover, EXE, OLD_EXE } from '../site/js/updater.js';

test('noms de l\'exe : CBModTune = nouveau, MEM = ancien (copies « (1) » d\'un navigateur comprises), autre = rien', () => {
  assert.equal(EXE, 'CBModTune.exe');
  assert.equal(OLD_EXE, 'MEM.exe');
  for (const n of ['CBModTune.exe', 'cbmodtune.EXE', 'CBModTune (1).exe']) assert.equal(exeNameKind(n), 'new', n);
  for (const n of ['MEM.exe', 'mem.exe', 'MEM (1).exe', 'MEM (12).exe']) assert.equal(exeNameKind(n), 'old', n);
  for (const n of ['NotMEM.exe', 'MEM.exe.old', 'MEM', 'CBModTune.exe.new', 'neutralino-linux_x64', '', null]) assert.equal(exeNameKind(n), null, String(n));
});

test('relance : le chemin du nouvel exe garde la forme du chemin de lancement', () => {
  assert.equal(siblingPath('C:\\Jeux\\MEM\\MEM.exe', EXE, 'C:/Jeux/MEM', 'Windows'), 'C:\\Jeux\\MEM\\CBModTune.exe');
  assert.equal(siblingPath('C:\\Jeux\\MEM (1).exe', EXE, 'C:/Jeux', 'Windows'), 'C:\\Jeux\\CBModTune.exe');
  assert.equal(siblingPath('/home/u/app/MEM.exe', EXE, '/home/u/app', 'Linux'), '/home/u/app/CBModTune.exe');
  assert.equal(siblingPath('MEM.exe', EXE, 'C:/Jeux/MEM/', 'Windows'), 'C:\\Jeux\\MEM\\CBModTune.exe');
  assert.equal(siblingPath('MEM.exe', EXE, '/opt/x', 'Linux'), '/opt/x/CBModTune.exe');
});

test('nettoyage au lancement : seulement les .old des deux noms', () => {
  for (const n of ['MEM.exe.old', 'CBModTune.exe.old', 'MEM (1).exe.old']) assert.ok(isOldLeftover(n), n);
  for (const n of ['MEM.exe', 'CBModTune.exe', 'resources.neu.old', 'mods.old', 'MEM.exe.new', 'notes.old']) assert.equal(isOldLeftover(n), false, n);
});

test('identifiants internes gardés (profil, mise à jour, détection) ; nom affiché et exe = CBModTune', () => {
  const conf = JSON.parse(fs.readFileSync(new URL('../neutralino.config.json', import.meta.url), 'utf8'));
  assert.equal(conf.applicationId, 'mem.cyberlauncher1.launcher', 'vérifié par l\'updater des anciens clients');
  assert.equal(conf.modes.window.extendUserAgentWith, 'MEM-launcher/neutralino', 'détection inLauncher()');
  assert.ok(conf.commandAllowList.includes('*CBModTune.exe') && conf.commandAllowList.includes('*MEM.exe'), 'relance sous les deux noms');
  assert.equal(conf.applicationName, 'CBModTune');
  assert.equal(conf.cli.binaryName, 'CBModTune');
  assert.match(conf.modes.window.title, /^CBModTune/);
  const persist = fs.readFileSync(new URL('../site/js/persist.js', import.meta.url), 'utf8');
  assert.match(persist, /const PREFIX = 'mem\.'/);
  assert.match(persist, /const BLOB = 'mem_local'/);
});
