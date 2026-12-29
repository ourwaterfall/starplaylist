/**
 * Runs `tasks` with at most `limit` at once and returns every outcome in input order (like
 * Promise.allSettled). Used to transcribe a song's parts side by side (2026-12-22): a 3-minute song
 * in 4 parts used to wait for each part in turn.
 */
export async function runPool<T>(
  tasks: ReadonlyArray<() => Promise<T>>,
  limit: number,
  opts: { staggerMs?: number } = {}
): Promise<PromiseSettledResult<T>[]> {
  const out: PromiseSettledResult<T>[] = new Array(tasks.length);
  let next = 0;
  const stagger = Math.max(0, opts.staggerMs ?? 0);
  const worker = async (k: number) => {
    // workers start a little apart so parts / windows never hit the server in one burst
    if (stagger && k > 0) await new Promise((r) => setTimeout(r, k * stagger));
    while (next < tasks.length) {
      const i = next++;
      try {
        out[i] = { status: 'fulfilled', value: await tasks[i]() };
      } catch (reason) {
        out[i] = { status: 'rejected', reason };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, tasks.length)) }, (_, k) => worker(k)));
  return out;
}

/** Gap between the start of each parallel part / window (2026-12-26, no request bursts). */
export const PART_STAGGER_MS = 900;

/** How many parts to send at once: fewer on a phone (memory, radio), never more than 3 (AI rate limits). */
export function transcribeConcurrency(): number {
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }) : undefined;
  const phone = Boolean(nav && /android|iphone|ipad|mobile/i.test(nav.userAgent || ''));
  const mem = nav?.deviceMemory ?? 8;
  return phone && mem < 4 ? 2 : 3;
}

/**
 * Slots for AI requests shared by every song (2026-12-23). With 3 songs at once and 3 parts each,
 * 9 requests hit the AI together and it slowed everything down (rate limits). At most
 * `AI_SLOTS` run at once across all songs; a song waiting for one calls `onWait` every 20 s so
 * the queue knows it is alive.
 */
export const AI_SLOTS = 3;
let aiBusy = 0;
const aiWaiters: Array<() => void> = [];

export async function withAiSlot<T>(run: () => Promise<T>, opts: { signal?: AbortSignal; onWait?: () => void } = {}): Promise<T> {
  if (aiBusy >= AI_SLOTS) {
    await new Promise<void>((resolve, reject) => {
      const tick = setInterval(() => opts.onWait?.(), 20_000);
      const go = () => {
        clearInterval(tick);
        opts.signal?.removeEventListener('abort', onAbort);
        resolve();
      };
      const onAbort = () => {
        clearInterval(tick);
        const i = aiWaiters.indexOf(go);
        if (i >= 0) aiWaiters.splice(i, 1);
        reject(new DOMException('Aborted', 'AbortError'));
      };
      if (opts.signal?.aborted) return onAbort();
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      aiWaiters.push(go);
    });
  }
  aiBusy++;
  try {
    return await run();
  } finally {
    aiBusy--;
    const next = aiWaiters.shift();
    if (next) next();
  }
}
