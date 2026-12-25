import { isCalmMotion, isEmbedded } from './motionPref';

/**
 * One shared parallax source for the 3D scenes: the pointer on a computer, the phone's tilt on a
 * phone (Android Chrome sends `deviceorientation` with no permission prompt; where the browser
 * wants a permission, e.g. iOS, we never ask and the pointer / a slow drift is used instead).
 *
 * Listeners are attached only while at least one scene is subscribed, and values are read on
 * demand (no events, no React state), so nothing re-renders.
 */

export interface Tilt {
  x: number;
  y: number;
}

const target: Tilt = { x: 0, y: 0 };
let users = 0;
let baseBeta: number | null = null;
let orientationSeen = false;

/** Maps a device's gamma (left/right) and beta (front/back, relative to how it was first held) to -1..1. */
export function tiltFromOrientation(gamma: number, beta: number, restBeta: number): Tilt {
  const clamp = (v: number) => Math.max(-1, Math.min(1, v));
  return { x: clamp(gamma / 28), y: clamp((beta - restBeta) / 24) };
}

function onPointer(e: PointerEvent) {
  if (orientationSeen || e.pointerType === 'touch') return;
  const w = window.innerWidth || 1;
  const h = window.innerHeight || 1;
  target.x = Math.max(-1, Math.min(1, (e.clientX / w) * 2 - 1));
  target.y = Math.max(-1, Math.min(1, (e.clientY / h) * 2 - 1));
}

function onOrientation(e: DeviceOrientationEvent) {
  if (e.gamma == null || e.beta == null) return;
  orientationSeen = true;
  if (baseBeta === null) baseBeta = e.beta;
  // let the resting angle follow slowly, so holding the phone differently re-centres
  baseBeta += (e.beta - baseBeta) * 0.01;
  const t = tiltFromOrientation(e.gamma, e.beta, baseBeta);
  target.x = t.x;
  target.y = t.y;
}

/**
 * Phone tilt is read only when this page may (inside a cross-origin frame such as AI Studio's
 * preview the permissions policy blocks the sensors, and merely listening logged a
 * "Permissions policy violation: accelerometer" error + a warning on every screen with a 3D star)
 * and only with full motion (calm motion: phones / tablets by default, where sensor noise made the
 * star jitter non-stop while the phone was held).
 */
export function orientationAllowed(doc: Document | undefined = typeof document !== 'undefined' ? document : undefined): boolean {
  if (!doc || typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) return false;
  if (isCalmMotion()) return false;
  const policy = (doc as Document & { permissionsPolicy?: { allowsFeature(f: string): boolean }; featurePolicy?: { allowsFeature(f: string): boolean } })
    .permissionsPolicy ?? (doc as Document & { featurePolicy?: { allowsFeature(f: string): boolean } }).featurePolicy;
  if (policy) {
    try {
      return policy.allowsFeature('accelerometer') && policy.allowsFeature('gyroscope');
    } catch {
      return false;
    }
  }
  return !isEmbedded();
}

let listeningOrientation = false;
export function subscribeParallax(): () => void {
  if (typeof window === 'undefined') return () => undefined;
  if (users++ === 0) {
    window.addEventListener('pointermove', onPointer, { passive: true });
    listeningOrientation = orientationAllowed();
    if (listeningOrientation) window.addEventListener('deviceorientation', onOrientation, { passive: true });
  }
  return () => {
    if (--users === 0) {
      window.removeEventListener('pointermove', onPointer);
      if (listeningOrientation) window.removeEventListener('deviceorientation', onOrientation);
      listeningOrientation = false;
      baseBeta = null;
      orientationSeen = false;
      target.x = 0;
      target.y = 0;
    }
  };
}

/** Eases `current` toward the latest pointer / tilt (call once per frame with the frame time). */
export function followParallax(current: Tilt, dtSec: number): Tilt {
  const k = 1 - Math.exp(-dtSec * 4);
  current.x += (target.x - current.x) * k;
  current.y += (target.y - current.y) * k;
  return current;
}
