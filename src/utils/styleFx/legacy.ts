/**
 * Effect pickers for the styles whose controls used to sit loose in the Style tab (2026-12-27, the
 * user: "I don't want it scattered, I want it organized"): Primo v1 (editorial), Primo v2
 * (kinetic-flip), Narrow Box (boxed-narrow), ilham v1, ilham v1 glow, ilham v2, riri v1 and riri v2.
 * See types.ts for the adapter shape.
 *
 * The classic and ilham styles keep their settings in top-level style keys (auto-invert, flash, bottom
 * symbol, motion blur) and in `style.ilhamFx`, so these adapters use `field: null` and read a flat
 * object: the top-level keys with their defaults, `ilhamFx` (normalised), and the ilhamFx values copied
 * flat so a control can show them. A control or switch on an ilhamFx value writes the whole normalised
 * `ilhamFx` object back, exactly as the old sliders did (no settings migration).
 */
import type { LyricAnimationStyle, LyricStyleConfig, RiriSettings } from '../../types/studio';
import { ilhamFxSettings, type IlhamFxSettings } from '../ilhamFx';
import { RIRI_MEASURED_RPM, ririSettings } from '../ririStyle';
import { rowKit, type FxCtl, type FxRow, type FxSettings, type StyleFxAdapter } from './types';
import { hasLyricIntro, lyricIntroSettings, LYRIC_INTRO_PICK_OPTIONS, RIRI4_INTRO_PICK_OPTIONS, RIRI4_OUTRO_OPTIONS, type LyricIntroSettings } from '../lyricIntro';
import { VIBEY_SYMBOLS } from '../vibeySymbols';
import { SIZE_ALT_CTLS, SIZE_ALT_HINT, SIZE_ALT_NOTE, sizeAltSettings, sizeAltWith, type SizeAltCtl, type SizeAltSettings } from '../sizeAlternator';
import {
  ML_APPLY_LABELS,
  ML_ENTRIES,
  ML_ENTRY_LABELS,
  ML_EXITS,
  ML_EXIT_LABELS,
  ML_MATERIALS,
  ML_MATERIAL_LABELS,
  ML_PATTERNS,
  ML_PATTERN_LABELS,
  MOVING_LINE_RANGES,
  sanitizeMovingLine,
  type MovingLineSettings,
} from '../movingLineFx';
import { EDFX_RANGES, editorialFxSettings, type EditorialFxSettings } from '../editorialFx';
import { FONT_OPTIONS } from '../../data/presets';
import { VBARS_CTLS, WORD_EXPLODE_CTLS, wordFxCtlValue, wordFxPreview, wordFxSettings, wordFxToggle, wordFxWith, type WordFxCtl, type WordFxSettings } from '../wordFx';
import { FRACTAL_WARP_V2_DEFAULTS, fractalWarpV2Settings, type FractalWarpV2Settings } from '../fractalWarpV2';

// ---- shared: top-level flash ---------------------------------------------------------------------------

/** The black strobe flash (top-level keys; the old Flash switch wrote the strobe pattern both ways). */
function flashRow<S extends FxSettings>(): FxRow<S> {
  return {
    id: 'flash',
    label: 'Flash',
    hint: 'Black strobe flashes on the beat.',
    on: (s) => Boolean(s.blackFlashEnabled),
    set: (_s, on) => ({ blackFlashEnabled: on, blackFlashPattern: 'strobe' }) as unknown as Partial<S>,
    main: [
      { t: 'slider', key: 'blackFlashIntensity', label: 'Flash intensity', min: 0, max: 100, unit: '%' },
      { t: 'slider', key: 'blackFlashSpeed', label: 'Flash speed', min: 10, max: 100, unit: '%' },
    ],
  };
}

const flashKeys = (style: LyricStyleConfig) => ({
  blackFlashEnabled: Boolean(style.blackFlashEnabled),
  blackFlashPattern: style.blackFlashPattern ?? 'strobe',
  blackFlashIntensity: style.blackFlashIntensity ?? 72,
  blackFlashSpeed: style.blackFlashSpeed ?? 65,
});

// ---- classic: editorial, kinetic-flip, boxed-narrow ------------------------------------------------------

export type ClassicFx = ReturnType<typeof classicFxSettings>;

export function classicFxSettings(style: LyricStyleConfig) {
  const fw2 = fractalWarpV2Settings(style);
  return {
    autoInvertEnabled: style.autoInvertEnabled !== false,
    invertMode: style.invertMode ?? 'word',
    ...flashKeys(style),
    bottomSymbol: style.bottomSymbol ?? 'star',
    symbolSize: style.symbolSize ?? 30,
    symbolSpin: style.symbolSpin !== false,
    symbolBeatBounce: style.symbolBeatBounce !== false,
    symbolMirrorOnSteps: style.symbolMirrorOnSteps !== false,
    boxedNarrowMotionBlurEnabled: Boolean(style.boxedNarrowMotionBlurEnabled),
    boxedNarrowMotionBlur: style.boxedNarrowMotionBlur ?? 42,
    boxedNarrowMotionBlurBlend: style.boxedNarrowMotionBlurBlend ?? 55,
    boxedNarrowMotionBlurDirection: style.boxedNarrowMotionBlurDirection ?? 'backward',
    boxedNarrowMotionBlurSamples: style.boxedNarrowMotionBlurSamples ?? 4,
    ...introFlat(lyricIntroSettings(style.lyricIntro)),
    ...wordFxFlat(wordFxSettings(style.wordFx)),
    ...sizeAltFlat(sizeAltSettings(style.sizeAlt)),
    ...movingLineFlat(sanitizeMovingLine(style.movingLine)),
    ...edFxFlat(editorialFxSettings(style.editorialFx, style.animationStyle)),
    // riri v4: fractal warp (top-level style keys, drawn on the whole frame by fractalWarp.ts)
    fractalWarpEnabled: Boolean(style.fractalWarpEnabled),
    fractalWarpMagnitude: style.fractalWarpMagnitude ?? 24,
    fractalWarpDetail: style.fractalWarpDetail ?? 100,
    fractalWarpParallaxY: style.fractalWarpParallaxY ?? 22,
    fractalWarpParallaxYSpeed: style.fractalWarpParallaxYSpeed ?? 100,
    fractalWarpOctaves: style.fractalWarpOctaves ?? 3,
    // riri v4: fractal warp v2 (nested style.fractalWarpV2 object, drawn by fractalWarpV2.ts) + flat copies for its controls
    fractalWarpV2: fw2,
    fw2_magnitude: fw2.magnitude,
    fw2_detail: fw2.detail,
    fw2_parallaxX: fw2.parallaxX,
    fw2_parallaxY: fw2.parallaxY,
    fw2_parallaxYSpeed: fw2.parallaxYSpeed,
    fw2_lacunarity: fw2.lacunarity,
    fw2_octaves: fw2.octaves,
  };
}

