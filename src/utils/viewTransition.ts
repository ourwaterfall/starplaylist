import { flushSync } from 'react-dom';
import { isCalmMotion } from './motionPref';

/**
 * Screen changes with a short 3D swing (the CSS lives in src/styles/motion3d.css), using the
 * browser's View Transitions where it has them (desktop Chrome). Anywhere else, with calm motion
 * (phones, tablets, embedded previews such as AI Studio, Settings → Reduce motion, the device's
 * reduced-motion setting: src/utils/motionPref.ts), or when a change is already running, the
 * update simply happens at once. On a touch screen the swing showed the old and new screens on top
 * of each other (one zoomed, one sliding) and the page snapshot could come up blank: a flash on
 * every tap of the nav.
 */

type VTDocument = Document & {
  startViewTransition?: (cb: () => void) => { finished: Promise<void>; skipTransition?: () => void };
};

let running = false;

/** 'fwd' when moving right along the nav order, 'back' when moving left. */
export function transitionDirection<T>(order: readonly T[], from: T, to: T): 'fwd' | 'back' {
  const a = order.indexOf(from);
  const b = order.indexOf(to);
  if (a < 0 || b < 0) return 'fwd';
  return b < a ? 'back' : 'fwd';
}

export function canViewTransition(doc: Document | undefined = typeof document !== 'undefined' ? document : undefined): boolean {
  if (!doc || typeof (doc as VTDocument).startViewTransition !== 'function') return false;
  try {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false;
  } catch {
    /* ignore */
  }
  if (isCalmMotion()) return false;
  return doc.visibilityState !== 'hidden';
}

/** Runs `update` (a React state change) inside a view transition when one can run. */
export function withViewTransition(update: () => void, dir: 'fwd' | 'back' = 'fwd'): void {
  const doc = typeof document !== 'undefined' ? (document as VTDocument) : undefined;
  if (running || !doc || !canViewTransition(doc)) {
    update();
    return;
  }
  const root = doc.documentElement;
  running = true;
  root.dataset.vtDir = dir;
  root.classList.add('vt-active');
  const done = () => {
    running = false;
    root.classList.remove('vt-active');
  };
  try {
    const vt = doc.startViewTransition!(() => {
      flushSync(update);
    });
    vt.finished.then(done, done);
  } catch {
    done();
    update();
  }
}
