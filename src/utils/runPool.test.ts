import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runPool } from './runPool';

test('runPool: at most `limit` at once, results in input order, a failure does not stop the rest', async () => {
  let live = 0;
  let peak = 0;
  const tasks = [30, 5, 20, 1, 10].map((ms, i) => async () => {
    live++;
    peak = Math.max(peak, live);
    await new Promise((r) => setTimeout(r, ms));
    live--;
    if (i === 2) throw new Error('part 3 failed');
    return i;
  });
  const out = await runPool(tasks, 3);
  assert.equal(peak, 3);
  assert.deepEqual(out.map((r) => (r.status === 'fulfilled' ? r.value : 'x')), [0, 1, 'x', 3, 4]);
});

test('AI slots: never more than AI_SLOTS requests at once across all songs, and all finish', async () => {
  const { withAiSlot, AI_SLOTS } = await import('./runPool');
  let live = 0;
  let peak = 0;
  const job = () =>
    withAiSlot(async () => {
      live++;
      peak = Math.max(peak, live);
      await new Promise((r) => setTimeout(r, 5));
      live--;
      return 1;
    });
  const out = await Promise.all(Array.from({ length: 9 }, job));
  assert.equal(out.length, 9);
  assert.ok(peak <= AI_SLOTS, `peak ${peak}`);
});
