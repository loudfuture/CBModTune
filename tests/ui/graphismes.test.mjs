// Graphismes : modes, combo personnalisé par variante, retour à un mode.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skipReason, startBench, goModule } from './harness.mjs';

const skip = await skipReason();
const pressedModes = (page) => page.$$eval('[data-mode][aria-pressed="true"]', (l) => l.map((e) => e.dataset.mode));

describe('interface : graphismes', { skip: skip ?? false }, () => {
  let bench;
  before(async () => { bench = await startBench(); });
  after(async () => { await bench?.stop(); });

  test('chaque mode cliqué est marqué actif', async () => {
    const page = await bench.open();
    await goModule(page, 'graphismes');
    const modes = await page.$$eval('[data-mode][aria-pressed]', (l) => l.map((e) => e.dataset.mode));
    assert.ok(modes.length >= 2, `plusieurs modes attendus, obtenu ${modes.length}`);
    for (const m of modes) {
      await page.click(`[data-mode="${m}"][aria-pressed]`);
      assert.deepEqual(await pressedModes(page), [m], `mode ${m} non marqué actif`);
    }
    assert.deepEqual(page.errors, []);
  });

  test('changer une variante passe en combo personnalisé ; on revient à un mode', async () => {
    const page = await bench.open();
    await goModule(page, 'graphismes');
    const modes = await page.$$eval('[data-mode][aria-pressed]', (l) => l.map((e) => e.dataset.mode));
    let custom = null;
    // Cherche un mode et une variante qui, modifiée, ne correspond plus à aucun mode.
    search: for (const m of modes) {
      await page.click(`[data-mode="${m}"][aria-pressed]`);
      const selects = await page.$$eval('select[data-variant]', (l) => l.map((s) => ({ id: s.dataset.variant, cur: s.value, opts: [...s.options].map((o) => o.value) })));
      for (const s of selects) {
        for (const o of s.opts.filter((x) => x !== s.cur)) {
          await page.selectOption(`select[data-variant="${s.id}"]`, o);
          if ((await pressedModes(page)).length === 0) { custom = { mode: m, ...s, to: o }; break search; }
          await page.click(`[data-mode="${m}"][aria-pressed]`);
        }
      }
    }
    assert.ok(custom, 'aucune variante ne fait passer en combo personnalisé');

    // [data-set-variant] (variante conseillée) : applique la valeur proposée.
    const fix = page.locator('[data-set-variant]').first();
    if (await fix.count()) {
      const [id, value] = [await fix.getAttribute('data-set-variant'), await fix.getAttribute('data-value')];
      await fix.click();
      const sel = page.locator(`select[data-variant="${id}"]`);
      if (await sel.count()) assert.equal(await sel.inputValue(), value, 'la variante conseillée doit être appliquée');
    }
    if ((await pressedModes(page)).length === 0) {
      // Revenir au mode : bouton dédié s'il existe, sinon re-clic sur le mode.
      const back = page.locator(`[data-mode="${custom.mode}"]:not([aria-pressed])`).first();
      if (await back.count()) await back.click();
      else await page.click(`[data-mode="${custom.mode}"][aria-pressed]`);
    }
    assert.equal((await pressedModes(page)).length, 1, 'un mode doit de nouveau être actif');

    // Re-clic explicite sur un mode depuis un combo personnalisé.
    await page.selectOption(`select[data-variant="${custom.id}"]`, custom.to);
    await page.click(`[data-mode="${custom.mode}"][aria-pressed]`);
    assert.deepEqual(await pressedModes(page), [custom.mode]);
    assert.deepEqual(page.errors, []);
  });
});
