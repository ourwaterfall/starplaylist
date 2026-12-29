/**
 * vibey v1 intro symbols: pure (DOM-free, unit-tested) vector shapes.
 *
 * Every symbol is built once from straight lines and cubic curves in a unit box (about -1..1, y down,
 * centred on the shape's visual middle) and kept as:
 *  - `d`: SVG path data (drawn with Path2D in the app and the export, and as the picker's live icon),
 *    so it is crisp at any size;
 *  - flattened outlines (polygons) for the maths: where the largest circle inside the shape sits
 *    (the intro zooms into that point until the shape covers the whole frame) and how long its
 *    outline is (the "draw on" intro traces it).
 * Shapes with holes say their fill rule ('evenodd' or 'nonzero', holes wound the other way).
 */

import { VIBEY_SYMBOL_GEO } from './vibeySymbolGeo.data';

export type VibeyCmd = ['M', number, number] | ['L', number, number] | ['C', number, number, number, number, number, number] | ['Z'];
export type VibeyFillRule = 'nonzero' | 'evenodd';

export interface VibeySymbolDef {
  id: string;
  label: string;
  rule: VibeyFillRule;
  cmds: VibeyCmd[];
}

// ---- builder ------------------------------------------------------------------------------------------

type P = [number, number];
const TAU = Math.PI * 2;
const rot = (p: P, a: number): P => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a)];

class PB {
  cmds: VibeyCmd[] = [];
  /** Index in cmds of each subpath's M, and whether it is a hole. */
  subs: Array<{ at: number; hole: boolean }> = [];
  private holeNext = false;
  /** The next subpath is a hole (cut out of the solid parts it overlaps). */
  hole() {
    this.holeNext = true;
    return this;
  }
  M(x: number, y: number) {
    this.subs.push({ at: this.cmds.length, hole: this.holeNext });
    this.holeNext = false;
    this.cmds.push(['M', x, y]);
    return this;
  }
  L(x: number, y: number) {
    this.cmds.push(['L', x, y]);
    return this;
  }
  C(a: number, b: number, c: number, d: number, x: number, y: number) {
    this.cmds.push(['C', a, b, c, d, x, y]);
    return this;
  }
  Z() {
    this.cmds.push(['Z']);
    return this;
  }
  /** Polygon (closed). */
  poly(pts: P[]) {
    pts.forEach((p, i) => (i ? this.L(p[0], p[1]) : this.M(p[0], p[1])));
    return this.Z();
  }
  /**
   * Elliptical arc on an ellipse (rx, ry, rotated by `tilt`) from angle a0 to a1 (radians, either
   * direction), as cubic segments of at most 90 degrees. `move` starts a new subpath at its start.
   */
  arc(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, move = false, tilt = 0) {
    const n = Math.max(1, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 2) - 1e-9));
    const da = (a1 - a0) / n;
    const k = (4 / 3) * Math.tan(da / 4);
    const pt = (a: number): P => {
      const r = rot([rx * Math.cos(a), ry * Math.sin(a)], tilt);
      return [cx + r[0], cy + r[1]];
    };
    const dv = (a: number): P => rot([-rx * Math.sin(a), ry * Math.cos(a)], tilt);
    const s = pt(a0);
    if (move) this.M(s[0], s[1]);
    else this.L(s[0], s[1]);
    for (let i = 0; i < n; i++) {
      const b0 = a0 + da * i;
      const b1 = b0 + da;
      const p0 = pt(b0);
      const p1 = pt(b1);
      const d0 = dv(b0);
      const d1 = dv(b1);
      this.C(p0[0] + k * d0[0], p0[1] + k * d0[1], p1[0] - k * d1[0], p1[1] - k * d1[1], p1[0], p1[1]);
    }
    return this;
  }
  /** Full ellipse; reverse = wound the other way (a hole under the nonzero rule). */
  ellipse(cx: number, cy: number, rx: number, ry: number, reverse = false, tilt = 0) {
    if (reverse) this.hole();
    return reverse ? this.arc(cx, cy, rx, ry, TAU, 0, true, tilt).Z() : this.arc(cx, cy, rx, ry, 0, TAU, true, tilt).Z();
  }
  circle(cx: number, cy: number, r: number, reverse = false) {
    return this.ellipse(cx, cy, r, r, reverse);
  }
  /** A thick band along an arc of a circle (one closed outline, round-free square ends). */
  band(cx: number, cy: number, r: number, w: number, a0: number, a1: number, reverse = false) {
    const ro = r + w / 2;
    const ri = r - w / 2;
    if (reverse) this.hole();
    if (reverse) {
      this.arc(cx, cy, ri, ri, a0, a1, true);
      this.arc(cx, cy, ro, ro, a1, a0);
    } else {
      this.arc(cx, cy, ro, ro, a0, a1, true);
      this.arc(cx, cy, ri, ri, a1, a0);
    }
    return this.Z();
  }
  /**
   * A thick stroke along a polyline as consecutive quads (all wound the same way, so under the
   * nonzero rule they merge into one solid ribbon), with round caps / joints from small circles.
   * `w` may be a function of the position (0..1) along the line, for tapering.
   */
  stroke(pts: P[], w: number | ((f: number) => number), round = true) {
    const W = typeof w === 'number' ? () => w : w;
    const n = pts.length;
    const nor: P[] = pts.map((p, i) => {
      const a = pts[Math.max(0, i - 1)];
      const b = pts[Math.min(n - 1, i + 1)];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const l = Math.hypot(dx, dy) || 1;
      return [-dy / l, dx / l];
    });
    for (let i = 0; i + 1 < n; i++) {
      const wa = W(i / (n - 1)) / 2;
      const wb = W((i + 1) / (n - 1)) / 2;
      const a = pts[i];
      const b = pts[i + 1];
      const na = nor[i];
      const nb = nor[i + 1];
      // a quad whose winding matches circle(): the same orientation for every segment
      this.poly([
        [a[0] - na[0] * wa, a[1] - na[1] * wa],
        [b[0] - nb[0] * wb, b[1] - nb[1] * wb],
        [b[0] + nb[0] * wb, b[1] + nb[1] * wb],
        [a[0] + na[0] * wa, a[1] + na[1] * wa],
      ]);
    }
    if (round) {
      this.circle(pts[0][0], pts[0][1], W(0) / 2);
      this.circle(pts[n - 1][0], pts[n - 1][1], W(1) / 2);
    }
    return this;
  }
}

/** Points of a regular star (tips first, pointing up), tip radius r, inner radius ri. */
function starPts(n: number, r: number, ri: number, cx = 0, cy = 0, rot0 = -Math.PI / 2): P[] {
  const out: P[] = [];
  for (let i = 0; i < n * 2; i++) {
    const a = rot0 + (i * Math.PI) / n;
    const rr = i % 2 === 0 ? r : ri;
    out.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  return out;
}

/** Sample a parametric curve. */
function sample(f: (u: number) => P, n: number): P[] {
  return Array.from({ length: n + 1 }, (_, i) => f(i / n));
}

/**
 * The lune between two circles: the part of circle A outside circle B (crescent moon). Both
 * boundary arcs are picked by testing their midpoints, so any overlap works.
 */
function lune(b: PB, ax: number, ay: number, ar: number, bx: number, by: number, br: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const d = Math.hypot(dx, dy);
  const a = (ar * ar - br * br + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, ar * ar - a * a));
  const mx = ax + (a * dx) / d;
  const my = ay + (a * dy) / d;
  const p1: P = [mx + (h * dy) / d, my - (h * dx) / d];
  const p2: P = [mx - (h * dy) / d, my + (h * dx) / d];
  const ang = (cx: number, cy: number, p: P) => Math.atan2(p[1] - cy, p[0] - cx);
  // arc on A from p1 to p2 whose midpoint is outside B
  let a0 = ang(ax, ay, p1);
  let a1 = ang(ax, ay, p2);
  let sweep = a1 - a0;
  while (sweep <= 0) sweep += TAU;
  const midA = a0 + sweep / 2;
  if (Math.hypot(ax + ar * Math.cos(midA) - bx, ay + ar * Math.sin(midA) - by) < br) sweep -= TAU;
  b.arc(ax, ay, ar, ar, a0, a0 + sweep, true);
  // back along B from p2 to p1, the arc inside A
  a0 = ang(bx, by, p2);
  a1 = ang(bx, by, p1);
  let sw = a1 - a0;
  while (sw <= 0) sw += TAU;
  const midB = a0 + sw / 2;
  if (Math.hypot(bx + br * Math.cos(midB) - ax, by + br * Math.sin(midB) - ay) > ar) sw -= TAU;
  b.arc(bx, by, br, br, a0, a0 + sw);
  return b.Z();
}

// ---- the symbols -------------------------------------------------------------------------------------

/** Signed area of a subpath (curves flattened), positive = clockwise on screen (y down). */
function subArea(cmds: VibeyCmd[]): number {
  const pts = vibeySymbolPolys({ id: '', label: '', rule: 'nonzero', cmds }, 8)[0] ?? [];
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  return a / 2;
}

/** The same subpath drawn the other way round. */
function reverseSub(cmds: VibeyCmd[]): VibeyCmd[] {
  // points and segments: start, then each segment's end (with its controls)
  const segs: Array<{ from: P; to: P; c?: [number, number, number, number] }> = [];
  let cur: P = [0, 0];
  let start: P = [0, 0];
  for (const c of cmds) {
    if (c[0] === 'M') cur = start = [c[1], c[2]];
    else if (c[0] === 'L') {
      segs.push({ from: cur, to: [c[1], c[2]] });
      cur = [c[1], c[2]];
    } else if (c[0] === 'C') {
      segs.push({ from: cur, to: [c[5], c[6]], c: [c[1], c[2], c[3], c[4]] });
      cur = [c[5], c[6]];
    }
  }
  if (Math.hypot(cur[0] - start[0], cur[1] - start[1]) > 1e-9) segs.push({ from: cur, to: start });
  const out: VibeyCmd[] = [['M', start[0], start[1]]];
  for (let i = segs.length - 1; i >= 0; i--) {
    const sg = segs[i];
    if (sg.c) out.push(['C', sg.c[2], sg.c[3], sg.c[0], sg.c[1], sg.from[0], sg.from[1]]);
    else out.push(['L', sg.from[0], sg.from[1]]);
  }
  out.push(['Z']);
  return out;
}

function def(id: string, label: string, build: (b: PB) => void, rule: VibeyFillRule = 'nonzero'): VibeySymbolDef {
  const b = new PB();
  build(b);
  if (rule === 'evenodd') return { id, label, rule, cmds: b.cmds };
  // nonzero: every solid part wound clockwise and every hole counter-clockwise, so overlapping solid
  // parts merge and holes cut through exactly one layer
  const cmds: VibeyCmd[] = [];
  b.subs.forEach((sub, i) => {
    const part = b.cmds.slice(sub.at, i + 1 < b.subs.length ? b.subs[i + 1].at : b.cmds.length);
    const cw = subArea(part) > 0;
    cmds.push(...(cw === !sub.hole ? part : reverseSub(part)));
  });
  return { id, label, rule, cmds };
}

