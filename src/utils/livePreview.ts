/**
 * "Preview" buttons in the Style panel (2026-12-26, the user: "before I select an effect, show a preview
 * of that effect"): a short, temporary override the live player shows for a few seconds. It never
 * touches the style or the project: nothing is saved, the export never reads it (renderers apply it only
 * when the live preview asks, and never while exporting), and it ends by itself.
 *
 * One preview at a time, app-wide. `scope` is the style id it is for (a renderer of another style
 * ignores it); `data` is the style's own description of what to force (rainPreview.ts for rain lyrics v1).
 */

export interface LivePreview<T = unknown> {
  scope: string;
  /** Which option is previewed (the panel shows that row's button as "Stop"). */
  key: string;
  data: T;
  /** performance.now() at the start, and how long it plays (ms). */
  startedAt: number;
  durationMs: number;
  /** Changes on every start (renderers cache per preview). */
  token: number;
}

export const LIVE_PREVIEW_MS = 5000;

let current: LivePreview | null = null;
let token = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
const subs = new Set<() => void>();

const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function emit() {
  for (const f of [...subs]) {
    try {
      f();
    } catch {
      /* a listener's own problem */
    }
  }
}

/** Starts (or restarts) a preview; it ends by itself after `durationMs`. */
export function startLivePreview<T>(scope: string, key: string, data: T, durationMs = LIVE_PREVIEW_MS, now = clock()): LivePreview<T> {
  const p: LivePreview<T> = { scope, key, data, startedAt: now, durationMs, token: ++token };
  current = p;
  if (timer) clearTimeout(timer);
  timer = typeof setTimeout !== 'undefined' ? setTimeout(() => {
    timer = null;
    // (a renderer may have already dropped it on reading it after its time: still tell the panels)
    if (!current || current.token === p.token) {
      current = null;
      emit();
    }
  }, durationMs + 20) : null;
  // don't keep a test process alive for the timer
  (timer as { unref?: () => void } | null)?.unref?.();
  emit();
  return p;
}

export function stopLivePreview(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  if (!current) return;
  current = null;
  emit();
}

/** The running preview (null when none, or when it has run its time). */
export function getLivePreview(now = clock()): LivePreview | null {
  if (current && now - current.startedAt > current.durationMs) current = null;
  return current;
}

/** The running preview of one style, or null. */
export function livePreviewFor<T = unknown>(scope: string, now = clock()): LivePreview<T> | null {
  const p = getLivePreview(now);
  return p && p.scope === scope ? (p as LivePreview<T>) : null;
}

export function subscribeLivePreview(f: () => void): () => void {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
}

/**
 * The live player while a preview runs and the video is paused: it plays the preview from `anchor`
 * (the start of the line at or after the playhead) for the preview's time, without moving the playhead.
 */
export function previewClock(anchorSec: number, p: Pick<LivePreview, 'startedAt' | 'durationMs'>, now = clock()): number {
  return anchorSec + Math.max(0, Math.min(p.durationMs, now - p.startedAt)) / 1000;
}

/** Where a paused preview starts: a beat before the line at (or else the first line after) `t`. */
export function previewAnchor(lines: ReadonlyArray<{ start: number; end: number }>, t: number): number {
  const sorted = lines.filter((l) => l && Number.isFinite(l.start)).slice().sort((a, b) => a.start - b.start);
  const at = sorted.find((l) => l.start <= t && t < (Number.isFinite(l.end) ? l.end : l.start + 2)) ?? sorted.find((l) => l.start > t) ?? sorted[0];
  return at ? Math.max(0, at.start - 0.15) : t;
}
