/**
 * Motion blur v2 (JFA) and v3 (CapCut-style) on WebGL2, for every style, in the preview and the export.
 *
 * ── Velocity (shared by v2 and v3) ─────────────────────────────────────────────────────────────────
 * The app draws 2D canvas frames, so there is no engine velocity buffer. The per-pixel velocity is
 * measured between the frame at t and the "neighbouring" frame 1 / shutterFps s earlier (a recently
 * drawn frame when one is close enough, scaled to the interval; otherwise drawn on purpose; see
 * pickReference in motionBlur.ts), with coarse-to-fine block matching on the GPU:
 *   - both frames are uploaded once and mip-mapped (the mips are the image pyramid);
 *   - at the coarsest level an exhaustive ±4-texel search; at every finer level the coarse vector and its
 *     4 neighbours are tried as seeds and the best is refined ±1 texel; the match cost is the sum of
 *     absolute RGB differences over a 5x5 patch, with a tiny bias towards short vectors so flat areas
 *     stay still;
 *   - a 3x3 vector median, the demo's velocity multiplier / thresholds (pre_blur_processor.glsl) and its
 *     clamp to one screen; a depth stand-in (moving = in front, still = behind) fills the demo's depth.
 * Velocity uses the demo's convention: the UV offset from a pixel to where it was in the earlier frame.
 *
 * ── v2: port of SphynxSimpleJumpFloodMotionBlur ────────────────────────────────────────────────────
 * From https://github.com/sphynx-owner/JFA_driven_motion_blur_demo (addons/SphynxMotionBlurToolkit,
 * MIT License, Copyright (c) 2024 sphynx-owner; paper "Using the Jump Flood Algorithm to Dilate Velocity
 * Maps in the application of Believable High Range High Fidelity Motion Blur", 2024). Ported passes:
 * jf_guertin_tile_max_x/y.glsl (tile max, here one pass), jfp_simple.glsl (JFA velocity dilation with
 * the demo's fitness test), jf_neighbor_max.glsl and jump_flood_simple_new_blur.glsl (the gather, with
 * McGuire / Guertin weights, interleaved gradient noise and KinoMotion tile jitter credited there).
 * Differences, all forced by the 2D setting or made so preview = export: compute shaders become
 * fragment passes; JFA pass 0 starts from each tile's own position (the demo reads last frame's
 * buffer); the noise frame index comes from song time; colour is read with linear filtering; depth is
 * the stand-in above and there is no camera / z velocity.
 *
 * ── v3: CapCut-style directional blur (written for this app) ───────────────────────────────────────
 * The same velocity map; each pixel averages colours along its velocity (the neighbourhood's when it is
 * still itself, so streaks reach past the edges, but still pixels only take moving colours, so the
 * background is not smeared), Forward / Backward / Both, stacked 1 / 2 / 4 / 6 times, then mixed with
 * the sharp frame by Blend. No extra frames.
 *
 * Returns null when WebGL2 or float render targets are unavailable: the caller keeps the sharp frame.
 */
import {
  frameNoiseIndex,
  jfaMaxDilationRadius,
  jfaStepSizes,
  pickReference,
  v3PassPhase,
  v3StreakScale,
  type MotionBlurSettings,
} from './motionBlur';

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

const VS = `#version 300 es
layout(location = 0) in vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }`;

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
#define FLT_MAX 3.402823466e+38
#define FLT_MIN 1.175494351e-38
#define M_PI 3.1415926535897932384626433832795
out vec4 o;
`;

// ── velocity: coarse-to-fine block matching ──────────────────────────────────────────────────────
const FS_FLOW = `${HEAD}
uniform sampler2D u_cur, u_ref;   // mip-mapped frames (texture space: v = 0 is the top row)
uniform sampler2D u_prev;         // the coarser level's flow (full-res px), nearest
uniform int u_hasPrev, u_R;
uniform float u_lod;
uniform vec2 u_size, u_prevSize, u_full;
vec3 cp[25];
vec3 rp[25];
// zero-mean SAD over a 5x5 patch: robust to fades / brightness changes of the moving content
float cost(vec2 uv, vec2 v) {
  vec2 off = v / u_full;
  vec3 m = vec3(0.0);
  int k = 0;
  for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) { rp[k] = textureLod(u_ref, uv + off + vec2(float(i), float(j)) / u_size, u_lod).rgb; m += rp[k]; k++; }
  m /= 25.0;
  float c = 0.0;
  for (int q = 0; q < 25; q++) { vec3 d = abs((rp[q] - m) - cp[q]); c += d.r + d.g + d.b; }
  return c;
}
void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  vec3 mc = vec3(0.0);
  int k = 0;
  for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) { cp[k] = textureLod(u_cur, uv + vec2(float(i), float(j)) / u_size, u_lod).rgb; mc += cp[k]; k++; }
  mc /= 25.0;
  float contrast = 0.0;
  for (int q = 0; q < 25; q++) { cp[q] -= mc; contrast += abs(cp[q].r) + abs(cp[q].g) + abs(cp[q].b); }
  vec2 texel = u_full / u_size; // one texel of this level, in full-res px
  float lam = 0.05;             // bias towards short vectors (per texel), so flat areas stay still
  vec2 seed0 = u_hasPrev == 1 ? texture(u_prev, uv).xy : vec2(0.0);
  // a flat patch has nothing to match: keep the coarser level's vector
  if (contrast < 0.3) { o = vec4(seed0, 0.0, 0.0); return; }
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

