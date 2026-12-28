/**
 * Electric border + Lightning on WebGL2 (2026-12-27): the two source fragment shaders (ElectricBorder,
 * Lightning), kept as they are apart from where each pixel's (along, across) border coordinates come
 * from, drawn without any library on one shared offscreen WebGL2 canvas (one context for both, so a
 * budget phone does not run out of contexts) and composited onto the 2D frame like Electric / Fire.
 *
 * Changes to the source shaders, all marked `// op2:` in the code:
 *  - ElectricBorder's `frameAt` (arc length round its rounded rect + signed distance) is still used for
 *    the box outline; for an element's own shape the signed distance is its traced field and the arc
 *    length comes from its arc-length map (edgeArcMap.ts), per loop: `uPerimeter`, `uCells`, `uSoft`
 *    become per-pixel values of the pixel's loop. Surges only run on the loop they were sent round.
 *    The wander amplitudes are scaled by `uHug` (Distance) and the strands sit `uLevel` px out. The
 *    canvas-edge fade is dropped (each pass is clipped to its element's region instead).
 *  - Lightning: the bolts run along the outline instead of up the canvas: local.x = distance from the
 *    outline (in the source's uv units, `uUnit` CSS px each), local.y = the way round the loop, with
 *    the lap scaled to a whole number of noise periods so the bolt closes on itself without a seam.
 *    The bolt's first three warp octaves are scaled by `uHug` (Distance), branches fork outward, the
 *    widths use their own unit (`uWidthUnit`), and a strike comes in along the outline's normal at its
 *    contact point (the source: straight down to the click). The canvas-edge fade fades with distance
 *    from the outline instead.
 * Returns false when WebGL2 is unavailable (the callers then use their Canvas 2D stand-ins).
 */
import type { EdgeShape } from './edgeShape';
import { arcMapOf } from './edgeArcMap';

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;
type Dst = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export const EB_ARCS = 4;
export const EB_PULSES = 3;
export const LT_BOLTS = 4;
export const LT_STRIKES = 4;
const SURGE_SPEED = 560;

const VS = `#version 300 es
layout(location = 0) in vec2 position;
out vec2 vUv;
void main() {
  vUv = position * 0.5 + 0.5;
  gl_Position = vec4(position, 0.0, 1.0);
}
`;

/** Shared: a pixel's signed distance (CSS px) and arc map entry from the piece's textures. */
const SHAPE_GLSL = `
uniform sampler2D tField;
uniform sampler2D tArc;
uniform vec4 uMap;
uniform vec2 uFieldSize;

// op2: signed distance from the traced field (CSS px), extended past its border like fieldAt
float op2Field(vec2 p, out vec2 cell) {
  vec2 f = (p - uMap.xy) / uMap.z;
  cell = clamp(f, vec2(0.5), uFieldSize - 0.5);
  return (textureLod(tField, cell / uFieldSize, 0.0).r + length(f - cell)) * uMap.z;
}

// op2: arc length round the nearest loop (CSS px), its length (CSS px) and index (-1 = none)
vec3 op2Arc(vec2 cell, out float loop) {
  vec4 a = textureLod(tArc, cell / uFieldSize, 0.0);
  loop = floor(a.w + 0.5);
  float P = max(a.z, 1.0) * uMap.z;
  float u = atan(a.y, a.x) / 6.28318530718;
  u = u - floor(u);
  return vec3(u * P, P, u);
}
`;

