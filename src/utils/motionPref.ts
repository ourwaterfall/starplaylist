/**
 * "Reduce motion" (Settings → Motion & depth): how much the interface moves. Interface only; the
 * lyric video never reads it.
 *
 *   auto   (default) calm on touch screens (phones, tablets) and inside an embedded preview such as
 *          Google AI Studio, full motion on a computer; always calm when the device asks for
 *          reduced motion.
 *   reduce calm everywhere.
 *   full   full motion everywhere (still calm when the device asks for reduced motion).
 *
 * Calm means: no screen swings (View Transitions), no entrance / looping decoration animations,
 * no glass blur (backdrop-filter), a still 3D star and background, no phone-tilt parallax. On a
 * phone or tablet those effects cost the most GPU memory, and when Chrome runs out of it, it drops
 * whole tiles of the page (parts of the screen flash to the background while the video plays).
 *
 * The result is mirrored on <html data-motion="calm|full"> so CSS (src/styles/calm.css) can follow.
 */

export type MotionPref = 'auto' | 'reduce' | 'full';

export const MOTION_PREF_KEY = 'cadence.ui.motion';
export const MOTION_EVENT = 'cadence:motion-pref';

export function getMotionPref(): MotionPref {
  try {
    const v = localStorage.getItem(MOTION_PREF_KEY);
    return v === 'reduce' || v === 'full' ? v : 'auto';
  } catch {
    return 'auto';
  }
}

export function setMotionPref(pref: MotionPref): void {
  try {
    if (pref === 'auto') localStorage.removeItem(MOTION_PREF_KEY);
    else localStorage.setItem(MOTION_PREF_KEY, pref);
  } catch {
    /* private mode: lasts for this visit */
  }
  if (typeof document !== 'undefined') applyMotionMode(document);
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(MOTION_EVENT, { detail: pref }));
}

/** Running inside another page's frame (AI Studio's preview, an embed). */
export function isEmbedded(win: Window | undefined = typeof window !== 'undefined' ? window : undefined): boolean {
  if (!win) return false;
  try {
    return win.self !== win.top;
  } catch {
    return true; // cross-origin parent
  }
}

function mq(q: string): boolean {
  try {
    return typeof window !== 'undefined' && !!window.matchMedia?.(q).matches;
  } catch {
    return false;
  }
}

/** A touch screen is the main pointer (phones, tablets). */
export function isTouchFirst(): boolean {
  return mq('(pointer: coarse)') || mq('(hover: none)');
}

export function systemReducedMotion(): boolean {
  return mq('(prefers-reduced-motion: reduce)');
}

/** Pure decision, for tests. */
export function decideCalm(pref: MotionPref, env: { reducedMotion: boolean; touch: boolean; embedded: boolean }): boolean {
  if (env.reducedMotion || pref === 'reduce') return true;
  if (pref === 'full') return false;
  return env.touch || env.embedded;
}

/** True when the interface should stand still (see the top of this file). */
export function isCalmMotion(): boolean {
  if (typeof window === 'undefined') return false;
  return decideCalm(getMotionPref(), { reducedMotion: systemReducedMotion(), touch: isTouchFirst(), embedded: isEmbedded() });
}

export function applyMotionMode(doc: Document): void {
  const calm = isCalmMotion();
  const want = calm ? 'calm' : 'full';
  if (doc.documentElement.dataset.motion !== want) doc.documentElement.dataset.motion = want;
}

let installed = false;
/** Sets <html data-motion> now and keeps it current (pointer / reduced-motion changes, Settings). */
export function installMotionMode(doc: Document = document): void {
  applyMotionMode(doc);
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const upd = () => {
    applyMotionMode(doc);
    window.dispatchEvent(new CustomEvent(MOTION_EVENT));
  };
  for (const q of ['(prefers-reduced-motion: reduce)', '(pointer: coarse)', '(hover: none)']) {
    try {
      window.matchMedia?.(q).addEventListener?.('change', upd);
    } catch {
      /* old browsers */
    }
  }
  window.addEventListener('storage', (e) => {
    if (e.key === MOTION_PREF_KEY) upd();
  });
}

/** Subscribes to changes of isCalmMotion(); returns the unsubscribe. */
export function onMotionChange(cb: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  window.addEventListener(MOTION_EVENT, cb);
  return () => window.removeEventListener(MOTION_EVENT, cb);
}
