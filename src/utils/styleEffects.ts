/**
 * "Effects" on / off switches and "Reset all effects" for every video style (Style tab).
 *
 * Nothing here adds a setting: each switch drives settings the style already has. OFF writes the
 * value that disables the effect (0, false, 'off', 'none'); ON restores the user's last value from
 * this session, otherwise the style's reference (default) value, otherwise a sensible "on" value for
 * effects that are off in the reference look. Values are written exactly the way the style's own
 * panel writes them (nested settings as one whole object), so they save through the normal
 * auto-save path and add no Firestore keys.
 *
 * "Reset all effects" puts every look setting of the active style back to its reference defaults
 * while keeping what the user made: typed watermark / sticker / word lists, uploaded photos, CD
 * images, background videos and clips, cut points, an uploaded font that is selected, the censor
 * choice and the style's aspect ratio.
 */
import type { LyricAnimationStyle, LyricStyleConfig } from '../types/studio';
import { presetDefaults } from './styleSettings';
import { evxSettings } from './evxStyle';
import { evx2Settings } from './evx2Style';
import { natlusSettings } from './natlusStyle';
import { kennSettings } from './kennStyle';
import { primoSettings } from './primoStyle';
import { thunder1Settings } from './thunder1Style';
import { thunder2Settings } from './thunder2Style';
import { riri3Settings } from './riri3Style';
import { vibeyV1Settings } from './vibeyV1Style';
import { rincvzV1Settings } from './rincvzV1Style';
import { sirErokV1Settings } from './sirErokV1Style';
import { sirErokV2Settings } from './sirErokV2Style';
import { rainLyricsV1Settings } from './rainLyricsV1Style';
import { ourplaylist2Settings } from './ourplaylist2Style';
import { ourplaylistSettings } from './ourplaylistStyle';
import { ririSettings } from './ririStyle';
import { ilhamFxSettings } from './ilhamFx';
import { normalizeDeepGlow } from './deepGlow';
import { wordFinisherSettings } from './wordFinisher';
import { raindropSettings } from './raindrops';
import { galaxySettings } from './galaxy';
import { ilhamV3Settings } from './ilhamV3Style';
import { ilhamV5Settings } from './ilhamV5Style';
import { typographyEditV1Settings } from './typographyEditV1Style';
import { typographyEditV2Settings } from './typographyEditV2Style';
import { typographyEditV3Settings } from './typographyEditV3Style';
import { typographyEditV4Settings } from './typographyEditV4Style';
import { typographyEditV5Settings } from './typographyEditV5Style';
import { tiktokWmSettings } from './tiktokWatermark';
import { fractalWarpV2Settings } from './fractalWarpV2';
import { ezretV1Settings } from './ezretV1Style';
import { ourplaylist3Settings } from './ourplaylist3Style';
import { ourplaylist4Settings } from './ourplaylist4Style';
type Style = LyricStyleConfig;
type Obj = Record<string, unknown>;
/** Nested settings fields: how to read the full (filled-in) settings object. */
const NESTED: Record<string, (s: Style) => Obj> = {
  ezretV1: (s) => ezretV1Settings(s) as unknown as Obj,
  evx: (s) => evxSettings(s) as unknown as Obj,
  evx2: (s) => evx2Settings(s) as unknown as Obj,
  natlus: (s) => natlusSettings(s) as unknown as Obj,
  kenn: (s) => kennSettings(s) as unknown as Obj,
  primo: (s) => primoSettings(s) as unknown as Obj,
  thunder1: (s) => thunder1Settings(s) as unknown as Obj,
  thunder2: (s) => thunder2Settings(s) as unknown as Obj,
  riri3: (s) => riri3Settings(s) as unknown as Obj,
  vibeyV1: (s) => vibeyV1Settings(s) as unknown as Obj,
  rincvzV1: (s) => rincvzV1Settings(s) as unknown as Obj,
  sirErokV1: (s) => sirErokV1Settings(s) as unknown as Obj,
  sirErokV2: (s) => sirErokV2Settings(s) as unknown as Obj,
  rainLyricsV1: (s) => rainLyricsV1Settings(s) as unknown as Obj,
  ilhamV3: (s) => ilhamV3Settings(s) as unknown as Obj,
  ilhamV5: (s) => ilhamV5Settings(s) as unknown as Obj,
  typographyEditV1: (s) => typographyEditV1Settings(s) as unknown as Obj,
  typographyEditV2: (s) => typographyEditV2Settings(s) as unknown as Obj,
  typographyEditV3: (s) => typographyEditV3Settings(s) as unknown as Obj,
  typographyEditV4: (s) => typographyEditV4Settings(s) as unknown as Obj,
  typographyEditV5: (s) => typographyEditV5Settings(s) as unknown as Obj,
  ourplaylist2: (s) => ourplaylist2Settings(s) as unknown as Obj,
  ourplaylist3: (s) => ourplaylist3Settings(s) as unknown as Obj,
  ourplaylist4: (s) => ourplaylist4Settings(s) as unknown as Obj,
  ourplaylist: (s) => ourplaylistSettings(s) as unknown as Obj,
  riri: (s) => ririSettings(s) as unknown as Obj,
  ilhamFx: (s) => ilhamFxSettings(s) as unknown as Obj,
  deepGlow: (s) => normalizeDeepGlow(s.deepGlow) as unknown as Obj,
  finisher: (s) => wordFinisherSettings(s) as unknown as Obj,
  raindrops: (s) => raindropSettings(s) as unknown as Obj,
  galaxy: (s) => galaxySettings(s) as unknown as Obj,
  tiktokWm: (s) => tiktokWmSettings(s) as unknown as Obj,
  fractalWarpV2: (s) => fractalWarpV2Settings(s) as unknown as Obj,
};

export interface EffectPart {
  /** 'topLevelKey', 'nested.key' or 'nested.sub.key' (e.g. 'ilhamFx.fractal.enabled'). */
  path: string;
  /** The value that switches the effect off. */
  off: unknown;
  /** Value used to switch on when the reference value is itself "off" and there is no memory. */
  on?: unknown;
}

/** The filled-in nested settings object for a nested field (e.g. `sirErokV2`, `deepGlow`), or undefined. */
export function nestedSettings(style: Style, field: string): Obj | undefined {
  const getter = NESTED[field];
  return getter ? getter(style) : undefined;
}

export interface StyleEffect {
  id: string;
  label: string;
  /** One plain line on what it does. */
  hint: string;
  parts: EffectPart[];
}

// ---- reading / writing a path ---------------------------------------------------------------------

export function readPath(style: Style, path: string): unknown {
  const [head, ...rest] = path.split('.');
  if (rest.length === 0) {
    const v = (style as unknown as Obj)[head];
    return v !== undefined ? v : (presetDefaults(style.animationStyle) as unknown as Obj)[head];
  }
  const getter = NESTED[head];
  let cur: unknown = getter ? getter(style) : (style as unknown as Obj)[head];
  for (const k of rest) cur = cur && typeof cur === 'object' ? (cur as Obj)[k] : undefined;
  return cur;
}

/** The style with one path set, written as the panels write it (whole nested object). */
export function writePath(style: Style, path: string, value: unknown): Style {
  const [head, ...rest] = path.split('.');
  if (rest.length === 0) return { ...style, [head]: value } as Style;
  const getter = NESTED[head];
  const base: Obj = { ...(getter ? getter(style) : ((style as unknown as Obj)[head] as Obj) ?? {}) };
  let node = base;
  for (let i = 0; i < rest.length - 1; i++) {
    const k = rest[i];
    node[k] = { ...((node[k] as Obj) ?? {}) };
    node = node[k] as Obj;
  }
  node[rest[rest.length - 1]] = value;
  return { ...style, [head]: base } as Style;
}

