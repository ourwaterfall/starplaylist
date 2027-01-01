/**
 * The settings each effect switch reveals underneath it when it is on (Style tab, "Effects" card).
 *
 * Nothing here adds a setting or changes how a video renders: every control reads and writes a
 * setting the style already saves (same paths as styleEffects.ts: 'topLevelKey', 'nested.key' or
 * 'nested.sub.key'), with the same ranges the style's own panel uses. Writes go through
 * styleEffects.writePath, so nested settings are saved as one whole object exactly as the panels
 * save them, and old saves load unchanged.
 */
import type { LyricAnimationStyle, LyricStyleConfig } from '../types/studio';
import { readPath, writePath, effectsFor, type StyleEffect } from './styleEffects';
import { DEEP_GLOW_MAX_EXPOSURE, DEEP_GLOW_MAX_RADIUS, DEEP_GLOW_MAX_SMOOTH, DEEP_GLOW_MAX_THRESHOLD } from './deepGlow';
import { RIDGE_WIDTH_MAX, RIDGE_WIDTH_MIN } from './fractalRidges';
import { FX_FADE_OUT_MAX } from './ilhamFx';
import { SYMBOL_OPTIONS } from '../data/presets';
import { GALAXY_SLIDERS, type GalaxySlider } from './galaxy';
import { RAINDROP_SLIDERS, RAINDROP_V2_SLIDERS, RAINDROP_V3_SLIDERS, RAINDROP_VERSIONS, RAINDROP_WATER_SLIDERS, type RaindropSlider } from './raindrops';

type Style = LyricStyleConfig;

interface Base {
  path: string;
  label: string;
  /** Only shown while this is true (e.g. a sub-setting of another choice). */
  when?: (s: Style) => boolean;
}
export interface SliderSetting extends Base {
  kind: 'slider';
  min: number;
  max: number;
  step?: number;
  unit?: string;
  digits?: number;
}
export interface ToggleSetting extends Base {
  kind: 'toggle';
}
export interface SegSetting extends Base {
  kind: 'seg';
  options: Array<[string | number, string]>;
}
export interface ColorSetting extends Base {
  kind: 'color';
}
export type EffectSetting = SliderSetting | ToggleSetting | SegSetting | ColorSetting;

// ---- builders -------------------------------------------------------------------------------------

const sl = (path: string, label: string, min: number, max: number, unit = '', step?: number, digits?: number): SliderSetting => ({ kind: 'slider', path, label, min, max, unit, step, digits });
const pct = (path: string, label: string, min = 0, max = 100) => sl(path, label, min, max, '%');
const tg = (path: string, label: string): ToggleSetting => ({ kind: 'toggle', path, label });
const seg = (path: string, label: string, options: Array<[string | number, string]>): SegSetting => ({ kind: 'seg', path, label, options });
const col = (path: string, label: string): ColorSetting => ({ kind: 'color', path, label });
const when = <T extends EffectSetting>(s: T, w: (st: Style) => boolean): T => ({ ...s, when: w });
const is = (path: string, v: unknown) => (s: Style) => readPath(s, path) === v;
const isNot = (path: string, v: unknown) => (s: Style) => readPath(s, path) !== v;
const truthy = (path: string) => (s: Style) => Boolean(readPath(s, path));

// ---- shared effects -------------------------------------------------------------------------------

const FINISHER: EffectSetting[] = [
  seg('finisher.mode', 'How', [
    ['typing', 'By syllable'],
    ['line-end', 'End of line'],
  ]),
  seg('finisher.symbol', 'Symbol', [
    ['-', '-'],
    ['~', '~'],
    ['…', '…'],
    ['—', '—'],
  ]),
  when(tg('finisher.keepMark', 'Keep mark on finished word'), is('finisher.mode', 'typing')),
];

const DEEP_GLOW: EffectSetting[] = [
  sl('deepGlow.radius', 'Radius', 0, DEEP_GLOW_MAX_RADIUS, '', 5),
  sl('deepGlow.exposure', 'Exposure', 0, DEEP_GLOW_MAX_EXPOSURE, '', 0.05, 2),
  sl('deepGlow.threshold', 'Threshold', 0, DEEP_GLOW_MAX_THRESHOLD),
  sl('deepGlow.thresholdSmooth', 'Threshold smooth', 0, DEEP_GLOW_MAX_SMOOTH),
  sl('deepGlow.falloff', 'Falloff', 0, 100),
  pct('deepGlow.saturation', 'Glow saturation', 0, 200),
  sl('deepGlow.aspect', 'Streak (aspect)', -100, 100),
  sl('deepGlow.chromatic', 'Chromatic fringe', 0, 100),
  tg('deepGlow.repeatEdgePixels', 'Repeat edge pixels'),
  seg('deepGlow.colorMode', 'Colour', [
    ['original', 'Original'],
    ['custom', 'Custom'],
  ]),
  when(col('deepGlow.glowColor', 'Glow colour'), is('deepGlow.colorMode', 'custom')),
];

const WARP: EffectSetting[] = [
  sl('fractalWarpMagnitude', 'Magnitude', 0, 100),
  sl('fractalWarpDetail', 'Detail', 10, 400),
  sl('fractalWarpLacunarity', 'Lacunarity', 100, 400),
  seg('fractalWarpOctaves', 'Octaves', [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [n, String(n)] as [number, string])),
  tg('fractalWarpPosXEnabled', 'Position X'),
  when(sl('fractalWarpPosX', 'Position X', -200, 200), truthy('fractalWarpPosXEnabled')),
  when(sl('fractalWarpPosXSpeed', 'Position X speed', -300, 300, '', 10), truthy('fractalWarpPosXEnabled')),
  tg('fractalWarpPosYEnabled', 'Position Y'),
  when(sl('fractalWarpPosY', 'Position Y', -200, 200), truthy('fractalWarpPosYEnabled')),
  when(sl('fractalWarpPosYSpeed', 'Position Y speed', -300, 300, '', 10), truthy('fractalWarpPosYEnabled')),
  tg('fractalWarpParallaxXEnabled', 'Parallax X'),
  when(sl('fractalWarpParallaxX', 'Parallax X', -200, 200), truthy('fractalWarpParallaxXEnabled')),
  when(sl('fractalWarpParallaxXSpeed', 'Parallax X speed', 0, 300, '', 10), truthy('fractalWarpParallaxXEnabled')),
  tg('fractalWarpParallaxYEnabled', 'Parallax Y'),
  when(sl('fractalWarpParallaxY', 'Parallax Y', -200, 200), truthy('fractalWarpParallaxYEnabled')),
  when(sl('fractalWarpParallaxYSpeed', 'Parallax Y speed', 0, 300, '', 10), truthy('fractalWarpParallaxYEnabled')),
  tg('fractalWarpScreenSpace', 'Screen space'),
];
/** Fractal warp v2 (nested `fractalWarpV2` settings object). */
const WARP_V2: EffectSetting[] = [
  sl('fractalWarpV2.magnitude', 'Magnitude', -100, 100),
  sl('fractalWarpV2.detail', 'Detail', 10, 400),
  sl('fractalWarpV2.lacunarity', 'Lacunarity', 100, 400),
  seg('fractalWarpV2.octaves', 'Octaves', [1, 2, 3, 4, 5, 6].map((n) => [n, String(n)] as [number, string])),
  tg('fractalWarpV2.posXEnabled', 'Position X'),
  when(sl('fractalWarpV2.posX', 'Position X', -200, 200), truthy('fractalWarpV2.posXEnabled')),
  when(sl('fractalWarpV2.posXSpeed', 'Position X speed', -300, 300, '', 10), truthy('fractalWarpV2.posXEnabled')),
  tg('fractalWarpV2.posYEnabled', 'Position Y'),
  when(sl('fractalWarpV2.posY', 'Position Y', -200, 200), truthy('fractalWarpV2.posYEnabled')),
  when(sl('fractalWarpV2.posYSpeed', 'Position Y speed', -300, 300, '', 10), truthy('fractalWarpV2.posYEnabled')),
  tg('fractalWarpV2.parallaxXEnabled', 'Parallax X'),
  when(sl('fractalWarpV2.parallaxX', 'Parallax X', -200, 200), truthy('fractalWarpV2.parallaxXEnabled')),
  when(sl('fractalWarpV2.parallaxXSpeed', 'Parallax X speed', 0, 300, '', 10), truthy('fractalWarpV2.parallaxXEnabled')),
  tg('fractalWarpV2.parallaxYEnabled', 'Parallax Y'),
  when(sl('fractalWarpV2.parallaxY', 'Parallax Y', -200, 200), truthy('fractalWarpV2.parallaxYEnabled')),
  when(sl('fractalWarpV2.parallaxYSpeed', 'Parallax Y speed', 0, 300, '', 10), truthy('fractalWarpV2.parallaxYEnabled')),
  tg('fractalWarpV2.screenSpace', 'Screen space'),
];

/** The classic styles' watermark (top-level fields). */
const WATERMARK: EffectSetting[] = [
  seg('watermarkMode', 'When', [
    ['always', 'Always'],
    ['big', 'Big words'],
    ['normal', 'Normal'],
    ['every', 'Every N'],
    ['random', 'Random'],
  ]),
  when(sl('watermarkEveryLines', 'Every', 1, 6, ' lines'), is('watermarkMode', 'every')),
  sl('watermarkSize', 'Size', 12, 300),
  pct('watermarkOpacity', 'Opacity', 15, 100),
  tg('watermarkMotion', 'Smooth slide'),
  when(pct('watermarkMotionIntensity', 'Slide amount'), truthy('watermarkMotion')),
];

