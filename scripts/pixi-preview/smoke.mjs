// Browser smoke test for the real preview harness. For example:
//   npx vite --mode harness --host 127.0.0.1 --port 5301
//   PW_CORE=/path/to/playwright-core/index.mjs CHROME=/usr/bin/chromium node scripts/pixi-preview/smoke.mjs
// BASE can point to a harness build served elsewhere. SwiftShader is used to exercise WebGL in CI.
import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PW_CORE || 'playwright-core');
const base = process.env.BASE || 'http://127.0.0.1:5301/';
const browser = await chromium.launch({
  executablePath: process.env.CHROME || '/usr/bin/chromium',
  headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-unsafe-webgpu'],
});
const url = (query = '') => `${base}?harness=preview&style=kenn-v1&t=4${query}`;
const visible = '[data-testid="lyric-preview-canvas"]';

async function create(mode) {
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  await context.addInitScript((mode) => {
    if (mode === 'stalled') {
      Object.defineProperty(navigator, 'gpu', { configurable: true, value: { requestAdapter: () => new Promise(() => {}) } });
    } else if (mode === 'init-fails') {
      let calls = 0;
      Object.defineProperty(navigator, 'gpu', { configurable: true, value: {
        requestAdapter: async () => {
          if (++calls === 1) return { requestDevice: async () => ({}) }; // Pixi's support probe succeeds
          throw new Error('simulated WebGPU initialization failure');
        },
      } });
    } else {
      Object.defineProperty(navigator, 'gpu', { configurable: true, value: undefined });
    }
    if (mode === 'canvas') {
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') return null;
        return getContext.call(this, type, ...args);
      };
    }
  }, mode);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (msg) => {
    if (msg.type() === 'warning' && msg.text().includes('Pixi preview')) console.error(msg.text());
  });
  return { context, page, errors };
}

try {
  {
    const { context, page, errors } = await create('webgl');
    await page.goto(url(), { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.querySelector('[data-testid="lyric-preview-canvas"]')?.getAttribute('data-preview-backend') === 'webgl', null, { timeout: 20000 });
    await page.evaluate(() => document.fonts.ready);
    const first = await page.locator(visible).screenshot();
    await page.evaluate(() => window.previewHarness.seek(10));
    await page.waitForTimeout(500);
    const second = await page.locator(visible).screenshot();
    assert.ok(first.length > 2000 && second.length > 2000 && !first.equals(second), 'WebGL presents nonblank, seekable preview frames');
    const lost = await page.evaluate(() => {
      const canvas = document.querySelector('canvas[data-preview-backend="webgl"]');
      const gl = canvas?.getContext('webgl2') || canvas?.getContext('webgl');
      const extension = gl?.getExtension('WEBGL_lose_context');
      if (!extension) return false;
      extension.loseContext();
      return true;
    });
    assert.ok(lost, 'WebGL context-loss extension available for the test');
    await page.waitForFunction(() => {
      const c = document.querySelector('[data-testid="lyric-preview-canvas"]');
      return c && !c.hasAttribute('data-preview-backend') && c.width > 2;
    }, null, { timeout: 10000 });
    const afterLoss = await page.locator(visible).screenshot();
    assert.ok(afterLoss.length > 2000, 'Canvas fallback draws a frame after context loss');
    assert.deepEqual(errors, []);
    await context.close();
    console.log('PASS WebGL rendering, paused seek and context-loss fallback');
  }
  for (const mode of ['init-fails', 'stalled']) {
    const { context, page, errors } = await create(mode);
    await page.goto(url('&compact=1&playing=1'), { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.querySelector('[data-testid="lyric-preview-canvas"]')?.getAttribute('data-preview-backend') === 'webgl', null, { timeout: 25000 });
    await page.evaluate(() => window.previewHarness.patch({ animationStyle: 'sir-erok-v2' }));
    await page.waitForTimeout(500);
    assert.equal(await page.locator(visible).getAttribute('data-preview-backend'), 'webgl');
    assert.deepEqual(errors, []);
    await context.close();
    console.log(`PASS WebGPU ${mode} -> WebGL, compact playing preview and style switch`);
  }
  {
    const { context, page, errors } = await create('canvas');
    await page.goto(url(), { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => {
      const c = document.querySelector('[data-testid="lyric-preview-canvas"]');
      return c && !c.hasAttribute('data-preview-backend') && c.width > 2;
    }, null, { timeout: 10000 });
    assert.ok((await page.locator(visible).screenshot()).length > 2000, 'Canvas 2D preview remains available without either GPU backend');
    assert.deepEqual(errors, []);
    await context.close();
    console.log('PASS Canvas 2D fallback with no GPU backend');
  }
} finally {
  await browser.close();
}
