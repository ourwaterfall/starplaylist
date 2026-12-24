/**
 * rain lyrics v1 cloud + "Fractal warp" (pure, DOM-free, unit-tested).
 *
 * The cloud is a small tileable fbm field (96 x 54 values). With the warp on, every frame fills a small
 * RGBA grid (about W / 8 pixels wide: 160 x 90 at 1280 x 720) by sampling that field through a domain
 * warp: the sample point is pushed by two octaves of smooth value noise that drift slowly in time
 * (fbm domain warping, q = fbm(p + t * speed), colour = cloud(p + strength * q)). The renderer copies
 * the grid to the frame with one bilinear drawImage. The reference's clouds do not travel: they sway
 * and fold (frame-to-frame shift ~0 px on average, +-1.2 px per 0.2 s at 640 px wide, veined lumps),
 * which is what a slow domain warp looks like.
 *
 * The reference's cloud also EVOLVES fast (After Effects fractal-noise style): two frames 0.2 s apart
 * correlate only 0.36 and 0.5 s apart ~0, the mean brightness swinging 173..212, while the average
 * shift stays ~0. That is done with "evolution": EVOLVE_SLICES independent fields, the cloud blending
 * from one to the next (~3 a second at 100 % speed) with the blend normalised so the contrast does not
 * dip between slices.
 *
 * Cost: per grid pixel 4 value-noise lookups (a 64 x 64 table, no hashing) and one bilinear field
 * sample: ~14 k pixels a frame at 720p, a few ms on a budget phone; identical in preview and export
 * because it is a pure function of the lyric clock.
 */
import { hash3 } from './textSpriteCache';

export const CLOUD_FW = 96;
export const CLOUD_FH = 54;

/** Tileable fbm cloud field, values normalised to 0..1 (billowy lumps, a little detail on top). */
export function rainCloudField(seed: number): Float32Array {
  const w = CLOUD_FW;
  const h = CLOUD_FH;
  const val = new Float32Array(w * h);
  const lattice = (gx: number, gy: number, o: number) => hash3(seed + o * 977, gx, gy);
  const noise = (x: number, y: number, o: number, period: number) => {
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    const fx = x - gx;
    const fy = y - gy;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const m = (v: number) => ((v % period) + period) % period;
    const a = lattice(m(gx), m(gy), o);
    const b = lattice(m(gx + 1), m(gy), o);
    const cc = lattice(m(gx), m(gy + 1), o);
    const d = lattice(m(gx + 1), m(gy + 1), o);
    return a + (b - a) * sx + (cc - a) * sy + (a - b - cc + d) * sx * sy;
  };
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = 0;
      let amp = 0.62;
      let f = 3;
      for (let o = 0; o < 3; o++) {
        v += amp * noise((x / w) * f, (y / h) * f, o, f);
        amp *= 0.45;
        f *= 2;
      }
      val[y * w + x] = v;
    }
  let mn = Infinity;
  let mx = -Infinity;
  for (let i = 0; i < val.length; i++) {
    mn = Math.min(mn, val[i]);
    mx = Math.max(mx, val[i]);
  }
  for (let i = 0; i < val.length; i++) val[i] = (val[i] - mn) / Math.max(1e-6, mx - mn);
  return val;
}

/** Independent cloud fields the evolution blends through (a loop of EVOLVE_SLICES / rate seconds). */
export const EVOLVE_SLICES = 12;
/** Fields per second at 100 % warp speed (reference: decorrelates in ~0.4 s). */
export const EVOLVE_RATE = 3;

/** The evolution slices (slice 0 is the still cloud used when the warp is off). */
export function rainCloudFields(seed: number): Float32Array[] {
  const out: Float32Array[] = [];
  for (let k = 0; k < EVOLVE_SLICES; k++) out.push(rainCloudField(seed + k * 7919));
  return out;
}

/** Blend of two independent 0..1 fields with weight u, its spread kept (no contrast dip mid-blend). */
export function evolveBlend(a: number, b: number, u: number): number {
  const w0 = 1 - u;
  const v = (a - 0.5) * w0 + (b - 0.5) * u;
  return 0.5 + v / Math.sqrt(w0 * w0 + u * u);
}

const NT = 64;
/** A 64 x 64 table of seeded values for the warp's value noise (wraps). */
export function rainWarpTable(seed: number): Float32Array {
  const t = new Float32Array(NT * NT);
  for (let y = 0; y < NT; y++) for (let x = 0; x < NT; x++) t[y * NT + x] = hash3(seed + 4242, x, y);
  return t;
}