// ---- Moving line (Primo v2; style.movingLine, movingLineFx.ts - the same effect as ourplaylist v2's) -----

const ML_FIELDS = ['material', 'pattern', 'apply', 'thickness', 'length', 'speed', 'glow', 'colors', 'color', 'timing', 'every', 'layer', 'entry', 'exit', 'smoothness', 'opacity', 'seed', 'quality'] as const;
type MlField = (typeof ML_FIELDS)[number];
const mlKey = (f: MlField) => `ml_${f}`;

/** style.movingLine (normalised), with every control's value copied flat so the controls can show it. */
function movingLineFlat(ml: MovingLineSettings) {
  const flat: Record<string, unknown> = {};
  for (const f of ML_FIELDS) flat[mlKey(f)] = ml[f];
  return { movingLine: ml, ...flat };
}

/** A control on one Moving line setting writes the whole normalised `movingLine` object back. */
function mlWrite<S extends { movingLine: MovingLineSettings }>(field: MlField) {
  return ((v: never, s: S) => ({ movingLine: sanitizeMovingLine({ ...s.movingLine, [field]: v }) })) as never;
}

/**
 * "Moving line" (2026-12-29, the user: "add the moving lines to primo v2"): ourplaylist v2's Moving line,
 * drawn by the same code (movingLineFx.ts / movingLineGl.ts: one smooth ribbon crossing the video in a
 * new pattern each pass, per-video seed, preview = export), with 'Show line on' = Normal words / Big
 * words / Both (default Both): a pass only starts on a verse row or on a big-word screen.
 */
function movingLineRow<S extends ClassicFx>(): FxRow<S> {
  const R = MOVING_LINE_RANGES;
  const w = (f: MlField) => mlWrite<S>(f);
  const sl = (f: MlField, label: string, min: number, max: number, step: number, unit = '', digits?: number, when?: (s: S) => boolean): FxCtl<S> => ({ t: 'slider', key: mlKey(f), label, min, max, step, unit, digits, write: w(f), when });
  return {
    id: 'movingLine',
    label: 'Moving line',
    hint: "One smooth line (glow, forcefield, fluid or plain) crossing the video in a new pattern each pass, like ourplaylist v2's. Show it on normal words, big words, or both.",
    on: (s) => s.movingLine.on,
    set: (s, on) => ({ movingLine: sanitizeMovingLine({ ...s.movingLine, on }) }) as unknown as Partial<S>,
    preview: (s) => ({ movingLine: sanitizeMovingLine({ ...s.movingLine, on: true, apply: 'both', timing: 'interval', every: Math.min(s.movingLine.every, 4) }) }) as unknown as Partial<S>,
    main: [
      {
        t: 'seg',
        key: mlKey('apply'),
        label: 'Show line on',
        options: (['normal', 'big', 'both'] as const).map((x): [string, string] => [x, ML_APPLY_LABELS[x]]),
        write: w('apply'),
      },
      { t: 'select', key: mlKey('material'), label: 'Line material', options: ML_MATERIALS.map((m): [string, string] => [m, ML_MATERIAL_LABELS[m]]), write: w('material') },
      { t: 'select', key: mlKey('pattern'), label: 'Line pattern', options: (['random', ...ML_PATTERNS] as const).map((x): [string, string] => [x, x === 'random' ? 'Random' : ML_PATTERN_LABELS[x]]), write: w('pattern') },
      sl('thickness', 'Line thickness', R.thickness[0], R.thickness[1], 0.5, ' px', 1),
      sl('length', 'Line length', R.length[0], R.length[1], 0.05, '', 2),
      sl('speed', 'Line speed', R.speed[0], R.speed[1], 0.05, '', 2),
      sl('glow', 'Line glow', R.glow[0], R.glow[1], 0.05, '', 2, (s) => s.movingLine.material !== 'plain'),
      {
        t: 'seg',
        key: mlKey('colors'),
        label: 'Line colour',
        options: [
          ['match', 'Match invert colours'],
          ['custom', 'Custom colours'],
          ['customInvert', 'Custom, inverted with screen'],
        ],
        write: w('colors'),
      },
      { t: 'color', key: mlKey('color'), label: 'Custom line colour', write: w('color'), when: (s) => s.movingLine.colors !== 'match' },
      {
        t: 'seg',
        key: mlKey('timing'),
        label: 'A new line',
        options: [
          ['interval', 'Every few seconds'],
          ['line', 'Each lyric line'],
        ],
        write: w('timing'),
      },
      sl('every', 'Every', R.every[0], R.every[1], 0.5, ' s', 1, (s) => s.movingLine.timing === 'interval'),
    ],
    more: [
      {
        t: 'seg',
        key: mlKey('layer'),
        label: 'Line layer',
        options: [
          ['over', 'Over everything'],
          ['behind', 'Behind lyrics'],
        ],
        write: w('layer'),
      },
      { t: 'select', key: mlKey('entry'), label: 'Comes on by', options: ML_ENTRIES.map((x): [string, string] => [x, ML_ENTRY_LABELS[x]]), write: w('entry') },
      { t: 'select', key: mlKey('exit'), label: 'Leaves by', options: ML_EXITS.map((x): [string, string] => [x, ML_EXIT_LABELS[x]]), write: w('exit') },
      sl('smoothness', 'Smoothness', 0, 1, 0.05, '', 2),
      sl('opacity', 'Line opacity', 0, 100, 1, '%'),
      sl('seed', 'Shuffle line patterns', 0, 999, 1),
      {
        t: 'seg',
        key: mlKey('quality'),
        label: 'Line preview quality',
        options: [
          ['low', 'Low (fast)'],
          ['medium', 'Medium'],
          ['high', 'High'],
        ],
        write: w('quality'),
      },
      { t: 'note', text: 'Only one line is on screen at a time; each video gets its own patterns and directions from the song (Shuffle picks a new set). A pass that starts on the chosen words always finishes. Preview = export.' },
    ],
  };
}

// ---- Text size alternator (Primo v2; style.sizeAlt, sizeAlternator.ts) ---------------------------------

const saKey = (c: SizeAltCtl) => `sa_${c.field}`;

/** style.sizeAlt (normalised), with every control's value copied flat so the controls can show it. */
function sizeAltFlat(sa: SizeAltSettings) {
  const flat: Record<string, unknown> = {};
  for (const c of SIZE_ALT_CTLS) flat[saKey(c)] = sa[c.field];
  return { sizeAlt: sa, ...flat };
}

