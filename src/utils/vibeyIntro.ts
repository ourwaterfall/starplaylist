/**
 * vibey v1 intro animations: pure (DOM-free, unit-tested). Before the first lyric word the frame is
 * the paper colour and a symbol (or several) plays in, then the main symbol grows until it covers
 * the whole frame in the dark colour, and the first word cuts in (reference: a black star growing and
 * turning, 1000033422).
 *
 * Every animation is a pure function of the time since the intro started, so the preview and the
 * export draw the same frame for the same time. All of them end the same way: the main symbol is
 * zoomed into its covering point (the centre of the largest circle inside it, vibeySymbolGeo) until
 * that circle holds the whole frame, so even a thin crescent or a ring covers the frame cleanly.
 */
import { vibeySymbol, vibeySymbolGeo, VIBEY_DEFAULT_SYMBOL, VIBEY_SYMBOL_IDS } from './vibeySymbols';
import { vibeyHash, vibeyStarAt, type VibeyIntroAnim, type VibeyIntroMix } from './vibeyV1Style';

export { VIBEY_INTRO_ANIMS, VIBEY_INTRO_ANIM_IDS, type VibeyIntroAnim, type VibeyIntroMix } from './vibeyV1Style';


/** Which colour an item is painted in. */
export type VibeyIntroInk = 'ink' | 'paper' | 'accentA' | 'accentB';

export interface VibeyIntroItem {
  sym: string;
  /** Where the symbol's unit-box origin lands (px), its rotation (rad) and size (px per unit). */
  x: number;
  y: number;
  rot: number;
  scale: number;
  sx: number;
  sy: number;
  alpha: number;
  ink: VibeyIntroInk;
  /** Blur radius (px), 0 = sharp. */
  blur: number;
  /** "Draw on": the share of the outline traced (0..1) and how solid the fill is (0..1). */
  trace?: number;
  fill?: number;
}

export interface VibeyIntroFrame {
  /** The main symbol holds the whole frame: paint the frame in its colour. */
  covered: boolean;
  /** Back to front. */
  items: VibeyIntroItem[];
}

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (x: number) => {
  const u = clamp01(x);
  return u * u * (3 - 2 * u);
};
const easeOutCubic = (x: number) => 1 - Math.pow(1 - clamp01(x), 3);
const easeInOut = (x: number) => {
  const u = clamp01(x);
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
};
/** Overshoots ~10 % and settles. */
export function vibeyEaseOutBack(x: number, k = 1.70158): number {
  const u = clamp01(x) - 1;
  return 1 + (k + 1) * u * u * u + k * u * u;
}
/** A spring: overshoots and wobbles in, exactly 1 at x = 1. */
export function vibeyEaseElastic(x: number): number {
  const u = clamp01(x);
  if (u === 0 || u === 1) return u;
  return Math.pow(2, -9 * u) * Math.sin((u * 6.5 - 0.75) * ((2 * Math.PI) / 3)) + 1 - Math.pow(2, -9) * Math.sin((6.5 - 0.75) * ((2 * Math.PI) / 3)) * u;
}
/** Ball bounce (three hops, settling at 1). */
export function vibeyEaseBounce(x: number): number {
  const u = clamp01(x);
  const n = 7.5625;
  const d = 2.75;
  if (u < 1 / d) return n * u * u;
  if (u < 2 / d) {
    const v = u - 1.5 / d;
    return n * v * v + 0.75;
  }
  if (u < 2.5 / d) {
    const v = u - 2.25 / d;
    return n * v * v + 0.9375;
  }
  const v = u - 2.625 / d;
  return n * v * v + 0.984375;
}

/** The symbols to use (known ids only, at least the reference star). */
export function vibeyIntroSymbolList(ids: readonly string[] | undefined): string[] {
  const out = (Array.isArray(ids) ? ids : []).filter((id) => VIBEY_SYMBOL_IDS.includes(id));
  return out.length ? Array.from(new Set(out)) : [VIBEY_DEFAULT_SYMBOL];
}

export interface VibeyIntroOpts {
  anim: string;
  symbols: readonly string[];
  mix: VibeyIntroMix;
  seed: number;
  /** Presented size of the symbol before it zooms, % (100 = 18 % of the short side). */
  size: number;
}

