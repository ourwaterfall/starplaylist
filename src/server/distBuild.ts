/**
 * Builds the bundled front end (`dist/`) at most once per source change, never in a loop, and
 * never leaves the server without a bundle to serve (2026-12-26, "Rate exceeded." in the AI Studio
 * preview).
 *
 * Why: the AI Studio preview proxy answers "Rate exceeded." when one page load sends a few hundred
 * requests. Vite's dev server serves the app as ~380 separate modules (measured: 384 requests in
 * the first 10 s, versus 13 with the bundle), so every time the server could not build `dist/`
 * and fell back to dev modules, the preview died. This module makes that fallback impossible:
 *
 * - Freshness is a content fingerprint of the files that go into the bundle (src/ minus tests and
 *   docs, public/ minus chat uploads, index.html, package.json, vite.config.ts, tsconfig.json),
 *   stored in `dist/.build-stamp.json`. Touching a file (git checkout, AI Studio sync, clock skew,
 *   a file the server writes at runtime) never makes the bundle stale forever.
 * - One build at a time: in-process single flight plus a cross-process lock file
 *   (`.dist-build.lock`, taken over when its owner is gone or it is older than 10 min).
 * - The build goes to `.dist-next/` and is swapped in only when it finished, so a failed build keeps
 *   the last good `dist/` and a running page never sees an empty folder. The hashed JS/CSS of the
 *   build it replaces are carried over once, so an open tab can still lazy-load its chunks.
 * - A failed build for the same fingerprint is not retried until `retryAfterMs` has passed.
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export const DIST_STAMP_FILE = '.build-stamp.json';
export const BUILD_LOCK_FILE = '.dist-build.lock';
export const NEXT_DIR = '.dist-next';
export const PREV_DIR = '.dist-prev';

/** Root files whose content changes the bundle. */
const ROOT_INPUTS = ['index.html', 'package.json', 'vite.config.ts', 'tsconfig.json'];
/** Files in src/ / public/ that never reach the bundle. */
const NON_RUNTIME_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$|\.md$|\.snap$|\.log$|\.orig$|\.rej$|~$/i;
const NON_RUNTIME_DIRS = new Set(['node_modules', 'dist', '__tests__', '__snapshots__', 'fixtures', '__fixtures__']);

interface HashCacheEntry {
  mtimeMs: number;
  size: number;
  hash: string;
}
const fileHashCache = new Map<string, HashCacheEntry>();

function fileHash(full: string, st: fs.Stats): string {
  const cached = fileHashCache.get(full);
  if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) return cached.hash;
  const hash = crypto.createHash('sha1').update(fs.readFileSync(full)).digest('hex');
  // like git's "racy clean" rule: a file changed in the last 2 s could change again within the
  // same mtime tick at the same size, so its hash is not trusted from the cache yet
  if (Date.now() - st.mtimeMs > 2000) fileHashCache.set(full, { mtimeMs: st.mtimeMs, size: st.size, hash });
  return hash;
}

function collectInputs(dir: string, rel: string, skipDirs: Set<string>, out: string[]): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const childRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (NON_RUNTIME_DIRS.has(entry.name) || skipDirs.has(entry.name)) continue;
      collectInputs(path.join(dir, entry.name), childRel, skipDirs, out);
    } else if (entry.isFile() && !NON_RUNTIME_FILE.test(entry.name)) {
      out.push(childRel);
    }
  }
}

/** Relative paths (posix) of every file whose content goes into the bundle, sorted. */
export function listBuildInputs(rootDir: string): string[] {
  const out: string[] = [];
  for (const f of ROOT_INPUTS) if (fs.existsSync(path.join(rootDir, f))) out.push(f);
  collectInputs(path.join(rootDir, 'src'), 'src', new Set(), out);
  // public/assets/aistudio holds chat attachments AI Studio drops in; they never change the app
  collectInputs(path.join(rootDir, 'public'), 'public', new Set(['aistudio']), out);
  return out.sort();
}

/** Content fingerprint of the bundle's inputs (path + content hash of each file). */
export function inputFingerprint(rootDir: string): string {
  const h = crypto.createHash('sha1');
  for (const rel of listBuildInputs(rootDir)) {
    const full = path.join(rootDir, rel);
    try {
      const st = fs.statSync(full);
      h.update(rel).update('\0').update(fileHash(full, st)).update('\n');
    } catch {
      /* removed while scanning */
    }
  }
  return h.digest('hex');
}

export interface BuildStamp {
  fingerprint: string;
  builtAt: number;
  /** Hashed asset files carried over from the previous build (not carried again). */
  carried?: string[];
}

export function readStamp(distPath: string): BuildStamp | null {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(distPath, DIST_STAMP_FILE), 'utf8'));
    if (raw && typeof raw.fingerprint === 'string') return raw as BuildStamp;
  } catch {
    /* no stamp */
  }
  return null;
}

export function hasDist(distPath: string): boolean {
  return fs.existsSync(path.join(distPath, 'index.html'));
}

// ------------------------------------------------------------------------------------- lock