/** The ElectricBorder fragment shader (source FRAGMENT), changes marked op2. */
export const EB_FS = `#version 300 es
precision highp float;
precision highp int;

uniform vec2 uSize;
uniform float uRatio;
uniform vec2 uCenter;
uniform vec2 uHalf;
uniform float uRadius;
uniform vec3 uParam;
uniform float uBoxPerimeter;
uniform vec4 uBoxCells;
uniform vec2 uBoxSoft;
uniform float uBox;
uniform float uHug;
uniform float uLevel;
uniform float uTime;
uniform float uPower;
uniform float uReveal;
uniform vec3 uHover;
uniform float uHoverRadius;
uniform vec4 uPulses[${EB_PULSES}];
uniform vec3 uCore;
uniform vec3 uGlowColor;
uniform float uIntensity;
uniform float uGlow;
uniform float uThickness;
uniform float uStrands;
uniform float uChaos;
uniform float uSpread;
uniform float uFlicker;
uniform float uInk;
uniform vec4 uArcEnds[${EB_ARCS}];
uniform vec4 uArcShape[${EB_ARCS}];
${SHAPE_GLSL}
in vec2 vUv;
out vec4 fragColor;

// op2: per pixel (its loop's length and noise cells); uniforms in the source
float uPerimeter;
vec4 uCells;
vec2 uSoft;

uint scramble(uint x) {
  x ^= x >> 16u;
  x *= 0x7feb352du;
  x ^= x >> 15u;
  x *= 0x846ca68bu;
  x ^= x >> 16u;
  return x;
}

vec2 slant(uint x, uint y, uint seed) {
  uint h = scramble(x * 0x8da6b343u + y * 0xd8163841u + seed * 0xcb1ab31fu);
  return vec2(uvec2(h, h >> 8u) & 255u) / 127.5 - 1.0;
}

vec2 ring(vec2 p, float period, uint seed) {
  vec2 i = floor(p);
  vec2 f = p - i;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float du = 30.0 * f.x * f.x * (f.x * (f.x - 2.0) + 1.0);
  uint x0 = uint(mod(i.x, period));
  uint x1 = uint(mod(i.x + 1.0, period));
  uint y0 = uint(i.y + 65536.0);
  vec2 ga = slant(x0, y0, seed);
  vec2 gb = slant(x1, y0, seed);
  vec2 gc = slant(x0, y0 + 1u, seed);
  vec2 gd = slant(x1, y0 + 1u, seed);
  float va = dot(ga, f);
  float vb = dot(gb, f - vec2(1.0, 0.0));
  float vc = dot(gc, f - vec2(0.0, 1.0));
  float vd = dot(gd, f - vec2(1.0, 1.0));
  float k = va - vb - vc + vd;
  float value = va + u.x * (vb - va) + u.y * (vc - va) + u.x * u.y * k;
  float gx = ga.x + u.x * (gb.x - ga.x) + u.y * (gc.x - ga.x) + u.x * u.y * (ga.x - gb.x - gc.x + gd.x);
  return vec2(value, gx + du * (vb - va + u.y * k));
}

float wobble(float x, uint seed) {
  return ring(vec2(x, 0.5), 1048576.0, seed).x;
}

vec2 frameAt(vec2 p) {
  vec2 inner = max(uHalf - uRadius, 0.0);
  vec2 q = abs(p) - inner;
  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - uRadius;
  float quarter = uPerimeter * 0.25;
  vec2 v = abs(p) - uParam.xy;
  float t;
  if (v.x > 0.0 && v.y > 0.0) t = uParam.x + uParam.z * atan(v.x, v.y);
  else if (v.x > v.y) t = uParam.x + 1.5707963 * uParam.z + uParam.y - abs(p.y);
  else t = abs(p.x);
  t = clamp(t, 0.0, quarter);
  float s = p.x >= 0.0 ? (p.y < 0.0 ? t : 2.0 * quarter - t) : (p.y < 0.0 ? 4.0 * quarter - t : 2.0 * quarter + t);
  return vec2(s, d);
}

vec2 glowShape(float line, float spread, float w) {
  float x = abs(line);
  float y = abs(spread);
  return vec2(exp(-x * x / (w * w * 0.5)) + exp(-y / (w * 2.2)) * 0.6, exp(-y / (w * 4.5)) * 0.5);
}

void addArc(vec2 p, vec4 ends, vec4 info, float t, inout vec3 light, inout float energy, inout float hot) {
  if (info.y < 0.002) return;
  vec2 ab = ends.zw - ends.xy;
  float len = max(length(ab), 1.0);
  vec2 dir = ab / len;
  vec2 rel = p - ends.xy;
  float along = dot(rel, dir);
  float side = dot(rel, vec2(-dir.y, dir.x));
  float margin = abs(info.x) + (0.6 + uChaos) * (2.0 + len * 0.08) + uThickness * 12.0 + 10.0;
  if (along < -margin || along > len + margin || abs(side) > margin) return;
  float u = clamp(along / len, 0.0, 1.0);
  float taper = sin(3.14159265 * u);
  float settle = smoothstep(0.0, 0.15, u) * smoothstep(1.0, 0.85, u);
  float bendSlope = 3.14159265 / len * cos(3.14159265 * u) * settle;
  float beyond = max(-along, 0.0) + max(along - len, 0.0);
  for (int c = 0; c < 2; c++) {
    uint seed = uint(info.z * 131.0) + uint(c) * 29u + 7u;
    float jag = 0.0;
    float jagSlope = 0.0;
    float wave = max(len * 0.3, 14.0);
    // op2: the jag shrinks with Distance like the strands (never below 0.3 of the source)
    float weight = (0.6 + uChaos) * (1.5 + len * 0.05) * (c == 0 ? 1.0 : 1.5) * max(uHug, 0.3);
    for (int o = 0; o < 3; o++) {
      vec2 n = ring(vec2(along / wave + info.z * 3.0, t * (1.4 + float(o) * 1.1)), 1048576.0, seed + uint(o));
      jag += n.x * weight;
      jagSlope += n.y * weight / wave;
      wave *= 0.42;
      weight *= 0.4;
    }
    float offset = (info.x + jag) * taper;
    float offsetSlope = (info.x + jag) * bendSlope + jagSlope * taper * settle;
    float across = (side - offset) / sqrt(1.0 + offsetSlope * offsetSlope);
    float gap = length(vec2(beyond, across));
    float w = uThickness * (c == 0 ? 0.9 : 0.6);
    vec2 g = glowShape(gap, gap, w);
    float k = info.y * (c == 0 ? 1.0 : 0.45);
    light += (uCore * g.x + uGlowColor * g.y * uGlow) * k;
    energy += (g.x + g.y * uGlow) * k;
    hot += exp(-gap * gap / (w * w * 0.16)) * k * (c == 0 ? 1.0 : 0.0);
  }
}

void main() {
  // op2: frame CSS px (y down); the border coordinates from the box or the element's shape
  vec2 p = vec2(vUv.x, 1.0 - vUv.y) * uSize;
  vec2 frame;
  float loop = 0.0;
  if (uBox > 0.5) {
    uPerimeter = uBoxPerimeter;
    uCells = uBoxCells;
    uSoft = uBoxSoft;
    frame = frameAt(p - uCenter);
  } else {
    vec2 cell;
    float dist = op2Field(p, cell);
    vec3 arc = op2Arc(cell, loop);
    uPerimeter = arc.y;
    uCells = vec4(max(1.0, floor(arc.y / 75.0 + 0.5)), max(2.0, floor(arc.y / 25.0 + 0.5)), max(3.0, floor(arc.y / 9.0 + 0.5)), max(4.0, floor(arc.y / 4.0 + 0.5)));
    uSoft = vec2(max(1.0, floor(arc.y / 150.0 + 0.5)), max(1.0, floor(arc.y / 50.0 + 0.5)));
    frame = vec2(arc.x, dist);
  }
  float s = frame.x;
  float d = frame.y - uLevel;
  float t = uTime;
  vec3 light = vec3(0.0);
  float energy = 0.0;
  float hot = 0.0;

  float along = min(s, uPerimeter - s);
  float front = uReveal * (uPerimeter * 0.5 + 80.0);
  float shown = smoothstep(front, front - 70.0, along) * uPower;
  float flare = uReveal < 1.0 ? exp(-pow((along - front + 30.0) / 26.0, 2.0)) * uPower : 0.0;

  vec2 toHover = p - uHover.xy;
  float heat = uHover.z * exp(-dot(toHover, toHover) / (uHoverRadius * uHoverRadius));
  float surge = 0.0;
  for (int i = 0; i < ${EB_PULSES}; i++) {
    vec4 pulse = uPulses[i];
    // op2: a surge runs round its own loop only (w = loop index)
    if (pulse.z <= 0.0 || abs(pulse.w - loop) > 0.5) continue;
    float gap = abs(s - pulse.x);
    gap = min(gap, uPerimeter - gap);
    float wave = (gap - pulse.y * ${SURGE_SPEED}.0) / 46.0;
    surge += exp(-wave * wave) * pulse.z * exp(-pulse.y * 1.2);
  }
  heat = min(heat * 0.7 + surge * 0.8 + flare * 0.6, 1.2);
  // op2: no canvas-edge fade (each pass is clipped to its element's region)
  float frameFade = 1.0;

  float edge = abs(d);
  float inward = d < 0.0 ? exp(d / 14.0) : 1.0;
  float bloom = (exp(-edge / 3.0) * 0.1 + exp(-edge / 16.0) * 0.05 * inward) * uGlow * (1.0 + heat * 0.6) * shown;
  light += uGlowColor * bloom;
  energy += bloom;

  float bendAmp = uSpread * 16.0 * (1.0 + heat * 0.35);
  float rippleAmp = uSpread * 6.0 * (1.0 + heat * 0.3);
  float crinkleAmp = uChaos * 4.5 * (1.0 + heat * 0.3);
  float squeeze = min(1.0, 34.0 / max((bendAmp + rippleAmp) * 1.6 + crinkleAmp, 1e-3));
  bendAmp *= squeeze;
  rippleAmp *= squeeze;
  crinkleAmp *= squeeze;
  // op2: Distance keeps the wander within about the distance
  bendAmp *= uHug;
  rippleAmp *= uHug;
  crinkleAmp *= uHug;
  float reach = (bendAmp * 1.9 + rippleAmp + crinkleAmp * 1.6) * 1.3 + uThickness * 14.0 + 8.0;
  if (edge < reach && shown > 0.0) {
    float fade = smoothstep(reach, reach * 0.55, edge);
    float count = min(uStrands + heat * 1.2, 6.0);
    float slopeScale = 1.0 / uPerimeter;
    for (int i = 0; i < 6; i++) {
      float fi = float(i);
      if (fi >= ceil(count)) break;
      float present = clamp(count - fi, 0.0, 1.0);
      uint seed = uint(i) * 7u + 3u;
      float lead = i == 0 ? 1.0 : 0.0;
      float range = mix(1.35 + fi * 0.18, 0.7, lead);
      float x = s * slopeScale;
      vec2 a = ring(vec2(x * uCells.x, t * 0.7 + fi * 3.1), uCells.x, seed);
      vec2 b = ring(vec2(x * uCells.y, t * 1.9 + fi * 1.7), uCells.y, seed + 1u);
      vec2 c = ring(vec2(x * uCells.z, t * 4.6 + fi * 0.9), uCells.z, seed + 2u);
      vec2 e = ring(vec2(x * uCells.w, t * 6.8), uCells.w, seed + 3u);
      float offset = (a.x * bendAmp + b.x * rippleAmp) * range + (c.x + e.x * 0.35) * crinkleAmp;
      float slope =
        ((a.y * uCells.x * bendAmp + b.y * uCells.y * rippleAmp) * range +
          (c.y * uCells.z + e.y * 0.35 * uCells.w) * crinkleAmp) *
        slopeScale;
      float drift = lead > 0.5 ? 0.0 : wobble(fi * 7.3, seed + 9u) * 2.5 * uSpread * uHug;
      offset += drift;
      float across = (d - offset) / sqrt(1.0 + slope * slope);
      float spread = d - a.x * bendAmp * range - drift;
      float swell = 0.5 + 0.5 * ring(vec2(x * uSoft.y, t * 2.0 + fi * 5.1), uSoft.y, seed + 8u).x;
      float w = uThickness * mix(0.55, 1.0, lead) * (0.5 + swell);
      float vis = mix(0.3 + 0.45 * smoothstep(-0.25, 0.2, ring(vec2(x * uSoft.x, t * 0.5 + fi * 3.7), uSoft.x, seed + 5u).x), 1.0, lead);
      float spark = 1.0 - uFlicker * 0.3 * (0.5 + 0.5 * wobble(t * 13.0 + fi * 2.3, seed + 6u));
      float weight = max(vis, heat * 0.6) * spark * fade * present * (0.7 + 0.6 * swell);
      vec2 g = glowShape(across, spread, w) * weight;
      g.y *= inward;
      float haze = uGlow * (1.0 + heat * 0.5) * (1.0 - uInk * 0.7);
      light += uCore * g.x + uGlowColor * g.y * haze;
      energy += g.x + g.y * haze;
      hot += exp(-across * across / (w * w * 0.16)) * lead * weight;
    }
    light *= shown;
    energy *= shown;
    hot *= shown;
  }

  for (int i = 0; i < ${EB_ARCS}; i++) addArc(p, uArcEnds[i], uArcShape[i], t, light, energy, hot);

  float breath = 1.0 + uFlicker * 0.5 * wobble(t * 4.6 + 7.0, 3u);
  float gain = uIntensity * breath * (1.0 + heat * 0.25) * 1.4;
  light *= frameFade;
  energy *= frameFade;
  hot *= frameFade;
  float alpha = 1.0 - exp(-energy * gain);
  vec3 color = mix(1.0 - exp(-light * gain), alpha * light / max(energy, 1e-4), uInk);
  color = mix(color, vec3(alpha), clamp(hot, 0.0, 1.0) * uInk * 0.85);
  float grain = (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
  alpha = clamp(alpha + grain, 0.0, 1.0);
  fragColor = vec4(clamp(color + grain, 0.0, alpha), alpha);
}
`;