// 3x3 vector median + the demo's pre-blur weighting / clamp, to the "custom velocity" (UV, depth stand-in in w)
const FS_VEL = `${HEAD}
uniform sampler2D u_flow;   // finest flow, full-res px (frame -> reference)
uniform sampler2D u_back;   // the same from the reference back to the frame (consistency check)
uniform vec2 u_size, u_full;
uniform float u_scale;      // interval / dt of the reference frame
uniform float u_mult, u_lower, u_upper, u_px1080;
void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  vec2 c[9];
  int k = 0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) c[k++] = texture(u_flow, uv + vec2(float(i), float(j)) / u_size).xy;
  vec2 m = c[4];
  float bestD = FLT_MAX;
  for (int a = 0; a < 9; a++) {
    float d = 0.0;
    for (int b = 0; b < 9; b++) d += abs(c[a].x - c[b].x) + abs(c[a].y - c[b].y);
    if (d < bestD) { bestD = d; m = c[a]; }
  }
  // forward-backward consistency: where the pixel came from must point back here, else it is not motion
  vec2 back = texture(u_back, uv + m / u_full).xy;
  if (length(m + back) > max(2.0 * u_full.x / u_size.x, 0.25 * length(m))) m = vec2(0.0);
  vec2 v = m * u_scale;                       // px over one shutter interval
  float x = length(v) * u_px1080 * u_mult;     // speed in px of a 1080 px frame
  float g = u_upper <= u_lower ? step(u_lower + 1e-6, x) : clamp((x - u_lower) / (u_upper - u_lower), 0.0, 1.0);
  vec2 vuv = v / u_full * u_mult * g;
  float l = max(FLT_MIN, length(vuv));
  vuv = vuv * clamp(l, 0.0, 1.0) / l;           // the demo clamps velocity to one screen
  float moving = step(0.5, length(vuv * u_full));
  o = vec4(vuv, 0.0, mix(0.5, 1.0, moving));   // w: depth stand-in (moving content is in front)
}`;

// ── v2: tile max (jf_guertin_tile_max_x/y in one pass) ───────────────────────────────────────────
const FS_TILEMAX = `${HEAD}
uniform sampler2D u_vel;
uniform vec2 u_size, u_full;
uniform int u_tile, u_stride;
void main() {
  ivec2 uvi = ivec2(gl_FragCoord.xy);
  vec2 base = vec2(uvi * u_tile);
  vec4 max_velocity = vec4(0.0);
  float max_velocity_length = -1.0;
  for (int j = 0; j < u_tile; j += u_stride) for (int i = 0; i < u_tile; i += u_stride) {
    vec4 velocity_sample = texture(u_vel, (base + vec2(float(i), float(j)) + 0.5) / u_full);
    float current_velocity_length = dot(velocity_sample.xy, velocity_sample.xy);
    if (current_velocity_length > max_velocity_length) {
      max_velocity_length = current_velocity_length;
      max_velocity = velocity_sample;
    }
  }
  o = max_velocity;
}`;

