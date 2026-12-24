/**
 * Shared building blocks for Raindrops v2 and v3 (the simulated rain versions).
 *
 * Both versions run a small physics simulation (drops that stick, slide, merge and leave trails).
 * A simulation normally depends on the frame rate and on when it was started; here it does not:
 *
 *  - it runs in fixed steps of 1/30 s of "rain time" (video time x speed), from video time 0,
 *  - every random number comes from a seeded generator whose state is part of the simulation,
 *  - it works in a "virtual" frame whose size depends only on the aspect ratio (same area as
 *    1080 x 1920), never on the canvas size,
 *  - `RainTimeline` keeps a checkpoint every 2 s of rain time, so a seek backwards (scrubbing, the
 *    export after the preview) restores the nearest checkpoint and replays at most 60 steps.
 *
 * So the drop layout at a video time is the same in the preview, in the export, at 24 / 30 / 60 fps
 * and when frames are rendered out of order. Between two steps the drops are interpolated.
 */

export const STEP_HZ = 30;
export const STEP_DT = 1 / STEP_HZ;
/** Checkpoint spacing in steps (2 s). */
export const CKPT_EVERY = 60;
/** Virtual frame area (1080 x 1920): drop sizes are in these pixels at every resolution. */
export const VIRTUAL_AREA = 1080 * 1920;

export function virtualSize(width: number, height: number): [number, number] {
  const k = Math.sqrt((Math.max(1, width) * Math.max(1, height)) / VIRTUAL_AREA);
  return [Math.max(1, width) / k, Math.max(1, height) / k];
}

// ---- seeded random -------------------------------------------------------------------------------