const RIDGES: EffectSetting[] = [
  pct('ilhamFx.fractal.opacity', 'Visibility'),
  sl('ilhamFx.fractal.intensity', 'Highlight', 0.1, 1.5, '', 0.01, 2),
  sl('ilhamFx.fractal.contrast', 'Sharpness', 0, 100),
  sl('ilhamFx.fractal.width', 'Line width', RIDGE_WIDTH_MIN, RIDGE_WIDTH_MAX, '', 0.05, 2),
  sl('ilhamFx.fractal.scale', 'Size', 0.1, 4, '', 0.05, 2),
  sl('ilhamFx.fractal.evolutionSpeed', 'Evolution speed', -5, 5, '', 0.05, 2),
  sl('ilhamFx.fractal.angle', 'Angle', -180, 180, '°'),
  sl('ilhamFx.fractal.stretchX', 'Stretch X', 0.01, 10, '', 0.01, 2),
  sl('ilhamFx.fractal.stretchY', 'Stretch Y', 0.01, 10, '', 0.01, 2),
  sl('ilhamFx.fractal.octaves', 'Octaves', 1, 9),
  sl('ilhamFx.fractal.driftX', 'Drift X (per s)', -50, 50, '', 0.5, 1),
  sl('ilhamFx.fractal.driftY', 'Drift Y (per s)', -50, 50, '', 0.5, 1),
  sl('ilhamFx.fractal.seed', 'Seed', 0, 5, '', 0.01, 2),
];

const FX_GLOW: EffectSetting[] = [sl('ilhamFx.glow', 'Strength', 1, 100), sl('ilhamFx.glowSize', 'Size', 0, 100)];
const FX_FADE: EffectSetting[] = [sl('ilhamFx.fadeOut', 'Fade length', 0.05, FX_FADE_OUT_MAX, ' s', 0.05, 2)];

const isV1 = (st: Style) => readPath(st, 'raindrops.version') === 'v1';
const rainSl = (r: RaindropSlider) => sl(`raindrops.${r.key}`, r.label, r.min, r.max, r.unit ?? '', r.step, r.digits);
const RAIN: EffectSetting[] = [
  seg('raindrops.version', 'Version', RAINDROP_VERSIONS),
  seg('raindrops.glass', 'Glass', [
    ['clear', 'Clear'],
    ['misted', 'Misted'],
  ]),
  // water look (every version)
  ...RAINDROP_WATER_SLIDERS.map(rainSl),
  // Raindrops v1
  ...RAINDROP_SLIDERS.filter((r) => r.key !== 'wipeEvery' && r.key !== 'wipeFade' && r.key !== 'seed').map((r) =>
    r.key === 'lightningRate'
      ? when(rainSl(r), (st: Style) => isV1(st) && Number(readPath(st, 'raindrops.lightning')) > 0)
      : when(rainSl(r), isV1)
  ),
  when(col('raindrops.tint', 'Fog tint'), isV1),
  when(tg('raindrops.autoWipe', 'Auto wipe'), isV1),
  ...RAINDROP_SLIDERS.filter((r) => r.key === 'wipeEvery' || r.key === 'wipeFade').map((r) =>
    when(rainSl(r), (st: Style) => isV1(st) && Boolean(readPath(st, 'raindrops.autoWipe')))
  ),
  // Raindrops v2 / v3
  ...RAINDROP_V2_SLIDERS.map((r) => when(rainSl(r), is('raindrops.version', 'v2'))),
  ...RAINDROP_V3_SLIDERS.map((r) => when(rainSl(r), is('raindrops.version', 'v3'))),
  rainSl(RAINDROP_SLIDERS.find((r) => r.key === 'seed') as RaindropSlider),
  seg('raindrops.lyricsSharp', 'Lyrics in the rain', [
    ['auto', 'Bent by drops'],
    ['on', 'Kept out'],
    ['off', 'Under the glass'],
  ]),
  seg('raindrops.quality', 'Quality', [
    ['half', 'Half res (phones)'],
    ['full', 'Full res'],
  ]),
];

const galSl = (k: string) => {
  const r = GALAXY_SLIDERS.find((x) => x.key === k) as GalaxySlider;
  return sl(`galaxy.${r.key}`, r.label, r.min, r.max, r.unit ?? '', r.step, r.digits);
};
const isPalette = is('galaxy.colorMode', 'palette');
const galColor = (n: number) => when(col(`galaxy.color${n}`, `Colour ${n}`), (st: Style) => isPalette(st) && Number(readPath(st, 'galaxy.colorCount')) >= n);
/** Galaxy particles, essentials (shown when the gear opens). */
export const GALAXY_MAIN: EffectSetting[] = [
  galSl('density'),
  galSl('glow'),
  galSl('starSize'),
  galSl('twinkle'),
  galSl('speed'),
  galSl('starSpeed'),
  seg('galaxy.colorMode', 'Colours', [
    ['natural', 'Natural'],
    ['palette', 'Palette'],
  ]),
  when(galSl('hueShift'), isNot('galaxy.colorMode', 'palette')),
  when(galSl('saturation'), isNot('galaxy.colorMode', 'palette')),
  when(galSl('colorCount'), isPalette),
  galColor(1),
  galColor(2),
  galColor(3),
  galColor(4),
  galSl('opacity'),
  seg('galaxy.layer', 'Layer', [
    ['behind', 'Behind lyrics'],
    ['over', 'Over everything'],
  ]),
  when(
    seg('galaxy.blend', 'Blend', [
      ['screen', 'Screen'],
      ['normal', 'Normal'],
      ['add', 'Add'],
      ['lighten', 'Lighten'],
    ]),
    (st: Style) => readPath(st, 'galaxy.backdrop') !== 'solid' && !readPath(st, 'galaxy.light')
  ),
];
/** Galaxy particles, the closed Advanced group under the essentials. */
export const GALAXY_MORE: EffectSetting[] = [
  seg('galaxy.direction', 'Direction', [
    ['forward', 'Forward'],
    ['backward', 'Backward'],
  ]),
  tg('galaxy.animate', 'Animate'),
  galSl('flare'),
  galSl('layers'),
  galSl('rotationSpeed'),
  galSl('tilt'),
  galSl('focalX'),
  galSl('focalY'),
  seg('galaxy.repel', 'Repulsion', [
    ['off', 'Off'],
    ['centre', 'Centre'],
    ['orbit', 'Orbit'],
  ]),
  when(galSl('repelStrength'), isNot('galaxy.repel', 'off')),
  when(galSl('orbitSpeed'), is('galaxy.repel', 'orbit')),
  when(galSl('orbitSize'), is('galaxy.repel', 'orbit')),
  when(galSl('sway'), is('galaxy.repel', 'off')),
  seg('galaxy.warp', 'Warp bursts', [
    ['off', 'Off'],
    ['lines', 'Every line'],
    ['interval', 'Every N s'],
  ]),
  when(galSl('warpEvery'), is('galaxy.warp', 'interval')),
  when(galSl('warpStrength'), isNot('galaxy.warp', 'off')),
  tg('galaxy.intro', 'Warp-in intro'),
  when(galSl('introSec'), truthy('galaxy.intro')),
  seg('galaxy.backdrop', 'Background', [
    ['transparent', 'See-through'],
    ['solid', 'Solid colour'],
  ]),
  tg('galaxy.light', 'Light mode (dark stars)'),
  when(col('galaxy.background', 'Background colour'), is('galaxy.backdrop', 'solid')),
  seg('galaxy.quality', 'Quality', [
    ['low', 'Low'],
    ['medium', 'Medium'],
    ['high', 'High'],
    ['full', 'Full'],
  ]),
];
/** Galaxy particles: every uniform of the React Bits "Galaxy" shader as a setting (galaxy.ts). */
const GALAXY: EffectSetting[] = [...GALAXY_MAIN, ...GALAXY_MORE];

/** Shared effect ids that mean the same thing on every style that has them. */
const SHARED: Record<string, EffectSetting[]> = {
  finisher: FINISHER,
  deepGlow: DEEP_GLOW,
  warp: WARP,
  warpV2: WARP_V2,
  watermark: WATERMARK,
  ridges: RIDGES,
  fadeOut: FX_FADE,
  rain: RAIN,
  galaxy: GALAXY,
};

// ---- per-style ------------------------------------------------------------------------------------

const CLASSIC: Record<string, EffectSetting[]> = {
  invert: [
    seg('invertMode', 'Invert', [
      ['word', 'Per word'],
      ['line', 'Per line'],
    ]),
  ],
  flash: [pct('blackFlashIntensity', 'Intensity'), pct('blackFlashSpeed', 'Speed', 10, 100)],
  symbol: [
    seg(
      'bottomSymbol',
      'Symbol',
      SYMBOL_OPTIONS.filter((o) => o.id !== 'none').map((o) => [o.id, o.label] as [string, string]),
    ),
    sl('symbolSize', 'Size', 16, 300, 'px'),
  ],
  motionBlur: [
    pct('boxedNarrowMotionBlur', 'Intensity'),
    pct('boxedNarrowMotionBlurBlend', 'Blend'),
    seg('boxedNarrowMotionBlurDirection', 'Direction', [
      ['backward', 'Back'],
      ['forward', 'Forward'],
      ['both', 'Both'],
    ]),
    seg('boxedNarrowMotionBlurSamples', 'Samples', [
      [1, '1'],
      [2, '2'],
      [4, '4'],
      [6, '6'],
    ]),
  ],
};