/** A size alternator control as an effect-picker control (writes the whole normalised style.sizeAlt back). */
function sizeAltCtl<S extends ClassicFx>(c: SizeAltCtl): FxCtl<S> {
  const write = ((v: never, s: S) => ({ sizeAlt: sizeAltWith(s.sizeAlt, c.field, v) })) as never;
  const base = { key: saKey(c), label: c.label, write };
  if (c.t === 'slider') return { ...base, t: 'slider', min: c.min ?? 0, max: c.max ?? 100, step: c.step, unit: c.unit, digits: c.digits };
  return { ...base, t: 'seg', options: c.options ?? [] };
}

function sizeAltRow<S extends ClassicFx>(): FxRow<S> {
  return {
    id: 'sizeAlt',
    label: 'Text size alternator',
    hint: SIZE_ALT_HINT,
    on: (s) => s.sizeAlt.on,
    set: (s, on) => ({ sizeAlt: sizeAltSettings({ ...s.sizeAlt, on }) }) as unknown as Partial<S>,
    preview: (s) => ({ sizeAlt: sizeAltSettings({ ...s.sizeAlt, on: true }) }) as unknown as Partial<S>,
    main: SIZE_ALT_CTLS.filter((c) => !c.adv).map((c) => sizeAltCtl<S>(c)),
    more: [...SIZE_ALT_CTLS.filter((c) => c.adv).map((c) => sizeAltCtl<S>(c)), { t: 'note', text: SIZE_ALT_NOTE }],
  };
}

// ---- Word explode + Closing bars (Primo v2; style.wordFx, wordFx.ts) ------------------------------------

const wxKey = (c: WordFxCtl) => `wx_${c.group}_${c.field}`;

/** style.wordFx (normalised), with every control's value copied flat so the controls can show it. */
function wordFxFlat(fx: WordFxSettings) {
  const flat: Record<string, unknown> = {};
  for (const c of [...WORD_EXPLODE_CTLS, ...VBARS_CTLS]) flat[wxKey(c)] = wordFxCtlValue(fx, c);
  return { wordFx: fx, ...flat };
}

/** A shared word-fx control as an effect-picker control (writes the whole normalised style.wordFx back). */
function wordFxCtl<S extends ClassicFx>(c: WordFxCtl): FxCtl<S> {
  const write = ((v: never, s: S) => ({ wordFx: wordFxWith(s.wordFx, c, v) })) as never;
  const when = c.when ? (s: S) => c.when!(s.wordFx) : undefined;
  const base = { key: wxKey(c), label: c.label, write, when };
  if (c.t === 'slider') return { ...base, t: 'slider', min: c.min ?? 0, max: c.max ?? 100, step: c.step, unit: c.unit, digits: c.digits };
  if (c.t === 'seg') return { ...base, t: 'seg', options: c.options ?? [] };
  if (c.t === 'color') return { ...base, t: 'color' };
  return { ...base, t: 'toggle' };
}

function wordFxRow<S extends ClassicFx>(part: 'explode' | 'bars'): FxRow<S> {
  const ctls = part === 'explode' ? WORD_EXPLODE_CTLS : VBARS_CTLS;
  return {
    id: part === 'explode' ? 'wordExplode' : 'vbars',
    label: part === 'explode' ? 'Word explode' : 'Closing bars',
    hint:
      part === 'explode'
        ? 'The letters of normal words fly apart to random spots as the line leaves (or burst out on a word ring); every other line by default, never big words or symbols.'
        : 'One bar at the top and one at the bottom (or left and right) slide in on every other line (or every N lines) and smoothly close, open, close and open round the words in a varied rhythm; colours invert inside the bars.',
    on: (s) => s.wordFx[part].on,
    set: (s, on) => ({ wordFx: wordFxToggle(s.wordFx, part, on) }) as unknown as Partial<S>,
    preview: (s) => ({ wordFx: wordFxPreview(s.wordFx, part) }) as unknown as Partial<S>,
    main: ctls.filter((c) => !c.adv).map((c) => wordFxCtl<S>(c)),
    more: [...ctls.filter((c) => c.adv).map((c) => wordFxCtl<S>(c)), { t: 'note', text: 'Symbols come back when both Word explode and Closing bars are off, or when "Hide symbols while these effects are on" is off. Preview = export.' }],
  };
}


// ---- Primo v1 / riri v4 effects (style.editorialFx, editorialFx.ts) --------------------------------------

const ED_FIELDS = ['fadeIn', 'fadeInSec', 'fadeFrom', 'fadeOutSec', 'fill', 'fillMode', 'fillSec', 'ghost', 'ghostWidth', 'sweep', 'sweepStrength', 'sweepWidth', 'sweepSec', 'emboss', 'sheen', 'fontA', 'fontB', 'fontSwitch', 'capFirst', 'symbol3d', 'symbolOutline', 'symbolY', 'float'] as const;
type EdField = (typeof ED_FIELDS)[number];
const edKey = (f: EdField) => `ed_${f}`;

/** style.editorialFx (normalised for the style), with every value copied flat so the controls can show it. */
function edFxFlat(fx: EditorialFxSettings) {
  const flat: Record<string, unknown> = {};
  for (const f of ED_FIELDS) flat[edKey(f)] = fx[f];
  return { editorialFx: fx, ...flat };
}

/** A control on one editorialFx value writes the whole object back (normalised). */
function edWrite<S extends { editorialFx: EditorialFxSettings }>(field: EdField) {
  return ((v: never, s: S) => ({ editorialFx: editorialFxSettings({ ...s.editorialFx, [field]: v }, undefined) })) as never;
}
const edPatch = (fx: EditorialFxSettings, patch: Partial<EditorialFxSettings>) => ({ editorialFx: editorialFxSettings({ ...fx, ...patch }) });

const ED_FONT_OPTS: Array<[string, string]> = [['', "The style's font"], ...FONT_OPTIONS.map((f): [string, string] => [f.value, f.label])];