/** The Lightning fragment shader (source FRAGMENT), changes marked op2. */
export const LT_FS = `#version 300 es
precision highp float;

uniform vec2 uResolution;
uniform float uPhase;
uniform vec3 uColor;
uniform float uIntensity;
uniform float uSize;
uniform float uThickness;
uniform float uGlow;
uniform float uFlicker;
uniform float uBranches;
uniform float uXOffset;
uniform float uTurn;
uniform float uSpread;
uniform int uBolts;
uniform vec4 uPointer;
uniform float uPointerLoop;
uniform vec4 uStrikes[${LT_STRIKES}];
uniform vec4 uStrikeInfo[${LT_STRIKES}];
uniform vec4 uStrikeDir[${LT_STRIKES}];
uniform float uFlash;
uniform float uIntro;
uniform float uLight;
uniform float uFade;
uniform float uOpacity;
uniform float uUnit;
uniform float uWidthUnit;
uniform float uCanvasK;
uniform float uHug;
uniform float uLevel;
uniform float uLaneK;
uniform float uReach;
uniform int uOctaves;
${SHAPE_GLSL}
in vec2 vUv;
out vec4 outColor;

const float TAU = 6.28318530718;
const float PERIOD = 8.0;
const float WARP = 2.1;

vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy) * 2.0 - 1.0;
}

float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

float gnoise(vec2 p, float period) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = dot(hash22(mod(i, period)), f);
  float b = dot(hash22(mod(i + vec2(1.0, 0.0), period)), f - vec2(1.0, 0.0));
  float c = dot(hash22(mod(i + vec2(0.0, 1.0), period)), f - vec2(0.0, 1.0));
  float d = dot(hash22(mod(i + vec2(1.0, 1.0), period)), f - vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p, int octaves) {
  float value = 0.0;
  float amplitude = 0.5;
  float period = PERIOD;
  for (int i = 0; i < 8; i++) {
    if (i >= octaves) break;
    value += amplitude * gnoise(p, period);
    p = p * 2.0 + vec2(17.0, 31.0);
    period *= 2.0;
    amplitude *= 0.5;
  }
  return value;
}

float warpField(vec2 q, float base, float reach, int octaves) {
  float value = 0.0;
  float amplitude = 0.5;
  float period = PERIOD;
  for (int i = 0; i < 8; i++) {
    if (i >= octaves) break;
    float weight = 1.0;
    if (i >= 3) {
      float estimate = abs(base + value * WARP);
      weight = 1.0 - smoothstep(reach * 0.6, reach, estimate);
      if (weight <= 0.0) break;
      reach *= 0.62;
    }
    // op2: Distance keeps the bolt's three big swings within about the distance
    value += amplitude * gnoise(q, period) * weight * (i < 3 ? uHug : 1.0);
    q = q * 2.0 + vec2(17.0, 31.0);
    period *= 2.0;
    amplitude *= 0.5;
  }
  return value * WARP;
}

float flicker(float seed) {
  float steady = 0.82 + 0.18 * sin(TAU * (uPhase * 13.0 + seed)) * sin(TAU * (uPhase * 7.0 + seed * 1.7));
  float burst = 0.0;
  for (int j = 0; j < 3; j++) {
    float at = hash11(seed * 17.0 + float(j) * 5.3);
    float since = fract(uPhase - at) * 10.0;
    burst += exp(-since * 7.0) * (0.75 + 0.45 * sin(since * 70.0));
  }
  return mix(1.0, steady + burst * 0.9, uFlicker);
}

float glow(float d, float width) {
  float reach = d / (width * 3.5);
  return width / (d + width * 0.08) / (1.0 + reach * reach);
}

vec2 gDrift;
float gWidth;
float gCore;
float gPixel;

vec3 bolt(
  vec2 p,
  vec2 offset,
  float seed,
  float pinned,
  float front,
  float strength,
  float branches,
  float blink,
  float branchGain,
  vec2 range,
  float heat,
  int octaves
) {
  vec2 q = p * uSize + gDrift + offset;
  float pin = pinned > 0.5 ? fbm(gDrift + offset, octaves) * WARP : 0.0;
  float warp = warpField(q, p.x - pin, 1.3 * max(1.0, uGlow), octaves) - pin;
  float crackle = heat > 0.001 ? heat * 0.012 * gnoise(q * 9.0 + vec2(41.0, 7.0), PERIOD * 9.0) : 0.0;
  float x = p.x + warp + crackle;
  // op2: away from the outline the bolts' halo follows the outline itself (its distance field is smooth;
  // the warp there would be read from the nearest loop's far side and streak the haze)
  if (pinned < 0.5) x = mix(x, p.x, smoothstep(0.08, 0.3, abs(p.x)));
  float d = length(vec2(x, max(front - p.y, 0.0)));
  float energy = glow(d, gWidth * (1.0 + heat * 0.6)) * strength;
  float core = (1.0 - smoothstep(gCore - gPixel, gCore + gPixel, d)) * min(strength, 1.6);
  float line = glow(d, gWidth * 0.55) * strength;

  for (int k = 0; k < 6; k++) {
    float order = float(k) + 0.5;
    if (order > branches + heat * 2.0) break;
    float h = seed * 31.0 + float(k) * 13.7;
    float start = mix(range.x, range.y, hash11(h));
    float span = mix(0.22, 0.7, hash11(h + 3.0));
    if (pinned > 0.5) span = min(span, max(start - 0.04, 0.06));
    float along = (start - p.y) / span;
    if (along <= 0.0 || along >= 1.0) continue;
    // op2: the bolts' branches fork outward, away from the element (strikes keep both sides)
    float side = pinned > 0.5 ? (hash11(h + 1.0) > 0.5 ? 1.0 : -1.0) : 1.0;
    float slope = mix(0.35, 1.15, hash11(h + 2.0));
    float offset = x - side * slope * (start - p.y);
    if (abs(offset) - 0.12 * along > gWidth * 13.0) continue;
    float gain = branchGain;
    if (blink > 0.5) {
      float window = fract(uPhase * 3.0 + hash11(h + 4.0));
      float shown = smoothstep(0.0, 0.03, window) * (1.0 - smoothstep(0.3, 0.42, window));
      gain *= max(shown, heat * 0.8);
      if (gain <= 0.001) continue;
      gain *= flicker(seed + order);
    }
    if (gain <= 0.001) continue;
    vec2 jq = q * 3.0 + vec2(order * 11.0, order * 5.0);
    float jag = (gnoise(jq, PERIOD * 3.0) * 0.12 + gnoise(jq * 3.0 + vec2(5.0, 9.0), PERIOD * 9.0) * 0.035) * along;
    float bd = abs(offset - jag);
    float taper = pow(1.0 - along, 1.6) * smoothstep(0.0, 0.2, along) * smoothstep(front, front + 0.08, p.y);
    energy += glow(bd, gWidth * 0.4) * taper * gain;
    line += glow(bd, gWidth * 0.2) * taper * gain;
    core += (1.0 - smoothstep(gCore * 0.6 - gPixel, gCore * 0.6 + gPixel, bd)) * taper * min(gain, 1.0) * 0.8;
  }
  return vec3(energy, core, line);
}

void main() {
  // op2: the pixel's place along / across its nearest loop of the element, in the source's uv units
  vec2 px = vec2(vUv.x, 1.0 - vUv.y) * uResolution;
  vec2 cell;
  float dist = op2Field(px, cell);
  float loop;
  vec3 arc = op2Arc(cell, loop);
  float laps = max(1.0, floor(arc.y / uUnit * uSize / PERIOD + 0.5));
  float lap = laps * PERIOD / uSize;
  float u = fract(arc.z + uTurn);
  vec2 local = vec2((dist - uLevel) / uUnit, u * lap);
  vec2 uv = vec2(local.x, 1.0 - 2.0 * u);
  gPixel = 1.0 / (uUnit * uCanvasK);
  gDrift = vec2(PERIOD) * uPhase;
  gWidth = 0.07 * uGlow * uWidthUnit / uUnit;
  gCore = uThickness > 0.0 ? max(0.0032 * uThickness * uWidthUnit, 0.5 * min(uThickness, 1.0)) / uUnit : 0.0;
  // op2: the hot spot sits on the outline (x 0) of one loop; y wraps round the lap
  float py = fract(uPointer.y + uTurn) * lap;
  float dy = local.y - py;
  dy -= lap * floor(dy / lap + 0.5);
  vec2 pointer = vec2(0.0, local.y - dy);
  vec2 toPointer = vec2(local.x, dy);
  float onLoop = abs(uPointerLoop - loop) < 0.5 ? 1.0 : 0.0;
  float heat = uPointer.z * onLoop * exp(-dot(toPointer, toPointer) / 0.09);
  int octaves = uOctaves;

  float energy = 0.0;
  float core = 0.0;
  float line = 0.0;

  for (int b = 0; b < ${LT_BOLTS}; b++) {
    if (b >= uBolts) break;
    float seed = float(b) * 7.13 + 0.37;
    float lane = uXOffset + (float(b) - 0.5 * float(uBolts - 1)) * uSpread * uLaneK;
    vec2 p = local - vec2(lane, 0.0);
    float near = exp(-pow(pointer.x - lane, 2.0) / 0.5);
    float lean = uPointer.z * onLoop * uPointer.w * near * exp(-pow(p.y - pointer.y, 2.0) / 0.14);
    p.x -= lean * clamp(pointer.x - lane, -0.45, 0.45) * 0.55;
    float reveal = uIntro >= 1.0 ? 1.0 : smoothstep(0.0, 0.08, uv.y - (1.1 - 2.4 * uIntro));
    float strength = flicker(seed) * reveal * (1.0 + heat * 1.4) * (1.0 + uFlash);
    // op2: the bolts' light ends softly before the edge of their element's region
    strength *= smoothstep(uReach, uReach * 0.55, abs(local.x));
    vec3 hit = bolt(
      p,
      vec2(float(b) * 3.0, float(b) * 5.0),
      seed,
      0.0,
      -1000.0,
      strength,
      uBranches * 6.0,
      1.0,
      reveal,
      vec2(0.0, lap),
      heat,
      octaves
    );
    energy += hit.x;
    core += hit.y;
    line += hit.z;
  }

  for (int j = 0; j < ${LT_STRIKES}; j++) {
    vec4 strike = uStrikes[j];
    if (strike.w <= 0.001) continue;
    vec4 info = uStrikeInfo[j];
    // op2: strike coordinates: x along the outline's tangent, y out along its normal (CSS px -> uv)
    vec4 dir = uStrikeDir[j];
    vec2 rel = (px - strike.xy) / uUnit;
    vec2 p = vec2(dot(rel, vec2(-dir.y, dir.x)), dot(rel, dir.xy));
    if (p.y < strike.z - 1.6) continue;
    vec3 hit = bolt(
      p,
      vec2(info.x * 0.731, info.x * 1.377),
      info.x,
      1.0,
      strike.z,
      strike.w,
      uBranches * 6.0,
      0.0,
      strike.w,
      vec2(0.12, info.y),
      heat,
      octaves
    );
    energy += hit.x + info.z * strike.w * glow(length(p), gWidth * 0.5) * 0.12;
    core += hit.y;
    line += hit.z;
  }

  float e = energy * uIntensity * 0.6;
  float hot = clamp(core + smoothstep(6.0, 20.0, e) * 0.55, 0.0, 1.0);
  // op2: Fade fades the light out with distance from the outline (the source: toward the canvas edges)
  float fade = uFade > 0.0 ? smoothstep(0.0, 1.0, 1.0 - abs(local.x) / (uFade * 1.5)) : 1.0;

  vec3 rgb;
  float alpha;
  if (uLight > 0.5) {
    float stroke = smoothstep(1.0, 3.6, line * uIntensity);
    float halo = 1.0 - exp(-e * 0.35);
    vec3 ink = uColor * 0.82;
    alpha = clamp(stroke + halo * 0.15, 0.0, 1.0);
    rgb = mix(ink, vec3(1.0), hot * 0.85) * alpha;
  } else {
    vec3 lit = 1.0 - exp(-uColor * e * 0.9);
    rgb = mix(lit, vec3(1.0), hot);
    alpha = clamp(max(rgb.r, max(rgb.g, rgb.b)), 0.0, 1.0);
  }
  float keep = fade * uOpacity;
  outColor = vec4(rgb * keep, alpha * keep);
}
`;

