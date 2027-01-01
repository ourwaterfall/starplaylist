import test from 'node:test';
import assert from 'node:assert/strict';
import { createFontLoadQueue } from './fontLoadQueue';
import { fontsForAnimationStyle, OP2_PREVIEW_EAGER_CAP } from './styleFontLoads';
import { OP2_ELEGANT_IDS, op2EnsureFont, setOp2FontEnv } from './op2Fonts';

test('createFontLoadQueue strictly bounds concurrency across 50 simultaneous font loads', async () => {
  let active = 0;
  let maxActive = 0;
  let calls = 0;
  const q = createFontLoadQueue({
    concurrency: 2,
    gapMs: 0,
    loader: async () => {
      active += 1;
      calls += 1;
      if (active > maxActive) maxActive = active;
      await new Promise((r) => setTimeout(r, 2));
      active -= 1;
    },
  });

  const descs = Array.from({ length: 50 }, (_, i) => `400 48px "Face${i}"`);
  const results = await q.loadMany(descs);
  assert.equal(results.length, 50);
  assert.ok(results.every(Boolean));
  assert.equal(calls, 50);
  assert.ok(maxActive <= 2, `expected max concurrency <= 2, got ${maxActive}`);
});

test('createFontLoadQueue deduplicates and recovers after transient failures', async () => {
  let attempts = 0;
  const q = createFontLoadQueue({
    concurrency: 2,
    gapMs: 0,
    loader: async (desc) => {
      attempts += 1;
      if (desc.includes('Flaky') && attempts === 1) {
        throw new Error('429 Rate exceeded.');
      }
    },
  });

  // First attempt fails (transient 429)
  assert.equal(await q.loadOne('400 48px "Flaky"'), false);
  assert.equal(q.isLoaded('400 48px "Flaky"'), false);
  // Retry succeeds because failure was not permanently cached
  assert.equal(await q.loadOne('400 48px "Flaky"'), true);
  assert.equal(q.isLoaded('400 48px "Flaky"'), true);
  // Subsequent load hits cache without calling loader again
  assert.equal(await q.loadOne('400 48px "Flaky"'), true);
  assert.equal(attempts, 2);
});

test('createFontLoadQueue skips queued jobs that are cancelled before dispatch', async () => {
  const started: string[] = [];
  let cancelled = false;
  const q = createFontLoadQueue({
    concurrency: 1,
    gapMs: 0,
    loader: async (desc) => {
      started.push(desc);
      await new Promise((r) => setTimeout(r, 5));
      // Cancel all remaining queued items while the first is in flight
      cancelled = true;
    },
  });

  const res = await q.loadMany(['400 48px "First"', '400 48px "Second"', '400 48px "Third"'], {
    isCancelled: () => cancelled,
  });
  assert.deepEqual(res, [true, false, false]);
  assert.deepEqual(started, ['400 48px "First"']);
});

test('fontsForAnimationStyle scopes fonts to active style and caps ourplaylist-v2 preview bursts', () => {
  const thunder = fontsForAnimationStyle({ animationStyle: 'thunderclouds-v2' }, 'preview');
  assert.deepEqual(thunder, ['400 96px "Thunder Script"', '700 32px "Thunder Serif"']);

  const op2AllStyle = {
    animationStyle: 'ourplaylist-v2' as const,
    ourplaylist2: {
      v: 21,
      fontRandOn: true,
      fontRandList: [...OP2_ELEGANT_IDS],
    },
  };
  const previewFonts = fontsForAnimationStyle(op2AllStyle, 'preview');
  assert.ok(
    previewFonts.length <= 6 + OP2_PREVIEW_EAGER_CAP,
    `preview should cap random fonts to avoid 50-font bursts, got ${previewFonts.length}`
  );

  const exportFonts = fontsForAnimationStyle(op2AllStyle, 'export');
  // 2026-12-31 the Font changer is the shared 19-face list: every selected face loads on export
  assert.ok(exportFonts.length >= OP2_ELEGANT_IDS.length, `export must include all ${OP2_ELEGANT_IDS.length} selected faces, got ${exportFonts.length}`);
});

test('op2EnsureFont bounds concurrency and recovers after transient load failure', async () => {
  let active = 0;
  let maxActive = 0;
  let marathonFails = 1;
  class FakeFace {
    constructor(public family: string, public src: string) {}
    load() {
      return Promise.resolve(this);
    }
  }
  setOp2FontEnv({
    FontFace: FakeFace as never,
    fonts: {
      add: () => undefined,
      load: async (desc: string) => {
        active += 1;
        if (active > maxActive) maxActive = active;
        await new Promise((r) => setTimeout(r, 2));
        active -= 1;
        if (desc.includes('Marathon"') && marathonFails > 0) {
          marathonFails -= 1;
          throw new Error('429');
        }
        return [];
      },
    },
  });
  try {
    const batch = await Promise.all(OP2_ELEGANT_IDS.slice(0, 12).map((id) => op2EnsureFont(id)));
    assert.ok(batch.every(Boolean));
    assert.ok(maxActive <= 2, `op2EnsureFont concurrency exceeded 2: ${maxActive}`);
    // Transient failure on marathon (a shared face beyond the first 12) retries cleanly
    assert.equal(await op2EnsureFont('marathon'), false);
    assert.equal(await op2EnsureFont('marathon'), true);
  } finally {
    setOp2FontEnv(undefined);
  }
});
