/**
 * Speed helpers for lyric generation (2026-12-31, the user: "it takes its time with perfect results
 * but it's way too slow"). Nothing here changes what is sent or what comes back: the same window
 * audio and the same vocal isolation are made once and shared, and made early (while the song search
 * runs) instead of when each window's turn comes.
 *
 * - memoWindowAudio: one render per window span per import (the "listen again" pass of a short clip
 *   used to render and isolate the same windows a second time).
 * - memoIsolator: one isolation call per window audio. A failed isolation (null) is not kept, so a
 *   later caller retries it exactly as before.
 * - warmStretchWindows: renders and isolates the import's windows one after another in the
 *   background, so the transcription step finds them ready.
 */

export type WindowAudioFn = (absStart: number, absEnd: number) => Promise<Blob>;
export type IsolateFn = (audio: Blob, signal?: AbortSignal) => Promise<Blob | null>;

/** Window audio made once per exact [start, end] (the numbers the STT step asks for). */
export function memoWindowAudio(make: WindowAudioFn): WindowAudioFn & { size: () => number } {
  const memo = new Map<string, Promise<Blob>>();
  const fn = ((a: number, b: number) => {
    const key = `${a}|${b}`;
    let job = memo.get(key);
    if (!job) {
      job = make(a, b);
      memo.set(key, job);
      job.catch(() => memo.delete(key));
    }
    return job;
  }) as WindowAudioFn & { size: () => number };
  fn.size = () => memo.size;
  return fn;
}

/**
 * Vocal isolation once per audio Blob. Every call uses `signal` (the import's own), whoever asks
 * first, so a background warm-up can never cancel an isolation the transcription is waiting for.
 */
export function memoIsolator(isolate: IsolateFn, signal?: AbortSignal): IsolateFn {
  const memo = new WeakMap<Blob, Promise<Blob | null>>();
  return (audio: Blob) => {
    let job = memo.get(audio);
    if (!job) {
      job = isolate(audio, signal).catch(() => null);
      memo.set(audio, job);
      // not kept when it failed: the next caller tries again (as it did before the cache)
      void job.then((v) => {
        if (!v && memo.get(audio) === job) memo.delete(audio);
      });
    }
    return job;
  };
}

/**
 * Makes the windows' audio and isolation ahead, one window at a time (never a burst on the free
 * isolation Space). Stops starting new windows once `stop()` says so (instant sync won, import
 * aborted); work already started finishes and stays shared. Never throws.
 */
export async function warmStretchWindows(p: {
  spans: ReadonlyArray<{ start: number; end: number }>;
  windowAudio: WindowAudioFn;
  isolate?: IsolateFn | null;
  stop?: () => boolean;
}): Promise<number> {
  let done = 0;
  for (const s of p.spans) {
    if (p.stop?.()) break;
    try {
      const blob = await p.windowAudio(s.start, s.end);
      if (p.stop?.()) break;
      if (p.isolate) await p.isolate(blob);
      done++;
    } catch {
      /* the transcription step makes it itself */
    }
  }
  return done;
}

/** A value computed once, on first use (pure analyses of the same decoded audio). */
export function once<T>(make: () => T): () => T {
  let has = false;
  let v: T;
  return () => {
    if (!has) {
      v = make();
      has = true;
    }
    return v;
  };
}
