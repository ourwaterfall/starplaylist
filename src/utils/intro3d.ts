/**
 * Pure 3D constellation math & configuration for the opening intro (#cadence-intro).
 * Interface only — never imported by any lyric video renderer.
 *
 * index.html runs a self-contained inline WebGL 1 version of this exact constellation so the 3D
 * faceted main star and its orbiting 3D mini-stars paint from the very first byte before any JS
 * bundle loads. Keeping the canonical geometry & orbital math here lets unit tests verify every
 * invariant (outward normals, non-overlapping orbits, 5-point star silhouette, software-WebGL
 * detection, and theme accent resolution).
 */

export interface IntroMiniStarSpec {
  /** Orbital radius around the central 3D star */
  orbit: number;
  /** Initial orbital angle in radians */
  phase: number;
  /** Orbital angular speed (rad/s) */
  speed: number;
  /** Orbital plane tilt around X axis (rad) */
  inclX: number;
  /** Orbital plane tilt around Z axis (rad) */
  inclZ: number;
  /** Vertical baseline offset */
  yBias: number;
  /** Uniform scale relative to the main star (1.0) */
  scale: number;
  /** Self-spin angular speed (rad/s) */
  spin: number;
}

export interface IntroStarPosition {
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  scale: number;
}

/**
 * Deterministic constellation of 8 smaller 3D 5-point faceted stars orbiting the main 3D star
 * at staggered depths, inclinations, scales, and luminous speeds.
 */
export const INTRO_MINI_STARS: readonly IntroMiniStarSpec[] = [
  { orbit: 1.52, phase: 0.35, speed: 0.42, inclX: 0.34, inclZ: 0.22, yBias: 0.36, scale: 0.25, spin: 1.25 },
  { orbit: 1.72, phase: 1.28, speed: -0.34, inclX: -0.28, inclZ: 0.32, yBias: -0.26, scale: 0.19, spin: -1.05 },
  { orbit: 1.44, phase: 2.25, speed: 0.48, inclX: 0.42, inclZ: -0.25, yBias: 0.18, scale: 0.16, spin: 1.45 },
  { orbit: 1.88, phase: 3.12, speed: 0.31, inclX: -0.36, inclZ: -0.18, yBias: -0.44, scale: 0.23, spin: -0.95 },
  { orbit: 1.62, phase: 4.05, speed: -0.39, inclX: 0.26, inclZ: 0.40, yBias: 0.48, scale: 0.15, spin: 1.6 },
  { orbit: 1.96, phase: 4.92, speed: 0.29, inclX: -0.44, inclZ: 0.16, yBias: 0.08, scale: 0.21, spin: 1.1 },
  { orbit: 1.56, phase: 5.65, speed: -0.44, inclX: 0.31, inclZ: -0.35, yBias: -0.34, scale: 0.14, spin: -1.35 },
  { orbit: 2.08, phase: 0.92, speed: 0.24, inclX: -0.18, inclZ: -0.42, yBias: 0.56, scale: 0.17, spin: 0.9 },
] as const;

/** Smooth ease-out-back entrance factor for the intro constellation (0 -> 1 over `durSec`). */
export function introEntranceScale(elapsedSec: number, durSec = 0.92): number {
  const p = Math.max(0, Math.min(1, elapsedSec / Math.max(0.05, durSec)));
  const c1 = 1.45;
  const c3 = c1 + 1;
  const u = p - 1;
  return Math.max(0.001, 1 + c3 * u * u * u + c1 * u * u);
}

/** Main central 3D star pose during the opening intro. */
export function introMainStarPose(elapsedSec: number): IntroStarPosition {
  const enter = Math.max(0, Math.min(1, elapsedSec / 0.95));
  const easeOut = 1 - Math.pow(1 - enter, 3);
  const scale = 0.26 + 0.74 * introEntranceScale(elapsedSec, 0.92);
  const settleTurn = (1 - easeOut) * Math.PI * 1.15;
  const ry = Math.sin(elapsedSec * 1.05) * 0.34 - settleTurn;
  const rx = -0.08 + Math.sin(elapsedSec * 0.72) * 0.12 + (1 - easeOut) * 0.38;
  const rz = Math.sin(elapsedSec * 0.54) * 0.05;
  const y = Math.sin(elapsedSec * 1.45) * 0.055;
  return { x: 0, y, z: 0, rx, ry, rz, scale };
}

/** Orbiting mini 3D star pose at time `elapsedSec`, blooming outward during the first second. */
export function introMiniStarPose(spec: IntroMiniStarSpec, elapsedSec: number, index: number): IntroStarPosition {
  const delay = 0.08 + index * 0.045;
  const bloom = Math.max(0, Math.min(1, (elapsedSec - delay) / 0.72));
  const ease = 1 - Math.pow(1 - bloom, 3);
  const r = spec.orbit * (0.45 + 0.55 * ease);
  const a = spec.phase + elapsedSec * spec.speed;
  const bx = Math.cos(a) * r;
  const bz = Math.sin(a) * r * 0.76;
  // tilt orbital plane around X then Z so the constellation feels truly volumetric
  const cx = Math.cos(spec.inclX), sx = Math.sin(spec.inclX);
  const y1 = -bz * sx;
  const z1 = bz * cx;
  const cz = Math.cos(spec.inclZ), sz = Math.sin(spec.inclZ);
  const x = bx * cz - y1 * sz;
  const y = bx * sz + y1 * cz + spec.yBias * ease + Math.sin(elapsedSec * 1.4 + spec.phase) * 0.08;
  const z = z1;
  return {
    x,
    y,
    z,
    rx: Math.sin(elapsedSec * 0.9 + spec.phase) * 0.55,
    ry: elapsedSec * spec.spin + spec.phase,
    rz: Math.cos(elapsedSec * 0.7 + spec.phase) * 0.35,
    scale: spec.scale * (0.01 + 0.99 * ease),
  };
}

/** Detects software WebGL renderers (SwiftShader, llvmpipe, etc.) so frame loops can pace safely. */
export function isSoftwareWebGLRenderer(rendererName: string | null | undefined): boolean {
  if (!rendererName) return false;
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render|ANGLE.*Warp/i.test(rendererName);
}