const heartPath = (b: PB, s = 1, cx = 0, cy = 0) => {
  const X = (x: number) => cx + x * s;
  const Y = (y: number) => cy + y * s;
  b.M(X(0), Y(0.92));
  b.C(X(-0.35), Y(0.62), X(-1), Y(0.2), X(-1), Y(-0.3));
  b.C(X(-1), Y(-0.72), X(-0.68), Y(-0.95), X(-0.45), Y(-0.95));
  b.C(X(-0.2), Y(-0.95), X(-0.05), Y(-0.8), X(0), Y(-0.6));
  b.C(X(0.05), Y(-0.8), X(0.2), Y(-0.95), X(0.45), Y(-0.95));
  b.C(X(0.68), Y(-0.95), X(1), Y(-0.72), X(1), Y(-0.3));
  b.C(X(1), Y(0.2), X(0.35), Y(0.62), X(0), Y(0.92));
  b.Z();
};

// ---- helpers for the newer bottom symbols (2026-12-29) ------------------------------------------------

/** A leaf / lens between two points: two smooth cubics bowing out by `w` on either side. */
function leafBetween(b: PB, x0: number, y0: number, x1: number, y1: number, w: number, bulge = 1.33) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const l = Math.hypot(dx, dy) || 1;
  const ox = (-dy / l) * w * bulge;
  const oy = (dx / l) * w * bulge;
  b.M(x0, y0);
  b.C(x0 + dx * 0.25 + ox, y0 + dy * 0.25 + oy, x0 + dx * 0.75 + ox, y0 + dy * 0.75 + oy, x1, y1);
  b.C(x0 + dx * 0.75 - ox, y0 + dy * 0.75 - oy, x0 + dx * 0.25 - ox, y0 + dy * 0.25 - oy, x0, y0);
  return b.Z();
}

/** Rounded rectangle (clockwise), smooth corners from quarter arcs. */
function rrect(b: PB, x0: number, y0: number, x1: number, y1: number, r: number) {
  const rr = Math.max(0.001, Math.min(r, (x1 - x0) / 2, (y1 - y0) / 2));
  b.M(x0 + rr, y0);
  b.L(x1 - rr, y0);
  b.arc(x1 - rr, y0 + rr, rr, rr, -Math.PI / 2, 0);
  b.L(x1, y1 - rr);
  b.arc(x1 - rr, y1 - rr, rr, rr, 0, Math.PI / 2);
  b.L(x0 + rr, y1);
  b.arc(x0 + rr, y1 - rr, rr, rr, Math.PI / 2, Math.PI);
  b.L(x0, y0 + rr);
  b.arc(x0 + rr, y0 + rr, rr, rr, Math.PI, (3 * Math.PI) / 2);
  return b.Z();
}

/** A four-point sparkle with concave sides, centred at (cx, cy). */
function spark4(b: PB, cx: number, cy: number, r: number, k = 0.12) {
  const q = k * r;
  b.M(cx, cy - r);
  b.C(cx + q, cy - 0.3 * r, cx + 0.3 * r, cy - q, cx + r, cy);
  b.C(cx + 0.3 * r, cy + q, cx + q, cy + 0.3 * r, cx, cy + r);
  b.C(cx - q, cy + 0.3 * r, cx - 0.3 * r, cy + q, cx - r, cy);
  b.C(cx - 0.3 * r, cy - q, cx - q, cy - 0.3 * r, cx, cy - r);
  return b.Z();
}

/** A closed ribbon polygon along a polyline (for carved lines / swirls that are single subpaths). */
function ribbon(pts: P[], w: number | ((f: number) => number)): P[] {
  const W = typeof w === 'number' ? () => w : w;
  const n = pts.length;
  const left: P[] = [];
  const right: P[] = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)];
    const c = pts[Math.min(n - 1, i + 1)];
    const dx = c[0] - a[0];
    const dy = c[1] - a[1];
    const l = Math.hypot(dx, dy) || 1;
    const h = W(i / Math.max(1, n - 1)) / 2;
    left.push([pts[i][0] - (dy / l) * h, pts[i][1] + (dx / l) * h]);
    right.push([pts[i][0] + (dy / l) * h, pts[i][1] - (dx / l) * h]);
  }
  return [...left, ...right.reverse()];
}

/** Points along a cubic bezier. */
function bez(p0: P, p1: P, p2: P, p3: P, n = 24): P[] {
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    const m = 1 - t;
    return [
      m * m * m * p0[0] + 3 * m * m * t * p1[0] + 3 * m * t * t * p2[0] + t * t * t * p3[0],
      m * m * m * p0[1] + 3 * m * m * t * p1[1] + 3 * m * t * t * p2[1] + t * t * t * p3[1],
    ] as P;
  });
}

/** A pointed petal growing from (cx, cy) in direction `ang` (0 = straight up). */
function petalUp(b: PB, cx: number, cy: number, len: number, wid: number, ang: number) {
  const at = (x: number, y: number): P => {
    const q = rot([x, y], ang);
    return [cx + q[0], cy + q[1]];
  };
  const a = at(0, 0);
  const l1 = at(-wid, -len * 0.35);
  const l2 = at(-wid * 0.95, -len * 0.78);
  const tip = at(0, -len);
  const r2 = at(wid * 0.95, -len * 0.78);
  const r1 = at(wid, -len * 0.35);
  b.M(a[0], a[1]);
  b.C(l1[0], l1[1], l2[0], l2[1], tip[0], tip[1]);
  b.C(r2[0], r2[1], r1[0], r1[1], a[0], a[1]);
  return b.Z();
}

