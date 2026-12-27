/**
 * Loading code on demand without "Failed to fetch dynamically imported module".
 *
 * In the AI Studio preview the app runs on Vite's dev server with hot reload turned off. When the
 * server restarts or re-bundles its dependencies while the page stays open, every module the page
 * asks for later can fail to load (stale dependency hashes, 504 "Outdated Optimize Dep"), and the
 * export died with that message. The export code itself is now loaded with the app (no on-demand
 * fetch), mediabunny is warmed up at start-up, and when a load still fails the page reloads once
 * with fresh code and the export queue resumes the job by itself.
 */

import { rateGuard } from './rateGuard';

const MODULE_LOAD_ERROR =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Outdated Optimize Dep|Unable to preload CSS|Failed to load module script/i;

/** True when the error is the browser failing to load code, not a real export problem. */
export function isModuleLoadError(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err ?? '');
  return MODULE_LOAD_ERROR.test(msg);
}

const RELOAD_KEY = 'cadence:code-reload-at';
const RELOAD_GAP_MS = 180_000;

/**
 * Reloads the page to pick up fresh code, at most once every 3 minutes and never while the preview
 * proxy is in a rate-limit cooldown (so a rate-limited or down server never causes a reload storm).
 * Returns false when it did not reload.
 */
export function reloadForFreshCode(storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeSession(), now = Date.now()): boolean {
  if (typeof location === 'undefined') return false;
  if (rateGuard.pausedFor() > 0) return false;
  const last = Number(storage?.getItem(RELOAD_KEY) ?? 0);
  if (Number.isFinite(last) && now - last < RELOAD_GAP_MS) return false;
  try {
    storage?.setItem(RELOAD_KEY, String(now));
  } catch {
    /* private mode */
  }
  location.reload();
  return true;
}

function safeSession(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Runs a dynamic import and caches the promise; a failed load is retried (with a short wait) and
 * the cache is cleared so the next call tries again instead of reusing the failure.
 */
export function cachedImport<T>(load: () => Promise<T>, tries = 3, waitMs = 600): () => Promise<T> {
  let p: Promise<T> | null = null;
  return () => {
    if (!p) {
      p = (async () => {
        let last: unknown;
        for (let i = 0; i < tries; i++) {
          try {
            const mod = await load();
            // Vite's __vitePreload resolves to `undefined` when a `vite:preloadError` listener
            // calls `event.preventDefault()`; treat that as a retriable module-load failure.
            if (mod === undefined) {
              throw new TypeError('Failed to fetch dynamically imported module');
            }
            return mod;
          } catch (e) {
            last = e;
            if (!isModuleLoadError(e)) break;
            await new Promise((r) => setTimeout(r, waitMs * (i + 1)));
          }
        }
        throw last;
      })();
      p.catch(() => {
        p = null;
      });
    }
    return p;
  };
}

/**
 * Safely resolves a dynamic `import()` for `React.lazy`.
 *
 * When a browser tab holds an older bundle after a rebuild, Vite's `__vitePreload` fires
 * `vite:preloadError` and resolves to `undefined` if `event.preventDefault()` is called — or
 * rejects with a chunk-fetch error otherwise. Returning `{ default: fallback }` prevents
 * `TypeError: Cannot read properties of undefined (reading 'default')` from crashing the UI.
 */
export async function resolveDefaultModule<T>(
  load: () => Promise<{ default?: T } | undefined>,
  fallback: T,
  onStaleChunk?: () => void
): Promise<{ default: T }> {
  try {
    const mod = await load();
    if (mod && typeof mod === 'object' && mod.default !== undefined && mod.default !== null) {
      return { default: mod.default };
    }
    onStaleChunk?.();
    return { default: fallback };
  } catch (err) {
    if (isModuleLoadError(err)) {
      onStaleChunk?.();
    }
    return { default: fallback };
  }
}

/** mediabunny (video encode/decode), shared by export, background clips and audio import. */
export const loadMediabunny = cachedImport(() => import('mediabunny'));
/** AAC encoder add-on for phones whose WebCodecs has no AAC. */
export const loadAacEncoder = cachedImport(() => import('@mediabunny/aac-encoder'));

/** Fetch the export libraries early (when the app is idle) so export never has to. */
export function warmExportModules(): void {
  const go = () => {
    void loadMediabunny().catch(() => undefined);
    void loadAacEncoder().catch(() => undefined);
  };
  const ric = (globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void }).requestIdleCallback;
  if (ric) ric(go, { timeout: 4000 });
  else setTimeout(go, 1500);
}