const FX_COMMON: Record<string, EffectSetting[]> = {
  glow: FX_GLOW,
  expand: [sl('ilhamFx.expand', 'Amount', 1, 100)],
  float: [sl('ilhamFx.float', 'Amount', 1, 100)],
  particles: [sl('ilhamFx.particles', 'Amount', 1, 100)],
  seams: [sl('ilhamFx.ridges', 'Amount', 1, 100)],
  bgMotion: [sl('ilhamFx.bgMotion', 'Amount', 1, 100)],
  palette: [
    seg('ilhamFx.colorOrder', 'Order', [
      ['order', 'In order'],
      ['random', 'Random'],
    ]),
  ],
  bounce: [sl('ilhamFx.bounce', 'Amount', 1, 100), pct('ilhamFx.speed', 'Speed', 50, 200)],
  zoom: [sl('ilhamFx.zoom', 'Amount', 1, 100)],
  warp: [sl('ilhamFx.warp', 'Amount', 1, 100)],
  hud: [sl('ilhamFx.hud', 'Amount', 1, 100)],
  whiteFlash: [sl('ilhamFx.invertEvery', 'Every', 1, 12, ' phrases')],
};

const RIRI: Record<string, EffectSetting[]> = {
  camera: [pct('riri.cameraMotion', 'Intensity', 1, 200), pct('riri.cameraSpeed', 'Speed', 25, 200)],
  spin: [
    sl('riri.spinRpm', 'Speed', 0.05, 20, ' rpm', 0.05, 2),
    seg('riri.spinDirection', 'Direction', [
      ['cw', 'Clockwise'],
      ['ccw', 'Anti-clockwise'],
    ]),
  ],
  ornament: [
    seg('riri.ornament', 'Ornament', [
      ['ornate', 'Ornate'],
      ['sleigh', 'Sleigh'],
      ['crown', 'Crown'],
    ]),
  ],
  camGlow: [pct('riri.cameraGlow', 'Amount', 1, 100)],
  textGlow: [pct('riri.textGlow', 'Amount', 1, 100)],
  motionBlur: [pct('riri.motionBlur', 'Amount', 1, 100)],
  beatPulse: [pct('riri.beatPulse', 'Amount', 1, 100), sl('riri.beatBpm', 'Beat', 60, 200, ' bpm')],
  watermark: [
    seg('riri.wmPlace', 'Where', [
      ['player', 'By the CD'],
      ['lyrics', 'On lyrics'],
      ['both', 'Both'],
    ]),
    when(sl('riri.wmEvery', 'Every', 1, 6, ' lines'), isNot('riri.wmPlace', 'player')),
    when(
      seg('riri.wmAnim', 'Animation', [
        ['type', 'Typing'],
        ['fade', 'Fade'],
      ]),
      isNot('riri.wmPlace', 'player'),
    ),
    when(tg('watermarkTyping', 'Typing (by the CD)'), isNot('riri.wmPlace', 'lyrics')),
  ],
};

const PRIMO: Record<string, EffectSetting[]> = {
  camera: [pct('primo.camAmount', 'Amount', 0, 300), pct('primo.camSpeed', 'Speed', 25, 300)],
  spin: [
    sl('primo.spinRpm', 'Speed', 0.1, 40, ' rpm', 0.1, 1),
    seg('primo.spinDir', 'Direction', [
      ['cw', 'Clockwise'],
      ['ccw', 'Anti-clockwise'],
    ]),
  ],
  motionBlur: [sl('primo.motionBlur', 'Amount', 1, 100)],
  camGlow: [sl('primo.camGlow', 'Amount', 1, 100)],
  textGlow: [sl('primo.textGlow', 'Amount', 1, 100)],
  smear: [sl('primo.hSmear', 'Amount', 1, 100)],
  slideBlur: [sl('primo.vSmear', 'Amount', 1, 100)],
  watermark: [
    seg('primo.wmFont', 'Font', [
      ['hand', 'Handwriting'],
      ['narrow', 'Narrow'],
    ]),
    pct('primo.wmSize', 'Size', 40, 250),
    pct('primo.wmOpacity', 'Opacity', 10, 100),
    col('primo.wmColor', 'Colour'),
  ],
};

const THUNDER1: Record<string, EffectSetting[]> = {
  zoom: [
    sl('thunder1.zoomMin', 'Smallest', 50, 120, '%', 0.5, 1),
    sl('thunder1.zoomMax', 'Largest', 50, 150, '%', 0.5, 1),
    sl('thunder1.zoomPeriod', 'First cycle', 1, 12, 's', 0.1, 1),
    pct('thunder1.zoomSpeedUp', 'Speed-up'),
  ],
  shake: [pct('thunder1.shake', 'Amount', 1, 300), pct('thunder1.shakeSpeed', 'Speed', 25, 300)],
  textMotion: [pct('thunder1.textMotion', 'Amount', 1, 300)],
  glow: [pct('thunder1.glow', 'Amount', 1, 250), col('thunder1.glowColor', 'Glow colour')],
  spin: [
    sl('thunder1.spinRpm', 'Speed', 0.1, 60, ' rpm', 0.1, 1),
    seg('thunder1.spinDir', 'Direction', [
      ['cw', 'Clockwise'],
      ['ccw', 'Anti-clockwise'],
    ]),
  ],
  sticker: [
    seg('thunder1.sticker', 'Sticker', [
      ['label', 'Label'],
      ['advisory', 'Advisory'],
    ]),
  ],
  watermark: [pct('thunder1.wmSize', 'Size', 40, 250), pct('thunder1.wmOpacity', 'Opacity', 10, 100), col('thunder1.wmColor', 'Colour')],
  wmGlow: [pct('thunder1.wmGlow', 'Amount', 1, 250)],
};

const THUNDER2: Record<string, EffectSetting[]> = {
  slam: [pct('thunder2.slamScale', 'Slam size', 100, 500), sl('thunder2.slamMs', 'Slam time', 0, 800, ' ms', 5)],
  sway: [pct('thunder2.sway', 'Amount', 1, 300), sl('thunder2.swayPeriod', 'One loop', 0.4, 6, ' s', 0.01, 2)],
  swayZoom: [pct('thunder2.swayZoom', 'Amount', 1, 300)],
  drift: [pct('thunder2.drift', 'Amount', 1, 300)],
  shimmer: [pct('thunder2.shimmer', 'Amount', 1, 200)],
  watermark: [
    pct('thunder2.wmSize', 'Size', 40, 300),
    seg('thunder2.wmSpot', 'Side', [
      ['both', 'Both'],
      ['right', 'Right'],
      ['left', 'Left'],
    ]),
    seg('thunder2.wmWhen', 'When', [
      ['complete', 'Line complete'],
      ['line', 'Whole line'],
    ]),
    pct('thunder2.wmBgChance', 'On the background'),
  ],
};

const VIBEY1: Record<string, EffectSetting[]> = {
  flicker: [pct('vibeyV1.flicker', 'Amount', 1, 300)],
  intro: [sl('vibeyV1.introSec', 'Intro length (0 = whole lead-in)', 0, 10, ' s', 0.1, 1), pct('vibeyV1.introSize', 'Symbol size', 40, 250)],
  wordIn: [sl('vibeyV1.wordInSec', 'Entry time', 0.08, 1, ' s', 0.01, 2)],
  big: [pct('vibeyV1.wBig', 'How often', 1, 100), pct('vibeyV1.bigSize', 'Height', 30, 95), pct('vibeyV1.bigWidth', 'Letter width', 30, 110)],
  slide: [sl('vibeyV1.slideWords', 'First words', 1, 20), sl('vibeyV1.slideSec', 'Slide time', 0.1, 1, ' s', 0.01, 2), sl('vibeyV1.slideAfterGapSec', 'Also after a pause of', 0, 10, ' s', 0.1, 1)],
  script: [pct('vibeyV1.wScript', 'How often', 1, 100), pct('vibeyV1.scriptInBig', 'Inside big-word lines'), pct('vibeyV1.ghostOpacity', 'Giant word opacity', 5, 100), pct('vibeyV1.scriptSize', 'Script size', 40, 200)],
  scriptZoom: [
    seg('vibeyV1.scriptZoom', 'When', [
      ['afterBig', 'After a big word'],
      ['always', 'Every script word'],
    ]),
    pct('vibeyV1.scriptZoomFrom', 'Starts at', 110, 800),
    sl('vibeyV1.scriptZoomSec', 'Zoom time', 0.1, 1, ' s', 0.01, 2),
  ],
  type: [pct('vibeyV1.wType', 'How often', 1, 100), sl('vibeyV1.typeCps', 'Letters per second', 5, 120), pct('vibeyV1.lineZoom', 'Zoom', 0, 300)],
  stack: [pct('vibeyV1.wStack', 'How often', 1, 100), pct('vibeyV1.stackZoom', 'Growth per second', 0, 200)],
  single: [pct('vibeyV1.wSingle', 'How often', 1, 100), pct('vibeyV1.singleSize', 'Size', 40, 200)],
  italic: [pct('vibeyV1.wItalic', 'How often', 1, 100), pct('vibeyV1.italicSize', 'Size', 40, 200)],
  fade: [pct('vibeyV1.wFade', 'How often', 1, 100), sl('vibeyV1.fadeSec', 'Fade time', 0.05, 1.5, ' s', 0.01, 2), pct('vibeyV1.fadeBlur', 'Blur', 0, 300)],
  slam: [pct('vibeyV1.wSlam', 'How often', 1, 100), pct('vibeyV1.refSize', 'Size', 60, 160)],
  outline: [pct('vibeyV1.wOutline', 'How often', 1, 100)],
  scatter: [pct('vibeyV1.wScatter', 'How often', 1, 100)],
  corner: [pct('vibeyV1.wCorner', 'How often', 1, 100)],
  build: [pct('vibeyV1.wBuild', 'How often', 1, 100)],
  caps: [pct('vibeyV1.wCaps', 'How often', 1, 100)],
  band: [pct('vibeyV1.wBand', 'How often', 1, 100)],
  stutter: [pct('vibeyV1.wStutter', 'How often', 1, 100), sl('vibeyV1.stutterSec', 'Step', 0.12, 1, ' s', 0.01, 2)],
  spell: [pct('vibeyV1.wSpell', 'How often', 1, 100)],
  natlus: [
    pct('vibeyV1.wNatlus', 'How often', 1, 100),
    tg('vibeyV1.natNarrow', 'Arial Narrow for these lines'),
    tg('vibeyV1.natEcho', 'Blurred echo copies'),
    pct('vibeyV1.natSize', 'Word size', 40, 200),
    pct('vibeyV1.natSpread', 'Spread', 60, 160),
    pct('vibeyV1.natDrift', 'Slide & glide', 0, 300),
  ],
  camera: [
    pct('vibeyV1.wCamera', 'How often', 1, 100),
    pct('vibeyV1.camZoom', 'Zoom', 100, 500),
    sl('vibeyV1.camPanSec', 'Glide to next word', 0.08, 1.5, ' s', 0.01, 2),
    sl('vibeyV1.camOutSec', 'Zoom out', 0.08, 1.5, ' s', 0.01, 2),
    pct('vibeyV1.camSize', 'Text size', 40, 200),
  ],
  watermark: [pct('vibeyV1.wmSize', 'Size', 40, 250)],
};