/** The Primo v1 / riri v4 effect rows (both styles get all of them; their defaults differ). */
function editorialRows<S extends ClassicFx>(): FxRow<S>[] {
  const R = EDFX_RANGES;
  const w = (f: EdField) => edWrite<S>(f);
  const sl = (f: EdField, label: string, unit = '', digits?: number, when?: (s: S) => boolean): FxCtl<S> => {
    const r = R[f as keyof typeof R] as readonly [number, number, number];
    return { t: 'slider', key: edKey(f), label, min: r[0], max: r[1], step: r[2], unit, digits, write: w(f), when };
  };
  const on = <K extends EdField>(f: K, v: EditorialFxSettings[K]) => (s: S, x: boolean) => edPatch(s.editorialFx, { [f]: x ? v : (EMPTY_ED[f] as EditorialFxSettings[K]) } as Partial<EditorialFxSettings>) as unknown as Partial<S>;
  return [
    {
      id: 'edFade',
      label: 'Words fade in',
      hint: 'Each word fades in as it is sung, and the line fades out before the next one (Primo v1 reference).',
      on: (s) => s.editorialFx.fadeIn,
      set: on('fadeIn', true),
      main: [sl('fadeInSec', 'Fade-in time', ' s', 2), sl('fadeFrom', 'Starts at', '%'), sl('fadeOutSec', 'Line fade-out', ' s', 2)],
    },
    {
      id: 'edFill',
      label: 'Words fill in',
      hint: 'The whole line shows as an outline and each word fills in as it is sung (riri v4 reference).',
      on: (s) => s.editorialFx.fill,
      set: on('fill', true),
      main: [
        { t: 'seg', key: edKey('fillMode'), label: 'Fill', options: [['fade', 'Fade in'], ['wipe', 'Wipe from the left']], write: w('fillMode') },
        sl('fillSec', 'Fill time', ' s', 2),
        sl('ghost', 'Outline strength', '%'),
      ],
      more: [sl('ghostWidth', 'Outline thickness', '%'), sl('fadeOutSec', 'Fade the line out', ' s', 2)],
    },
    {
      id: 'edSweep',
      label: 'Light sweep',
      hint: 'A narrow white glint sweeps across each word as it lands, across the whole line, or both.',
      on: (s) => s.editorialFx.sweep !== 'off',
      set: (s, x) => edPatch(s.editorialFx, { sweep: x ? (s.editorialFx.sweep === 'off' ? 'both' : s.editorialFx.sweep) : 'off' }) as unknown as Partial<S>,
      main: [
        { t: 'seg', key: edKey('sweep'), label: 'Sweep across', options: [['read', 'Word by word, in order'], ['word', 'Each word'], ['line', 'The line'], ['both', 'Both']], write: w('sweep') },
        sl('sweepStrength', 'Glint strength', '%'),
        sl('sweepSec', 'Glint time', ' s', 2),
      ],
      more: [sl('sweepWidth', 'Glint width', '%'), sl('sheen', 'Top-to-bottom sheen', '%')],
    },
    {
      id: 'edEmboss',
      label: 'Embossed shadow',
      hint: 'A soft drop shadow down and to the right of every letter, for the raised riri v4 look.',
      on: (s) => s.editorialFx.emboss > 0,
      set: (s, x) => edPatch(s.editorialFx, { emboss: x ? (s.editorialFx.emboss > 0 ? s.editorialFx.emboss : 60) : 0 }) as unknown as Partial<S>,
      main: [sl('emboss', 'Depth', '%')],
    },
    {
      id: 'edFloat',
      label: 'Text float',
      hint: 'The whole block of text rocks gently back and forth on a diagonal, about one and a half times a second.',
      on: (s) => s.editorialFx.float > 0,
      set: (s, x) => edPatch(s.editorialFx, { float: x ? (s.editorialFx.float > 0 ? s.editorialFx.float : 50) : 0 }) as unknown as Partial<S>,
      main: [sl('float', 'Strength', '%')],
    },
    {
      id: 'edFonts',
      label: 'Font switch on invert',
      hint: 'Every time the colours invert the font changes, e.g. Berkshire Swash -> Mickten -> Berkshire Swash.',
      on: (s) => s.editorialFx.fontSwitch,
      set: on('fontSwitch', true),
      main: [
        { t: 'select', key: edKey('fontA'), label: 'Font A', options: ED_FONT_OPTS, write: w('fontA') },
        { t: 'select', key: edKey('fontB'), label: 'Font B (inverted lines)', options: ED_FONT_OPTS, write: w('fontB') },
      ],
    },
    {
      id: 'edCaps',
      label: 'Capital first word',
      hint: 'The letter case of the lines: first word of each line, every word, or all lowercase (riri v4: all lowercase on the Berkshire Swash lines, every word capitalised on the Mickten lines).',
      on: (s) => s.editorialFx.capFirst !== 'off',
      set: (s, x) => edPatch(s.editorialFx, { capFirst: x ? (s.editorialFx.capFirst === 'off' ? 'line' : s.editorialFx.capFirst) : 'off' }) as unknown as Partial<S>,
      main: [{ t: 'seg', key: edKey('capFirst'), label: 'Capital', options: [['line', 'First word of each line'], ['every', 'Every word'], ['lower', 'All lowercase']], write: w('capFirst') }],
    },
    {
      id: 'edSymbol3d',
      label: 'Symbol 3D turn',
      hint: 'The bottom symbol turns round in 3D instead of spinning flat, drawn as an outline at the bottom middle.',
      on: (s) => s.editorialFx.symbol3d,
      set: on('symbol3d', true),
      main: [{ t: 'toggle', key: edKey('symbolOutline'), label: 'Outline symbol', write: w('symbolOutline') }, sl('symbolY', 'Symbol height on screen', '%', 1)],
    },
  ];
}

/**
 * Fractal warp for riri v4 (2026-12-29, the user: "also add fractual warp for riri v4"): the whole frame
 * bends and sways gently as in 1000039829, the letters flexing and the planet swaying with them. Top-level
 * style keys (fractalWarpEnabled / Magnitude / Detail / ParallaxY / ParallaxYSpeed / Octaves), drawn on the
 * whole frame by fractalWarp.ts, preview = export.
 */
/** riri v4 warp strength when the switch is turned on with the slider at 0 (the reference's own, 1000039829). */
const RIRI4_WARP_STRENGTH = 9;
function fractalWarpRow<S extends ClassicFx>(): FxRow<S> {
  return {
    id: 'edWarp',
    label: 'Fractal warp',
    hint: 'A gentle, continuous warp over the whole video: the letters bend and flex, the planet sways, like the riri v4 reference.',
    on: (s) => Boolean(s.fractalWarpEnabled) && s.fractalWarpMagnitude > 0,
    set: (s, x) =>
      ({
        fractalWarpEnabled: x,
        ...(x && !(s.fractalWarpMagnitude > 0) ? { fractalWarpMagnitude: RIRI4_WARP_STRENGTH } : {}),
      }) as unknown as Partial<S>,
    preview: (s) =>
      ({ fractalWarpEnabled: true, fractalWarpMagnitude: s.fractalWarpMagnitude > 0 ? s.fractalWarpMagnitude : RIRI4_WARP_STRENGTH }) as unknown as Partial<S>,
    main: [
      { t: 'slider', key: 'fractalWarpMagnitude', label: 'Warp strength', min: 0, max: 100, step: 1 },
      { t: 'slider', key: 'fractalWarpDetail', label: 'Warp detail', min: 10, max: 400, step: 5 },
    ],
    more: [
      { t: 'slider', key: 'fractalWarpParallaxY', label: 'Warp flow', min: 0, max: 200, step: 1 },
      { t: 'slider', key: 'fractalWarpParallaxYSpeed', label: 'Flow speed', min: 0, max: 300, step: 5, unit: '%' },
      { t: 'slider', key: 'fractalWarpOctaves', label: 'Warp octaves', min: 1, max: 9, step: 1 },
      { t: 'note', text: 'Strength = how far the picture bends; detail = size of the bends (higher = smaller, finer waves); flow / speed = how far and how fast the warp drifts. Preview = export.' },
    ],
  };
}