/** The patch (changed top-level fields only) that turns `from` into `to`. */
function diffPatch(from: Style, to: Style): Partial<Style> {
  const out: Obj = {};
  const a = from as unknown as Obj;
  const b = to as unknown as Obj;
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (k === 'animationStyle') continue;
    if (a[k] !== b[k]) out[k] = b[k];
  }
  return out as Partial<Style>;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ---- shared effects ------------------------------------------------------------------------------

const FINISHER: StyleEffect = {
  id: 'finisher',
  label: 'Word finisher',
  hint: 'Adds a mark like "per-" while each word is sung.',
  parts: [{ path: 'finisher.mode', off: 'none', on: 'typing' }],
};
const DEEP_GLOW: StyleEffect = {
  id: 'deepGlow',
  label: 'Deep glow',
  hint: 'Soft bloom around the bright parts of the frame.',
  parts: [{ path: 'deepGlow.enabled', off: false, on: true }],
};
const WARP: StyleEffect = {
  id: 'warp',
  label: 'Fractal warp',
  hint: 'Wavy, watery distortion over the whole video.',
  parts: [{ path: 'fractalWarpEnabled', off: false, on: true }],
};
const WARP_V2: StyleEffect = {
  id: 'warpV2',
  label: 'Fractal warp v2',
  hint: 'Smoother, more organic fractal ripple that flows like water.',
  parts: [{ path: 'fractalWarpV2.enabled', off: false, on: true }],
};
const SHARED_WM: StyleEffect = {
  id: 'watermark',
  label: 'Watermark',
  hint: 'Shows your handle on the video.',
  parts: [{ path: 'watermarkMode', off: 'off', on: 'always' }],
};
const SHARED_WM_TYPING: StyleEffect = {
  id: 'wmTyping',
  label: 'Watermark typing',
  hint: 'The handle types itself out with a blinking cursor.',
  parts: [{ path: 'watermarkTyping', off: false, on: true }],
};
const fxRidges = (hint: string): StyleEffect => ({
  id: 'ridges',
  label: 'Fractal ridges',
  hint,
  parts: [{ path: 'ilhamFx.fractal.enabled', off: false, on: true }],
});
const fxFade: StyleEffect = { id: 'fadeOut', label: 'Text fade-out', hint: 'Lines fade away instead of cutting.', parts: [{ path: 'ilhamFx.fadeOut', off: 0, on: 0.3 }] };
const fxGlow: StyleEffect = { id: 'glow', label: 'Lyric glow', hint: 'Coloured glow around the lyrics.', parts: [{ path: 'ilhamFx.glow', off: 0, on: 60 }] };

const toggle = (id: string, label: string, hint: string, path: string, on: unknown = true, off: unknown = false): StyleEffect => ({
  id,
  label,
  hint,
  parts: [{ path, off, on }],
});
const amount = (id: string, label: string, hint: string, path: string, on: number): StyleEffect => ({ id, label, hint, parts: [{ path, off: 0, on }] });

const CLASSIC: StyleEffect[] = [
  toggle('invert', 'Auto-invert colours', 'Text and background swap colours as words land.', 'autoInvertEnabled'),
  toggle('flash', 'Flash', 'Black strobe flashes on the beat.', 'blackFlashEnabled'),
  toggle('sheen', 'Pearl sheen', 'A soft metallic shine across the words.', 'textSheen'),
  toggle('symbol', 'Bottom symbol', 'A small symbol under the lyrics.', 'bottomSymbol', 'star', 'none'),
  { id: 'symbolMotion', label: 'Symbol spin & bounce', hint: 'The symbol spins and bounces to the beat.', parts: [{ path: 'symbolSpin', off: false, on: true }, { path: 'symbolBeatBounce', off: false, on: true }] },
  SHARED_WM,
  SHARED_WM_TYPING,
  WARP,
  WARP_V2,
  DEEP_GLOW,
  FINISHER,
];

/** Raindrops (v1 / v2 / v3): a shared post effect over the frame of every style (raindrops.ts, rain/). */
const RAIN: StyleEffect = {
  id: 'rain',
  label: 'Raindrops',
  hint: 'Rain on a window in front of the video (Raindrops v1, v2 or v3).',
  parts: [{ path: 'raindrops.enabled', off: false, on: true }],
};

/** Galaxy particles: a shared starfield on every style (galaxy.ts, the React Bits "Galaxy" shader). */
const GALAXY: StyleEffect = {
  id: 'galaxy',
  label: 'Galaxy particles',
  hint: 'A twinkling starfield galaxy you fly through, behind or over the lyrics.',
  parts: [{ path: 'galaxy.enabled', off: false, on: true }],
};

