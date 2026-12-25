import test from 'node:test';
import assert from 'node:assert/strict';
import { cachedImport, isModuleLoadError, reloadForFreshCode, resolveDefaultModule } from './moduleLoad';

test('recognises browser code-load failures', () => {
  assert.ok(isModuleLoadError(new TypeError('Failed to fetch dynamically imported module: https://x.run.app/src/utils/videoExport.ts')));
  assert.ok(isModuleLoadError(new TypeError('Importing a module script failed.')));
  assert.ok(isModuleLoadError(new TypeError('error loading dynamically imported module')));
  assert.ok(!isModuleLoadError(new Error('VideoEncoder closed')));
  assert.ok(!isModuleLoadError(undefined));
});

test('cachedImport retries a failed load and caches success', async () => {
  let calls = 0;
  const load = cachedImport(async () => {
    calls++;
    if (calls < 3) throw new TypeError('Failed to fetch dynamically imported module: a.ts');
    return 42;
  }, 3, 1);
  assert.equal(await load(), 42);
  assert.equal(await load(), 42);
  assert.equal(calls, 3);
});

test('cachedImport treats undefined resolution from vite:preloadError as retriable', async () => {
  let calls = 0;
  const load = cachedImport(async () => {
    calls++;
    if (calls === 1) return undefined as unknown as number;
    return 99;
  }, 3, 1);
  assert.equal(await load(), 99);
  assert.equal(calls, 2);
});

test('cachedImport does not retry real errors and lets the next call try again', async () => {
  let calls = 0;
  const load = cachedImport(async () => {
    calls++;
    if (calls === 1) throw new Error('boom');
    return 'ok';
  }, 3, 1);
  await assert.rejects(load(), /boom/);
  assert.equal(calls, 1);
  assert.equal(await load(), 'ok');
});

test('resolveDefaultModule guards against undefined vite:preloadError results and rejected imports', async () => {
  const realComp = () => 'real';
  const fallbackComp = () => 'fallback';
  let staleCalls = 0;
  const onStale = () => { staleCalls++; };

  const ok = await resolveDefaultModule(async () => ({ default: realComp }), fallbackComp, onStale);
  assert.equal(ok.default, realComp);
  assert.equal(staleCalls, 0);

  // Simulates Vite __vitePreload resolving to undefined after event.preventDefault()
  const undefMod = await resolveDefaultModule(async () => undefined, fallbackComp, onStale);
  assert.equal(undefMod.default, fallbackComp);
  assert.equal(staleCalls, 1);

  // Simulates an empty module namespace missing default
  const emptyMod = await resolveDefaultModule(async () => ({}), fallbackComp, onStale);
  assert.equal(emptyMod.default, fallbackComp);
  assert.equal(staleCalls, 2);

  // Simulates a 404 stale-chunk rejection
  const rejected = await resolveDefaultModule(
    async () => {
      throw new TypeError('Failed to fetch dynamically imported module: /assets/LineSpiral-old.js');
    },
    fallbackComp,
    onStale
  );
  assert.equal(rejected.default, fallbackComp);
  assert.equal(staleCalls, 3);
});

test('reloads at most once a minute', () => {
  let reloads = 0;
  const g = globalThis as { location?: unknown };
  const had = 'location' in g;
  const old = g.location;
  g.location = { reload: () => void reloads++ };
  const store = new Map<string, string>();
  const s = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  try {
    assert.equal(reloadForFreshCode(s, 1_000_000), true);
    assert.equal(reloadForFreshCode(s, 1_030_000), false);
    assert.equal(reloadForFreshCode(s, 1_070_000), true);
    assert.equal(reloads, 2);
  } finally {
    if (had) g.location = old; else delete g.location;
  }
});
