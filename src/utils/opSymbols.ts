/**
 * The ourplaylist symbol set: vector shapes drawn with plain canvas paths (no images, so they stay
 * sharp at any size up to 800 % and cost a handful of path calls per frame on a phone).
 *
 * Used by the ourplaylist v2 bottom symbol and by the side / corner symbols of ourplaylist v1 + v2
 * (the 8 original corner shapes keep their ids). Every shape is drawn centred on 0,0, pointing up,
 * fitting a circle of radius `r`, in the caller's current transform (rotation / mirror / scale).
 *
 * Each shape paints its parts through `paint.fill()` / `paint.stroke(width)`, so one caller can draw
 * it flat (the corner symbols) and another with an outline around every part (the v2 bottom star:
 * the bright colour with a dark outline, which reads filled on the dark background and outlined on
 * the light one).
 */

export interface OpSymbolInfo {
  id: string;
  label: string;
  /** Has a left / right (a moon, a note, a bolt): drawn mirrored on the right-hand side. */
  directional?: boolean;
}

/** Every symbol, in picker order. `star-n` is the reference star with its own point count. */
export const OP_SYMBOLS: OpSymbolInfo[] = [
  { id: 'star-n', label: 'Star (points)' },
  { id: 'sparkle', label: 'Sparkle' },
  { id: 'star', label: 'Star' },
  { id: 'star7', label: '7-point star' },
  { id: 'asterisk', label: 'Asterisk' },
  { id: 'diamond', label: 'Diamond' },
  { id: 'heart', label: 'Heart' },
  { id: 'ring', label: 'Ring' },
  { id: 'cross', label: 'Cross' },
  // --- added 2026-12 (25+ more) ---
  { id: 'sparkle8', label: 'Twinkle (8 rays)' },
  { id: 'sparkle-dots', label: 'Sparkle + dots', directional: true },
  { id: 'starburst', label: 'Starburst' },
  { id: 'spike-burst', label: 'Spiky burst (thin rays)' },
  { id: 'star6', label: 'Six-point star' },
  { id: 'compass', label: 'Compass star' },
  { id: 'star-outline', label: 'Star outline' },
  { id: 'sun', label: 'Sun' },
  { id: 'moon', label: 'Crescent moon', directional: true },
  { id: 'moon-star', label: 'Moon + star', directional: true },
  { id: 'flower', label: 'Flower' },
  { id: 'daisy', label: 'Daisy' },
  { id: 'clover', label: 'Clover' },
  { id: 'snowflake', label: 'Snowflake' },
  { id: 'butterfly', label: 'Butterfly' },
  { id: 'note', label: 'Music note', directional: true },
  { id: 'notes', label: 'Two notes', directional: true },
  { id: 'lightning', label: 'Lightning', directional: true },
  { id: 'eye', label: 'Eye' },
  { id: 'atom', label: 'Atom' },
  { id: 'planet', label: 'Planet' },
  { id: 'heart-open', label: 'Heart outline' },
  { id: 'hearts', label: 'Two hearts', directional: true },
  { id: 'peace', label: 'Peace' },
  { id: 'yinyang', label: 'Yin yang' },
  { id: 'spiral', label: 'Spiral', directional: true },
  { id: 'maltese', label: 'Maltese cross' },
  { id: 'shuriken', label: 'Shuriken', directional: true },
  { id: 'pinwheel', label: 'Pinwheel', directional: true },
  { id: 'gem', label: 'Gem' },
  { id: 'crown', label: 'Crown' },
  { id: 'flame', label: 'Flame' },
  { id: 'infinity', label: 'Infinity' },
  { id: 'smiley', label: 'Smiley' },
  { id: 'triangle-eye', label: 'Eye in triangle' },
];

export const OP_SYMBOL_IDS: string[] = OP_SYMBOLS.map((s) => s.id);

export function opSymbolInfo(id: string): OpSymbolInfo | undefined {
  return OP_SYMBOLS.find((s) => s.id === id);
}

export function sanitizeSymbol(v: unknown, d: string, allowed: readonly string[] = OP_SYMBOL_IDS): string {
  return typeof v === 'string' && allowed.includes(v) ? v : d;
}