/** Each style's own effect switches (the shared ones every style has are added below). */
const OWN_EFFECTS: Partial<Record<LyricAnimationStyle, StyleEffect[]>> = {
  'kinetic-flip': CLASSIC,
  editorial: CLASSIC,
  'riri-v4': CLASSIC,
  'boxed-narrow': [
    ...CLASSIC.slice(0, 3),
    toggle('motionBlur', 'Motion blur', 'Words smear as they move in.', 'boxedNarrowMotionBlurEnabled'),
    ...CLASSIC.slice(3),
  ],
  'ilham-v1': [
    fxRidges('Thin flowing lines through the lyrics.'),
    amount('bgMotion', 'Background motion', 'Photos drift like a hand-held camera.', 'ilhamFx.bgMotion', 50),
    SHARED_WM,
    SHARED_WM_TYPING,
    WARP,
    WARP_V2,
    DEEP_GLOW,
    FINISHER,
  ],
  'ilham-v1-glow': [
    fxGlow,
    amount('expand', 'Text expand', 'Letters slowly spread apart.', 'ilhamFx.expand', 60),
    amount('float', 'Float / sway', 'Lyrics gently float and sway.', 'ilhamFx.float', 50),
    amount('particles', 'Particles', 'Sparkles in the colour row.', 'ilhamFx.particles', 35),
    amount('seams', 'Glass seams', 'Cracked-glass seams across the frame.', 'ilhamFx.ridges', 50),
    fxRidges('Thin flowing lines through the lyrics.'),
    fxFade,
    SHARED_WM,
    SHARED_WM_TYPING,
    DEEP_GLOW,
    FINISHER,
  ],
  'riri-v2': [
    fxGlow,
    amount('expand', 'Text expand', 'The big background copy grows.', 'ilhamFx.expand', 50),
    fxRidges('Flowing lines through the big text.'),
    fxFade,
    SHARED_WM,
    SHARED_WM_TYPING,
    DEEP_GLOW,
    FINISHER,
  ],
  'ilham-v2': [
    fxGlow,
    toggle('palette', 'Colour palette', 'A new colour on every phrase.', 'ilhamFx.palette'),
    amount('expand', 'Text expand', 'Letters spread apart.', 'ilhamFx.expand', 50),
    amount('bounce', 'Bounce, sway & tilt', 'Lyrics bob and tilt.', 'ilhamFx.bounce', 50),
    amount('zoom', 'Zoom in / out', 'Text grows each line.', 'ilhamFx.zoom', 50),
    amount('warp', 'Wave warp', 'The whole video ripples.', 'ilhamFx.warp', 50),
    amount('hud', 'Glitch HUD', 'Matrix-style glitch background.', 'ilhamFx.hud', 60),
    amount('whiteFlash', 'White flash phrases', 'Some phrases flash white.', 'ilhamFx.invertEvery', 6),
    fxRidges('Flowing lines through the lyrics and big text.'),
    fxFade,
    SHARED_WM,
    SHARED_WM_TYPING,
    DEEP_GLOW,
    FINISHER,
  ],
  'riri-v1': [
    amount('camera', 'Camera move', 'The camera drifts around the CD player.', 'riri.cameraMotion', 100),
    amount('spin', 'CD spin', 'The disc spins.', 'riri.spinRpm', 4.45),
    toggle('ornament', 'Ornament', 'Decoration around the player.', 'riri.ornament', 'ornate', 'none'),
    amount('camGlow', 'Camera glow', 'Glow that follows the camera.', 'riri.cameraGlow', 50),
    amount('textGlow', 'Text glow', 'Glow around the lyrics.', 'riri.textGlow', 60),
    amount('motionBlur', 'Motion blur', 'Blur when the camera moves.', 'riri.motionBlur', 50),
    amount('beatPulse', 'Beat pulse', 'The picture pulses on the beat.', 'riri.beatPulse', 50),
    toggle('intro', 'Intro & outro', 'Ring intro at the start and end.', 'riri.intro'),
    SHARED_WM,
    DEEP_GLOW,
    FINISHER,
  ],
  'primo-v1': [
    toggle('camera', 'Camera move', 'The camera drifts around the CD case.', 'primo.camera'),
    amount('spin', 'CD spin', 'The disc spins.', 'primo.spinRpm', 6.8),
    amount('motionBlur', 'Motion blur', 'Blur when the camera moves.', 'primo.motionBlur', 50),
    amount('camGlow', 'Move glow', 'Glow while the camera moves.', 'primo.camGlow', 50),
    amount('textGlow', 'Lyric glow', 'Glow around the lyrics.', 'primo.textGlow', 60),
    amount('smear', 'Side smear', 'Words smear in sideways.', 'primo.hSmear', 100),
    toggle('recentre', 'Block slides to centre', 'The text block glides to stay centred.', 'primo.recentre'),
    amount('slideBlur', 'Slide motion blur', 'Blur while the block slides.', 'primo.vSmear', 100),
    toggle('mono', 'Black & white picture', 'Your CD picture in black and white.', 'primo.mono'),
    toggle('screws', 'Screws', 'Screws on the case.', 'primo.screws'),
    toggle('sticker', 'Warning sticker', 'The parental-advisory sticker.', 'primo.sticker'),
    toggle('watermark', 'Watermark', 'Shows your handle on the video.', 'primo.wmShow'),
    toggle('intro', 'Intro & ending', 'Ring and flash at the start, reversed at the end.', 'primo.intro'),
    FINISHER,
  ],
  'thunderclouds-v1': [
    toggle('zoom', 'Case zoom', 'The case breathes in and out.', 'thunder1.zoom'),
    amount('shake', 'Hand shake', 'A hand-held camera shake.', 'thunder1.shake', 100),
    amount('textMotion', 'Lyric motion', 'Lyrics move with the camera.', 'thunder1.textMotion', 100),
    amount('glow', 'Lyric glow', 'Glow around the lyrics.', 'thunder1.glow', 100),
    amount('spin', 'CD spin', 'The disc spins.', 'thunder1.spinRpm', 19.4),
    toggle('mono', 'Black & white picture', 'Your CD picture in black and white.', 'thunder1.mono'),
    toggle('sticker', 'Sticker', 'The sticker on the case.', 'thunder1.sticker', 'label', 'none'),
    toggle('watermark', 'Watermark', 'Shows your handle under the CD.', 'thunder1.wmShow'),
    amount('wmGlow', 'Watermark glow', 'Glow around the handle.', 'thunder1.wmGlow', 100),
    toggle('intro', 'Intro', 'Ring and flash at the start.', 'thunder1.intro'),
    toggle('outro', 'Ending fade', 'Fade to black at the end.', 'thunder1.outro'),
  ],
  'thunderclouds-v2': [
    toggle('slam', 'First word slam', 'The first word slams in big.', 'thunder2.slam'),
    amount('sway', 'Sway', 'The line sways in a slow loop.', 'thunder2.sway', 100),
    amount('swayZoom', 'Depth zoom', 'The line zooms in and out with the sway.', 'thunder2.swayZoom', 100),
    amount('drift', 'Word drift', 'Words drift as they appear.', 'thunder2.drift', 100),
    toggle('flipOnText', 'Flip on every word', 'White / black flips on each new word.', 'thunder2.flipOnText'),
    amount('shimmer', 'Shimmer', 'The white flips shimmer.', 'thunder2.shimmer', 100),
    toggle('videoMono', 'Black & white video', 'Night video in black and white.', 'thunder2.videoMono'),
    toggle('watermark', 'Watermark', 'Shows your handle by the words.', 'thunder2.wmShow'),
    toggle('wmOnDark', 'Watermark on flips', 'Also show the handle on the black flips.', 'thunder2.wmOnDark'),
  ],
  'typography-edit-v1': [
    toggle('land', 'Words land grey', 'A new word lands light and darkens to the text colour.', 'typographyEditV1.landOn'),
    toggle('roll', 'Turned blocks', 'Some lines sit turned 90 / 180 / 30 deg; the camera rolls to them.', 'typographyEditV1.rollOn'),
    toggle('underline', 'Underline bar', 'A thick bar under the first line (or every line).', 'typographyEditV1.underline', 'first', 'off'),
    toggle('intro', 'Intro strokes', 'A diagonal stroke and a bar sweep in before the first lyric.', 'typographyEditV1.introOn'),
    toggle('camBlur', 'Camera blur', 'Motion blur while the camera glides fast.', 'typographyEditV1.camBlurOn'),
    toggle('drift', 'Camera drift', 'A slow push-in and sway while a word holds.', 'typographyEditV1.driftOn'),
    toggle('watermark', 'Watermark', 'Your handle, small, at the bottom.', 'typographyEditV1.wmShow'),
  ],
  'typography-edit-v2': [
    toggle('letters', 'Letters fly in', 'Each letter flies in from the distance, one after another.', 'typographyEditV2.letterOn'),
    toggle('orbit', '3D orbit', 'Each line floats tilted in 3D and slowly turns.', 'typographyEditV2.orbitOn'),
    toggle('exit', 'Fly past', 'The old line flies past the camera when the next arrives.', 'typographyEditV2.exitOn'),
    toggle('bokeh', 'Bokeh', 'White dots drifting at the camera, out of focus.', 'typographyEditV2.bokehOn'),
    toggle('stars', 'Stars', 'Small outline stars, and a big glowing star behind some lines.', 'typographyEditV2.starsOn'),
    toggle('accent', 'Yellow & red accent', 'A yellow extruded word lies down as a floor under a red word.', 'typographyEditV2.accentOn'),
    toggle('red', 'Red word', 'One word of a line in red.', 'typographyEditV2.redWordOn'),
    amount('glow', 'Lyric glow', 'Soft glow around the letters.', 'typographyEditV2.glow', 60),
    amount('vignette', 'Vignette', 'Darker corners.', 'typographyEditV2.vignette', 55),
    toggle('watermark', 'Watermark', 'Your handle, small, bottom left.', 'typographyEditV2.wmShow'),
  ],
  'typography-edit-v3': [
    toggle('cascade', 'Letter cascade', 'Letters type in one by one, growing from small.', 'typographyEditV3.cascadeOn'),
    toggle('roll', 'Turn', 'Each card sits turned and keeps turning slowly.', 'typographyEditV3.rollOn'),
    toggle('persp', 'Perspective', 'Cards tilt in 3D, one end nearer.', 'typographyEditV3.perspOn'),
    toggle('whip', 'Whip exit', 'The card whips on, grows and fades grey.', 'typographyEditV3.whipOn'),
    toggle('shatter', 'Break apart', 'A long last word breaks apart and spins away.', 'typographyEditV3.shatterOn'),
    amount('smear', 'Motion smear', 'Smeared copies while a card whips away.', 'typographyEditV3.smear', 55),
    toggle('sig', 'Signature', 'A handwritten signature after the last line.', 'typographyEditV3.sigOn'),
    toggle('watermark', 'Watermark', 'Your handle, small, at the bottom.', 'typographyEditV3.wmShow'),
  ],
  'typography-edit-v4': [
    toggle('spin', 'Spin-zoom in', 'A card grows from tiny while it turns upright.', 'typographyEditV4.spinIn'),
    toggle('flip', 'Flip in', 'A card flips over into place.', 'typographyEditV4.flipIn'),
    toggle('spread', 'Letters converge', 'Letters start spread out and close up.', 'typographyEditV4.spreadIn'),
    toggle('tilt', '3D tilt', 'Cards hold tilted in perspective and keep turning.', 'typographyEditV4.tiltOn'),
    toggle('swing', 'Long-hold swing', 'A long word swings round its vertical axis.', 'typographyEditV4.swingOn'),
    toggle('shade', 'Turn shading', 'A card dims as it turns away.', 'typographyEditV4.shadeOn'),
    toggle('fly', 'Fly at camera', 'A card leaves by flying at the camera.', 'typographyEditV4.flyOut'),
    toggle('portal', 'Dive through letters', 'The camera dives through an O / D / A into the next words.', 'typographyEditV4.portalOn'),
    toggle('rewind', 'Rewind ending', 'The end plays backwards, fast.', 'typographyEditV4.rewindOn'),
    amount('smear', 'Motion smear', 'Smeared copies while cards move fast.', 'typographyEditV4.smear', 55),
    toggle('watermark', 'Watermark', 'Your handle, small, at the bottom.', 'typographyEditV4.wmShow'),
  ],
  'typography-edit-v5': [
    toggle('letters', 'Letters fly in', 'Each letter flies in from the distance, one after another.', 'typographyEditV5.letterOn'),
    toggle('orbit', '3D orbit', 'Lines tilt strongly in 3D and turn.', 'typographyEditV5.orbitOn'),
    toggle('echo', 'Echo trail', 'Earlier copies of the letters trail behind as a line turns.', 'typographyEditV5.echoOn'),
    toggle('zoomBlur', 'Zoom blur', 'A zoom blur as a line arrives and flies past.', 'typographyEditV5.zoomBlurOn'),
    toggle('scenes', 'Scenes', 'Grey, cyan and hearts scenes, a few lines each.', 'typographyEditV5.scenesOn'),
    toggle('flash', 'Scene flash', 'A white flash when the scene changes.', 'typographyEditV5.flashOn'),
    toggle('tunnel', 'Light tunnel', 'Light streaks rush out as the cyan scene starts.', 'typographyEditV5.tunnelOn'),
    toggle('particles', 'Particles', 'Bokeh, snow and hearts drifting at the camera.', 'typographyEditV5.particlesOn'),
    toggle('shapes', 'Outline shapes', 'Small stars and big outline triangles floating.', 'typographyEditV5.shapesOn'),
    toggle('bigStar', 'Big star', 'A big glowing star outline behind the first line.', 'typographyEditV5.bigStarOn'),
    amount('glow', 'Lyric glow', 'Soft glow around the letters.', 'typographyEditV5.glow', 70),
    amount('vignette', 'Vignette', 'Darker corners.', 'typographyEditV5.vignette', 60),
    toggle('watermark', 'Watermark', 'The credit, small, bottom left.', 'typographyEditV5.wmShow'),
  ],
  'ilham-v3': [
    toggle('type', 'Word by word typing', 'Each word appears whole in its place as it is sung.', 'ilhamV3.typeOn'),
    amount('settle', 'Cyan hold', 'How long the sung word stays cyan before it turns white (reference 0.15 s).', 'ilhamV3.settleSec', 0.15),
    toggle('float', 'Line float', 'The line swings and settles in a small damped circle on every line.', 'ilhamV3.floatOn'),
    { ...DEEP_GLOW, hint: 'Wide, soft halo around the lyrics only, tuned to the reference glow.' },
    amount('glow', 'Lyric glow', 'A tight halo right on the letters (the reference uses Deep glow instead).', 'ilhamV3.glow', 30),
    amount('shadow', 'Text shadow', 'A dark shadow behind the letters for bright footage.', 'ilhamV3.shadow', 40),
    amount('grade', 'Video darkening', 'Darkens the video under the lyrics (the reference keeps the video as it is).', 'ilhamV3.bgDim', 45),
    amount('vignette', 'Vignette', 'Darker corners over the video.', 'ilhamV3.vignette', 70),
    toggle('clipFade', 'Fade from / to black', 'Exports fade in from black at the start and out to black at the end.', 'ilhamV3.clipFade'),
    toggle('watermark', 'Handle watermark', 'Your handle, small and grey, at the bottom centre.', 'ilhamV3.wmShow'),
    { ...WARP, hint: 'Liquid wobble on the lyrics only, tuned to the reference.' },
    { ...WARP_V2, hint: 'Smooth flowing ripple on the lyrics only, tuned to the reference.' },
  ],
  'ilham-v5': [
    toggle('invert', 'Auto invert', 'Background, video and text swap light / dark on every word.', 'ilhamV5.autoInvert'),
    toggle('type', 'Smooth type-in', 'Each new word or syllable smears in sideways for a frame.', 'ilhamV5.typeOn'),
    toggle('syllables', 'Syllable by syllable', 'Long words type in part by part ("in–" then "inside").', 'ilhamV5.syllables'),
    toggle('pop', 'Small then big', 'The line switches between a small and a bigger size on every word.', 'ilhamV5.popMode', 'alternate', 'off'),
    toggle('stretch', 'First word stretch', 'The first word of every line lands stretched tall, then snaps back.', 'ilhamV5.stretchOn'),
    toggle('exit', 'Line smear-out', 'The old line smears away right before the next one.', 'ilhamV5.exitOn'),
    amount('glow', 'Lyric glow', 'A soft glow around the letters.', 'ilhamV5.glow', 30),
    amount('vignette', 'Vignette', 'Darker corners over the video.', 'ilhamV5.vignette', 35),
    toggle('watermark', 'Watermark', 'Your handle, small, at the bottom centre.', 'ilhamV5.wmShow'),
  ],
  'sir-erok-v1': [
    toggle('zoom', 'Letter spacing opens', 'Letters spread apart while a word holds; their height stays.', 'sirErokV1.zoomOn'),
    toggle('bgText', 'Giant faint line behind', 'The line again about twice as big and see-through behind it.', 'sirErokV1.bgTextOn'),
    amount('red', 'Red stretching word', 'Every few lines the last word lands tall in red, glowing and stretching.', 'sirErokV1.redEvery', 3),
    amount('redLine', 'Red lines', 'Now and then a whole line in red with a glow.', 'sirErokV1.wRedLine', 15),
    amount('stretch', 'Stretching lines', 'Short held lines grow taller while they hold.', 'sirErokV1.wStretch', 18),
    amount('tilt', 'Tilted lines', 'Repeated words ("hey, hey, hey") turn the line at an angle.', 'sirErokV1.wTilt', 12),
    amount('cracks', 'Hair cracks', 'Thin cracks through the letters.', 'sirErokV1.cracks', 100),
    amount('slices', 'Slices', 'Some words break into sideways slices as they land.', 'sirErokV1.slices', 25),
    amount('blocks', 'Grey blocks', 'Small grey blocks flicker now and then.', 'sirErokV1.blocks', 100),
    amount('vignette', 'Vignette', 'The white background darkens toward the corners.', 'sirErokV1.vignette', 100),
    toggle('watermark', 'End handle', 'Your handle alone on black after the last line.', 'sirErokV1.wmShow'),
  ],
  // the main switches of its effect picker (styleFx/sirErokV2.ts), so it also gets the shared ones (Raindrops)
  'sir-erok-v2': [
    amount('wordKick', 'Word blur on arrival (optional)', 'Off: words pop in with one clean cut. On: a soft blur as each word arrives.', 'sirErokV2.wordKick', 60),
    toggle('stretch', 'Auto text stretch', 'Every word landing briefly widens the text, then it snaps back.', 'sirErokV2.stretch'),
    amount('swing', 'Text rotate-swing', 'The text block swings around its centre like your clip.', 'sirErokV2.swing', 100),
    amount('sway', 'Text sideways sway', 'The text drifts left and right.', 'sirErokV2.sway', 100),
    amount('persp', 'Text tilted in 3D', 'The text plane is turned toward you on the left.', 'sirErokV2.persp', 100),
    toggle('frameCam', 'Wobble movement v2 (whole frame)', 'A strong wobble of the whole frame about its centre, from the clip’s 3 s loop.', 'sirErokV2.frameCam'),
    toggle('moveGlow', 'Glow on camera moves', 'A glow burst on camera moves (v2: on the clip’s fast swings).', 'sirErokV2.moveGlow'),
    toggle('camera', 'CD movement (your motion clip)', 'The CD glides along the loop measured on your motion clip.', 'sirErokV2.camOn'),
    amount('spin', 'CD spin', 'Your CD image spins clockwise on the disc.', 'sirErokV2.spin', 130),
    toggle('handle', 'Handle above the case', 'The slab-serif "@sir.erok" handle above the jewel case.', 'sirErokV2.handleShow'),
    toggle('wave', 'Audio bars under the case', 'A dashed baseline whose bars pulse with the audio.', 'sirErokV2.waveShow'),
    amount('intro', 'Ring / iris intro and outro', 'A glowing ring opens the video and closes it.', 'sirErokV2.introSec', 0.8),
    toggle('wait', 'Black until the first lyric', 'Off by default: scene shown from the intro. On: black until the first word.', 'sirErokV2.waitFirst'),
  ],
  'rain-lyrics-v1': [
    toggle('flipWords', 'Colour swap on every word', 'Cloud grey and black swap on every word.', 'rainLyricsV1.flipWords'),
    toggle('cloud', 'Cloud background', 'A soft drifting cloud texture instead of flat grey.', 'rainLyricsV1.cloudOn'),
    toggle('cloudSwirl', 'Cloud swirl', 'The cloud folds and sways like slowly moving noise.', 'rainLyricsV1.warpOn'),
    amount('random', 'Random words', 'Big and small words gathering in a random cluster.', 'rainLyricsV1.wRandom', 60),
    amount('big', 'Big words', 'One giant word at a time, popping, scaling and stretching.', 'rainLyricsV1.wBig', 70),
    toggle('pop', 'Word pop', 'Big words pop in from a little smaller.', 'rainLyricsV1.popOn'),
    toggle('scaleDown', 'Big word scales down', 'The first big word comes in huge and scales down.', 'rainLyricsV1.scaleDownOn'),
    amount('circle', 'Growing circle', 'A circle grows every frame, inverting the colours.', 'rainLyricsV1.wCircle', 40),
    amount('bars', 'Invert bars', 'A wide band across the middle swapping colours word by word.', 'rainLyricsV1.wBars', 35),
    toggle('paw', 'Paw print', 'A small paw print at the bottom.', 'rainLyricsV1.pawShow'),
    toggle('watermark', 'Watermark', 'Your handle: v1 by the words, v2 through the letters, v3 TikTok stamp.', 'rainLyricsV1.wmShow'),
    { ...WARP, hint: 'Liquid wobble on the lyrics (or the whole video).' },
    { ...WARP_V2, hint: 'Smooth flowing ripple on the lyrics (or the whole video).' },
  ],
  'rincvz-v1': [
    toggle('flip', 'Colour cut on every syllable', 'Navy and blue-grey swap on every word and syllable.', 'rincvzV1.flip'),
    toggle('holdFlips', 'Cuts on the beat while a line holds', 'The colours keep swapping on the beat after a line is sung.', 'rincvzV1.holdFlips'),
    amount('line', 'Typed lines', 'A small bold line typing in syllable by syllable ("No~", "Nobo~").', 'rincvzV1.wLine', 60),
    amount('ghost', 'Syllable ghost', 'The sung word huge and see-through behind the small line.', 'rincvzV1.wGhost', 45),
    amount('big', 'Big words', 'Giant condensed capitals, one word at a time, syllable by syllable.', 'rincvzV1.wBig', 55),
    amount('fill', 'Big word fill-in', 'A giant outlined word, the syllable being sung filled in.', 'rincvzV1.wFill', 45),
    toggle('tilde', 'Syllable "~"', 'A "~" after a word that is still being sung.', 'rincvzV1.tilde'),
    amount('distress', 'Distressed letters', 'Pin holes in the letters and specks of dust around them.', 'rincvzV1.distress', 100),
    amount('scratch', 'Hair scratches', 'Thin film scratches drifting over the frame.', 'rincvzV1.scratch', 100),
    amount('wobble', 'Wobbly giant letters', 'The giant letters waver slightly, like printed ink.', 'rincvzV1.wobble', 100),
    amount('glitch', 'Break-up before cuts', 'Now and then the frame before a cut breaks into slices.', 'rincvzV1.glitch', 30),
    toggle('watermark', 'Watermark', 'Your handle, small, under the end of a finished line.', 'rincvzV1.wmShow'),
  ],
  'ezret-v1': [
    toggle('flip', 'Colour flip on every piece', 'The light and dark screens swap on every word and syllable.', 'ezretV1.flip'),
    amount('type', 'Typed serif lines', 'The lyric in a small serif, typed letter by letter on the light screen.', 'ezretV1.wType', 100),
    amount('fill', 'Outlined word fill-in', 'The whole word outlined, the syllable being sung filled in solid.', 'ezretV1.wFill', 100),
    amount('slam', 'Giant slam words', 'Huge condensed capitals on the dark screen, one word at a time.', 'ezretV1.wSlam', 100),
    toggle('grow', 'Growing slam words', 'A slam word grows from its first syllable ("PA" becomes "PAPA").', 'ezretV1.grow'),
    amount('stretch', 'Landing stretch', 'Words stretch tall for a moment as they land.', 'ezretV1.stretch', 100),
    amount('blur', 'Landing smear', 'A quick motion smear as each word lands.', 'ezretV1.blur', 100),
    amount('halo', 'Light-screen glow', 'A soft glow around the letters on the light screen.', 'ezretV1.halo', 100),
    amount('flicker', 'Background flicker', 'The background brightness flickers from frame to frame.', 'ezretV1.flicker', 9),
    amount('weave', 'Camera weave', 'A tiny hand-held drift on the whole frame.', 'ezretV1.weave', 100),
    toggle('endFade', 'Fade out at the end', 'The last screen fades to black.', 'ezretV1.endFade', 0.35, 0),
    toggle('watermark', 'Watermark', 'Your handle, small, under the start of a finished line.', 'ezretV1.wmShow'),
    DEEP_GLOW,
  ],
  'vibey-v1': [
    toggle('flipOnWords', 'Colour swap on words', 'The two colours swap on every word.', 'vibeyV1.flipOnWords'),
    amount('flicker', 'Flicker', 'A faint frame-to-frame brightness flicker.', 'vibeyV1.flicker', 60),
    toggle('intro', 'Symbol intro', 'A symbol animates in and fills the screen before the first word.', 'vibeyV1.intro'),
    toggle('wordIn', 'Word entry', 'Big, script and single words animate in instead of cutting.', 'vibeyV1.wordIn', 'pop', 'cut'),
    amount('big', 'Big words', 'Giant capitals filling the frame, one word at a time.', 'vibeyV1.wBig', 60),
    amount('slide', 'Slide-in words', 'The first big words slide in from the sides.', 'vibeyV1.slideWords', 4),
    amount('script', 'Script words', 'A script word over a see-through giant word.', 'vibeyV1.wScript', 40),
    toggle('scriptZoom', 'Script zoom-in', 'A script word zooms in after a big word.', 'vibeyV1.scriptZoom', 'afterBig', 'off'),
    amount('type', 'Typed lines', 'Lines typing in letter by letter, zooming in.', 'vibeyV1.wType', 55),
    amount('stack', 'Stacked words', 'Condensed words stacking up in rows.', 'vibeyV1.wStack', 45),
    amount('single', 'Single words', 'One condensed word at a time, centred.', 'vibeyV1.wSingle', 40),
    amount('italic', 'Italic lines', 'A bold italic line building word by word.', 'vibeyV1.wItalic', 40),
    amount('fade', 'Fading rows', 'Soft serif rows fading in word by word.', 'vibeyV1.wFade', 45),
    amount('slam', 'Motion-blur slam', 'One giant word per beat, smearing in, then pushing in.', 'vibeyV1.wSlam', 50),
    amount('outline', 'Outline + fill stack', 'An outlined giant word, the next rising in filled below it.', 'vibeyV1.wOutline', 50),
    amount('scatter', 'Scattered words', 'One word at a time, each in a new spot.', 'vibeyV1.wScatter', 50),
    amount('corner', 'Corner stack + side tag', 'Words from the top left, a heavy last word and a sideways tag.', 'vibeyV1.wCorner', 50),
    amount('build', 'Word build', 'A lower-case line building word by word.', 'vibeyV1.wBuild', 50),
    amount('caps', 'Caps build + flash', 'A capitals line building, its strongest word flashing giant.', 'vibeyV1.wCaps', 50),
    amount('band', 'Slit band', 'A band slices open and the line builds inside it.', 'vibeyV1.wBand', 50),
    amount('stutter', 'Letter stutter', 'A held word stutters through its letters, then fades.', 'vibeyV1.wStutter', 50),
    amount('spell', 'Letter fade', 'Bold words whose letters fade in one by one.', 'vibeyV1.wSpell', 50),
    toggle('watermark', 'Watermark', 'Shows your handle at the bottom.', 'vibeyV1.wmShow'),
    WARP,
    WARP_V2,
  ],
  'riri-v3': [
    toggle('flipOnWords', 'Colour swap on words', 'Navy and mint swap on every word.', 'riri3.flipOnWords'),
    toggle('flicker', 'Light flicker', 'The light colour flickers.', 'riri3.flicker'),
    toggle('glitch', 'Stretch glitch', 'A vertical stretch glitch at section starts.', 'riri3.glitch', 'sections', 'off'),
    amount('italic', 'Italic words', 'Some words in italics.', 'riri3.italicChance', 15),
    amount('outline', 'Dark outline', 'An outline around the letters.', 'riri3.outline', 100),
    toggle('ghostFrame', 'One-frame overlap', 'Each new word overlaps the last for one frame.', 'riri3.ghostFrame'),
    toggle('planet', 'Planet', 'The small spinning planet under the text.', 'riri3.symbol'),
    toggle('planetRise', 'Planet rise-in', 'The planet rises in at the start.', 'riri3.symbolRise'),
    toggle('watermark', 'Watermark', 'Shows your handle every few lines.', 'riri3.wmShow'),
    FINISHER,
  ],
  'ourplaylist-v1': [
    toggle('flash', 'White flash', 'A white flash and huge first word on each line.', 'ourplaylist.flashOn'),
    toggle('blackFlash', 'Black flash', 'A quick black flash between lines, on each word or after the white flash.', 'ourplaylist.blackOn'),
    toggle('glow', 'Text glow', 'Glow around the words.', 'ourplaylist.glowOn'),
    amount('grow', 'Last-word grow', 'The last word grows a little.', 'ourplaylist.lastWordGrow', 37),
    amount('pop', 'Word pop', 'Words pop in slightly bigger.', 'ourplaylist.popAmount', 8),
    amount('ghost', 'Overlap frame', 'A one-frame overlap as words change.', 'ourplaylist.ghostMs', 33),
    amount('invert', 'Invert vs background', 'Text inverts against the clip.', 'ourplaylist.invert', 100),
    amount('blur', 'Background blur', 'Blurs the clips.', 'ourplaylist.bgBlur', 4),
    amount('vignette', 'Vignette', 'Darker edges.', 'ourplaylist.vignette', 40),
    amount('endFade', 'End fade', 'Fades out at the end.', 'ourplaylist.endFadeSec', 0.52),
    SHARED_WM,
    SHARED_WM_TYPING,
    DEEP_GLOW,
    FINISHER,
  ],
  'ourplaylist-v2': [
    toggle('flipOnWords', 'Colour swap on words', 'The two colours swap on every word (off: once per screen).', 'ourplaylist2.flipOnWords'),
    amount('flicker', 'Flicker', 'Both colours dim briefly, 3 times a second.', 'ourplaylist2.flicker', 60),
    toggle('star', 'Bottom symbol', 'The spinning symbol under the lyrics.', 'ourplaylist2.symbol'),
    amount('starSpin', 'Symbol spin', 'The bottom symbol spins.', 'ourplaylist2.symbolSpin', 24),
    toggle('blackFlash', 'Strobe', 'The two colours strobe as each new line lands.', 'ourplaylist2.blackOn'),
    amount('grunge', 'Worn print', 'A worn, printed texture.', 'ourplaylist2.grunge', 100),
    amount('grain', 'Grain', 'Film grain.', 'ourplaylist2.grain', 40),
    toggle('endFade', 'End fade', 'Fade out into the dark colour at the end.', 'ourplaylist2.endFade'),
    toggle('watermark', 'Watermark', 'Shows your handle on the video.', 'ourplaylist2.wmShow'),
    toggle('wmDashes', 'Watermark dashes', 'Dashes around the handle.', 'ourplaylist2.wmDashes'),
    toggle('wordExtend', 'Word extend', 'Really long-held words stretch into a scrolling row (MAAAAAN).', 'ourplaylist2.extendOn'),
    toggle('wordPop', 'Word pop', 'Big words spring in with one echo copy.', 'ourplaylist2.popOn'),
    toggle('liquidV2', 'Liquid text v2', 'Drips grow out of the letters, pinch off and fall; the words stay readable.', 'ourplaylist2.liq2On'),
    WARP,
    WARP_V2,
  ],
  'ourplaylist-v3': [
    toggle('player', 'Player screen', 'The whole music-player screen (off: only the lyrics and handle).', 'ourplaylist3.playerOn'),
    toggle('cover', 'Cover art', 'Your photo as the square album cover.', 'ourplaylist3.coverOn'),
    toggle('outline', 'Turning outline', 'The white rounded-square outline that turns around the cover.', 'ourplaylist3.coverOutlineOn'),
    toggle('pause', 'Pause glyph', 'The small pause bars inside the cover.', 'ourplaylist3.pauseGlyphOn'),
    toggle('title', 'Title', 'The bold white song title under the cover.', 'ourplaylist3.titleOn'),
    toggle('artist', 'Artist', 'The grey artist line under the title.', 'ourplaylist3.artistOn'),
    toggle('controls', 'Player controls', 'Repeat, progress line, dots, pill and stop button.', 'ourplaylist3.controlsOn'),
    toggle('wave', 'Outer waveform', 'The white waveform bars either side of the card.', 'ourplaylist3.waveOn'),
    toggle('card', 'Gradient card', 'The grey gradient card with its rounded bars.', 'ourplaylist3.cardOn'),
    toggle('sweep', 'Card wipe', 'The white wipe that crosses the card as the song plays.', 'ourplaylist3.sweepOn'),
    toggle('home', 'Home indicator', 'The white home pill at the very bottom.', 'ourplaylist3.homeBarOn'),
    toggle('lyrics', 'Lyrics', 'The word-by-word karaoke lyric line.', 'ourplaylist3.lyricsOn'),
    toggle('handle', 'Typed handle', 'A small handle at the top that types on and wipes away.', 'ourplaylist3.handleOn'),
    toggle('fade', 'Fade in / out', 'Fades in from black at the start and out at the end.', 'ourplaylist3.fadeInSec', 0.52, 0),
  ],
  'ourplaylist-v4': [
    toggle('word', 'Word by word fade-in', 'Each word fades in on its own beat instead of the whole line.', 'ourplaylist4.wordByWord'),
    { ...DEEP_GLOW, hint: 'Wide, soft halo around the lyrics only, tuned to the reference glow.' },
    toggle('glow', 'Glow around the letters', 'A tight halo right on the letters (the reference uses Deep glow instead).', 'ourplaylist4.glow', 30, 0),
    toggle('grey', 'Black & white video', 'Turns the background video greyscale.', 'ourplaylist4.bgGrey'),
    amount('dim', 'Darken the video', 'Darkens the background video.', 'ourplaylist4.bgDim', 70),
    { id: 'contrast', label: 'Extra contrast', hint: 'A little more punch in the black & white video.', parts: [{ path: 'ourplaylist4.bgContrast', off: 100, on: 115 }] },
    amount('blur', 'Soften the video', 'Blurs the background video slightly.', 'ourplaylist4.bgBlur',2.5),
    amount('bloom', 'Bloom on the lights', 'A glow on the bright street lamps.', 'ourplaylist4.bgBloom', 45),
    amount('vignette', 'Vignette', 'Darker edges around the frame.', 'ourplaylist4.vignette', 45),
    toggle('show', 'Show handle', 'Your handle at the bottom of the frame.', 'ourplaylist4.wmShow'),
    toggle('typing', 'Typewriter loop', 'The handle types itself on with a cursor bar, holds, deletes and repeats.', 'ourplaylist4.wmAnim', 'type', 'static'),
    toggle('cursor', 'Cursor bar', 'The bar that types the handle on.', 'ourplaylist4.wmCursor'),
    toggle('end', 'Last line fades out', 'The lyric fades out before the song ends.', 'ourplaylist4.endFade'),
    { ...WARP, hint: 'Gentle wobble on the lyrics only, tuned to the reference.' },
    { ...WARP_V2, hint: 'Gentle flowing ripple on the lyrics only, tuned to the reference.' },
  ],
  'kenn-v1': [
    toggle('echo', 'Giant word echo', 'Giant words echo behind themselves.', 'kenn.echo'),
    toggle('build', 'Giant word build', 'Giant words build letter by letter.', 'kenn.build'),
    toggle('outline', 'Outline words', 'Outlined giant words.', 'kenn.outline'),
    toggle('split', 'Split words', 'Giant words split in two.', 'kenn.split'),
    toggle('circle', 'Circle wipe', 'Circle cuts between lines.', 'kenn.circle'),
    toggle('squeeze', 'Squeeze flash', 'A squeeze flash on some cuts.', 'kenn.squeeze'),
    toggle('script', 'Red script', 'Red handwriting over giant words.', 'kenn.script'),
    toggle('ghost', 'Ghost word', 'A faint giant word behind lines.', 'kenn.ghost'),
    amount('wobble', 'Wobble', 'Lines wobble a little.', 'kenn.wobble', 40),
    amount('grain', 'Grain', 'Film grain.', 'kenn.grain', 12),
    toggle('watermark', 'Watermark', 'Shows your handle on the video.', 'kenn.wmMode', 'giant', 'off'),
    WARP,
    WARP_V2,
    FINISHER,
  ],
  'natlusmd-v1': [
    toggle('invert', 'Auto invert', 'Background and text swap light / dark (by line or word).', 'natlus.autoInvert'),
    toggle('echo', 'Blurred echoes', 'Soft blurred copies at the edges.', 'natlus.echo'),
    amount('drift', 'Movement', 'The word plane drifts.', 'natlus.drift', 100),
    amount('lean', 'Lean', 'The plane leans in 3D.', 'natlus.lean', 60),
    toggle('syllables', 'Syllables', 'Long words come in by syllables.', 'natlus.syllables'),
    amount('fadeIn', 'Fade in', 'Words fade in.', 'natlus.fadeMs', 160),
    amount('fadeOut', 'Fade out', 'Words fade out.', 'natlus.outMs', 200),
    amount('flicker', 'Flicker', 'Words flicker.', 'natlus.flicker', 30),
    amount('grain', 'Grain', 'Film grain.', 'natlus.grain', 6),
    toggle('dots', '"..." in gaps', 'Dots during instrumental gaps.', 'natlus.dots'),
    toggle('watermark', 'Watermark', 'Shows your handle on some phrases.', 'natlus.wmShow'),
  ],
  'evxlyrics-v1': [
    toggle('invert', 'Auto invert', 'Background and text swap light / dark (by line or word).', 'evx.autoInvert'),
    amount('tilt', '3D tilt', 'Lines turn in 3D.', 'evx.tilt', 100),
    amount('camera', 'Camera move', 'The camera glides to each new word.', 'evx.camera', 100),
    amount('pushIn', 'Push in', 'The camera slowly pushes in.', 'evx.pushIn', 40),
    toggle('flicker', 'Word flicker', 'Words flicker as they land.', 'evx.flicker'),
    toggle('echo', 'Blurred echoes', 'Soft blurred copies at the edges.', 'evx.echo'),
    amount('vignette', 'Vignette', 'Darker edges.', 'evx.vignette', 45),
    amount('fadeIn', 'Fade in', 'Words fade in.', 'evx.fadeMs', 160),
    amount('midFlip', 'Flips inside a line', 'Colours flip during long lines.', 'evx.midFlipSec', 1.4),
    toggle('dots', '"..." in gaps', 'Dots during instrumental gaps.', 'evx.dots'),
    toggle('watermark', 'Watermark', 'Shows your handle on some phrases.', 'evx.wmShow'),
    toggle('wmFlicker', 'Watermark flicker', 'The handle flickers in.', 'evx.wmFlicker'),
    FINISHER,
  ],
  'evxlyrics-v2': [
    toggle('invert', 'Auto invert', 'Background and text swap light / dark on every word.', 'evx2.autoInvert'),
    amount('glide', 'Sideways glide', 'Words drift sideways while they show.', 'evx2.glide', 100),
    amount('slide', 'Entry slide', 'Words slide in from the right.', 'evx2.slide', 100),
    amount('pushIn', 'Push in', 'The camera slowly pushes in.', 'evx2.pushIn', 40),
    toggle('flicker', 'Word flicker', 'Words flicker as they land.', 'evx2.flicker'),
    toggle('echo', 'Blurred echo', 'A big blurred copy of the words behind.', 'evx2.echo'),
    amount('vignette', 'Vignette', 'Darker edges.', 'evx2.vignette', 45),
    amount('fadeIn', 'Fade in', 'Words fade in.', 'evx2.fadeMs', 160),
    toggle('dots', '"..." in gaps', 'Dots during instrumental gaps.', 'evx2.dots'),
    toggle('watermark', 'Watermark', 'Shows your handle on some phrases.', 'evx2.wmShow'),
    toggle('wmFlicker', 'Watermark flicker', 'The handle flickers in.', 'evx2.wmFlicker'),
  ],
};