/** riri v4 fractal warp v2 strength when switched on with Magnitude at 0. */
const RIRI4_WARP_V2_STRENGTH = 20;
/**
 * Fractal warp v2 for riri v4 (the smoother Alight Motion–style Simplex fBm warp): settings live in the
 * nested style.fractalWarpV2 object; every control writes that whole object back.
 */
function fractalWarpV2Row<S extends ClassicFx>(): FxRow<S> {
  const w = (field: keyof FractalWarpV2Settings) =>
    (v: never, s: S) =>
      ({ fractalWarpV2: { ...s.fractalWarpV2, [field]: typeof v === 'number' ? Math.round(v * 100) / 100 : v } }) as unknown as Partial<S>;
  const enabledPatch = (s: S, on: boolean) => {
    const cur = s.fractalWarpV2 ?? FRACTAL_WARP_V2_DEFAULTS;
    return {
      fractalWarpV2: {
        ...cur,
        enabled: on,
        ...(on && Math.abs(cur.magnitude ?? 0) < 0.5 ? { magnitude: RIRI4_WARP_V2_STRENGTH } : {}),
      },
    } as unknown as Partial<S>;
  };
  return {
    id: 'fractalWarpV2',
    label: 'Fractal warp v2',
    hint: 'The smoother, more organic fractal ripple: real Simplex noise stacked in octaves, flowing like water.',
    on: (s) => Boolean(s.fractalWarpV2?.enabled) && Math.abs(s.fractalWarpV2?.magnitude ?? 0) > 0.001,
    set: (s, x) => enabledPatch(s, x),
    preview: (s) => enabledPatch(s, true),
    main: [
      { t: 'slider', key: 'fw2_magnitude', label: 'Warp v2 strength', min: -100, max: 100, step: 1, write: w('magnitude') },
      { t: 'slider', key: 'fw2_detail', label: 'Warp v2 detail', min: 10, max: 400, step: 5, write: w('detail') },
    ],
    more: [
      { t: 'slider', key: 'fw2_parallaxX', label: 'Warp v2 flow X', min: -200, max: 200, step: 1, write: w('parallaxX') },
      { t: 'slider', key: 'fw2_parallaxY', label: 'Warp v2 flow Y', min: -200, max: 200, step: 1, write: w('parallaxY') },
      { t: 'slider', key: 'fw2_parallaxYSpeed', label: 'Warp v2 flow speed', min: 0, max: 300, step: 5, unit: '%', write: w('parallaxYSpeed') },
      { t: 'slider', key: 'fw2_lacunarity', label: 'Warp v2 lacunarity', min: 100, max: 400, step: 5, write: w('lacunarity') },
      { t: 'slider', key: 'fw2_octaves', label: 'Warp v2 octaves', min: 1, max: 6, step: 1, write: w('octaves') },
      { t: 'note', text: 'Fractal warp v2: strength can be negative (it pushes the ripple the other way); detail sets the size of the bends; flow X/Y and speed set how the pattern drifts over time; lacunarity is the gap between octaves; octaves 1–6 stack finer waves. Preview = export.' },
    ],
  };
}
/** The 'off' value of each switchable editorialFx field. */
const EMPTY_ED: Partial<Record<EdField, unknown>> = { fadeIn: false, fill: false, fontSwitch: false, symbol3d: false };

/** The lyric intro's settings (style.lyricIntro), copied flat so the controls can show them. */
function introFlat(li: LyricIntroSettings) {
  return {
    lyricIntro: li,
    introEnabled: li.enabled,
    introPick: li.pick,
    introSymbol: li.symbol,
    introDurationMode: li.durationMode,
    introSeconds: li.seconds,
    introMinSec: li.minSec,
    introMaxSec: li.maxSec,
    introSpeed: li.speed,
    introIntensity: li.intensity,
    introColour: li.colour,
    introCustomColor: li.customColor,
    introShowTitle: li.showTitle,
    introShowArtist: li.showArtist,
    introSeed: li.seed,
    introOutro: li.outro,
    introOutroPick: li.outroPick,
    introOutroSec: li.outroSec,
  };
}

/** A control on one lyric-intro setting writes the whole normalised `lyricIntro` object back. */
function introWrite<S extends { lyricIntro: LyricIntroSettings }>(field: keyof LyricIntroSettings) {
  return (v: never, s: S) => ({ lyricIntro: lyricIntroSettings({ ...s.lyricIntro, [field]: v }) }) as unknown as Partial<S>;
}

export const INTRO_SYMBOL_OPTIONS: Array<[string, string]> = [
  ['auto', "The intro's own"],
  ['bottom', 'Same as bottom symbol'],
  ['sparkleRef', 'Sparkle (reference)'],
  ...VIBEY_SYMBOLS.map((d): [string, string] => [d.id, d.label]),
];