// ---- GL state --------------------------------------------------------------------------------------------

interface Prog {
  prog: WebGLProgram;
  u: Map<string, WebGLUniformLocation | null>;
}
interface Tex {
  field: WebGLTexture;
  arc: WebGLTexture;
}
interface GlState {
  canvas: AnyCanvas;
  gl: WebGL2RenderingContext;
  vao: WebGLVertexArrayObject;
  eb: Prog;
  lt: Prog;
  tex: Map<EdgeShape, Tex>;
}

let state: GlState | null = null;
let disabled = false;

function makeCanvas(): AnyCanvas | null {
  if (typeof document !== 'undefined') return document.createElement('canvas');
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(8, 8);
  return null;
}

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || 'shader');
  return sh;
}

function link(gl: WebGL2RenderingContext, fs: string): Prog {
  const prog = gl.createProgram()!;
  gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VS));
  gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.bindAttribLocation(prog, 0, 'position');
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link');
  const u = new Map<string, WebGLUniformLocation | null>();
  const count = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS) as number;
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(prog, i);
    if (info) u.set(info.name.replace(/\[0\]$/, ''), gl.getUniformLocation(prog, info.name));
  }
  return { prog, u };
}

function getGl(): GlState | null {
  if (state || disabled) return state;
  try {
    const canvas = makeCanvas();
    if (!canvas) {
      disabled = true;
      return null;
    }
    canvas.width = 8;
    canvas.height = 8;
    const gl = (canvas as HTMLCanvasElement).getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: true }) as WebGL2RenderingContext | null;
    if (!gl) {
      disabled = true;
      return null;
    }
    const eb = link(gl, EB_FS);
    const lt = link(gl, LT_FS);
    const vao = gl.createVertexArray()!;
    const buf = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    state = { canvas, gl, vao, eb, lt, tex: new Map() };
    (canvas as HTMLCanvasElement).addEventListener?.(
      'webglcontextlost',
      (e: Event) => {
        e.preventDefault();
        state = null;
      },
      { once: true }
    );
    return state;
  } catch {
    disabled = true;
    return null;
  }
}