/** mulberry32: tiny, fast, good enough for visuals; state is one uint32 (saved in checkpoints). */
export class Rng {
  s: number;
  constructor(seed: number) {
    this.s = (Math.imul((seed | 0) ^ 0x5bd1e995, 0x9e3779b1) ^ 0x85ebca6b) >>> 0;
  }
  next(): number {
    let t = (this.s = (this.s + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  /** [a, b) */
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
  /** (-1, 1) */
  signed(): number {
    return this.next() * 2 - 1;
  }
}

/** Stateless hash of (index, seed, channel) to [0, 1): used for the droplet stream. */
export function hash01(i: number, seed: number, ch: number): number {
  let h = Math.imul(i | 0, 0x27d4eb2d) ^ Math.imul((seed | 0) + 0x165667b1, 0x85ebca6b) ^ Math.imul(ch + 1, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

// ---- wipe grid -----------------------------------------------------------------------------------

/**
 * Where drops have run, and when: one cell per `cell` virtual px holds the last step a drop passed
 * over it (0 = never, stored halved in 16 bits = up to 72 minutes). Tiny droplets that appeared
 * before the last wipe of their cell are gone; v3's mist grows back from the last wipe.
 */
export class WipeGrid {
  readonly cols: number;
  readonly rows: number;
  readonly cell: number;
  readonly last: Uint16Array;
  constructor(vw: number, vh: number, cell = 8) {
    this.cell = cell;
    this.cols = Math.max(1, Math.ceil(vw / cell));
    this.rows = Math.max(1, Math.ceil(vh / cell));
    this.last = new Uint16Array(this.cols * this.rows);
  }
  reset(): void {
    this.last.fill(0);
  }
  /** Step of the last wipe at (x, y) in virtual px, -1 = never. */
  lastStepAt(x: number, y: number): number {
    const cx = Math.floor(x / this.cell);
    const cy = Math.floor(y / this.cell);
    if (cx < 0 || cy < 0 || cx >= this.cols || cy >= this.rows) return -1;
    const v = this.last[cy * this.cols + cx];
    return v === 0 ? -1 : (v - 1) * 2;
  }
  /** Marks every cell whose centre is within r of the segment (x0, y0) -> (x1, y1). */
  stamp(x0: number, y0: number, x1: number, y1: number, r: number, step: number): void {
    if (!(r > 0)) return;
    const c = this.cell;
    const v = Math.min(65535, (step >> 1) + 1);
    const minX = Math.max(0, Math.floor((Math.min(x0, x1) - r) / c));
    const maxX = Math.min(this.cols - 1, Math.floor((Math.max(x0, x1) + r) / c));
    const minY = Math.max(0, Math.floor((Math.min(y0, y1) - r) / c));
    const maxY = Math.min(this.rows - 1, Math.floor((Math.max(y0, y1) + r) / c));
    if (minX > maxX || minY > maxY) return;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const ll = dx * dx + dy * dy;
    const r2 = r * r;
    for (let cy = minY; cy <= maxY; cy++) {
      const py = (cy + 0.5) * c;
      for (let cx = minX; cx <= maxX; cx++) {
        const px = (cx + 0.5) * c;
        let t = ll > 1e-9 ? ((px - x0) * dx + (py - y0) * dy) / ll : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = x0 + dx * t - px;
        const ey = y0 + dy * t - py;
        if (ex * ex + ey * ey <= r2) this.last[cy * this.cols + cx] = v;
      }
    }
  }
}

// ---- deterministic timeline ------------------------------------------------------------------------

export interface SimCore {
  /** Steps taken since rain time 0. */
  step: number;
  reset(): void;
  advance(): void;
  save(): unknown;
  load(state: unknown): void;
}

/**
 * Runs a SimCore to any step, deterministically. Moving forward steps on; moving back (or far
 * ahead past a checkpoint) restores the nearest checkpoint at or before the target first.
 */
export class RainTimeline<C extends SimCore> {
  readonly core: C;
  private ckpts: Array<unknown | undefined> = [];
  /** Steps run in the last `seek` (for perf checks). */
  lastSteps = 0;
  constructor(core: C) {
    this.core = core;
    this.core.reset();
    this.ckpts[0] = this.core.save();
  }
  seek(target: number): C {
    const n = Math.max(0, Math.floor(target));
    const c = this.core;
    let ran = 0;
    if (n < c.step || Math.floor(n / CKPT_EVERY) > Math.floor(c.step / CKPT_EVERY) + 1) {
      // jump to the closest checkpoint at or before n (or keep going when we are already past it)
      let k = Math.floor(n / CKPT_EVERY);
      while (k > 0 && this.ckpts[k] === undefined) k--;
      if (n < c.step || k * CKPT_EVERY > c.step) {
        c.load(this.ckpts[k]);
      }
    }
    while (c.step < n) {
      c.advance();
      ran++;
      if (c.step % CKPT_EVERY === 0) {
        const k = c.step / CKPT_EVERY;
        if (this.ckpts[k] === undefined) this.ckpts[k] = c.save();
      }
    }
    this.lastSteps = ran;
    return c;
  }
  checkpointCount(): number {
    return this.ckpts.filter((x) => x !== undefined).length;
  }
}

/** Rain time (s) -> [step to seek to, fraction to interpolate from the step before]. */
export function stepAt(rainTimeSec: number): [number, number] {
  const s = Math.max(0, rainTimeSec) * STEP_HZ;
  const n = Math.floor(s);
  return [n + 1, s - n];
}

// ---- instance buffer -------------------------------------------------------------------------------

/** Per-instance floats: x, y (virtual px, y down), sx, sy (size), a, b (per-version extras). */
export const INST_FLOATS = 6;

/** A growable Float32Array reused every frame (no per-frame allocation once it has grown). */
export class InstanceList {
  data = new Float32Array(INST_FLOATS * 1024);
  count = 0;
  clear(): void {
    this.count = 0;
  }
  push(x: number, y: number, sx: number, sy: number, a: number, b: number): void {
    let o = this.count * INST_FLOATS;
    if (o + INST_FLOATS > this.data.length) {
      const d = new Float32Array(this.data.length * 2);
      d.set(this.data);
      this.data = d;
      o = this.count * INST_FLOATS;
    }
    const d = this.data;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = sx;
    d[o + 3] = sy;
    d[o + 4] = a;
    d[o + 5] = b;
    this.count++;
  }
}

/** Keeps one simulation per settings key (a couple at most: e.g. two projects open). */
export class SimCache<T> {
  private map = new Map<string, T>();
  constructor(private max = 2) {}
  get(key: string, make: () => T): T {
    let v = this.map.get(key);
    if (v !== undefined) {
      this.map.delete(key);
      this.map.set(key, v);
      return v;
    }
    v = make();
    this.map.set(key, v);
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value as string);
    return v;
  }
  clear(): void {
    this.map.clear();
  }
}