/**
 * The intro at `t` seconds since it started, `dur` seconds long, in a W x H frame.
 */
export function vibeyIntroFrame(o: VibeyIntroOpts, t: number, dur: number, W: number, H: number): VibeyIntroFrame {
  const list = vibeyIntroSymbolList(o.symbols);
  const mainSym = o.mix === 'random' ? list[Math.floor(vibeyHash(o.seed, 901) * list.length) % list.length] : list[0];
  const copySym = (k: number) => (list.length === 1 ? mainSym : o.mix === 'random' ? list[Math.floor(vibeyHash(o.seed, 907, k) * list.length) % list.length] : list[k % list.length]);
  const D = Math.max(0.05, dur);
  const u = clamp01(t / D);
  const cx = W / 2;
  const cy = H / 2;
  const S = Math.min(W, H);
  const halfDiag = Math.hypot(W, H) / 2;
  const s0 = 0.18 * S * (Math.max(20, o.size) / 100);
  const geoOf = (id: string) => vibeySymbolGeo(vibeySymbol(id));
  const mg = geoOf(mainSym);
  /** Scale where the covering circle holds the frame. */
  const sCover = halfDiag / mg.inR;
  /** Zoom phases end past covering so the frame is solid a little before the first word (reference: ~95 %). */
  const sEnd = sCover * 1.5;
  /** Straight growth (a power of time) ends just past covering. */
  const sEndP = sCover * 1.06;

  /**
   * An item centred on (px, py): small, the symbol's visual middle sits there; as it grows past the
   * frame, its covering point slides to that spot instead (smoothly, by its size).
   */
  const place = (sym: string, px: number, py: number, scale: number, rot: number, extra: Partial<VibeyIntroItem> = {}): VibeyIntroItem => {
    const g = sym === mainSym ? mg : geoOf(sym);
    const sx = extra.sx ?? 1;
    const sy = extra.sy ?? 1;
    const k = smooth((scale * g.inR) / S / 0.5 - 0.3);
    const ax = g.ax * scale * sx * k;
    const ay = g.ay * scale * sy * k;
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    return { sym, x: px - (ax * c - ay * s), y: py - (ax * s + ay * c), rot, scale, sx, sy, alpha: 1, ink: 'ink', blur: 0, ...extra };
  };
  /** Geometric zoom from `from` (px / unit) to past covering, v 0..1 accelerating. */
  const zoom = (v: number, from: number) => from * Math.pow(sEnd / Math.max(1e-3, from), Math.pow(clamp01(v), 1.7));
  const items: VibeyIntroItem[] = [];
  let main: VibeyIntroItem | null = null;

  switch (o.anim as VibeyIntroAnim) {
    case 'zoomStar': {
      // red reference (1000032824): the upright symbol sits at ~13.5 % of the short side, then grows
      // geometrically, slowly at first (1.1x, 1.4x a frame) and covers the frame at 80 % of the intro
      const from = 0.75 * s0;
      // log-size measured per frame: 0.04, 0.14, 0.27, 0.39, 0.50, 0.60 of the way at 1/11 .. 6/11
      const v = clamp01(u / 0.8);
      main = place(mainSym, cx, cy, from * Math.pow((sCover * 1.08) / Math.max(1e-3, from), Math.pow(v, 1.15)), 0);
      if (u >= 0.8) return { covered: true, items: [main] };
      break;
    }
    case 'grow': {
      main = place(mainSym, cx, cy, sEndP * Math.pow(u, 1.45), 0);
      break;
    }
    case 'pop': {
      const P = 0.42;
      const sc = u < 0.28 ? s0 * Math.max(0, vibeyEaseOutBack(u / 0.28, 2.4)) : u < P ? s0 * (1 + 0.035 * Math.sin(((u - 0.28) / (P - 0.28)) * Math.PI)) : zoom((u - P) / (1 - P), s0);
      main = place(mainSym, cx, cy, sc, 0);
      break;
    }
    case 'spin': {
      const turns = 2.25 * (1 - Math.pow(1 - u, 2.2));
      main = place(mainSym, cx, cy, sEndP * Math.pow(u, 1.5), turns * 2 * Math.PI);
      break;
    }
    case 'drop': {
      const P = 0.55;
      if (u < P) {
        const b = vibeyEaseBounce(u / P);
        const yTop = -s0 * 1.4;
        const y = yTop + (cy - yTop) * b;
        // squash on each landing (b close to 1 while moving fast)
        const hit = Math.max(0, 1 - Math.abs(1 - b) / 0.05) * (1 - (u / P) * 0.7);
        main = place(mainSym, cx, y + s0 * 0.1 * hit, s0, 0, { sx: 1 + 0.16 * hit, sy: 1 - 0.2 * hit });
      } else main = place(mainSym, cx, cy, zoom((u - P) / (1 - P), s0), 0);
      break;
    }
    case 'heartbeat': {
      const P = 0.56;
      if (u < P) {
        const beats = [0.12, 0.2, 0.36, 0.44];
        let pulse = 0;
        for (const b of beats) pulse += 0.26 * Math.exp(-Math.pow((u - b) / 0.028, 2));
        main = place(mainSym, cx, cy, s0 * smooth(u / 0.07) * (0.9 + pulse), 0);
      } else main = place(mainSym, cx, cy, zoom((u - P) / (1 - P), s0 * 0.9), 0);
      break;
    }
    case 'swirl': {
      const P = 0.5;
      const e = easeOutCubic(u / P);
      const ang = -Math.PI / 2 + 2.6 * Math.PI * (1 - e);
      const R = 0.9 * halfDiag * (1 - e);
      const sc = u < P ? s0 * (0.35 + 0.65 * e) : zoom((u - P) / (1 - P), s0);
      main = place(mainSym, cx + Math.cos(ang) * R, cy + Math.sin(ang) * R, sc, -(1 - e) * 2 * Math.PI);
      break;
    }
    case 'flip': {
      const P = 0.5;
      if (u < P) {
        const e = easeInOut(u / P);
        // two full turns around the vertical axis: the width follows cos, a hair never zero
        const c = Math.cos(e * 4 * Math.PI);
        main = place(mainSym, cx, cy, s0 * (0.55 + 0.45 * smooth(u / P)), 0, { sx: Math.sign(c || 1) * Math.max(0.04, Math.abs(c)) });
      } else main = place(mainSym, cx, cy, zoom((u - P) / (1 - P), s0), 0);
      break;
    }
    case 'burst': {
      const N = 10;
      const e = easeOutCubic(u / 0.62);
      const fade = 1 - smooth((u - 0.3) / 0.32);
      if (fade > 0.001) {
        for (let k = 0; k < N; k++) {
          const a = (k * 2 * Math.PI) / N + vibeyHash(o.seed, 31, k) * 0.4;
          const R = (0.25 + 0.95 * e) * 0.5 * halfDiag * (0.8 + 0.4 * vibeyHash(o.seed, 37, k));
          items.push(place(copySym(k + 1), cx + Math.cos(a) * R * e, cy + Math.sin(a) * R * e, s0 * 0.34 * (1 - 0.3 * e), a + e * 2, { alpha: fade }));
        }
      }
      const P = 0.42;
      const sc = u < P ? s0 * Math.max(0, vibeyEaseOutBack(u / P, 1.6)) : zoom((u - P) / (1 - P), s0);
      main = place(mainSym, cx, cy, sc, 0);
      break;
    }
    case 'rain': {
      const N = 22;
      const fall = u / 0.75;
      for (let k = 0; k < N; k++) {
        const h1 = vibeyHash(o.seed, 51, k);
        const h2 = vibeyHash(o.seed, 53, k);
        const h3 = vibeyHash(o.seed, 57, k);
        const size = s0 * (0.18 + 0.22 * h2);
        const y = -size * 1.5 + (H + size * 3) * (fall * (0.75 + 0.6 * h3) - h1 * 0.55);
        if (y < -size * 1.5 || y > H + size * 1.5) continue;
        items.push(place(copySym(k + 1), W * (0.04 + 0.92 * ((k + 0.5 * h1) / N)), y, size, (h3 - 0.5) * 1.2 + fall * (h2 - 0.5) * 3, {}));
      }
      const P = 0.38;
      if (u >= P) main = place(mainSym, cx, cy, sEndP * Math.pow((u - P) / (1 - P), 1.5), 0);
      break;
    }
    case 'tunnel': {
      // copies emerge from the centre one after another, each bigger by `step`, colours alternating;
      // the first (dark) one ends up holding the frame
      const step = Math.log(1.9);
      const tiny = Math.log(0.02 * S);
      const lead = tiny + (Math.log(sEnd) - tiny) * u;
      const n = Math.min(30, Math.floor((lead - tiny) / step));
      // biggest (the lead, dark) first, then each smaller one on top
      for (let k = 0; k <= n; k++) {
        const sc = Math.exp(lead - k * step);
        // the newest (smallest) copy fades in as it emerges
        const a = k === n && k > 0 ? smooth((lead - tiny) / step - n) : 1;
        items.push(place(k === 0 ? mainSym : copySym(k), cx, cy, sc, k * 0.22 + u * 0.6, { ink: k % 2 === 0 ? 'ink' : 'paper', alpha: a }));
      }
      main = items[0] ?? null;
      return { covered: Boolean(main && coversFrame(main, mg, W, H)), items };
    }
    case 'orbit': {
      const N = 5;
      const P = 0.5;
      if (u < P) {
        const e = smooth(u / P);
        const R = 0.32 * S * (1 - e);
        for (let k = 0; k < N; k++) {
          const a = -Math.PI / 2 + (k * 2 * Math.PI) / N + u * 3.2 * Math.PI;
          items.push(place(k === 0 ? mainSym : copySym(k), cx + Math.cos(a) * R, cy + Math.sin(a) * R, s0 * (0.3 + 0.25 * e) * smooth(u / 0.08), a * (1 - e)));
        }
      } else main = place(mainSym, cx, cy, zoom((u - P) / (1 - P), s0 * 0.55), 0);
      break;
    }
    case 'kaleido': {
      const N = 6;
      const fade = 1 - smooth((u - 0.55) / 0.3);
      if (fade > 0.001) {
        for (let k = 0; k < N; k++) {
          const a = (k * 2 * Math.PI) / N + u * 1.4 * Math.PI;
          const R = 0.28 * S * (0.4 + 1.2 * u);
          items.push(place(copySym(k + 1), cx + Math.cos(a) * R, cy + Math.sin(a) * R, s0 * (0.25 + 0.35 * smooth(u / 0.5)), a + Math.PI / 2, { alpha: fade }));
        }
      }
      main = place(mainSym, cx, cy, sEndP * Math.pow(u, 2.2), -u * 1.4 * Math.PI);
      break;
    }
    case 'glitch': {
      const P = 0.45;
      const sc = u < P ? s0 * smooth(u / 0.06) : zoom((u - P) / (1 - P), s0);
      const f = Math.floor(t * 30 + 1e-6);
      const burst = vibeyHash(o.seed, 71, f) < 0.55 ? 1 : 0.25;
      const amp = 0.05 * S * (1 - smooth((u - 0.2) / 0.75)) * burst;
      const jx = (vibeyHash(o.seed, 73, f) - 0.5) * 2 * amp;
      const jy = (vibeyHash(o.seed, 79, f) - 0.5) * 0.6 * amp;
      if (amp > 0.5 && sc > 0.5) {
        items.push(place(mainSym, cx - amp * 0.9 + jx, cy + jy, sc, 0, { ink: 'accentA', alpha: 0.9 }));
        items.push(place(mainSym, cx + amp * 0.9 - jx, cy - jy, sc, 0, { ink: 'accentB', alpha: 0.9 }));
      }
      main = place(mainSym, cx + jx * 0.3, cy, sc, 0, { sx: 1 + (burst === 1 ? 0.06 : 0) * (amp / (0.05 * S + 1e-6)) });
      break;
    }
    case 'flicker': {
      const P = 0.45;
      const f = Math.floor(t * 30 + 1e-6);
      // off at first, then on more and more often, then steady
      const pOn = smooth((u - 0.04) / 0.33);
      const on = u >= 0.38 || vibeyHash(o.seed, 83, f) < pOn;
      const sc = u < P ? s0 : zoom((u - P) / (1 - P), s0);
      main = place(mainSym, cx, cy, sc, 0, { alpha: on ? 1 : 0.08 });
      break;
    }
    case 'elastic': {
      const P = 0.5;
      const sc = u < P ? s0 * Math.max(0, vibeyEaseElastic(u / P)) : zoom((u - P) / (1 - P), s0);
      main = place(mainSym, cx, cy, sc, 0);
      break;
    }
    case 'squash': {
      const P = 0.56;
      if (u < P) {
        // pops up from below, then two hops; stretched in the air, squashed on landing
        const w = (u / P) * 2.2;
        const hop = Math.abs(Math.sin(Math.PI * w)) * (1 - 0.45 * (w / 2.2));
        const land = Math.max(0, 1 - Math.abs(Math.sin(Math.PI * w)) / 0.22) * (w > 0.15 ? 1 : 0);
        const sy = 1 + 0.18 * hop - 0.24 * land;
        const sx = 1 / Math.max(0.5, sy);
        const base = cy + s0 * 0.9;
        main = place(mainSym, cx, base - s0 * 0.9 * sy - 0.32 * S * hop, s0 * smooth(w / 0.15 + 0.2), 0, { sx, sy });
      } else main = place(mainSym, cx, cy, zoom((u - P) / (1 - P), s0), 0);
      break;
    }
    case 'focus': {
      const P = 0.45;
      const e = smooth(u / 0.4);
      const sc = u < P ? s0 * (1.35 - 0.35 * e) : zoom((u - P) / (1 - P), s0);
      main = place(mainSym, cx, cy, sc, 0, { alpha: Math.min(1, 0.1 + e), blur: (1 - e) * 0.06 * S });
      break;
    }
    case 'slide': {
      const P = 0.42;
      const e = easeOutCubic(u / 0.36);
      const x = -s0 * 1.3 + (cx + s0 * 1.3) * e;
      const tilt = (1 - e) * -0.6 + Math.sin(e * Math.PI) * 0.08;
      main = u < P ? place(mainSym, x, cy, s0, tilt) : place(mainSym, cx, cy, zoom((u - P) / (1 - P), s0), 0);
      break;
    }
    case 'draw': {
      const P = 0.5;
      const trace = clamp01(u / 0.38);
      const fill = smooth((u - 0.32) / 0.14);
      main = u < P ? place(mainSym, cx, cy, s0 * 1.15, 0, { trace, fill }) : place(mainSym, cx, cy, zoom((u - P) / (1 - P), s0 * 1.15), 0);
      break;
    }
    default: {
      // reference: the measured star growth and turn (vibeyStarAt), scaled for the symbol so it covers
      // at the same moment; the star itself is drawn exactly as before
      const st = vibeyStarAt(t, D, W, H);
      const scale = st.r * (0.5 / mg.inR);
      const rot = mainSym === 'star5' ? st.rot + Math.PI / 2 : st.rot + (9 * Math.PI) / 180;
      if (mainSym === 'star5') {
        main = { sym: mainSym, x: cx, y: cy, rot, scale, sx: 1, sy: 1, alpha: 1, ink: 'ink', blur: 0 };
        return { covered: st.covered, items: st.r > 0.2 ? [main] : [] };
      }
      main = place(mainSym, cx, cy, scale, rot);
      if (st.covered) return { covered: true, items: [main] };
      break;
    }
  }
  if (main && main.scale > 0.05) items.push(main);
  return { covered: Boolean(main && coversFrame(main, mg, W, H)), items };
}

/** Does the item's covering circle hold the whole frame (solid, not squashed, not see-through)? */
export function coversFrame(it: VibeyIntroItem, g: { ax: number; ay: number; inR: number }, W: number, H: number): boolean {
  if (it.alpha < 0.999 || it.blur > 0.5 || (it.fill !== undefined && it.fill < 1)) return false;
  const c = Math.cos(it.rot);
  const s = Math.sin(it.rot);
  const ax = g.ax * it.scale * it.sx;
  const ay = g.ay * it.scale * it.sy;
  const px = it.x + ax * c - ay * s;
  const py = it.y + ax * s + ay * c;
  const r = g.inR * it.scale * Math.min(Math.abs(it.sx), Math.abs(it.sy));
  const far = Math.max(Math.hypot(px, py), Math.hypot(W - px, py), Math.hypot(px, H - py), Math.hypot(W - px, H - py));
  return r >= far;
}
