/**
 * Motion blur v2 (optical flow) on WebGL2, for every style, in the live preview and the export.
 *
 * The app draws 2D canvas frames, so there is no engine velocity buffer. Like CapCut's Motion Blur
 * (optical-flow frame blending, not a directional blur filter), the engine works on REAL sub-frames
 * the caller rendered along the motion path (motionBlur.ts: v2SubFrameTimes) and:
 *
 *  1. Optical flow estimation — between every two consecutive real sub-frames (frame A and frame B):
 *     coarse-to-fine block matching on the mip-mapped frames (exhaustive +-4 texels at the coarsest
 *     level, then the coarse vector and its 4 neighbours as seeds and a +-1 texel search at every
 *     finer level; zero-mean SAD over a 5x5 patch with a small bias towards short vectors so flat
 *     areas stay still), then Lucas-Kanade (Gauss-Newton) refinement on the image gradients of the
 *     finest flow level (2 iterations, damped), then a 3x3 vector median and a forward-backward
 *     consistency check (A->B + B->A at the matched point). The result is a per-pixel motion vector
 *     field (direction + speed) in full-resolution pixels, plus a consistency flag.
 *
 *  2. Multi-frame ghosting (Times / Speed) — between every two consecutive real sub-frames the
 *     engine synthesises ghost sub-frames along the optical-flow motion path (bidirectional optical
 *     flow frame interpolation: I_f(x) = (1-f) A(x - f F(x)) + f B(x - (1-f) Bk(x))). The ghosts are
 *     sampled DENSELY along the motion path — as many as the motion needs so two samples are at
 *     most a few px apart (motionBlur.ts: v2GhostCount, v2GhostSpacing), so a long shutter (Times
 *     4x / 6x) is one continuous streak, not a few stacked copies — and each gap between two real
 *     sub-frames is averaged with the trapezoid rule and weighted 1/(R-1) (v2GapWeight).
 *     Disocclusions are handled explicitly: where the two flows disagree, the moving side's warp
 *     alone is used; where a motion path leaves the frame or no flow is usable, the ghost is the
 *     plain mix of the real sub-frames (never a hole, a black or a clamped-border sample).
 *
 *  3. Subject segmentation — a solid letter is flat inside and a moving edge can fail its match, so
 *     the flow is flooded into the object first: wherever the two real sub-frames actually differ at
 *     a pixel but the flow there is unusable, the pixel adopts the average of the neighbours that do
 *     have a reliable, non-zero flow (FS_FILL, FLOW_FILL_ITERS passes), so a moved object carries
 *     its motion over its whole shape, interior and the area it uncovers / covers included. Pixels
 *     that did not change (static background, a fade) stay still. The motion magnitude map is then
 *     the max over all forward and backward (filled) flow fields at each pixel, covering where the
 *     subject is now and where it was during the shutter (the trail), while static background has no
 *     motion. The final pass gates the blurred stack with a smooth threshold (v2Gate): stationary
 *     areas are exactly the sharp frame, never smeared; then Blend mixes the sharp frame back.
 *
 *  4. Scene-cut guard — the shutter never spans a cut: tiny thumbnails of the sub-frames detect a
 *     global jump between two of them (a flash, a fade to black, a new scene) and only the run of
 *     the shutter on the sharp frame's side of the cut is blended (v2CutRange). Flow is trusted only
 *     where the forward-backward match is consistent AND photometrically matches over a patch, so a
 *     cut, a flash or a word popping into existence never opens the motion gate nor warps a ghost.
 *
 * Everything is a pure function of the sub-frame times (deterministic per t, preview = export);
 * uploaded sub-frames are cached per composition / size / time so consecutive output frames reuse
 * the frames they share. Returns null when WebGL2 or float render targets are unavailable (the
 * caller then falls back to CPU multi-frame blending of the same sub-frames).
 */
import { MOTION_BLUR_V2_THUMB_H, MOTION_BLUR_V2_THUMB_W, v2CutRange, v2CutScore, v2GapWeight, v2GateThresholds, v2GhostSpacing, v2QualitySpec, v2ThumbFromPixels, type MotionBlurSettings } from './motionBlur';

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

