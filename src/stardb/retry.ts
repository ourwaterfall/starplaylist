/**
 * StarDB retry: runs a cloud write again with growing waits when it fails for a passing reason
 * (offline, timeout, server busy). Errors that will never pass (no permission, bad data) stop at once.
 */
export function isTransientError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const code = String((err as { code?: string } | null)?.code || '');
  const combined = msg + ' ' + code;
  if (/unauthenticated|Sign in/i.test(combined)) {
    // a sign-in that lapsed comes back after the user signs in again; keep those queued
    return true;
  }
  if (/permission|insufficient|invalid-argument|invalid data|unsupported field value|exceeds the maximum|failed-precondition|Only the account|too large/i.test(combined)) {
    return false;
  }
  return true;
}

export function backoffMs(attempt: number, baseMs = 800, capMs = 10 * 60_000): number {
  const n = Math.max(0, attempt);
  return Math.min(capMs, baseMs * 2 ** n);
}

export async function withRetry<T>(
  fn: (attempt: number) => Promise<T>,
  opts: { tries?: number; baseMs?: number; sleep?: (ms: number) => Promise<void>; retryIf?: (err: unknown) => boolean } = {}
): Promise<T> {
  const tries = Math.max(1, opts.tries ?? 4);
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const retryIf = opts.retryIf ?? isTransientError;
  let last: unknown;
  for (let a = 0; a < tries; a++) {
    try {
      return await fn(a);
    } catch (err) {
      last = err;
      if (a === tries - 1 || !retryIf(err)) break;
      await sleep(backoffMs(a, opts.baseMs ?? 600, 8000));
    }
  }
  throw last;
}

/** Rejects with a passing (retryable) error when `p` takes longer than `ms`, so nothing hangs forever. */
export function withTimeout<T>(p: Promise<T>, ms: number, what = 'The cloud'): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(Object.assign(new Error(`${what} did not answer in ${Math.round(ms / 1000)} s.`), { code: 'deadline-exceeded' })), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      }
    );
  });
}
