/**
 * ourplaylist v2, Liquid text v2 on WebGL2 (quality rebuild): the letters drip a smooth, viscous
 * liquid that is made of the text's own material, and the letters themselves stay crisp and whole.
 *
 * Every drip is an analytic shape in screen space, anti-aliased from its exact signed distance, so it
 * is perfectly smooth at any zoom (no stretched texel edges, no blocky tubes, no hairlines):
 *  - Pendant: a thread (exact round cone) widening into a teardrop bulb (the same cone's end circle),
 *    hanging from the middle of the letter's bottom stroke; it grows out of the stroke (a round bulge
 *    first, then the thread), and a smooth neck (two circular bites) closes it in the last frames.
 *  - Meniscus: the pendant is smooth-unioned with the letter's own outline (a signed distance read
 *    from a Gaussian-blurred coverage field by the probit relation), so the liquid meets the letter
 *    with a soft concave fillet and nothing else of the letter moves.
 *  - Fill: the colour of the letter's own pixels in its bottom stroke (pulled straight down the
 *    drip), with the ink colour as fallback: gradient, texture and grunge carry into the liquid.
 *  - Hollow: for a letter with an enclosed counter (O, D, U, e, a ...) the counter opens into the
 *    drip: an inner hole (the pendant inset by the stroke's wall) plus a stem into the real counter,
 *    punched out of both the drip and the bottom stroke. Feet (the bar of an L / E / Z) never hollow.
 *  - Fall: when the neck snaps, the stub left on the letter springs back (a shrinking pendant, its
 *    hole closing), while the drop below falls, stretches and narrows as a teardrop (a closed bubble
 *    inside when hollow).
 * Edges: coverage comes from the shapes' signed distances (analytic AA); the letter away from the
 * drips is the untouched text layer, pixel for pixel.
 *
 * A pure function of the song time (op2LiquidFx.op2Liq2State): preview == export. One GL canvas at
 * frame size; only the drips' region is drawn (scissor) and copied back. Returns false when WebGL2 is
 * unavailable: the caller keeps the clean, undistorted text.
 */

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

/** Max drips per pass. */
export const OP2_GL_MAX_DRIPS = 8;

/**
 * Sigma of the coverage blur per unit of the letters' cap (per axis; clamped in renderOp2Liquid).
 * The letter's distance is read from the blurred field by the probit relation.
 */
export const OP2_LIQ2_BLUR_SIG = 0.04;

export interface LiqDrip {
  /** Drip axis x and the letter's bottom there (frame px, top-down). */
  x: number;
  y: number;
  /** Funnel width (the letter's bottom the drip pulls in), px. */
  funnel: number;
  /** Body width the funnel narrows to, px. */
  body: number;
  /** Thread half-width and bulb radius of the pendant, px. */
  thr: number;
  bulb: number;
  /** Free space beside the funnel (px). */
  gapL: number;
  gapR: number;
  /** Distance from the axis to the nearest ink of a different letter, left / right (px). */
  nearL: number;
  nearR: number;
  /** Cap of the letter's row, px. */
  cap: number;
  /** The counter stretches into a hollow (on) or only the bottom stroke runs (off). */
  hollow: boolean;
  /** A foot (bar of an L / E): how much of the letter flows, px; 0 = the default band. */
  band: number;
  /** Ring wall thickness (hollow) / bottom stroke thickness, px. */
  wall: number;
  /** Enclosed counter above the bottom stroke: height and half-width at its widest, px (0 = none). */
  counterH: number;
  counterW: number;
  /** Phase: grow (false) / fall (true). Lengths in px. */
  fall: boolean;
  depth: number;
  pinch: number;
  neck: number;
  /** Fall only: how far the drop has fallen / stretched, frames since it let go. */
  shift: number;
  stretch: number;
  m: number;
  /** Fall only: how far the stub left on the letter still hangs below it, px (0 = healed). */
  stub: number;
}

export interface LiqParams {
  W: number;
  H: number;
  drips: LiqDrip[];
  /** Region to redraw (frame px). */
  region: { x0: number; y0: number; x1: number; y1: number };
  /** Colour the text was painted in (fallback fill when the layer has no ink at the sample). */
  ink?: string;
}

const VS = `#version 300 es
layout(location = 0) in vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }`;