// ── v2: jfp_simple.glsl ──────────────────────────────────────────────────────────────────────────
const FS_JFA = `${HEAD}
uniform sampler2D tile_max_sampler;
uniform sampler2D buffer_sampler;   // the previous pass (seed UVs)
uniform int u_first;
uniform vec2 render_size;
uniform float step_size_px;         // round(pow(2 + step_exponent_modifier, last_iteration_index - iteration_index))
uniform float perpen_error_thresh;
uniform float motion_blur_intensity;
const int kernel_size = 8;
const vec2 check_step_kernel[kernel_size] = vec2[](
  vec2(-1, 0), vec2(1, 0), vec2(0, -1), vec2(0, 1), vec2(-1, 1), vec2(1, -1), vec2(1, 1), vec2(-1, -1));
vec2 get_value(vec2 uv) { return u_first == 1 ? uv : textureLod(buffer_sampler, uv, 0.0).xy; }
void sample_fitness(vec2 uv_offset, vec4 uv_sample, inout vec4 current_sample_fitness) {
  vec2 sample_velocity = -uv_sample.xy;
  if (dot(sample_velocity, sample_velocity) <= FLT_MIN || uv_sample.w == 0.0) {
    current_sample_fitness = vec4(10, 10, 0, 0);
    return;
  }
  float velocity_space_distance = dot(sample_velocity, uv_offset) / dot(sample_velocity, sample_velocity);
  float mid_point = motion_blur_intensity / 2.0;
  float absolute_velocity_space_distance = abs(velocity_space_distance - mid_point);
  float within_velocity_range = step(absolute_velocity_space_distance, mid_point);
  float side_offset = abs(dot(vec2(uv_offset.y, -uv_offset.x), sample_velocity)) / dot(sample_velocity, sample_velocity);
  float within_perpen_error_range = step(side_offset, perpen_error_thresh * motion_blur_intensity);
  current_sample_fitness = vec4(absolute_velocity_space_distance, velocity_space_distance, uv_sample.w + uv_sample.z * velocity_space_distance, within_velocity_range * within_perpen_error_range);
}
void main() {
  vec2 uvn = gl_FragCoord.xy / render_size;
  vec2 uv_step = vec2(step_size_px) / render_size;
  vec4 best_sample_fitness = vec4(10, 10, 0, 0);
  vec2 chosen_uv = uvn;
  vec4 current_sample_fitness;
  for (int i = 0; i < kernel_size; i++) {
    vec2 step_offset = check_step_kernel[i] * uv_step;
    vec2 check_uv = uvn + step_offset;
    if (any(notEqual(check_uv, clamp(check_uv, vec2(0.0), vec2(1.0))))) continue;
    check_uv = get_value(check_uv);
    step_offset = check_uv - uvn;
    vec4 uv_sample = textureLod(tile_max_sampler, check_uv, 0.0);
    sample_fitness(step_offset, uv_sample, current_sample_fitness);
    float sample_better = 1. - step(current_sample_fitness.z * current_sample_fitness.w, best_sample_fitness.z * best_sample_fitness.w);
    best_sample_fitness = mix(best_sample_fitness, current_sample_fitness, sample_better);
    chosen_uv = mix(chosen_uv, check_uv, sample_better);
  }
  o = vec4(chosen_uv, 0, 0);
}`;

// ── v2: jf_neighbor_max.glsl ─────────────────────────────────────────────────────────────────────
const FS_NEIGHBOR = `${HEAD}
uniform sampler2D tile_max;
uniform sampler2D tile_max_map;
uniform vec2 render_size;
void main() {
  vec2 uvn = gl_FragCoord.xy / render_size;
  vec2 best_sample_uv = uvn;
  float max_neighbor_velocity_length = -1.0;
  for (int i = -1; i < 2; i++) for (int j = -1; j < 2; j++) {
    vec2 current_uv = uvn + vec2(1) / render_size * vec2(i, j);
    if (current_uv.x < 0.0 || current_uv.x > 1.0 || current_uv.y < 0.0 || current_uv.y > 1.0) continue;
    vec2 velocity_map_sample = textureLod(tile_max_map, current_uv, 0.0).xy;
    vec4 velocity_sample = textureLod(tile_max, velocity_map_sample, 0.0);
    float current_velocity_length = dot(velocity_sample.xy, velocity_sample.xy);
    if (current_velocity_length > max_neighbor_velocity_length) {
      max_neighbor_velocity_length = current_velocity_length;
      best_sample_uv = velocity_map_sample;
    }
  }
  o = vec4(best_sample_uv, 0, 1);
}`;

