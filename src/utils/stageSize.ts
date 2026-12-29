/**
 * Phone preview size (2026-12-27, the user: "for the small preview box make sure I can make it bigger
 * or smaller and make it better"). Two sizes, both remembered on this device:
 *
 *  - docked: the preview pinned above the settings, as a scale of its old size (100 % = the old
 *    40 % of the screen height, full width for a wide video); the drag handle under it and the
 *    S / M / L buttons set it. A wide (16:9) video is already full width at 100 %, so it can only get
 *    smaller there (Full screen makes it bigger); a tall (9:16) or square one grows up to 160 %;
 *  - floating ("Preview" on): the window over the settings, as a width (% of the screen width); pinch,
 *    the corner grip and the S / M / L / XL buttons set it.
 *
 * Pure (no DOM besides the guarded localStorage reads), so it can be unit tested.
 */

export const DOCK_MIN = 45;
export const DOCK_MAX = 160;
/** The old fixed size (40 % of the screen height, 9:16 got 46 %). */
export const DOCK_DEFAULT = 100;
export const DOCK_PRESETS = { S: 60, M: 100, L: 145 } as const;
export type DockPreset = keyof typeof DOCK_PRESETS;

export const PIP_MIN = 36;
export const PIP_MAX = 100;
/** The old floating window: 58 % of the screen width. */
export const PIP_DEFAULT = 58;
export const PIP_PRESETS = { S: 42, M: 58, L: 78, XL: 100 } as const;
export type PipPreset = keyof typeof PIP_PRESETS;

const DOCK_KEY = 'cadence.ui.stageDockScale';
const PIP_KEY = 'cadence.ui.pipWidth';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const clampDock = (v: number) => (Number.isFinite(v) ? Math.round(clamp(v, DOCK_MIN, DOCK_MAX)) : DOCK_DEFAULT);
export const clampPip = (v: number) => (Number.isFinite(v) ? Math.round(clamp(v, PIP_MIN, PIP_MAX)) : PIP_DEFAULT);

/**
 * The CSS sizes of the docked preview for a scale: the most height it may take (dvh; a tall 9:16
 * video gets a little more, like the old 40 / 46 split) and the most width (a fraction of the row).
 */
export function dockVars(scale: number): { h: string; tall: string; w: string } {
  const k = clampDock(scale) / 100;
  return { h: `${+(40 * k).toFixed(2)}dvh`, tall: `${+Math.min(80, 46 * k).toFixed(2)}dvh`, w: String(+Math.min(1, k).toFixed(3)) };
}

/** The preset a size is closest to (the button that shows as picked). */
export function nearestPreset<K extends string>(presets: Record<K, number>, v: number): K {
  let best = Object.keys(presets)[0] as K;
  for (const k of Object.keys(presets) as K[]) if (Math.abs(presets[k] - v) < Math.abs(presets[best] - v)) best = k;
  return best;
}

/** Docked scale after dragging the handle `dyPx` down on a screen `screenH` px tall (100 % = 40 % of it). */
export function dockAfterDrag(startScale: number, dyPx: number, screenH: number): number {
  if (!(screenH > 0)) return clampDock(startScale);
  return clampDock(startScale + (dyPx / (0.4 * screenH)) * 100);
}

/** Floating width after a pinch from `startDist` to `dist` px apart. */
export function pipAfterPinch(startW: number, startDist: number, dist: number): number {
  if (!(startDist > 0)) return clampPip(startW);
  return clampPip(startW * (dist / startDist));
}

function load(key: string, def: number, fix: (v: number) => number): number {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? def : fix(Number(raw));
  } catch {
    return def;
  }
}
function save(key: string, v: number) {
  try {
    localStorage.setItem(key, String(v));
  } catch {
    /* private mode */
  }
}
export const loadDockH = () => load(DOCK_KEY, DOCK_DEFAULT, clampDock);
export const saveDockH = (v: number) => save(DOCK_KEY, clampDock(v));
export const loadPipW = () => load(PIP_KEY, PIP_DEFAULT, clampPip);
export const savePipW = (v: number) => save(PIP_KEY, clampPip(v));