export const VIBEY_SYMBOLS: VibeySymbolDef[] = [
  def('star5', 'Star (reference)', (b) => b.poly(starPts(5, 1, 0.5))),
  def('star4', '4-point star', (b) => b.poly(starPts(4, 1, 0.36))),
  def('star6', '6-point star', (b) => b.poly(starPts(6, 1, 0.55))),
  def('star8', '8-point star', (b) => b.poly(starPts(8, 1, 0.6))),
  def('star5round', 'Soft star', (b) => {
    // five tips joined by curves bowing inwards
    const pts = starPts(5, 1, 0.42);
    b.M(pts[0][0], pts[0][1]);
    for (let i = 0; i < 5; i++) {
      const tip = pts[i * 2];
      const inn = pts[i * 2 + 1];
      const nxt = pts[(i * 2 + 2) % 10];
      b.C(tip[0] * 0.55 + inn[0] * 0.45, tip[1] * 0.55 + inn[1] * 0.45, inn[0], inn[1], inn[0], inn[1]);
      b.C(inn[0], inn[1], nxt[0] * 0.55 + inn[0] * 0.45, nxt[1] * 0.55 + inn[1] * 0.45, nxt[0], nxt[1]);
    }
    b.Z();
  }),
  def('sparkle', 'Sparkle', (b) => {
    // four long tips, sides curving in towards the centre
    const k = 0.12;
    b.M(0, -1);
    b.C(k, -0.3, 0.3, -k, 1, 0);
    b.C(0.3, k, k, 0.3, 0, 1);
    b.C(-k, 0.3, -0.3, k, -1, 0);
    b.C(-0.3, -k, -k, -0.3, 0, -1);
    b.Z();
  }),
  def('twinkle', 'Twinkle', (b) => {
    // a big sparkle and a small one beside it
    const sp = (cx: number, cy: number, r: number) => {
      const k = 0.12 * r;
      b.M(cx, cy - r);
      b.C(cx + k, cy - 0.3 * r, cx + 0.3 * r, cy - k, cx + r, cy);
      b.C(cx + 0.3 * r, cy + k, cx + k, cy + 0.3 * r, cx, cy + r);
      b.C(cx - k, cy + 0.3 * r, cx - 0.3 * r, cy + k, cx - r, cy);
      b.C(cx - 0.3 * r, cy - k, cx - k, cy - 0.3 * r, cx, cy - r);
      b.Z();
    };
    sp(-0.18, 0.12, 0.85);
    sp(0.62, -0.58, 0.36);
  }),
  def('starburst', 'Starburst', (b) => b.poly(starPts(16, 1, 0.68))),
  def('spikes', 'Spikes', (b) => {
    // a spiky burst: 12 sharp tips of two lengths
    const pts: P[] = [];
    for (let i = 0; i < 24; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 12;
      const r = i % 2 ? 0.34 : i % 4 === 0 ? 1 : 0.74;
      pts.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    b.poly(pts);
  }),
  def('rays', 'Sun rays', (b) => {
    // 24 thin rays from a small hub
    for (let i = 0; i < 24; i++) {
      const a = (i * TAU) / 24;
      const r1 = i % 2 ? 0.8 : 1;
      const pa = rot([r1, -0.035], a);
      const pb = rot([r1, 0.035], a);
      b.poly([rot([0.1, -0.012], a), pa, pb, rot([0.1, 0.012], a)]);
    }
    b.circle(0, 0, 0.16);
  }),
  def('sun', 'Sun', (b) => {
    b.circle(0, 0, 0.48);
    for (let i = 0; i < 12; i++) {
      const a = (i * TAU) / 12;
      b.poly([rot([0.6, -0.075], a), rot([1, 0], a), rot([0.6, 0.075], a)]);
    }
  }),
  def('moon', 'Crescent moon', (b) => lune(b, -0.06, 0, 0.94, 0.38, -0.22, 0.78)),
  def('moonstar', 'Moon & star', (b) => {
    lune(b, -0.18, 0.05, 0.88, 0.25, -0.15, 0.72);
    b.poly(starPts(5, 0.3, 0.13, 0.55, -0.1));
  }),
  def('heart', 'Heart', (b) => heartPath(b)),
  def('bolt', 'Lightning bolt', (b) =>
    b.poly([
      [0.22, -1],
      [-0.62, 0.12],
      [-0.06, 0.12],
      [-0.3, 1],
      [0.62, -0.18],
      [0.06, -0.18],
      [0.34, -1],
    ])
  ),
  def('cloud', 'Cloud', (b) => {
    b.circle(-0.5, 0.18, 0.38);
    b.circle(-0.08, -0.12, 0.5);
    b.circle(0.45, 0.05, 0.42);
    b.circle(0.72, 0.32, 0.26);
    b.poly([
      [-0.5, 0.56],
      [0.72, 0.58],
      [0.72, 0.2],
      [-0.5, 0.2],
    ]);
  }),
  def('flower', 'Flower', (b) => {
    for (let i = 0; i < 6; i++) {
      const a = (i * TAU) / 6 - Math.PI / 2;
      const c = rot([0.6, 0], a);
      b.ellipse(c[0], c[1], 0.4, 0.25, false, a);
    }
    b.circle(0, 0, 0.17);
  }),
  def('daisy', 'Daisy', (b) => {
    for (let i = 0; i < 12; i++) {
      const a = (i * TAU) / 12;
      const c = rot([0.62, 0], a);
      b.ellipse(c[0], c[1], 0.36, 0.11, false, a);
    }
    b.circle(0, 0, 0.2);
  }),
  def('clover', 'Four-leaf clover', (b) => {
    for (let i = 0; i < 4; i++) {
      const a = (i * TAU) / 4 - Math.PI / 4;
      const s = 0.5;
      // a small heart pointing to the centre
      const pts = sample((u) => {
        const t = u * TAU;
        const x = 16 * Math.pow(Math.sin(t), 3);
        const y = -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t));
        return [x / 17, y / 17 + 0.05];
      }, 64);
      b.poly(pts.map((p) => rot([-p[1] * s + 0.47, -p[0] * s], a)));
    }
    b.stroke(
      sample((u) => [0.05 + 0.25 * u, 0.1 + 0.85 * u * u] as P, 12),
      0.08
    );
  }),
  def('butterfly', 'Butterfly', (b) => {
    for (const sx of [-1, 1]) {
      const X = (x: number) => x * sx;
      // upper wing
      b.M(X(0.04), -0.05);
      b.C(X(0.25), -0.75, X(0.95), -1.0, X(0.98), -0.55);
      b.C(X(1.0), -0.2, X(0.55), 0.02, X(0.04), 0.02);
      b.Z();
      // lower wing
      b.M(X(0.04), 0.04);
      b.C(X(0.5), 0.02, X(0.85), 0.3, X(0.7), 0.65);
      b.C(X(0.55), 0.95, X(0.15), 0.7, X(0.04), 0.2);
      b.Z();
      if (sx < 0) {
        b.ellipse(0, 0.05, 0.07, 0.55);
      }
      b.stroke(
        sample((u) => [X(0.03 + 0.3 * u), -0.45 - 0.45 * u + 0.15 * u * u] as P, 10),
        0.035
      );
    }
    // keep the body's winding when drawn twice (one call above)
  }),
  def('eye', 'Eye', (b) => {
    b.M(-1, 0);
    b.C(-0.6, -0.62, 0.6, -0.62, 1, 0);
    b.C(0.6, 0.62, -0.6, 0.62, -1, 0);
    b.Z();
    b.circle(0, 0, 0.36, true);
    b.circle(0, 0, 0.2);
  }),
  def('horus', 'Eye of Horus', (b) => {
    // brow
    b.stroke(sample((u) => [-0.8 + 1.6 * u, -0.62 - 0.12 * Math.sin(u * Math.PI)] as P, 16), 0.12, false);
    // eye outline (almond band) and pupil
    b.M(-0.85, -0.12);
    b.C(-0.45, -0.55, 0.45, -0.52, 0.9, -0.12);
    b.C(0.45, 0.24, -0.45, 0.26, -0.85, -0.12);
    b.Z();
    b.hole();
    b.M(-0.66, -0.12);
    b.C(-0.35, 0.12, 0.35, 0.12, 0.7, -0.12);
    b.C(0.35, -0.4, -0.35, -0.42, -0.66, -0.12);
    b.Z();
    b.circle(0.02, -0.15, 0.18);
    // the tear drop line and the curled tail
    b.stroke([[-0.14, 0.1], [-0.16, 0.85]], (f) => 0.11 - 0.03 * f, true);
    const tail: P[] = sample((u) => [0.12 + 0.36 * u, 0.1 + 0.45 * u] as P, 8);
    const c: P = [0.66, 0.55];
    for (let i = 1; i <= 30; i++) {
      const t = (i / 30) * 1.6 * Math.PI;
      const r = 0.18 * (1 - 0.5 * (t / (1.6 * Math.PI)));
      tail.push([c[0] - r * Math.cos(t), c[1] + r * Math.sin(t)]);
    }
    b.stroke(tail, (f) => 0.11 - 0.04 * f, true);
  }),
  def('planet', 'Planet with ring', (b) => {
    b.circle(0, 0, 0.5);
    const tilt = -0.36;
    b.ellipse(0, 0, 1, 0.3, false, tilt);
    b.ellipse(0, 0, 0.78, 0.19, true, tilt);
    // the ring passes in front of the lower half: hide the back part with the planet itself
  }),
  def('comet', 'Comet', (b) => {
    b.circle(0.52, 0.48, 0.36);
    const tail = (off: number, len: number, w: number) => {
      const a = Math.atan2(-1, -1);
      const d: P = [Math.cos(a), Math.sin(a)];
      const nrm: P = [-d[1], d[0]];
      const base: P = [0.52 + nrm[0] * off, 0.48 + nrm[1] * off];
      b.poly([
        [base[0] - nrm[0] * w, base[1] - nrm[1] * w],
        [base[0] + d[0] * len, base[1] + d[1] * len],
        [base[0] + nrm[0] * w, base[1] + nrm[1] * w],
      ]);
    };
    tail(0, 1.95, 0.34);
    tail(0.3, 1.3, 0.08);
    tail(-0.3, 1.3, 0.08);
  }),
  def('gem', 'Gem', (b) => {
    b.poly([
      [-0.55, -0.72],
      [0.55, -0.72],
      [1, -0.26],
      [-1, -0.26],
    ]);
    b.poly([
      [-1, -0.16],
      [1, -0.16],
      [0, 0.98],
    ]);
  }),
  def('diamond', 'Diamond', (b) =>
    b.poly([
      [0, -1],
      [0.68, 0],
      [0, 1],
      [-0.68, 0],
    ])
  ),
  def('cross', 'Cross', (b) =>
    b.poly([
      [-0.13, -1],
      [0.13, -1],
      [0.13, -0.5],
      [0.55, -0.5],
      [0.55, -0.24],
      [0.13, -0.24],
      [0.13, 1],
      [-0.13, 1],
      [-0.13, -0.24],
      [-0.55, -0.24],
      [-0.55, -0.5],
      [-0.13, -0.5],
    ])
  ),
  def('ankh', 'Ankh', (b) => {
    b.ellipse(0, -0.55, 0.32, 0.43);
    b.ellipse(0, -0.55, 0.17, 0.29, true);
    b.poly([
      [-0.62, -0.16],
      [0.62, -0.16],
      [0.62, 0.05],
      [-0.62, 0.05],
    ]);
    b.poly([
      [-0.12, -0.16],
      [0.12, -0.16],
      [0.16, 1],
      [-0.16, 1],
    ]);
  }),
  def('infinity', 'Infinity', (b) => {
    const pts = sample((u) => {
      const t = u * TAU;
      const d = 1 + Math.sin(t) * Math.sin(t);
      return [(0.98 * Math.cos(t)) / d, (0.98 * Math.sin(t) * Math.cos(t)) / d] as P;
    }, 120);
    b.stroke(pts, 0.17, true);
  }),
  def('note', 'Music notes', (b) => {
    b.ellipse(-0.55, 0.62, 0.3, 0.21, false, -0.4);
    b.ellipse(0.5, 0.45, 0.3, 0.21, false, -0.4);
    b.poly([
      [-0.33, 0.6],
      [-0.25, 0.6],
      [-0.25, -0.62],
      [-0.33, -0.62],
    ]);
    b.poly([
      [0.72, 0.43],
      [0.8, 0.43],
      [0.8, -0.85],
      [0.72, -0.85],
    ]);
    b.poly([
      [-0.33, -0.62],
      [0.8, -0.85],
      [0.8, -0.6],
      [-0.33, -0.37],
    ]);
  }),
  def('flame', 'Flame', (b) => {
    b.M(0.05, -1);
    b.C(0.15, -0.55, 0.7, -0.35, 0.7, 0.3);
    b.C(0.7, 0.75, 0.38, 1, 0, 1);
    b.C(-0.38, 1, -0.7, 0.75, -0.7, 0.3);
    b.C(-0.7, -0.05, -0.45, -0.3, -0.35, -0.55);
    b.C(-0.25, -0.3, -0.18, -0.2, -0.1, -0.15);
    b.C(-0.05, -0.45, 0.05, -0.7, 0.05, -1);
    b.Z();
    // inner flame (a hole)
    b.M(0.02, 0.92);
    b.C(-0.25, 0.92, -0.38, 0.72, -0.38, 0.5);
    b.C(-0.38, 0.25, -0.15, 0.12, -0.05, -0.12);
    b.C(0.1, 0.12, 0.38, 0.3, 0.38, 0.55);
    b.C(0.38, 0.75, 0.25, 0.92, 0.02, 0.92);
    b.Z();
  }, 'evenodd'),
  def('drop', 'Droplet', (b) => {
    b.M(0, -1);
    b.C(0.2, -0.55, 0.68, -0.12, 0.68, 0.32);
    b.C(0.68, 0.72, 0.38, 1, 0, 1);
    b.C(-0.38, 1, -0.68, 0.72, -0.68, 0.32);
    b.C(-0.68, -0.12, -0.2, -0.55, 0, -1);
    b.Z();
  }),
  def('snowflake', 'Snowflake', (b) => {
    for (let i = 0; i < 6; i++) {
      const a = (i * TAU) / 6 - Math.PI / 2;
      const R = (p: P) => rot(p, a);
      b.stroke([R([0, 0]), R([0.95, 0])], 0.11);
      b.stroke([R([0.5, 0]), R([0.75, -0.22])], 0.09);
      b.stroke([R([0.5, 0]), R([0.75, 0.22])], 0.09);
      b.stroke([R([0.25, 0]), R([0.4, -0.14])], 0.08);
      b.stroke([R([0.25, 0]), R([0.4, 0.14])], 0.08);
    }
  }),
  def('arrow', 'Arrow', (b) =>
    b.poly([
      [-1, -0.2],
      [0.2, -0.2],
      [0.2, -0.6],
      [1, 0],
      [0.2, 0.6],
      [0.2, 0.2],
      [-1, 0.2],
    ])
  ),
  def('crown', 'Crown', (b) => {
    b.poly([
      [-0.85, 0.55],
      [-0.95, -0.38],
      [-0.48, 0.02],
      [0, -0.62],
      [0.48, 0.02],
      [0.95, -0.38],
      [0.85, 0.55],
    ]);
    b.poly([
      [-0.85, 0.65],
      [0.85, 0.65],
      [0.85, 0.82],
      [-0.85, 0.82],
    ]);
    b.circle(-0.95, -0.47, 0.11);
    b.circle(0, -0.72, 0.12);
    b.circle(0.95, -0.47, 0.11);
  }),
  def('spiral', 'Spiral', (b) => {
    const pts = sample((u) => {
      const t = u * 3.2 * TAU;
      const r = 0.06 + 0.86 * u;
      return [r * Math.cos(t), r * Math.sin(t)] as P;
    }, 160);
    b.stroke(pts, (f) => 0.07 + 0.08 * f);
  }),
  def('yinyang', 'Yin-yang', (b) => {
    b.circle(0, 0, 1);
    b.circle(0, 0, 0.9, true);
    // the dark half
    const R = 0.9;
    b.arc(0, 0, R, R, -Math.PI / 2, Math.PI / 2, true);
    b.arc(0, R / 2, R / 2, R / 2, Math.PI / 2, (3 * Math.PI) / 2);
    b.arc(0, -R / 2, R / 2, R / 2, Math.PI / 2, -Math.PI / 2);
    b.Z();
    b.circle(0, R / 2, 0.13, true);
    b.circle(0, -R / 2, 0.13);
  }),
  def('peace', 'Peace', (b) => {
    b.circle(0, 0, 1);
    b.circle(0, 0, 0.82, true);
    const w = 0.09;
    b.poly([
      [-w, -0.85],
      [w, -0.85],
      [w, 0.85],
      [-w, 0.85],
    ]);
    for (const s of [-1, 1]) {
      const a = Math.PI / 2 + s * (Math.PI / 4);
      const e = rot([0.85, 0], a);
      const n: P = [-Math.sin(a) * w, Math.cos(a) * w];
      b.poly([
        [-n[0], -n[1]],
        [e[0] - n[0], e[1] - n[1]],
        [e[0] + n[0], e[1] + n[1]],
        [n[0], n[1]],
      ]);
    }
  }),
  def('smiley', 'Smiley', (b) => {
    b.circle(0, 0, 1);
    b.ellipse(-0.33, -0.28, 0.11, 0.19, true);
    b.ellipse(0.33, -0.28, 0.11, 0.19, true);
    b.band(0, 0, 0.55, 0.13, Math.PI * 0.18, Math.PI * 0.82, true);
  }),
  def('wing', 'Wing', (b) => {
    b.M(-0.95, -0.25);
    b.C(-0.5, -0.95, 0.5, -0.95, 1, -0.6);
    // feathers along the lower edge, longest at the tip
    const tips: P[] = [
      [0.95, -0.25],
      [0.75, 0.15],
      [0.5, 0.45],
      [0.22, 0.65],
      [-0.08, 0.72],
      [-0.38, 0.6],
    ];
    let prev: P = [1, -0.6];
    for (const tp of tips) {
      b.C(prev[0] + 0.05, prev[1] + 0.25, tp[0] + 0.1, tp[1] - 0.05, tp[0], tp[1]);
      const back: P = [tp[0] - 0.12, tp[1] - 0.22];
      b.C(tp[0] - 0.08, tp[1] - 0.02, back[0] + 0.05, back[1] + 0.06, back[0], back[1]);
      prev = back;
    }
    b.C(-0.6, 0.35, -0.9, 0.1, -0.95, -0.25);
    b.Z();
  }),
  def('triangle', 'Triangle', (b) =>
    b.poly([
      [0, -1],
      [0.92, 0.66],
      [-0.92, 0.66],
    ])
  ),
  def('hexagram', 'Hexagram', (b) => b.poly(starPts(6, 1, 0.577))),
  def('hexagon', 'Hexagon', (b) => b.poly(Array.from({ length: 6 }, (_, i) => rot([1, 0], (i * TAU) / 6 - Math.PI / 2)))),
  def('circle', 'Circle', (b) => b.circle(0, 0, 1)),
  def('ring', 'Ring', (b) => {
    b.circle(0, 0, 1);
    b.circle(0, 0, 0.72, true);
  }),
  def('asterisk', 'Asterisk', (b) => {
    for (let i = 0; i < 3; i++) {
      const a = (i * Math.PI) / 3 + Math.PI / 2;
      b.stroke([rot([-0.9, 0], a), rot([0.9, 0], a)], 0.24);
    }
  }),
  def('cherry', 'Cherries', (b) => {
    b.circle(-0.42, 0.52, 0.38);
    b.circle(0.45, 0.42, 0.38);
    b.stroke(sample((u) => [-0.38 + 0.55 * u, 0.2 - 1.0 * u + 0.2 * u * u] as P, 12), 0.07, true);
    b.stroke(sample((u) => [0.42 - 0.25 * u, 0.1 - 0.9 * u + 0.1 * u * u] as P, 12), 0.07, true);
    b.ellipse(0.38, -0.78, 0.26, 0.11, false, -0.35);
  }),
  def('lips', 'Lips', (b) => {
    b.M(-1, 0);
    b.C(-0.65, -0.35, -0.35, -0.55, -0.12, -0.42);
    b.C(-0.05, -0.38, 0.05, -0.38, 0.12, -0.42);
    b.C(0.35, -0.55, 0.65, -0.35, 1, 0);
    b.C(0.6, 0.55, -0.6, 0.55, -1, 0);
    b.Z();
    // the parting line (a thin hole)
    b.M(-0.86, 0.0);
    b.C(-0.4, 0.12, 0.4, 0.12, 0.86, 0.0);
    b.C(0.4, 0.06, -0.4, 0.06, -0.86, 0.0);
    b.Z();
  }, 'evenodd'),
  // ---- 2026-12-29: new bottom symbols (complete, smooth shapes; filled or outlined) ---------------------
  // Flora & nature
  def('rose', 'Rose', (b) => {
    // a bloom seen from above: a thick spiral of petals, on a stem with two leaves
    const pts = sample((u) => {
      const t = u * 2.45 * TAU;
      const r = 0.05 + 0.58 * u;
      return [Math.cos(t - 0.6) * r, -0.18 + Math.sin(t - 0.6) * r * 0.94] as P;
    }, 120);
    b.stroke(pts, (f) => 0.07 + 0.25 * f * f, true);
    b.stroke(sample((u) => [0.02 + 0.05 * u * u, 0.32 + 0.62 * u] as P, 10), 0.1, true);
    leafBetween(b, 0.03, 0.72, -0.58, 0.46, 0.18);
    leafBetween(b, 0.04, 0.6, 0.62, 0.32, 0.16);
  }),
  def('tulip', 'Tulip', (b) => {
    b.M(-0.62, -0.8);
    b.C(-0.76, -0.35, -0.5, 0.12, 0, 0.16);
    b.C(0.5, 0.12, 0.76, -0.35, 0.62, -0.8);
    b.C(0.55, -0.62, 0.4, -0.58, 0.28, -0.6);
    b.C(0.24, -0.78, 0.12, -0.94, 0, -1.0);
    b.C(-0.12, -0.94, -0.24, -0.78, -0.28, -0.6);
    b.C(-0.4, -0.58, -0.55, -0.62, -0.62, -0.8);
    b.Z();
    b.stroke(sample((u) => [0.02 * Math.sin(u * 2), 0.1 + 0.85 * u] as P, 10), 0.1, true);
    leafBetween(b, 0.0, 0.72, -0.62, 0.3, 0.17);
    leafBetween(b, 0.0, 0.62, 0.62, 0.22, 0.16);
  }),
  def('lotus', 'Lotus', (b) => {
    const base: P = [0, 0.62];
    petalUp(b, base[0], base[1], 1.24, 0.3, 0);
    for (const s of [-1, 1]) {
      petalUp(b, base[0], base[1], 1.1, 0.27, s * 0.56);
      petalUp(b, base[0], base[1], 0.92, 0.24, s * 1.1);
      petalUp(b, base[0], base[1], 0.7, 0.21, s * 1.62);
    }
    b.stroke(sample((u) => [-0.72 + 1.44 * u, 0.86 + 0.06 * Math.sin(u * Math.PI * 2)] as P, 16), 0.1, true);
  }),
  def('blossom', 'Cherry blossom', (b) => {
    const petal = (ang: number) => {
      const T = (x: number, y: number): P => rot([x, y], ang);
      const p0 = T(0, 0.02);
      const p1 = T(-0.42, -0.12);
      const p2 = T(-0.6, -0.62);
      const p3 = T(-0.28, -0.92);
      const p4 = T(-0.14, -1.02);
      const p5 = T(-0.04, -0.94);
      const p6 = T(0, -0.78);
      const p7 = T(0.04, -0.94);
      const p8 = T(0.14, -1.02);
      const p9 = T(0.28, -0.92);
      const p10 = T(0.6, -0.62);
      const p11 = T(0.42, -0.12);
      b.M(p0[0], p0[1]);
      b.C(p1[0], p1[1], p2[0], p2[1], p3[0], p3[1]);
      b.C(p4[0], p4[1], p5[0], p5[1], p6[0], p6[1]);
      b.C(p7[0], p7[1], p8[0], p8[1], p9[0], p9[1]);
      b.C(p10[0], p10[1], p11[0], p11[1], p0[0], p0[1]);
      b.Z();
    };
    for (let i = 0; i < 5; i++) petal((i * TAU) / 5);
    b.hole();
    b.circle(0, 0, 0.16);
  }),
  def('leaf', 'Leaf', (b) => {
    leafBetween(b, 0.62, 0.92, -0.68, -0.86, 0.46);
    b.hole();
    leafBetween(b, 0.5, 0.82, -0.55, -0.72, 0.035);
    b.stroke([[0.62, 0.92], [0.86, 1.0]], 0.1, true);
  }),
  def('palm', 'Palm tree', (b) => {
    b.stroke(sample((u) => [0.12 - 0.3 * u * u, 0.98 - 1.25 * u] as P, 14), (f) => 0.26 - 0.12 * f, true);
    const crown: P = [-0.18, -0.3];
    const fronds: Array<[number, number, number]> = [
      [-0.98, 0.12, 0.17],
      [-0.78, -0.55, 0.16],
      [-0.08, -1.0, 0.16],
      [0.66, -0.68, 0.16],
      [0.98, 0.02, 0.17],
      [0.72, 0.5, 0.14],
      [-0.66, 0.52, 0.14],
    ];
    for (const [x, y, w] of fronds) leafBetween(b, crown[0], crown[1], x, y, w);
    b.circle(crown[0], crown[1], 0.12);
  }),
  def('cactus', 'Cactus', (b) => {
    b.M(-0.26, 0.98);
    b.L(-0.26, -0.28);
    b.arc(0, -0.28, 0.26, 0.26, Math.PI, TAU);
    b.L(0.26, 0.98);
    b.Z();
    b.stroke([[-0.56, -0.12], [-0.56, 0.42], [-0.2, 0.42]], 0.26, true);
    b.stroke([[0.56, 0.08], [0.56, 0.62], [0.2, 0.62]], 0.26, true);
    b.circle(0.02, -0.68, 0.13);
  }),
  def('mushroom', 'Mushroom', (b) => {
    b.M(-0.96, 0.08);
    b.C(-0.96, -0.9, 0.96, -0.9, 0.96, 0.08);
    b.C(0.55, 0.26, -0.55, 0.26, -0.96, 0.08);
    b.Z();
    b.M(-0.24, 0.16);
    b.C(-0.2, 0.45, -0.3, 0.72, -0.32, 0.94);
    b.C(-0.12, 1.02, 0.12, 1.02, 0.32, 0.94);
    b.C(0.3, 0.72, 0.2, 0.45, 0.24, 0.16);
    b.Z();
    b.hole();
    b.circle(-0.38, -0.28, 0.15);
    b.hole();
    b.circle(0.24, -0.42, 0.2);
    b.hole();
    b.circle(0.58, 0.0, 0.11);
  }),
  def('sprout', 'Sprout', (b) => {
    b.stroke(sample((u) => [0.06 * Math.sin(u * 2.4), 0.95 - 1.15 * u] as P, 12), 0.13, true);
    leafBetween(b, 0.03, 0.25, -0.92, -0.42, 0.3);
    leafBetween(b, 0.03, 0.02, 0.88, -0.82, 0.28);
    b.M(-0.85, 0.98);
    b.C(-0.4, 0.78, 0.4, 0.78, 0.85, 0.98);
    b.Z();
  }),
  def('shell', 'Seashell', (b) => {
    const hx = 0;
    const hy = 0.92;
    const R = 1.82;
    const a0 = (-122 * Math.PI) / 180;
    const a1 = (-58 * Math.PI) / 180;
    const at = (a: number, r: number): P => [hx + Math.cos(a) * r, hy + Math.sin(a) * r];
    const p0 = at(a0, R);
    b.M(hx, hy);
    b.L(p0[0], p0[1]);
    const n = 5;
    for (let i = 0; i < n; i++) {
      const s = a0 + ((a1 - a0) * i) / n;
      const e = a0 + ((a1 - a0) * (i + 1)) / n;
      const c1 = at(s + (e - s) / 3, R + 0.2);
      const c2 = at(s + ((e - s) * 2) / 3, R + 0.2);
      const pe = at(e, R);
      b.C(c1[0], c1[1], c2[0], c2[1], pe[0], pe[1]);
    }
    b.C(0.35, 0.55, 0.18, 0.75, hx, hy);
    b.Z();
    b.M(-0.17, 0.84);
    b.C(-0.14, 1.0, 0.14, 1.0, 0.17, 0.84);
    b.Z();
    for (const a of [-108, -90, -72]) {
      const rad = (a * Math.PI) / 180;
      b.hole();
      b.poly(ribbon([at(rad, 0.22), at(rad, 0.8), at(rad, 1.55)], (f) => 0.05 + 0.07 * Math.sin(f * Math.PI)));
    }
  }),
  def('starfish', 'Starfish', (b) => {
    for (let i = 0; i < 5; i++) {
      const a = (i * TAU) / 5 - Math.PI / 2;
      b.stroke([rot([0, 0], a), rot([0.92, 0], a)], (f) => 0.34 - 0.22 * f, true);
    }
    b.circle(0, 0, 0.34);
    for (let i = 0; i < 5; i++) {
      const a = (i * TAU) / 5 - Math.PI / 2;
      const p = rot([0.58, 0], a);
      b.hole();
      b.circle(p[0], p[1], 0.055);
    }
  }),
  def('wave', 'Ocean wave', (b) => {
    b.M(-1.0, 0.72);
    b.C(-1.0, 0.05, -0.55, -0.78, 0.08, -0.86);
    b.C(0.62, -0.92, 1.0, -0.52, 0.96, -0.12);
    b.C(0.93, 0.16, 0.66, 0.28, 0.52, 0.12);
    b.C(0.42, 0.0, 0.5, -0.2, 0.4, -0.32);
    b.C(0.28, -0.46, 0.0, -0.44, -0.12, -0.24);
    b.C(-0.26, 0.0, -0.18, 0.4, 0.12, 0.72);
    b.Z();
    b.stroke(sample((u) => [-0.86 + 1.72 * u, 0.82 + 0.07 * Math.sin(u * TAU * 1.5)] as P, 24), 0.13, true);
  }),
  // Space & sky
  def('moonphases', 'Moon phases', (b) => {
    // crescent, half, full
    lune(b, -0.66, 0, 0.3, -0.53, -0.05, 0.26);
    b.M(0, -0.3);
    b.arc(0, 0, 0.3, 0.3, -Math.PI / 2, -1.5 * Math.PI);
    b.Z();
    b.circle(0.66, 0, 0.3);
  }),
  def('eclipse', 'Eclipse', (b) => {
    b.circle(0, 0, 0.66);
    b.circle(0, 0, 0.5, true);
    for (let i = 0; i < 12; i++) {
      const a = (i * TAU) / 12;
      const long = i % 2 === 0;
      const r0 = 0.74;
      const r1 = long ? 1.04 : 0.92;
      b.poly([rot([r0, -0.055], a), rot([r1, 0], a), rot([r0, 0.055], a)]);
    }
  }),
  def('galaxy', 'Galaxy', (b) => {
    for (const off of [0, Math.PI]) {
      const pts = sample((u) => {
        const t = u * 1.5 * TAU;
        const r = 0.08 + 0.78 * u;
        return [Math.cos(t + off) * r, Math.sin(t + off) * r] as P;
      }, 90);
      b.stroke(pts, (f) => 0.03 + 0.14 * Math.sin(f * Math.PI), true);
    }
    b.circle(0, 0, 0.17);
    b.circle(0.62, -0.5, 0.07);
    b.circle(-0.55, 0.55, 0.06);
  }),
  def('shootingstar', 'Shooting star', (b) => {
    b.poly(starPts(5, 0.46, 0.2, 0.42, -0.4));
    for (const off of [-0.24, 0, 0.24]) {
      const n: P = [0.707, 0.707];
      const start: P = [0.3 + n[0] * off * 0.6, -0.28 + n[1] * off * 0.6];
      const end: P = [-0.85 + n[0] * off, 0.72 + n[1] * off];
      b.stroke(
        sample((u) => [start[0] + (end[0] - start[0]) * u + 0.06 * Math.sin(u * Math.PI), start[1] + (end[1] - start[1]) * u] as P, 16),
        (f) => 0.02 + 0.1 * Math.sin(f * Math.PI),
        true
      );
    }
  }),
  def('constellation', 'Constellation', (b) => {
    const pts: P[] = [
      [-0.82, -0.42],
      [-0.34, 0.02],
      [-0.02, -0.62],
      [0.4, -0.12],
      [0.82, -0.5],
      [0.58, 0.48],
      [0.02, 0.68],
      [-0.52, 0.62],
    ];
    const links: Array<[number, number]> = [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 4],
      [3, 5],
      [5, 6],
      [6, 7],
      [7, 1],
    ];
    for (const [i, j] of links) b.stroke([pts[i], pts[j]], 0.045, false);
    for (const p of pts) b.circle(p[0], p[1], 0.11);
  }),
  def('rocket', 'Rocket', (b) => {
    b.M(0, -1.0);
    b.C(0.34, -0.62, 0.42, -0.2, 0.38, 0.38);
    b.L(-0.38, 0.38);
    b.C(-0.42, -0.2, -0.34, -0.62, 0, -1.0);
    b.Z();
    b.M(-0.36, 0.06);
    b.C(-0.72, 0.24, -0.86, 0.52, -0.82, 0.72);
    b.L(-0.38, 0.46);
    b.Z();
    b.M(0.36, 0.06);
    b.C(0.72, 0.24, 0.86, 0.52, 0.82, 0.72);
    b.L(0.38, 0.46);
    b.Z();
    b.hole();
    b.circle(0, -0.24, 0.16);
    b.M(-0.23, 0.44);
    b.C(-0.22, 0.7, -0.06, 0.86, 0, 1.02);
    b.C(0.06, 0.86, 0.22, 0.7, 0.23, 0.44);
    b.Z();
  }),
  def('ufo', 'UFO', (b) => {
    b.M(-0.46, 0.0);
    b.C(-0.46, -0.9, 0.46, -0.9, 0.46, 0.0);
    b.Z();
    b.ellipse(0, 0.08, 1.0, 0.32);
    for (const x of [-0.52, 0, 0.52]) {
      b.hole();
      b.circle(x, 0.1, 0.1);
    }
  }),
  def('atom', 'Atom', (b) => {
    for (let i = 0; i < 3; i++) {
      const tilt = (i * Math.PI) / 3;
      b.ellipse(0, 0, 0.98, 0.34, false, tilt);
      b.ellipse(0, 0, 0.86, 0.23, true, tilt);
    }
    b.circle(0, 0, 0.18);
  }),
  // Objects & keepsakes
  def('cupid', 'Heart & arrow', (b) => {
    heartPath(b, 0.82, 0, 0.06);
    const u: P = [Math.SQRT1_2, -Math.SQRT1_2];
    const n: P = [Math.SQRT1_2, Math.SQRT1_2];
    const S: P = [-0.8, 0.8];
    const T: P = [0.88, -0.88];
    const at = (a: number, w: number): P[] => {
      const p0: P = [S[0] + u[0] * a, S[1] + u[1] * a];
      const p1: P = [S[0] + u[0] * (a + 1.8), S[1] + u[1] * (a + 1.8)];
      return [
        [p0[0] + n[0] * w, p0[1] + n[1] * w],
        [p1[0] + n[0] * w, p1[1] + n[1] * w],
        [p1[0] - n[0] * w, p1[1] - n[1] * w],
        [p0[0] - n[0] * w, p0[1] - n[1] * w],
      ];
    };
    b.hole();
    b.poly(at(0.1, 0.085));
    const B: P = [T[0] - u[0] * 0.4, T[1] - u[1] * 0.4];
    b.poly([T, [B[0] + n[0] * 0.26, B[1] + n[1] * 0.26], [B[0] - n[0] * 0.26, B[1] - n[1] * 0.26]]);
    for (const s of [-1, 1]) {
      const A: P = [S[0] + u[0] * 0.18, S[1] + u[1] * 0.18];
      const F: P = [S[0] - u[0] * 0.14, S[1] - u[1] * 0.14];
      b.poly([A, [F[0] + n[0] * 0.3 * s, F[1] + n[1] * 0.3 * s], [A[0] + n[0] * 0.22 * s, A[1] + n[1] * 0.22 * s]]);
    }
  }),
  def('bow', 'Ribbon bow', (b) => {
    for (const sx of [-1, 1]) {
      const X = (x: number) => x * sx;
      b.M(X(0.02), 0.0);
      b.C(X(0.25), -0.62, X(0.9), -0.68, X(0.95), -0.16);
      b.C(X(0.98), 0.32, X(0.45), 0.45, X(0.02), 0.0);
      b.Z();
      b.M(X(0.05), 0.12);
      b.C(X(0.22), 0.45, X(0.42), 0.72, X(0.62), 0.96);
      b.L(X(0.36), 0.86);
      b.L(X(0.26), 1.0);
      b.C(X(0.1), 0.68, X(-0.04), 0.42, X(-0.06), 0.16);
      b.Z();
    }
    b.circle(0, 0.02, 0.19);
  }),
  def('key', 'Key', (b) => {
    b.circle(0, -0.58, 0.34);
    b.circle(0, -0.58, 0.17, true);
    b.stroke([[0, -0.24], [0, 0.96]], 0.15, false);
    b.poly([[0.04, 0.42], [0.42, 0.42], [0.42, 0.6], [0.04, 0.6]]);
    b.poly([[0.04, 0.72], [0.3, 0.72], [0.3, 0.88], [0.04, 0.88]]);
    b.circle(0, -0.22, 0.1);
  }),
  def('lock', 'Padlock', (b) => {
    b.band(0, -0.18, 0.38, 0.18, Math.PI, TAU);
    rrect(b, -0.64, -0.16, 0.64, 0.88, 0.2);
    b.hole();
    b.circle(0, 0.28, 0.14);
    b.hole();
    b.poly([[-0.07, 0.34], [0.07, 0.34], [0.11, 0.62], [-0.11, 0.62]]);
  }),
  def('tiara', 'Tiara', (b) => {
    b.M(-0.92, 0.6);
    b.C(-0.92, 0.3, -0.84, 0.02, -0.62, -0.18);
    b.C(-0.42, -0.02, -0.2, 0.02, 0, -0.06);
    b.C(0.2, 0.02, 0.42, -0.02, 0.62, -0.18);
    b.C(0.84, 0.02, 0.92, 0.3, 0.92, 0.6);
    b.C(0.6, 0.72, -0.6, 0.72, -0.92, 0.6);
    b.Z();
    b.M(-0.3, -0.02);
    b.C(-0.24, -0.45, -0.1, -0.8, 0, -0.96);
    b.C(0.1, -0.8, 0.24, -0.45, 0.3, -0.02);
    b.Z();
    for (const sx of [-1, 1]) {
      b.M(sx * 0.56, 0.05);
      b.C(sx * 0.6, -0.2, sx * 0.64, -0.42, sx * 0.66, -0.56);
      b.C(sx * 0.78, -0.34, sx * 0.86, -0.1, sx * 0.86, 0.2);
      b.Z();
    }
    for (const x of [-0.5, 0, 0.5]) {
      b.hole();
      b.circle(x, 0.38, 0.09);
    }
    b.circle(-0.66, -0.62, 0.1);
    b.circle(0, -1.0, 0.11);
    b.circle(0.66, -0.62, 0.1);
  }),
  def('diamondring', 'Engagement ring', (b) => {
    b.circle(0, 0.34, 0.52);
    b.circle(0, 0.34, 0.38, true);
    b.poly([[-0.44, -0.5], [-0.3, -0.74], [0.3, -0.74], [0.44, -0.5], [0, -0.08]]);
    b.hole();
    b.poly([[-0.3, -0.68], [0.3, -0.68], [0.38, -0.52], [-0.38, -0.52]]);
  }),
  def('hourglass', 'Hourglass', (b) => {
    b.M(-0.56, -0.62);
    b.C(-0.56, -0.2, -0.08, -0.12, -0.08, 0);
    b.C(-0.08, 0.12, -0.56, 0.2, -0.56, 0.62);
    b.L(0.56, 0.62);
    b.C(0.56, 0.2, 0.08, 0.12, 0.08, 0);
    b.C(0.08, -0.12, 0.56, -0.2, 0.56, -0.62);
    b.Z();
    rrect(b, -0.72, -0.86, 0.72, -0.64, 0.08);
    rrect(b, -0.72, 0.64, 0.72, 0.86, 0.08);
  }),
  def('watch', 'Pocket watch', (b) => {
    b.circle(0, -0.68, 0.2);
    b.circle(0, -0.68, 0.09, true);
    rrect(b, -0.1, -0.52, 0.1, -0.34, 0.04);
    b.circle(0, 0.2, 0.68);
    b.circle(0, 0.2, 0.54, true);
    b.stroke([[0, 0.2], [0, -0.16]], 0.09, true);
    b.stroke([[0, 0.2], [0.26, 0.32]], 0.09, true);
    b.circle(0, 0.2, 0.08);
  }),
  def('compass', 'Compass', (b) => {
    b.circle(0, 0, 0.96);
    b.circle(0, 0, 0.84, true);
    const pts: P[] = [];
    for (let i = 0; i < 16; i++) {
      const a = (i * TAU) / 16 - Math.PI / 2;
      const r = i % 2 === 0 ? (i % 4 === 0 ? 0.72 : 0.42) : 0.16;
      pts.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    b.poly(pts);
    b.circle(0, 0, 0.1);
  }),
  def('anchor', 'Anchor', (b) => {
    b.circle(0, -0.78, 0.2);
    b.circle(0, -0.78, 0.1, true);
    rrect(b, -0.075, -0.6, 0.075, 0.82, 0.05);
    rrect(b, -0.52, -0.36, 0.52, -0.22, 0.06);
    b.band(0, 0.08, 0.72, 0.18, Math.PI * 0.12, Math.PI * 0.88);
    b.poly([[0.62, 0.18], [0.96, -0.06], [0.74, 0.42]]);
    b.poly([[-0.62, 0.18], [-0.96, -0.06], [-0.74, 0.42]]);
  }),
  def('helm', 'Ship wheel', (b) => {
    b.circle(0, 0, 0.9);
    b.circle(0, 0, 0.74, true);
    b.circle(0, 0, 0.34);
    b.circle(0, 0, 0.16, true);
    for (let i = 0; i < 8; i++) {
      const a = (i * TAU) / 8 + Math.PI / 8;
      const R = (p: P) => rot(p, a);
      b.poly([R([0.05, -0.07]), R([0.96, -0.07]), R([0.96, 0.07]), R([0.05, 0.07])]);
      const k = R([0.98, 0]);
      b.circle(k[0], k[1], 0.12);
    }
  }),
  def('sailboat', 'Sailboat', (b) => {
    b.M(-0.96, 0.5);
    b.L(0.96, 0.5);
    b.C(0.86, 0.78, 0.58, 0.9, 0.36, 0.9);
    b.L(-0.36, 0.9);
    b.C(-0.58, 0.9, -0.86, 0.78, -0.96, 0.5);
    b.Z();
    rrect(b, -0.04, -0.96, 0.06, 0.5, 0.03);
    b.M(0.08, -0.9);
    b.C(0.5, -0.58, 0.72, -0.16, 0.74, 0.4);
    b.L(0.08, 0.4);
    b.Z();
    b.M(-0.08, -0.7);
    b.C(-0.36, -0.36, -0.56, 0.0, -0.64, 0.4);
    b.L(-0.08, 0.4);
    b.Z();
  }),
  def('lighthouse', 'Lighthouse', (b) => {
    b.M(-0.3, -0.28);
    b.L(0.3, -0.28);
    b.L(0.55, 0.82);
    b.L(-0.55, 0.82);
    b.Z();
    for (const [y0, y1] of [
      [0.02, 0.18],
      [0.38, 0.54],
    ]) {
      const w0 = 0.3 + ((y0 + 0.28) / 1.1) * 0.25;
      const w1 = 0.3 + ((y1 + 0.28) / 1.1) * 0.25;
      b.hole();
      b.poly([[-w0, y0], [w0, y0], [w1, y1], [-w1, y1]]);
    }
    rrect(b, -0.42, -0.36, 0.42, -0.24, 0.05);
    rrect(b, -0.32, -0.62, 0.32, -0.34, 0.05);
    b.arc(0, -0.62, 0.38, 0.24, Math.PI, TAU);
    b.circle(0, -0.9, 0.08);
    b.poly([[0.34, -0.52], [1.0, -0.72], [1.0, -0.3]]);
    b.poly([[-0.34, -0.52], [-1.0, -0.72], [-1.0, -0.3]]);
    rrect(b, -0.74, 0.8, 0.74, 0.96, 0.07);
  }),
  // Play & treats
  def('balloon', 'Hot air balloon', (b) => {
    b.M(0, -0.98);
    b.C(0.68, -0.98, 0.94, -0.4, 0.78, 0.12);
    b.C(0.68, 0.46, 0.32, 0.62, 0.16, 0.76);
    b.L(-0.16, 0.76);
    b.C(-0.32, 0.62, -0.68, 0.46, -0.78, 0.12);
    b.C(-0.94, -0.4, -0.68, -0.98, 0, -0.98);
    b.Z();
    b.stroke([[-0.14, 0.74], [-0.12, 0.92]], 0.05, false);
    b.stroke([[0.14, 0.74], [0.12, 0.92]], 0.05, false);
    rrect(b, -0.22, 0.88, 0.22, 1.02, 0.06);
    for (const sx of [-1, 1]) {
      b.hole();
      b.poly(ribbon(sample((u) => [sx * 0.34 * Math.sin(u * Math.PI), -0.95 + 1.68 * u] as P, 20), 0.055));
    }
  }),
  def('gift', 'Gift', (b) => {
    rrect(b, -0.78, -0.14, 0.78, 0.86, 0.08);
    rrect(b, -0.9, -0.44, 0.9, -0.14, 0.08);
    b.hole();
    b.poly([[-0.86, -0.16], [0.86, -0.16], [0.86, -0.11], [-0.86, -0.11]]);
    for (const x of [-0.2, 0.08]) {
      b.hole();
      b.poly([[x, -0.42], [x + 0.12, -0.42], [x + 0.12, 0.84], [x, 0.84]]);
    }
    for (const sx of [-1, 1]) b.ellipse(sx * 0.32, -0.62, 0.34, 0.18, false, sx * -0.4);
    b.circle(0, -0.58, 0.14);
  }),
  def('champagne', 'Champagne', (b) => {
    b.M(-0.78, -0.5);
    b.C(-0.72, -0.16, -0.36, -0.02, 0, -0.02);
    b.C(0.36, -0.02, 0.72, -0.16, 0.78, -0.5);
    b.Z();
    rrect(b, -0.05, -0.02, 0.05, 0.68, 0.03);
    b.ellipse(0, 0.78, 0.46, 0.12);
    b.circle(-0.22, -0.78, 0.07);
    b.circle(0.06, -0.9, 0.09);
    b.circle(0.26, -0.72, 0.06);
  }),
  def('cocktail', 'Cocktail', (b) => {
    b.M(-0.82, -0.74);
    b.L(0.82, -0.74);
    b.L(0.08, 0.04);
    b.L(-0.08, 0.04);
    b.Z();
    rrect(b, -0.045, 0.0, 0.045, 0.66, 0.02);
    b.ellipse(0, 0.76, 0.42, 0.11);
    b.hole();
    b.circle(0.12, -0.32, 0.14);
    b.hole();
    b.poly(ribbon([[-0.02, -0.38], [0.36, -0.52]], 0.045));
  }),
  def('teacup', 'Teacup', (b) => {
    b.M(-0.72, -0.28);
    b.L(0.72, -0.28);
    b.C(0.68, 0.26, 0.4, 0.56, 0, 0.56);
    b.C(-0.4, 0.56, -0.68, 0.26, -0.72, -0.28);
    b.Z();
    b.band(0.64, 0.1, 0.28, 0.14, -Math.PI / 2, Math.PI / 2);
    b.ellipse(0, 0.72, 0.88, 0.12);
    for (const x of [-0.22, 0.18]) {
      b.stroke(
        sample((u) => [x + 0.08 * Math.sin(u * 4), -0.46 - 0.46 * u] as P, 14),
        (f) => 0.03 + 0.07 * Math.sin(f * Math.PI),
        true
      );
    }
  }),
  def('icecream', 'Ice cream', (b) => {
    b.M(-0.48, -0.04);
    b.L(0.48, -0.04);
    b.L(0.06, 0.98);
    b.C(0.03, 1.04, -0.03, 1.04, -0.06, 0.98);
    b.Z();
    b.circle(0, -0.38, 0.52);
    b.circle(0.06, -0.96, 0.13);
    for (const [x0, y0, x1, y1] of [
      [-0.34, 0.14, 0.2, 0.66],
      [0.1, 0.16, -0.26, 0.62],
    ]) {
      b.hole();
      b.poly(ribbon([[x0, y0], [x1, y1]], 0.05));
    }
  }),
  def('lollipop', 'Lollipop', (b) => {
    b.circle(0, -0.28, 0.66);
    rrect(b, -0.065, 0.3, 0.065, 1.0, 0.05);
    const pts = sample((u) => {
      const t = u * 2.1 * TAU;
      const r = 0.05 + 0.5 * u;
      return [Math.cos(t) * r, -0.28 + Math.sin(t) * r] as P;
    }, 90);
    b.hole();
    b.poly(ribbon(pts, (f) => 0.02 + 0.09 * Math.sin(f * Math.PI)));
  }),
  def('strawberry', 'Strawberry', (b) => {
    b.M(0, 0.96);
    b.C(-0.55, 0.62, -0.86, 0.1, -0.72, -0.34);
    b.C(-0.6, -0.72, -0.2, -0.78, 0, -0.62);
    b.C(0.2, -0.78, 0.6, -0.72, 0.72, -0.34);
    b.C(0.86, 0.1, 0.55, 0.62, 0, 0.96);
    b.Z();
    for (const a of [-1.1, -0.55, 0, 0.55, 1.1]) {
      const p = rot([0.44, 0], a - Math.PI / 2);
      leafBetween(b, 0, -0.58, p[0], -0.58 + p[1], 0.13);
    }
    b.stroke([[0, -0.58], [0.04, -0.86]], 0.09, true);
    for (const [x, y] of [
      [-0.34, -0.2],
      [0, -0.28],
      [0.34, -0.2],
      [-0.4, 0.14],
      [-0.06, 0.1],
      [0.28, 0.16],
      [-0.2, 0.44],
      [0.16, 0.46],
      [0, 0.7],
    ]) {
      b.hole();
      b.ellipse(x, y, 0.045, 0.075);
    }
  }),
  def('peach', 'Peach', (b) => {
    b.M(0, -0.56);
    b.C(-0.3, -0.9, -0.9, -0.7, -0.9, -0.04);
    b.C(-0.9, 0.56, -0.42, 0.96, 0, 0.96);
    b.C(0.42, 0.96, 0.9, 0.56, 0.9, -0.04);
    b.C(0.9, -0.7, 0.3, -0.9, 0, -0.56);
    b.Z();
    b.hole();
    b.poly(
      ribbon(
        sample((u) => [0.06 * Math.sin(u * Math.PI * 1.2), -0.44 + 1.25 * u] as P, 20),
        (f) => 0.015 + 0.07 * Math.sin(f * Math.PI)
      )
    );
    b.stroke([[0, -0.56], [0.1, -0.86]], 0.08, true);
    leafBetween(b, 0.1, -0.8, 0.76, -1.0, 0.17);
  }),
  def('lemon', 'Lemon', (b) => {
    b.M(-0.96, 0);
    b.C(-0.88, -0.5, -0.46, -0.62, 0, -0.62);
    b.C(0.46, -0.62, 0.88, -0.5, 0.96, 0);
    b.C(0.88, 0.5, 0.46, 0.62, 0, 0.62);
    b.C(-0.46, 0.62, -0.88, 0.5, -0.96, 0);
    b.Z();
    b.circle(-0.98, 0, 0.1);
    b.circle(0.98, 0, 0.1);
    leafBetween(b, -0.35, -0.55, -0.8, -0.95, 0.16);
    leafBetween(b, -0.1, -0.6, 0.28, -1.0, 0.14);
  }),
  def('macaron', 'Macaron', (b) => {
    b.M(-0.86, -0.12);
    b.C(-0.86, -0.66, -0.42, -0.92, 0, -0.92);
    b.C(0.42, -0.92, 0.86, -0.66, 0.86, -0.12);
    b.Z();
    rrect(b, -0.8, -0.08, 0.8, 0.12, 0.1);
    b.M(-0.86, 0.14);
    b.C(-0.86, 0.68, -0.42, 0.94, 0, 0.94);
    b.C(0.42, 0.94, 0.86, 0.68, 0.86, 0.14);
    b.Z();
  }),
  def('cupcake', 'Cupcake', (b) => {
    b.M(-0.56, 0.14);
    b.L(0.56, 0.14);
    b.L(0.4, 0.94);
    b.C(0.36, 1.0, -0.36, 1.0, -0.4, 0.94);
    b.Z();
    b.circle(0, 0.02, 0.52);
    b.circle(0, -0.4, 0.38);
    b.circle(0.0, -0.7, 0.22);
    b.circle(0.02, -0.94, 0.13);
    for (const x of [-0.28, 0, 0.28]) {
      b.hole();
      b.poly(ribbon([[x * 1.15, 0.26], [x * 0.85, 0.82]], 0.06));
    }
  }),
  // Music
  def('headphones', 'Headphones', (b) => {
    b.band(0, 0.02, 0.84, 0.22, Math.PI, TAU);
    rrect(b, -0.98, -0.02, -0.64, 0.72, 0.16);
    rrect(b, 0.64, -0.02, 0.98, 0.72, 0.16);
    b.hole();
    b.ellipse(-0.81, 0.35, 0.1, 0.24);
    b.hole();
    b.ellipse(0.81, 0.35, 0.1, 0.24);
  }),
  def('mic', 'Microphone', (b) => {
    rrect(b, -0.32, -0.96, 0.32, 0.14, 0.32);
    for (const y of [-0.72, -0.48, -0.24]) {
      b.hole();
      b.poly(ribbon([[-0.2, y], [0.2, y]], 0.055));
    }
    b.stroke([[-0.36, -0.25], [-0.36, 0.05], [-0.2, 0.26], [0.2, 0.26], [0.36, 0.05], [0.36, -0.25]], 0.12, true);
    rrect(b, -0.07, 0.24, 0.07, 0.78, 0.03);
    rrect(b, -0.46, 0.74, 0.46, 0.92, 0.09);
  }),
  def('cassette', 'Cassette', (b) => {
    rrect(b, -0.96, -0.62, 0.96, 0.62, 0.14);
    b.hole();
    rrect(b, -0.7, -0.44, 0.7, -0.04, 0.08);
    b.hole();
    rrect(b, -0.44, 0.04, 0.44, 0.3, 0.1);
    b.circle(-0.2, 0.17, 0.1);
    b.circle(0.2, 0.17, 0.1);
    b.hole();
    b.circle(-0.78, 0.44, 0.05);
    b.hole();
    b.circle(0.78, 0.44, 0.05);
  }),
  def('pick', 'Guitar pick', (b) => {
    b.M(0, -0.88);
    b.C(0.6, -0.88, 0.95, -0.42, 0.95, 0);
    b.C(0.95, 0.48, 0.34, 0.8, 0, 0.98);
    b.C(-0.34, 0.8, -0.95, 0.48, -0.95, 0);
    b.C(-0.95, -0.42, -0.6, -0.88, 0, -0.88);
    b.Z();
  }),
  def('speaker', 'Speaker', (b) => {
    rrect(b, -0.66, -0.92, 0.66, 0.92, 0.18);
    b.hole();
    b.circle(0, 0.34, 0.34);
    b.hole();
    b.circle(0, -0.46, 0.17);
    b.circle(0, 0.34, 0.11);
    b.circle(0, -0.46, 0.055);
  }),
  def('signal', 'Radio signal', (b) => {
    b.circle(0, 0.78, 0.15);
    for (const r of [0.4, 0.7, 1.0, 1.3]) b.band(0, 0.78, r, 0.14, (-142 * Math.PI) / 180, (-38 * Math.PI) / 180);
  }),
  // Magic & motifs
  def('wand', 'Magic wand', (b) => {
    b.stroke([[-0.78, 0.86], [0.42, -0.38]], (f) => 0.14 - 0.06 * f, true);
    spark4(b, 0.68, -0.68, 0.34);
    spark4(b, 0.22, -0.94, 0.16);
    spark4(b, 0.96, -0.24, 0.14);
  }),
  def('potion', 'Potion', (b) => {
    b.circle(0, 0.28, 0.64);
    rrect(b, -0.19, -0.6, 0.19, -0.06, 0.06);
    rrect(b, -0.3, -0.76, 0.3, -0.56, 0.07);
    rrect(b, -0.19, -0.98, 0.19, -0.78, 0.06);
    for (const [x, y, r] of [
      [-0.2, 0.18, 0.09],
      [0.16, 0.44, 0.075],
      [0.1, 0.04, 0.055],
      [-0.08, 0.58, 0.05],
    ]) {
      b.hole();
      b.circle(x, y, r);
    }
  }),
  def('crystalball', 'Crystal ball', (b) => {
    b.circle(0, -0.16, 0.7);
    b.M(-0.5, 0.44);
    b.C(-0.36, 0.6, 0.36, 0.6, 0.5, 0.44);
    b.L(0.68, 0.9);
    b.L(-0.68, 0.9);
    b.Z();
    b.hole();
    b.poly([[0.06, -0.56], [0.18, -0.16], [0.5, -0.04], [0.18, 0.08], [0.06, 0.48], [-0.06, 0.08], [-0.38, -0.04], [-0.06, -0.16]]);
    b.hole();
    b.circle(-0.34, -0.42, 0.06);
  }),
  def('candle', 'Candle', (b) => {
    b.M(0, -1.0);
    b.C(0.2, -0.74, 0.3, -0.56, 0.3, -0.4);
    b.C(0.3, -0.18, 0.16, -0.04, 0, -0.04);
    b.C(-0.16, -0.04, -0.3, -0.18, -0.3, -0.4);
    b.C(-0.3, -0.56, -0.2, -0.74, 0, -1.0);
    b.Z();
    b.hole();
    b.M(0, -0.72);
    b.C(0.08, -0.56, 0.13, -0.46, 0.13, -0.36);
    b.C(0.13, -0.24, 0.06, -0.16, 0, -0.16);
    b.C(-0.06, -0.16, -0.13, -0.24, -0.13, -0.36);
    b.C(-0.13, -0.46, -0.08, -0.56, 0, -0.72);
    b.Z();
    rrect(b, -0.035, -0.08, 0.035, 0.02, 0.02);
    rrect(b, -0.34, 0.0, 0.34, 0.82, 0.1);
    b.ellipse(0, 0.86, 0.56, 0.11);
    b.circle(-0.3, 0.1, 0.09);
    b.circle(0.28, 0.14, 0.08);
  }),
  def('lantern', 'Lantern', (b) => {
    b.circle(0, -0.86, 0.14);
    b.circle(0, -0.86, 0.07, true);
    b.poly([[-0.44, -0.56], [0.44, -0.56], [0.28, -0.74], [-0.28, -0.74]]);
    b.M(-0.5, -0.56);
    b.L(0.5, -0.56);
    b.C(0.66, -0.2, 0.66, 0.32, 0.5, 0.62);
    b.L(-0.5, 0.62);
    b.C(-0.66, 0.32, -0.66, -0.2, -0.5, -0.56);
    b.Z();
    b.hole();
    rrect(b, -0.3, -0.36, 0.3, 0.42, 0.12);
    b.M(0, 0.34);
    b.C(0.14, 0.16, 0.2, 0.04, 0.2, -0.06);
    b.C(0.2, -0.22, 0.1, -0.32, 0, -0.32);
    b.C(-0.1, -0.32, -0.2, -0.22, -0.2, -0.06);
    b.C(-0.2, 0.04, -0.14, 0.16, 0, 0.34);
    b.Z();
    rrect(b, -0.44, 0.62, 0.44, 0.8, 0.07);
  }),
  def('bulb', 'Light bulb', (b) => {
    b.circle(0, -0.26, 0.64);
    b.M(-0.28, 0.16);
    b.L(0.28, 0.16);
    b.L(0.24, 0.56);
    b.L(-0.24, 0.56);
    b.Z();
    rrect(b, -0.3, 0.54, 0.3, 0.78, 0.06);
    rrect(b, -0.22, 0.76, 0.22, 0.94, 0.07);
    const half = bez([-0.2, 0.04], [-0.22, -0.3], [-0.02, -0.3], [0, -0.08], 16);
    const half2 = bez([0, -0.08], [0.02, -0.3], [0.22, -0.3], [0.2, 0.04], 16);
    b.hole();
    b.poly(ribbon([...half, ...half2.slice(1)], 0.055));
  }),
  def('sparkles', 'Sparkle cluster', (b) => {
    spark4(b, -0.16, 0.12, 0.82);
    spark4(b, 0.64, -0.56, 0.36);
    spark4(b, 0.6, 0.62, 0.24);
  }),
  def('brokenheart', 'Broken heart', (b) => {
    heartPath(b, 0.96, 0, 0.04);
    const crack: P[] = [
      [0.0, -0.62],
      [-0.14, -0.32],
      [0.1, -0.08],
      [-0.12, 0.2],
      [0.08, 0.44],
      [0.02, 0.86],
    ];
    const pts = sample((u) => {
      const i = Math.min(crack.length - 2, Math.floor(u * (crack.length - 1)));
      const f = u * (crack.length - 1) - i;
      return [crack[i][0] + (crack[i + 1][0] - crack[i][0]) * f, crack[i][1] + (crack[i + 1][1] - crack[i][1]) * f] as P;
    }, 40);
    b.hole();
    b.poly(ribbon(pts, (f) => 0.02 + 0.11 * Math.sin(f * Math.PI)));
  }),
  def('rainbow', 'Rainbow', (b) => {
    const cy = 0.56;
    for (const r of [0.94, 0.76, 0.58]) b.band(0, cy, r, 0.15, Math.PI, TAU);
    for (const sx of [-1, 1]) {
      b.circle(sx * 0.74, 0.62, 0.16);
      b.circle(sx * 0.9, 0.66, 0.12);
      b.circle(sx * 0.58, 0.68, 0.12);
    }
  }),
  def('feather', 'Feather', (b) => {
    b.M(-0.5, 0.68);
    b.C(-0.78, 0.1, -0.5, -0.56, 0.34, -0.94);
    b.C(0.86, -0.72, 0.92, 0.02, 0.42, 0.5);
    b.C(0.12, 0.78, -0.2, 0.82, -0.5, 0.68);
    b.Z();
    b.hole();
    b.poly(ribbon(bez([-0.8, 0.94], [-0.2, 0.4], [0.4, -0.2], [0.72, -0.86], 30), (f) => 0.03 + 0.045 * Math.sin(f * Math.PI)));
    for (const [x, y] of [
      [0.3, 0.3],
      [0.62, -0.1],
    ]) {
      b.hole();
      b.poly(ribbon([[x, y], [x - 0.22, y + 0.2]], 0.07));
    }
  }),
  def('swan', 'Swan', (b) => {
    b.M(-0.78, 0.52);
    b.C(-0.9, 0.12, -0.5, -0.1, 0.0, -0.04);
    b.C(0.46, 0.02, 0.72, 0.28, 0.64, 0.62);
    b.C(0.3, 0.9, -0.5, 0.88, -0.78, 0.52);
    b.Z();
    const neck = bez([0.4, 0.22], [0.34, -0.3], [-0.42, -0.44], [-0.2, -0.84], 24);
    b.stroke(neck, (f) => 0.24 - 0.1 * f, true);
    b.circle(-0.2, -0.86, 0.15);
    b.poly([[-0.32, -0.9], [-0.68, -0.8], [-0.3, -0.74]]);
    b.hole();
    b.poly(ribbon(bez([-0.5, 0.42], [-0.2, 0.1], [0.22, 0.12], [0.42, 0.4], 20), (f) => 0.02 + 0.1 * Math.sin(f * Math.PI)));
    b.stroke(sample((u) => [-0.86 + 1.72 * u, 0.96 + 0.04 * Math.sin(u * TAU * 1.5)] as P, 20), 0.08, true);
  }),
];

