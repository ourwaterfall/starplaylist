/**
 * typography v1: White background, black heavy grotesk caps. Thick black bars / rules slash in and draw across (diagonal stroke, a rule the word sits on), words pop one at a time and stack 2-3 rows, some stand vertical (rotated 90 deg), words slide and push off, partial words cut by the frame edge, quick grey flash frames, kinetic punch scale.
 *
 * Reference: files/uploads/1000033635-2f5176ecd839.mp4 (720x720, 30 fps, 14.9 s).
 * Font: Roboto Black / Bold (`Typo Roboto` 900 / 700; the reference is Roboto). Archivo Black
 * (`OPB Archivo Black`) is bundled too as a heavier alternative.
 *
 * MODULE CONTRACT (docs/TYPOGRAPHY.md): this file is the WHOLE style. The shared wiring
 * (typographyRenderer.ts, presets, Style tab, export) only reads `TYPOGRAPHY_V1` at the bottom.
 *   - `drawTypographyV1(frame)` paints the whole frame (background included) from
 *     `TypographyFrame<TypographyV1Settings>`: ctx, width, height, timeSec (lyric clock), durationSec,
 *     lyrics / words (display lyrics, already censored), settings (normalised), seed, colors (the
 *     chosen combo), style, exporting, backdrop. It must be a pure function of those values (no state
 *     that depends on frame order), so the preview and the export draw the same frame.
 *   - Settings live in ONE nested field, `style.typographyV1`: add keys to `TypographyV1Settings`,
 *     give each a default in `TYPOGRAPHY_V1_DEFAULTS` (and a range / choices in SPEC), and a control in
 *     src/components/typography/TypographyV1Panel.tsx (settingsCoverage.test.ts checks both).
 *   - Builders of this style edit only this file, TypographyV1Panel.tsx and typographyV1.test.ts.
 *
 * PLACEHOLDER: centred word-by-word 3D pop-in from the shared helpers, until the real look lands.
 */
import type { LyricStyleConfig } from '../../types/studio';
import {
  drawPlaceholderScene,
  normaliseSettings,
  type TypoCombo,
  type TypoFont,
  type TypoSpec,
  type TypographyFrame,
  type TypographyStyleModule,
} from './shared';

export const TYPOGRAPHY_V1_VERSION = 1;

export interface TypographyV1Settings {
  /** Settings version (internal). */
  v: number;
  /** Colour combo id (TYPOGRAPHY_V1_COMBOS). */
  combo: string;
  /** Overall motion / effect intensity, 0-200 %. */
  intensity: number;
  /** Seed for every random choice (internal). */
  seed: number;
  /** Glow around the words, 0-100 %. */
  glow: number;
  /** 3D extrusion depth of the letters, 0-100 %. */
  extrude: number;
  /** Camera drift, 0-100 %. */
  camera: number;
}

export const TYPOGRAPHY_V1_COMBOS: TypoCombo[] = [
  { id: 'paper', label: 'Paper', bg: '#FFFFFF', text: '#000000', accent: '#000000' },
  { id: 'ink', label: 'Ink', bg: '#000000', text: '#FFFFFF', accent: '#FFFFFF' },
  { id: 'concrete', label: 'Concrete', bg: '#D9D9D9', text: '#111111', accent: '#E10600' },
];

export const TYPOGRAPHY_V1_DEFAULTS: TypographyV1Settings = {
  v: TYPOGRAPHY_V1_VERSION,
  combo: 'paper',
  intensity: 100,
  seed: 7919,
  glow: 0,
  extrude: 0,
  camera: 40,
};

const SPEC: TypoSpec<TypographyV1Settings> = {
  intensity: [0, 200],
  seed: [0, 2147483647],
  glow: [0, 100],
  extrude: [0, 100],
  camera: [0, 100],
};

/** Normalised settings of a style (every key present and in range). */
export function typographyV1Settings(style: Pick<LyricStyleConfig, 'typographyV1'> | null | undefined): TypographyV1Settings {
  return normaliseSettings(style?.typographyV1, TYPOGRAPHY_V1_DEFAULTS, SPEC, TYPOGRAPHY_V1_COMBOS);
}

/** The lyric face (registered in src/index.css and scripts/style-frames/render.ts). */
export const TYPOGRAPHY_V1_FONT: TypoFont = { family: 'Typo Roboto', weight: 900 };
export const TYPOGRAPHY_V1_FONT_LOADS: readonly string[] = ['900 64px "Typo Roboto"', '700 64px "Typo Roboto"'];

/** Paint one frame of typography v1. */
export function drawTypographyV1(f: TypographyFrame<TypographyV1Settings>): void {
  const s = f.settings;
  drawPlaceholderScene(f, { font: TYPOGRAPHY_V1_FONT, upper: true, size: 1.1, glow: (s.glow / 100) * 0.8, extrude: (s.extrude / 100) * 0.32, drift: s.camera / 100 });
}

export const TYPOGRAPHY_V1: TypographyStyleModule<TypographyV1Settings> = {
  id: 'typography-v1',
  field: 'typographyV1',
  label: 'typography v1',
  defaults: TYPOGRAPHY_V1_DEFAULTS,
  combos: TYPOGRAPHY_V1_COMBOS,
  settings: typographyV1Settings,
  fontLoads: TYPOGRAPHY_V1_FONT_LOADS,
  effects: [
    { id: 'intensity', label: 'Motion', hint: 'How far words fly, turn and drift.', parts: [{ path: 'typographyV1.intensity', off: 0, on: 100 }] },
    { id: 'glow', label: 'Glow', hint: 'A soft glow around the words.', parts: [{ path: 'typographyV1.glow', off: 0, on: 60 }] },
    { id: 'extrude', label: '3D depth', hint: 'Letters get a solid extruded side.', parts: [{ path: 'typographyV1.extrude', off: 0, on: 70 }] },
    { id: 'camera', label: 'Camera drift', hint: 'The camera floats gently around the words.', parts: [{ path: 'typographyV1.camera', off: 0, on: 60 }] },
  ],
  effectSettings: {
    intensity: [{ kind: 'slider', path: 'typographyV1.intensity', label: 'Amount', min: 0, max: 200, unit: '%' }],
    glow: [{ kind: 'slider', path: 'typographyV1.glow', label: 'Amount', min: 0, max: 100, unit: '%' }],
    extrude: [{ kind: 'slider', path: 'typographyV1.extrude', label: 'Depth', min: 0, max: 100, unit: '%' }],
    camera: [{ kind: 'slider', path: 'typographyV1.camera', label: 'Amount', min: 0, max: 100, unit: '%' }],
  },
  draw: drawTypographyV1,
};
