/**
 * "Fractal Ridges" (Alight Motion's procedural effect, shader id ridges2), rebuilt for the
 * ilham v1 colour row.
 *
 * Per pixel: p = rotate(screen position + offset + parallax + drift·t, angle) × scale × stretch,
 * a ridged multifractal
 * of smooth 3D gradient noise in [-1, 1] over (p, evolution + seed):
 *   ridge_o = (1 − |noise(p · 2^o)|)^sharp,  value = Σ ridge_o · 0.5^o / Σ 0.5^o  (octaves 1..9)
 * then a contrast cut (value' = clamp((value − c) / (1 − c))) so the valleys go dark and only the
 * crests light up, colour = mix(color1 (valley), color2 (ridge), value'), multiplied by the text layer's alpha
 * so it only shows inside the glyphs. WebGL2 when available, Canvas 2D (CPU, reduced resolution,
 * same maths) otherwise. Deterministic in its inputs, so preview and export match.
 */

export interface FractalRidgesSettings {
  enabled: boolean;
  /** 0..100: how strongly the ridges are blended over the glyph colour. */
  opacity: number;
  /**
   * How the ridges combine with the glyph colour. 'contrast' (the ilham default): each line takes a
   * colour picked from the letter under it (a dark shade of its own hue on light / bright letters, a
   * near-white tint on dark ones), so the lines stay visible on any text colour.
   */
  blend: 'overlay' | 'screen' | 'add' | 'soft-light' | 'normal' | 'difference' | 'contrast';
  parallaxX: number;
  parallaxY: number;
  offsetX: number;
  offsetY: number;
  /** -50..50: evolution (noise time) at media time 0. */
  evolution: number;
  /** Evolution added per second of media time (animates the ridges). */
  evolutionSpeed: number;
  /** 0.01..50 */
  scale: number;
  /** 0.01..10 */
  stretchX: number;
  stretchY: number;
  /** 0.1..1.5 */
  intensity: number;
  /** 0..5 */
  seed: number;
  color1: string;
  color2: string;
  /** 1..9 */
  octaves: number;
  /** Offset drift per second of media time (same units as offset: % of the frame height). */
  driftX: number;
  driftY: number;
  /** -180..180°: rotates the noise field (diagonal streaks like the reference). */
  angle: number;
  /** 0..100: how much of the valley level is cut away (higher = thinner, brighter crests). */
  contrast: number;
  /**
   * 0.25..4: ridge line width (thickness of each moving line) as a multiple of the natural width.
   * 1 = the original look exactly; below 1 the lines are anti-aliased (never thinner than ~1 px, they
   * fade instead), above 1 they widen.
   */
  width: number;
  /**
   * Colour of the ridge lines (ilham v1, ilham v1 glow, ilham v2):
   *  - 'auto': each line takes a colour that contrasts with the letter under it (see contrastRidgeColor);
   *  - '#RRGGBB': every line in that colour at full strength; where the colour is close to the letter's
   *    (white lines on white text, black on black) the line gets a thin contrasting edge so it still reads;
   *  - '' (riri v2, older saves): the classic colour 1 (valleys) → colour 2 (crests) field.
   * Lines are transparent between the crests, so the letter colour shows through.
   */
  lineColor: string;
}

export const RIDGE_WIDTH_MIN = 0.25;
export const RIDGE_WIDTH_MAX = 4;

/**
 * Fitted to the reference's colour row and tuned so the ridges read clearly in the preview: bright
 * white crests, diagonal like the letter strokes, that flow steadily through the blue letters
 * (drift sideways ~12 % of the frame height per second and evolve slowly; nothing reseeds or steps
 * between frames, so they never flash). Added on top of the glyph colour with a high contrast cut,
 * so the valleys stay blue and only the crests light up white.
 */
export const FRACTAL_RIDGES_DEFAULTS: FractalRidgesSettings = {
  enabled: true,
  opacity: 100,
  blend: 'add',
  parallaxX: 0,
  parallaxY: 0,
  offsetX: 0,
  offsetY: 0,
  evolution: 0,
  evolutionSpeed: 0.8,
  scale: 1.3,
  stretchX: 0.4,
  stretchY: 1.3,
  intensity: 1.5,
  seed: 0,
  color1: '#000000',
  color2: '#FFFFFF',
  octaves: 2,
  driftX: 12,
  driftY: -3,
  angle: 62,
  contrast: 72,
  width: 1,
  lineColor: '',
};

/**
 * Settings saved before the flowing-ridges rework (no `contrast` / `angle` keys) carried the old
 * faint, fast-reseeding look (intensity 0.55, evolution 1.4 / s) that read as flashing. Those are
 * replaced by the current defaults, keeping only whether the effect is on.
 */
export function isLegacyFractalRidges(raw: unknown): boolean {
  return !!raw && typeof raw === 'object' && !('contrast' in (raw as object)) && !('angle' in (raw as object));
}

const HEX6 = /^#[0-9a-fA-F]{6}$/;
const num = (v: unknown, lo: number, hi: number, d: number) => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : d;
  return Math.max(lo, Math.min(hi, n));
};