/** What a shape asks for: fill the current path, or stroke it with a pen `w` x r wide. */
export interface SymbolPaint {
  fill(): void;
  stroke(w: number): void;
  /** Cut the current path out of what is already drawn in this symbol (eyes, holes). */
  hole(): void;
  /** Cut a line (pen `w` x r) out of the symbol (facets, a smile). */
  holeLine(w: number): void;
}

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function starPath(c: Ctx, n: number, rOut: number, rIn: number, rot = 0) {
  c.beginPath();
  for (let i = 0; i < n * 2; i++) {
    const rr = i % 2 === 0 ? rOut : rIn;
    const a = rot - Math.PI / 2 + (i * Math.PI) / n;
    const x = Math.cos(a) * rr;
    const y = Math.sin(a) * rr;
    if (i) c.lineTo(x, y);
    else c.moveTo(x, y);
  }
  c.closePath();
}

/** A star with rounded (soft) tips, like the reference v2 star. */
function softStarPath(c: Ctx, n: number, rOut: number, rIn: number, round = 0.18) {
  const verts: Array<[number, number]> = [];
  for (let i = 0; i < n * 2; i++) {
    const rr = i % 2 === 0 ? rOut : rIn;
    const a = -Math.PI / 2 + (i * Math.PI) / n;
    verts.push([Math.cos(a) * rr, Math.sin(a) * rr]);
  }
  c.beginPath();
  const total = verts.length;
  for (let i = 0; i < total; i++) {
    const p = verts[(i - 1 + total) % total];
    const v = verts[i];
    const q = verts[(i + 1) % total];
    const k = i % 2 === 0 ? round : 0.05;
    const sx = v[0] + (p[0] - v[0]) * k;
    const sy = v[1] + (p[1] - v[1]) * k;
    const ex = v[0] + (q[0] - v[0]) * k;
    const ey = v[1] + (q[1] - v[1]) * k;
    if (i) c.lineTo(sx, sy);
    else c.moveTo(sx, sy);
    c.quadraticCurveTo(v[0], v[1], ex, ey);
  }
  c.closePath();
}

/** 4-point sparkle with concave sides. */
function sparklePath(c: Ctx, r: number, waist = 0.12, rot = 0, rays = 4) {
  c.beginPath();
  for (let i = 0; i < rays; i++) {
    const a0 = rot - Math.PI / 2 + (i * 2 * Math.PI) / rays;
    const a1 = a0 + (2 * Math.PI) / rays;
    const am = (a0 + a1) / 2;
    if (i === 0) c.moveTo(Math.cos(a0) * r, Math.sin(a0) * r);
    c.quadraticCurveTo(Math.cos(am) * r * waist, Math.sin(am) * r * waist, Math.cos(a1) * r, Math.sin(a1) * r);
  }
  c.closePath();
}

/** Spike lengths (share of r) of the spiky burst, clockwise from the top; uneven like a hand-cut burst. */
export const SPIKE_BURST_LENGTHS = [1, 0.72, 0.93, 0.66, 0.97, 0.8, 0.9, 0.7, 0.98, 0.76];
/** Core radius and spike base half-width (share of r) of the spiky burst. */
export const SPIKE_BURST_CORE = 0.11;
export const SPIKE_BURST_BASE = 0.13;

/** Spiky burst outline: thin triangles from the core, tips on SPIKE_BURST_LENGTHS (slightly uneven angles too). */
function spikeBurstPath(c: Ctx, r: number) {
  const n = SPIKE_BURST_LENGTHS.length;
  const jitter = [0, 0.06, -0.04, 0.05, -0.06, 0.03, 0, -0.05, 0.04, -0.03];
  c.beginPath();
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + ((i + jitter[i]) * 2 * Math.PI) / n;
    const aPrev = a - Math.PI / n;
    const ri = r * SPIKE_BURST_BASE;
    // valley between this spike and the previous one, then the tip
    const vx = Math.cos(aPrev) * ri;
    const vy = Math.sin(aPrev) * ri;
    if (i) c.lineTo(vx, vy);
    else c.moveTo(vx, vy);
    c.lineTo(Math.cos(a) * r * SPIKE_BURST_LENGTHS[i], Math.sin(a) * r * SPIKE_BURST_LENGTHS[i]);
  }
  c.closePath();
}

