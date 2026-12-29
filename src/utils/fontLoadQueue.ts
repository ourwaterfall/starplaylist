/**
 * Paced, concurrency-limited web-font loader.
 *
 * Loading dozens of local .woff2 faces at once with Promise.allSettled floods reverse proxies
 * (e.g. AI Studio preview / Cloud Run Envoy) and trips per-second "Rate exceeded." limits.
 * Routing every font load through a small concurrency-bounded queue with a short pacing gap keeps
 * network traffic smooth, deduplicates in-flight requests, and never permanently caches transient
 * failures (such as a 429 or brief offline drop).
 */

export interface FontQueueOptions {
  /** Maximum concurrent font fetches in flight at once. */
  concurrency?: number;
  /** Minimum delay (ms) between dispatching successive requests per worker slot. */
  gapMs?: number;
  /** Underlying loader; defaults to `document.fonts.load(desc)`. */
  loader?: (descriptor: string) => Promise<unknown>;
  /** Timer helper for tests; defaults to setTimeout. */
  sleep?: (ms: number) => Promise<void>;
}

export interface FontLoadCallOptions {
  /** Optional cancellation check evaluated right before the request starts. */
  isCancelled?: () => boolean;
}

export interface FontLoadBatchOptions extends FontLoadCallOptions {
  /** Called after each individual font finishes loading (for progressive canvas repaints). */
  onEachLoaded?: (descriptor: string) => void;
}

interface QueueJob {
  descriptor: string;
  isCancelled?: () => boolean;
  resolve: (ok: boolean) => void;
}

export interface FontLoadQueue {
  loadOne: (descriptor: string, opts?: FontLoadCallOptions) => Promise<boolean>;
  loadMany: (descriptors: readonly string[], opts?: FontLoadBatchOptions) => Promise<boolean[]>;
  isLoaded: (descriptor: string) => boolean;
  pendingCount: () => number;
  activeCount: () => number;
  clear: () => void;
}

const defaultSleep = (ms: number): Promise<void> =>
  ms <= 0 ? Promise.resolve() : new Promise((resolve) => setTimeout(resolve, ms));

const defaultBrowserLoader = async (descriptor: string): Promise<unknown> => {
  if (typeof document === 'undefined' || !document.fonts?.load) return [];
  return document.fonts.load(descriptor);
};

export function createFontLoadQueue(options: FontQueueOptions = {}): FontLoadQueue {
  const concurrency = Math.max(1, Math.floor(options.concurrency ?? 2));
  const gapMs = Math.max(0, options.gapMs ?? 45);
  const loader = options.loader ?? defaultBrowserLoader;
  const sleep = options.sleep ?? defaultSleep;

  const loaded = new Set<string>();
  const inFlight = new Map<string, Promise<boolean>>();
  const queue: QueueJob[] = [];
  let active = 0;

  const pump = (): void => {
    while (active < concurrency && queue.length > 0) {
      const job = queue.shift()!;
      if (job.isCancelled?.()) {
        inFlight.delete(job.descriptor);
        job.resolve(false);
        continue;
      }
      if (loaded.has(job.descriptor)) {
        inFlight.delete(job.descriptor);
        job.resolve(true);
        continue;
      }

      active += 1;
      void (async () => {
        let ok = false;
        try {
          await loader(job.descriptor);
          loaded.add(job.descriptor);
          ok = true;
        } catch {
          // Do not cache failures: a transient 429 or hiccup can recover on a later call.
          ok = false;
        } finally {
          inFlight.delete(job.descriptor);
          job.resolve(ok);
          if (gapMs > 0 && queue.length > 0) {
            await sleep(gapMs);
          }
          active -= 1;
          pump();
        }
      })();
    }
  };

  const loadOne = (descriptor: string, opts?: FontLoadCallOptions): Promise<boolean> => {
    const key = descriptor.trim();
    if (!key) return Promise.resolve(false);
    if (loaded.has(key)) return Promise.resolve(true);
    const existing = inFlight.get(key);
    if (existing) return existing;
    if (opts?.isCancelled?.()) return Promise.resolve(false);

    const p = new Promise<boolean>((resolve) => {
      queue.push({ descriptor: key, isCancelled: opts?.isCancelled, resolve });
      pump();
    });
    inFlight.set(key, p);
    return p;
  };

  const loadMany = (descriptors: readonly string[], opts?: FontLoadBatchOptions): Promise<boolean[]> => {
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const raw of descriptors) {
      const d = raw.trim();
      if (!d || seen.has(d)) continue;
      seen.add(d);
      unique.push(d);
    }
    return Promise.all(
      unique.map((desc) =>
        loadOne(desc, { isCancelled: opts?.isCancelled }).then((ok) => {
          if (ok) opts?.onEachLoaded?.(desc);
          return ok;
        })
      )
    );
  };

  return {
    loadOne,
    loadMany,
    isLoaded: (desc: string) => loaded.has(desc.trim()),
    pendingCount: () => queue.length,
    activeCount: () => active,
    clear: () => {
      loaded.clear();
      inFlight.clear();
      while (queue.length > 0) {
        const job = queue.shift()!;
        job.resolve(false);
      }
    },
  };
}

let sharedQueue: FontLoadQueue | null = null;

function getSharedQueue(): FontLoadQueue {
  if (!sharedQueue) {
    sharedQueue = createFontLoadQueue({ concurrency: 2, gapMs: 45 });
  }
  return sharedQueue;
}

/** Loads a single CSS font descriptor through the shared paced browser font queue. */
export function loadFontPaced(descriptor: string, opts?: FontLoadCallOptions): Promise<boolean> {
  if (typeof document === 'undefined' || !document.fonts?.load) return Promise.resolve(false);
  return getSharedQueue().loadOne(descriptor, opts);
}

/** Loads a list of CSS font descriptors through the shared paced browser font queue. */
export function loadFontsPaced(descriptors: readonly string[], opts?: FontLoadBatchOptions): Promise<boolean[]> {
  if (typeof document === 'undefined' || !document.fonts?.load) return Promise.resolve([]);
  return getSharedQueue().loadMany(descriptors, opts);
}

/** Test helper: resets the shared browser font queue. */
export function resetFontLoadQueue(): void {
  sharedQueue?.clear();
  sharedQueue = null;
}
