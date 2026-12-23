/**
 * Runs `tasks` with at most `limit` at once and returns every outcome in input order (like
 * Promise.allSettled). Used to transcribe a song's parts side by side (2026-12-22): a 3-minute song
 * in 4 parts used to wait for each part in turn.
 */
export async function runPool<T>(tasks: ReadonlyArray<() => Promise<T>>, limit: number): Promise<PromiseSettledResult<T>[]> {
  const out: PromiseSettledResult<T>[] = new Array(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const i = next++;
      try {
        out[i] = { status: 'fulfilled', value: await tasks[i]() };
      } catch (reason) {
        out[i] = { status: 'rejected', reason };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, tasks.length)) }, worker));
  return out;
}

/** How many parts to send at once: fewer on a phone (memory, radio), never more than 3 (AI rate limits). */
export function transcribeConcurrency(): number {
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }) : undefined;
  const phone = Boolean(nav && /android|iphone|ipad|mobile/i.test(nav.userAgent || ''));
  const mem = nav?.deviceMemory ?? 8;
  return phone && mem < 4 ? 2 : 3;
}