export const FS_LIQ = `#version 300 es
precision highp float;
precision highp int;
#define MAXD ${OP2_GL_MAX_DRIPS}
#define FAR 1.0e4
uniform sampler2D u_tex;   // the text layer, premultiplied, uploaded flipped (v = 0 is the bottom row)
uniform sampler2D u_fld;   // its coverage, blurred (Gaussian): a signed distance near every edge
uniform vec2 u_size;       // frame size, px
uniform int u_n;
uniform vec4 u_S[MAXD];    // cx, bottom, funnel half-width, cap
uniform vec4 u_G[MAXD];    // gapL, gapR, thread half-width, hollow (0/1)
uniform vec4 u_P[MAXD];    // fall (0/1), depth, pinch, neck
uniform vec4 u_F[MAXD];    // shift, stretch, m, stub
uniform vec4 u_X[MAXD];    // bulb radius, wall, counter height, counter half-width
uniform vec4 u_N[MAXD];    // distance to a different letter's ink, left, right
uniform vec3 u_ink;        // the text's ink colour (fill fallback)
uniform float u_fsig;      // sigma of the blurred field, px
out vec4 o;

vec2 frag() { return vec2(gl_FragCoord.x, u_size.y - gl_FragCoord.y); } // frame px, top-down
vec4 texAt(vec2 p) {
  if (p.x < 0.0 || p.y < 0.0 || p.x > u_size.x || p.y > u_size.y) return vec4(0.0);
  return texture(u_tex, vec2(p.x / u_size.x, 1.0 - p.y / u_size.y));
}
float fldAt(vec2 p) {
  if (p.x < 0.0 || p.y < 0.0 || p.x > u_size.x || p.y > u_size.y) return 0.0;
  return texture(u_fld, vec2(p.x / u_size.x, 1.0 - p.y / u_size.y)).r;
}
float sstep(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
float smin(float a, float b, float k) { float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0); return mix(b, a, h) - k * h * (1.0 - h); }
float smax(float a, float b, float k) { return -smin(-a, -b, k); }
// coverage from a signed distance (positive outside, px): analytic anti-aliasing
float cov(float sd) { return clamp(0.5 - sd, 0.0, 1.0); }

// the letter's signed distance (positive outside, px) from the blurred coverage (probit: the blur of
// an edge is its error function, inverted)
float letterSD(vec2 p) {
  float f = clamp(fldAt(p), 0.004, 0.996);
  return -u_fsig * log(f / (1.0 - f)) / 1.702;
}

// exact distance to a vertical round cone: circle (0,y0) r0 to circle (0,y1) r1 (uneven capsule)
float sdConeV(vec2 q, float y0, float r0, float y1, float r1) {
  if (y1 < y0) { float t = y0; y0 = y1; y1 = t; t = r0; r0 = r1; r1 = t; }
  float h = y1 - y0;
  if (h < 1.0e-3) return length(vec2(q.x, q.y - y0)) - max(r0, r1);
  float ra = r0, rb = r1;
  vec2 p = vec2(abs(q.x), q.y - y0);
  if (rb > ra) { ra = r1; rb = r0; p.y = y1 - q.y; }
  float b = clamp((ra - rb) / h, -1.0, 1.0);
  float a = sqrt(max(1.0 - b * b, 0.0));
  float k = dot(p, vec2(-b, a));
  if (k < 0.0) return length(p) - ra;
  if (k > a * h) return length(p - vec2(0.0, h)) - rb;
  return dot(p, vec2(a, b)) - ra;
}

// the neck: two circular bites from the sides at yPin, leaving a waist of 2*h0*(1-pinch)
float pinchCut(float sd, vec2 q, float yPin, float h0, float pinch, float cap) {
  float hP = h0 * (1.0 - pinch);
  float R = max(0.9 * h0 + 0.02 * cap, 4.0);
  float c = hP + R;
  // the two bites: the disc's interior is cut away (negative inside the bite, positive outside it)
  float cut = R - min(length(q - vec2(c, yPin)), length(q + vec2(c, yPin)));
  return smax(sd, cut, 0.35 * h0);
}

// the thread's stretch factor with the pendant's length: a fresh drip is a little fuller, a long one
// has thinned (viscous stretching)
float threadK(float D, float cap, float hol) {
  return mix(0.78, 0.9, hol) + mix(0.22, 0.1, hol) * exp(-D / (2.2 * cap));
}

// a strand of liquid: a thread (a round cone, constant radius for the pendant) from (y0, r0) to
// (y1, r1) flowing into a round bulb (yc, rB) with a smooth concave flare (a trumpet, not a wedge:
// the thread keeps its own width the whole way down and only widens right at the drop)
float strandSD(vec2 q, float y0, float r0, float y1, float r1, float yc, float rB, float cap) {
  float sdT = sdConeV(q, y0, r0, max(y1, y0), r1);
  float sdB = length(vec2(q.x, q.y - yc)) - rB;
  float k = 0.9 * max(rB - r1, 0.0) + 0.02 * cap;
  return k > 0.5 ? smin(sdT, sdB, k) : min(sdT, sdB);
}

// a pendant's radii for depth D: the thread (rT), the bulb (rB, centred at yc), the root (rRoot at
// the letter's bottom, drawing in to rT at yRoot) and the neck just above the bulb (rNeck)
void pendantR(float D, float cap, float thr, float rBulb, float hol, float rRoot0,
              out float rT, out float rB, out float yc, out float yRoot, out float rRoot, out float rNeck) {
  rT = min(thr * threadK(D, cap, hol), D);
  rB = min(rBulb, D);
  yc = D - rB;
  yRoot = min(0.62 * cap, 0.55 * yc);
  rRoot = clamp(rRoot0, rT, 1.6 * rT);
  rNeck = rT * 0.86;
}
// the pendant's own half-width at height y (its thread, flare and bulb)
float pendantHalf(float y, float D, float cap, float thr, float rBulb, float hol, float rRoot0) {
  float rT, rB, yc, yRoot, rRoot, rNeck;
  pendantR(D, cap, thr, rBulb, hol, rRoot0, rT, rB, yc, yRoot, rRoot, rNeck);
  float r = y < yRoot ? mix(rRoot, rT, clamp(y / max(yRoot, 1.0e-3), 0.0, 1.0))
                      : mix(rT, rNeck, clamp((y - yRoot) / max(yc - yRoot, 1.0e-3), 0.0, 1.0));
  float dy = y - yc;
  float hB = abs(dy) < rB ? sqrt(max(rB * rB - dy * dy, 0.0)) : 0.0;
  float k = 0.9 * max(rB - rNeck, 0.0) + 0.02 * cap;
  // the flare's bump just above the bulb (the smooth union's outward push)
  float t = (y - (yc - rB)) / max(0.55 * k, 1.0e-3);
  float hF = rNeck + 0.25 * k * exp(-t * t);
  return y < 0.0 ? 0.0 : max(max(r, hB), hF);
}

// a hanging drop: a thread that leaves the letter wider (its root, a melting meniscus), draws in to
// the neck and swells into a round bulb; q local (x, y down), origin at the letter's bottom.
// Its top is cut half a stroke inside the letter's bottom stroke, so nothing of it ever shows above
// the letter's own bottom edge (no bumps in a counter, no bumps on a thin bar).
float pendantSD(vec2 q, float D, float cap, float thr, float rBulb, float pinch, float yPin, float hol, float wall, float rRoot0) {
  float rT, rB, yc, yRoot, rRoot, rNeck;
  pendantR(D, cap, thr, rBulb, hol, rRoot0, rT, rB, yc, yRoot, rRoot, rNeck);
  float sd = min(sdConeV(q, 0.0, rRoot, yRoot, rT), sdConeV(q, yRoot, rT, yc, rNeck));
  float sdB = length(vec2(q.x, q.y - yc)) - rB;
  float k = 0.9 * max(rB - rNeck, 0.0) + 0.02 * cap;
  sd = k > 0.5 ? smin(sd, sdB, k) : min(sd, sdB);
  if (wall > 0.0) sd = max(sd, -(q.y + 0.5 * wall));
  if (pinch > 0.002) {
    float h0 = pendantHalf(yPin, D, cap, thr, rBulb, hol, rRoot0);
    if (h0 > 1.0e-3) sd = pinchCut(sd, q, yPin, h0, pinch, cap);
  }
  return sd;
}

// the hollow of a hanging drop: the pendant inset by a wall (never thinner than ~0.4 of the tube),
// its stem opening the letter's enclosed counter into the tube (positive outside; FAR = no hole)
float coreHang(vec2 q, float D, float cap, float thr, float rBulb, float pinch, float yPin, float wall, float ch, float cw, float hol, float rRoot0) {
  float rT, rB, yc, yRoot, rRoot, rNeck;
  pendantR(D, cap, thr, rBulb, hol, rRoot0, rT, rB, yc, yRoot, rRoot, rNeck);
  float rCoreB = min(rB - wall, 0.46 * rB);
  if (rCoreB < 0.6) return FAR;
  float rCoreT = clamp(rT - wall, 0.0, 0.4 * rT);
  // early on the hole is closed at the top of the stroke; as the drip deepens it opens up into the counter
  float open = sstep(0.45 * cap, 1.3 * cap, D);
  float yTop = mix(-0.85 * wall, -(wall + 0.45 * ch), open);
  float rTop = max(mix(0.55 * rCoreT, min(min(0.72 * cw, 0.5 * ch), rRoot - wall), open), 0.0);
  float sd = strandSD(q, yTop, rTop, yc, rCoreT, yc, rCoreB, cap);
  if (pinch > 0.002) {
    float h0 = pendantHalf(yPin, D, cap, thr, rBulb, hol, rRoot0) - wall;
    if (h0 > 0.6) sd = pinchCut(sd, q, yPin, h0, pinch, cap);
  }
  return sd;
}

// the drip's colour: the letter's own pixels in its bottom stroke (pulled straight down the drip)
vec3 fillCol(vec2 p, vec4 S, float wall) {
  float cap = S.w;
  float hw = max(S.z, 0.5);
  float xs = clamp(p.x - S.x, -hw, hw) * 0.35;
  float ys = S.y - max(wall * 0.5, 0.03 * cap);
  vec4 s = texAt(vec2(S.x + xs, ys));
  return mix(u_ink, s.rgb / max(s.a, 1.0e-3), sstep(0.15, 0.9, s.a));
}

struct Drip {
  float sd;    // the outer shape (positive outside, px)
  float a;     // its coverage
  float uni;   // the coverage of the drip's smooth union with the letter (the meniscus)
  float core;  // the hole punched out of it (positive outside; FAR = none)
  vec3 fill;
};

Drip evalDrip(int i, vec2 p, float kFil) {
  Drip r;
  r.sd = FAR; r.a = 0.0; r.core = FAR; r.uni = 0.0; r.fill = u_ink;
  vec4 S = u_S[i]; vec4 G = u_G[i]; vec4 P = u_P[i]; vec4 F = u_F[i]; vec4 X = u_X[i];
  float cap = S.w;
  float thr = max(G.z, 0.5);
  float hol = G.w;
  float wall = X.y;
  float rBulb = max(X.x, thr);
  float yPin = P.w;
  vec2 q = vec2(p.x - S.x, p.y - S.y);
  float gl = max(G.x, 0.03 * cap), gr = max(G.y, 0.03 * cap);
  if (abs(q.x) > max(S.z, rBulb) + max(gl, gr) + 2.0 * kFil + 2.0) return r;
  if (q.y < -0.9 * cap) return r;
  bool fall = P.x > 0.5;
  float D = P.y;
  float sv = max(F.y, 1.0);
  float yMax = fall ? max(D + F.x + 0.3 * cap, F.w + 0.3 * cap) : D + 0.2 * cap;
  if (q.y > yMax) return r;
  r.fill = fillCol(p, S, wall);
  bool hasCore = hol > 0.5 && wall > 0.0 && X.z > 0.0 && X.w > 0.0;
  float rtkD = mix(0.78, 0.9, hol) + mix(0.22, 0.1, hol) * exp(-D / (2.2 * cap));
  // the thread's radius where it leaves the letter: a solid drip flares out of the stroke a little
  // (never wider than the stroke itself, so it never bulges out at the letter's edge); a hollow one
  // is a tube as wide as the counter it drains, with the letter's stroke thickness as its wall
  float rC0 = min(min(0.72 * X.w, 0.5 * X.z), 0.5 * cap);
  float rRoot0 = hasCore ? rC0 + wall : (wall > 0.0 ? min(1.5 * thr * rtkD, 0.5 * wall) : 1.5 * thr * rtkD);
  float sd = FAR;
  float rTcur = 0.0;
  if (!fall) {
    if (D < 0.02) return r;
    rTcur = min(thr * rtkD, D);
    sd = pendantSD(q, D, cap, thr, rBulb, P.z, yPin, hol, wall, rRoot0);
    if (hasCore) r.core = coreHang(q, D, cap, thr, rBulb, P.z, yPin, wall, X.z, X.w, hol, rRoot0);
  } else {
    // the stub left on the letter springs back into its shape (its neck opens, its hole closes)
    float Ds = F.w;
    if (Ds > 0.05) {
      rTcur = min(thr * rtkD, Ds);
      // its tip stays the thread's own round end: the stub is shorter than the neck (Ds < yPin) so it
      // is a plain retracting thread, never a bulb and never a second pinch bite chewed out of its tip
      float rBs = min(rBulb, 1.05 * rTcur);
      sd = pendantSD(q, Ds, cap, thr, rBs, 0.0, 0.0, hol, wall, rRoot0);
      if (hasCore) r.core = coreHang(q, Ds, cap, thr, rBs, 0.0, 0.0, wall, X.z, X.w, hol, rRoot0);
    }
    // the drop that fell: a teardrop (a round bulb with a short tail, never a long needle), slimmer
    // and a little longer as it stretches on the way down
    float rBd = rBulb * pow(sv, -0.35);
    float ycD = (D - rBulb) + F.x;
    // the tail is the thread below the neck when it let go; it draws up into the drop at a steady
    // speed (so the drop never stretches into a long needle)
    float Lmin = rBd * (1.05 + 1.1 * clamp(sv - 1.0, 0.0, 1.5));
    float L0 = max(D - yPin - rBulb, 0.0) * sv;
    float L = max(Lmin, L0 - F.z * 0.1 * cap);
    float sdDrop = strandSD(q, ycD - L, 0.28 * rBd, ycD, 0.6 * rBd, ycD, rBd, cap);
    if (Ds <= 0.05) rTcur = 0.6 * rBd;
    if (sdDrop < sd) sd = sdDrop;
    float rCoreB = min(rBd - wall, 0.55 * rBd);
    if (hasCore && rCoreB > 0.6) {
      float cd = length(q - vec2(0.0, ycD)) - rCoreB;
      if (cd < r.core) r.core = cd;
    }
  }
  r.sd = sd;
  r.a = cov(sd);
  // the meniscus: the smooth union of the drip with the letter (only below the letter's bottom line:
  // the drip is cut at -0.5 * wall, so nothing is ever added above the letter's own bottom edge)
  float yLo = -(wall > 0.0 ? 0.5 * wall : 0.0) - 0.5;
  if (sd < kFil + 4.0 && q.y > yLo && q.y < 0.8 * cap) {
    float su = smin(sd, letterSD(p), kFil);
    // never past the ink of another letter: the fillet may spread from the funnel to a thread or
    // bulb but stops before its neighbour's pixels (a fillet there would bridge two letters)
    float near = q.x < 0.0 ? u_N[i].x : u_N[i].y;
    float ext = max(S.z, rTcur + kFil);
    float lim = min(ext + 0.6 * kFil, near);
    float w = 1.0 - sstep(min(ext, lim), lim, abs(q.x));
    w *= 1.0 - sstep(0.12 * cap, 0.45 * cap, q.y);
    r.uni = mix(r.a, cov(su), w);
  }
  return r;
}

void main() {
  vec2 p = frag();
  vec4 orig = texAt(p);
  // the text's own pixels stay on top: a drip is composited under the letter's ink (it only ever
  // fills the coverage the letter does not already have), so no letter is painted over or cut
  float a0 = orig.a;
  vec3 rgb0 = orig.rgb;
  float punch = 1.0;
  for (int i = 0; i < MAXD; i++) {
    if (i >= u_n) break;
    float cap = u_S[i].w;
    // the meniscus: a concave fillet about three quarters of the thread's half-width (bounded by the
    // letter's size and by how far the blurred field still gives a reliable distance)
    float kFil = min(min(1.5 * max(u_G[i].z, 0.5), 0.16 * cap), 2.5 * u_fsig);
    kFil = max(kFil, 1.0);
    Drip d = evalDrip(i, p, kFil);
    if (d.sd > 1.0e3) continue;
    float uA = max(a0, max(d.a, d.uni));
    rgb0 += d.fill * max(uA - a0, 0.0);
    a0 = uA;
    if (d.core < 1.0e3) punch *= 1.0 - cov(d.core);
  }
  o = vec4(rgb0 * punch, a0 * punch);
}`;