/** Every style's effect switches, in the order they show (Galaxy particles, then Raindrops last, on every style). */
export const STYLE_EFFECTS: Partial<Record<LyricAnimationStyle, StyleEffect[]>> = Object.fromEntries(
  Object.entries(OWN_EFFECTS).map(([id, list]) => [id, [...(list ?? []), GALAXY, RAIN]])
) as Partial<Record<LyricAnimationStyle, StyleEffect[]>>;

export function effectsFor(id: LyricAnimationStyle | string | undefined): StyleEffect[] {
  return (id && STYLE_EFFECTS[id as LyricAnimationStyle]) || [];
}

// ---- on / off -----------------------------------------------------------------------------------

/** Session memory of the last non-off value of each switch (per style); not saved. */
export type EffectMemory = Map<string, unknown>;
const sessionMemory: EffectMemory = new Map();
const memKey = (style: Style, part: EffectPart) => `${style.animationStyle}|${part.path}`;

export function effectIsOn(style: Style, effect: StyleEffect): boolean {
  return effect.parts.some((p) => !same(readPath(style, p.path), p.off));
}

/** The value a part takes when switched on (memory, else the reference value, else its "on"). */
export function effectOnValue(style: Style, part: EffectPart, memory: EffectMemory = sessionMemory): unknown {
  const remembered = memory.get(memKey(style, part));
  if (remembered !== undefined && !same(remembered, part.off)) return remembered;
  const ref = readPath(presetDefaults(style.animationStyle), part.path);
  if (ref !== undefined && !same(ref, part.off)) return ref;
  return part.on ?? true;
}