const ILHAM5: Record<string, EffectSetting[]> = {
  invert: [seg('ilhamV5.invertBy', 'Invert by', [['word', 'Word'], ['line', 'Line']])],
  type: [
    seg('ilhamV5.reveal', 'Lyrics appear', [['auto', 'Auto'], ['word', 'Every word'], ['line', 'By line']]),
    sl('ilhamV5.typeSec', 'Smear time', 0.01, 0.4, ' s', 0.005, 3),
    sl('ilhamV5.typePre', 'Smear before next word', 0, 0.3, ' s', 0.005, 3),
    pct('ilhamV5.typeSmear', 'New word smear', 0, 300),
    pct('ilhamV5.lineSmear', 'Line smear', 0, 300),
    pct('ilhamV5.typeFade', 'New word fade'),
    seg('ilhamV5.smearDir', 'Direction', [['horizontal', 'Sideways'], ['vertical', 'Up / down'], ['mixed', 'Mixed']]),
  ],
  syllables: [sl('ilhamV5.syllableMinLetters', 'Words from (letters)', 2, 12, '', 1), sl('ilhamV5.syllableMinSec', 'Sung at least', 0, 2, ' s', 0.05, 2), seg('ilhamV5.syllableMark', 'After a part-sung word', [['dash', '–'], ['hyphen', '-'], ['tilde', '~'], ['none', 'None']])],
  pop: [
    seg('ilhamV5.popMode', 'Size on every word', [['alternate', 'Small then big'], ['pop', 'Pop & settle']]),
    pct('ilhamV5.popScale', 'Big size', 100, 160),
    sl('ilhamV5.popSec', 'Change time', 0, 0.5, ' s', 0.01, 2),
    when(tg('ilhamV5.startBig', 'First word big'), is('ilhamV5.popMode', 'alternate')),
  ],
  stretch: [
    sl('ilhamV5.stretchX', 'Intensity X (width)', 0.3, 4, '×', 0.05, 2),
    sl('ilhamV5.stretchY', 'Intensity Y (height)', 0.3, 6, '×', 0.05, 2),
    pct('ilhamV5.stretchSmooth', 'Smoothness'),
  ],
  exit: [sl('ilhamV5.exitSec', 'Smear-out time', 0.01, 0.4, ' s', 0.005, 3), pct('ilhamV5.exitSmear', 'Smear-out length', 0, 300)],
  glow: [pct('ilhamV5.glow', 'Amount'), pct('ilhamV5.glowSize', 'Size', 20, 300)],
  vignette: [pct('ilhamV5.vignette', 'Amount')],
  watermark: [pct('ilhamV5.wmSize', 'Size', 40, 300), pct('ilhamV5.wmOpacity', 'Opacity', 5, 100)],
};

const ILHAM3: Record<string, EffectSetting[]> = {
  type: [sl('ilhamV3.wordFade', 'Word fade-in', 0, 0.3, ' s', 0.01, 2)],
  settle: [
    sl('ilhamV3.settleSec', 'Cyan hold (fixed)', 0.02, 2, ' s', 0.01, 2),
    tg('ilhamV3.activeByWord', 'Cyan hold = the word’s sung length'),
    sl('ilhamV3.activeDim', 'Starts at brightness', 0, 100, '%', 1),
    pct('ilhamV3.activeWhite', 'White mixed in by the end'),
    sl('ilhamV3.settleFade', 'Cross-fade to white', 0.01, 0.5, ' s', 0.01, 2),
    pct('ilhamV3.activeGlow', 'Cyan glow boost', 0, 300),
    col('ilhamV3.activeColor', 'Active word colour'),
  ],
  float: [pct('ilhamV3.floatAmount', 'Swing', 0, 400), sl('ilhamV3.floatPeriod', 'Swing time', 0.4, 8, ' s', 0.1, 1), sl('ilhamV3.floatDecay', 'Settle time', 0, 8, ' s', 0.1, 1)],
  glow: [pct('ilhamV3.glow', 'Amount'), pct('ilhamV3.glowSize', 'Size', 20, 300)],
  shadow: [pct('ilhamV3.shadow', 'Amount')],
  grade: [
    pct('ilhamV3.bgDim', 'Darken'),
    pct('ilhamV3.bgDesat', 'Greyscale'),
    pct('ilhamV3.bgTint', 'Blue-grey tint'),
    col('ilhamV3.bgTintColor', 'Tint colour'),
    sl('ilhamV3.bgContrast', 'Contrast', 50, 250, '%', 1),
    sl('ilhamV3.bgBlur', 'Video blur', 0, 30, ' px', 0.5, 1),
  ],
  vignette: [pct('ilhamV3.vignette', 'Amount')],
  clipFade: [sl('ilhamV3.clipFadeIn', 'Fade in from black', 0, 2, ' s', 0.01, 2), sl('ilhamV3.clipFadeOut', 'Fade out to black', 0, 3, ' s', 0.01, 2)],
  watermark: [pct('ilhamV3.wmSize', 'Size', 40, 300), pct('ilhamV3.wmOpacity', 'Opacity', 5, 100), sl('ilhamV3.wmY', 'Height from top', 3, 99, '%', 0.1, 1)],
};
const TYPO1: Record<string, EffectSetting[]> = {
  underline: [seg('typographyEditV1.underline', 'Under', [['first', 'First line'], ['every', 'Every line']]), sl('typographyEditV1.underlineSize', 'Thickness', 30, 300, '%', 1)],
  land: [sl('typographyEditV1.landSec', 'Land time', 0, 0.5, ' s', 0.01, 2), sl('typographyEditV1.landScale', 'Land size', 100, 160, '%', 1)],
  roll: [sl('typographyEditV1.rollChance', 'How often', 0, 100, '%', 1), tg('typographyEditV1.flipOn', 'Upside-down blocks')],
  intro: [sl('typographyEditV1.introSec', 'Intro length', 0.5, 5, ' s', 0.1, 1)],
  camBlur: [sl('typographyEditV1.camBlur', 'Amount', 0, 100, '%', 1)],
  drift: [sl('typographyEditV1.driftAmount', 'Amount', 0, 100, '%', 1)],
  watermark: [sl('typographyEditV1.wmSize', 'Size', 40, 300, '%', 1), sl('typographyEditV1.wmOpacity', 'Opacity', 5, 100, '%', 1)],
};

const TYPO2: Record<string, EffectSetting[]> = {
  letters: [sl('typographyEditV2.letterStagger', 'Letter gap', 0, 0.2, ' s', 0.005, 3), sl('typographyEditV2.letterSec', 'Letter time', 0.05, 1, ' s', 0.01, 2), sl('typographyEditV2.letterDepth', 'From how far', 0, 300, '%', 1)],
  orbit: [sl('typographyEditV2.tiltX', 'Tilt X', 0, 60, '°', 1), sl('typographyEditV2.tiltY', 'Tilt Y', 0, 70, '°', 1), sl('typographyEditV2.roll', 'Roll', 0, 45, '°', 1)],
  exit: [sl('typographyEditV2.exitSec', 'Time', 0.15, 1.5, ' s', 0.01, 2), sl('typographyEditV2.smear', 'Smear', 0, 100, '%', 1)],
  bokeh: [sl('typographyEditV2.bokehCount', 'How many', 0, 250, '', 1), sl('typographyEditV2.bokehSize', 'Size', 20, 300, '%', 1), sl('typographyEditV2.bokehSpeed', 'Speed', 0, 100, '%', 1), sl('typographyEditV2.bokehDof', 'Depth of field', 0, 100, '%', 1)],
  stars: [sl('typographyEditV2.bigStarChance', 'Big star how often', 0, 100, '%', 1), sl('typographyEditV2.bigStarSize', 'Big star size', 30, 250, '%', 1), sl('typographyEditV2.smallStars', 'Small stars', 0, 30, '', 1)],
  accent: [sl('typographyEditV2.accentEvery', 'Every N lines', 2, 12, '', 1), sl('typographyEditV2.accentDepth', 'Extrude depth', 0, 150, '%', 1), tg('typographyEditV2.floorOn', 'Floor')],
  red: [sl('typographyEditV2.redEvery', 'Every N lines', 1, 12, '', 1)],
  glow: [sl('typographyEditV2.glow', 'Amount', 0, 100, '%', 1)],
  vignette: [sl('typographyEditV2.vignette', 'Amount', 0, 100, '%', 1)],
  watermark: [sl('typographyEditV2.wmSize', 'Size', 40, 300, '%', 1), sl('typographyEditV2.wmOpacity', 'Opacity', 5, 100, '%', 1)],
};