/** True when the WebGL2 renderer can be used. */
export function boltGlAvailable(): boolean {
  return Boolean(getGl());
}

const MAX_TEX = 48;

function texFor(st: GlState, shape: EdgeShape): Tex {
  const hit = st.tex.get(shape);
  if (hit) {
    st.tex.delete(shape);
    st.tex.set(shape, hit);
    return hit;
  }
  const { gl } = st;
  const mk = (internal: number, format: number, w: number, h: number, data: Float32Array) => {
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, gl.FLOAT, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  };
  const map = arcMapOf(shape);
  const t: Tex = { field: mk(gl.R16F, gl.RED, shape.width, shape.height, shape.field), arc: mk(gl.RGBA16F, gl.RGBA, map.width, map.height, map.data) };
  st.tex.set(shape, t);
  while (st.tex.size > MAX_TEX) {
    const [k, v] = st.tex.entries().next().value as [EdgeShape, Tex];
    gl.deleteTexture(v.field);
    gl.deleteTexture(v.arc);
    st.tex.delete(k);
  }
  return t;
}

// ---- passes ----------------------------------------------------------------------------------------------

export interface Region {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** The source's rounded-rect path (pathOf), CSS px: centre, half sizes, radius, virtual radius, quarter. */
export interface EbBox {
  cx: number;
  cy: number;
  hx: number;
  hy: number;
  r: number;
  vr: number;
  ax: number;
  ay: number;
  quarter: number;
  perimeter: number;
}

export interface EbPass {
  /** The element's traced piece (own shape), or null with `box` set. */
  shape: EdgeShape | null;
  box?: EbBox;
  /** Field px -> CSS px: x * k + ox. */
  map: [number, number, number];
  hug: number;
  level: number;
  time: number;
  power: number;
  reveal: number;
  hover: [number, number, number];
  hoverRadius: number;
  /** Up to 3: s, age, on, loop. */
  pulses: number[];
  /** Up to 4 arcs: ends (ax, ay, bx, by) and shape (bow, strength, seed, 0), CSS px. */
  arcEnds: number[];
  arcShape: number[];
  region: Region;
}

export interface EbFrame {
  W: number;
  H: number;
  px: number;
  q: number;
  core: [number, number, number];
  glowColor: [number, number, number];
  intensity: number;
  glow: number;
  thickness: number;
  strands: number;
  chaos: number;
  spread: number;
  flicker: number;
  ink: number;
  passes: EbPass[];
}

export interface LtPass {
  shape: EdgeShape;
  map: [number, number, number];
  unit: number;
  widthUnit: number;
  hug: number;
  level: number;
  laneK: number;
  /** How far out (source uv units) the bolts' light may reach before it fades out (the region's margin). */
  reach: number;
  /** Hot spot: share of the way round (0-1), presence, strength; loop index. */
  pointer: [number, number, number, number];
  pointerLoop: number;
  /** Up to 4 strikes: contact x, y (CSS px), front, envelope. */
  strikes: number[];
  /** seed, reach, flash on, 0. */
  strikeInfo: number[];
  /** outward normal nx, ny, 0, 0. */
  strikeDir: number[];
  flash: number;
  intro: number;
  region: Region;
}

export interface LtFrame {
  W: number;
  H: number;
  px: number;
  q: number;
  phase: number;
  color: [number, number, number];
  intensity: number;
  size: number;
  thickness: number;
  glow: number;
  flicker: number;
  branches: number;
  xOffset: number;
  turn: number;
  spread: number;
  bolts: number;
  light: number;
  fade: number;
  opacity: number;
  octaves: number;
  passes: LtPass[];
}

type Setter = (st: GlState, prog: Prog) => void;

/** Shared drawing: clears the used part of the canvas, runs each pass scissored to its region, composites. */
function run(dst: Dst, W: number, H: number, px: number, q: number, which: 'eb' | 'lt', regions: Region[], common: Setter, each: (i: number, st: GlState, prog: Prog) => boolean): boolean {
  const st = getGl();
  if (!st) return false;
  if (!regions.length) return true;
  try {
    const { gl, canvas } = st;
    const prog = st[which];
    const cssW = W / px;
    const cssH = H / px;
    const cw = Math.max(1, Math.round(W * q));
    const ch = Math.max(1, Math.round(H * q));
    if (canvas.width < cw || canvas.height < ch) {
      canvas.width = Math.max(canvas.width, cw);
      canvas.height = Math.max(canvas.height, ch);
    }
    const k = cw / cssW;
    let ux0 = cw;
    let uy0 = ch;
    let ux1 = 0;
    let uy1 = 0;
    const rects = regions.map((r) => {
      const x0 = Math.max(0, Math.floor(r.x0 * k));
      const y0 = Math.max(0, Math.floor(r.y0 * k));
      const x1 = Math.min(cw, Math.ceil(r.x1 * k));
      const y1 = Math.min(ch, Math.ceil(r.y1 * k));
      if (x1 > x0 && y1 > y0) {
        ux0 = Math.min(ux0, x0);
        uy0 = Math.min(uy0, y0);
        ux1 = Math.max(ux1, x1);
        uy1 = Math.max(uy1, y1);
      }
      return { x0, y0, x1, y1 };
    });
    if (ux1 <= ux0 || uy1 <= uy0) return true;
    gl.viewport(0, 0, cw, ch);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(ux0, ch - uy1, ux1 - ux0, uy1 - uy0);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(prog.prog);
    gl.bindVertexArray(st.vao);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const set2 = (n: string, a: number, b: number) => gl.uniform2f(prog.u.get(n) ?? null, a, b);
    set2(which === 'eb' ? 'uSize' : 'uResolution', cssW, cssH);
    const cssK = k;
    gl.uniform1f(prog.u.get('uCanvasK') ?? null, cssK);
    gl.uniform1i(prog.u.get('tField') ?? null, 0);
    gl.uniform1i(prog.u.get('tArc') ?? null, 1);
    common(st, prog);
    regions.forEach((_, i) => {
      const r = rects[i];
      if (r.x1 <= r.x0 || r.y1 <= r.y0) return;
      gl.scissor(r.x0, ch - r.y1, r.x1 - r.x0, r.y1 - r.y0);
      if (each(i, st, prog)) gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    });
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.BLEND);
    const sw = ux1 - ux0;
    const sh = uy1 - uy0;
    const fx = W / cw;
    const fy = H / ch;
    dst.save();
    dst.setTransform(1, 0, 0, 1, 0, 0);
    dst.globalAlpha = 1;
    dst.globalCompositeOperation = 'source-over';
    dst.imageSmoothingEnabled = true;
    dst.drawImage(canvas as CanvasImageSource, ux0, canvas.height - ch + uy0, sw, sh, ux0 * fx, uy0 * fy, sw * fx, sh * fy);
    dst.restore();
    return true;
  } catch {
    disabled = true;
    state = null;
    return false;
  }
}