export interface LockInfo {
  pid: number;
  at: number;
}

function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === 'EPERM';
  }
}

/**
 * Takes the build lock (exclusive create). A lock whose owner process is gone, or that is older
 * than `staleMs`, is taken over. Returns a release function, or null when another live build holds it.
 */
export function acquireBuildLock(lockPath: string, staleMs = 10 * 60_000, now = Date.now()): (() => void) | null {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: now } satisfies LockInfo));
      fs.closeSync(fd);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        try {
          const cur = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as LockInfo;
          if (cur.pid === process.pid && cur.at === now) fs.unlinkSync(lockPath);
        } catch {
          /* already gone */
        }
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'EEXIST') throw err;
      let info: LockInfo | null = null;
      try {
        info = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as LockInfo;
      } catch {
        info = null;
      }
      const stale = !info || now - Number(info.at) > staleMs || !pidAlive(Number(info.pid));
      if (!stale) return null;
      try {
        fs.unlinkSync(lockPath);
      } catch {
        /* someone else took it over first */
      }
    }
  }
  return null;
}

// ------------------------------------------------------------------------------------- build

export type BuildPhase = 'idle' | 'building' | 'waiting-for-other-build' | 'ready' | 'failed';

export interface BuildStatus {
  phase: BuildPhase;
  /** True when dist/ holds a bundle the server can serve. */
  servable: boolean;
  fingerprint?: string;
  builtAt?: number;
  lastBuildMs?: number;
  error?: string;
  failedAt?: number;
  builds: number;
}

export interface BuildResult {
  /** dist/ holds a bundle (fresh, or the last good one when this build failed). */
  ok: boolean;
  /** A new bundle was built and swapped in by this call. */
  built: boolean;
  fresh: boolean;
  error?: string;
  ms?: number;
}

export interface DistBuilderOptions {
  rootDir: string;
  distPath: string;
  /** Builds the bundle into `outDir` (default: Vite's programmatic build). Injectable for tests. */
  runBuild?: (outDir: string) => Promise<void>;
  /** A failed build for the same sources waits this long before the next try (default 2 min). */
  retryAfterMs?: number;
  /** How long to wait for another process's build before giving up (default 5 min). */
  lockWaitMs?: number;
  lockStaleMs?: number;
  pollMs?: number;
  log?: (msg: string) => void;
  now?: () => number;
}

export async function viteBuild(rootDir: string, outDir: string): Promise<void> {
  const { build } = await import('vite');
  await build({ root: rootDir, logLevel: 'warn', build: { outDir, emptyOutDir: true } });
}

const HASHED_ASSET = /-[A-Za-z0-9_-]{6,}\.(?:js|mjs|css)$/;

/** Copies the previous build's own hashed JS/CSS into the new build (open tabs keep lazy chunks). */
function carryOverAssets(prevDist: string, nextDist: string): string[] {
  const prevAssets = path.join(prevDist, 'assets');
  const nextAssets = path.join(nextDist, 'assets');
  if (!fs.existsSync(prevAssets) || !fs.existsSync(nextAssets)) return [];
  const alreadyCarried = new Set(readStamp(prevDist)?.carried ?? []);
  const carried: string[] = [];
  for (const name of fs.readdirSync(prevAssets)) {
    if (!HASHED_ASSET.test(name) || alreadyCarried.has(name)) continue;
    const target = path.join(nextAssets, name);
    if (fs.existsSync(target)) continue;
    try {
      fs.copyFileSync(path.join(prevAssets, name), target);
      carried.push(name);
    } catch {
      /* best effort */
    }
  }
  return carried;
}

function rmrf(p: string): void {
  fs.rmSync(p, { recursive: true, force: true });
}

/** One builder per dist folder: single flight, failure memo, lock, atomic swap. */
export class DistBuilder {
  readonly rootDir: string;
  readonly distPath: string;
  private readonly runBuild: (outDir: string) => Promise<void>;
  private readonly retryAfterMs: number;
  private readonly lockWaitMs: number;
  private readonly lockStaleMs: number;
  private readonly pollMs: number;
  private readonly log: (msg: string) => void;
  private readonly now: () => number;
  private inflight: Promise<BuildResult> | null = null;
  private lastFailure: { fingerprint: string; at: number; error: string } | null = null;
  private state: BuildStatus;

  constructor(opts: DistBuilderOptions) {
    this.rootDir = opts.rootDir;
    this.distPath = opts.distPath;
    this.runBuild = opts.runBuild ?? ((outDir) => viteBuild(opts.rootDir, outDir));
    this.retryAfterMs = opts.retryAfterMs ?? 2 * 60_000;
    this.lockWaitMs = opts.lockWaitMs ?? 5 * 60_000;
    this.lockStaleMs = opts.lockStaleMs ?? 10 * 60_000;
    this.pollMs = opts.pollMs ?? 1000;
    this.log = opts.log ?? ((m) => console.log(`ourstarplaylist: ${m}`));
    this.now = opts.now ?? (() => Date.now());
    const stamp = readStamp(this.distPath);
    this.state = { phase: 'idle', servable: hasDist(this.distPath), fingerprint: stamp?.fingerprint, builtAt: stamp?.builtAt, builds: 0 };
  }

