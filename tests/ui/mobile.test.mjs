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

  // Une vraie carte graphique sous Windows donne un nom WebGL très long (le Chromium headless du serveur, non).
  test('Graphismes tient dans la largeur avec un nom de carte graphique long', async () => {
    const page = await bench.open({ width: W, height: 844 });
    await page.addInitScript(() => {
      const LONG = 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002487) Direct3D11 vs_5_0 ps_5_0, D3D11)';
      const RENDERER = 0x9246; // UNMASKED_RENDERER_WEBGL
      const getExt = WebGLRenderingContext.prototype.getExtension;
      WebGLRenderingContext.prototype.getExtension = function (n) {
        return n === 'WEBGL_debug_renderer_info' ? { UNMASKED_RENDERER_WEBGL: RENDERER } : getExt.call(this, n);
      };
      const getParam = WebGLRenderingContext.prototype.getParameter;
      WebGLRenderingContext.prototype.getParameter = function (p) { return p === RENDERER ? LONG : getParam.call(this, p); };
    });
    await page.reload();
    await page.waitForSelector('[data-nav-domain]');
    await goModule(page, 'graphismes');
    assert.match(await page.innerText('.gpu'), /RTX 3060/, 'le nom simulé doit être affiché');
    assert.ok(await width(page) <= W, `Graphismes : scrollWidth ${await width(page)} > ${W}`);
  });
});