/** The new style with the switch set. Switching off remembers the current values. */
export function setEffect(style: Style, effect: StyleEffect, on: boolean, memory: EffectMemory = sessionMemory): Style {
  let next = style;
  for (const p of effect.parts) {
    const cur = readPath(next, p.path);
    if (on) {
      if (!same(cur, p.off)) continue;
      next = writePath(next, p.path, effectOnValue(next, p, memory));
    } else {
      if (!same(cur, p.off)) memory.set(memKey(style, p), cur);
      next = writePath(next, p.path, p.off);
    }
  }
  return next;
}

/** The patch for onUpdateStyle that sets one switch. */
export function effectPatch(style: Style, effect: StyleEffect, on: boolean, memory: EffectMemory = sessionMemory): Partial<Style> {
  return diffPatch(style, setEffect(style, effect, on, memory));
}

// ---- reset all effects --------------------------------------------------------------------------

/** Top-level fields that are the user's own content (kept by "Reset all effects"). */
const KEEP_TOP = ['watermarkText', 'watermarkCreator', 'backgroundPhotoIds', 'customBackdropDataUrl', 'blurProfanity', 'aspectRatio'] as const;

/** Nested fields that are the user's own content (typed text, uploads, clips). */
const KEEP_NESTED: Record<string, string[]> = {
  evx: ['wmText'],
  evx2: ['wmText', 'seed'],
  natlus: ['wmText'],
  kenn: ['wmText', 'giantWords', 'scriptWords'],
  primo: ['wmText', 'stickerTop', 'stickerMid', 'stickerBottom', 'cdImageId'],
  thunder1: ['wmText', 'stickerText', 'clips', 'cdImageId'],
  thunder2: ['wmText', 'clips', 'customFont'],
  riri3: ['wmText', 'bgMediaId', 'bgMediaKind', 'bgMediaName'],
  vibeyV1: ['wmText'],
  rincvzV1: ['wmText', 'seed'],
  ezretV1: ['wmText', 'seed'],
  sirErokV1: ['wmText', 'seed'],
  sirErokV2: ['handleText'],
  rainLyricsV1: ['wmText', 'seed'],
  ilhamV3: ['wmText'],
  ilhamV5: ['wmText', 'seed'],
  typographyEditV1: ['wmText', 'seed'],
  typographyEditV2: ['wmText', 'seed'],
  typographyEditV3: ['wmText', 'seed', 'sigText'],
  typographyEditV4: ['wmText', 'seed'],
  typographyEditV5: ['wmText', 'seed'],
  ourplaylist2: ['wmText'],
  ourplaylist: ['clips', 'cutPoints'],
  riri: ['cdImageId'],
  ilhamFx: ['bgMediaId', 'bgMediaKind', 'bgMediaName'],
  finisher: ['custom'],
};