  status(): BuildStatus {
    return { ...this.state, servable: hasDist(this.distPath) };
  }

  /** True when dist/ was built from exactly the current sources. */
  isFresh(fingerprint = inputFingerprint(this.rootDir)): boolean {
    if (!hasDist(this.distPath)) return false;
    return readStamp(this.distPath)?.fingerprint === fingerprint;
  }

  /** Builds dist/ when its sources changed. Concurrent calls share one build. */
  ensure(): Promise<BuildResult> {
    if (this.inflight) return this.inflight;
    this.inflight = this.ensureInner().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async ensureInner(): Promise<BuildResult> {
    const fingerprint = inputFingerprint(this.rootDir);
    if (this.isFresh(fingerprint)) {
      this.state = { ...this.state, phase: 'ready', fingerprint, error: undefined };
      return { ok: true, built: false, fresh: true };
    }
    const lf = this.lastFailure;
    if (lf && lf.fingerprint === fingerprint && this.now() - lf.at < this.retryAfterMs) {
      return { ok: hasDist(this.distPath), built: false, fresh: false, error: lf.error };
    }

    const lockPath = path.join(this.rootDir, BUILD_LOCK_FILE);
    let release = acquireBuildLock(lockPath, this.lockStaleMs, this.now());
    if (!release) {
      // another server process is building: wait for it instead of starting a second build
      this.state = { ...this.state, phase: 'waiting-for-other-build' };
      this.log('another process is building dist/, waiting for it...');
      const deadline = this.now() + this.lockWaitMs;
      while (this.now() < deadline) {
        await new Promise((r) => setTimeout(r, this.pollMs));
        if (this.isFresh(fingerprint)) {
          this.state = { ...this.state, phase: 'ready', fingerprint };
          return { ok: true, built: false, fresh: true };
        }
        release = acquireBuildLock(lockPath, this.lockStaleMs, this.now());
        if (release) break;
      }
      if (!release) {
        const servable = hasDist(this.distPath);
        this.state = { ...this.state, phase: servable ? 'ready' : 'failed', error: 'Timed out waiting for another build' };
        return { ok: servable, built: false, fresh: false, error: 'Timed out waiting for another build' };
      }
      if (this.isFresh(fingerprint)) {
        release();
        this.state = { ...this.state, phase: 'ready', fingerprint };
        return { ok: true, built: false, fresh: true };
      }
    }

    const nextDir = path.join(this.rootDir, NEXT_DIR);
    const prevDir = path.join(this.rootDir, PREV_DIR);
    const started = this.now();
    this.state = { ...this.state, phase: 'building', error: undefined };
    this.log(`building dist/ (${hasDist(this.distPath) ? 'sources changed' : 'no bundle yet'})...`);
    try {
      rmrf(nextDir);
      await this.runBuild(nextDir);
      if (!fs.existsSync(path.join(nextDir, 'index.html'))) throw new Error('the build finished without index.html');
      const carried = hasDist(this.distPath) ? carryOverAssets(this.distPath, nextDir) : [];
      const stamp: BuildStamp = { fingerprint, builtAt: this.now(), carried };
      fs.writeFileSync(path.join(nextDir, DIST_STAMP_FILE), JSON.stringify(stamp));
      rmrf(prevDir);
      if (fs.existsSync(this.distPath)) fs.renameSync(this.distPath, prevDir);
      fs.renameSync(nextDir, this.distPath);
      rmrf(prevDir);
      const ms = this.now() - started;
      this.lastFailure = null;
      this.state = { phase: 'ready', servable: true, fingerprint, builtAt: stamp.builtAt, lastBuildMs: ms, builds: this.state.builds + 1 };
      this.log(`dist/ built in ${(ms / 1000).toFixed(1)}s`);
      return { ok: true, built: true, fresh: true, ms };
    } catch (err) {
      const error = (err instanceof Error ? err.message : String(err))
        .split('\n')
        .filter((l) => !/^\s+at /.test(l))
        .join('\n')
        .trim()
        .slice(0, 800);
      rmrf(nextDir);
      // a crash between the two renames leaves only .dist-prev: put it back
      if (!fs.existsSync(this.distPath) && fs.existsSync(prevDir)) {
        try {
          fs.renameSync(prevDir, this.distPath);
        } catch {
          /* keep going */
        }
      }
      this.lastFailure = { fingerprint, at: this.now(), error };
      const servable = hasDist(this.distPath);
      this.state = { ...this.state, phase: servable ? 'ready' : 'failed', servable, error, failedAt: this.now(), builds: this.state.builds + 1 };
      console.error(
        `ourstarplaylist: dist/ build failed: ${error}. ${servable ? 'Serving the last good bundle.' : 'No bundle to serve yet; retrying later.'}`
      );
      return { ok: servable, built: false, fresh: false, error, ms: this.now() - started };
    } finally {
      release?.();
    }
  }
}