function heartPath(c: Ctx, r: number, dx = 0, dy = 0) {
  // two lobes + point, fits a circle of radius r
  const s = r / 1.05;
  c.beginPath();
  c.moveTo(dx, dy + s * 0.95);
  c.bezierCurveTo(dx - s * 0.2, dy + s * 0.75, dx - s * 1.05, dy + s * 0.25, dx - s * 1.0, dy - s * 0.3);
  c.bezierCurveTo(dx - s * 0.95, dy - s * 0.85, dx - s * 0.25, dy - s * 0.95, dx, dy - s * 0.45);
  c.bezierCurveTo(dx + s * 0.25, dy - s * 0.95, dx + s * 0.95, dy - s * 0.85, dx + s * 1.0, dy - s * 0.3);
  c.bezierCurveTo(dx + s * 1.05, dy + s * 0.25, dx + s * 0.2, dy + s * 0.75, dx, dy + s * 0.95);
  c.closePath();
}

function circle(c: Ctx, x: number, y: number, rr: number) {
  c.beginPath();
  c.arc(x, y, rr, 0, Math.PI * 2);
}

function ellipse(c: Ctx, x: number, y: number, rx: number, ry: number, rot: number) {
  c.beginPath();
  c.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
}

/**
 * Draws symbol `id` at 0,0 with radius r through `paint`. `points` is used by 'star-n'.
 * Returns false for an unknown id (nothing drawn).
 */