const TYPO3: Record<string, EffectSetting[]> = {
  cascade: [sl('typographyEditV3.cascadeStagger', 'Letter gap', 0, 0.2, ' s', 0.005, 3), sl('typographyEditV3.cascadeSec', 'Letter time', 0.03, 0.8, ' s', 0.01, 2), sl('typographyEditV3.cascadeFrom', 'Start size', 0, 100, '%', 1), sl('typographyEditV3.cascadeArc', 'Arc', 0, 100, '%', 1)],
  roll: [sl('typographyEditV3.rollRange', 'Turn', 0, 90, '°', 1), sl('typographyEditV3.rollDrift', 'Drift', 0, 60, '°', 1)],
  persp: [sl('typographyEditV3.perspY', 'Tilt Y', 0, 70, '°', 1), sl('typographyEditV3.perspX', 'Tilt X', 0, 60, '°', 1)],
  whip: [sl('typographyEditV3.whipSec', 'Time', 0.08, 0.8, ' s', 0.01, 2), sl('typographyEditV3.whipTurn', 'Turn', 0, 180, '°', 1), sl('typographyEditV3.whipScale', 'Grow', 100, 500, '%', 1), sl('typographyEditV3.vanishChance', 'Letters vanish instead', 0, 100, '%', 1)],
  shatter: [sl('typographyEditV3.shatterChance', 'How often', 0, 100, '%', 1), sl('typographyEditV3.shatterSpread', 'Spread', 20, 300, '%', 1)],
  smear: [sl('typographyEditV3.smear', 'Amount', 0, 100, '%', 1)],
  sig: [sl('typographyEditV3.sigSize', 'Size', 40, 300, '%', 1), sl('typographyEditV3.sigSec', 'Time', 0.4, 5, ' s', 0.1, 1)],
  watermark: [sl('typographyEditV3.wmSize', 'Size', 40, 300, '%', 1), sl('typographyEditV3.wmOpacity', 'Opacity', 5, 100, '%', 1)],
};

const TYPO4: Record<string, EffectSetting[]> = {
  spin: [sl('typographyEditV4.spinTurn', 'Turn', 0, 180, '°', 1), sl('typographyEditV4.entrySec', 'Entry time', 0.1, 1, ' s', 0.01, 2)],
  flip: [sl('typographyEditV4.entrySec', 'Entry time', 0.1, 1, ' s', 0.01, 2)],
  spread: [sl('typographyEditV4.spreadAmount', 'Spread', 20, 300, '%', 1)],
  tilt: [sl('typographyEditV4.tilt', 'Tilt', 0, 60, '°', 1), sl('typographyEditV4.turnSpeed', 'Turn speed', 0, 60, '°', 1)],
  swing: [sl('typographyEditV4.swingAmount', 'Amount', 0, 100, '%', 1)],
  shade: [sl('typographyEditV4.shade', 'Amount', 0, 100, '%', 1)],
  fly: [sl('typographyEditV4.exitSec', 'Exit time', 0.1, 1, ' s', 0.01, 2), sl('typographyEditV4.flyScale', 'Grow', 120, 800, '%', 1)],
  portal: [sl('typographyEditV4.portalChance', 'How often', 0, 100, '%', 1), sl('typographyEditV4.portalSec', 'Dive time', 0.2, 1.2, ' s', 0.01, 2)],
  rewind: [sl('typographyEditV4.rewindLen', 'Length', 1, 10, ' s', 0.1, 1), sl('typographyEditV4.rewindSpeed', 'Speed', 0.5, 4, '×', 0.1, 1)],
  smear: [sl('typographyEditV4.smear', 'Amount', 0, 100, '%', 1)],
  watermark: [sl('typographyEditV4.wmSize', 'Size', 40, 300, '%', 1), sl('typographyEditV4.wmOpacity', 'Opacity', 5, 100, '%', 1)],
};

const TYPO5: Record<string, EffectSetting[]> = {
  letters: [sl('typographyEditV5.letterStagger', 'Letter gap', 0, 0.2, ' s', 0.005, 3), sl('typographyEditV5.letterSec', 'Letter time', 0.05, 1, ' s', 0.01, 2), sl('typographyEditV5.letterDepth', 'From how far', 0, 300, '%', 1)],
  orbit: [sl('typographyEditV5.tiltX', 'Tilt X', 0, 60, '°', 1), sl('typographyEditV5.tiltY', 'Tilt Y', 0, 80, '°', 1), sl('typographyEditV5.roll', 'Roll', 0, 45, '°', 1)],
  echo: [sl('typographyEditV5.echoCount', 'Copies', 1, 8, '', 1), sl('typographyEditV5.echoGap', 'Gap', 0.01, 0.2, ' s', 0.005, 3), sl('typographyEditV5.echoAlpha', 'Strength', 5, 80, '%', 1)],
  zoomBlur: [sl('typographyEditV5.zoomBlur', 'Amount', 0, 100, '%', 1)],
  scenes: [sl('typographyEditV5.sceneLines', 'Lines per scene', 1, 8, '', 1)],
  flash: [sl('typographyEditV5.flash', 'Amount', 0, 100, '%', 1)],
  particles: [sl('typographyEditV5.particleCount', 'How many', 0, 250, '', 1), sl('typographyEditV5.particleSize', 'Size', 20, 300, '%', 1), sl('typographyEditV5.particleSpeed', 'Speed', 0, 100, '%', 1), sl('typographyEditV5.dof', 'Depth of field', 0, 100, '%', 1)],
  shapes: [sl('typographyEditV5.shapeCount', 'How many', 0, 20, '', 1)],
  glow: [sl('typographyEditV5.glow', 'Amount', 0, 100, '%', 1)],
  vignette: [sl('typographyEditV5.vignette', 'Amount', 0, 100, '%', 1)],
  watermark: [sl('typographyEditV5.wmSize', 'Size', 40, 300, '%', 1), sl('typographyEditV5.wmOpacity', 'Opacity', 5, 100, '%', 1)],
};

const RINCVZ1: Record<string, EffectSetting[]> = {
  line: [pct('rincvzV1.wLine', 'How often', 1, 100), pct('rincvzV1.smallSize', 'Size', 40, 250)],
  ghost: [pct('rincvzV1.wGhost', 'How often', 1, 100), pct('rincvzV1.ghostOpacity', 'Giant word opacity', 5, 100)],
  big: [pct('rincvzV1.wBig', 'How often', 1, 100), pct('rincvzV1.bigSize', 'Height', 20, 90), pct('rincvzV1.bigWidth', 'Letter width', 50, 200)],
  fill: [
    pct('rincvzV1.wFill', 'How often', 1, 100),
    pct('rincvzV1.fillFrom', 'Lands at', 100, 400),
    sl('rincvzV1.fillSec', 'Snap time', 0.03, 0.6, ' s', 0.01, 2),
    pct('rincvzV1.outlineWidth', 'Outline width', 30, 400),
  ],
  distress: [pct('rincvzV1.distress', 'Amount', 1, 300)],
  scratch: [pct('rincvzV1.scratch', 'Amount', 1, 400)],
  wobble: [pct('rincvzV1.wobble', 'Amount', 1, 300)],
  glitch: [pct('rincvzV1.glitch', 'Share of cuts', 1, 100)],
  watermark: [pct('rincvzV1.wmSize', 'Size', 40, 300), sl('rincvzV1.wmEverySec', 'Again after (0 = once)', 0, 120, ' s', 1, 0)],
};

const EZRET1: Record<string, EffectSetting[]> = {
  type: [
    pct('ezretV1.wType', 'How often', 1, 100),
    pct('ezretV1.smallSize', 'Size', 60, 160),
    pct('ezretV1.wordSpacing', 'Word spacing', 0, 40),
    pct('ezretV1.textY', 'Height', 30, 170),
    seg('ezretV1.lineCase', 'Letter case', [
      ['asis', 'As typed'],
      ['lower', 'lowercase'],
    ]),
  ],
  fill: [
    pct('ezretV1.wFill', 'How often', 1, 100),
    pct('ezretV1.outlineWidth', 'Outline width', 30, 300),
  ],
  flip: [sl('ezretV1.transDur', 'Cut time', 0.02, 0.2, ' s', 0.01, 2)],
  stretch: [pct('ezretV1.stretch', 'Amount', 1, 200)],
  blur: [pct('ezretV1.blur', 'Amount', 1, 200)],
  slam: [pct('ezretV1.wSlam', 'How often', 1, 100), pct('ezretV1.bigSize', 'Height', 60, 110), pct('ezretV1.bigWidth', 'Letter width', 70, 140)],
  halo: [pct('ezretV1.halo', 'Amount', 1, 200)],
  flicker: [sl('ezretV1.flicker', 'Amount', 1, 25, '%', 0.5, 1)],
  weave: [pct('ezretV1.weave', 'Amount', 1, 300)],
  watermark: [pct('ezretV1.wmSize', 'Size', 50, 200), sl('ezretV1.wmHold', 'Again after (0 = once)', 0, 1, ' s', 0.01, 2)],
};