const VS = `#version 300 es
layout(location = 0) in vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }`;

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
#define FLT_MAX 3.402823466e+38
out vec4 o;
`;

// ── optical flow: coarse-to-fine block matching (A -> B: where content at uv in A is in B, full-res px)
const FS_FLOW = `${HEAD}
uniform sampler2D u_cur, u_ref;   // mip-mapped frames (texture space: v = 0 is the top row)
uniform sampler2D u_prev;         // the coarser level's flow (full-res px), nearest
uniform int u_hasPrev, u_R, u_P;
uniform float u_lod;
uniform vec2 u_size, u_prevSize, u_full;
vec3 cp[25];
vec3 rp[25];
// zero-mean SAD over a (2 u_P + 1) square patch: robust to fades / brightness changes of the content
float cost(vec2 uv, vec2 v) {
  vec2 off = v / u_full;
  vec3 m = vec3(0.0);
  int k = 0;
  for (int j = -u_P; j <= u_P; j++) for (int i = -u_P; i <= u_P; i++) { rp[k] = textureLod(u_ref, uv + off + vec2(float(i), float(j)) / u_size, u_lod).rgb; m += rp[k]; k++; }
  m /= float(k);
  float c = 0.0;
  for (int q = 0; q < k; q++) { vec3 d = abs((rp[q] - m) - cp[q]); c += d.r + d.g + d.b; }
  return c;
}
void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  vec3 mc = vec3(0.0);
  int k = 0;
  for (int j = -u_P; j <= u_P; j++) for (int i = -u_P; i <= u_P; i++) { cp[k] = textureLod(u_cur, uv + vec2(float(i), float(j)) / u_size, u_lod).rgb; mc += cp[k]; k++; }
  mc /= float(k);
  float contrast = 0.0;
  for (int q = 0; q < k; q++) { cp[q] -= mc; contrast += abs(cp[q].r) + abs(cp[q].g) + abs(cp[q].b); }
  vec2 texel = u_full / u_size; // one texel of this level, in full-res px
  float lam = 0.002 * float(k); // small bias towards short vectors (per texel), so flat areas stay still
  vec2 seed0 = u_hasPrev == 1 ? texture(u_prev, uv).xy : vec2(0.0);
  // a flat patch has nothing to match: no motion here (never inherit a neighbour's vector into
  // flat background, or the motion gate would open there and smear the background)
  if (contrast < 0.012 * float(k)) { o = vec4(vec2(0.0), 0.0, 0.0); return; }
  float zero = cost(uv, vec2(0.0));
  vec2 bv = vec2(0.0);
  float best = zero;
  if (u_hasPrev == 1) {
    // seeds: the coarse vector here and at its 4 neighbours
    vec2 pt = 1.0 / u_prevSize;
    vec2 seeds[4];
    seeds[0] = texture(u_prev, uv + vec2(pt.x, 0.0)).xy;
    seeds[1] = texture(u_prev, uv - vec2(pt.x, 0.0)).xy;
    seeds[2] = texture(u_prev, uv + vec2(0.0, pt.y)).xy;
    seeds[3] = texture(u_prev, uv - vec2(0.0, pt.y)).xy;
    float c0 = cost(uv, seed0) + lam * length(seed0 / texel);
    if (c0 < best) { best = c0; bv = seed0; }
    for (int s = 0; s < 4; s++) {
      vec2 v = seeds[s];
      float c = cost(uv, v) + lam * length(v / texel);
      if (c < best) { best = c; bv = v; }
    }
  }
  vec2 centre = bv;
  for (int dy = -u_R; dy <= u_R; dy++) for (int dx = -u_R; dx <= u_R; dx++) {
    if (dx == 0 && dy == 0) continue;
    vec2 v = centre + vec2(float(dx), float(dy)) * texel;
    float c = cost(uv, v) + lam * length(v / texel);
    if (c < best) { best = c; bv = v; }
  }
  // confidence: moving must match clearly better than standing still, and match well for its contrast;
  // otherwise (content appearing / morphing rather than moving) it counts as still
  bool ok = best < 0.7 * zero && best < 0.6 * contrast;
  if (!ok) bv = vec2(0.0);
  o = vec4(bv, best, ok ? 1.0 : 0.0);
}`;

// ── Lucas-Kanade (Gauss-Newton) refinement of the flow on the image gradients, full-res px
const FS_LK = `${HEAD}
uniform sampler2D u_cur, u_ref, u_flow;
uniform vec2 u_size, u_full;
uniform float u_lod, u_damp;
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  vec2 v = texture(u_flow, uv).xy;
  vec2 tx = 1.0 / u_size;          // one flow texel in uv
  float px = exp2(u_lod);          // full-res px per flow texel
  mat2 G = mat2(0.0);
  vec2 b = vec2(0.0);
  for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
    vec2 q = uv + vec2(float(i), float(j)) * tx;
    float ic = luma(textureLod(u_cur, q, u_lod).rgb);
    float ix = (luma(textureLod(u_cur, q + vec2(tx.x, 0.0), u_lod).rgb) - luma(textureLod(u_cur, q - vec2(tx.x, 0.0), u_lod).rgb)) / (2.0 * px);
    float iy = (luma(textureLod(u_cur, q + vec2(0.0, tx.y), u_lod).rgb) - luma(textureLod(u_cur, q - vec2(0.0, tx.y), u_lod).rgb)) / (2.0 * px);
    float ir = luma(textureLod(u_ref, q + v / u_full, u_lod).rgb);
    float it = ir - ic;
    G[0][0] += ix * ix; G[0][1] += ix * iy; G[1][0] += ix * iy; G[1][1] += iy * iy;
    b += vec2(ix * it, iy * it);
  }
  G[0][0] += u_damp; G[1][1] += u_damp;
  float det = G[0][0] * G[1][1] - G[0][1] * G[1][0];
  vec2 dv = vec2(0.0);
  if (det > 1e-12) dv = -vec2(G[1][1] * b.x - G[0][1] * b.y, -G[1][0] * b.x + G[0][0] * b.y) / det;
  float dl = length(dv);
  if (dl > 2.0) dv *= 2.0 / dl;
  o = vec4(v + dv, 0.0, 0.0);
}`;

// ── flow post: 3x3 vector median + forward-backward consistency + structural photometric check
//    (z = reliability 0..1: the match must be consistent both ways AND the neighbourhood around the
//    matched point must actually look like the neighbourhood here — a flash, a cut or a word popping
//    into existence can match a single pixel by accident but never a whole patch)
const FS_POST = `${HEAD}
uniform sampler2D u_fwd, u_bwd, u_cur, u_ref;
uniform vec2 u_size, u_full;
uniform float u_consist, u_maxFlow, u_lod, u_photoTol;   // tolerance / plausible max vector, full-res px
void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  vec2 c[9];
  int k = 0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) c[k++] = texture(u_fwd, uv + vec2(float(i), float(j)) / u_size).xy;
  vec2 m = c[4];
  float bestD = FLT_MAX;
  for (int a = 0; a < 9; a++) {
    float d = 0.0;
    for (int b = 0; b < 9; b++) d += abs(c[a].x - c[b].x) + abs(c[a].y - c[b].y);
    if (d < bestD) { bestD = d; m = c[a]; }
  }
  vec2 back = texture(u_bwd, uv + m / u_full).xy;
  float tol = max(u_consist, 0.25 * length(m));
  float len = length(m);
  float ok = step(len, u_maxFlow) * step(length(m + back), tol);
  if (len > u_maxFlow) m *= u_maxFlow / len;
  // photometric / structural check over a 3x3 patch (one flow texel apart, at the flow's mip level)
  vec2 tx = 1.0 / u_size;
  vec3 pa[9];
  vec3 pb[9];
  vec3 mc = vec3(0.0);
  int n = 0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 q = uv + vec2(float(i), float(j)) * tx;
    pa[n] = textureLod(u_cur, q, u_lod).rgb;
    pb[n] = textureLod(u_ref, q + m / u_full, u_lod).rgb;
    mc += pa[n];
    n++;
  }
  mc /= 9.0;
  float e = 0.0;
  float ct = 0.0;
  for (int q = 0; q < 9; q++) {
    vec3 d = abs(pa[q] - pb[q]);
    vec3 g = abs(pa[q] - mc);
    e += d.r + d.g + d.b;
    ct += g.r + g.g + g.b;
  }
  e /= 9.0;
  ct /= 9.0;
  // fractional reliability: a patch that matches just barely counts less than a clean match
  float pt = max(u_photoTol, 0.3 * ct);
  ok *= clamp((pt - e) / max(1e-4, 0.5 * pt), 0.0, 1.0);
  o = vec4(m, ok, 0.0);
}`;

// ── flow fill (object-level motion): a solid letter is flat inside, so block matching finds no
//    motion there and a pixel on a moving edge can fail its match; the motion would then stop at
//    the outline and the interior / the freshly uncovered or newly covered area would look static.
//    Wherever the two real sub-frames actually differ at a pixel but the flow there is unusable, the
//    pixel adopts the average of its neighbours that DO have a reliable, non-zero flow; repeated,
//    this floods the whole moved object (interior included) with its motion, while pixels that did
//    not change (static background, a fade) stay still.
const FS_FILL = `${HEAD}
uniform sampler2D u_flow, u_a, u_b;
uniform vec2 u_size, u_full;
uniform float u_lod, u_minMove, u_diffTol;
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  vec4 v = texture(u_flow, uv);
  if (v.z > 0.5 && length(v.xy) > u_minMove) { o = vec4(v.xy, v.z, 0.0); return; }
  float d = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 q = uv + vec2(float(i), float(j)) / u_size;
    d = max(d, abs(luma(textureLod(u_a, q, u_lod).rgb) - luma(textureLod(u_b, q, u_lod).rgb)));
  }
  if (d < u_diffTol) { o = vec4(vec2(0.0), 1.0, 0.0); return; }
  vec2 s = vec2(0.0);
  float n = 0.0;
  for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
    if (i == 0 && j == 0) continue;
    vec4 nb = texture(u_flow, uv + vec2(float(i), float(j)) / u_size);
    if (nb.z > 0.5 && length(nb.xy) > u_minMove) { s += nb.xy; n += 1.0; }
  }
  o = n > 0.0 ? vec4(s / n, 1.0, 0.0) : vec4(vec2(0.0), 0.0, 0.0);
}`;

// ── flow smooth: 3x3 average over the reliable non-zero vectors (still pixels are never dragged
//    in), so the flooded interior of a moved object carries one coherent vector instead of the
//    seams between the outline vectors it was filled from — the ghost warp then stays smooth
const FS_SMOOTH = `${HEAD}
uniform sampler2D u_flow;
uniform vec2 u_size;
uniform float u_minMove;
void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  vec4 self = texture(u_flow, uv);
  vec2 s = vec2(0.0);
  float n = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec4 nb = texture(u_flow, uv + vec2(float(i), float(j)) / u_size);
    if (nb.z > 0.5 && length(nb.xy) > u_minMove) { s += nb.xy; n += 1.0; }
  }
  o = n > 0.0 ? vec4(s / n, 1.0, 0.0) : vec4(self.xy * step(0.5, self.z), self.z, 0.0);
}`;

// ── motion magnitude map: max over the RELIABLE flow fields only (subject segmentation)
const FS_MAXMAG = `${HEAD}
uniform sampler2D u_prev, u_a, u_b;
uniform int u_first, u_hasB;
uniform vec2 u_size;
void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  float m = u_first == 1 ? 0.0 : texture(u_prev, uv).x;
  vec4 a = texture(u_a, uv);
  m = max(m, length(a.xy) * a.z);
  if (u_hasB == 1) { vec4 b = texture(u_b, uv); m = max(m, length(b.xy) * b.z); }
  o = vec4(m, 0.0, 0.0, 1.0);
}`;

// ── accumulator: + w x a real sub-frame
const FS_ACC = `${HEAD}
uniform sampler2D u_prev, u_src;
uniform int u_first;
uniform float u_weight;
uniform vec2 u_size;
void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  vec3 prev = u_first == 1 ? vec3(0.0) : textureLod(u_prev, uv, 0.0).rgb;
  o = vec4(prev + textureLod(u_src, uv, 0.0).rgb * u_weight, 1.0);
}`;

// ── one gap of the shutter: the two real sub-frames A, B and the ghost sub-frames between them,
//    sampled densely along the optical-flow path and averaged with the trapezoid rule, then added to
//    the accumulator with the gap weight (v2GapWeight). The ghost at fraction f is
//    I_f(x) = (1-f) A(x - f F(x)) + f B(x - (1-f) Bk(x)): F points from A to B at x, Bk from B to A
//    at x, so B's sample is x - (1-f) Bk (Bk is pos_A - x, the opposite sign of F).
//    Wherever the motion has no valid source — a disocclusion (content entering or leaving: the
//    flows of the two frames disagree), a failed match, or a motion path that leaves the frame —
//    the ghost is the plain mix of the real sub-frames there (or the moving side's warp alone when
//    only one frame moves), so no hole, no black and no clamped-border sample is ever splatted.
const FS_GAP = `${HEAD}
uniform sampler2D u_prev, u_a, u_b, u_f, u_bw;
uniform int u_first, u_kMax;
uniform float u_gapW, u_spacing;
uniform vec2 u_size;
void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  vec3 a0 = textureLod(u_a, uv, 0.0).rgb;
  vec3 b0 = textureLod(u_b, uv, 0.0).rgb;
  vec4 f = texture(u_f, uv);                    // A -> B at x (full-res px) + reliability 0..1
  vec4 bk = texture(u_bw, uv);                  // B -> A at x (full-res px) + reliability 0..1
  vec2 F = f.xy;
  vec2 B = bk.xy;
  float lenF = length(F);
  float lenB = length(B);
  float wa = f.z;
  float wb = bk.z;
  // A->B and B->A agree at this pixel: one motion, the ghost interpolates between the two warps.
  // They disagree at a disocclusion (A says still, B says moving, or the reverse): the moving side
  // is the object in front, so its warp alone is used. No usable flow (a fade, a morph): neither
  // side warps and the ghost is the plain mix of the real sub-frames.
  float same = step(length(F + B), max(2.0, 0.25 * max(lenF, lenB)));
  float mA = wa * mix(step(lenB + 1.0, lenF), 1.0, same);
  float mB = wb * mix(step(lenF + 1.0, lenB), 1.0, same);
  float conf = max(mA, mB);
  // ghost sub-frames between the two real ones, as dense as the motion needs (continuous trail)
  int k = int(clamp(ceil(max(lenF, lenB) * conf / u_spacing) - 1.0, 0.0, float(u_kMax)));
  vec3 sum = 0.5 * (a0 + b0);
  for (int j = 0; j < u_kMax; j++) {
    if (j >= k) break;
    float fr = float(j + 1) / float(k + 1);
    vec2 qa = uv - F * fr / u_size;             // where x's content is at A for this ghost
    vec2 qb = uv - B * (1.0 - fr) / u_size;     // ... and where it is at B
    // a sample whose motion path leaves the frame has no source (CLAMP_TO_EDGE would smear the
    // border pixel into the trail), so each warp is validity-checked where it is sampled and the
    // other side (or the real sub-frame mix) is used instead
    float va = step(0.0, qa.x) * step(qa.x, 1.0) * step(0.0, qa.y) * step(qa.y, 1.0);
    float vb = step(0.0, qb.x) * step(qb.x, 1.0) * step(0.0, qb.y) * step(qb.y, 1.0);
    float wA = mA * (1.0 - fr) * va;
    float wB = mB * fr * vb;
    vec3 ca = textureLod(u_a, clamp(qa, 0.0, 1.0), 0.0).rgb;
    vec3 cb = textureLod(u_b, clamp(qb, 0.0, 1.0), 0.0).rgb;
    vec3 real = mix(a0, b0, fr);
    float den = wA + wB;
    // the moving side's path left the frame: the content at x is then the other frame's own pixel
    // there (e.g. background where a word has just moved out), never a half-faded guess
    vec3 warped = den > 1e-3 ? (ca * wA + cb * wB) / den : (mA > mB ? b0 : a0);
    sum += mix(real, warped, conf);
  }
  vec3 gap = sum / float(k + 1);
  vec3 prev = u_first == 1 ? vec3(0.0) : textureLod(u_prev, uv, 0.0).rgb;
  o = vec4(prev + gap * u_gapW, 1.0);
}`;

// ── final: gate the blurred stack by the motion map, mix the sharp frame back (Blend), flip to canvas
const FS_FINISH = `${HEAD}
uniform sampler2D u_acc, u_sharp, u_mag;
uniform vec2 u_size, u_magSize;
uniform int u_flip;
uniform float u_blend, u_gateLo, u_gateHi;
void main() {
  vec2 p = vec2(gl_FragCoord.x, u_flip == 1 ? u_size.y - gl_FragCoord.y : gl_FragCoord.y);
  vec2 uv = p / u_size;
  vec3 sharp = textureLod(u_sharp, uv, 0.0).rgb;
  vec3 blurred = textureLod(u_acc, uv, 0.0).rgb;
  // motion map, cross-smoothed over one flow texel so the gate never flickers patch by patch
  vec2 mt = 1.0 / u_magSize;
  float m = 0.4 * texture(u_mag, uv).x
    + 0.15 * (texture(u_mag, uv + vec2(mt.x, 0.0)).x + texture(u_mag, uv - vec2(mt.x, 0.0)).x + texture(u_mag, uv + vec2(0.0, mt.y)).x + texture(u_mag, uv - vec2(0.0, mt.y)).x);
  float g = smoothstep(u_gateLo, u_gateHi, m);
  vec3 res = mix(mix(blurred, sharp, u_blend), sharp, 1.0 - g);
  o = vec4(res, 1.0);
}`;

// ─────────────────────────────────────────────────────────────────────────────────────────────────

interface Prog {
  p: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}
interface Target {
  tex: WebGLTexture;
  fbo: WebGLFramebuffer;
  w: number;
  h: number;
}
interface Slot {
  tex: WebGLTexture;
  t: number;
  key: unknown;
  w: number;
  h: number;
  stamp: number;
  /** Tiny RGB thumbnail of the uploaded frame (scene-cut guard). */
  thumb: Float32Array | null;
}
type ProgName = 'flow' | 'lk' | 'post' | 'fill' | 'smooth' | 'maxmag' | 'acc' | 'gap' | 'finish';
interface GlState {
  canvas: AnyCanvas;
  gl: WebGL2RenderingContext;
  vao: WebGLVertexArrayObject;
  progs: Record<ProgName, Prog>;
  targets: Map<string, Target>;
  slots: Slot[];
  stamp: number;
  lost: boolean;
}

/** Uploaded sub-frames kept per composition: enough for the largest plan (Times 6 = 7 sub-frames) + 1. */
const SLOTS = 8;
/** Flow fill (object-level motion): a pixel whose two real sub-frames differ by more than this luma
 *  (0..1) has changed because of motion, so it adopts a neighbouring reliable flow when its own is
 *  unusable. flowFillIters floods it into the object, 2 flow texels per pass (5x5 window), far
 *  enough to cover a letter's interior at any frame size. */
const FLOW_DIFF_TOL = 0.06;
/** A flow shorter than this (full-res px) counts as still. */
const FLOW_MIN_MOVE = 1.5;
const flowFillIters = (minDim: number): number => Math.max(8, Math.min(48, Math.round(minDim / 16)));
/** Flow smoothing passes after the fill. */
const FLOW_SMOOTH_ITERS = 2;
const SCRATCH_UNIT = 7;
let state: GlState | null = null;
let disabled = false;

/** Counters for tests / cost checks. */
export const motionBlurGpuStats = {
  frames: 0,
  /** Real sub-frames uploaded to the GPU (not cached from an earlier frame). */
  uploads: 0,
  /** Consecutive-frame flow pairs estimated (each = forward + backward flow). */
  flows: 0,
  /** Ghost sub-frame samples synthesised along the optical flow (per-pixel count varies with the
   *  motion; this is the cap per gap summed over the gaps). */
  ghosts: 0,
  skipped: 0,
  lastReal: 0,
  lastGhosts: 0,
  lastLevel: 0,
  /** Cost checks only: wait for the GPU after each blur and add its ms (upload + flow + ghosting) here. */
  measure: false,
  gpuMs: 0,
};

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const s = gl.createShader(type);
  if (!s) return null;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    if (typeof console !== 'undefined') console.warn('motion blur shader:', gl.getShaderInfoLog(s));
    gl.deleteShader(s);
    return null;
  }
  return s;
}

function program(gl: WebGL2RenderingContext, fs: string): Prog | null {
  const v = compile(gl, gl.VERTEX_SHADER, VS);
  const f = compile(gl, gl.FRAGMENT_SHADER, fs);
  if (!v || !f) return null;
  const p = gl.createProgram();
  if (!p) return null;
  gl.attachShader(p, v);
  gl.attachShader(p, f);
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    if (typeof console !== 'undefined') console.warn('motion blur link:', gl.getProgramInfoLog(p));
    gl.deleteProgram(p);
    return null;
  }
  const u: Record<string, WebGLUniformLocation | null> = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) as number;
  for (let i = 0; i < n; i++) {
    const info = gl.getActiveUniform(p, i);
    if (info) u[info.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, info.name);
  }
  return { p, u };
}

function makeCanvas(): AnyCanvas | null {
  if (typeof document !== 'undefined') return document.createElement('canvas');
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(8, 8);
  return null;
}

function getGl(): GlState | null {
  if (disabled) return null;
  if (state && !state.lost && !state.gl.isContextLost()) return state;
  try {
    const canvas = makeCanvas();
    if (!canvas) {
      disabled = true;
      return null;
    }
    const gl = (canvas as HTMLCanvasElement).getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
    }) as WebGL2RenderingContext | null;
    if (!gl || !gl.getExtension('EXT_color_buffer_float')) {
      disabled = true;
      return null;
    }
    const srcs: Record<ProgName, string> = { flow: FS_FLOW, lk: FS_LK, post: FS_POST, fill: FS_FILL, smooth: FS_SMOOTH, maxmag: FS_MAXMAG, acc: FS_ACC, gap: FS_GAP, finish: FS_FINISH };
    const progs = {} as GlState['progs'];
    for (const [k, src] of Object.entries(srcs)) {
      const pr = program(gl, src);
      if (!pr) {
        disabled = true;
        return null;
      }
      progs[k as ProgName] = pr;
    }
    const vao = gl.createVertexArray();
    const buf = gl.createBuffer();
    if (!vao || !buf) {
      disabled = true;
      return null;
    }
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    const st: GlState = { canvas, gl, vao, progs, targets: new Map(), slots: [], stamp: 0, lost: false };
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

/** True when the WebGL2 optical-flow motion blur (v2) can run here. */
export function isMotionBlurGpuAvailable(): boolean {
  return Boolean(getGl());
}

function texParams(gl: WebGL2RenderingContext, minF: number, magF: number) {
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, minF);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, magF);
}

/**
 * A render target, reused by name. `half` = RGBA16F (linearly filterable in core WebGL2, used for
 * flows, the motion map and the accumulator); otherwise RGBA32F (nearest).
 */
function target(st: GlState, name: string, w: number, h: number, half: boolean): Target {
  const { gl } = st;
  let t = st.targets.get(name);
  if (t && t.w === w && t.h === h) return t;
  if (t) {
    gl.deleteTexture(t.tex);
    gl.deleteFramebuffer(t.fbo);
  }
  const tex = gl.createTexture()!;
  gl.activeTexture(gl.TEXTURE0 + SCRATCH_UNIT); // never disturb the textures bound for a pass
  gl.bindTexture(gl.TEXTURE_2D, tex);
  if (half) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    texParams(gl, gl.LINEAR, gl.LINEAR);
  } else {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, w, h, 0, gl.RGBA, gl.FLOAT, null);
    texParams(gl, gl.NEAREST, gl.NEAREST);
  }
  const fbo = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  t = { tex, fbo, w, h };
  st.targets.set(name, t);
  return t;
}

/** A cached sub-frame of this composition / size / time, if one was uploaded already. */
export function hasMotionBlurCachedFrame(t: number, w: number, h: number, key: unknown): boolean {
  const st = getGl();
  if (!st) return false;
  return Boolean(findSlot(st, t, w, h, key));
}

function findSlot(st: GlState, t: number, w: number, h: number, key: unknown): Slot | null {
  for (const s of st.slots) if (s.key === key && s.w === w && s.h === h && Math.abs(s.t - t) < 1e-4) return s;
  return null;
}
// ── scene-cut guard: a 16x9 thumbnail of each sub-frame; two sub-frames whose thumbnails differ
//    globally (a flash, a fade to black, a jump to another scene) are a cut, and the shutter never
//    spans a cut (v2CutRange).
let thumbCtx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null;
function frameThumb(src: AnyCanvas): Float32Array | null {
  try {
    if (!thumbCtx) {
      const c = makeCanvas();
      if (!c) return null;
      c.width = MOTION_BLUR_V2_THUMB_W;
      c.height = MOTION_BLUR_V2_THUMB_H;
      thumbCtx = (c as HTMLCanvasElement).getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | null;
      if (!thumbCtx) return null;
    }
    thumbCtx.drawImage(src as CanvasImageSource, 0, 0, MOTION_BLUR_V2_THUMB_W, MOTION_BLUR_V2_THUMB_H);
    const d = thumbCtx.getImageData(0, 0, MOTION_BLUR_V2_THUMB_W, MOTION_BLUR_V2_THUMB_H).data;
    return v2ThumbFromPixels(d, MOTION_BLUR_V2_THUMB_W, MOTION_BLUR_V2_THUMB_H);
  } catch {
    return null;
  }
}
/** A free slot for this render: least recently used one not in use, or a new one up to SLOTS. */
function allocSlot(st: GlState, inUse: Set<Slot>): Slot | null {
  let cand: Slot | null = null;
  for (const s of st.slots) if (!inUse.has(s) && (!cand || s.stamp < cand.stamp)) cand = s;
  if (cand) return cand;
  if (st.slots.length < SLOTS) {
    const slot: Slot = { tex: st.gl.createTexture()!, t: 0, key: null, w: 0, h: 0, stamp: 0, thumb: null };
    st.slots.push(slot);
    return slot;
  }
  return null;
}

/** Uploads a frame into a slot (RGBA8 + mip-mapped: the mips are the image pyramid for the flow). */
function uploadSlot(st: GlState, slot: Slot, src: AnyCanvas, t: number, key: unknown, w: number, h: number): void {
  const { gl } = st;
  gl.activeTexture(gl.TEXTURE0 + SCRATCH_UNIT);
  gl.bindTexture(gl.TEXTURE_2D, slot.tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src as TexImageSource);
  texParams(gl, gl.LINEAR_MIPMAP_NEAREST, gl.LINEAR);
  gl.generateMipmap(gl.TEXTURE_2D);
  slot.t = t;
  slot.key = key;
  slot.w = w;
  slot.h = h;
}

function bindTex(gl: WebGL2RenderingContext, prog: Prog, name: string, unit: number, tex: WebGLTexture) {
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.uniform1i(prog.u[name] ?? null, unit);
}

function draw(gl: WebGL2RenderingContext, to: Target | null, w: number, h: number) {
  gl.bindFramebuffer(gl.FRAMEBUFFER, to ? to.fbo : null);
  gl.viewport(0, 0, w, h);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

/** Drops the cached sub-frames (e.g. after the composition changed). */
export function resetMotionBlurGpuCache(): void {
  if (state) state.slots.length = 0;
}

export interface MotionBlurOpticalFlowRequest {
  /** Real sub-frames in time order (oldest -> newest), one per entry of `times`; null = reuse the cached frame. */
  frames: Array<AnyCanvas | null>;
  times: number[];
  /** Index in `frames` of the sharp frame at `t`. */
  sharpIndex: number;
  w: number;
  h: number;
  t: number;
  /** Cached frames are only reused for the same composition (style + lyrics). */
  key: unknown;
  s: MotionBlurSettings;
}

/**
 * Runs the optical-flow motion blur on the real sub-frames: flow between every consecutive pair,
 * ghost sub-frames along the flow, shutter-weighted stack, motion gate and Blend. Returns the GL
 * canvas (y up the right way, ready for drawImage), or null when WebGL2 / a frame is missing.
 */
export function renderMotionBlurOpticalFlow(req: MotionBlurOpticalFlowRequest): AnyCanvas | null {
  const st = getGl();
  if (!st) return null;
  const { gl, canvas, progs } = st;
  const { w: W, h: H, key, s, times } = req;
  const R = times.length;
  const t0 = motionBlurGpuStats.measure ? performance.now() : 0;
  try {
    if (R < 2) return null;
    // ── scene-cut guard: thumbnails of every sub-frame (fresh canvas or the cached slot's) decide
    //    the run of the shutter that is on the same side of a cut as the sharp frame
    const sharpIndex = Math.max(0, Math.min(R - 1, req.sharpIndex));
    const thumbs: Array<Float32Array | null> = [];
    for (let i = 0; i < R; i++) {
      const src = req.frames[i];
      if (src) thumbs.push(frameThumb(src));
      else {
        const cached = findSlot(st, times[i], W, H, key);
        thumbs.push(cached ? cached.thumb : null);
      }
    }
    let lo = 0;
    let hi = R - 1;
    if (thumbs.every(Boolean)) {
      const diffs: number[] = [];
      for (let i = 0; i < R - 1; i++) diffs.push(v2CutScore(thumbs[i]!, thumbs[i + 1]!));
      [lo, hi] = v2CutRange(diffs, sharpIndex);
    }
    // A cut right next to the sharp frame leaves a single sub-frame: the frame stays sharp (never a
    // CPU fallback that would smear across the cut).
    const n = hi - lo + 1;
    // ── real sub-frames: cached slots (same composition / size / time) or fresh uploads
    const inUse = new Set<Slot>();
    const slots: Slot[] = [];
    for (let i = lo; i <= hi; i++) {
      let slot = findSlot(st, times[i], W, H, key);
      if (!slot) {
        const src = req.frames[i];
        if (!src) return null;
        slot = allocSlot(st, inUse);
        if (!slot) return null;
        uploadSlot(st, slot, src, times[i], key, W, H);
        slot.thumb = thumbs[i];
        motionBlurGpuStats.uploads++;
      }
      slot.stamp = ++st.stamp;
      inUse.add(slot);
      slots.push(slot);
    }
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    gl.bindVertexArray(st.vao);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);

    const q = v2QualitySpec(s.v2Quality);
    const baseLvl = Math.max(0, Math.min(3, q.level));
    const kMax = q.kMax;
    const spacing = v2GhostSpacing(q, Math.min(W, H));
    const lvlSize = (k: number): [number, number] => [Math.max(1, W >> k), Math.max(1, H >> k)];
    let top = baseLvl;
    while (top < 12 && Math.max(...lvlSize(top + 1)) >= 24 && Math.min(...lvlSize(top + 1)) >= 8) top++;
    top = Math.min(top, baseLvl + 4);
    const [bw, bh] = lvlSize(baseLvl);
    const dummy = target(st, 'dummy', 1, 1, true);

    // ── optical flow between A and B (coarse-to-fine block matching + Lucas-Kanade refinement)
    const flowAB = (a: WebGLTexture, b: WebGLTexture, name: string): Target => {
      let prev: Target | null = null;
      gl.useProgram(progs.flow.p);
      const fu = progs.flow.u;
      bindTex(gl, progs.flow, 'u_cur', 0, a);
      bindTex(gl, progs.flow, 'u_ref', 1, b);
      gl.uniform2f(fu.u_full, W, H);
      for (let k = top; k >= baseLvl; k--) {
        const [lw, lh] = lvlSize(k);
        const out = target(st, `${name}p${k}`, lw, lh, true);
        gl.uniform1f(fu.u_lod, k);
        gl.uniform2f(fu.u_size, lw, lh);
        gl.uniform1i(fu.u_hasPrev, prev ? 1 : 0);
        gl.uniform1i(fu.u_R, prev ? 1 : 4);
        // the finest level uses a 3x3 patch: a 5x5 patch would drag a moving stroke's vector into
        // the flat background beside it (a smudge hugging every edge)
        gl.uniform1i(fu.u_P, k === baseLvl ? 1 : 2);
        bindTex(gl, progs.flow, 'u_prev', 2, prev ? prev.tex : dummy.tex);
        gl.uniform2f(fu.u_prevSize, prev ? prev.w : 1, prev ? prev.h : 1);
        draw(gl, out, lw, lh);
        prev = out;
      }
      let src = prev!;
      // Lucas-Kanade refinement on the finest flow level (2 damped Gauss-Newton iterations)
      gl.useProgram(progs.lk.p);
      const lu = progs.lk.u;
      bindTex(gl, progs.lk, 'u_cur', 0, a);
      bindTex(gl, progs.lk, 'u_ref', 1, b);
      gl.uniform2f(lu.u_size, bw, bh);
      gl.uniform2f(lu.u_full, W, H);
      gl.uniform1f(lu.u_lod, baseLvl);
      gl.uniform1f(lu.u_damp, 0.05);
      for (let it = 0; it < 2; it++) {
        const out = target(st, `${name}lk${it}`, bw, bh, true);
        bindTex(gl, progs.lk, 'u_flow', 2, src.tex);
        draw(gl, out, bw, bh);
        src = out;
      }
      return src;
    };
    const postFlow = (fwd: Target, bwd: Target, cur: WebGLTexture, ref: WebGLTexture, name: string): Target => {
      const out = target(st, name, bw, bh, true);
      gl.useProgram(progs.post.p);
      const pu = progs.post.u;
      bindTex(gl, progs.post, 'u_fwd', 0, fwd.tex);
      bindTex(gl, progs.post, 'u_bwd', 1, bwd.tex);
      bindTex(gl, progs.post, 'u_cur', 2, cur);
      bindTex(gl, progs.post, 'u_ref', 3, ref);
      gl.uniform2f(pu.u_size, bw, bh);
      gl.uniform2f(pu.u_full, W, H);
      gl.uniform1f(pu.u_consist, 2 * (W / bw));
      gl.uniform1f(pu.u_maxFlow, 0.08 * Math.max(W, H));
      gl.uniform1f(pu.u_lod, baseLvl);
      gl.uniform1f(pu.u_photoTol, 0.02);
      draw(gl, out, bw, bh);
      return out;
    };
    // flood the motion into the flat / unmatched parts of whatever changed between A and B
    const fillFlow = (post: Target, a: WebGLTexture, b: WebGLTexture, name: string): Target => {
      let cur = post;
      gl.useProgram(progs.fill.p);
      const fl = progs.fill.u;
      bindTex(gl, progs.fill, 'u_a', 1, a);
      bindTex(gl, progs.fill, 'u_b', 2, b);
      gl.uniform2f(fl.u_size, bw, bh);
      gl.uniform2f(fl.u_full, W, H);
      gl.uniform1f(fl.u_lod, baseLvl);
      gl.uniform1f(fl.u_minMove, FLOW_MIN_MOVE);
      gl.uniform1f(fl.u_diffTol, FLOW_DIFF_TOL);
      const iters = flowFillIters(Math.min(W, H));
      for (let it = 0; it < iters; it++) {
        const out = target(st, `${name}f${it & 1}`, bw, bh, true);
        bindTex(gl, progs.fill, 'u_flow', 0, cur.tex);
        draw(gl, out, bw, bh);
        cur = out;
      }
      // one coherent vector over the flooded shape (2 smoothing passes)
      gl.useProgram(progs.smooth.p);
      const su = progs.smooth.u;
      gl.uniform2f(su.u_size, bw, bh);
      gl.uniform1f(su.u_minMove, FLOW_MIN_MOVE);
      for (let it = 0; it < FLOW_SMOOTH_ITERS; it++) {
        const out = target(st, `${name}s${it & 1}`, bw, bh, true);
        bindTex(gl, progs.smooth, 'u_flow', 0, cur.tex);
        draw(gl, out, bw, bh);
        cur = out;
      }
      return cur;
    };

    // ── motion magnitude map (subject segmentation): max over every flow field at each pixel
    let magCur: Target | null = null;
    const magNext = (): Target => target(st, magCur && magCur === st.targets.get('magA') ? 'magB' : 'magA', bw, bh, true);
    const addMag = (a: Target, b: Target | null) => {
      const out = magNext();
      gl.useProgram(progs.maxmag.p);
      const mu = progs.maxmag.u;
      bindTex(gl, progs.maxmag, 'u_prev', 0, (magCur ?? dummy).tex);
      bindTex(gl, progs.maxmag, 'u_a', 1, a.tex);
      bindTex(gl, progs.maxmag, 'u_b', 2, (b ?? a).tex);
      gl.uniform1i(mu.u_first, magCur ? 0 : 1);
      gl.uniform1i(mu.u_hasB, b ? 1 : 0);
      gl.uniform2f(mu.u_size, bw, bh);
      draw(gl, out, bw, bh);
      magCur = out;
    };

    // ── accumulator (full res, half float): + weight x sample
    const accA = target(st, 'accA', W, H, true);
    const accB = target(st, 'accB', W, H, true);
    let accCur: Target | null = null;
    const accOut = (): Target => (accCur === accA ? accB : accA);
    const accReal = (slot: Slot, weight: number) => {
      const out = accOut();
      gl.useProgram(progs.acc.p);
      const au = progs.acc.u;
      bindTex(gl, progs.acc, 'u_prev', 0, (accCur ?? dummy).tex);
      bindTex(gl, progs.acc, 'u_src', 1, slot.tex);
      gl.uniform1i(au.u_first, accCur ? 0 : 1);
      gl.uniform1f(au.u_weight, weight);
      gl.uniform2f(au.u_size, W, H);
      draw(gl, out, W, H);
      accCur = out;
    };
    // one gap of the shutter: the trapezoid average of A, B and the dense ghost sub-frames between
    // them (as many as the motion needs, v2GhostCount), added with the gap weight
    const accGap = (a: Slot, b: Slot, f: Target, bw_: Target, gapW: number) => {
      const out = accOut();
      gl.useProgram(progs.gap.p);
      const gu = progs.gap.u;
      bindTex(gl, progs.gap, 'u_prev', 0, (accCur ?? dummy).tex);
      bindTex(gl, progs.gap, 'u_a', 1, a.tex);
      bindTex(gl, progs.gap, 'u_b', 2, b.tex);
      bindTex(gl, progs.gap, 'u_f', 3, f.tex);
      bindTex(gl, progs.gap, 'u_bw', 4, bw_.tex);
      gl.uniform1i(gu.u_first, accCur ? 0 : 1);
      gl.uniform1i(gu.u_kMax, kMax);
      gl.uniform1f(gu.u_gapW, gapW);
      gl.uniform1f(gu.u_spacing, spacing);
      gl.uniform2f(gu.u_size, W, H);
      draw(gl, out, W, H);
      accCur = out;
    };

    // ── shutter: every gap between two real sub-frames contributes its average with weight 1/(n-1)
    //    (v2GapWeight): the shutter window is the union of the gaps, the weights sum to 1
    const gapW = v2GapWeight(n);
    if (n === 1) {
      // cut right beside the sharp frame: only the sharp sub-frame, no motion map -> the gate is 0
      // everywhere -> the sharp frame
      accReal(slots[0], 1);
      const zero = target(st, 'magZero', bw, bh, true);
      gl.bindFramebuffer(gl.FRAMEBUFFER, zero.fbo);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      magCur = zero;
    }
    for (let i = 0; i < n - 1; i++) {
      const rawF = flowAB(slots[i].tex, slots[i + 1].tex, 'f');
      const rawB = flowAB(slots[i + 1].tex, slots[i].tex, 'b');
      const fwd = fillFlow(postFlow(rawF, rawB, slots[i].tex, slots[i + 1].tex, 'postF'), slots[i].tex, slots[i + 1].tex, 'fillF');
      const bwd = fillFlow(postFlow(rawB, rawF, slots[i + 1].tex, slots[i].tex, 'postB'), slots[i].tex, slots[i + 1].tex, 'fillB');
      motionBlurGpuStats.flows++;
      addMag(fwd, bwd);
      accGap(slots[i], slots[i + 1], fwd, bwd, gapW);
      motionBlurGpuStats.ghosts += kMax;
    }

    // ── final: motion gate (subject segmentation) + Blend, straight to the canvas
    const gt = v2GateThresholds(Math.min(W, H));
    gl.useProgram(progs.finish.p);
    const fu2 = progs.finish.u;
    bindTex(gl, progs.finish, 'u_acc', 0, (accCur ?? accA).tex);
    bindTex(gl, progs.finish, 'u_sharp', 1, slots[Math.max(0, Math.min(n - 1, sharpIndex - lo))].tex);
    bindTex(gl, progs.finish, 'u_mag', 2, (magCur ?? dummy).tex);
    gl.uniform2f(fu2.u_size, W, H);
    gl.uniform2f(fu2.u_magSize, bw, bh);
    gl.uniform1i(fu2.u_flip, 1);
    gl.uniform1f(fu2.u_blend, Math.min(1, Math.max(0, s.v2Blend / 100)));
    gl.uniform1f(fu2.u_gateLo, gt.lower);
    gl.uniform1f(fu2.u_gateHi, gt.upper);
    draw(gl, null, W, H);

    motionBlurGpuStats.frames++;
    motionBlurGpuStats.lastReal = n;
    motionBlurGpuStats.lastGhosts = kMax;
    motionBlurGpuStats.lastLevel = baseLvl;
    if (motionBlurGpuStats.measure) {
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      motionBlurGpuStats.gpuMs += performance.now() - t0;
    }
    // a context lost mid-frame (a phone / tablet out of GPU memory) leaves a blank canvas: copying
    // it over the frame turned the whole preview black; keep the sharp frame instead
    if (gl.isContextLost()) {
      st.lost = true;
      return null;
    }
    return canvas;
  } catch (e) {
    if (typeof console !== 'undefined') console.warn('motion blur v2 failed:', e);
    return null;
  }
}