// ── v2: jump_flood_simple_new_blur.glsl ──────────────────────────────────────────────────────────
const FS_V2BLUR = `${HEAD}
uniform sampler2D color_sampler;
uniform sampler2D velocity_sampler;
uniform sampler2D velocity_map;
uniform sampler2D tile_max;
uniform vec2 render_size, tile_size;
uniform int motion_blur_samples, u_jitter;
uniform float motion_blur_intensity, frame, max_dilation_radius;

// McGuire's functions https://docs.google.com/document/d/1IIlAKTj-O01hcXEdGxTErQbCHO9iBmRx6oFUy_Jm0fI/edit
// Guertin's functions https://research.nvidia.com/sites/default/files/pubs/2013-11_A-Fast-and/Guertin2013MotionBlur-small.pdf
float z_compare(float a, float b, float sze) { return clamp(1. - sze * (a - b), 0., 1.); }
// from https://www.shadertoy.com/view/ftKfzc
float interleaved_gradient_noise(vec2 uv) {
  uv += frame * (vec2(47, 17) * 0.695);
  vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
  return fract(magic.z * fract(dot(uv, magic.xy)));
}
// from https://github.com/bradparks/KinoMotion__unity_motion_blur/tree/master
vec2 safenorm(vec2 v) { float l = max(length(v), 1e-6); return v / l * float(l >= 0.5); }
vec2 jitter_tile(vec2 uvi) {
  float angle = interleaved_gradient_noise(uvi + vec2(2, 0)) * M_PI * 2.;
  return vec2(cos(angle), sin(angle)) / tile_size / 4.;
}
void main() {
  // output straight to the canvas: flip to texture space (v = 0 is the top row)
  vec2 uvi = vec2(floor(gl_FragCoord.x), render_size.y - 1.0 - floor(gl_FragCoord.y));
  vec2 x = (uvi + vec2(0.5)) / render_size;
  vec2 velocity_map_sample = textureLod(velocity_map, x + (u_jitter == 1 ? jitter_tile(uvi) : vec2(0.0)), 0.0).xy;
  vec3 vnz = textureLod(tile_max, velocity_map_sample, 0.0).xyz * vec3(render_size, 1);
  float vn_length = max(0.5, length(vnz.xy));
  float multiplier = clamp(vn_length, 0., min(max_dilation_radius, vn_length * motion_blur_intensity)) / max(FLT_MIN, vn_length);
  vnz.xyz *= multiplier;
  vn_length *= multiplier;
  vec2 vn = vnz.xy;
  vec4 col_x = textureLod(color_sampler, x, 0.0);
  vec2 wn = safenorm(vn);
  vec4 vxz = textureLod(velocity_sampler, x, 0.0) * vec4(render_size, 1, 1);
  float vx_length = max(0.5, length(vxz.xy));
  multiplier = clamp(vx_length, 0., min(max_dilation_radius, vn_length * motion_blur_intensity)) / max(FLT_MIN, vx_length);
  vxz.xyz *= multiplier;
  vx_length *= multiplier;
  vec2 vx = vxz.xy;
  if (vn_length <= 0.5) { o = vec4(col_x.rgb, 1.0); return; }
  // pow(r, 1 / (1000 |z|)): moving objects carry no z velocity (the demo clears it), so the exponent is
  // infinite and the match is 0 on the GPU; 2D content never has z velocity
  float r = clamp(dot(vx, vn) / dot(vn, vn), 0., 1.);
  float velocity_match = abs(vnz.z) > 1e-9 ? pow(r, 1. / (1000. * abs(vnz.z))) : 0.0;
  vn = mix(vn, vx, velocity_match);
  vnz = mix(vnz, vxz.xyz, velocity_match);
  float zx = vxz.w;
  float j = u_jitter == 1 ? interleaved_gradient_noise(uvi) - 0.5 : 0.0;
  float weight = 1e-5;
  vec4 sum = col_x * weight;
  float nai_weight = 1e-5;
  vec4 nai_sum = col_x * weight;
  float final_sample_count = float(motion_blur_samples);
  for (int i = 0; i < motion_blur_samples; i++) {
    float t = mix(0., -1., (float(i) + j + 1.0) / (final_sample_count + 1.0));
    vec2 nai_y = x + (vx / render_size) * t;
    float T = abs(t * vn_length);
    vec2 y = x + (vn / render_size) * t;
    vec4 nai_vy = textureLod(velocity_sampler, nai_y, 0.0) * vec4(render_size, 1, 1);
    float nai_zy = nai_vy.w - vxz.z * t;
    float nai_b = z_compare(-zx, -nai_zy, 20000.);
    float nai_ay = nai_b;
    nai_weight += 1.;
    nai_sum += mix(col_x, textureLod(color_sampler, nai_y, 0.0), nai_ay);
    vec4 vy = textureLod(velocity_sampler, y, 0.0) * vec4(render_size, 1, 1);
    float vy_length = max(0.5, length(vy.xy));
    float zy = vy.w - vnz.z * t;
    float f = z_compare(-zy, -zx, 20000.);
    float wa = abs(max(0., dot(vy.xy / vy_length, wn)));
    float ay_trail = f * step(T, vy_length * wa);
    float y_inside = step(0., y.x) * step(y.x, 1.) * step(0., y.y) * step(y.y, 1.);
    weight += ay_trail * y_inside;
    sum += textureLod(color_sampler, y, 0.0) * ay_trail * y_inside;
  }
  sum /= weight;
  weight /= final_sample_count;
  nai_sum /= nai_weight;
  sum = mix(nai_sum, sum, weight);
  o = vec4(sum.rgb, 1.0);
}`;