export function normalizeFractalRidges(raw: unknown): FractalRidgesSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<FractalRidgesSettings>;
  const d = FRACTAL_RIDGES_DEFAULTS;
  const hex = (v: unknown, def: string) => (typeof v === 'string' && HEX6.test(v.trim()) ? v.trim().toUpperCase() : def);
  return {
    enabled: typeof r.enabled === 'boolean' ? r.enabled : d.enabled,
    opacity: num(r.opacity, 0, 100, d.opacity),
    blend: r.blend === 'add' || r.blend === 'normal' || r.blend === 'screen' || r.blend === 'overlay' || r.blend === 'soft-light' || r.blend === 'difference' || r.blend === 'contrast' ? r.blend : d.blend,
    parallaxX: num(r.parallaxX, -10, 10, d.parallaxX),
    parallaxY: num(r.parallaxY, -10, 10, d.parallaxY),
    offsetX: num(r.offsetX, -100, 100, d.offsetX),
    offsetY: num(r.offsetY, -100, 100, d.offsetY),
    evolution: num(r.evolution, -50, 50, d.evolution),
    evolutionSpeed: num(r.evolutionSpeed, -10, 10, d.evolutionSpeed),
    scale: num(r.scale, 0.01, 50, d.scale),
    stretchX: num(r.stretchX, 0.01, 10, d.stretchX),
    stretchY: num(r.stretchY, 0.01, 10, d.stretchY),
    intensity: num(r.intensity, 0.1, 1.5, d.intensity),
    seed: num(r.seed, 0, 5, d.seed),
    color1: hex(r.color1, d.color1),
    color2: hex(r.color2, d.color2),
    octaves: Math.round(num(r.octaves, 1, 9, d.octaves)),
    driftX: num(r.driftX, -50, 50, d.driftX),
    driftY: num(r.driftY, -50, 50, d.driftY),
    angle: num(r.angle, -180, 180, d.angle),
    contrast: num(r.contrast, 0, 100, d.contrast),
    width: num(r.width, RIDGE_WIDTH_MIN, RIDGE_WIDTH_MAX, d.width),
    lineColor: r.lineColor === 'auto' || r.lineColor === '' ? r.lineColor : hex(r.lineColor, d.lineColor),
  };
}

/** Features per frame height at scale 1 (so scale 1 reads like Alight Motion's default on 720p). */
export const RIDGES_BASE_FREQ = 4.0;

/** Ridge sharpening exponent for an Intensity (1 → 2, the classic squared ridge; higher = softer). */
export function ridgeSharpness(intensity: number): number {
  return 2 / Math.max(0.1, intensity);
}

// ---- CPU noise (identical maths to the shader) -------------------------------------------------

