/**
 * The app shell (.app-shell, the full-screen frame around every screen) must never scroll: the
 * screens inside it have their own scroll areas.
 *
 * 2026-12-29, "when i upload a cd image or any videos or photos it does this every time" (a black
 * screen on Android): the upload buttons hide their file input with `sr-only` (position: absolute).
 * Without a positioned button around it the input took the shell as its containing block, so it sat
 * outside the studio's scroll area and made the shell scrollable. Picking a file focuses that input,
 * the browser scrolled it into view by scrolling the shell, and the whole studio (header included)
 * slid up out of sight: only the dark background was left, and an overflow-hidden shell can't be
 * scrolled back by touch. CSS now keeps the input inside its button and makes the shell
 * `overflow: clip`; this guard puts the shell straight back for any browser or path that still
 * scrolls it.
 */

export interface ScrollBox {
  scrollTop: number;
  scrollLeft: number;
}

/** Puts a scrolled shell back at the top-left. Returns whether it had moved. */
export function resetShellScroll(el: ScrollBox | null | undefined): boolean {
  if (!el) return false;
  if (el.scrollTop === 0 && el.scrollLeft === 0) return false;
  el.scrollTop = 0;
  el.scrollLeft = 0;
  return true;
}

interface EventSource {
  addEventListener(type: string, fn: () => void, opts?: AddEventListenerOptions | boolean): void;
  removeEventListener(type: string, fn: () => void, opts?: EventListenerOptions | boolean): void;
}

export interface ShellGuardDeps {
  /** Window-like: refocus after a file picker closes. */
  win?: EventSource | null;
  /** Document-like: the page shown again (Android returns from its picker). */
  doc?: EventSource | null;
}

/** Keeps `el` from ever staying scrolled. Returns the cleanup. */
export function installShellScrollGuard(el: (ScrollBox & EventSource) | null | undefined, deps: ShellGuardDeps = {}): () => void {
  if (!el) return () => undefined;
  const reset = () => {
    resetShellScroll(el);
  };
  el.addEventListener('scroll', reset, { passive: true });
  deps.win?.addEventListener('focus', reset);
  deps.doc?.addEventListener('visibilitychange', reset);
  reset();
  return () => {
    el.removeEventListener('scroll', reset);
    deps.win?.removeEventListener('focus', reset);
    deps.doc?.removeEventListener('visibilitychange', reset);
  };
}
