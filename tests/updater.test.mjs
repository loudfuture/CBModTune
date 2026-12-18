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