export const VIBEY_SYMBOL_IDS: readonly string[] = VIBEY_SYMBOLS.map((s) => s.id);
export const VIBEY_DEFAULT_SYMBOL = 'star5';

export function vibeySymbol(id: string): VibeySymbolDef {
  return VIBEY_SYMBOLS.find((s) => s.id === id) ?? VIBEY_SYMBOLS[0];
}

// ---- path data -----------------------------------------------------------------------------------------

const f4 = (n: number) => {
  const s = (Math.round(n * 10000) / 10000).toString();
  return s === '-0' ? '0' : s;
};

/** SVG path data of a symbol (unit box, y down). */
export function vibeySymbolPathData(sym: VibeySymbolDef): string {
  return sym.cmds
    .map((c) => (c[0] === 'Z' ? 'Z' : c[0] + c.slice(1).map((v) => f4(v as number)).join(' ')))
    .join('');
}

// ---- geometry ----------------------------------------------------------------------------------------

/** Outlines of a symbol as closed polygons (curves flattened). */
export function vibeySymbolPolys(sym: VibeySymbolDef, perCurve = 10): P[][] {
  const out: P[][] = [];
  let cur: P[] = [];
  let last: P = [0, 0];
  for (const c of sym.cmds) {
    if (c[0] === 'M') {
      if (cur.length > 2) out.push(cur);
      cur = [[c[1], c[2]]];
      last = [c[1], c[2]];
    } else if (c[0] === 'L') {
      cur.push([c[1], c[2]]);
      last = [c[1], c[2]];
    } else if (c[0] === 'C') {
      const [, x1, y1, x2, y2, x, y] = c;
      for (let i = 1; i <= perCurve; i++) {
        const t = i / perCurve;
        const m = 1 - t;
        cur.push([
          m * m * m * last[0] + 3 * m * m * t * x1 + 3 * m * t * t * x2 + t * t * t * x,
          m * m * m * last[1] + 3 * m * m * t * y1 + 3 * m * t * t * y2 + t * t * t * y,
        ]);
      }
      last = [x, y];
    } else {
      if (cur.length > 2) out.push(cur);
      cur = [];
    }
  }
  if (cur.length > 2) out.push(cur);
  return out;
}