/** "Intro before the lyrics" (shared lyric intro, lyricIntro.ts). */
function introRow<S extends ClassicFx>(): FxRow<S> {
  const w = (f: keyof LyricIntroSettings) => introWrite<S>(f);
  return {
    id: 'intro',
    label: 'Intro before the lyrics',
    hint: 'A symbol or title intro from the start of the video until the first lyric, ending on the background.',
    on: (s) => s.lyricIntro.enabled,
    set: (s, on) => ({ lyricIntro: { ...s.lyricIntro, enabled: on } }) as unknown as Partial<S>,
    main: [
      { t: 'select', key: 'introPick', label: 'Intro', options: LYRIC_INTRO_PICK_OPTIONS, write: w('pick') },
      { t: 'slider', key: 'introSeed', label: 'Random variation', min: 0, max: 99, step: 1, write: w('seed'), when: (s) => s.lyricIntro.pick === 'random' },
      { t: 'select', key: 'introSymbol', label: 'Symbol', options: INTRO_SYMBOL_OPTIONS, write: w('symbol') },
      {
        t: 'seg',
        key: 'introDurationMode',
        label: 'Length',
        options: [
          ['natural', 'As designed'],
          ['fit', 'Fill the gap'],
          ['fixed', 'Fixed'],
        ],
        write: w('durationMode'),
      },
      { t: 'slider', key: 'introSeconds', label: 'Seconds', min: 0.5, max: 12, step: 0.1, unit: ' s', digits: 1, write: w('seconds'), when: (s) => s.lyricIntro.durationMode === 'fixed' },
      { t: 'slider', key: 'introSpeed', label: 'Speed', min: 25, max: 300, step: 5, unit: '%', write: w('speed') },
      { t: 'slider', key: 'introIntensity', label: 'Intensity', min: 0, max: 200, step: 5, unit: '%', write: w('intensity') },
    ],
    more: [
      {
        t: 'seg',
        key: 'introColour',
        label: 'Starts on',
        options: [
          ['style', "Intro's own"],
          ['black', 'Black'],
          ['inverted', 'Text colour'],
          ['custom', 'Custom'],
        ],
        write: w('colour'),
      },
      { t: 'color', key: 'introCustomColor', label: 'Start colour', write: w('customColor'), when: (s) => s.lyricIntro.colour === 'custom' },
      { t: 'toggle', key: 'introShowTitle', label: 'Song title in word intros', write: w('showTitle') },
      { t: 'toggle', key: 'introShowArtist', label: 'Artist in word intros', write: w('showArtist') },
      { t: 'slider', key: 'introMinSec', label: 'Skip when the first lyric comes sooner than', min: 0.3, max: 5, step: 0.1, unit: ' s', digits: 1, write: w('minSec') },
      { t: 'slider', key: 'introMaxSec', label: 'Longest intro', min: 0.5, max: 15, step: 0.1, unit: ' s', digits: 1, write: w('maxSec') },
      { t: 'note', text: 'Plays in the export and while the preview plays. It uses the song title / artist from the project.' },
    ],
  };
}

/**
 * riri v4: "Intro & outro" (2026-12-29, the user: "add 12+ the best symbol video intro and outro for
 * riri v4"). The same settings as the shared intro row, plus the outro after the last lyric: the same
 * design as the intro, its own riri v4 design, or off, and how long it is. riri v4's Intro picker lists
 * its own 14 symbol intro & outro designs first.
 */
function riri4IntroOutroRow<S extends ClassicFx>(): FxRow<S> {
  const w = (f: keyof LyricIntroSettings) => introWrite<S>(f);
  return {
    id: 'intro',
    label: 'Intro & outro',
    hint: 'A symbol intro from the start of the video to the first lyric, and a symbol outro after the last lyric, both ending on the background.',
    on: (s) => s.lyricIntro.enabled,
    set: (s, on) => ({ lyricIntro: { ...s.lyricIntro, enabled: on } }) as unknown as Partial<S>,
    main: [
      { t: 'select', key: 'introPick', label: 'Intro', options: RIRI4_INTRO_PICK_OPTIONS, write: w('pick') },
      { t: 'slider', key: 'introSeed', label: 'Random variation', min: 0, max: 99, step: 1, write: w('seed'), when: (s) => s.lyricIntro.pick === 'random' },
      { t: 'select', key: 'introSymbol', label: 'Symbol', options: INTRO_SYMBOL_OPTIONS, write: w('symbol') },
      {
        t: 'seg',
        key: 'introDurationMode',
        label: 'Intro length',
        options: [
          ['natural', 'As designed'],
          ['fit', 'Fill the gap'],
          ['fixed', 'Fixed'],
        ],
        write: w('durationMode'),
      },
      { t: 'slider', key: 'introSeconds', label: 'Intro seconds', min: 0.5, max: 12, step: 0.1, unit: ' s', digits: 1, write: w('seconds'), when: (s) => s.lyricIntro.durationMode === 'fixed' },
      { t: 'slider', key: 'introSpeed', label: 'Speed', min: 25, max: 300, step: 5, unit: '%', write: w('speed') },
      { t: 'slider', key: 'introIntensity', label: 'Intensity', min: 0, max: 200, step: 5, unit: '%', write: w('intensity') },
      {
        t: 'seg',
        key: 'introOutro',
        label: 'Outro',
        options: [
          ['same', 'Same as the intro'],
          ['own', 'Its own design'],
          ['off', 'Off'],
        ],
        write: w('outro'),
      },
      { t: 'select', key: 'introOutroPick', label: 'Outro design', options: RIRI4_OUTRO_OPTIONS, write: w('outroPick'), when: (s) => s.lyricIntro.outro === 'own' },
      { t: 'slider', key: 'introOutroSec', label: 'Outro length', min: 0.6, max: 8, step: 0.1, unit: ' s', digits: 1, write: w('outroSec'), when: (s) => s.lyricIntro.outro !== 'off' },
    ],
    more: [
      {
        t: 'seg',
        key: 'introColour',
        label: 'Starts on',
        options: [
          ['style', "Intro's own"],
          ['black', 'Black'],
          ['inverted', 'Text colour'],
          ['custom', 'Custom'],
        ],
        write: w('colour'),
      },
      { t: 'color', key: 'introCustomColor', label: 'Start colour', write: w('customColor'), when: (s) => s.lyricIntro.colour === 'custom' },
      { t: 'toggle', key: 'introShowTitle', label: 'Song title in word intros', write: w('showTitle') },
      { t: 'toggle', key: 'introShowArtist', label: 'Artist in word intros', write: w('showArtist') },
      { t: 'slider', key: 'introMinSec', label: 'Skip when the first lyric comes sooner than', min: 0.3, max: 5, step: 0.1, unit: ' s', digits: 1, write: w('minSec') },
      { t: 'slider', key: 'introMaxSec', label: 'Longest intro', min: 0.5, max: 15, step: 0.1, unit: ' s', digits: 1, write: w('maxSec') },
      { t: 'note', text: 'The intro plays from the start to the first lyric; the outro plays after the last lyric, ends on the background and never overlaps the lyrics. Both play in the export and while the preview plays.' },
    ],
  };
}
function classicFx(styleId: LyricAnimationStyle): StyleFxAdapter<ClassicFx> {
  const { bool } = rowKit<ClassicFx>();
  const rows: FxRow<ClassicFx>[] = [
    bool('invert', 'Auto-invert colours', 'autoInvertEnabled', {
      hint: 'Text and background swap colours as the lyrics play.',
      main: [{ t: 'seg', key: 'invertMode', label: 'Invert', options: [['word', 'Per word'], ['line', 'Per line']] }],
    }),
    flashRow<ClassicFx>(),
    {
      id: 'symbol',
      label: 'Bottom symbol',
      hint: 'A small spinning symbol under the lyrics.',
      on: (s) => s.bottomSymbol !== 'none',
      set: (s, on) => ({ bottomSymbol: on ? (s.bottomSymbol === 'none' ? 'star' : s.bottomSymbol) : 'none' }),
      main: [{ t: 'slider', key: 'symbolSize', label: 'Symbol size', min: 16, max: 300, unit: 'px' }],
      more: [
        { t: 'toggle', key: 'symbolSpin', label: 'Spin' },
        { t: 'toggle', key: 'symbolBeatBounce', label: 'Bounce' },
        { t: 'toggle', key: 'symbolMirrorOnSteps', label: 'Mirror symbols on each step' },
      ],
    },
  ];
  // 2026-12-29 Primo v1 / riri v4: fade in, fill in, light sweep, emboss, font switch, capital first word, symbol 3D
  if (styleId === 'editorial' || styleId === 'riri-v4') rows.push(...editorialRows<ClassicFx>());
  // 2026-12-29 riri v4: fractal warp (top-level style keys; on by default in the preset)
  if (styleId === 'riri-v4') rows.push(fractalWarpRow<ClassicFx>(), fractalWarpV2Row<ClassicFx>());
  if (styleId === 'riri-v4') rows.push(riri4IntroOutroRow<ClassicFx>());
  else if (hasLyricIntro(styleId)) rows.push(introRow<ClassicFx>());
  // 2026-12-28 Word explode + Closing bars (Primo v2)
  if (styleId === 'kinetic-flip') rows.push(sizeAltRow<ClassicFx>(), movingLineRow<ClassicFx>(), wordFxRow<ClassicFx>('explode'), wordFxRow<ClassicFx>('bars'));
  if (styleId === 'boxed-narrow') {
    rows.push(
      bool('blur', 'Motion blur', 'boxedNarrowMotionBlurEnabled', {
        hint: 'Words smear as they move in.',
        main: [
          { t: 'slider', key: 'boxedNarrowMotionBlur', label: 'Blur', min: 0, max: 100 },
          { t: 'slider', key: 'boxedNarrowMotionBlurBlend', label: 'Blend', min: 0, max: 100, unit: '%' },
        ],
        more: [
          { t: 'seg', key: 'boxedNarrowMotionBlurDirection', label: 'Direction', options: [['backward', 'Backward'], ['forward', 'Forward'], ['both', 'Both']] },
          { t: 'seg', key: 'boxedNarrowMotionBlurSamples', label: 'Samples', num: true, options: [['1', '1×'], ['2', '2×'], ['4', '4×'], ['6', '6×']] },
          { t: 'note', text: 'Directional text trails follow the lyric layout animation; a light canvas effect, not optical-flow analysis.' },
        ],
      })
    );
  }
  return {
    styleId,
    field: null,
    read: classicFxSettings,
    keywords: 'auto invert invert colours flash strobe bottom symbol star spin bounce mirror motion blur intro symbol intro title card opening outro ending' + (styleId === 'kinetic-flip' ? ' text size alternator small big alternate ilham word explode letters scatter ring closing bars top bottom horizontal vertical invert hide symbols' : ''),
    groups: [{ id: 'fx', label: 'Effects', mode: 'multi', rows }],
  };
}