function bindShape(st: GlState, prog: Prog, shape: EdgeShape, map: [number, number, number]): void {
  const { gl } = st;
  const t = texFor(st, shape);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, t.field);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, t.arc);
  gl.uniform4f(prog.u.get('uMap') ?? null, map[0], map[1], map[2], 0);
  gl.uniform2f(prog.u.get('uFieldSize') ?? null, shape.width, shape.height);
}

const padded = (list: number[], n: number) => {
  const a = new Float32Array(n);
  a.set(list.slice(0, n));
  return a;
};

/** Electric border passes onto `dst` (frame px, identity transform). False when WebGL2 is unavailable. */
export function renderElectricBorderGl(dst: Dst, f: EbFrame): boolean {
  return run(
    dst,
    f.W,
    f.H,
    f.px,
    f.q,
    'eb',
    f.passes.map((p) => p.region),
    (st, prog) => {
      const { gl } = st;
      const u = (n: string) => prog.u.get(n) ?? null;
      gl.uniform1f(u('uRatio'), 1);
      gl.uniform3f(u('uCore'), f.core[0], f.core[1], f.core[2]);
      gl.uniform3f(u('uGlowColor'), f.glowColor[0], f.glowColor[1], f.glowColor[2]);
      gl.uniform1f(u('uIntensity'), f.intensity);
      gl.uniform1f(u('uGlow'), f.glow);
      gl.uniform1f(u('uThickness'), f.thickness);
      gl.uniform1f(u('uStrands'), Math.max(1, Math.min(6, Math.round(f.strands))));
      gl.uniform1f(u('uChaos'), f.chaos);
      gl.uniform1f(u('uSpread'), f.spread);
      gl.uniform1f(u('uFlicker'), f.flicker);
      gl.uniform1f(u('uInk'), f.ink);
    },
    (i, st, prog) => {
      const p = f.passes[i];
      const { gl } = st;
      const u = (n: string) => prog.u.get(n) ?? null;
      if (p.shape) {
        bindShape(st, prog, p.shape, p.map);
        gl.uniform1f(u('uBox'), 0);
      } else if (p.box) {
        const b = p.box;
        gl.uniform1f(u('uBox'), 1);
        gl.uniform2f(u('uCenter'), b.cx, b.cy);
        gl.uniform2f(u('uHalf'), b.hx, b.hy);
        gl.uniform1f(u('uRadius'), b.r);
        gl.uniform3f(u('uParam'), b.ax, b.ay, b.vr);
        gl.uniform1f(u('uBoxPerimeter'), b.perimeter);
        gl.uniform4f(u('uBoxCells'), Math.max(1, Math.round(b.perimeter / 75)), Math.max(2, Math.round(b.perimeter / 25)), Math.max(3, Math.round(b.perimeter / 9)), Math.max(4, Math.round(b.perimeter / 4)));
        gl.uniform2f(u('uBoxSoft'), Math.max(1, Math.round(b.perimeter / 150)), Math.max(1, Math.round(b.perimeter / 50)));
      } else return false;
      gl.uniform1f(u('uHug'), p.hug);
      gl.uniform1f(u('uLevel'), p.level);
      gl.uniform1f(u('uTime'), p.time);
      gl.uniform1f(u('uPower'), p.power * p.power * (3 - 2 * p.power));
      gl.uniform1f(u('uReveal'), p.reveal);
      gl.uniform3f(u('uHover'), p.hover[0], p.hover[1], p.hover[2]);
      gl.uniform1f(u('uHoverRadius'), Math.max(1, p.hoverRadius));
      gl.uniform4fv(u('uPulses'), padded(p.pulses, EB_PULSES * 4));
      gl.uniform4fv(u('uArcEnds'), padded(p.arcEnds, EB_ARCS * 4));
      gl.uniform4fv(u('uArcShape'), padded(p.arcShape, EB_ARCS * 4));
      return true;
    }
  );
}

