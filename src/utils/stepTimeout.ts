/**
 * Time limits for pipeline steps (2026-12-23: songs sat for 10+ minutes and nothing came out).
 * Every slow step gets a cap: an optional step is skipped when it runs over, a required one fails
 * so the queue retries it, and nothing can hold a slot forever.
 */
export class StepTimeoutError extends Error {
  constructor(public step: string, public ms: number) {
    super(`${step} took longer than ${Math.round(ms / 1000)} s`);
    this.name = 'StepTimeoutError';
  }
}

/** Resolves / rejects like `p`, or rejects with StepTimeoutError after `ms` (then calls onTimeout). */
export function withTimeout<T>(p: Promise<T>, ms: number, step: string, onTimeout?: () => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      try {
        onTimeout?.();
      } catch {
        /* ignore */
      }
      reject(new StepTimeoutError(step, ms));
    }, ms);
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

/** An AbortController that also aborts when `parent` does. `done()` detaches it. */
export function childController(parent?: AbortSignal): { ctrl: AbortController; done: () => void } {
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  if (parent?.aborted) ctrl.abort();
  else parent?.addEventListener('abort', onAbort, { once: true });
  return { ctrl, done: () => parent?.removeEventListener('abort', onAbort) };
}