export const EDITORIAL_FX = classicFx('editorial');
export const KINETIC_FLIP_FX = classicFx('kinetic-flip');
export const BOXED_NARROW_FX = classicFx('boxed-narrow');
export const RIRI_V4_FX = classicFx('riri-v4');

// ---- ilham v1, ilham v1 glow, ilham v2, riri v2 (settings in style.ilhamFx) -------------------------------

export type IlhamFxFlat = ReturnType<typeof flashKeys> & IlhamFxSettings & { ilhamFx: IlhamFxSettings };

export function ilhamFxFlat(style: LyricStyleConfig): IlhamFxFlat {
  const fx = ilhamFxSettings(style);
  return { ...flashKeys(style), ...fx, ilhamFx: fx };
}

type FxKey = Exclude<keyof IlhamFxSettings, 'fractal'>;
const fxPatch = (s: IlhamFxFlat, patch: Partial<IlhamFxSettings>): Partial<IlhamFxFlat> => ({ ilhamFx: { ...s.ilhamFx, ...patch } });

/** A slider on an ilhamFx value (writes the whole normalised ilhamFx, like the old fx sliders). */
function fxSlider(key: FxKey, label: string, min: number, max: number, unit = '', step?: number): FxCtl<IlhamFxFlat> {
  return { t: 'slider', key, label, min, max, unit, step, write: ((v: number, s: IlhamFxFlat) => fxPatch(s, { [key]: v })) as never };
}

/** An ilhamFx amount where 0 = off: the switch sets 0 or brings back `def`. */
function fxAmount(id: string, label: string, key: FxKey, def: number, extra: Omit<FxRow<IlhamFxFlat>, 'id' | 'label' | 'on' | 'set'> = {}): FxRow<IlhamFxFlat> {
  return {
    id,
    label,
    on: (s) => Number(s.ilhamFx[key]) > 0,
    set: (s, on) => fxPatch(s, { [key]: on ? (Number(s.ilhamFx[key]) > 0 ? s.ilhamFx[key] : def) : 0 } as Partial<IlhamFxSettings>),
    ...extra,
  };
}

const ridgesRow = (label: string): FxRow<IlhamFxFlat> => ({
  id: 'ridges',
  label,
  hint: 'Flowing fractal ridge lines inside the letters.',
  on: (s) => Boolean(s.ilhamFx.fractal.enabled),
  set: (s, on) => fxPatch(s, { fractal: { ...s.ilhamFx.fractal, enabled: on } }),
  main: [{ t: 'note', text: 'Visibility, colour, size and flow of the ridges:' }],
});

const glowRow = (label = 'Lyric glow'): FxRow<IlhamFxFlat> =>
  fxAmount('glow', label, 'glow', 60, { hint: 'A soft glow around the lyrics.', main: [fxSlider('glow', label, 0, 100), fxSlider('glowSize', 'Glow size', 0, 100)] });

function ilhamFxAdapter(styleId: LyricAnimationStyle, groups: StyleFxAdapter<IlhamFxFlat>['groups']): StyleFxAdapter<IlhamFxFlat> {
  return {
    styleId,
    field: null,
    read: ilhamFxFlat,
    keywords: 'flash strobe glow fractal ridges lines expand float sway particles palette bounce zoom warp hud matrix white flash',
    groups,
  };
}