function hash3(x: number, y: number, z: number): number {
  // integer lattice hash → [0, 1)
  let h = Math.imul(x | 0, 0x8da6b343) ^ Math.imul(y | 0, 0xd8163841) ^ Math.imul(z | 0, 0xcb1ab31f);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

const G3: ReadonlyArray<[number, number, number]> = [
  [1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0], [1, 0, 1], [-1, 0, 1],
  [1, 0, -1], [-1, 0, -1], [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1],
];

function grad(ix: number, iy: number, iz: number, x: number, y: number, z: number): number {
  const g = G3[Math.floor(hash3(ix, iy, iz) * 12) % 12];
  return g[0] * x + g[1] * y + g[2] * z;
}

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** 3D gradient (Perlin) noise, roughly in [-1, 1]. */
export function perlin3(x: number, y: number, z: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const u = fade(fx), v = fade(fy), w = fade(fz);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  const n000 = grad(ix, iy, iz, fx, fy, fz);
  const n100 = grad(ix + 1, iy, iz, fx - 1, fy, fz);
  const n010 = grad(ix, iy + 1, iz, fx, fy - 1, fz);
  const n110 = grad(ix + 1, iy + 1, iz, fx - 1, fy - 1, fz);
  const n001 = grad(ix, iy, iz + 1, fx, fy, fz - 1);
  const n101 = grad(ix + 1, iy, iz + 1, fx - 1, fy, fz - 1);
  const n011 = grad(ix, iy + 1, iz + 1, fx, fy - 1, fz - 1);
  const n111 = grad(ix + 1, iy + 1, iz + 1, fx - 1, fy - 1, fz - 1);
  return Math.max(-1, Math.min(1, l(l(l(n000, n100, u), l(n010, n110, u), v), l(l(n001, n101, u), l(n011, n111, u), v), w)));
}

/**
 * One ridge of line width `width` for a noise sample `n` (-1..1). Width 1 is the classic
 * (1 − |n|)^sharp exactly. `fw` is how much `n` changes across one output pixel (the shader's
 * fwidth): below width 1 the line is kept at least ~1 px wide and dimmed by the same factor instead
 * (its total light stays proportional to the width), so thin lines never alias or flicker.
 */
export function ridgeProfile(n: number, sharp: number, width = 1, fw = 0): number {
  const an = Math.abs(n);
  if (width === 1) return Math.pow(1 - an, sharp);
  let w = width;
  let gain = 1;
  if (width < 1 && fw > 0) {
    w = Math.max(width, Math.min(1, fw * (sharp + 1) * 0.75));
    gain = width / w;
  }
  return Math.pow(Math.max(0, 1 - an / w), sharp) * gain;
}

/**
 * Ridged multifractal value (0..1) at a point already in noise space; `z` carries evolution + seed.
 * `width` = ridge line width (1 = classic), `pix` = one output pixel's size in noise units at octave
 * 0 (for the thin-line anti-aliasing; 0 = none).
 */
export function ridgedValue(px: number, py: number, z: number, octaves: number, sharp: number, width = 1, pix = 0): number {
  let sum = 0;
  let norm = 0;
  let amp = 1;
  let f = 1;
  const n = Math.max(1, Math.min(9, Math.round(octaves)));
  for (let o = 0; o < n; o++) {
    const r = ridgeProfile(perlin3(px * f + o * 17.13, py * f - o * 9.71, z * (1 + o * 0.15) + o * 3.7), sharp, width, pix * f * 1.2);
    sum += r * amp;
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return sum / norm;
}

/** Offset (frame heights) at media time `t`: static offset + parallax + drift · t. Continuous in t. */
export function ridgesOffset(s: FractalRidgesSettings, t: number): [number, number] {
  const tt = Number.isFinite(t) ? t : 0;
  const dx = Number.isFinite(s.driftX) ? s.driftX : 0;
  const dy = Number.isFinite(s.driftY) ? s.driftY : 0;
  return [(s.offsetX + s.parallaxX + dx * tt) * 0.01, (s.offsetY + s.parallaxY + dy * tt) * 0.01];
}

/** Contrast cut level 0..0.8 for contrast 0..100. */
export function ridgesCut(s: FractalRidgesSettings): number {
  return (Math.max(0, Math.min(100, Number.isFinite(s.contrast) ? s.contrast : 0)) / 100) * 0.8;
}

/** Applies the contrast cut to a ridge value. */
export function ridgesContrast(v: number, cut: number): number {
  return Math.max(0, Math.min(1, (v - cut) / Math.max(1e-3, 1 - cut)));
}

/**
 * Noise-space coordinates of a frame pixel at media time `t` (frame-height units, then
 * offset + drift, rotation, scale and stretch).
 */
export function ridgeCoords(x: number, y: number, frameH: number, s: FractalRidgesSettings, t = 0): [number, number] {
  const [ox, oy] = ridgesOffset(s, t);
  const bx = x / frameH + ox;
  const by = y / frameH + oy;
  const a = ((Number.isFinite(s.angle) ? s.angle : 0) * Math.PI) / 180;
  const c = Math.cos(a);
  const sn = Math.sin(a);
  const rx = c * bx + sn * by;
  const ry = -sn * bx + c * by;
  return [rx * RIDGES_BASE_FREQ * s.scale * s.stretchX, ry * RIDGES_BASE_FREQ * s.scale * s.stretchY];
}

/** Line width of saved settings (missing / invalid = 1, the classic width), clamped 0.25..4. */
export function ridgeWidthOf(s: Pick<FractalRidgesSettings, 'width'> | Partial<FractalRidgesSettings>): number {
  const w = (s as Partial<FractalRidgesSettings>).width;
  return typeof w === 'number' && Number.isFinite(w) ? Math.max(RIDGE_WIDTH_MIN, Math.min(RIDGE_WIDTH_MAX, w)) : 1;
}

export function ridgesEvolution(s: FractalRidgesSettings, t: number): number {
  return s.evolution + s.evolutionSpeed * (Number.isFinite(t) ? t : 0) + s.seed * 37.31;
}

/**
 * One ridges pixel as RGBA 0..255: colour mixed valley → ridge by `value`, alpha = the text
 * layer's alpha at that pixel (0..1), so nothing shows outside the glyphs. The GPU path does the
 * same mix in the shader and the same masking with a destination-in composite.
 */
export function ridgesPixel(value: number, textAlpha: number, c1: [number, number, number], c2: [number, number, number]): [number, number, number, number] {
  const v = Math.max(0, Math.min(1, value));
  const a = Math.max(0, Math.min(1, textAlpha));
  return [
    Math.round(255 * (c1[0] + (c2[0] - c1[0]) * v)),
    Math.round(255 * (c1[1] + (c2[1] - c1[1]) * v)),
    Math.round(255 * (c1[2] + (c2[2] - c1[2]) * v)),
    Math.round(255 * a),
  ];
}

/**
 * Linear-light luminance where a dark line and a light line contrast equally with the letter
 * ((Y + .05) / .05 = 1.05 / (Y + .05) → Y ≈ 0.18): above it the line goes dark, below it light.
 */
export const CONTRAST_LUMA_SPLIT = 0.18;

/**
 * Auto-contrast ridge line colour for a letter colour (0..1 RGB): a dark shade of the same hue on
 * light / bright letters (white, yellow, blue, grey), a near-white tint on dark / deep ones (black,
 * navy, deep red). The GPU path computes the same per pixel in the shader.
 */
export function contrastRidgeColor(c: [number, number, number]): [number, number, number] {
  const l = 0.2126 * Math.pow(c[0], 2.2) + 0.7152 * Math.pow(c[1], 2.2) + 0.0722 * Math.pow(c[2], 2.2);
  if (l > CONTRAST_LUMA_SPLIT) return [c[0] * 0.12, c[1] * 0.12, c[2] * 0.12];
  return [c[0] + (1 - c[0]) * 0.82, c[1] + (1 - c[1]) * 0.82, c[2] + (1 - c[2]) * 0.82];
}

/** Relative luminance contrast ratio (WCAG) between two 0..1 sRGB colours. */
export function contrastRatio(a: [number, number, number], b: [number, number, number]): number {
  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  const L = (c: [number, number, number]) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  const x = L(a), y = L(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/**
 * How the ridges are coloured: 0 = the colour 1 → colour 2 field (riri v2 / legacy), 1 = auto-contrast
 * lines (colour from the letter under each line), 2 = lines in one fixed colour (`lineColor`).
 * Line modes need the text layer (for the letter colour); without it they fall back to the field.
 */
export function ridgeLineMode(s: Pick<FractalRidgesSettings, 'lineColor' | 'blend'>, hasText = true): 0 | 1 | 2 {
  if (!hasText) return 0;
  const lc = (s as Partial<FractalRidgesSettings>).lineColor;
  if (typeof lc === 'string' && HEX6.test(lc)) return 2;
  if (lc === 'auto' || s.blend === 'contrast') return 1;
  return 0;
}

/** True when the ridges are drawn as coloured lines (auto or a fixed colour) rather than the field. */
export function ridgesAreLines(s: Pick<FractalRidgesSettings, 'lineColor' | 'blend'>): boolean {
  return ridgeLineMode(s, true) !== 0;
}

/** Halo width (× line width) of the thin contrasting edge drawn around a fixed-colour line. */
export const RIDGE_EDGE_WIDTH = 1.9;
/** Edge opacity at full strength. */
export const RIDGE_EDGE_ALPHA = 0.9;
/** The halo is boosted so the edge is solid right outside the line and fades only at its outer rim. */
export const RIDGE_EDGE_GAIN = 2.5;

const srgbLin = (v: number) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const relLum = (c: [number, number, number]) => 0.2126 * srgbLin(c[0]) + 0.7152 * srgbLin(c[1]) + 0.0722 * srgbLin(c[2]);

/**
 * Strength (0..1) of the contrasting edge around a fixed-colour line over a letter: full when the
 * line colour is close to the letter's (contrast ratio ≤ 1.2, e.g. white on white), none from a ratio
 * of 3 (red or blue on white, white on blue), so lines that already read stay pure.
 */
export function ridgeEdgeStrength(line: [number, number, number], letter: [number, number, number]): number {
  const r = contrastRatio(line, letter);
  return Math.max(0, Math.min(1, (3 - r) / 1.8));
}

/** Edge colour for a line colour: black around light lines, white around dark ones. */
export function ridgeEdgeColor(line: [number, number, number]): [number, number, number] {
  return relLum(line) > CONTRAST_LUMA_SPLIT ? [0, 0, 0] : [1, 1, 1];
}

/**
 * One fixed-colour line pixel (0..1 RGBA, straight alpha): the line (`core` 0..1) over its edge halo
 * (`halo` 0..1, already × edge strength × edge alpha).
 */
export function fixedLinePixel(core: number, halo: number, line: [number, number, number], edge: [number, number, number]): [number, number, number, number] {
  const c = Math.max(0, Math.min(1, core));
  const h = Math.max(0, Math.min(1, halo)) * (1 - c);
  const a = c + h;
  if (a <= 1e-6) return [line[0], line[1], line[2], 0];
  return [(line[0] * c + edge[0] * h) / a, (line[1] * c + edge[1] * h) / a, (line[2] * c + edge[2] * h) / a, a];
}

/** Ridged value and its edge-halo value (same noise samples) at a point in noise space. */
export function ridgedValueWithHalo(px: number, py: number, z: number, octaves: number, sharp: number, width = 1, pix = 0): [number, number] {
  let sum = 0;
  let sumH = 0;
  let norm = 0;
  let amp = 1;
  let f = 1;
  const n = Math.max(1, Math.min(9, Math.round(octaves)));
  for (let o = 0; o < n; o++) {
    const nv = perlin3(px * f + o * 17.13, py * f - o * 9.71, z * (1 + o * 0.15) + o * 3.7);
    sum += ridgeProfile(nv, sharp, width, pix * f * 1.2) * amp;
    sumH += ridgeProfile(nv, sharp, width * RIDGE_EDGE_WIDTH, pix * f * 1.2) * amp;
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return [sum / norm, sumH / norm];
}

/**
 * One ridge-line pixel (0..1 straight RGBA) of a line mode, over a letter of colour `letter` (0..1
 * RGB): exactly what the Canvas 2D path writes and the shader computes. `mode` 1 = auto contrast,
 * 2 = fixed `s.lineColor` with its contrasting edge. `pix` = sample size in noise units (thin-line AA).
 */
export function ridgeLinePixel(
  x: number,
  y: number,
  frameH: number,
  t: number,
  s: FractalRidgesSettings,
  letter: [number, number, number],
  mode: 1 | 2,
  pix = 0
): [number, number, number, number] {
  const [nx, ny] = ridgeCoords(x, y, frameH, s, t);
  const z = ridgesEvolution(s, t);
  const sharp = ridgeSharpness(s.intensity);
  const cut = ridgesCut(s);
  const rw = ridgeWidthOf(s);
  if (mode === 2) {
    const line = hexRgb01(s.lineColor);
    const [rv, rh] = ridgedValueWithHalo(nx, ny, z, s.octaves, sharp, rw, pix);
    const halo = Math.min(1, ridgesContrast(rh, cut) * RIDGE_EDGE_GAIN) * ridgeEdgeStrength(line, letter) * RIDGE_EDGE_ALPHA;
    return fixedLinePixel(ridgesContrast(rv, cut), halo, line, ridgeEdgeColor(line));
  }
  const v = ridgesContrast(ridgedValue(nx, ny, z, s.octaves, sharp, rw, pix), cut);
  const lc = contrastRidgeColor(letter);
  return [lc[0], lc[1], lc[2], v];
}

function hexRgb01(hex: string): [number, number, number] {
  const h = HEX6.test(hex) ? hex : '#FFFFFF';
  return [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
}

// ---- rendering -------------------------------------------------------------------------------

const VERT = `#version 300 es
in vec2 aPos;
void main(){ gl_Position = vec4(aPos, 0.0, 1.0); }`;

const FRAG = `#version 300 es
precision highp float;
precision highp int;
uniform vec2 uOrigin;   // frame pixel of the canvas' top-left
uniform float uFrameH;
uniform vec2 uOffset;   // (offset + parallax + drift * t) * 0.01
uniform vec2 uRot;      // cos, sin of the angle
uniform float uCut;     // contrast cut
uniform vec2 uFreq;     // base freq * scale * stretch
uniform float uZ;
uniform float uSharp;
uniform int uOct;
uniform vec3 uC1;
uniform vec3 uC2;
uniform float uH;
uniform float uWidth;   // ridge line width (1 = classic)
uniform int uMode;      // 0 = colour1 -> colour2 field, 1 = auto-contrast lines, 2 = fixed-colour lines (+ edge)
uniform vec3 uLine;     // mode 2 line colour
uniform sampler2D uText;
out vec4 outColor;

uint hash3(ivec3 p){
  uint h = uint(p.x) * 0x8da6b343u ^ uint(p.y) * 0xd8163841u ^ uint(p.z) * 0xcb1ab31fu;
  h = (h ^ (h >> 13u)) * 0x5bd1e995u;
  h ^= h >> 15u;
  return h;
}
float grad(ivec3 i, vec3 f){
  uint g = uint(floor(float(hash3(i)) / 4294967296.0 * 12.0)) % 12u;
  vec3 v;
  if (g == 0u) v = vec3(1,1,0); else if (g == 1u) v = vec3(-1,1,0); else if (g == 2u) v = vec3(1,-1,0);
  else if (g == 3u) v = vec3(-1,-1,0); else if (g == 4u) v = vec3(1,0,1); else if (g == 5u) v = vec3(-1,0,1);
  else if (g == 6u) v = vec3(1,0,-1); else if (g == 7u) v = vec3(-1,0,-1); else if (g == 8u) v = vec3(0,1,1);
  else if (g == 9u) v = vec3(0,-1,1); else if (g == 10u) v = vec3(0,1,-1); else v = vec3(0,-1,-1);
  return dot(v, f);
}
float prof(float n, float w, float fwn){
  if (w == 1.0) return pow(1.0 - abs(n), uSharp);
  // line width: widen / narrow the crest; below 1 keep it >= ~1 px (fwidth) and dim instead
  float ww = w, gain = 1.0;
  if (w < 1.0) { ww = max(w, min(1.0, fwn * (uSharp + 1.0) * 0.75)); gain = w / ww; }
  return pow(max(0.0, 1.0 - abs(n) / ww), uSharp) * gain;
}
float lin1(float v){ return v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4); }
float rlum(vec3 c){ return 0.2126 * lin1(c.r) + 0.7152 * lin1(c.g) + 0.0722 * lin1(c.b); }
vec3 fade3(vec3 t){ return t*t*t*(t*(t*6.0-15.0)+10.0); }
float perlin3(vec3 p){
  vec3 fl = floor(p); ivec3 i = ivec3(fl); vec3 f = p - fl; vec3 u = fade3(f);
  float n000 = grad(i, f);
  float n100 = grad(i+ivec3(1,0,0), f-vec3(1,0,0));
  float n010 = grad(i+ivec3(0,1,0), f-vec3(0,1,0));
  float n110 = grad(i+ivec3(1,1,0), f-vec3(1,1,0));
  float n001 = grad(i+ivec3(0,0,1), f-vec3(0,0,1));
  float n101 = grad(i+ivec3(1,0,1), f-vec3(1,0,1));
  float n011 = grad(i+ivec3(0,1,1), f-vec3(0,1,1));
  float n111 = grad(i+ivec3(1,1,1), f-vec3(1,1,1));
  float v = mix(mix(mix(n000,n100,u.x), mix(n010,n110,u.x), u.y), mix(mix(n001,n101,u.x), mix(n011,n111,u.x), u.y), u.z);
  return clamp(v, -1.0, 1.0);
}
void main(){
  vec2 pix = uOrigin + vec2(gl_FragCoord.x, uH - gl_FragCoord.y);
  vec2 b = pix / uFrameH + uOffset;
  vec2 p = vec2(uRot.x * b.x + uRot.y * b.y, -uRot.y * b.x + uRot.x * b.y) * uFreq;
  float sum = 0.0, sumH = 0.0, norm = 0.0, amp = 1.0, f = 1.0;
  for (int o = 0; o < 9; o++) {
    if (o >= uOct) break;
    float fo = float(o);
    float n = perlin3(vec3(p.x*f + fo*17.13, p.y*f - fo*9.71, uZ*(1.0+fo*0.15) + fo*3.7));
    float fwn = fwidth(n);
    sum += prof(n, uWidth, fwn) * amp;
    if (uMode == 2) sumH += prof(n, uWidth * ${RIDGE_EDGE_WIDTH.toFixed(3)}, fwn) * amp;
    norm += amp; amp *= 0.5; f *= 2.0;
  }
  float v = clamp((sum / norm - uCut) / max(0.001, 1.0 - uCut), 0.0, 1.0);
  if (uMode == 2) {
    vec4 tx = texture(uText, vec2(gl_FragCoord.x, uH - gl_FragCoord.y) / vec2(textureSize(uText, 0)));
    float lL = rlum(uLine), lT = rlum(tx.rgb);
    float ratio = (max(lL, lT) + 0.05) / (min(lL, lT) + 0.05);
    float k = clamp((3.0 - ratio) / 1.8, 0.0, 1.0);
    vec3 ec = lL > 0.18 ? vec3(0.0) : vec3(1.0);
    float vh = min(1.0, clamp((sumH / norm - uCut) / max(0.001, 1.0 - uCut), 0.0, 1.0) * ${RIDGE_EDGE_GAIN.toFixed(3)}) * k * ${RIDGE_EDGE_ALPHA.toFixed(3)};
    float h = vh * (1.0 - v);
    float a = v + h;
    outColor = a > 1e-6 ? vec4((uLine * v + ec * h) / a, a) : vec4(uLine, 0.0);
  } else if (uMode == 1) {
    vec3 tc = texture(uText, vec2(gl_FragCoord.x, uH - gl_FragCoord.y) / vec2(textureSize(uText, 0))).rgb;
    float l = dot(pow(max(tc, vec3(0.0)), vec3(2.2)), vec3(0.2126, 0.7152, 0.0722));
    vec3 lc = l > 0.18 ? tc * 0.12 : mix(tc, vec3(1.0), 0.82);
    outColor = vec4(lc, v);
  } else {
    outColor = vec4(mix(uC1, uC2, v), 1.0);
  }
}`;

interface GlState {
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext;
  prog: WebGLProgram;
  loc: Record<string, WebGLUniformLocation | null>;
  tex: WebGLTexture | null;
}

let glState: GlState | null | undefined;

function initGl(): GlState | null {
  if (glState !== undefined) return glState;
  glState = null;
  if (typeof document === 'undefined') return null;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false });
    if (!gl) return null;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.bindAttribLocation(prog, 0, 'aPos');
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link');
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const loc: GlState['loc'] = {};
    for (const n of ['uOrigin', 'uFrameH', 'uOffset', 'uRot', 'uCut', 'uFreq', 'uZ', 'uSharp', 'uOct', 'uC1', 'uC2', 'uH', 'uWidth', 'uMode', 'uLine', 'uText']) loc[n] = gl.getUniformLocation(prog, n);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    glState = { canvas, gl, prog, loc, tex };
  } catch {
    glState = null;
  }
  return glState;
}

const rgb01 = (hex: string): [number, number, number] => {
  const h = HEX6.test(hex) ? hex : '#FFFFFF';
  return [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
};

let cpuCanvas: HTMLCanvasElement | null = null;

/** Force the Canvas 2D path (tests / comparison). */
export const fractalRidgesDebug = { forceCpu: false };

/**
 * Renders the ridges for the frame rectangle (x, y, w, h) of a frame `frameH` pixels tall at media
 * time `t`. Returns a canvas exactly w × h (CSS px), or null when it cannot draw.
 */
export function renderFractalRidges(
  x: number,
  y: number,
  w: number,
  h: number,
  frameH: number,
  t: number,
  s: FractalRidgesSettings,
  /** 'contrast' blend: the text layer cropped to this same rectangle (w × h px). */
  textCrop?: HTMLCanvasElement | null
): HTMLCanvasElement | null {
  const W = Math.max(1, Math.ceil(w));
  const mode = ridgeLineMode(s, !!textCrop);
  const lineRgb = mode === 2 ? rgb01(s.lineColor) : ([1, 1, 1] as [number, number, number]);
  const H = Math.max(1, Math.ceil(h));
  const z = ridgesEvolution(s, t);
  const sharp = ridgeSharpness(s.intensity);
  const g = fractalRidgesDebug.forceCpu ? null : initGl();
  if (g) {
    const { gl, canvas, prog, loc } = g;
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(prog);
    gl.uniform2f(loc.uOrigin, x, y);
    gl.uniform1f(loc.uFrameH, frameH);
    const [ox, oy] = ridgesOffset(s, t);
    const ang = ((Number.isFinite(s.angle) ? s.angle : 0) * Math.PI) / 180;
    gl.uniform2f(loc.uOffset, ox, oy);
    gl.uniform2f(loc.uRot, Math.cos(ang), Math.sin(ang));
    gl.uniform1f(loc.uCut, ridgesCut(s));
    gl.uniform2f(loc.uFreq, RIDGES_BASE_FREQ * s.scale * s.stretchX, RIDGES_BASE_FREQ * s.scale * s.stretchY);
    gl.uniform1f(loc.uZ, z);
    gl.uniform1f(loc.uSharp, sharp);
    gl.uniform1i(loc.uOct, s.octaves);
    gl.uniform3fv(loc.uC1, rgb01(s.color1));
    gl.uniform3fv(loc.uC2, rgb01(s.color2));
    gl.uniform1f(loc.uH, H);
    gl.uniform1f(loc.uWidth, ridgeWidthOf(s));
    gl.uniform1i(loc.uMode, mode);
    gl.uniform3fv(loc.uLine, lineRgb);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, g.tex);
    gl.uniform1i(loc.uText, 0);
    if (mode !== 0 && textCrop) {
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, textCrop);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return canvas;
  }
  // Canvas 2D fallback: same maths at reduced resolution (≈2 px per sample at 720p), scaled up smoothly.
  if (typeof document === 'undefined') return null;
  const q = Math.max(2, Math.round(frameH / 360));
  const sw = Math.max(1, Math.ceil(W / q));
  const shh = Math.max(1, Math.ceil(H / q));
  const small = document.createElement('canvas');
  small.width = sw;
  small.height = shh;
  const sctx = small.getContext('2d');
  if (!sctx) return null;
  const img = sctx.createImageData(sw, shh);
  // auto-contrast: the text colours at the sample grid (the crop scaled down to it)
  let txt: Uint8ClampedArray | null = null;
  if (mode !== 0 && textCrop) {
    sctx.clearRect(0, 0, sw, shh);
    sctx.imageSmoothingEnabled = false;
    sctx.drawImage(textCrop, 0, 0, sw, shh);
    try {
      txt = sctx.getImageData(0, 0, sw, shh).data;
    } catch {
      txt = null;
    }
  }
  const c1 = rgb01(s.color1);
  const c2 = rgb01(s.color2);
  const cut = ridgesCut(s);
  const rw = ridgeWidthOf(s);
  // one sample's size in noise units (largest axis frequency), for the thin-line anti-aliasing
  const pix = (q / frameH) * RIDGES_BASE_FREQ * s.scale * Math.max(s.stretchX, s.stretchY);
  for (let j = 0; j < shh; j++) {
    for (let i = 0; i < sw; i++) {
      const o = (j * sw + i) * 4;
      if (mode === 2 && txt) {
        const letter: [number, number, number] = [txt[o] / 255, txt[o + 1] / 255, txt[o + 2] / 255];
        const px4 = ridgeLinePixel(x + (i + 0.5) * q, y + (j + 0.5) * q, frameH, t, s, letter, 2, pix);
        img.data[o] = Math.round(px4[0] * 255);
        img.data[o + 1] = Math.round(px4[1] * 255);
        img.data[o + 2] = Math.round(px4[2] * 255);
        img.data[o + 3] = txt[o + 3] > 0 ? Math.round(px4[3] * 255) : 0;
        continue;
      }
      const [nx, ny] = ridgeCoords(x + (i + 0.5) * q, y + (j + 0.5) * q, frameH, s, t);
      const v = ridgesContrast(ridgedValue(nx, ny, z, s.octaves, sharp, rw, pix), cut);
      if (txt) {
        const ta = txt[o + 3] / 255;
        // canvas readback is premultiplied-then-unpremultiplied; use the colour as is
        const lc = contrastRidgeColor([txt[o] / 255, txt[o + 1] / 255, txt[o + 2] / 255]);
        img.data[o] = Math.round(lc[0] * 255);
        img.data[o + 1] = Math.round(lc[1] * 255);
        img.data[o + 2] = Math.round(lc[2] * 255);
        img.data[o + 3] = ta > 0 ? Math.round(v * 255) : 0;
      } else img.data.set(ridgesPixel(v, 1, c1, c2), o);
    }
  }
  sctx.putImageData(img, 0, 0);
  if (!cpuCanvas) cpuCanvas = document.createElement('canvas');
  cpuCanvas.width = W;
  cpuCanvas.height = H;
  const c = cpuCanvas.getContext('2d');
  if (!c) return null;
  c.clearRect(0, 0, W, H);
  c.imageSmoothingEnabled = true;
  c.imageSmoothingQuality = 'high';
  c.drawImage(small, 0, 0, W, H);
  return cpuCanvas;
}

// ---- compositing inside glyphs (shared by ilham v1, ilham v1 glow and ilham v2) ---------------

/** Canvas composite operation for a ridges blend mode. */
export function ridgeComposite(blend: FractalRidgesSettings['blend']): GlobalCompositeOperation {
  return blend === 'add' ? 'lighter' : blend === 'normal' || blend === 'contrast' ? 'source-atop' : blend;
}

let maskCanvas: HTMLCanvasElement | null = null;
let cropCanvas: HTMLCanvasElement | null = null;

/**
 * Draws the ridges into a text layer `target` (a transparent canvas holding only the glyphs, in
 * frame pixels) over the frame rectangle (x, y, w, h): the ridge field is masked by the layer's own
 * alpha, so the lines only show inside the letters, then blended into it. Additive / screen ridges
 * also get a soft crest bloom (`bloomPx`). The field is in frame space, so text that moves (bounce,
 * sway, tilt, roll) moves through flowing lines. Returns false when nothing could be drawn.
 */
export function drawRidgesInGlyphs(
  target: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  frameH: number,
  t: number,
  s: FractalRidgesSettings,
  alpha = 1,
  bloomPx = 0,
  /**
   * The glyph layer when `target` is not it (e.g. the finished, glowing frame): the lines are masked
   * by this layer's alpha and take their contrast colour from it, then painted over the frame, so a
   * glow pass drawn before can't wash them out.
   */
  glyphs?: HTMLCanvasElement | null
): boolean {
  if (!s.enabled || s.opacity <= 0 || alpha <= 0.002) return false;
  const src = glyphs ?? target.canvas;
  const bx = Math.max(0, Math.floor(x));
  const by = Math.max(0, Math.floor(y));
  const bw = Math.min(src.width, Math.ceil(x + w)) - bx;
  const bh = Math.min(src.height, Math.ceil(y + h)) - by;
  if (bw <= 2 || bh <= 2 || typeof document === 'undefined') return false;
  let crop: HTMLCanvasElement | null = null;
  const lines = ridgesAreLines(s);
  // 'normal' and the legacy 'contrast' blend paint the lines as they are
  const plain = s.blend === 'contrast' || s.blend === 'normal';
  if (lines) {
    // the letters under the ridges, so each line takes a colour that contrasts with its letter
    if (!cropCanvas) cropCanvas = document.createElement('canvas');
    if (cropCanvas.width !== bw || cropCanvas.height !== bh) {
      cropCanvas.width = bw;
      cropCanvas.height = bh;
    }
    const cc = cropCanvas.getContext('2d');
    if (cc) {
      cc.setTransform(1, 0, 0, 1, 0, 0);
      cc.globalCompositeOperation = 'copy';
      cc.globalAlpha = 1;
      cc.drawImage(src, bx, by, bw, bh, 0, 0, bw, bh);
      crop = cropCanvas;
    }
  }
  const noise = renderFractalRidges(bx, by, bw, bh, frameH, t, s, crop);
  if (!noise) return false;
  const a0 = Math.max(0, Math.min(1, (s.opacity / 100) * alpha));
  if (lines && plain && !glyphs) {
    // lines already carry their colour and coverage: paint them over the letters only
    target.save();
    target.setTransform(1, 0, 0, 1, 0, 0);
    target.globalCompositeOperation = 'source-atop';
    target.globalAlpha = a0;
    target.drawImage(noise, bx, by, bw, bh);
    target.restore();
    return true;
  }
  if (!maskCanvas) maskCanvas = document.createElement('canvas');
  if (maskCanvas.width !== bw || maskCanvas.height !== bh) {
    maskCanvas.width = bw;
    maskCanvas.height = bh;
  }
  const m = maskCanvas.getContext('2d');
  if (!m) return false;
  m.setTransform(1, 0, 0, 1, 0, 0);
  m.globalCompositeOperation = 'copy';
  m.globalAlpha = 1;
  m.filter = 'none';
  m.drawImage(noise, 0, 0, bw, bh);
  // multiply by the text layer's alpha: only inside the glyphs
  m.globalCompositeOperation = 'destination-in';
  m.drawImage(src, bx, by, bw, bh, 0, 0, bw, bh);
  m.globalCompositeOperation = 'source-over';
  const a = Math.max(0, Math.min(1, (s.opacity / 100) * alpha));
  target.save();
  target.setTransform(1, 0, 0, 1, 0, 0);
  target.globalCompositeOperation = lines && plain ? 'source-over' : ridgeComposite(s.blend);
  target.globalAlpha = a;
  target.drawImage(maskCanvas, bx, by);
  if (bloomPx > 0 && (s.blend === 'add' || s.blend === 'screen')) {
    target.filter = `blur(${Math.max(1, bloomPx).toFixed(2)}px)`;
    target.globalAlpha = a * 0.65;
    target.globalCompositeOperation = 'lighter';
    target.drawImage(maskCanvas, bx, by);
    target.filter = 'none';
  }
  target.restore();
  return true;
}