export function traceOpSymbol(c: Ctx, id: string, r: number, paint: SymbolPaint, points = 7): boolean {
  switch (id) {
    case 'star-n':
      softStarPath(c, Math.max(3, Math.min(16, Math.round(points))), r, r * 0.6, 0.16);
      paint.fill();
      return true;
    case 'sparkle':
      sparklePath(c, r, 0.12);
      paint.fill();
      return true;
    case 'star':
      starPath(c, 5, r, r * 0.45);
      paint.fill();
      return true;
    case 'star7':
      starPath(c, 7, r, r * 0.6);
      paint.fill();
      return true;
    case 'diamond':
      starPath(c, 2, r, r * 0.55);
      paint.fill();
      return true;
    case 'heart':
      heartPath(c, r);
      paint.fill();
      return true;
    case 'ring':
      circle(c, 0, 0, r * 0.8);
      paint.stroke(0.2);
      return true;
    case 'cross':
    case 'asterisk': {
      const arms = id === 'asterisk' ? 3 : 2;
      c.beginPath();
      for (let i = 0; i < arms; i++) {
        const a = (i * Math.PI) / arms + (id === 'cross' ? Math.PI / 2 : Math.PI / 2);
        c.moveTo(Math.cos(a) * r, Math.sin(a) * r);
        c.lineTo(-Math.cos(a) * r, -Math.sin(a) * r);
      }
      paint.stroke(0.2);
      return true;
    }
    case 'sparkle8':
      // long 4-point sparkle with a shorter diagonal one behind it
      sparklePath(c, r * 0.62, 0.18, Math.PI / 4);
      paint.fill();
      sparklePath(c, r, 0.1);
      paint.fill();
      return true;
    case 'sparkle-dots':
      c.translate(-r * 0.12, r * 0.1);
      sparklePath(c, r * 0.78, 0.12);
      paint.fill();
      c.translate(r * 0.12, -r * 0.1);
      c.translate(r * 0.68, -r * 0.62);
      sparklePath(c, r * 0.3, 0.14, 0);
      paint.fill();
      c.translate(-r * 0.68, r * 0.62);
      circle(c, r * 0.7, r * 0.62, r * 0.1);
      paint.fill();
      return true;
    case 'starburst':
      starPath(c, 12, r, r * 0.62);
      paint.fill();
      return true;
    case 'spike-burst':
      // the reference corner burst: a small solid core with 10 long, thin, tapering spikes of
      // uneven length (the longest reaches r)
      spikeBurstPath(c, r);
      paint.fill();
      circle(c, 0, 0, r * SPIKE_BURST_CORE);
      paint.fill();
      return true;
    case 'star6':
      starPath(c, 6, r, r * 0.58);
      paint.fill();
      return true;
    case 'compass':
      starPath(c, 4, r * 0.62, r * 0.16, Math.PI / 4);
      paint.fill();
      starPath(c, 4, r, r * 0.2);
      paint.fill();
      return true;
    case 'star-outline':
      softStarPath(c, 5, r * 0.92, r * 0.42, 0.12);
      paint.stroke(0.14);
      return true;
    case 'sun': {
      circle(c, 0, 0, r * 0.42);
      paint.fill();
      c.beginPath();
      for (let i = 0; i < 12; i++) {
        const a = (i * Math.PI) / 6;
        const r0 = r * 0.6;
        const r1 = i % 2 ? r * 0.82 : r;
        c.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
        c.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
      }
      paint.stroke(0.11);
      return true;
    }
    case 'moon':
      c.beginPath();
      c.arc(0, 0, r * 0.92, Math.PI * 0.32, Math.PI * 1.68, false);
      c.arc(r * 0.38, -r * 0.08, r * 0.7, Math.PI * 1.55, Math.PI * 0.45, true);
      c.closePath();
      paint.fill();
      return true;
    case 'moon-star':
      c.beginPath();
      c.arc(-r * 0.12, 0, r * 0.88, Math.PI * 0.32, Math.PI * 1.68, false);
      c.arc(r * 0.24, -r * 0.08, r * 0.66, Math.PI * 1.55, Math.PI * 0.45, true);
      c.closePath();
      paint.fill();
      c.translate(r * 0.55, -r * 0.05);
      starPath(c, 5, r * 0.3, r * 0.13);
      paint.fill();
      c.translate(-r * 0.55, r * 0.05);
      return true;
    case 'flower': {
      for (let i = 0; i < 5; i++) {
        const a = -Math.PI / 2 + (i * 2 * Math.PI) / 5;
        circle(c, Math.cos(a) * r * 0.5, Math.sin(a) * r * 0.5, r * 0.42);
        paint.fill();
      }
      circle(c, 0, 0, r * 0.22);
      paint.hole();
      return true;
    }
    case 'daisy': {
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        ellipse(c, Math.cos(a) * r * 0.55, Math.sin(a) * r * 0.55, r * 0.42, r * 0.17, a);
        paint.fill();
      }
      circle(c, 0, 0, r * 0.27);
      paint.hole();
      circle(c, 0, 0, r * 0.17);
      paint.fill();
      return true;
    }
    case 'clover': {
      for (let i = 0; i < 4; i++) {
        const a = Math.PI / 4 + (i * Math.PI) / 2;
        c.save();
        c.rotate(a);
        c.translate(0, -r * 0.47);
        heartPath(c, r * 0.48);
        paint.fill();
        c.restore();
      }
      return true;
    }
    case 'snowflake': {
      c.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 3;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        c.moveTo(0, 0);
        c.lineTo(ca * r, sa * r);
        for (const [d, l] of [
          [0.45, 0.28],
          [0.72, 0.2],
        ] as const) {
          const bx = ca * r * d;
          const by = sa * r * d;
          for (const s of [-1, 1]) {
            const b = a + s * 0.75;
            c.moveTo(bx, by);
            c.lineTo(bx + Math.cos(b) * r * l, by + Math.sin(b) * r * l);
          }
        }
      }
      paint.stroke(0.1);
      return true;
    }
    case 'butterfly': {
      for (const s of [-1, 1]) {
        ellipse(c, s * r * 0.45, -r * 0.3, r * 0.5, r * 0.36, s * -0.5);
        paint.fill();
        ellipse(c, s * r * 0.36, r * 0.38, r * 0.32, r * 0.24, s * 0.55);
        paint.fill();
      }
      ellipse(c, 0, 0, r * 0.08, r * 0.62, 0);
      paint.fill();
      c.beginPath();
      c.moveTo(-r * 0.03, -r * 0.55);
      c.quadraticCurveTo(-r * 0.12, -r * 0.85, -r * 0.3, -r * 0.92);
      c.moveTo(r * 0.03, -r * 0.55);
      c.quadraticCurveTo(r * 0.12, -r * 0.85, r * 0.3, -r * 0.92);
      paint.stroke(0.06);
      return true;
    }
    case 'note':
      ellipse(c, -r * 0.25, r * 0.55, r * 0.34, r * 0.25, -0.45);
      paint.fill();
      c.beginPath();
      c.moveTo(r * 0.04, r * 0.5);
      c.lineTo(r * 0.04, -r * 0.92);
      c.quadraticCurveTo(r * 0.2, -r * 0.45, r * 0.62, -r * 0.3);
      paint.stroke(0.12);
      return true;
    case 'notes':
      ellipse(c, -r * 0.55, r * 0.6, r * 0.26, r * 0.19, -0.45);
      paint.fill();
      ellipse(c, r * 0.42, r * 0.42, r * 0.26, r * 0.19, -0.45);
      paint.fill();
      c.beginPath();
      c.moveTo(-r * 0.33, r * 0.56);
      c.lineTo(-r * 0.33, -r * 0.6);
      c.lineTo(r * 0.64, -r * 0.82);
      c.lineTo(r * 0.64, r * 0.38);
      paint.stroke(0.11);
      c.beginPath();
      c.moveTo(-r * 0.33, -r * 0.38);
      c.lineTo(r * 0.64, -r * 0.6);
      paint.stroke(0.11);
      return true;
    case 'lightning':
      c.beginPath();
      c.moveTo(r * 0.18, -r);
      c.lineTo(-r * 0.55, r * 0.1);
      c.lineTo(-r * 0.02, r * 0.1);
      c.lineTo(-r * 0.22, r);
      c.lineTo(r * 0.58, -r * 0.18);
      c.lineTo(r * 0.04, -r * 0.18);
      c.closePath();
      paint.fill();
      return true;
    case 'eye':
      c.beginPath();
      c.moveTo(-r, 0);
      c.quadraticCurveTo(0, -r * 0.95, r, 0);
      c.quadraticCurveTo(0, r * 0.95, -r, 0);
      c.closePath();
      paint.fill();
      circle(c, 0, 0, r * 0.36);
      paint.hole();
      circle(c, 0, 0, r * 0.2);
      paint.fill();
      return true;
    case 'atom':
      for (let i = 0; i < 3; i++) {
        ellipse(c, 0, 0, r * 0.95, r * 0.34, (i * Math.PI) / 3);
        paint.stroke(0.08);
      }
      circle(c, 0, 0, r * 0.17);
      paint.fill();
      return true;
    case 'planet':
      circle(c, 0, 0, r * 0.5);
      paint.fill();
      c.beginPath();
      c.ellipse(0, 0, r * 0.98, r * 0.3, -0.35, Math.PI * 0.08, Math.PI * 0.92 + Math.PI, false);
      paint.stroke(0.09);
      return true;
    case 'heart-open':
      heartPath(c, r * 0.9);
      paint.stroke(0.13);
      return true;
    case 'hearts':
      heartPath(c, r * 0.58, -r * 0.34, r * 0.22);
      paint.fill();
      heartPath(c, r * 0.42, r * 0.5, -r * 0.42);
      paint.fill();
      return true;
    case 'peace':
      circle(c, 0, 0, r * 0.86);
      paint.stroke(0.13);
      c.beginPath();
      c.moveTo(0, -r * 0.86);
      c.lineTo(0, r * 0.86);
      c.moveTo(0, 0);
      c.lineTo(-r * 0.61, r * 0.61);
      c.moveTo(0, 0);
      c.lineTo(r * 0.61, r * 0.61);
      paint.stroke(0.13);
      return true;
    case 'yinyang':
      circle(c, 0, 0, r * 0.92);
      paint.stroke(0.08);
      c.beginPath();
      c.arc(0, 0, r * 0.92, -Math.PI / 2, Math.PI / 2, false);
      c.arc(0, r * 0.46, r * 0.46, Math.PI / 2, -Math.PI / 2, true);
      c.arc(0, -r * 0.46, r * 0.46, Math.PI / 2, -Math.PI / 2, false);
      c.closePath();
      paint.fill();
      circle(c, 0, -r * 0.46, r * 0.13);
      paint.fill();
      circle(c, 0, r * 0.46, r * 0.13);
      paint.hole();
      return true;
    case 'spiral': {
      c.beginPath();
      const turns = 2.6;
      const steps = 70;
      for (let i = 0; i <= steps; i++) {
        const q = i / steps;
        const a = q * turns * Math.PI * 2;
        const rr = r * (0.08 + 0.9 * q);
        const x = Math.cos(a) * rr;
        const y = Math.sin(a) * rr;
        if (i) c.lineTo(x, y);
        else c.moveTo(x, y);
      }
      paint.stroke(0.11);
      return true;
    }
    case 'maltese':
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        c.save();
        c.rotate(a);
        c.beginPath();
        c.moveTo(0, -r * 0.14);
        c.lineTo(-r * 0.48, -r);
        c.lineTo(0, -r * 0.78);
        c.lineTo(r * 0.48, -r);
        c.closePath();
        paint.fill();
        c.restore();
      }
      circle(c, 0, 0, r * 0.2);
      paint.fill();
      return true;
    case 'shuriken':
      c.beginPath();
      for (let i = 0; i < 4; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 2;
        const tip: [number, number] = [Math.cos(a) * r, Math.sin(a) * r];
        const b = a + Math.PI / 2;
        const base: [number, number] = [Math.cos(b) * r * 0.24, Math.sin(b) * r * 0.24];
        const ctrl: [number, number] = [Math.cos(a + 0.9) * r * 0.62, Math.sin(a + 0.9) * r * 0.62];
        if (i === 0) c.moveTo(Math.cos(a - Math.PI / 2) * r * 0.24, Math.sin(a - Math.PI / 2) * r * 0.24);
        c.lineTo(tip[0], tip[1]);
        c.quadraticCurveTo(ctrl[0], ctrl[1], base[0], base[1]);
      }
      c.closePath();
      paint.fill();
      circle(c, 0, 0, r * 0.12);
      paint.hole();
      return true;
    case 'pinwheel':
      for (let i = 0; i < 4; i++) {
        c.save();
        c.rotate((i * Math.PI) / 2);
        c.beginPath();
        c.moveTo(0, 0);
        c.lineTo(0, -r);
        c.quadraticCurveTo(r * 0.62, -r * 0.62, r * 0.5, -r * 0.08);
        c.closePath();
        paint.fill();
        c.restore();
      }
      return true;
    case 'gem':
      c.beginPath();
      c.moveTo(-r * 0.5, -r * 0.62);
      c.lineTo(r * 0.5, -r * 0.62);
      c.lineTo(r * 0.95, -r * 0.18);
      c.lineTo(0, r * 0.92);
      c.lineTo(-r * 0.95, -r * 0.18);
      c.closePath();
      paint.fill();
      c.beginPath();
      c.moveTo(-r * 0.95, -r * 0.18);
      c.lineTo(r * 0.95, -r * 0.18);
      c.moveTo(-r * 0.32, -r * 0.18);
      c.lineTo(0, r * 0.92);
      c.lineTo(r * 0.32, -r * 0.18);
      c.moveTo(-r * 0.5, -r * 0.62);
      c.lineTo(-r * 0.32, -r * 0.18);
      c.lineTo(0, -r * 0.62);
      c.lineTo(r * 0.32, -r * 0.18);
      c.lineTo(r * 0.5, -r * 0.62);
      paint.holeLine(0.07);
      return true;
    case 'crown':
      c.beginPath();
      c.moveTo(-r * 0.9, r * 0.55);
      c.lineTo(-r * 0.95, -r * 0.45);
      c.lineTo(-r * 0.45, 0);
      c.lineTo(0, -r * 0.75);
      c.lineTo(r * 0.45, 0);
      c.lineTo(r * 0.95, -r * 0.45);
      c.lineTo(r * 0.9, r * 0.55);
      c.closePath();
      paint.fill();
      for (const x of [-0.95, 0, 0.95]) {
        circle(c, x * r, (x === 0 ? -0.75 : -0.45) * r - r * 0.12, r * 0.12);
        paint.fill();
      }
      c.beginPath();
      c.rect(-r * 0.9, r * 0.66, r * 1.8, r * 0.2);
      paint.fill();
      return true;
    case 'flame':
      c.beginPath();
      c.moveTo(0, -r);
      c.bezierCurveTo(r * 0.25, -r * 0.55, r * 0.85, -r * 0.2, r * 0.72, r * 0.35);
      c.bezierCurveTo(r * 0.62, r * 0.82, r * 0.25, r, 0, r);
      c.bezierCurveTo(-r * 0.25, r, -r * 0.62, r * 0.82, -r * 0.72, r * 0.35);
      c.bezierCurveTo(-r * 0.82, -r * 0.1, -r * 0.4, -r * 0.3, -r * 0.3, -r * 0.62);
      c.bezierCurveTo(-r * 0.15, -r * 0.42, -r * 0.1, -r * 0.7, 0, -r);
      c.closePath();
      paint.fill();
      c.beginPath();
      c.moveTo(0, -r * 0.15);
      c.bezierCurveTo(r * 0.3, r * 0.15, r * 0.38, r * 0.45, r * 0.22, r * 0.68);
      c.bezierCurveTo(r * 0.12, r * 0.82, -r * 0.12, r * 0.82, -r * 0.22, r * 0.68);
      c.bezierCurveTo(-r * 0.38, r * 0.45, -r * 0.2, r * 0.15, 0, -r * 0.15);
      c.closePath();
      paint.hole();
      return true;
    case 'infinity':
      c.beginPath();
      c.moveTo(0, 0);
      c.bezierCurveTo(r * 0.3, -r * 0.55, r * 0.98, -r * 0.55, r * 0.98, 0);
      c.bezierCurveTo(r * 0.98, r * 0.55, r * 0.3, r * 0.55, 0, 0);
      c.bezierCurveTo(-r * 0.3, -r * 0.55, -r * 0.98, -r * 0.55, -r * 0.98, 0);
      c.bezierCurveTo(-r * 0.98, r * 0.55, -r * 0.3, r * 0.55, 0, 0);
      paint.stroke(0.13);
      return true;
    case 'smiley':
      circle(c, 0, 0, r * 0.95);
      paint.fill();
      ellipse(c, -r * 0.32, -r * 0.25, r * 0.1, r * 0.17, 0);
      paint.hole();
      ellipse(c, r * 0.32, -r * 0.25, r * 0.1, r * 0.17, 0);
      paint.hole();
      c.beginPath();
      c.arc(0, r * 0.05, r * 0.52, Math.PI * 0.18, Math.PI * 0.82);
      paint.holeLine(0.12);
      return true;
    case 'triangle-eye':
      c.beginPath();
      c.moveTo(0, -r);
      c.lineTo(r * 0.92, r * 0.62);
      c.lineTo(-r * 0.92, r * 0.62);
      c.closePath();
      paint.stroke(0.1);
      c.beginPath();
      c.moveTo(-r * 0.42, r * 0.18);
      c.quadraticCurveTo(0, -r * 0.2, r * 0.42, r * 0.18);
      c.quadraticCurveTo(0, r * 0.56, -r * 0.42, r * 0.18);
      c.closePath();
      paint.fill();
      circle(c, 0, r * 0.18, r * 0.11);
      paint.hole();
      return true;
    default:
      return false;
  }
}

