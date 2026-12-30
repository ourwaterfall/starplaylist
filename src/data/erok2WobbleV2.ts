/**
 * "sir.erok v2" wobble movement v2 (the whole-frame camera, default): a gentle wobble of the whole
 * picture derived from the measured loop of the reference clip (data/erok2CameraV2.ts).
 *
 * The measured loop was a full handheld swing: it zoomed OUT to 87 % of the layout and back, rolled
 * -4.3..0 deg and swung the disc centre up to +114 px across and -89 px up. Applied to the app's
 * layout that read as "the video keeps zooming out and sits in the wrong place": the whole picture
 * shrank about the disc on the right, so the text on the left was pushed up to 126 px right and 74 px
 * up, and on average the frame sat 52 px right / 14 px down of where the layout puts it.
 *
 * Wobble movement v2 keeps the clip's 3.000 s rhythm (180 frames at 60 fps) but tames it:
 *  - a mean is taken out of the loop first (scale, roll and the frame centre's offset), so the move
 *    turns and sways ABOUT THE FRAME CENTRE and the layout stays where it is (mean offset 0);
 *  - the zoom keeps 50 % of the measured swing, the roll and the sway all of it (2026-12-30: the
 *    first, gentler cut at 30 % zoom / 50 % roll / 50 % pan read as "not strong enough"):
 *    zoom 0.961..1.035 (never more than 3.9 % smaller than the layout, 3.5 % larger),
 *    roll -2.16..+2.30 deg, frame-centre sway -55..+64 px across and -65..+27 px down;
 *  - the loop is rotated to start at the frame closest to rest (phase 0 = measured frame 99), and the
 *    renderer eases into it over 0.8 s, so nothing jumps at the loop's start.
 * Offsets (dx, dy) are the FRAME CENTRE's displacement on the 1440 x 1080 stage, in stage px.
 */
import { EROK2_CAM_V2_DX, EROK2_CAM_V2_DY, EROK2_CAM_V2_ROT_DEG, EROK2_CAM_V2_SCALE } from './erok2CameraV2';

/** Stage point the wobble turns and pans about: the frame centre of the landscape stage (1440 x 1080). */
export const EROK2_WOBBLE_V2_PIVOT_X = 720;
export const EROK2_WOBBLE_V2_PIVOT_Y = 540;
/** Share of the measured loop kept by wobble movement v2 (zoom, roll, pan): the full measured roll and sway, half the zoom. */
export const EROK2_WOBBLE_V2_ZOOM = 0.6;
export const EROK2_WOBBLE_V2_ROLL = 1;
export const EROK2_WOBBLE_V2_PAN = 1;
/** Seconds the wobble takes to ease in from the rest layout at the start of the loop (loop time). */
export const EROK2_WOBBLE_V2_EASE_SEC = 0.8;
/** Measured frame the loop now starts at: the one closest to rest (measured frame 99 = 1.650 s). */
export const EROK2_WOBBLE_V2_START_FRAME = 99;

/** Disc centre of the landscape stage the measured tables were solved about (data/erok2CameraV2.ts). */
const MEASURED_PIVOT_X = 1146.5;
const MEASURED_PIVOT_Y = 541.4;
const N = EROK2_CAM_V2_SCALE.length;
const mean = (a: number[]) => a.reduce((p, c) => p + c, 0) / Math.max(1, a.length);

// measured poses re-expressed about the frame centre: p' = C + s R (p - C) + t
const frameT = EROK2_CAM_V2_SCALE.map((s, i) => {
  const r = (EROK2_CAM_V2_ROT_DEG[i] * Math.PI) / 180;
  const c = Math.cos(r);
  const sn = Math.sin(r);
  const vx = EROK2_WOBBLE_V2_PIVOT_X - MEASURED_PIVOT_X;
  const vy = EROK2_WOBBLE_V2_PIVOT_Y - MEASURED_PIVOT_Y;
  return {
    s,
    r: EROK2_CAM_V2_ROT_DEG[i],
    x: EROK2_CAM_V2_DX[i] + (s * c - 1) * vx - s * sn * vy,
    y: EROK2_CAM_V2_DY[i] + s * sn * vx + (s * c - 1) * vy,
  };
});
const mS = mean([...EROK2_CAM_V2_SCALE]);
const mR = mean([...EROK2_CAM_V2_ROT_DEG]);
const mX = mean(frameT.map((v) => v.x));
const mY = mean(frameT.map((v) => v.y));

// tame it: mean removed, then the kept share of each term
const soft = frameT.map((v) => ({
  s: 1 + (v.s / mS - 1) * EROK2_WOBBLE_V2_ZOOM,
  r: (v.r - mR) * EROK2_WOBBLE_V2_ROLL,
  x: (v.x - mX) * EROK2_WOBBLE_V2_PAN,
  y: (v.y - mY) * EROK2_WOBBLE_V2_PAN,
}));

const wrap = (i: number) => ((i % N) + N) % N;
const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;
/** Frame k of the wobble loop (k = 0 at EROK2_WOBBLE_V2_START_FRAME). */
const at = (k: number) => soft[wrap(EROK2_WOBBLE_V2_START_FRAME + k)];

/** Zoom vs the layout (1 = layout), 180 frames: 0.9614 .. 1.0354, mean 1.0000. */
export const EROK2_WOBBLE_V2_SCALE: readonly number[] = Array.from({ length: N }, (_, k) => round(at(k).s, 4));
/** Roll, degrees clockwise (0 = level), 180 frames: -2.163 .. +2.303, mean 0.000. */
export const EROK2_WOBBLE_V2_ROT_DEG: readonly number[] = Array.from({ length: N }, (_, k) => round(at(k).r, 3));
/** Frame centre's offset across, stage px at 1440 x 1080, 180 frames: -55.1 .. +64.1, mean 0. */
export const EROK2_WOBBLE_V2_DX: readonly number[] = Array.from({ length: N }, (_, k) => round(at(k).x, 1));
/** Frame centre's offset down, stage px at 1440 x 1080, 180 frames: -64.8 .. +26.6, mean 0. */
export const EROK2_WOBBLE_V2_DY: readonly number[] = Array.from({ length: N }, (_, k) => round(at(k).y, 1));