const SIREROK1: Record<string, EffectSetting[]> = {
  zoom: [
    seg('sirErokV1.holdMotion', 'While a word holds', [
      ['spacing', 'Spacing opens'],
      ['zoom', 'Line zooms in'],
    ]),
    pct('sirErokV1.zoomAmount', 'How much wider', 0, 40),
    sl('sirErokV1.zoomSec', 'Shortest time', 0.05, 2, ' s', 0.05, 2),
    pct('sirErokV1.maxWidth', 'Widest', 60, 98),
  ],
  bgText: [pct('sirErokV1.bgScale', 'Size', 110, 400), pct('sirErokV1.bgOpacity', 'Opacity', 3, 100), tg('sirErokV1.bgRepeat', 'Repeat across the frame'), tg('sirErokV1.bgSoft', 'Soft')],
  red: [
    seg('sirErokV1.redEvery', 'Every … lines', [
      [1, 'Every'],
      [2, '2'],
      [3, '3'],
      [4, '4'],
      [5, '5'],
      [6, '6'],
    ]),
    pct('sirErokV1.redFrom', 'Height when it lands', 8, 60),
    pct('sirErokV1.redTo', 'Height at the end', 8, 85),
    pct('sirErokV1.redWidth', 'Width', 20, 90),
    pct('sirErokV1.redLineCap', 'Line size with it', 4, 20),
    pct('sirErokV1.redGlow', 'Glow', 0, 200),
    pct('sirErokV1.redBgGlow', 'Red light behind', 0, 200),
    pct('sirErokV1.redGhost', 'Faint giant copy', 0, 60),
    sl('sirErokV1.redLinger', 'Stays after the line', 0, 1, ' s', 0.05, 2),
    pct('sirErokV1.redCut', 'Cuts the background', 0, 100),
  ],
  redLine: [pct('sirErokV1.wRedLine', 'How often', 1, 100)],
  stretch: [pct('sirErokV1.wStretch', 'How often', 1, 100), pct('sirErokV1.stretchTo', 'Grows to', 100, 350)],
  tilt: [pct('sirErokV1.wTilt', 'How often', 1, 100), sl('sirErokV1.tiltDeg', 'Angle', 2, 30, '°')],
  cracks: [pct('sirErokV1.cracks', 'Amount', 1, 300)],
  slices: [pct('sirErokV1.slices', 'Share of words', 1, 100)],
  blocks: [pct('sirErokV1.blocks', 'Amount', 1, 300)],
  vignette: [pct('sirErokV1.vignette', 'Amount', 1, 200)],
  watermark: [pct('sirErokV1.wmSize', 'Size', 40, 300), tg('sirErokV1.wmHideAt', 'Without the "@"')],
};

const RAINLYRICS1: Record<string, EffectSetting[]> = {
  cloud: [pct('rainLyricsV1.cloudScale', 'Cloud size', 40, 300), pct('rainLyricsV1.cloudDrift', 'Drift', 0, 400), pct('rainLyricsV1.cloudContrast', 'Contrast', 0, 200)],
  random: [
    pct('rainLyricsV1.wRandom', 'How often', 1, 100),
    sl('rainLyricsV1.randomSize', 'Word size', 5, 35, '%', 0.5, 1),
    pct('rainLyricsV1.randomSmall', 'Small words', 25, 100),
    pct('rainLyricsV1.randomRowWidth', 'Row width', 25, 90),
    pct('rainLyricsV1.randomFollow', 'Glide to centre', 0, 100),
    pct('rainLyricsV1.randomDrift', 'Drift', 0, 300),
  ],
  big: [pct('rainLyricsV1.wBig', 'How often', 1, 100), pct('rainLyricsV1.bigCap', 'Height', 20, 75), pct('rainLyricsV1.bigWidth', 'Widest', 40, 95), pct('rainLyricsV1.bigBold', 'Extra weight', 0, 200), sl('rainLyricsV1.fadeSec', 'Fade out', 0, 1, ' s', 0.05, 2)],
  pop: [pct('rainLyricsV1.popFrom', 'Lands at', 40, 99), sl('rainLyricsV1.popSec', 'Pop time', 0.05, 0.8, ' s', 0.01, 2)],
  scaleDown: [pct('rainLyricsV1.scaleDownFrom', 'Comes in at', 105, 400), sl('rainLyricsV1.scaleDownSec', 'Time', 0.04, 0.6, ' s', 0.01, 2)],
  circle: [
    pct('rainLyricsV1.wCircle', 'How often', 1, 100),
    pct('rainLyricsV1.circleStart', 'First size', 5, 60),
    pct('rainLyricsV1.circleEnd', 'Size at line end', 20, 130),
  ],
  bars: [pct('rainLyricsV1.wBars', 'How often', 1, 100), pct('rainLyricsV1.barMin', 'Thinnest', 10, 95), pct('rainLyricsV1.barMax', 'Widest', 10, 100), sl('rainLyricsV1.barGlideSec', 'Band glide', 0.03, 1, ' s', 0.01, 2), sl('rainLyricsV1.barTilt', 'Tilt', 0, 8, '°', 0.1, 1), sl('rainLyricsV1.barFadeSec', 'Fade out', 0, 1, ' s', 0.05, 2)],
  cloudSwirl: [pct('rainLyricsV1.warpStrength', 'Strength', 5, 300), pct('rainLyricsV1.warpSpeed', 'Speed', 0, 400), pct('rainLyricsV1.warpScale', 'Scale', 30, 300)],
  warp: [
    seg('rainLyricsV1.fxTarget', 'Warp', [
      ['text', 'Text only'],
      ['video', 'Whole video'],
    ]),
    tg('rainLyricsV1.fxWarpWm', 'Warp the watermark too'),
    ...WARP,
  ],
  paw: [pct('rainLyricsV1.pawSize', 'Size', 40, 300)],
  watermark: [
    seg('rainLyricsV1.wmMode', 'Style', [
      ['v1', 'Watermark v1'],
      ['v2', 'Watermark v2'],
      ['v3', 'Watermark v3'],
    ]),
    when(
      seg('rainLyricsV1.wmPlace', 'Where it sits', [
        ['jump', 'Jumps'],
        ['end', 'End'],
        ['centre', 'Centre'],
        ['start', 'Start'],
        ['random', 'Random'],
        ['gaps', 'Gaps'],
      ]),
      (st) => readPath(st, 'rainLyricsV1.wmMode') !== 'v2'
    ),
    pct('rainLyricsV1.wmSize', 'Size', 40, 300),
    sl('rainLyricsV1.wmEvery', 'On every Nth line', 1, 8),
  ],
};

const RIRI3: Record<string, EffectSetting[]> = {
  glitch: [
    seg('riri3.glitch', 'When', [
      ['sections', 'Sections'],
      ['lines', 'Every line'],
    ]),
    pct('riri3.glitchAmount', 'Strength', 0, 200),
    sl('riri3.glitchFrames', 'Frames', 2, 8),
    sl('riri3.glitchAfterGapSec', 'Also after a pause of', 0, 10, ' s', 0.1, 1),
  ],
  italic: [pct('riri3.italicChance', 'Italic words', 1, 100)],
  outline: [pct('riri3.outline', 'Dark outline', 1, 300)],
  planet: [
    pct('riri3.symbolSize', 'Size', 30, 250),
    sl('riri3.symbolY', 'Height on screen', 55, 98, '%', 0.5, 1),
    sl('riri3.symbolSpeed', 'Spin speed', 0, 360, '°/s'),
    tg('riri3.symbolClockwise', 'Spin clockwise'),
    col('riri3.symbolColor', 'Colour'),
  ],
  watermark: [sl('riri3.wmEvery', 'Every N lines', 0, 12), sl('riri3.wmSec', 'Stays for', 0.2, 4, ' s', 0.1, 1), pct('riri3.wmSize', 'Size', 40, 250)],
};

