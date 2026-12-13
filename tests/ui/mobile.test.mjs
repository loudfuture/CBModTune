// Mobile 390×844 : pas de défilement horizontal.
import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skipReason, startBench, goModule } from './harness.mjs';

const skip = await skipReason();
const W = 390;
const width = (page) => page.evaluate(() => document.documentElement.scrollWidth);

describe('interface : mobile 390×844', { skip: skip ?? false }, () => {
  let bench;
  before(async () => { bench = await startBench(); });
  after(async () => { await bench?.stop(); });

  test('module, Vue d\'ensemble et Graphismes tiennent dans la largeur', async () => {
    const page = await bench.open({ width: W, height: 844 });
    await goModule(page, 'population');
    assert.ok(await width(page) <= W, `Population : scrollWidth ${await width(page)} > ${W}`);
    await page.click('[data-tab="impact"]');
    assert.ok(await width(page) <= W, `Vue d'ensemble : scrollWidth ${await width(page)} > ${W}`);
    await goModule(page, 'graphismes');
    assert.ok(await width(page) <= W, `Graphismes : scrollWidth ${await width(page)} > ${W}`);
    assert.deepEqual(page.errors, []);
  });
});