/** Shapes with cut-outs (they need the background colour, or an isolated layer, to punch through). */
const WITH_HOLES = new Set(['flower', 'daisy', 'eye', 'yinyang', 'shuriken', 'gem', 'smiley', 'triangle-eye', 'flame']);

export function opSymbolHasHoles(id: string): boolean {
  return WITH_HOLES.has(id);
}

export interface DrawSymbolStyle {
  color: string;
  /** Dark pen drawn around every part first (the v2 bottom star look); holes take this colour. */
  outline?: string;
  /** Outline pen width, px. */
  outlineWidth?: number;
  points?: number;
  /** Colour behind the symbol (a flat background): holes are painted with it, no extra layer. */
  holeColor?: string;
}

let layer: { canvas: HTMLCanvasElement | OffscreenCanvas; ctx: Ctx } | null = null;
function symbolLayer(size: number): { canvas: HTMLCanvasElement | OffscreenCanvas; ctx: Ctx } | null {
  if (!layer) {
    const cv: HTMLCanvasElement | OffscreenCanvas | null =
      typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(size, size) : typeof document !== 'undefined' ? document.createElement('canvas') : null;
    const cx = cv ? (cv.getContext('2d') as Ctx | null) : null;
    if (!cv || !cx) return null;
    layer = { canvas: cv, ctx: cx };
  }
  if (layer.canvas.width < size || layer.canvas.height < size) {
    layer.canvas.width = Math.max(layer.canvas.width, size);
    layer.canvas.height = Math.max(layer.canvas.height, size);
  }
  return layer;
}