// separable Gaussian of the text's coverage, sampled every pixel (a smooth field: the distance is
// read from it by the probit relation, so any tap spacing wide enough to see would leave steps in it)
const FS_BLUR = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_src;
uniform vec2 u_size;
uniform vec2 u_dir;    // (1,0) then (0,1), in px
uniform float u_sig;   // sigma of this pass, px
uniform float u_norm;  // 1 / (1 + 2 * sum of the weights)
uniform int u_alpha;   // 1: read the text layer's alpha; 0: read the field (red)
out vec4 o;
float tap(vec2 uv) {
  vec4 c = texture(u_src, uv);
  return u_alpha == 1 ? c.a : c.r;
}
void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  int R = int(ceil(2.6 * u_sig));
  float acc = tap(uv);
  float s2 = 2.0 * u_sig * u_sig;
  for (int k = 1; k <= R; k++) {
    float fk = float(k);
    float w = exp(-fk * fk / s2);
    vec2 d = u_dir * fk / u_size;
    acc += w * (tap(uv + d) + tap(uv - d));
  }
  o = vec4(acc * u_norm, 0.0, 0.0, 1.0);
}`;

interface Prog {
  p: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}
interface GlState {
  canvas: AnyCanvas;
  gl: WebGL2RenderingContext;
  vao: WebGLVertexArrayObject;
  tex: WebGLTexture;
  texSize: [number, number];
  liq: Prog;
  blur: Prog;
  /** Ping-pong field textures and their framebuffers (frame size). */
  fld: [WebGLTexture, WebGLTexture];
  fb: [WebGLFramebuffer, WebGLFramebuffer];
  fldSize: [number, number];
  lost: boolean;
}

let state: GlState | null = null;
let disabled = false;
/** Tests / harnesses: force the Canvas 2D path. */
let forceOff = false;
export function setOp2LiquidGlEnabled(on: boolean): void {
  forceOff = !on;
}

function shader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const s = gl.createShader(type);
  if (!s) return null;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    if (typeof console !== 'undefined') console.warn('op2 liquid shader:', gl.getShaderInfoLog(s));
    gl.deleteShader(s);
    return null;
  }
  return s;
}

function program(gl: WebGL2RenderingContext, fs: string, names: string[]): Prog | null {
  const v = shader(gl, gl.VERTEX_SHADER, VS);
  const f = shader(gl, gl.FRAGMENT_SHADER, fs);
  if (!v || !f) return null;
  const p = gl.createProgram();
  if (!p) return null;
  gl.attachShader(p, v);
  gl.attachShader(p, f);
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    gl.deleteProgram(p);
    return null;
  }
  const u: Record<string, WebGLUniformLocation | null> = {};
  for (const n of names) u[n] = gl.getUniformLocation(p, n);
  return { p, u };
}

function makeCanvas(): AnyCanvas | null {
  if (typeof document !== 'undefined') return document.createElement('canvas');
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(8, 8);
  return null;
}

function getGl(): GlState | null {
  if (disabled || forceOff) return null;
  if (state && !state.lost && !state.gl.isContextLost()) return state;
  try {
    const canvas = makeCanvas();
    if (!canvas || typeof (canvas as HTMLCanvasElement).getContext !== 'function') {
      disabled = true;
      return null;
    }
    const gl = (canvas as HTMLCanvasElement).getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: true,
    }) as WebGL2RenderingContext | null;
    if (!gl) {
      disabled = true;
      return null;
    }
    const liq = program(gl, FS_LIQ, ['u_tex', 'u_fld', 'u_size', 'u_n', 'u_S', 'u_G', 'u_P', 'u_F', 'u_X', 'u_N', 'u_ink', 'u_fsig']);
    const blur = program(gl, FS_BLUR, ['u_src', 'u_size', 'u_dir', 'u_sig', 'u_norm', 'u_alpha']);
    const vao = gl.createVertexArray();
    const buf = gl.createBuffer();
    const tex = gl.createTexture();
    const f0 = gl.createTexture();
    const f1 = gl.createTexture();
    const b0 = gl.createFramebuffer();
    const b1 = gl.createFramebuffer();
    if (!liq || !blur || !vao || !buf || !tex || !f0 || !f1 || !b0 || !b1) {
      disabled = true;
      return null;
    }
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    for (const t of [f0, f1]) {
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    }
    const st: GlState = { canvas, gl, vao, tex, texSize: [0, 0], liq, blur, fld: [f0, f1], fb: [b0, b1], fldSize: [0, 0], lost: false };
    (canvas as HTMLCanvasElement).addEventListener?.(
      'webglcontextlost',
      (e: Event) => {
        e.preventDefault();
        st.lost = true;
        state = null;
      },
      { once: true }
    );
    state = st;
    return st;
  } catch {
    disabled = true;
    return null;
  }
}

/** True when the WebGL2 liquid renderer can be used. */
export function op2LiquidGlAvailable(): boolean {
  return Boolean(getGl());
}

const inkCache = new Map<string, [number, number, number]>();
/** CSS colour -> linear 0..1 RGB (hex, rgb(), or anything a canvas can paint). */
function parseColor(c: string): [number, number, number] {
  const key = c || '';
  const hit = inkCache.get(key);
  if (hit) return hit;
  let out: [number, number, number] | null = null;
  const s = key.trim();
  let m = /^#([0-9a-f]{3,8})$/i.exec(s);
  if (m) {
    const h = m[1];
    if (h.length === 3 || h.length === 4) out = [parseInt(h[0] + h[0], 16) / 255, parseInt(h[1] + h[1], 16) / 255, parseInt(h[2] + h[2], 16) / 255];
    else if (h.length === 6 || h.length === 8) out = [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255];
  }
  if (!out) {
    m = /^rgba?\(([^)]+)\)$/i.exec(s);
    if (m) {
      const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
      if (p.length >= 3 && p.slice(0, 3).every(Number.isFinite)) out = [p[0] / 255, p[1] / 255, p[2] / 255];
    }
  }
  if (!out) {
    try {
      if (typeof document !== 'undefined') {
        const cv = document.createElement('canvas');
        cv.width = cv.height = 1;
        const cx = cv.getContext('2d');
        if (cx) {
          cx.fillStyle = '#000000';
          cx.fillStyle = s;
          cx.fillRect(0, 0, 1, 1);
          const d = cx.getImageData(0, 0, 1, 1).data;
          out = [d[0] / 255, d[1] / 255, d[2] / 255];
        }
      }
    } catch {
      out = null;
    }
  }
  const rgb = out ?? [1, 1, 1];
  inkCache.set(key, rgb);
  return rgb;
}

type Region = { x0: number; y0: number; x1: number; y1: number };

function clampRegion(r: Region, W: number, H: number): Region | null {
  const x0 = Math.max(0, Math.floor(r.x0));
  const y0 = Math.max(0, Math.floor(r.y0));
  const x1 = Math.min(W, Math.ceil(r.x1));
  const y1 = Math.min(H, Math.ceil(r.y1));
  return x1 > x0 && y1 > y0 ? { x0, y0, x1, y1 } : null;
}

/** The uniforms of a pass (exported for tests). */
export function liqUniforms(drips: LiqDrip[]): {
  n: number;
  S: Float32Array;
  G: Float32Array;
  P: Float32Array;
  F: Float32Array;
  X: Float32Array;
  N: Float32Array;
} {
  const N = OP2_GL_MAX_DRIPS;
  const S = new Float32Array(N * 4);
  const G = new Float32Array(N * 4);
  const P = new Float32Array(N * 4);
  const F = new Float32Array(N * 4);
  const X = new Float32Array(N * 4);
  const Nr = new Float32Array(N * 4);
  const n = Math.min(N, drips.length);
  for (let i = 0; i < n; i++) {
    const d = drips[i];
    const cap = d.cap;
    S.set([d.x, d.y, d.funnel / 2, cap], i * 4);
    G.set([Number.isFinite(d.gapL) ? d.gapL : cap, Number.isFinite(d.gapR) ? d.gapR : cap, d.thr ?? d.body / 2, d.hollow ? 1 : 0], i * 4);
    P.set([d.fall ? 1 : 0, d.depth, d.pinch, d.neck], i * 4);
    F.set([d.shift, d.stretch, d.m, d.stub ?? 0], i * 4);
    X.set([d.bulb ?? Math.max(1.55 * (d.thr ?? d.body / 2), 0.06 * cap), d.wall ?? 0.12 * cap, d.counterH ?? 0, d.counterW ?? 0], i * 4);
    Nr.set([Number.isFinite(d.nearL) ? d.nearL : 10 * cap, Number.isFinite(d.nearR) ? d.nearR : 10 * cap, 0, 0], i * 4);
  }
  return { n, S, G, P, F, X, N: Nr };
}

/**
 * Liquid text v2: replaces `region` of the text layer `layer` (drawn through `dst`) with the text
 * plus its drips. False when WebGL2 is unavailable (nothing drawn: the text stays clean).
 */
export function renderOp2Liquid(layer: AnyCanvas, dst: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, g: LiqParams): boolean {
  const st = getGl();
  if (!st) return false;
  const r = clampRegion(g.region, g.W, g.H);
  if (!r || !g.drips.length) return true;
  try {
    const { gl, canvas } = st;
    const { W, H } = g;
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    gl.bindVertexArray(st.vao);
    gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, st.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    if (st.texSize[0] !== W || st.texSize[1] !== H) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, layer as TexImageSource);
      st.texSize = [W, H];
    } else gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, layer as TexImageSource);
    // the soft coverage field, only over the region (+ the blur's reach): two separable passes
    if (st.fldSize[0] !== W || st.fldSize[1] !== H) {
      for (let k = 0; k < 2; k++) {
        gl.bindTexture(gl.TEXTURE_2D, st.fld[k]);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, st.fb[k]);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, st.fld[k], 0);
      }
      st.fldSize = [W, H];
    }
    // the blur's reach: sigma scales with the letters' cap so the distance field stays smooth and
    // the meniscus scales with the text (at any frame size)
    let maxCap = 0;
    for (const d of g.drips) maxCap = Math.max(maxCap, d.cap);
    const sig = Math.max(1.5, Math.min(12, OP2_LIQ2_BLUR_SIG * maxCap));
    // (a straight edge blurred by a 2D Gaussian keeps the per-axis sigma: the blur along the edge
    // integrates to 1, so the probit's sigma is the sigma of one pass)
    const fsig = sig;
    const pad = Math.ceil(2.6 * sig) + 3;
    const R = Math.ceil(2.6 * sig);
    let wsum = 1;
    for (let k = 1; k <= R; k++) wsum += 2 * Math.exp(-(k * k) / (2 * sig * sig));
    const wnorm = 1 / wsum;
    gl.viewport(0, 0, W, H);
    gl.enable(gl.SCISSOR_TEST);
    const sx0 = Math.max(0, r.x0 - pad);
    const sy0 = Math.max(0, H - r.y1 - pad);
    const sx1 = Math.min(W, r.x1 + pad);
    const sy1 = Math.min(H, H - r.y0 + pad);
    gl.scissor(sx0, sy0, sx1 - sx0, sy1 - sy0);
    const B = st.blur;
    gl.useProgram(B.p);
    gl.uniform2f(B.u.u_size, W, H);
    gl.uniform1i(B.u.u_src, 0);
    gl.uniform1f(B.u.u_sig, sig);
    gl.uniform1f(B.u.u_norm, wnorm);
    // pass 1: text alpha -> field 0, horizontally
    gl.bindFramebuffer(gl.FRAMEBUFFER, st.fb[0]);
    gl.bindTexture(gl.TEXTURE_2D, st.tex);
    gl.uniform2f(B.u.u_dir, 1, 0);
    gl.uniform1i(B.u.u_alpha, 1);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    // pass 2: field 0 -> field 1, vertically
    gl.bindFramebuffer(gl.FRAMEBUFFER, st.fb[1]);
    gl.bindTexture(gl.TEXTURE_2D, st.fld[0]);
    gl.uniform2f(B.u.u_dir, 0, 1);
    gl.uniform1i(B.u.u_alpha, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    // the drips, into the canvas
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.scissor(r.x0, H - r.y1, r.x1 - r.x0, r.y1 - r.y0);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, st.fld[1]);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, st.tex);
    const P = st.liq;
    gl.useProgram(P.p);
    const U = liqUniforms(g.drips);
    gl.uniform1i(P.u.u_tex, 0);
    gl.uniform1i(P.u.u_fld, 1);
    gl.uniform2f(P.u.u_size, W, H);
    gl.uniform1i(P.u.u_n, U.n);
    gl.uniform4fv(P.u.u_S, U.S);
    gl.uniform4fv(P.u.u_G, U.G);
    gl.uniform4fv(P.u.u_P, U.P);
    gl.uniform4fv(P.u.u_F, U.F);
    gl.uniform4fv(P.u.u_X, U.X);
    gl.uniform4fv(P.u.u_N, U.N);
    const ink = parseColor(g.ink ?? '#FFFFFF');
    gl.uniform3f(P.u.u_ink, ink[0], ink[1], ink[2]);
    gl.uniform1f(P.u.u_fsig, fsig);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.disable(gl.SCISSOR_TEST);
    const w = r.x1 - r.x0;
    const h = r.y1 - r.y0;
    dst.save();
    dst.setTransform(1, 0, 0, 1, 0, 0);
    dst.globalAlpha = 1;
    dst.globalCompositeOperation = 'source-over';
    dst.clearRect(r.x0, r.y0, w, h);
    dst.drawImage(canvas as CanvasImageSource, r.x0, r.y0, w, h, r.x0, r.y0, w, h);
    dst.restore();
    return true;
  } catch {
    disabled = true;
    state = null;
    return false;
  }
}