// ── v3: neighbourhood max of the tile max (3x3), the velocity a still pixel follows ──────────────
const FS_NMAX3 = `${HEAD}
uniform sampler2D u_tiles;
uniform vec2 u_size;
void main() {
  vec2 uv = gl_FragCoord.xy / u_size;
  vec4 m = vec4(0.0);
  float ml = -1.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec4 v = texture(u_tiles, uv + vec2(float(i), float(j)) / u_size);
    float l = dot(v.xy, v.xy);
    if (l > ml) { ml = l; m = v; }
  }
  o = m;
}`;

// ── v3: one directional gather pass (the last one mixes the sharp frame back by Blend) ───────────
const FS_V3 = `${HEAD}
uniform sampler2D u_src, u_sharp, u_vel, u_nmax;
uniform vec2 u_size;
uniform int u_dir, u_flip, u_final;   // dir: 0 backward, 1 forward, 2 both
uniform float u_len, u_phase, u_blend;
const int N = 16;
void main() {
  vec2 p = vec2(gl_FragCoord.x, u_flip == 1 ? u_size.y - gl_FragCoord.y : gl_FragCoord.y);
  vec2 x = p / u_size;
  vec4 col_x = texture(u_src, x);
  vec2 vx = texture(u_vel, x).xy * u_size;     // px to where it was (previous - current)
  vec2 vn = texture(u_nmax, x).xy * u_size;
  bool moving = length(vx) >= 0.5;
  vec2 V = moving ? vx : vn;
  vec2 M = -V * u_len;                          // the motion (current - previous) x streak length
  vec4 res = col_x;
  if (length(M) >= 0.5) {
    vec4 sum = vec4(0.0);
    float vnl2 = max(1e-6, dot(vn, vn));
    for (int i = 0; i < N; i++) {
      float u = (float(i) + u_phase) / float(N);
      float s = u_dir == 0 ? u : (u_dir == 1 ? -u : u - 0.5);
      vec2 y = x + M * s / u_size;
      vec4 c = texture(u_src, y);
      if (!moving) {
        // a still pixel only takes colour from content that moves like its neighbourhood (no background smear)
        vec2 vy = texture(u_vel, y).xy * u_size;
        c = mix(col_x, c, step(0.25, dot(vy, vn) / vnl2));
      }
      sum += c;
    }
    res = sum / float(N);
  }
  if (u_final == 1) res = mix(res, texture(u_sharp, x), u_blend);
  o = vec4(res.rgb, 1.0);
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
  used: boolean;
  stamp: number;
}
interface GlState {
  canvas: AnyCanvas;
  gl: WebGL2RenderingContext;
  vao: WebGLVertexArrayObject;
  progs: Record<'flow' | 'vel' | 'tilemax' | 'jfa' | 'neighbor' | 'v2' | 'nmax3' | 'v3', Prog>;
  targets: Map<string, Target>;
  slots: Slot[];
  stamp: number;
  lost: boolean;
}

const SLOTS = 5;
const SCRATCH_UNIT = 7;
let state: GlState | null = null;
let lastDrawnRef: Slot | null = null;
let disabled = false;

/** Counters for tests / cost checks. */
export const motionBlurGpuStats = {
  frames: 0,
  refDrawn: 0,
  refReused: 0,
  skipped: 0,
  lastScale: 1,
  /** Cost checks only: wait for the GPU after each blur and add its ms (upload + velocity + blur) here. */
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
    const srcs = { flow: FS_FLOW, vel: FS_VEL, tilemax: FS_TILEMAX, jfa: FS_JFA, neighbor: FS_NEIGHBOR, v2: FS_V2BLUR, nmax3: FS_NMAX3, v3: FS_V3 };
    const progs = {} as GlState['progs'];
    for (const [k, src] of Object.entries(srcs)) {
      const pr = program(gl, src);
      if (!pr) {
        disabled = true;
        return null;
      }
      progs[k as keyof GlState['progs']] = pr;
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

/** True when the WebGL2 motion blur (v2 / v3) can run here. */
export function isMotionBlurGpuAvailable(): boolean {
  return Boolean(getGl());
}

function texParams(gl: WebGL2RenderingContext, minF: number, magF: number) {
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, minF);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, magF);
}

/** A render target, reused by name; float targets are nearest-filtered (no float-linear needed). */
function target(st: GlState, name: string, w: number, h: number, float: boolean, half = false): Target {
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
    // half float: linearly filterable in core WebGL2, so the 1 / velDetail velocity map reads smoothly
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    texParams(gl, gl.LINEAR, gl.LINEAR);
  } else if (float) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, w, h, 0, gl.RGBA, gl.FLOAT, null);
    texParams(gl, gl.NEAREST, gl.NEAREST);
  } else {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    texParams(gl, gl.LINEAR, gl.LINEAR);
  }
  const fbo = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  t = { tex, fbo, w, h };
  st.targets.set(name, t);
  return t;
}

/** Uploads a frame into a free cache slot (mip-mapped: the pyramid for the velocity search). */
function upload(st: GlState, src: AnyCanvas, t: number, key: unknown, w: number, h: number, keep: Slot | null): Slot {
  const { gl } = st;
  let slot = st.slots.find((s) => s !== keep && !s.used) ?? null;
  if (!slot && st.slots.length < SLOTS) {
    const tex = gl.createTexture()!;
    slot = { tex, t: 0, key: null, w: 0, h: 0, used: false, stamp: 0 };
    st.slots.push(slot);
  }
  if (!slot) {
    // the oldest one that is not the reference in use
    slot = st.slots.filter((s) => s !== keep).sort((a, b) => a.stamp - b.stamp)[0];
  }
  gl.activeTexture(gl.TEXTURE0 + SCRATCH_UNIT);
  gl.bindTexture(gl.TEXTURE_2D, slot.tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src as TexImageSource);
  texParams(gl, gl.LINEAR_MIPMAP_NEAREST, gl.LINEAR);
  gl.generateMipmap(gl.TEXTURE_2D);
  slot.t = t;
  slot.key = key;
  slot.w = w;
  slot.h = h;
  slot.used = true;
  slot.stamp = ++st.stamp;
  return slot;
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

/** Drops the cached frames (e.g. after the composition changed). */
export function resetMotionBlurGpuCache(): void {
  if (state) for (const s of state.slots) s.used = false;
}

export interface MotionBlurGpuRequest {
  /** The sharp frame at t, already drawn (w x h). */
  frame: AnyCanvas;
  w: number;
  h: number;
  t: number;
  /** Cached frames are only reused for the same composition (style + lyrics). */
  key: unknown;
  s: MotionBlurSettings;
}

/**
 * Step 1, BEFORE the frame at t is drawn: makes sure a reference frame exists (draws one at
 * t - 1 / shutterFps through `drawRef` when no cached frame fits), so time only moves forward.
 */
export function prepareMotionBlurReference(t: number, w: number, h: number, key: unknown, s: MotionBlurSettings, drawRef: (tRef: number) => AnyCanvas | null): boolean {
  const st = getGl();
  if (!st) return false;
  const interval = 1 / s.shutterFps;
  const valid = st.slots.filter((x) => x.used && x.key === key && x.w === w && x.h === h);
  if (pickReference(valid.map((x) => x.t), t, interval) >= 0) return true;
  const tRef = Math.max(0, t - interval);
  if (!(t - tRef > 1e-6)) return true; // the very start: nothing earlier to compare with
  const c = drawRef(tRef);
  if (!c) return false;
  lastDrawnRef = upload(st, c, tRef, key, w, h, null);
  motionBlurGpuStats.refDrawn++;
  return true;
}

/**
 * Step 2, after the sharp frame at t is drawn: velocity, then v2 or v3, into the GL canvas (y up the
 * right way, ready for drawImage). Null: nothing to do here (no reference, or no WebGL2).
 */
export function renderMotionBlurGpu(req: MotionBlurGpuRequest): AnyCanvas | null {
  const st = getGl();
  if (!st) return null;
  const { gl, canvas, progs } = st;
  const { w: W, h: H, t, key, s } = req;
  const t0 = motionBlurGpuStats.measure ? performance.now() : 0;
  try {
    const interval = 1 / s.shutterFps;
    const valid = st.slots.filter((x) => x.used && x.key === key && x.w === W && x.h === H);
    const ri = pickReference(valid.map((x) => x.t), t, interval);
    const ref = ri >= 0 ? valid[ri] : null;
    // drop frames of other compositions / sizes, or from the future (a seek back)
    for (const x of st.slots) if (x.used && (x.key !== key || x.w !== W || x.h !== H || x.t >= t)) x.used = false;
    const cur = upload(st, req.frame, t, key, W, H, ref);
    if (!ref) {
      motionBlurGpuStats.skipped++;
      return null;
    }
    if (ref !== lastDrawnRef) motionBlurGpuStats.refReused++;
    lastDrawnRef = null;
    const scale = interval / (t - ref.t);
    motionBlurGpuStats.lastScale = scale;
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    gl.bindVertexArray(st.vao);
    gl.disable(gl.BLEND);

    // ── velocity: pyramid levels from the coarsest to 1 / velDetail
    const baseLvl = Math.round(Math.log2(s.velDetail));
    const lvlSize = (k: number): [number, number] => [Math.max(1, W >> k), Math.max(1, H >> k)];
    let top = baseLvl;
    while (top < 12 && Math.max(...lvlSize(top + 1)) >= 24 && Math.min(...lvlSize(top + 1)) >= 8) top++;
    top = Math.min(top, baseLvl + 4);
    const pyramid = (a: WebGLTexture, b: WebGLTexture, name: string): Target => {
      let prev: Target | null = null;
      gl.useProgram(progs.flow.p);
      const fu = progs.flow.u;
      bindTex(gl, progs.flow, 'u_cur', 0, a);
      bindTex(gl, progs.flow, 'u_ref', 1, b);
      gl.uniform2f(fu.u_full, W, H);
      for (let k = top; k >= baseLvl; k--) {
        const [lw, lh] = lvlSize(k);
        const out = target(st, `${name}${k}`, lw, lh, true);
        gl.uniform1f(fu.u_lod, k);
        gl.uniform2f(fu.u_size, lw, lh);
        gl.uniform1i(fu.u_hasPrev, prev ? 1 : 0);
        gl.uniform1i(fu.u_R, prev ? 1 : 4);
        bindTex(gl, progs.flow, 'u_prev', 2, prev ? prev.tex : target(st, 'dummy', 1, 1, true).tex);
        gl.uniform2f(fu.u_prevSize, prev ? prev.w : 1, prev ? prev.h : 1);
        draw(gl, out, lw, lh);
        prev = out;
      }
      return prev!;
    };
    const fwd = pyramid(cur.tex, ref.tex, 'flowF');
    const bwd = pyramid(ref.tex, cur.tex, 'flowB');
    const [bw, bh] = lvlSize(baseLvl);
    const vel = target(st, 'vel', bw, bh, true, true);
    gl.useProgram(progs.vel.p);
    const vu = progs.vel.u;
    bindTex(gl, progs.vel, 'u_flow', 0, fwd.tex);
    bindTex(gl, progs.vel, 'u_back', 1, bwd.tex);
    gl.uniform2f(vu.u_size, bw, bh);
    gl.uniform2f(vu.u_full, W, H);
    gl.uniform1f(vu.u_scale, scale);
    gl.uniform1f(vu.u_mult, s.velScale);
    gl.uniform1f(vu.u_lower, s.velLower);
    gl.uniform1f(vu.u_upper, s.velUpper);
    gl.uniform1f(vu.u_px1080, 1080 / Math.min(W, H));
    draw(gl, vel, bw, bh);

    // ── tile max (v2: sample_step_multiplier; v3: a 16 px tile)
    const tileSize = s.version === 'v2' ? s.v2TileSize : 16;
    const tw = Math.max(1, Math.floor(W / tileSize));
    const th = Math.max(1, Math.floor(H / tileSize));
    const tiles = target(st, 'tilemax', tw, th, true);
    gl.useProgram(progs.tilemax.p);
    bindTex(gl, progs.tilemax, 'u_vel', 0, vel.tex);
    gl.uniform2f(progs.tilemax.u.u_size, tw, th);
    gl.uniform2f(progs.tilemax.u.u_full, W, H);
    gl.uniform1i(progs.tilemax.u.u_tile, tileSize);
    gl.uniform1i(progs.tilemax.u.u_stride, Math.max(1, Math.min(tileSize, 1 << baseLvl)));
    draw(gl, tiles, tw, th);

    if (s.version === 'v2') {
      // ── JFA velocity dilation (jfp_simple), ping-pong
      const steps = jfaStepSizes(s.v2Passes, s.v2StepExp);
      const bufs = [target(st, 'jfaA', tw, th, true), target(st, 'jfaB', tw, th, true)];
      gl.useProgram(progs.jfa.p);
      const ju = progs.jfa.u;
      bindTex(gl, progs.jfa, 'tile_max_sampler', 0, tiles.tex);
      gl.uniform2f(ju.render_size, tw, th);
      gl.uniform1f(ju.perpen_error_thresh, s.v2Perpen);
      gl.uniform1f(ju.motion_blur_intensity, s.v2Intensity);
      let last: Target | null = null;
      steps.forEach((step, i) => {
        const out = bufs[i % 2];
        gl.uniform1i(ju.u_first, i === 0 ? 1 : 0);
        bindTex(gl, progs.jfa, 'buffer_sampler', 1, last ? last.tex : tiles.tex);
        gl.uniform1f(ju.step_size_px, step);
        draw(gl, out, tw, th);
        last = out;
      });
      const nmax = target(st, 'neighbor', tw, th, true);
      gl.useProgram(progs.neighbor.p);
      bindTex(gl, progs.neighbor, 'tile_max', 0, tiles.tex);
      bindTex(gl, progs.neighbor, 'tile_max_map', 1, (last as Target | null)!.tex);
      gl.uniform2f(progs.neighbor.u.render_size, tw, th);
      draw(gl, nmax, tw, th);
      // ── the gather, straight to the canvas
      gl.useProgram(progs.v2.p);
      const bu = progs.v2.u;
      bindTex(gl, progs.v2, 'color_sampler', 0, cur.tex);
      bindTex(gl, progs.v2, 'velocity_sampler', 1, vel.tex);
      bindTex(gl, progs.v2, 'velocity_map', 2, nmax.tex);
      bindTex(gl, progs.v2, 'tile_max', 3, tiles.tex);
      gl.uniform2f(bu.render_size, W, H);
      gl.uniform2f(bu.tile_size, tw, th);
      gl.uniform1i(bu.motion_blur_samples, s.v2Samples);
      gl.uniform1i(bu.u_jitter, s.v2Jitter ? 1 : 0);
      gl.uniform1f(bu.motion_blur_intensity, s.v2Intensity);
      gl.uniform1f(bu.frame, frameNoiseIndex(t, s.shutterFps));
      gl.uniform1f(bu.max_dilation_radius, jfaMaxDilationRadius(s.v2Passes, s.v2StepExp, s.v2TileSize));
      draw(gl, null, W, H);
    } else {
      // ── v3: neighbourhood max, then Times stacked gathers; the last one goes to the canvas
      const nmax = target(st, 'nmax3', tw, th, true);
      gl.useProgram(progs.nmax3.p);
      bindTex(gl, progs.nmax3, 'u_tiles', 0, tiles.tex);
      gl.uniform2f(progs.nmax3.u.u_size, tw, th);
      draw(gl, nmax, tw, th);
      gl.useProgram(progs.v3.p);
      const u3 = progs.v3.u;
      bindTex(gl, progs.v3, 'u_sharp', 1, cur.tex);
      bindTex(gl, progs.v3, 'u_vel', 2, vel.tex);
      bindTex(gl, progs.v3, 'u_nmax', 3, nmax.tex);
      gl.uniform2f(u3.u_size, W, H);
      gl.uniform1i(u3.u_dir, s.v3Direction === 'backward' ? 0 : s.v3Direction === 'forward' ? 1 : 2);
      gl.uniform1f(u3.u_len, v3StreakScale(s.v3Blur));
      gl.uniform1f(u3.u_blend, s.v3Blend / 100);
      const ping = [target(st, 'v3A', W, H, false), target(st, 'v3B', W, H, false)];
      let src: WebGLTexture = cur.tex;
      for (let k = 0; k < s.v3Times; k++) {
        const final = k === s.v3Times - 1;
        bindTex(gl, progs.v3, 'u_src', 0, src);
        gl.uniform1f(u3.u_phase, v3PassPhase(k, s.v3Times));
        gl.uniform1i(u3.u_flip, final ? 1 : 0);
        gl.uniform1i(u3.u_final, final ? 1 : 0);
        const out = final ? null : ping[k % 2];
        draw(gl, out, W, H);
        if (out) src = out.tex;
      }
    }
    motionBlurGpuStats.frames++;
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
    if (typeof console !== 'undefined') console.warn('motion blur v2/v3 failed:', e);
    return null;
  }
}
