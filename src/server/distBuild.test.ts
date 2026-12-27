import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { acquireBuildLock, BUILD_LOCK_FILE, DistBuilder, inputFingerprint, listBuildInputs, readStamp } from './distBuild.ts';
import { isDistFresh } from './staticServe.ts';

function project(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-build-'));
  fs.mkdirSync(path.join(dir, 'src/utils'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'public/fonts'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), '<div id="root"></div>');
  fs.writeFileSync(path.join(dir, 'package.json'), '{}');
  fs.writeFileSync(path.join(dir, 'src/main.tsx'), 'export {}');
  fs.writeFileSync(path.join(dir, 'public/fonts/A.woff2'), 'font');
  return dir;
}

/** Fake build: writes index.html + one hashed chunk named after a counter. */
function fakeBuild(counter: { n: number }, opts: { fail?: boolean; delayMs?: number } = {}) {
  return async (outDir: string) => {
    counter.n++;
    if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
    if (opts.fail) throw new Error('out of memory (fake)');
    fs.mkdirSync(path.join(outDir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(outDir, 'index.html'), `<script src="/assets/index-b${counter.n}aaaaaa.js"></script>`);
    fs.writeFileSync(path.join(outDir, 'assets', `index-b${counter.n}aaaaaa.js`), `build ${counter.n}`);
  };
}

const quiet = () => undefined;

test('fingerprint: tests, docs, chat uploads and touched-but-unchanged files never make dist stale', () => {
  const dir = project();
  try {
    const fp = inputFingerprint(dir);
    fs.writeFileSync(path.join(dir, 'src/utils/x.test.ts'), 'test');
    fs.writeFileSync(path.join(dir, 'src/NOTES.md'), '# notes');
    fs.mkdirSync(path.join(dir, 'public/assets/aistudio'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'public/assets/aistudio/shot.jpg'), 'img');
    fs.mkdirSync(path.join(dir, 'scripts'));
    fs.writeFileSync(path.join(dir, 'scripts/gen.mjs'), '1');
    fs.mkdirSync(path.join(dir, '.cadence-media'));
    fs.writeFileSync(path.join(dir, '.cadence-media/a.bin'), '1');
    const future = Date.now() / 1000 + 3600; // clock skew / git checkout touching files
    fs.utimesSync(path.join(dir, 'src/main.tsx'), future, future);
    assert.equal(inputFingerprint(dir), fp);
    assert.deepEqual(listBuildInputs(dir), ['index.html', 'package.json', 'public/fonts/A.woff2', 'src/main.tsx']);
    // a real change does
    fs.writeFileSync(path.join(dir, 'src/main.tsx'), 'export const x = 1');
    assert.notEqual(inputFingerprint(dir), fp);
    fs.writeFileSync(path.join(dir, 'public/fonts/B.woff2'), 'font2');
    assert.notEqual(inputFingerprint(dir), fp);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('builder: builds once, stamps dist, then stays fresh even when a source file is touched in the future', async () => {
  const dir = project();
  try {
    const dist = path.join(dir, 'dist');
    const c = { n: 0 };
    const b = new DistBuilder({ rootDir: dir, distPath: dist, runBuild: fakeBuild(c), log: quiet });
    const r1 = await b.ensure();
    assert.deepEqual([r1.ok, r1.built], [true, true]);
    assert.equal(readStamp(dist)?.fingerprint, inputFingerprint(dir));
    assert.equal(isDistFresh(dir, dist), true);
    const future = Date.now() / 1000 + 3600;
    fs.utimesSync(path.join(dir, 'src/main.tsx'), future, future);
    assert.equal(isDistFresh(dir, dist), true, 'mtime alone does not make a stamped dist stale');
    const r2 = await b.ensure();
    assert.deepEqual([r2.ok, r2.built, c.n], [true, false, 1], 'no second build');
    assert.equal(fs.existsSync(path.join(dir, '.dist-next')), false);
    assert.equal(fs.existsSync(path.join(dir, BUILD_LOCK_FILE)), false, 'lock released');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('builder: concurrent ensure() calls share one build (single flight)', async () => {
  const dir = project();
  try {
    const c = { n: 0 };
    const b = new DistBuilder({ rootDir: dir, distPath: path.join(dir, 'dist'), runBuild: fakeBuild(c, { delayMs: 30 }), log: quiet });
    const all = await Promise.all(Array.from({ length: 10 }, () => b.ensure()));
    assert.equal(c.n, 1);
    assert.ok(all.every((r) => r.ok));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('builder: a failed build keeps the last good dist, is not retried in a loop, and retries after the wait', async () => {
  const dir = project();
  const errLog = console.error;
  console.error = quiet;
  try {
    const dist = path.join(dir, 'dist');
    const good = { n: 0 };
    await new DistBuilder({ rootDir: dir, distPath: dist, runBuild: fakeBuild(good), log: quiet }).ensure();
    const before = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
    fs.writeFileSync(path.join(dir, 'src/main.tsx'), 'export const changed = 1');
    let now = 1_000_000;
    const bad = { n: 0 };
    const b = new DistBuilder({ rootDir: dir, distPath: dist, runBuild: fakeBuild(bad, { fail: true }), log: quiet, now: () => now, retryAfterMs: 120_000 });
    const r1 = await b.ensure();
    assert.equal(r1.ok, true, 'still servable');
    assert.equal(r1.built, false);
    assert.match(r1.error || '', /out of memory/);
    assert.equal(fs.readFileSync(path.join(dist, 'index.html'), 'utf8'), before, 'last good bundle untouched');
    for (let i = 0; i < 5; i++) await b.ensure();
    assert.equal(bad.n, 1, 'no rebuild loop for the same sources');
    assert.equal(b.status().phase, 'ready');
    assert.match(b.status().error || '', /out of memory/);
    now += 121_000;
    await b.ensure();
    assert.equal(bad.n, 2, 'tries again after the wait');
  } finally {
    console.error = errLog;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('builder: with no bundle at all a failure reports not servable (server shows a 30 s refresh page, never dev modules)', async () => {
  const dir = project();
  const errLog = console.error;
  console.error = quiet;
  try {
    const b = new DistBuilder({ rootDir: dir, distPath: path.join(dir, 'dist'), runBuild: fakeBuild({ n: 0 }, { fail: true }), log: quiet });
    const r = await b.ensure();
    assert.equal(r.ok, false);
    assert.equal(b.status().phase, 'failed');
    assert.equal(b.status().servable, false);
  } finally {
    console.error = errLog;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('builder: the new build carries the previous build\'s hashed chunks once (open tabs keep lazy-loading)', async () => {
  const dir = project();
  try {
    const dist = path.join(dir, 'dist');
    const c = { n: 0 };
    const b = new DistBuilder({ rootDir: dir, distPath: dist, runBuild: fakeBuild(c), log: quiet });
    await b.ensure();
    fs.writeFileSync(path.join(dir, 'src/main.tsx'), 'v2');
    await b.ensure();
    assert.deepEqual(fs.readdirSync(path.join(dist, 'assets')).sort(), ['index-b1aaaaaa.js', 'index-b2aaaaaa.js']);
    fs.writeFileSync(path.join(dir, 'src/main.tsx'), 'v3');
    await b.ensure();
    assert.deepEqual(fs.readdirSync(path.join(dist, 'assets')).sort(), ['index-b2aaaaaa.js', 'index-b3aaaaaa.js'], 'carried only one generation');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('lock: a second process waits for the build in progress instead of starting its own', async () => {
  const dir = project();
  try {
    const dist = path.join(dir, 'dist');
    const lockPath = path.join(dir, BUILD_LOCK_FILE);
    // another live process (this one's parent stands in) holds the lock
    fs.writeFileSync(lockPath, JSON.stringify({ pid: process.ppid, at: Date.now() }));
    const c = { n: 0 };
    const b = new DistBuilder({ rootDir: dir, distPath: dist, runBuild: fakeBuild(c), log: quiet, pollMs: 10, lockWaitMs: 5000 });
    const pending = b.ensure();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(b.status().phase, 'waiting-for-other-build');
    // the other process finishes: it writes a stamped dist and drops the lock
    await new DistBuilder({ rootDir: dir, distPath: dist, runBuild: fakeBuild({ n: 100 }), log: quiet, lockStaleMs: 0 }).ensure().catch(() => undefined);
    const r = await pending;
    assert.equal(r.ok, true);
    assert.equal(c.n, 0, 'did not build a second time');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('lock: a lock left by a dead process or an old one is taken over', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-lock-'));
  try {
    const lockPath = path.join(dir, BUILD_LOCK_FILE);
    fs.writeFileSync(lockPath, JSON.stringify({ pid: 2 ** 22 + 12345, at: Date.now() }));
    const rel = acquireBuildLock(lockPath);
    assert.ok(rel, 'dead owner');
    assert.equal(acquireBuildLock(lockPath), null, 'held by us now');
    rel!();
    assert.equal(fs.existsSync(lockPath), false);
    fs.writeFileSync(lockPath, JSON.stringify({ pid: process.ppid, at: Date.now() - 11 * 60_000 }));
    const rel2 = acquireBuildLock(lockPath, 10 * 60_000);
    assert.ok(rel2, 'too old');
    rel2!();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