const isEmpty = (v: unknown) => v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

/**
 * The active style with every look setting back to its reference defaults, keeping the user's own
 * content. Fresh object; other styles are not touched.
 */
export function resetStyleLook(style: Style): Style {
  const id = style.animationStyle;
  const out = presetDefaults(id) as unknown as Obj;
  const cur = style as unknown as Obj;
  for (const k of KEEP_TOP) if (cur[k] !== undefined) out[k] = Array.isArray(cur[k]) ? [...(cur[k] as unknown[])] : cur[k];
  // an uploaded font the user picked is their own content
  if (typeof style.customFontFamily === 'string' && style.customFontFamily) out.customFontFamily = style.customFontFamily;
  for (const [field, keys] of Object.entries(KEEP_NESTED)) {
    const src = cur[field] as Obj | undefined;
    if (!src || typeof src !== 'object') continue;
    const kept: Obj = {};
    const ref = NESTED[field] ? NESTED[field](out as unknown as Style) : {};
    for (const k of keys) {
      const v = src[k];
      if (!isEmpty(v) && !same(v, ref[k])) kept[k] = Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? { ...(x as Obj) } : x)) : v;
    }
    if (field === 'riri3' && typeof src.font === 'string' && src.font.startsWith('custom:')) kept.font = src.font;
    if (field === 'vibeyV1' && typeof src.scriptFont === 'string' && src.scriptFont.startsWith('custom:')) kept.scriptFont = src.scriptFont;
    if (field === 'sirErokV1' && typeof src.font === 'string' && src.font.startsWith('custom:')) kept.font = src.font;
    if (field === 'ilhamV5' && typeof src.font === 'string' && src.font.startsWith('custom:')) kept.font = src.font;
    if (field.startsWith('typographyEditV') && typeof src.font === 'string' && src.font.startsWith('custom:')) kept.font = src.font;
    if (field === 'rainLyricsV1') for (const f of ['randomFont', 'bigFont', 'smallFont']) if (typeof src[f] === 'string' && (src[f] as string).startsWith('custom:')) kept[f] = src[f];
    if (field === 'rincvzV1') {
      if (typeof src.smallFont === 'string' && src.smallFont.startsWith('custom:')) kept.smallFont = src.smallFont;
      if (typeof src.bigFont === 'string' && src.bigFont.startsWith('custom:')) kept.bigFont = src.bigFont;
    }
    if (field === 'ezretV1') {
      if (typeof src.lineFont === 'string' && src.lineFont.startsWith('custom:')) kept.lineFont = src.lineFont;
      if (typeof src.bigFont === 'string' && src.bigFont.startsWith('custom:')) kept.bigFont = src.bigFont;
    }
    if (Object.keys(kept).length === 0) continue;
    out[field] = { ...((out[field] as Obj) ?? {}), ...kept };
  }
  return out as unknown as Style;
}

/** The onUpdateStyle patch for "Reset all effects": fields absent from the reset style are cleared. */
export function resetStyleLookPatch(style: Style): Partial<Style> {
  return diffPatch(style, resetStyleLook(style));
}