/** Lightning passes onto `dst` (frame px, identity transform). False when WebGL2 is unavailable. */
export function renderLightningGl(dst: Dst, f: LtFrame): boolean {
  return run(
    dst,
    f.W,
    f.H,
    f.px,
    f.q,
    'lt',
    f.passes.map((p) => p.region),
    (st, prog) => {
      const { gl } = st;
      const u = (n: string) => prog.u.get(n) ?? null;
      gl.uniform1f(u('uPhase'), f.phase);
      gl.uniform3f(u('uColor'), f.color[0], f.color[1], f.color[2]);
      gl.uniform1f(u('uIntensity'), Math.max(0, f.intensity));
      gl.uniform1f(u('uSize'), Math.max(0.05, f.size));
      gl.uniform1f(u('uThickness'), Math.max(0, f.thickness));
      gl.uniform1f(u('uGlow'), Math.max(0.01, f.glow));
      gl.uniform1f(u('uFlicker'), Math.min(1, Math.max(0, f.flicker)));
      gl.uniform1f(u('uBranches'), Math.min(1, Math.max(0, f.branches)));
      gl.uniform1f(u('uXOffset'), f.xOffset);
      gl.uniform1f(u('uTurn'), f.turn);
      gl.uniform1f(u('uSpread'), f.spread);
      gl.uniform1i(u('uBolts'), Math.min(LT_BOLTS, Math.max(1, Math.round(f.bolts))));
      gl.uniform1f(u('uLight'), f.light);
      gl.uniform1f(u('uFade'), Math.min(1, Math.max(0, f.fade)));
      gl.uniform1f(u('uOpacity'), Math.min(1, Math.max(0, f.opacity)));
      gl.uniform1i(u('uOctaves'), Math.max(3, Math.min(8, Math.round(f.octaves))));
    },
    (i, st, prog) => {
      const p = f.passes[i];
      const { gl } = st;
      const u = (n: string) => prog.u.get(n) ?? null;
      bindShape(st, prog, p.shape, p.map);
      gl.uniform1f(u('uUnit'), p.unit);
      gl.uniform1f(u('uWidthUnit'), p.widthUnit);
      gl.uniform1f(u('uHug'), p.hug);
      gl.uniform1f(u('uLevel'), p.level);
      gl.uniform1f(u('uLaneK'), p.laneK);
      gl.uniform1f(u('uReach'), p.reach);
      gl.uniform4f(u('uPointer'), p.pointer[0], p.pointer[1], p.pointer[2], p.pointer[3]);
      gl.uniform1f(u('uPointerLoop'), p.pointerLoop);
      gl.uniform4fv(u('uStrikes'), padded(p.strikes, LT_STRIKES * 4));
      gl.uniform4fv(u('uStrikeInfo'), padded(p.strikeInfo, LT_STRIKES * 4));
      gl.uniform4fv(u('uStrikeDir'), padded(p.strikeDir, LT_STRIKES * 4));
      gl.uniform1f(u('uFlash'), Math.min(1, p.flash));
      gl.uniform1f(u('uIntro'), p.intro);
      return true;
    }
  );
}