function paintInto(c: Ctx, id: string, r: number, st: DrawSymbolStyle, holeMode: 'colour' | 'cut'): void {
  c.fillStyle = st.color;
  c.strokeStyle = st.color;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  const ow = st.outline ? Math.max(1, st.outlineWidth ?? r * 0.18) : 0;
  const holeCol = st.outline ?? st.holeColor ?? '#000';
  const inHole = (fn: () => void) => {
    c.save();
    if (holeMode === 'cut') c.globalCompositeOperation = 'destination-out';
    c.fillStyle = holeCol;
    c.strokeStyle = holeCol;
    fn();
    c.restore();
  };
  const paint: SymbolPaint = {
    fill() {
      if (st.outline) {
        c.save();
        c.strokeStyle = st.outline;
        c.lineWidth = ow;
        c.stroke();
        c.restore();
      }
      c.fill();
    },
    stroke(w) {
      const pen = Math.max(1, w * r);
      if (st.outline) {
        c.save();
        c.strokeStyle = st.outline;
        c.lineWidth = pen + ow;
        c.stroke();
        c.restore();
      }
      c.lineWidth = pen;
      c.stroke();
    },
    hole() {
      inHole(() => c.fill());
    },
    holeLine(w) {
      inHole(() => {
        c.lineWidth = Math.max(1, w * r);
        c.stroke();
      });
    },
  };
  traceOpSymbol(c, id, r, paint, st.points ?? 7);
}