/** Smooth value noise 0..1 from the table (smoothstep blend; continuous everywhere). */
export function tableNoise(tab: Float32Array, x: number, y: number): number {
  const gx = Math.floor(x);
  const gy = Math.floor(y);
  const fx = x - gx;
  const fy = y - gy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const x0 = gx & (NT - 1);
  const y0 = gy & (NT - 1);
  const x1 = (x0 + 1) & (NT - 1);
  const y1 = (y0 + 1) & (NT - 1);
  const a = tab[y0 * NT + x0];
  const b = tab[y0 * NT + x1];
  const c = tab[y1 * NT + x0];
  const d = tab[y1 * NT + x1];
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/** Bilinear sample of the tileable field at (u, v) in field cells (wraps). */
export function sampleField(f: Float32Array, u: number, v: number): number {
  const w = CLOUD_FW;
  const h = CLOUD_FH;
  const gx = Math.floor(u);
  const gy = Math.floor(v);
  const fx = u - gx;
  const fy = v - gy;
  const x0 = ((gx % w) + w) % w;
  const y0 = ((gy % h) + h) % h;
  const x1 = x0 + 1 === w ? 0 : x0 + 1;
  const y1 = y0 + 1 === h ? 0 : y0 + 1;
  const a = f[y0 * w + x0];
  const b = f[y0 * w + x1];
  const c = f[y1 * w + x0];
  const d = f[y1 * w + x1];
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

export interface CloudWarpParams {
  /** Frame size, px. */
  W: number;
  H: number;
  /** Lyric clock, s. */
  t: number;
  /** cloudScale %, cloudDrift %, cloudContrast %. */
  cloudScale: number;
  cloudDrift: number;
  cloudContrast: number;
  /** warp on, strength %, speed %, scale %. */
  warpOn: boolean;
  warpStrength: number;
  warpSpeed: number;
  warpScale: number;
  lo: [number, number, number];
  hi: [number, number, number];
}

/** Grid size for a frame: ~W / 8 wide (96..200), the frame's aspect. */
export function cloudGridSize(W: number, H: number): { gw: number; gh: number } {
  const long = Math.max(96, Math.min(200, Math.round(Math.max(W, H) / 8)));
  return W >= H ? { gw: long, gh: Math.max(16, Math.round((long * H) / W)) } : { gw: Math.max(16, Math.round((long * W) / H)), gh: long };
}

/** Warp displacement (field cells) at a field point and time: two octaves, x and y from offset noise. */
export function warpOffset(tab: Float32Array, fu: number, fv: number, t: number, p: Pick<CloudWarpParams, 'warpStrength' | 'warpSpeed' | 'warpScale'>): [number, number] {
  const sc = 1 / (12 * (p.warpScale / 100));
  const sp = 0.11 * (p.warpSpeed / 100) * t;
  const amp = 7 * (p.warpStrength / 100);
  const x = fu * sc;
  const y = fv * sc;
  const qx = tableNoise(tab, x + sp, y) * 0.65 + tableNoise(tab, x * 2.03 + 17.1, y * 2.03 - sp * 1.3) * 0.35;
  const qy = tableNoise(tab, x + 5.2, y + 1.3 - sp) * 0.65 + tableNoise(tab, x * 2.03 - 9.4, y * 2.03 + 31.7 + sp * 1.3) * 0.35;
  return [(qx - 0.5) * 2 * amp, (qy - 0.5) * 2 * amp];
}

/**
 * Fills `out` (RGBA, gw x gh) with the cloud at time t: field sampled through the warp (or straight,
 * when the warp is off), drift as a continuous offset (no whole-pixel steps), contrast, colours.
 */
export function fillCloudGrid(out: Uint8ClampedArray, gw: number, gh: number, fields: Float32Array | Float32Array[], tab: Float32Array, p: CloudWarpParams): void {
  const list = Array.isArray(fields) ? fields : [fields];
  const tw = Math.max(16, p.W * (p.cloudScale / 100));
  const th = tw * (CLOUD_FH / CLOUD_FW);
  // field cells per grid pixel
  const ku = ((p.W / gw) / tw) * CLOUD_FW;
  const kv = ((p.H / gh) / th) * CLOUD_FH;
  const dsp = (p.cloudDrift / 100) * 0.018;
  const du = ((p.t * dsp * p.W) / tw) * CLOUD_FW;
  const dv = ((p.t * dsp * 0.6 * p.H + Math.sin(p.t * 0.21) * 0.04 * p.H) / th) * CLOUD_FH;
  const k = p.cloudContrast / 100;
  const [lr, lg, lb] = p.lo;
  const dr = p.hi[0] - lr;
  const dg = p.hi[1] - lg;
  const db = p.hi[2] - lb;
  const warp = p.warpOn && p.warpStrength > 0;
  // evolution: which two slices, and how far between them (smoothstep: no kink at a slice)
  const z = p.warpOn && list.length > 1 ? Math.max(0, p.t) * EVOLVE_RATE * (p.warpSpeed / 100) : 0;
  const zi = Math.floor(z);
  const zf = z - zi;
  const zu = zf * zf * (3 - 2 * zf);
  const fa = list[zi % list.length];
  const fb = list[(zi + 1) % list.length];
  const blend = zu > 1e-6 && fa !== fb;
  let i = 0;
  for (let y = 0; y < gh; y++) {
    const fv0 = (y + 0.5) * kv + dv;
    for (let x = 0; x < gw; x++) {
      let fu = (x + 0.5) * ku + du;
      let fv = fv0;
      if (warp) {
        const [ox, oy] = warpOffset(tab, (x + 0.5) * ku, (y + 0.5) * kv, p.t, p);
        fu += ox;
        fv += oy;
      }
      let u = blend ? evolveBlend(sampleField(fa, fu, fv), sampleField(fb, fu, fv), zu) : sampleField(fa, fu, fv);
      u = 0.5 + (u - 0.5) * k;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      out[i] = lr + dr * u;
      out[i + 1] = lg + dg * u;
      out[i + 2] = lb + db * u;
      out[i + 3] = 255;
      i += 4;
    }
  }
}