/** Is (x, y) inside the shape (its own fill rule)? */
export function vibeyInside(polys: P[][], rule: VibeyFillRule, x: number, y: number): boolean {
  let wind = 0;
  let cross = 0;
  for (const poly of polys) {
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i];
      const [xj, yj] = poly[j];
      if (yj <= y) {
        if (yi > y && (xi - xj) * (y - yj) - (x - xj) * (yi - yj) > 0) {
          wind++;
          cross++;
        }
      } else if (yi <= y && (xi - xj) * (y - yj) - (x - xj) * (yi - yj) < 0) {
        wind--;
        cross++;
      }
    }
  }
  return rule === 'evenodd' ? cross % 2 === 1 : wind !== 0;
}

export interface VibeySymbolGeo {
  /** Centre of the largest circle that fits inside the shape (unit coords). */
  ax: number;
  ay: number;
  /** Its radius: once the symbol is scaled so this circle holds the frame, the frame is covered. */
  inR: number;
  /** Outline length (unit coords). */
  perimeter: number;
  /** Ink box. */
  box: { x0: number; y0: number; x1: number; y1: number };
}

const geoCache = new Map<string, VibeySymbolGeo>();

/** The symbol's geometry: precomputed (vibeySymbolGeo.data.ts) when it is there, else computed once. */
export function vibeySymbolGeo(sym: VibeySymbolDef): VibeySymbolGeo {
  const hit = geoCache.get(sym.id);
  if (hit) return hit;
  const pre = VIBEY_SYMBOL_GEO[sym.id];
  if (pre) {
    const polys = vibeySymbolPolys(sym, 2);
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const p of polys) for (const q of p) {
      x0 = Math.min(x0, q[0]);
      y0 = Math.min(y0, q[1]);
      x1 = Math.max(x1, q[0]);
      y1 = Math.max(y1, q[1]);
    }
    const g = { ax: pre[0], ay: pre[1], inR: pre[2], perimeter: pre[3], box: { x0, y0, x1, y1 } };
    geoCache.set(sym.id, g);
    return g;
  }
  const g = vibeyComputeSymbolGeo(sym);
  geoCache.set(sym.id, g);
  return g;
}