const OURPLAYLIST: Record<string, EffectSetting[]> = {
  flash: [
    tg('ourplaylist.firstLinePlain', 'First line plain'),
    col('ourplaylist.flashColor', 'Flash colour'),
    pct('ourplaylist.flashOpacity', 'Flash opacity'),
    col('ourplaylist.flashWordColor', 'Word colour'),
    pct('ourplaylist.flashWordOpacity', 'Word opacity'),
    sl('ourplaylist.flashMs', 'Length', 17, 600, 'ms', 0.1, 1),
    sl('ourplaylist.flashTailMs', 'Big word after', 0, 300, 'ms', 0.1, 1),
    pct('ourplaylist.flashWordSize', 'Big word size', 30, 150),
    pct('ourplaylist.flashTracking', 'Big letter spacing', 0, 60),
  ],
  blackFlash: [
    seg('ourplaylist.blackWhen', 'When', [
      ['lines', 'Between lines'],
      ['words', 'Each word'],
      ['white', 'On white flash'],
    ]),
    sl('ourplaylist.blackMs', 'Speed (length)', 17, 500, 'ms'),
    pct('ourplaylist.blackIntensity', 'Intensity'),
  ],
  glow: [sl('ourplaylist.glowRadius', 'Radius', 0, 80), pct('ourplaylist.glowIntensity', 'Intensity'), col('ourplaylist.glowColor', 'Colour')],
  grow: [pct('ourplaylist.lastWordGrow', 'Amount', 1, 100)],
  pop: [pct('ourplaylist.popAmount', 'Pop size', 1, 40), sl('ourplaylist.popMs', 'Pop settle', 30, 600, 'ms', 10)],
  ghost: [sl('ourplaylist.ghostMs', 'Overlap', 1, 150, 'ms')],
  invert: [pct('ourplaylist.invert', 'Amount', 1, 100)],
  blur: [sl('ourplaylist.bgBlur', 'Blur', 0.5, 10, '', 0.5, 1)],
  vignette: [pct('ourplaylist.vignette', 'Amount', 1, 100)],
  endFade: [sl('ourplaylist.endFadeSec', 'Length', 0.05, 3, 's', 0.05, 2)],
};

const OURPLAYLIST2: Record<string, EffectSetting[]> = {
  flicker: [pct('ourplaylist2.flicker', 'Amount', 1, 100)],
  wordExtend: [
    sl('ourplaylist2.extendMinSec', 'Held at least', 0.5, 4, 's', 0.05, 2),
    sl('ourplaylist2.extendRatio', 'Times a typical word', 1, 6, 'x', 0.1, 1),
    pct('ourplaylist2.extendAlpha', 'Repeated letters opacity', 10, 100),
  ],
  wordPop: [
    seg('ourplaylist2.popTarget', 'Which words', [
      ['big', 'Big words'],
      ['last', 'Last word'],
      ['all', 'Every word'],
    ]),
    pct('ourplaylist2.popSize', 'Burst size', 30, 250),
  ],
  liquidV2: [sl('ourplaylist2.liq2Every', 'Drip pace', 0.4, 3, 's', 0.01, 2), pct('ourplaylist2.liq2Length', 'Drip length', 30, 200), sl('ourplaylist2.liq2MaxLen', 'Max drip length', 0.5, 4, '×', 0.1, 1)],
  star: [
    pct('ourplaylist2.symbolSize', 'Size', 30, 800),
    sl('ourplaylist2.symbolPoints', 'Points', 4, 12),
    pct('ourplaylist2.symbolDistance', 'Distance below', 30, 150),
  ],
  starSpin: [sl('ourplaylist2.symbolSpin', 'Spin (negative = other way)', -360, 360, '°/s')],
  blackFlash: [
    seg('ourplaylist2.blackMode', 'Each flash', [
      ['swap', 'Swaps the two colours'],
      ['dim', 'Dims'],
    ]),
    seg('ourplaylist2.blackWhere', 'Flash on', [
      ['lines', 'New lines'],
      ['big', 'Big words'],
      ['both', 'Both'],
      ['continuous', 'Continuous'],
    ]),
    sl('ourplaylist2.blackRate', 'Speed (up to 15 a second; 12 at 24 fps)', 1, 15, '/s', 0.5, 1),
    when(pct('ourplaylist2.blackIntensity', 'Intensity', 0, 100), isNot('ourplaylist2.blackMode', 'swap')),
    when(sl('ourplaylist2.blackMs', 'Burst length', 40, 3000, 'ms', 10), isNot('ourplaylist2.blackWhere', 'continuous')),
  ],
  grunge: [pct('ourplaylist2.grunge', 'Amount', 1, 200)],
  grain: [pct('ourplaylist2.grain', 'Amount', 1, 100)],
  watermark: [
    sl('ourplaylist2.wmEvery', 'On every Nth line', 0, 8),
    pct('ourplaylist2.wmSize', 'Size', 40, 250),
    seg('ourplaylist2.wmPlace', 'Where', [
      ['jump', 'Jumps'],
      ['right', 'Right'],
      ['centre', 'Centre'],
      ['left', 'Left'],
      ['around', 'Around'],
    ]),
  ],
};

const KENN: Record<string, EffectSetting[]> = {
  split: [pct('kenn.splitChance', 'Split chance')],
  circle: [pct('kenn.circleChance', 'Circle chance')],
  squeeze: [pct('kenn.squeezeChance', 'Squeeze chance')],
  script: [pct('kenn.scriptChance', 'Script chance'), col('kenn.scriptColor', 'Script colour')],
  ghost: [pct('kenn.ghostChance', 'Ghost lines'), pct('kenn.ghostAlpha', 'Ghost strength', 0, 60)],
  wobble: [pct('kenn.wobble', 'Amount', 1, 100)],
  grain: [pct('kenn.grain', 'Amount', 1, 100)],
  watermark: [
    seg('kenn.wmMode', 'When', [
      ['giant', 'Giant words'],
      ['always', 'Always'],
    ]),
    pct('kenn.wmSize', 'Size', 40, 250),
  ],
};

const NATLUS: Record<string, EffectSetting[]> = {
  echo: [pct('natlus.echoBlur', 'Echo blur', 0, 300), pct('natlus.echoStrength', 'Echo strength')],
  drift: [pct('natlus.drift', 'Amount', 1, 300)],
  lean: [pct('natlus.lean', 'Amount', 1, 100)],
  fadeIn: [sl('natlus.fadeMs', 'Fade in', 1, 1500, ' ms')],
  fadeOut: [sl('natlus.outMs', 'Fade out', 1, 1500, ' ms')],
  flicker: [pct('natlus.flicker', 'Amount', 1, 100)],
  grain: [pct('natlus.grain', 'Amount', 1, 100)],
  dots: [sl('natlus.gapMin', 'Shortest gap', 0.3, 10, ' s', 0.1, 1), sl('natlus.gapFlipSec', 'Flip every', 0, 10, ' s', 0.05, 2)],
  watermark: [pct('natlus.wmChance', 'On phrases'), pct('natlus.wmSize', 'Size', 40, 250)],
  invert: [
    seg('natlus.invertBy', 'Invert by', [
      ['line', 'Line'],
      ['word', 'Word'],
    ]),
  ],
};

const EVX: Record<string, EffectSetting[]> = {
  tilt: [
    pct('evx.tilt', 'Amount', 1, 250),
    seg('evx.tiltEvery', 'Tilt every', [
      [1, 'Every line'],
      [2, '2'],
      [3, '3'],
      [4, '4'],
      [5, '5'],
      [6, '6'],
    ]),
    sl('evx.tiltSec', 'Tilt time (max)', 0.3, 6, ' s', 0.1, 1),
    seg('evx.tiltSide', 'Side', [
      ['alternate', 'Alternate'],
      ['right', 'Right'],
      ['left', 'Left'],
    ]),
    tg('evx.tiltSettle', 'Settle before last word'),
  ],
  camera: [
    pct('evx.camera', 'Amount', 1, 200),
    seg('evx.cameraMode', 'Move', [
      ['smooth', 'Smooth'],
      ['instant', 'Instant'],
      ['still', 'Still'],
    ]),
    when(tg('evx.tiltSettle', 'Settle before last word'), is('evx.cameraMode', 'smooth')),
  ],
  pushIn: [pct('evx.pushIn', 'Amount', 1, 100)],
  flicker: [pct('evx.flickerChance', 'Flicker on later words')],
  echo: [pct('evx.echoBlur', 'Echo blur', 0, 300), pct('evx.echoStrength', 'Echo strength')],
  vignette: [pct('evx.vignette', 'Amount', 1, 100)],
  fadeIn: [sl('evx.fadeMs', 'Fade in', 1, 1000, ' ms')],
  midFlip: [sl('evx.midFlipSec', 'Flip every', 0.05, 10, ' s', 0.05, 2)],
  dots: [sl('evx.gapMin', 'Shortest gap', 0.3, 10, ' s', 0.1, 1), sl('evx.gapFlipSec', 'Flip every', 0, 10, ' s', 0.05, 2)],
  watermark: [pct('evx.wmChance', 'On phrases'), pct('evx.wmSize', 'Size', 40, 250)],
  invert: [
    seg('evx.invertBy', 'Invert by', [
      ['auto', 'Line + breaths'],
      ['line', 'Line'],
      ['word', 'Word'],
    ]),
  ],
};
const EVX2: Record<string, EffectSetting[]> = {
  glide: [pct('evx2.glide', 'Amount', 1, 200)],
  slide: [pct('evx2.slide', 'Amount', 1, 200)],
  pushIn: [pct('evx2.pushIn', 'Amount', 1, 100)],
  flicker: [pct('evx2.flickerChance', 'Flicker chance')],
  echo: [pct('evx2.echoStrength', 'Echo strength'), pct('evx2.echoBlur', 'Echo blur', 0, 300), pct('evx2.echoScale', 'Echo size', 100, 200), pct('evx2.echoShift', 'Echo offset', 0, 200)],
  vignette: [pct('evx2.vignette', 'Amount', 1, 100)],
  fadeIn: [sl('evx2.fadeMs', 'Fade in', 1, 1000, ' ms')],
  dots: [sl('evx2.gapMin', 'Shortest gap', 0.3, 10, ' s', 0.1, 1), sl('evx2.gapFlipSec', 'Flip every', 0, 10, ' s', 0.05, 2)],
  watermark: [pct('evx2.wmChance', 'On phrases'), pct('evx2.wmSize', 'Size', 40, 250)],
  invert: [
    seg('evx2.invertBy', 'Invert by', [
      ['word', 'Word'],
      ['line', 'Line'],
    ]),
    sl('evx2.flipLeadMs', 'Flip ahead', 0, 500, ' ms'),
  ],
};