/**
 * Draws a symbol at 0,0 of the current transform (which may rotate, mirror and scale it). Shapes
 * with cut-outs use `holeColor` / `outline` when given, else they are drawn on a small isolated
 * layer so the cut-out shows whatever is behind (a photo, a video).
 */
export function drawOpSymbol(c: Ctx, id: string, r: number, st: DrawSymbolStyle): void {
  const needLayer = WITH_HOLES.has(id) && !st.outline && !st.holeColor;
  if (!needLayer) {
    c.save();
    paintInto(c, id, r, st, 'colour');
    c.restore();
    return;
  }
  const m = c.getTransform();
  const scale = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1;
  const ext = Math.ceil(r * 1.25 * scale + 4);
  const size = ext * 2;
  const L = symbolLayer(size);
  if (!L) {
    c.save();
    paintInto(c, id, r, st, 'colour');
    c.restore();
    return;
  }
  const lc = L.ctx;
  lc.save();
  lc.setTransform(1, 0, 0, 1, 0, 0);
  lc.globalCompositeOperation = 'source-over';
  lc.globalAlpha = 1;
  lc.clearRect(0, 0, size, size);
  lc.setTransform(m.a, m.b, m.c, m.d, ext, ext);
  paintInto(lc, id, r, st, 'cut');
  lc.restore();
  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.drawImage(L.canvas as CanvasImageSource, 0, 0, size, size, m.e - ext, m.f - ext, size, size);
  c.restore();
}
