/**
 * typography v5: Dark grey-to-black radial background (later teal / cyan graded sections), soft glow / bloom. White serif caps with real 3D extrusion (thick depth, bevelled feel) rotating in 3D, letters arriving staggered. Outlined glowing stars and triangles behind the words, heart and snowflake particles, bokeh, a light-streak / lens-flash transition, one cyan accent word. (No watermark.)
 *
 * Reference: files/uploads/1000033639-65251e0effb2.mp4 (1024x576, 30 fps, 12.5 s).
 * Font: Playfair Display Bold (high-contrast serif caps).
 *
 * MODULE CONTRACT (docs/TYPOGRAPHY.md): this file is the WHOLE style. The shared wiring
 * (typographyRenderer.ts, presets, Style tab, export) only reads `TYPOGRAPHY_V5` at the bottom.
 *   - `drawTypographyV5(frame)` paints the whole frame (background included) from
 *     `TypographyFrame<TypographyV5Settings>`: ctx, width, height, timeSec (lyric clock), durationSec,
 *     lyrics / words (display lyrics, already censored), settings (normalised), seed, colors (the
 *     chosen combo), style, exporting, backdrop. It must be a pure function of those values (no state
 *     that depends on frame order), so the preview and the export draw the same frame.
 *   - Settings live in ONE nested field, `style.typographyV5`: add keys to `TypographyV5Settings`,
 *     give each a default in `TYPOGRAPHY_V5_DEFAULTS` (and a range / choices in SPEC), and a control in
 *     src/components/typography/TypographyV5Panel.tsx (settingsCoverage.test.ts checks both).
 *   - Builders of this style edit only this file, TypographyV5Panel.tsx and typographyV5.test.ts.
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

export const TYPOGRAPHY_V5_VERSION = 1;

export interface TypographyV5Settings {
  /** Settings version (internal). */
  v: number;
  /** Colour combo id (TYPOGRAPHY_V5_COMBOS). */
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

export const TYPOGRAPHY_V5_COMBOS: TypoCombo[] = [
  { id: 'midnight', label: 'Midnight', bg: '#0D0D0F', text: '#FFFFFF', accent: '#36E0FF' },
  { id: 'teal', label: 'Teal', bg: '#031A1F', text: '#EAFFFF', accent: '#36E0FF' },
  { id: 'ember', label: 'Ember', bg: '#120806', text: '#FFF4E8', accent: '#FFB347' },
];

export const TYPOGRAPHY_V5_DEFAULTS: TypographyV5Settings = {
  v: TYPOGRAPHY_V5_VERSION,
  combo: 'midnight',
  intensity: 100,
  seed: 39595,
  glow: 55,
  extrude: 70,
  camera: 50,
};

const SPEC: TypoSpec<TypographyV5Settings> = {
  intensity: [0, 200],
  seed: [0, 2147483647],
  glow: [0, 100],
  extrude: [0, 100],
  camera: [0, 100],
};

/** Normalised settings of a style (every key present and in range). */
export function typographyV5Settings(style: Pick<LyricStyleConfig, 'typographyV5'> | null | undefined): TypographyV5Settings {
  return normaliseSettings(style?.typographyV5, TYPOGRAPHY_V5_DEFAULTS, SPEC, TYPOGRAPHY_V5_COMBOS);
}

/** The lyric face (registered in src/index.css and scripts/style-frames/render.ts). */
export const TYPOGRAPHY_V5_FONT: TypoFont = { family: 'Playfair Display', weight: 700 };
export const TYPOGRAPHY_V5_FONT_LOADS: readonly string[] = ['700 64px "Playfair Display"'];

/** Paint one frame of typography v5. */
export function drawTypographyV5(f: TypographyFrame<TypographyV5Settings>): void {
  const s = f.settings;
  drawPlaceholderScene(f, { font: TYPOGRAPHY_V5_FONT, upper: true, size: 1.0, glow: (s.glow / 100) * 0.8, extrude: (s.extrude / 100) * 0.32, drift: s.camera / 100 });
}

export const TYPOGRAPHY_V5: TypographyStyleModule<TypographyV5Settings> = {
  id: 'typography-v5',
  field: 'typographyV5',
  label: 'typography v5',
  defaults: TYPOGRAPHY_V5_DEFAULTS,
  combos: TYPOGRAPHY_V5_COMBOS,
  settings: typographyV5Settings,
  fontLoads: TYPOGRAPHY_V5_FONT_LOADS,
  effects: [
    { id: 'intensity', label: 'Motion', hint: 'How far words fly, turn and drift.', parts: [{ path: 'typographyV5.intensity', off: 0, on: 100 }] },
    { id: 'glow', label: 'Glow', hint: 'A soft glow around the words.', parts: [{ path: 'typographyV5.glow', off: 0, on: 60 }] },
    { id: 'extrude', label: '3D depth', hint: 'Letters get a solid extruded side.', parts: [{ path: 'typographyV5.extrude', off: 0, on: 70 }] },
    { id: 'camera', label: 'Camera drift', hint: 'The camera floats gently around the words.', parts: [{ path: 'typographyV5.camera', off: 0, on: 60 }] },
  ],
  effectSettings: {
    intensity: [{ kind: 'slider', path: 'typographyV5.intensity', label: 'Amount', min: 0, max: 200, unit: '%' }],
    glow: [{ kind: 'slider', path: 'typographyV5.glow', label: 'Amount', min: 0, max: 100, unit: '%' }],
    extrude: [{ kind: 'slider', path: 'typographyV5.extrude', label: 'Depth', min: 0, max: 100, unit: '%' }],
    camera: [{ kind: 'slider', path: 'typographyV5.camera', label: 'Amount', min: 0, max: 100, unit: '%' }],
  },
  draw: drawTypographyV5,
};