const SIREROK2: Record<string, EffectSetting[]> = {
  wordKick: [pct('sirErokV2.wordKick', 'Blur', 0, 200), sl('sirErokV2.rowLen', 'Longest row', 2, 10, ' em', 0.1, 1), sl('sirErokV2.maxWords', 'Max words on screen', 1, 10, '', 1, 0), sl('sirErokV2.maxRows', 'Max rows', 1, 5, '', 1, 0)],
  stretch: [
    pct('sirErokV2.stretchIntensity', 'Intensity', 0, 100),
    pct('sirErokV2.stretchSpeed', 'Speed', 25, 300),
    seg('sirErokV2.stretchScope', 'Stretches', [
      ['block', 'Whole block'],
      ['word', 'New word only'],
    ]),
  ],
  moveGlow: [sl('sirErokV2.moveGlowStrength', 'Strength', 0, 100, '%', 1, 0)],
  swing: [pct('sirErokV2.swing', 'Swing', 0, 300), sl('sirErokV2.swingSpeed', 'Speed', 0.25, 3, 'x', 0.05, 2)],
  sway: [pct('sirErokV2.sway', 'Sway', 0, 300)],
  persp: [pct('sirErokV2.persp', '3D turn', 0, 250), sl('sirErokV2.textRoll', 'Roll', -15, 15, '°', 0.5, 1)],
  frameCam: [
    pct('sirErokV2.frameCamStrength', 'Strength', 0, 200),
    pct('sirErokV2.frameCamSpeed', 'Speed', 25, 200),
    seg('sirErokV2.frameCamVersion', 'Movement', [
      ['v2', 'Wobble v2'],
      ['v1', 'riri v1'],
    ]),
  ],
  camera: [pct('sirErokV2.camAmount', 'Amplitude', 0, 300), sl('sirErokV2.camSpeed', 'Speed', 0.25, 3, 'x', 0.05, 2), pct('sirErokV2.camStrength', 'Camera strength', 0, 200)],
  spin: [sl('sirErokV2.spin', 'Speed', 0, 400, '°/s', 1, 0)],
  cdStyle: [
    seg('sirErokV2.cdStyle', 'CD style', [
      ['classic', 'Classic'],
      ['xray', 'X-ray Glass'],
      ['gold', 'Gold Tray'],
      ['amethyst', 'Amethyst Crest'],
      ['frost', 'Frost Tray'],
      ['outline', 'Clear Outline'],
      ['chrome', 'Chrome X-Frame'],
      ['smoke', 'Smoke Tray'],
      ['rosegold', 'Rose Gold Filigree'],
      ['obsidian', 'Obsidian Silver'],
      ['glacier', 'Glacier Ice'],
      ['kawaii', 'Pink Kawaii'],
      ['serpent', 'Matte Black Serpent'],
      ['cyber', 'Cyber Neon'],
      ['marble', 'Carrara Marble'],
      ['magma', 'Magma Lava'],
    ]),
  ],
  handle: [pct('sirErokV2.handleSize', 'Size', 40, 220), tg('sirErokV2.handleHideAt', 'Without the "@"')],
  wave: [pct('sirErokV2.waveAmp', 'Height', 0, 250)],
  intro: [sl('sirErokV2.introSec', 'Length', 0, 2, ' s', 0.05, 2)],
};

const PER_STYLE: Partial<Record<LyricAnimationStyle, Record<string, EffectSetting[]>>> = {
  'kinetic-flip': CLASSIC,
  editorial: CLASSIC,
  'riri-v4': CLASSIC,
  'boxed-narrow': CLASSIC,
  'ilham-v1': FX_COMMON,
  'ilham-v1-glow': FX_COMMON,
  'riri-v2': FX_COMMON,
  'ilham-v2': FX_COMMON,
  'riri-v1': RIRI,
  'primo-v1': PRIMO,
  'thunderclouds-v1': THUNDER1,
  'thunderclouds-v2': THUNDER2,
  'riri-v3': RIRI3,
  'vibey-v1': VIBEY1,
  'rincvz-v1': RINCVZ1,
  'ezret-v1': EZRET1,
  'sir-erok-v1': SIREROK1,
  'sir-erok-v2': SIREROK2,
  'rain-lyrics-v1': RAINLYRICS1,
  'ilham-v3': ILHAM3,
  'ilham-v5': ILHAM5,
  'typography-edit-v1': TYPO1,
  'typography-edit-v2': TYPO2,
  'typography-edit-v3': TYPO3,
  'typography-edit-v4': TYPO4,
  'typography-edit-v5': TYPO5,
  'ourplaylist-v1': OURPLAYLIST,
  'ourplaylist-v2': OURPLAYLIST2,
  'kenn-v1': KENN,
  'natlusmd-v1': NATLUS,
  'evxlyrics-v1': EVX,
  'evxlyrics-v2': EVX2,
};

/**
 * Effects whose switch is the whole effect: the style saves nothing else for them (listed so the
 * tests can tell a deliberate gap from a forgotten one).
 */
export const NO_SETTINGS = new Set<string>([
  'sir-erok-v2:wait',
  'typography-edit-v5:tunnel',
  'typography-edit-v5:bigStar',
  'kinetic-flip:sheen',
  'editorial:sheen',
  'riri-v4:sheen',
  'riri-v4:symbolMotion',
  'riri-v4:wmTyping',
  'boxed-narrow:sheen',
  'kinetic-flip:symbolMotion',
  'editorial:symbolMotion',
  'boxed-narrow:symbolMotion',
  'kinetic-flip:wmTyping',
  'editorial:wmTyping',
  'boxed-narrow:wmTyping',
  'ilham-v1:wmTyping',
  'ilham-v1-glow:wmTyping',
  'riri-v2:wmTyping',
  'ilham-v2:wmTyping',
  'ourplaylist-v1:wmTyping',
  'riri-v1:intro',
  'primo-v1:recentre',
  'primo-v1:mono',
  'primo-v1:screws',
  'thunderclouds-v1:mono',
  'thunderclouds-v2:flipOnText',
  'thunderclouds-v2:videoMono',
  'riri-v3:flipOnWords',
  'vibey-v1:flipOnWords',
  'rincvz-v1:flip',
  'rincvz-v1:holdFlips',
  'rincvz-v1:tilde',
  'ezret-v1:grow',
  'ezret-v1:endFade',
  'rain-lyrics-v1:flipWords',
  'ourplaylist-v2:flipOnWords',
  'primo-v1:sticker',
  'primo-v1:intro',
  'thunderclouds-v1:intro',
  'thunderclouds-v1:outro',
  'thunderclouds-v2:wmOnDark',
  'riri-v3:flicker',
  'riri-v3:ghostFrame',
  'riri-v3:planetRise',
  'ourplaylist-v2:endFade',
  'ourplaylist-v2:wmDashes',
  'kenn-v1:echo',
  'kenn-v1:build',
  'kenn-v1:outline',
  'natlusmd-v1:syllables',
  'evxlyrics-v1:wmFlicker',
  'evxlyrics-v2:wmFlicker',
]);

/** Every setting an effect reveals when on (empty when the switch is the whole effect). */
export function effectSettingsFor(styleId: LyricAnimationStyle | string | undefined, effectId: string): EffectSetting[] {
  if (!styleId) return [];
  const own = PER_STYLE[styleId as LyricAnimationStyle]?.[effectId];
  if (own) return own;
  if (NO_SETTINGS.has(`${styleId}:${effectId}`)) return [];
  return SHARED[effectId] ?? [];
}

/** The settings visible right now (each `when` checked against the current style). */
export function visibleEffectSettings(style: Style, effect: StyleEffect): EffectSetting[] {
  return effectSettingsFor(style.animationStyle, effect.id).filter((s) => !s.when || s.when(style));
}

/**
 * A slider that also drives the effect's own on / off value and starts at the "off" value starts one
 * step above it instead, so dragging it cannot collapse the section under the user's thumb.
 */
export function sliderBounds(effect: StyleEffect, s: SliderSetting): { min: number; max: number } {
  const part = effect.parts.find((p) => p.path === s.path);
  if (part && typeof part.off === 'number' && s.min === part.off) return { min: part.off + (s.step ?? 1), max: s.max };
  return { min: s.min, max: s.max };
}

/** The value a control shows (numbers clamped into the slider's range). */
export function settingValue(style: Style, s: EffectSetting): unknown {
  return readPath(style, s.path);
}

/** The onUpdateStyle patch that sets one revealed setting (only the changed top-level field). */
export function settingPatch(style: Style, path: string, value: unknown): Partial<Style> {
  const next = writePath(style, path, value);
  const head = path.split('.')[0];
  return { [head]: (next as unknown as Record<string, unknown>)[head] } as Partial<Style>;
}

/** Every (style, effect) pair that has a switch, for tests and the audit list. */
export function allEffectPairs(): Array<{ styleId: LyricAnimationStyle; effect: StyleEffect }> {
  return (Object.keys(PER_STYLE) as LyricAnimationStyle[]).flatMap((styleId) => effectsFor(styleId).map((effect) => ({ styleId, effect })));
}
