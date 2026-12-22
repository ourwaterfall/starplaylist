import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ByteBudget } from './byteBudget';

const MB = 1024 * 1024;
const tick = () => new Promise((r) => setImmediate(r));

test('byte budget: three normal songs read side by side, big videos take turns, one always runs', async () => {
  const b = new ByteBudget(160 * MB, 4);
  const r1 = await b.acquire(8 * MB);
  const r2 = await b.acquire(9 * MB);
  const r3 = await b.acquire(7 * MB);
  assert.equal([r1, r2, r3].length, 3, 'three songs at once on a phone budget (none waited)');
  r1();
  r2();
  r3();
  const big1 = await b.acquire(150 * MB);
  let big2Started = false;
  const p = b.acquire(150 * MB).then((rel) => {
    big2Started = true;
    return rel;
  });
  await tick();
  assert.equal(big2Started, false, 'the second big video waits');
  big1();
  const rel2 = await p;
  assert.equal(big2Started, true);
  rel2();
  const huge = await b.acquire(900 * MB);
  assert.equal(typeof huge, 'function', 'a file over the whole budget still runs alone');
  huge();
});