export const ILHAM_V1_FX = ilhamFxAdapter('ilham-v1', [
  { id: 'fx', label: 'Effects', mode: 'multi', rows: [ridgesRow('Fractal ridges (lyrics)'), flashRow<IlhamFxFlat>()] },
]);

export const ILHAM_V1_GLOW_FX = ilhamFxAdapter('ilham-v1-glow', [
  {
    id: 'fx',
    label: 'Glow & light',
    mode: 'multi',
    rows: [
      glowRow(),
      fxAmount('seams', 'Glass seams', 'ridges', 50, { hint: 'Thin glassy seams cut through the letters.', main: [fxSlider('ridges', 'Seams amount', 0, 100)] }),
      ridgesRow('Fractal ridges (lyrics)'),
      flashRow<IlhamFxFlat>(),
    ],
  },
  {
    id: 'motion',
    label: 'Motion',
    mode: 'multi',
    rows: [
      fxAmount('float', 'Float / sway', 'float', 50, { hint: 'The lyrics drift gently (50 = the reference).', main: [fxSlider('float', 'Float amount', 0, 100)] }),
      fxAmount('expand', 'Text expand', 'expand', 60, { hint: 'Letters spread apart as a line holds.', main: [fxSlider('expand', 'Expand amount', 0, 100)] }),
      fxAmount('particles', 'Particles in colour row', 'particles', 35, { hint: 'Small particles drift through the second row.', main: [fxSlider('particles', 'Particles amount', 0, 100)] }),
    ],
  },
]);

export const RIRI_V2_FX = ilhamFxAdapter('riri-v2', [
  {
    id: 'fx',
    label: 'Effects',
    mode: 'multi',
    rows: [
      glowRow(),
      ridgesRow('Fractal ridges (big text)'),
      fxAmount('expand', 'Text expand', 'expand', 50, { hint: 'The big background text spreads out.', main: [fxSlider('expand', 'Text expand speed', 0, 100)] }),
      flashRow<IlhamFxFlat>(),
    ],
  },
]);

export const ILHAM_V2_FX = ilhamFxAdapter('ilham-v2', [
  {
    id: 'fx',
    label: 'Glow & light',
    mode: 'multi',
    rows: [
      glowRow(),
      ridgesRow('Fractal ridges (lyrics + big text)'),
      {
        id: 'palette',
        label: 'Colour palette',
        hint: 'A new text colour every phrase.',
        on: (s) => Boolean(s.ilhamFx.palette),
        set: (s, on) => fxPatch(s, { palette: on }),
        main: [{ t: 'note', text: 'Each colour holds for two phrases.' }],
      },
      fxAmount('whiteflash', 'White flash phrase', 'invertEvery', 6, { hint: 'Every few phrases the frame flashes white.', main: [fxSlider('invertEvery', 'White flash every N phrases', 0, 12, '', 1)] }),
      fxAmount('hud', 'Matrix glitch HUD', 'hud', 60, { hint: 'A glitchy matrix HUD in the background.', main: [fxSlider('hud', 'HUD amount', 0, 100)] }),
      flashRow<IlhamFxFlat>(),
    ],
  },
  {
    id: 'motion',
    label: 'Motion',
    caption: 'Motion (off = the lyrics stay completely still)',
    mode: 'multi',
    rows: [
      fxAmount('expand', 'Text expand', 'expand', 40, { hint: 'Letters spread apart as a line holds.', main: [fxSlider('expand', 'Expand amount', 0, 100)] }),
      fxAmount('bounce', 'Bounce, sway & tilt', 'bounce', 50, { hint: 'The lyrics bounce, sway and tilt.', main: [fxSlider('bounce', 'Bounce amount', 0, 100), fxSlider('speed', 'Bounce speed', 50, 200, '%')] }),
      fxAmount('zoom', 'Zoom in / out', 'zoom', 50, { hint: 'The text grows each line.', main: [fxSlider('zoom', 'Zoom amount', 0, 100)] }),
      fxAmount('warp', 'Whole-video wave warp', 'warp', 50, { hint: 'A slow wave bends the whole video.', main: [fxSlider('warp', 'Warp amount', 0, 100)] }),
    ],
  },
]);

// ---- riri v1 (settings in style.riri) ----------------------------------------------------------------------

const riri = rowKit<RiriSettings>();

export const RIRI_V1_FX: StyleFxAdapter<RiriSettings> = {
  styleId: 'riri-v1',
  field: 'riri',
  read: ririSettings,
  keywords: 'camera glow text glow motion blur beat pulse disc spin rpm direction ring intro outro',
  groups: [
    {
      id: 'fx',
      label: 'Effects',
      mode: 'multi',
      rows: [
        riri.amount('camera', 'Camera movement', 'cameraMotion', 100, {
          hint: 'The slow handheld camera from the reference (100 % = reference).',
          main: [
            { t: 'slider', key: 'cameraSpeed', label: 'Speed', min: 25, max: 200, unit: '%' },
            { t: 'slider', key: 'cameraMotion', label: 'Intensity', min: 0, max: 200, unit: '%' },
            { t: 'slider', key: 'cameraGlow', label: 'Glow', min: 0, max: 100, unit: '%' },
            { t: 'slider', key: 'textGlow', label: 'Text glow', min: 0, max: 100, unit: '%' },
          ],
          more: [
            { t: 'slider', key: 'motionBlur', label: 'Motion blur', min: 0, max: 100, unit: '%' },
            { t: 'slider', key: 'beatPulse', label: 'Beat pulse', min: 0, max: 100, unit: '%' },
            { t: 'slider', key: 'beatBpm', label: 'Beat', min: 60, max: 200, unit: ' bpm', when: (s) => s.beatPulse > 0 },
          ],
        }),
        riri.amount('spin', 'Disc spin', 'spinRpm', RIRI_MEASURED_RPM, {
          hint: 'The CD spins (4.45 rpm = the reference).',
          main: [
            { t: 'slider', key: 'spinRpm', label: 'Spin speed', min: 0, max: 20, step: 0.05, unit: ' rpm', digits: 2 },
            { t: 'seg', key: 'spinDirection', label: 'Spin direction', options: [['cw', 'Clockwise'], ['ccw', 'Counter']] },
          ],
        }),
        riri.bool('intro', 'Ring intro and outro', 'intro', {
          hint: 'Rings sweep in at the start and out at the end.',
          main: [{ t: 'note', text: 'Plays over the first and last seconds of the video.' }],
        }),
      ],
    },
  ],
};