/**
 * The symbol's covering point and radius: the largest circle inside the shape, found on a coarse grid
 * and refined. Only fully filled interior counts (an outline crossing or a hole is never inside),
 * and edges between overlapping parts of one shape are not real edges, so the distance is measured
 * to the nearest point that is outside the shape.
 */
export function vibeyComputeSymbolGeo(sym: VibeySymbolDef): VibeySymbolGeo {
  const polys = vibeySymbolPolys(sym);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let perimeter = 0;
  for (const p of polys) {
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      perimeter += Math.hypot(p[i][0] - p[j][0], p[i][1] - p[j][1]);
      x0 = Math.min(x0, p[i][0]);
      y0 = Math.min(y0, p[i][1]);
      x1 = Math.max(x1, p[i][0]);
      y1 = Math.max(y1, p[i][1]);
    }
  }
  const inside = (x: number, y: number) => vibeyInside(polys, sym.rule, x, y);
  // the free radius at a point is its distance to the nearest point OUTSIDE the shape (so edges
  // between overlapping parts of one shape, like a cloud's circles, do not count): outside points
  // that touch the inside on a fine grid stand for the real outline
  const G = 0.015;
  const gx0 = x0 - 2 * G;
  const gy0 = y0 - 2 * G;
  const nx = Math.ceil((x1 - x0) / G) + 5;
  const ny = Math.ceil((y1 - y0) / G) + 5;
  const ins = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) ins[j * nx + i] = inside(gx0 + i * G, gy0 + j * G) ? 1 : 0;
  const rim: number[] = [];
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      if (ins[j * nx + i]) continue;
      const nb = (a: number, b2: number) => a >= 0 && b2 >= 0 && a < nx && b2 < ny && ins[b2 * nx + a] === 1;
      if (nb(i - 1, j) || nb(i + 1, j) || nb(i, j - 1) || nb(i, j + 1)) rim.push(gx0 + i * G, gy0 + j * G);
    }
  const free = (x: number, y: number) => {
    if (!inside(x, y)) return 0;
    let m = Infinity;
    for (let k = 0; k < rim.length; k += 2) {
      const dx = rim[k] - x;
      const dy = rim[k + 1] - y;
      const d = dx * dx + dy * dy;
      if (d < m) m = d;
    }
    // a cell short of the sampled rim, so it never reaches past the real outline
    return Math.sqrt(m) - G;
  };
  let best = { x: 0, y: 0, r: 0 };
  const step = 0.04;
  for (let y = y0 + step / 2; y < y1; y += step) {
    for (let x = x0 + step / 2; x < x1; x += step) {
      const r = free(x, y);
      if (r > best.r) best = { x, y, r };
    }
  }
  // refine around the best point
  for (const st of [0.01, 0.0025]) {
    const c = best;
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = c.x + dx * st;
        const y = c.y + dy * st;
        const r = free(x, y);
        if (r > best.r) best = { x, y, r };
      }
    }
  }
  const r = Math.max(0.02, best.r);
  // the reference star is exact: its inner corners are the nearest outline to the centre
  if (sym.id === 'star5') return { ax: 0, ay: 0, inR: 0.5, perimeter, box: { x0, y0, x1, y1 } };
  return { ax: best.x, ay: best.y, inR: r, perimeter, box: { x0, y0, x1, y1 } };
}
