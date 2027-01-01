/**
 * "rain lyrics v1": pure (DOM-free, unit-tested) logic. A new style (`rain-lyrics-v1`, every setting
 * nested in `style.rainLyricsV1`, one Firestore field). Not the removed `rainlyrics-v1` (PR #56): a
 * fresh build matched to the reference clip video2-rain-lyrics.mp4 (1280x720, 30 fps, 17.1 s; frames and
 * measurements in work/erokrain/ref/). Sizes are fractions of the frame (W wide, H high).
 *  - Background: a soft grey cloud texture (mean ~186, 155..235, slowly drifting) and black #000000,
 *    swapping on (almost) every word. Text is black #010101 on the cloud, light grey #EDEDED on black.
 *  - RANDOM WORDS (Arial Narrow): the line builds word by word into a loose cluster of big and small
 *    words (content words big ~0.15 H font, short words ~half), in two rows, from the upper left of the
 *    middle (first word at 0.19 W, 0.29 H), the whole cluster sliding right ~0.04 W over the line (fast,
 *    then slowing); it leaves by zooming from the frame centre, accelerating (1.76x at 0.3 s, ~4x at 0.47 s).
 *  - BIG WORDS (Bebas Neue): one giant capital word at a time, fitted to ~0.72 W with the cap at most
 *    0.53 H. The first word of a line comes in: POP (0.5 -> 1, power-6 ease-out over 0.75 s, so it keeps
 *    growing while it is on screen), STRETCH up (42 % tall -> full, 0.72 s) or SCALE DOWN (1.26 -> 1,
 *    0.55 s); the other words cut in at full size. The last word dissolves into the next scene (0.3 s),
 *    growing a little.
 *  - CIRCLE: a circle that grows EVERY FRAME (not per word) from 0.15 H to covering the frame as the line
 *    ends, the circle and the background swapping colours on each word, the words small inside
 *    (Coolvetica Rg, cap ~0.036 H).
 *  - INVERT BARS: a band across the middle in the other colour that comes in covering the frame and eases
 *    (0.23 s) to a new height on every word (0.63, 0.39, 0.57 H ...), turning slowly (+-0.5 deg),
 *    swapping colours on each word; it dissolves into the next scene.
 *  - No glitch: the torn slices / torn circle / smear of v1 were removed (2026-12-24).
 *  - A small paw print at the bottom centre (0.94 H), and "@rainnlyricsss" small in the middle of gaps.
 *
 * Which line gets which effect is decided here (planRain), deterministically from the lyrics, the
 * weights and the seed, so the preview and the export match frame for frame.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { SHARED_FONTS } from './fontCatalogue';
import { hash3 } from './textSpriteCache';
import { wordChunks } from './wordChunks';
import { syllableSteps } from './syllableTiming';
import { RAIN_BASIC_EFFECTS, RAIN_BASIC_LABELS, RAIN_BASIC_SWAP, isRainBasic, type RainBasicEffect } from './rainBasic';

/** Shortest time a syllable step stays (the reference's "ba" / "wan" show ~0.15-0.25 s). */
export const RAIN_MIN_STEP = 0.12;

/** Syllable parts of a word and their start times (whole word when it has one syllable). */
export function rainWordParts(w: RainWord): { parts: string[]; partStarts: number[] } {
  const parts = wordChunks(w.text).map((c) => c.text);
  if (parts.length <= 1) return { parts: [w.text], partStarts: [w.start] };
  const st = syllableSteps(parts, w.start, w.end, { minGap: RAIN_MIN_STEP });
  const keptParts = st.idx.map((i) => parts[i]);
  return { parts: keptParts, partStarts: st.times.slice() };
}

/** v2 (2026-12-24): motion re-measured on the reference (continuous circle, easing bars, long pops,
 * scene dissolves, sliding clusters), glitch removed, cloud swirl (was labelled "Fractal warp").
 * v3 (2026-12-24): the app's real Fractal warp on the text (or the whole video), Watermark v1 / v2 / v3
 * following the text. */
/**
 * 4: six kinetic typography compositions (Split screen, Stacked blocks, Iris, Grid, Diagonal slash, Box
 * tunnel), which replaced the short-lived word-level rain animations; both sets were rejected.
 * 5: the basic typography effects matched to the user's reference clips (Word build, Word highlight,
 * Stacked fade-in, Script over caps, Outline words, Backdrop word, One word, Word walk, Band; rainBasic.ts).
 * Saves from before v5 open with them switched off (weight 0), so existing projects keep their mix; the v4
 * compositions' settings are no longer read (dropped on the next save) and "Effect for every line" set to one
 * of them goes back to auto.
 */
/**
 * 6 (2026-12-26, the user's phone screenshots): the typography sizes are a share of the frame scale
 * (sqrt(W x H)) instead of the short side, with a bigger default (16:9 single words were tiny); the
 * background swap became a three-way choice (swapMode: every word / every line / off) and the
 * syllable-step effects swap on whole words only. v5 saves keep their own values: a Text size still at
 * the old default moves to the new one, a changed one is scaled by the same factor; flipWords maps to
 * swapMode (on = every word, off = every line).
 */
/**
 * 7 (2026-12-26, the user: "normal words should be all lowercase (like word type); and some effects do the
 * exact same thing twice in a row"): the normal (small) lyric words draw lowercase by default (wordCase,
 * "Normal words: lowercase / as written"); the capital effects (Big words, One word, Script over caps,
 * Outline words, the Backdrop word) keep their caps. Saves without the key open lowercase (the user asked
 * for it on their existing projects); a save that picked "as written" keeps it. The planner never picks
 * the same effect for two lines in a row (unless only one effect is on) and alternates the big-word entry
 * and the in-effect variations (seg.variant).
 */
export const RAIN_LYRICS_V1_VERSION = 7;

/** How the normal (small) lyric words are drawn: lowercase (default, like the reference clips) or as written. */
export type RainWordCase = 'lower' | 'asis';
export const RAIN_WORD_CASES: readonly RainWordCase[] = ['lower', 'asis'];
/** A normal word in the chosen case (the capital effects upper-case on their own). */
export const rainCase = (text: string, s: Pick<RainLyricsV1Settings, 'wordCase'>): string => (s.wordCase === 'asis' ? text : text.toLocaleLowerCase());

/** Background swap: on every word (reference), once per line, or never (one background throughout). */
export type RainSwapMode = 'word' | 'line' | 'off';
export const RAIN_SWAP_MODES: readonly RainSwapMode[] = ['word', 'line', 'off'];

/**
 * "How often" as three steps (the panel's Rare / Normal / Often) over the planner's 0-100 weights. A
 * saved weight between steps keeps its value and shows as the nearest step until one is picked.
 */
export type RainOften = 'rare' | 'normal' | 'often';
export const RAIN_OFTEN_WEIGHT: Record<RainOften, number> = { rare: 15, normal: 35, often: 70 };
export function rainOftenOf(w: number): RainOften | 'off' {
  if (!(w > 0)) return 'off';
  return w < 25 ? 'rare' : w < 53 ? 'normal' : 'often';
}

/** Where the app's Fractal warp (Effects) bends rain lyrics v1: the lyrics only, or the whole frame. */
export type RainWarpTarget = 'text' | 'video';
/** Watermark v1 (the handle next to the text), v2 (the handle on a band cut through the letters), v3 (the TikTok stamp). */
export type RainWmMode = 'v1' | 'v2' | 'v3';
export const RAIN_WM_MODES: readonly RainWmMode[] = ['v1', 'v2', 'v3'];
/**
 * Where Watermark v1 (and v3 set to "Like Watermark v1") sits, every frame around the text on screen:
 * jump = under the end of the line, then under its start on the next one (alternating); end / centre /
 * start = under the text at that edge; random = a new spot around the text on every line (seeded);
 * gaps = alone in the middle between lines (the old "Handle in the gaps").
 */
export type RainWmPlace = 'jump' | 'end' | 'centre' | 'start' | 'random' | 'gaps';
export const RAIN_WM_PLACES: readonly RainWmPlace[] = ['jump', 'end', 'centre', 'start', 'random', 'gaps'];
export type RainWm2Place = 'reference' | 'random';
export const RAIN_WM2_PLACES: readonly RainWm2Place[] = ['reference', 'random'];

export type RainEffect = 'random' | 'big' | 'circle' | 'bars' | RainBasicEffect;
/** The basic typography effects come last: with their weights at 0 the planner picks exactly what it did before v5. */
export const RAIN_EFFECTS: RainEffect[] = ['random', 'big', 'circle', 'bars', ...RAIN_BASIC_EFFECTS];
export const RAIN_EFFECT_LABELS: Record<RainEffect, string> = {
  random: 'Random words',
  big: 'Big words',
  circle: 'Growing circle',
  bars: 'Invert bars',
  ...RAIN_BASIC_LABELS,
};
/** Weight ("How often") setting of each basic typography effect. */
export const RAIN_BASIC_WEIGHT = {
  build: 'wBuild',
  highlight: 'wHighlight',
  fade: 'wFade',
  script: 'wScript',
  outline: 'wOutline',
  backdrop: 'wBackdrop',
  oneword: 'wOneWord',
  walk: 'wWalk',
  band: 'wBand',
} as const satisfies Record<RainBasicEffect, string>;
export type RainBasicWeightKey = (typeof RAIN_BASIC_WEIGHT)[RainBasicEffect];
export type RainWeightKey = 'wRandom' | 'wBig' | 'wCircle' | 'wBars' | RainBasicWeightKey;
export const RAIN_WEIGHT_KEYS: readonly RainWeightKey[] = ['wRandom', 'wBig', 'wCircle', 'wBars', ...RAIN_BASIC_EFFECTS.map((e) => RAIN_BASIC_WEIGHT[e])];
/** Stacked fade-in's serif (reference: a soft bold serif). */
export const RAIN_SERIF_FONTS = [
  { id: 'fraunces', label: 'Fraunces Soft Bold (closest to the reference)', family: '"VibeyV1 Fade", "Fraunces", Georgia, serif', weight: 700, load: '700 48px "VibeyV1 Fade"' },
  { id: 'playfair', label: 'Playfair Display', family: '"Playfair Display", Georgia, serif', weight: 700, load: '700 48px "Playfair Display"' },
  { id: 'cormorant', label: 'Cormorant Garamond Bold', family: '"Thunder Serif", Georgia, serif', weight: 700, load: '700 48px "Thunder Serif"' },
  // 2026-12-31 the one shared font list (fontCatalogue.ts, Primo v2's 19 faces): every style offers it
  ...SHARED_FONTS.filter((f) => !['fraunces', 'playfair'].includes(f.id)).map((f) => ({ id: f.id, label: f.label, family: f.stack, weight: f.weight, load: f.load })),
];
/** Script over caps: the handwritten word. */
export const RAIN_SCRIPT_FONTS = [
  { id: 'allison', label: 'Allison', family: '"Allison", "Great Vibes", cursive', weight: 400, load: '400 96px "Allison"' },
  { id: 'italianno', label: 'Italianno (closest to the reference)', family: '"Thunder Script", cursive', weight: 400, load: '400 96px "Thunder Script"' },
  { id: 'sacramento', label: 'Sacramento', family: '"Thunder1 Hand", cursive', weight: 400, load: '400 64px "Thunder1 Hand"' },
  ...SHARED_FONTS.map((f) => ({ id: f.id, label: f.label, family: f.stack, weight: f.weight, load: f.load })),
];
export type RainSerifFont = (typeof RAIN_SERIF_FONTS)[number]['id'];
export type RainScriptFont = (typeof RAIN_SCRIPT_FONTS)[number]['id'];
/** One word / Band: bold italic grotesk (Liberation Sans Bold, slanted). */
export const RAIN_ITALIC_FACE = { family: '"VibeyV1 Italic", "Cadence Arial", Arial, sans-serif', weight: 700, style: 'italic', load: 'italic 700 48px "VibeyV1 Italic"' } as const;
export type RainOnly = 'auto' | RainEffect;
/** 'auto' = zoom (fading out when a gap follows). The old 'smear' exit (torn streaks) was removed with the glitch. */
export type RainExit = 'auto' | 'zoom' | 'cut';
/** How the first big word of a line comes in (reference: pop after random words, stretch after bars, scale-down after the circle). */
export type RainEntry = 'pop' | 'stretch' | 'scaleDown' | 'none';

// ---- palettes --------------------------------------------------------------------------------------------

export interface RainPalette {
  id: string;
  label: string;
  /** Dark background. */
  dark: string;
  /** Light background: cloud shadows / highlights (flat light = their mix). */
  cloudLo: string;
  cloudHi: string;
  /** Text on the dark background (and the light band / circle). */
  inkDark: string;
  /** Text on the light background (and the dark band / circle). */
  inkLight: string;
}
/**
 * 37 palettes (2026-12-24 pass): each built in OKLCH from one hue so the cloud shadow, the cloud
 * highlight, the dark background and both inks belong together; tinted darks (navy, wine, forest, plum,
 * espresso ...) instead of near-black everywhere, the ink on the cloud the palette's own deep shade, and
 * every ink at least 4.5:1 (most 7:1+) on both cloud tones. Four dark-cloud palettes keep light text on
 * both backgrounds. Every id of the earlier 32 is kept (old saves open on the improved colours).
 */
export const RAIN_PALETTES: RainPalette[] = [
  { id: 'storm', label: 'Storm grey / black (reference)', dark: '#000000', cloudLo: '#9A9A9A', cloudHi: '#E8E8E8', inkDark: '#EDEDED', inkLight: '#050505' },
  { id: 'paper', label: 'Paper / sepia', dark: '#241407', cloudLo: '#A8A18E', cloudHi: '#ECE9E0', inkDark: '#F1EEE7', inkLight: '#241407' },
  { id: 'fog-blue', label: 'Fog blue / navy', dark: '#061431', cloudLo: '#899EB4', cloudHi: '#E1EBF5', inkDark: '#E8EFF8', inkLight: '#061431' },
  { id: 'rose', label: 'Rose / wine', dark: '#2E0410', cloudLo: '#BA8E95', cloudHi: '#F9E3E6', inkDark: '#FBE9EC', inkLight: '#2E0410' },
  { id: 'sage', label: 'Sage / forest', dark: '#021C0D', cloudLo: '#8AA38E', cloudHi: '#E2EDE3', inkDark: '#E8F1EA', inkLight: '#021C0D' },
  { id: 'lilac', label: 'Lilac / plum', dark: '#1E0B2F', cloudLo: '#A393B7', cloudHi: '#EDE6F7', inkDark: '#F1EBF9', inkLight: '#1E0B2F' },
  { id: 'sand', label: 'Sand / espresso', dark: '#1B0700', cloudLo: '#AA9167', cloudHi: '#F4E8D4', inkDark: '#F6EDE0', inkLight: '#1B0700' },
  { id: 'mint', label: 'Mint / deep teal', dark: '#001B1B', cloudLo: '#7FB0A4', cloudHi: '#D9EFE9', inkDark: '#E2F3EE', inkLight: '#001B1B' },
  { id: 'peach', label: 'Peach / brown', dark: '#2C0903', cloudLo: '#CBA182', cloudHi: '#F9E5D7', inkDark: '#F9ECE2', inkLight: '#2C0903' },
  { id: 'ice', label: 'Ice / black', dark: '#000000', cloudLo: '#98A8AE', cloudHi: '#EAF2F5', inkDark: '#EAF0F2', inkLight: '#000000' },
  { id: 'ash', label: 'Ash / charcoal', dark: '#1B1B1B', cloudLo: '#868686', cloudHi: '#D7D7D7', inkDark: '#EEEEEE', inkLight: '#1B1B1B' },
  { id: 'bone', label: 'Bone / black', dark: '#000000', cloudLo: '#A6A194', cloudHi: '#EBE9E3', inkDark: '#F0EEE9', inkLight: '#000000' },
  { id: 'butter', label: 'Butter / cobalt', dark: '#051163', cloudLo: '#AD9B58', cloudHi: '#F2EACC', inkDark: '#F2EFE0', inkLight: '#051163' },
  { id: 'blush-navy', label: 'Blush / navy', dark: '#030B36', cloudLo: '#B88F93', cloudHi: '#F8E4E5', inkDark: '#FAEAEB', inkLight: '#030B36' },
  { id: 'lavender-ink', label: 'Lavender / ink', dark: '#05050D', cloudLo: '#9191B3', cloudHi: '#E7E8F9', inkDark: '#EDEDFA', inkLight: '#05050D' },
  { id: 'olive', label: 'Olive / black', dark: '#090A01', cloudLo: '#93966C', cloudHi: '#E9ECD7', inkDark: '#EEF0E1', inkLight: '#090A01' },
  { id: 'coral', label: 'Coral / deep red', dark: '#360003', cloudLo: '#D3877D', cloudHi: '#FFE2DD', inkDark: '#FCEAE7', inkLight: '#360003' },
  { id: 'sky', label: 'Sky / midnight', dark: '#001437', cloudLo: '#69AED5', cloudHi: '#D3EEFF', inkDark: '#E2F1FA', inkLight: '#001437' },
  { id: 'cement', label: 'Cement / black', dark: '#000000', cloudLo: '#808080', cloudHi: '#CACACA', inkDark: '#EEEEEE', inkLight: '#000000' },
  { id: 'cream-red', label: 'Cream / blood red', dark: '#420105', cloudLo: '#B6A98F', cloudHi: '#F4EEE1', inkDark: '#F3EEE4', inkLight: '#420105' },
  { id: 'pink-black', label: 'Bubblegum / black', dark: '#000000', cloudLo: '#D08DAC', cloudHi: '#FFE0ED', inkDark: '#FAE9F0', inkLight: '#000000' },
  { id: 'acid', label: 'Acid / black', dark: '#000000', cloudLo: '#98B958', cloudHi: '#E0F1C7', inkDark: '#EBF1E3', inkLight: '#000000' },
  { id: 'gold', label: 'Gold / black', dark: '#030101', cloudLo: '#BD9851', cloudHi: '#F9E7C8', inkDark: '#F5EEE0', inkLight: '#030101' },
  { id: 'steel', label: 'Steel / navy', dark: '#011227', cloudLo: '#848E95', cloudHi: '#D4D8DB', inkDark: '#EBEFF2', inkLight: '#011227' },
  { id: 'mauve', label: 'Mauve / aubergine', dark: '#24061F', cloudLo: '#AC8598', cloudHi: '#F7E3EC', inkDark: '#F9EAF1', inkLight: '#24061F' },
  { id: 'denim', label: 'Denim / white', dark: '#041F4C', cloudLo: '#748EB1', cloudHi: '#DEEBFC', inkDark: '#F5F8FC', inkLight: '#041F4C' },
  { id: 'clay', label: 'Clay / umber', dark: '#230900', cloudLo: '#A7715E', cloudHi: '#F0D4CA', inkDark: '#FBEAE5', inkLight: '#230900' },
  { id: 'aqua', label: 'Aqua / black', dark: '#000000', cloudLo: '#69BAC3', cloudHi: '#CFF1F5', inkDark: '#E0F3F5', inkLight: '#000000' },
  { id: 'smoke-violet', label: 'Smoke / violet', dark: '#150033', cloudLo: '#9B9BA0', cloudHi: '#E9E9EC', inkDark: '#EEEEF0', inkLight: '#150033' },
  { id: 'night-amber', label: 'Amber / night', dark: '#08081B', cloudLo: '#CB9A5B', cloudHi: '#FDE5C9', inkDark: '#F7EDE0', inkLight: '#08081B' },
  { id: 'petrichor', label: 'Petrichor / umber (wet stone)', dark: '#1B0E04', cloudLo: '#7B8377', cloudHi: '#CED2CC', inkDark: '#ECF0EB', inkLight: '#1B0E04' },
  { id: 'monsoon', label: 'Monsoon teal / ink', dark: '#001015', cloudLo: '#638086', cloudHi: '#C0CDD0', inkDark: '#E6F1F3', inkLight: '#001015' },
  { id: 'eclipse', label: 'Eclipse (dark cloud)', dark: '#000000', cloudLo: '#2B2B2E', cloudHi: '#5E5E63', inkDark: '#F2F2F2', inkLight: '#F2F2F2' },
  { id: 'thunder-violet', label: 'Thunder violet (dark cloud)', dark: '#04020B', cloudLo: '#302844', cloudHi: '#5A5176', inkDark: '#EFECFB', inkLight: '#EFECFB' },
  { id: 'ember-storm', label: 'Ember storm (dark cloud)', dark: '#070201', cloudLo: '#41261A', cloudHi: '#714F3C', inkDark: '#FAECDD', inkLight: '#FAECDD' },
  { id: 'midnight-cloud', label: 'Midnight cloud (dark blue)', dark: '#01030C', cloudLo: '#1B2C44', cloudHi: '#3C5776', inkDark: '#EBF3FC', inkLight: '#EBF3FC' },
  { id: 'snow', label: 'Snow / black', dark: '#000000', cloudLo: '#C6C6C6', cloudHi: '#FAFAFA', inkDark: '#FAFAFA', inkLight: '#000000' },
];

// ---- fonts -------------------------------------------------------------------------------------------------

export const RAIN_RANDOM_FONTS = [
  { id: 'narrow', label: 'Arial Narrow (reference)', family: '"Arial Narrow", "ArialNarrow", "Liberation Sans Narrow", "Helvetica Neue Condensed", sans-serif', weight: 400, load: '400 64px "Liberation Sans Narrow"' },
  { id: 'arial', label: 'Arial / Liberation Sans', family: '"Cadence Arial", Arial, sans-serif', weight: 400, load: '400 64px "Cadence Arial"' },
  { id: 'onest', label: 'Onest', family: '"Onest", "Cadence Arial", sans-serif', weight: 500, load: '500 64px "Onest"' },
  // 2026-12-31 the one shared font list (fontCatalogue.ts, Primo v2's 19 faces): every style offers it
  ...SHARED_FONTS.filter((f) => f.id !== 'arial').map((f) => ({ id: f.id, label: f.label, family: f.stack, weight: f.weight, load: f.load })),
];
export const RAIN_BIG_FONTS = [
  { id: 'bebas', label: 'Bebas Neue', family: '"OPB Bebas Neue", "League Gothic", Impact, sans-serif', weight: 400, squeeze: 1, load: '400 96px "OPB Bebas Neue"' },
  { id: 'league', label: 'League Gothic', family: '"League Gothic", "OPB Bebas Neue", Impact, sans-serif', weight: 400, squeeze: 1, load: '400 96px "League Gothic"' },
  { id: 'anton', label: 'Anton (closest to the reference)', family: '"Op2 Big", "OPB Bebas Neue", Impact, sans-serif', weight: 400, squeeze: 0.95, load: '400 96px "Op2 Big"' },
  { id: 'oswald', label: 'Oswald', family: '"OPB Oswald", "OPB Bebas Neue", Impact, sans-serif', weight: 700, squeeze: 0.85, load: '700 96px "OPB Oswald"' },
  ...SHARED_FONTS.filter((f) => f.id !== 'oswald').map((f) => ({ id: f.id, label: f.label, family: f.stack, weight: f.weight, squeeze: f.squeeze, load: f.load })),
];
export const RAIN_SMALL_FONTS = [
  { id: 'coolvetica', label: 'Coolvetica Rg (reference; Onest until uploaded)', family: '"Coolvetica", "Coolvetica Rg", "Onest", "Cadence Arial", sans-serif', weight: 700, load: '400 48px "Coolvetica"' },
  { id: 'onest', label: 'Onest', family: '"Onest", "Cadence Arial", sans-serif', weight: 600, load: '600 48px "Onest"' },
  { id: 'arial', label: 'Arial / Liberation Sans', family: '"Cadence Arial", Arial, sans-serif', weight: 700, load: '700 48px "Cadence Arial"' },
  ...SHARED_FONTS.filter((f) => !['coolvetica', 'arial'].includes(f.id)).map((f) => ({ id: f.id, label: f.label, family: f.stack, weight: f.weight, load: f.load })),
];
const RANDOM_IDS = RAIN_RANDOM_FONTS.map((f) => f.id) as readonly string[];
const BIG_IDS = RAIN_BIG_FONTS.map((f) => f.id) as readonly string[];
const SMALL_IDS = RAIN_SMALL_FONTS.map((f) => f.id) as readonly string[];

export interface RainFace {
  family: string;
  weight: number;
  squeeze: number;
}
const customFam = (id: string, fb: string) => `"${id.slice(7).replace(/"/g, '')}", ${fb}`;
export function rainRandomFace(id: string): RainFace {
  if (id.startsWith('custom:')) return { family: customFam(id, '"Liberation Sans Narrow", sans-serif'), weight: 400, squeeze: 1 };
  const f = RAIN_RANDOM_FONTS.find((x) => x.id === id) ?? RAIN_RANDOM_FONTS[0];
  return { family: f.family, weight: f.weight, squeeze: 1 };
}
export function rainBigFace(id: string): RainFace {
  if (id.startsWith('custom:')) return { family: customFam(id, '"OPB Bebas Neue", Impact, sans-serif'), weight: 400, squeeze: 1 };
  const f = RAIN_BIG_FONTS.find((x) => x.id === id) ?? RAIN_BIG_FONTS[0];
  return { family: f.family, weight: f.weight, squeeze: f.squeeze };
}
export function rainSmallFace(id: string): RainFace {
  if (id.startsWith('custom:')) return { family: customFam(id, '"Onest", sans-serif'), weight: 500, squeeze: 1 };
  const f = RAIN_SMALL_FONTS.find((x) => x.id === id) ?? RAIN_SMALL_FONTS[0];
  return { family: f.family, weight: f.weight, squeeze: 1 };
}

/**
 * The small typography face (Word build, Highlight, Backdrop line, Word walk). `cool` is Coolvetica's
 * family name when the device draws it (else null). Coolvetica Rg has one weight, so it is asked for at
 * its own 400: asked for 700 the browser smeared a fake bold over its tight letters and they merged (the
 * user's phone, 2026-12-26). Letter spacing is never negative.
 */
export function rainBasicSansFace(smallFont: string, cool: string | null): { family: string; weight: number; tracking: number } {
  const sm = rainSmallFace(smallFont);
  if (smallFont === 'coolvetica' && cool) return { family: `${cool}, ${sm.family}`, weight: 400, tracking: 0.01 };
  return { family: sm.family, weight: sm.weight, tracking: 0.005 };
}

// ---- settings ----------------------------------------------------------------------------------------------

export interface RainLyricsV1Settings {
  v: number;
  /** A palette id or 'custom' (then the five colours below are read). */
  palette: string;
  dark: string;
  cloudLo: string;
  cloudHi: string;
  inkDark: string;
  inkLight: string;
  /** The light background is the drifting cloud texture (reference) or flat. */
  cloudOn: boolean;
  /** Cloud size, % (100 = the old tile; the reference's few big soft lumps measure ~220). */
  cloudScale: number;
  /** Cloud drift speed, % (100 = 0.018 W/s; the reference cloud barely travels, it sways: 20). */
  cloudDrift: number;
  /** Cloud contrast, % (100 = reference). */
  cloudContrast: number;
  /** Cloud swirl: the cloud is domain-warped by slowly moving fbm noise (reference: swaying, veined
   * clouds). Saved as warpOn / warpStrength / ... (it was labelled "Fractal warp" in v2); the app's
   * real Fractal warp is the shared Effects one (style.fractalWarp*), see fxTarget. */
  warpOn: boolean;
  /** Warp strength, % (how far the cloud is pushed). */
  warpStrength: number;
  /** Warp speed, % (how fast the warp field moves). */
  warpSpeed: number;
  /** Warp scale, % (size of the warp swirls; bigger = broader). */
  warpScale: number;
  /** Swap the background on every word (reference). Off = per line. Kept in step with swapMode (= 'word'). */
  flipWords: boolean;
  /** Background swap: every word (reference) / every line / off (v6). */
  swapMode: RainSwapMode;
  /** The first word on the light background (reference: yes). */
  startLight: boolean;

  only: RainOnly;
  wRandom: number;
  wBig: number;
  wCircle: number;
  wBars: number;
  /** The basic typography effects (v5): how often each is picked (0 = off). */
  wBuild: number;
  wHighlight: number;
  wFade: number;
  wScript: number;
  wOutline: number;
  wBackdrop: number;
  wOneWord: number;
  wWalk: number;
  wBand: number;
  maxWords: number;

  // basic typography effects (shared)
  /** Text size of the typography effects: small-line cap height, % of the frame scale sqrt(W x H) (v6; v5 was % of the short side, default 4.6). */
  bxSize: number;
  /** Tall words (script over caps, outline, backdrop): largest cap height, % of the short side (reference ~75). */
  bxTall: number;
  /** Tall words font (one of the big-word fonts; reference: League Gothic-like condensed caps). */
  bxTallFont: string;
  /** Stacked fade-in: how long a word takes to fade in, s (reference ~0.4). */
  bxFadeSec: number;
  bxSerif: RainSerifFont;
  /** Stacked fade-in: the longest word in the accent colour (reference: pink "love"). */
  bxAccentOn: boolean;
  bxAccent: string;
  /** Word highlight: brightness of the words not being sung, % (reference ~40). */
  bxDim: number;
  /** Outline words: line weight, thousandths of the short side. */
  bxStroke: number;
  /** Script over caps: the script word, and its tilt in degrees (reference ~-8). */
  bxScript: RainScriptFont;
  bxTilt: number;
  /** Strength of the muted tone of the giant background words, % of the ink over the background (reference ~45). */
  bxMuted: number;
  /** Band: height, % of the frame height (reference ~0.7 H in 4:3). */
  bxBand: number;

  // random words
  randomFont: string;
  /** Big word size, % of the frame height (font px; reference 21: "that" ascender to baseline 0.16 H). */
  randomSize: number;
  /** Small word size, % of the big words (reference 52). */
  randomSmall: number;
  /** Every other word is small (reference: that's / the / best / part); share of those drawn small, %. */
  randomSmallShare: number;
  /** Size jitter, % (reference ~12). */
  randomJitter: number;
  /** Widest row, % of the frame width (reference "that you right": 0.51 W). */
  randomRowWidth: number;
  /** Two rows, the words split in half (reference: "that's the / best part", "baby, the / trust"). */
  randomTwoRows: boolean;
  /** Cluster glide toward the middle as words land, % (reference: none, it slides right instead). */
  randomFollow: number;
  /** Glide time, s. */
  randomGlideSec: number;
  /** Slide of the cluster over the line, % of the reference (0.045 W to the right, fast then slowing). */
  randomDrift: number;
  /** How a random-word line leaves. */
  randomExit: RainExit;
  /** Zoom exit: how big it gets, % (reference: 1.76x after 0.3 s, ~400 % at 0.47 s, accelerating). */
  exitZoom: number;
  /** Exit time, s (reference ~0.47). */
  exitSec: number;

  // big words
  bigFont: string;
  /** Largest cap height, % of the frame height (reference 53-62). */
  bigCap: number;
  /** Width a long word is fitted to, % W (reference TRUST 73, OTHER 80). */
  bigWidth: number;
  /** Extra weight on the big words, % (100 = an outline of 0.03 em: the reference's caps are heavier than Anton). */
  bigBold: number;
  popOn: boolean;
  /** Pop: size the first word of a line starts at, % (reference TRUST: ~50). */
  popFrom: number;
  /** Pop time, s (reference: 0.75, a long ease-out that keeps growing until the next word). */
  popSec: number;
  scaleDownOn: boolean;
  /** Scale-down: size it comes in at, % (reference OTHER: 126). */
  scaleDownFrom: number;
  /** Scale-down time, s (reference 0.55, ease-out). */
  scaleDownSec: number;
  stretchOn: boolean;
  /** Stretch: height it starts at, % (reference IN: 42 % tall, full width). */
  stretchFrom: number;
  /** Stretch time, s (reference 0.72). */
  stretchSec: number;
  /** The last big word dissolves into the next scene over this, s (reference LOVE / EYES / ME ~0.3). */
  fadeSec: number;
  /** ...growing to this size while it dissolves, % (reference LOVE ~120). */
  fadeZoom: number;

  // small text (circle / bars)
  smallFont: string;
  /** Small text cap height, % of H x 10 (reference 72 = 0.072 H with the Onest stand-in, as wide as Coolvetica's line). */
  smallSize: number;

  // circle
  /** First radius, % of the frame's short side (reference 15: 0.15 H). */
  circleStart: number;
  /** Radius reached at the end of the line, % of the half diagonal (reference ~98: it covers the frame as the line ends). */
  circleEnd: number;

  // bars
  /** Thinnest band, % H (reference "can": 0.39 H). */
  barMin: number;
  /** Widest band, % H (reference "I": 0.63 H). */
  barMax: number;
  /** Band height glide when a word lands, s (reference ~0.23, ease-out). */
  barGlideSec: number;
  /** Band tilt, degrees (reference: +0.4 -> -0.3 turning slowly). */
  barTilt: number;
  /** The bars dissolve into the next scene over this, s (reference ~0.25). */
  barFadeSec: number;

  /** Height of the text centre, % (reference 50). */
  textY: number;
  /** Normal (small) words: lowercase (default) or as written (v7). The capital effects keep their caps. */
  wordCase: RainWordCase;

  pawShow: boolean;
  pawSize: number;
  /** The app's Fractal warp (Effects, style.fractalWarpEnabled): on the lyrics only or the whole video. */
  fxTarget: RainWarpTarget;
  /** The Fractal warp also bends the watermark (v1 / v2 / v3). */
  fxWarpWm: boolean;
  wmShow: boolean;
  wmText: string;
  wmSize: number;
  wmMode: RainWmMode;
  wmPlace: RainWmPlace;
  /** Watermark on every Nth line (1 = every line). */
  wmEvery: number;
  wm2Place: RainWm2Place;
  seed: number;
}

export const RAIN_LYRICS_V1_DEFAULTS: RainLyricsV1Settings = {
  v: RAIN_LYRICS_V1_VERSION,
  palette: 'storm',
  dark: RAIN_PALETTES[0].dark,
  cloudLo: RAIN_PALETTES[0].cloudLo,
  cloudHi: RAIN_PALETTES[0].cloudHi,
  inkDark: RAIN_PALETTES[0].inkDark,
  inkLight: RAIN_PALETTES[0].inkLight,
  cloudOn: true,
  cloudScale: 220,
  cloudDrift: 20,
  cloudContrast: 100,
  warpOn: true,
  warpStrength: 100,
  warpSpeed: 100,
  warpScale: 100,
  flipWords: true,
  swapMode: 'word',
  startLight: true,
  only: 'auto',
  wRandom: 60,
  wBig: 70,
  wCircle: 40,
  wBars: 35,
  wBuild: 35,
  wHighlight: 30,
  wFade: 30,
  wScript: 30,
  wOutline: 25,
  wBackdrop: 25,
  wOneWord: 25,
  wWalk: 20,
  wBand: 20,
  maxWords: 7,
  bxSize: 6.4,
  bxTall: 75,
  bxTallFont: 'league',
  bxFadeSec: 0.4,
  bxSerif: 'fraunces',
  bxAccentOn: false,
  bxAccent: '#E0338A',
  bxDim: 40,
  bxStroke: 4,
  bxScript: 'italianno',
  bxTilt: -8,
  bxMuted: 45,
  bxBand: 56,
  randomFont: 'narrow',
  randomSize: 21,
  randomSmall: 52,
  randomSmallShare: 100,
  randomJitter: 12,
  randomRowWidth: 55,
  randomTwoRows: true,
  randomFollow: 0,
  randomGlideSec: 0.45,
  randomDrift: 100,
  randomExit: 'auto',
  exitZoom: 500,
  exitSec: 0.5,
  bigFont: 'anton',
  bigCap: 55,
  bigWidth: 80,
  bigBold: 15,
  popOn: true,
  popFrom: 50,
  popSec: 0.75,
  scaleDownOn: true,
  scaleDownFrom: 126,
  scaleDownSec: 0.55,
  stretchOn: true,
  stretchFrom: 42,
  stretchSec: 0.72,
  fadeSec: 0.3,
  fadeZoom: 118,
  smallFont: 'coolvetica',
  smallSize: 72,
  circleStart: 14,
  circleEnd: 94,
  barMin: 36,
  barMax: 63,
  barGlideSec: 0.23,
  barTilt: 0.5,
  barFadeSec: 0.25,
  textY: 50,
  wordCase: 'lower',
  pawShow: true,
  pawSize: 100,
  fxTarget: 'text',
  fxWarpWm: true,
  wmShow: true,
  wmText: '',
  wmSize: 100,
  wmMode: 'v1',
  wmPlace: 'jump',
  wmEvery: 1,
  wm2Place: 'reference',
  seed: 1,
};

export const RAIN_LYRICS_V1_SPEC = {
  cloudScale: { min: 40, max: 300, step: 5 },
  cloudDrift: { min: 0, max: 400, step: 5 },
  cloudContrast: { min: 0, max: 200, step: 5 },
  warpStrength: { min: 0, max: 300, step: 5 },
  warpSpeed: { min: 0, max: 400, step: 5 },
  warpScale: { min: 30, max: 300, step: 5 },
  wRandom: { min: 0, max: 100, step: 1 },
  wBig: { min: 0, max: 100, step: 1 },
  wCircle: { min: 0, max: 100, step: 1 },
  wBars: { min: 0, max: 100, step: 1 },
  wBuild: { min: 0, max: 100, step: 1 },
  wHighlight: { min: 0, max: 100, step: 1 },
  wFade: { min: 0, max: 100, step: 1 },
  wScript: { min: 0, max: 100, step: 1 },
  wOutline: { min: 0, max: 100, step: 1 },
  wBackdrop: { min: 0, max: 100, step: 1 },
  wOneWord: { min: 0, max: 100, step: 1 },
  wWalk: { min: 0, max: 100, step: 1 },
  wBand: { min: 0, max: 100, step: 1 },
  bxSize: { min: 2, max: 14, step: 0.1 },
  bxTall: { min: 15, max: 95, step: 1 },
  bxFadeSec: { min: 0.05, max: 1.5, step: 0.05 },
  bxDim: { min: 5, max: 90, step: 1 },
  bxStroke: { min: 0.5, max: 12, step: 0.5 },
  bxTilt: { min: -30, max: 30, step: 1 },
  bxMuted: { min: 10, max: 90, step: 1 },
  bxBand: { min: 10, max: 70, step: 1 },
  maxWords: { min: 2, max: 12, step: 1 },
  randomSize: { min: 5, max: 35, step: 0.5 },
  randomSmall: { min: 25, max: 100, step: 1 },
  randomSmallShare: { min: 0, max: 100, step: 1 },
  randomJitter: { min: 0, max: 40, step: 1 },
  randomRowWidth: { min: 25, max: 90, step: 1 },
  randomFollow: { min: 0, max: 100, step: 1 },
  randomGlideSec: { min: 0.1, max: 1.5, step: 0.05 },
  randomDrift: { min: 0, max: 400, step: 5 },
  exitZoom: { min: 110, max: 800, step: 10 },
  exitSec: { min: 0.1, max: 1.2, step: 0.01 },
  bigCap: { min: 20, max: 75, step: 1 },
  bigWidth: { min: 40, max: 95, step: 1 },
  bigBold: { min: 0, max: 200, step: 5 },
  popFrom: { min: 20, max: 99, step: 1 },
  popSec: { min: 0.05, max: 1.5, step: 0.01 },
  scaleDownFrom: { min: 105, max: 400, step: 1 },
  scaleDownSec: { min: 0.04, max: 1.5, step: 0.01 },
  stretchFrom: { min: 10, max: 99, step: 1 },
  stretchSec: { min: 0.05, max: 1.5, step: 0.01 },
  fadeSec: { min: 0, max: 1, step: 0.05 },
  fadeZoom: { min: 100, max: 200, step: 1 },
  smallSize: { min: 15, max: 120, step: 1 },
  circleStart: { min: 3, max: 60, step: 1 },
  circleEnd: { min: 20, max: 130, step: 1 },
  barMin: { min: 10, max: 95, step: 1 },
  barMax: { min: 10, max: 100, step: 1 },
  barGlideSec: { min: 0.03, max: 1, step: 0.01 },
  barTilt: { min: 0, max: 8, step: 0.1 },
  barFadeSec: { min: 0, max: 1, step: 0.05 },
  textY: { min: 25, max: 75, step: 1 },
  pawSize: { min: 40, max: 300, step: 1 },
  wmSize: { min: 40, max: 300, step: 1 },
  wmEvery: { min: 1, max: 8, step: 1 },
} as const;
export type RainNumKey = keyof typeof RAIN_LYRICS_V1_SPEC;

/**
 * v1 saves (before 2026-12-24) stored every setting, so their motion would keep the old (too short,
 * stepped) values: a v1 value still equal to the old default moves to the new measured default; a
 * value the user changed is kept. The glitch keys (slices, circleTear, smear exit) are not read at all.
 */
const V1_DEFAULTS: Partial<Record<RainNumKey, number>> = {
  cloudScale: 100,
  cloudDrift: 100,
  randomRowWidth: 40,
  randomFollow: 8,
  exitZoom: 340,
  exitSec: 0.3,
  popFrom: 78,
  popSec: 0.27,
  scaleDownFrom: 170,
  scaleDownSec: 0.12,
  circleStart: 24,
  barMin: 30,
  barMax: 85,
  barTilt: 1.5,
  barFadeSec: 0.27,
};

/** v5's default text size (% of the short side). */
const V5_BX_SIZE = 4.6;
const V5_BX_STROKE = 2.5;

const HEX = /^#[0-9a-fA-F]{6}$/;
const hex = (v: unknown, d: string) => (typeof v === 'string' && HEX.test(v) ? v.toUpperCase() : d);
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const oneOf = <T extends string>(v: unknown, list: readonly T[], d: T): T => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : d);
const face = (v: unknown, ids: readonly string[], d: string) => (typeof v === 'string' && (ids.includes(v) || /^custom:.{1,80}$/.test(v)) ? v : d);

export function rainLyricsV1Settings(style: Pick<LyricStyleConfig, 'rainLyricsV1'> | null | undefined): RainLyricsV1Settings {
  const r = (style?.rainLyricsV1 && typeof style.rainLyricsV1 === 'object' ? style.rainLyricsV1 : {}) as Record<string, unknown>;
  const D = RAIN_LYRICS_V1_DEFAULTS;
  const out = { ...D } as RainLyricsV1Settings;
  const o = out as unknown as Record<string, unknown>;
  const oldSave = typeof r.v === 'number' && r.v < 2;
  for (const k of Object.keys(RAIN_LYRICS_V1_SPEC) as RainNumKey[]) {
    const sp = RAIN_LYRICS_V1_SPEC[k];
    let v = r[k];
    if (oldSave && typeof v === 'number' && V1_DEFAULTS[k] !== undefined && Math.abs(v - (V1_DEFAULTS[k] as number)) < 1e-9) v = D[k];
    o[k] = typeof v === 'number' && Number.isFinite(v) ? Math.min(sp.max, Math.max(sp.min, v)) : D[k];
  }
  // saves from before the basic typography effects (v < 5) keep their mix: the new effects stay off (the v4
  // compositions' weights / sizes are simply not read, so they are dropped on the next save)
  if (typeof r.v === 'number' && r.v < 5) for (const e of RAIN_BASIC_EFFECTS) out[RAIN_BASIC_WEIGHT[e]] = 0;
  // v5 measured the text size on the short side with a 4.6 default: the old default moves to the new
  // one, a size the user changed keeps its proportion to it (both grow by the same factor)
  if (typeof r.v === 'number' && r.v < 6 && typeof r.bxSize === 'number' && Number.isFinite(r.bxSize)) {
    const sp = RAIN_LYRICS_V1_SPEC.bxSize;
    out.bxSize = Math.abs(r.bxSize - V5_BX_SIZE) < 1e-9 ? D.bxSize : Math.round(Math.min(sp.max, Math.max(sp.min, (r.bxSize * D.bxSize) / V5_BX_SIZE)) * 10) / 10;
  }
  // v5's outline weight default (2.5) was a hairline on a phone preview
  if (typeof r.v === 'number' && r.v < 6 && r.bxStroke === V5_BX_STROKE) out.bxStroke = D.bxStroke;
  out.maxWords = Math.round(out.maxWords);
  for (const k of ['cloudOn', 'warpOn', 'flipWords', 'startLight', 'randomTwoRows', 'popOn', 'scaleDownOn', 'stretchOn', 'pawShow', 'wmShow', 'fxWarpWm', 'bxAccentOn'] as const) out[k] = bool(r[k], D[k]);
  out.wmEvery = Math.round(out.wmEvery);
  // saves before v6 only had "Swap colours on every word" (flipWords): on = every word, off = every line
  // (a flipWords switched elsewhere, e.g. the Effects list's "Colour swap on every word", wins over a
  // swapMode that no longer agrees with it)
  out.swapMode = oneOf(r.swapMode, RAIN_SWAP_MODES, out.flipWords ? 'word' : 'line');
  if (out.flipWords !== (out.swapMode === 'word')) out.swapMode = out.flipWords ? 'word' : 'line';
  out.flipWords = out.swapMode === 'word';
  out.wordCase = oneOf(r.wordCase, RAIN_WORD_CASES, D.wordCase);
  out.bxSerif = oneOf(r.bxSerif, RAIN_SERIF_FONTS.map((f) => f.id), D.bxSerif);
  out.bxScript = oneOf(r.bxScript, RAIN_SCRIPT_FONTS.map((f) => f.id), D.bxScript);
  out.bxTallFont = face(r.bxTallFont, BIG_IDS, D.bxTallFont);
  out.bxAccent = hex(r.bxAccent, D.bxAccent);
  out.fxTarget = oneOf(r.fxTarget, ['text', 'video'] as const, D.fxTarget);
  out.wmMode = oneOf(r.wmMode, RAIN_WM_MODES, D.wmMode);
  // saves before v3 only had the handle in the gaps: they get Watermark v1 following the text (the
  // gaps spot stays one of its places)
  out.wmPlace = oneOf(r.wmPlace, RAIN_WM_PLACES, D.wmPlace);
  out.wm2Place = oneOf(r.wm2Place, RAIN_WM2_PLACES, D.wm2Place);
  for (const k of ['dark', 'cloudLo', 'cloudHi', 'inkDark', 'inkLight'] as const) out[k] = hex(r[k], D[k]);
  out.palette = typeof r.palette === 'string' && (r.palette === 'custom' || RAIN_PALETTES.some((p) => p.id === r.palette)) ? r.palette : D.palette;
  out.only = oneOf(r.only, ['auto', ...RAIN_EFFECTS] as const, D.only);
  // 'smear' (torn streaks, removed with the glitch) falls back to the zoom
  out.randomExit = oneOf(r.randomExit, ['auto', 'zoom', 'cut'] as const, D.randomExit);
  out.randomFont = face(r.randomFont, RANDOM_IDS, D.randomFont);
  // v1's default big font was Bebas Neue; Anton (+ extra weight) is much closer to the reference's caps
  out.bigFont = oldSave && r.bigFont === 'bebas' ? D.bigFont : face(r.bigFont, BIG_IDS, D.bigFont);
  out.smallFont = face(r.smallFont, SMALL_IDS, D.smallFont);
  out.wmText = typeof r.wmText === 'string' ? r.wmText.slice(0, 64) : D.wmText;
  out.seed = typeof r.seed === 'number' && Number.isFinite(r.seed) ? Math.round(Math.min(99999, Math.max(0, r.seed))) : D.seed;
  if (out.barMax < out.barMin) out.barMax = out.barMin;
  out.v = RAIN_LYRICS_V1_VERSION;
  return out;
}

export function rainColors(s: Pick<RainLyricsV1Settings, 'palette' | 'dark' | 'cloudLo' | 'cloudHi' | 'inkDark' | 'inkLight'>): Omit<RainPalette, 'id' | 'label'> {
  const p = RAIN_PALETTES.find((x) => x.id === s.palette);
  if (p) return { dark: p.dark, cloudLo: p.cloudLo, cloudHi: p.cloudHi, inkDark: p.inkDark, inkLight: p.inkLight };
  return { dark: s.dark, cloudLo: s.cloudLo, cloudHi: s.cloudHi, inkDark: s.inkDark, inkLight: s.inkLight };
}

/** WCAG contrast ratio of two #rrggbb colours (1 .. 21). */
export function rainContrast(a: string, b: string): number {
  const lum = (h: string) => {
    const n = parseInt(h.slice(1), 16);
    const f = (c: number) => {
      const x = c / 255;
      return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f((n >> 16) & 255) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255);
  };
  const x = lum(a);
  const y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/**
 * The invert band's colour and the words on it. On the cloud the band is the cloud's ink and the words
 * the other ink; a dark-cloud palette (light ink on both backgrounds, e.g. Eclipse) would put light words
 * on a light band there, so its words take the dark background colour instead.
 */
export function rainBandColors(col: Pick<RainPalette, 'dark' | 'inkDark' | 'inkLight'>, light: boolean): { band: string; text: string } {
  if (!light) return { band: col.inkDark, text: col.dark };
  return { band: col.inkLight, text: rainContrast(col.inkLight, col.inkDark) >= 3 ? col.inkDark : col.dark };
}

export function rainResetToReference(s: RainLyricsV1Settings): RainLyricsV1Settings {
  const keep = (k: 'randomFont' | 'bigFont' | 'smallFont') => (s[k].startsWith('custom:') ? s[k] : RAIN_LYRICS_V1_DEFAULTS[k]);
  // the basic typography effects are not in the reference clip: their switches stay as the user set them
  const fx = Object.fromEntries(RAIN_BASIC_EFFECTS.map((e) => [RAIN_BASIC_WEIGHT[e], s[RAIN_BASIC_WEIGHT[e]]])) as Pick<RainLyricsV1Settings, RainBasicWeightKey>;
  return { ...RAIN_LYRICS_V1_DEFAULTS, ...fx, wmText: s.wmText, seed: s.seed, randomFont: keep('randomFont'), bigFont: keep('bigFont'), smallFont: keep('smallFont') };
}

// ---- plan --------------------------------------------------------------------------------------------------

export interface RainWord {
  text: string;
  start: number;
  end: number;
  /**
   * The word revealed syllable by syllable (reference: "ba" -> "baby,", "not" -> "nothin'", "wan" ->
   * "wanna", the background swapping on each step): cumulative texts and when each shows. Big words
   * show whole (one part).
   */
  parts?: string[];
  partStarts?: number[];
}
export interface RainSeg {
  index: number;
  effect: RainEffect;
  words: RainWord[];
  start: number;
  until: number;
  /** Random words: how the line leaves. */
  exit: 'zoom' | 'cut';
  /** Big words: how the first word comes in. */
  entry: RainEntry;
  /** Something else starts right as this line ends (else a gap with the handle follows). */
  joined: boolean;
  /** Background light at the line's first word (it then swaps per word when flipWords). */
  light0: boolean;
  /**
   * How many lines in a row before this one had the same effect (0 = a different effect, or the first
   * line). Only above 0 when one effect is on ("Effect for every line", or a one-effect mix): the effect
   * then alternates its own variation on odd values (slide direction, tilt, outline / solid start), so
   * two lines in a row never look exactly the same.
   */
  variant: number;
}
export interface RainPlan {
  segs: RainSeg[];
}

export const RAIN_HOLD_SEC = 0.5;
const letters = (w: string) => w.replace(/[^\p{L}\p{N}]/gu, '');

export interface RainLineShape {
  nWords: number;
  secPerWord: number;
  /** Words of 1-3 letters. */
  short: number;
}

export function rainShapeFit(e: RainEffect, sh: RainLineShape): number {
  const n = sh.nWords;
  switch (e) {
    case 'random':
      return n >= 4 ? 1.25 : n === 3 ? 0.75 : 0.12;
    case 'big':
      return (n <= 2 ? 1.8 : n === 3 ? 1.4 : n === 4 ? 0.45 : 0.12) * (sh.secPerWord < 0.18 ? 0.5 : 1);
    case 'circle':
      return n >= 3 && n <= 6 ? 1 : n === 2 ? 0.4 : 0.15;
    case 'bars':
      return n >= 2 && n <= 5 ? 0.9 * (sh.short >= 2 ? 1.2 : 1) : 0.15;
    // the basic typography effects: one word at a time wants short, unhurried lines; a whole line on
    // screen (highlight, band, build) takes a few more words
    case 'build':
      return n >= 3 && n <= 8 ? 1 : n === 2 ? 0.6 : 0.2;
    case 'highlight':
      return n >= 4 && n <= 9 ? 1.1 : n === 3 ? 0.6 : 0.15;
    case 'fade':
      return n >= 2 && n <= 6 ? 1 : 0.25;
    case 'script':
    case 'outline':
    case 'oneword':
      return (n <= 3 ? 1.3 : n === 4 ? 0.8 : 0.25) * (sh.secPerWord < 0.18 ? 0.5 : 1);
    case 'walk':
      return (n >= 3 && n <= 6 ? 1 : 0.3) * (sh.secPerWord < 0.15 ? 0.5 : 1);
    case 'backdrop':
      return n >= 3 && n <= 7 ? 1 : 0.25;
    case 'band':
      return n >= 3 && n <= 8 ? 0.9 : 0.25;
    default:
      return 0.3;
  }
}

function weightOf(s: RainLyricsV1Settings, e: RainEffect): number {
  if (isRainBasic(e)) return s[RAIN_BASIC_WEIGHT[e]];
  return e === 'random' ? s.wRandom : e === 'big' ? s.wBig : e === 'circle' ? s.wCircle : s.wBars;
}

/**
 * The effect of line part i: weighted by "How often" and the line's shape, seeded by the line index (so
 * the preview and the export pick the same). Never the effect of the line before (2026-12-26, the user:
 * "some effects do the exact same thing twice in a row"), unless it is the only effect in the mix.
 */
export function rainPickEffect(s: RainLyricsV1Settings, i: number, sh: RainLineShape, prev: RainEffect | null): RainEffect {
  if (s.only !== 'auto') return s.only;
  const others = RAIN_EFFECTS.some((e) => e !== prev && weightOf(s, e) > 0);
  const ws = RAIN_EFFECTS.map((e) => (e === prev && others ? 0 : Math.max(0, weightOf(s, e) * rainShapeFit(e, sh))));
  const total = ws.reduce((a, b) => a + b, 0);
  if (total <= 0) return 'big';
  let r = hash3(s.seed, i, 91) * total;
  for (let k = 0; k < ws.length; k++) {
    r -= ws[k];
    if (r < 0) return RAIN_EFFECTS[k];
  }
  return RAIN_EFFECTS[RAIN_EFFECTS.length - 1];
}

function chunkWords<T>(words: T[], maxWords: number): T[][] {
  if (words.length <= maxWords) return [words];
  const n = Math.ceil(words.length / maxWords);
  const size = Math.ceil(words.length / n);
  const out: T[][] = [];
  for (let i = 0; i < words.length; i += size) out.push(words.slice(i, i + size));
  return out;
}

function wordsOf(line: LyricLine): RainWord[] {
  let words = (Array.isArray(line.words) ? line.words : [])
    .filter((w) => w && typeof w.text === 'string' && w.text.trim() && Number.isFinite(w.start))
    .map((w) => ({ text: w.text.trim(), start: w.start, end: Number.isFinite(w.end) ? w.end : w.start + 0.3 }));
  if (!words.length) {
    const toks = String(line.text || '').split(/\s+/).filter(Boolean);
    const end = Number.isFinite(line.end) ? line.end : line.start + 2;
    const span = Math.max(0.2, end - line.start);
    words = toks.map((t, i) => ({ text: t, start: line.start + (span * i) / Math.max(1, toks.length), end: line.start + (span * (i + 1)) / Math.max(1, toks.length) }));
  }
  return words.sort((a, b) => a.start - b.start);
}

/**
 * Plans the lyrics into line segments with one effect each. `force` pins the effect of line part i
 * (frame harnesses matching a reference clip, tests); missing entries are picked as usual.
 */
export function planRain(lines: LyricLine[], s: RainLyricsV1Settings, force?: ReadonlyArray<RainEffect | null | undefined>): RainPlan {
  const sorted = (Array.isArray(lines) ? lines : []).filter((l) => l && Number.isFinite(l.start)).slice().sort((a, b) => a.start - b.start);
  const parts: Array<{ words: RainWord[]; lineEnd: number }> = [];
  for (const line of sorted) {
    const ws = wordsOf(line);
    if (!ws.length) continue;
    const chunks = chunkWords(ws, Math.max(2, s.maxWords));
    chunks.forEach((c, k) => {
      const last = c[c.length - 1];
      parts.push({ words: c, lineEnd: k === chunks.length - 1 && Number.isFinite(line.end) ? Math.max(line.end, last.end) : last.end });
    });
  }
  const segs: RainSeg[] = [];
  let prev: RainEffect | null = null;
  let light = s.startLight;
  parts.forEach((p, i) => {
    const ws = p.words;
    const span = Math.max(0.05, ws[ws.length - 1].end - ws[0].start);
    const shape: RainLineShape = { nWords: ws.length, secPerWord: span / ws.length, short: ws.filter((w) => letters(w.text).length <= 3).length };
    const effect = force?.[i] ?? rainPickEffect(s, i, shape, prev);
    // a big-word line cuts to the other colour on its first word; other lines start on the colour the
    // last line ended on (reference: "part" -> "baby," both on the cloud, "trust" -> "TRUST" a cut)
    // (after the circle the frame is all disc colour, the background's opposite: the big word's cut is
    // to the background colour, OTHER / GET in the reference)
    // after a gap (the light background with the handle) a line carries on from the light background
    // (reference: LOVE dissolves into the handle, then the bars come in on the cloud)
    const before = segs[segs.length - 1];
    const swapOff = s.swapMode === 'off';
    if (before && s.flipWords && ws[0].start - before.until > 0.3) light = true;
    if (i > 0 && !swapOff && (!s.flipWords || (effect === 'big' && prev !== 'circle'))) light = !light;
    if (swapOff) light = s.startLight;
    prev = effect;
    const exitPick: 'zoom' | 'cut' = s.randomExit === 'cut' ? 'cut' : 'zoom';
    const prevEffect = i > 0 ? segs[i - 1].effect : null;
    // reference: TRUST pops after random words, IN stretches up after the bars, OTHER scales down after
    // the circle; otherwise a pop (or whichever entry is switched on)
    const want: RainEntry = prevEffect === 'circle' ? 'scaleDown' : prevEffect === 'bars' ? 'stretch' : 'pop';
    const on = (e: RainEntry) => (e === 'pop' ? s.popOn : e === 'stretch' ? s.stretchOn : e === 'scaleDown' ? s.scaleDownOn : true);
    // never the entry the last big-word line had (two big lines never come in the same way in a row),
    // unless it is the only one switched on
    const lastBig = [...segs].reverse().find((g) => g.effect === 'big');
    const ENTRIES = ['pop', 'stretch', 'scaleDown'] as const;
    const onList = ENTRIES.filter((e) => on(e));
    let entry: RainEntry = on(want) ? want : onList[0] ?? 'none';
    // big lines back to back (big words only): the entries take turns, pop -> stretch -> scale down
    if (effect === 'big' && prevEffect === 'big' && lastBig && onList.length > 1) {
      const k = onList.indexOf(lastBig.entry as (typeof ENTRIES)[number]);
      entry = onList[(k + 1) % onList.length];
    } else if (effect === 'big' && lastBig && lastBig.entry === entry && onList.length > 1) {
      const k = onList.indexOf(entry as (typeof ENTRIES)[number]);
      entry = onList[(k + 1) % onList.length];
    }
    const variant = before && before.effect === effect ? before.variant + 1 : 0;
    segs.push({
      index: i,
      effect,
      // big words and the basic effects that swap per word (or not at all) show whole words (no syllable steps)
      words: ws.map((w) => (effect === 'big' || (isRainBasic(effect) && RAIN_BASIC_SWAP[effect] !== 'steps') ? { ...w, parts: [w.text], partStarts: [w.start] } : { ...w, ...rainWordParts(w) })),
      start: ws[0].start,
      until: Math.max(p.lineEnd, ws[ws.length - 1].start + RAIN_HOLD_SEC),
      exit: exitPick,
      entry,
      joined: false,
      light0: light,
      variant,
    });
    // the line ends on this colour (it swaps on every word after the first)
    if (s.flipWords && s.swapMode !== 'off' && !rainNoSwap(effect)) {
      const sg = segs[segs.length - 1];
      const steps = isRainBasic(effect) ? sg.words.length : sg.words.reduce((a, w) => a + (w.parts?.length ?? 1), 0);
      if (steps % 2 === 0) light = !light;
    }
  });
  for (let i = 0; i < segs.length; i++) {
    const next = segs[i + 1];
    if (next) segs[i].until = Math.min(Math.max(segs[i].until, segs[i].start + 0.1), next.start);
    segs[i].joined = Boolean(next && next.start - segs[i].until < 0.06);
  }
  return { segs };
}

export function rainSegAt(plan: Pick<RainPlan, 'segs'>, t: number): number {
  const segs = plan.segs;
  let lo = 0;
  let hi = segs.length - 1;
  let found = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (segs[m].start <= t + 1e-9) {
      found = m;
      lo = m + 1;
    } else hi = m - 1;
  }
  if (found < 0) return -1;
  return t < segs[found].until ? found : -1;
}

/** Words shown at t and when the last of them landed. */
export function rainShownAt(seg: RainSeg, t: number): { n: number; landed: number; steps: number; part: string } {
  let n = 0;
  let landed = seg.start;
  let steps = 0;
  let part = '';
  for (const w of seg.words) {
    if (w.start <= t + 1e-9) {
      n++;
      landed = w.start;
      const ps = w.partStarts ?? [w.start];
      let k = 0;
      while (k + 1 < ps.length && ps[k + 1] <= t + 1e-9) k++;
      steps += k + 1;
      part = w.parts?.[k] ?? w.text;
    } else break;
  }
  return { n, landed, steps, part };
}

/** Effects that keep one background for the whole line (Word highlight, Stacked fade-in, Band). */
export const rainNoSwap = (e: RainEffect) => isRainBasic(e) && RAIN_BASIC_SWAP[e] === 'none';

/**
 * Background light at t inside a segment: swapping per step when flipWords (the four original effects
 * on every syllable step, the typography effects on every whole word), constant when the swap is per
 * line or off.
 */
export function rainLightAt(seg: RainSeg, s: Pick<RainLyricsV1Settings, 'flipWords'> & { swapMode?: RainSwapMode }, t: number): boolean {
  if (!s.flipWords || s.swapMode === 'off' || s.swapMode === 'line' || rainNoSwap(seg.effect)) return seg.light0;
  const { steps, n } = rainShownAt(seg, t);
  const k = isRainBasic(seg.effect) ? n : steps;
  return Math.max(0, k - 1) % 2 === 0 ? seg.light0 : !seg.light0;
}

/** Sets the background swap (flipWords follows it). */
export const rainSwapPatch = (m: RainSwapMode): Pick<RainLyricsV1Settings, 'swapMode' | 'flipWords'> => ({ swapMode: m, flipWords: m === 'word' });

/**
 * Effect mix chips: the patch that puts effect e in the mix (at its default weight) or takes it out
 * (weight 0); null when it is the last effect in the mix (one always stays).
 */
export function rainMixToggle(s: RainLyricsV1Settings, e: RainEffect): Partial<RainLyricsV1Settings> | null {
  const k = rainWeightKey(e);
  if (s[k] > 0) {
    const others = RAIN_WEIGHT_KEYS.filter((x) => x !== k && s[x] > 0).length;
    if (others === 0) return null;
    const patch: Partial<RainLyricsV1Settings> = { [k]: 0 };
    if (s.only === e) patch.only = 'auto';
    return patch;
  }
  return { [k]: RAIN_LYRICS_V1_DEFAULTS[k] } as Partial<RainLyricsV1Settings>;
}

/** The weight ("How often") key of an effect. */
export function rainWeightKey(e: RainEffect): RainWeightKey {
  if (isRainBasic(e)) return RAIN_BASIC_WEIGHT[e];
  return e === 'random' ? 'wRandom' : e === 'big' ? 'wBig' : e === 'circle' ? 'wCircle' : 'wBars';
}

/** The effects in the mix (weight > 0), in panel order. */
export const rainMixEffects = (s: RainLyricsV1Settings): RainEffect[] => RAIN_EFFECTS.filter((e) => s[rainWeightKey(e)] > 0);

// ---- motion ------------------------------------------------------------------------------------------------

export const easeOut3 = (u: number) => 1 - Math.pow(1 - Math.max(0, Math.min(1, u)), 3);
/** Soft glide: starts and stops with zero speed (C1 at both ends, fastest at a third). */
export const easeGlide = (u: number) => {
  const x = Math.max(0, Math.min(1, u));
  const v = 1 - x;
  return 1 - v * v * v * (1 + 3 * x);
};
/** Smoothstep 0..1 (fades, so nothing starts or stops with a jolt). */
export const smooth01 = (u: number) => {
  const x = Math.max(0, Math.min(1, u));
  return x * x * (3 - 2 * x);
};
/**
 * Smooth 1-D value noise in -0.5..0.5: seeded values at whole x, quintic-blended in between (no
 * steps, no kinks). Continuous in x, so an effect driven by noise(t * rate) moves fluidly at any
 * frame rate.
 */
export function smoothNoise1(seed: number, a: number, x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * f * (f * (f * 6 - 15) + 10);
  const v0 = hash3(seed, a, i);
  const v1 = hash3(seed, a, i + 1);
  return v0 + (v1 - v0) * u - 0.5;
}

/** Ease-out with power p: 1 - (1 - u)^p (p 5-6 is the reference's long, settling pop). */
export const easeOutPow = (u: number, p: number) => 1 - Math.pow(1 - Math.max(0, Math.min(1, u)), p);

/**
 * Big word entry scale at dt after it lands: from -> 1 on a power-6 ease-out over `sec` (measured on
 * the reference: TRUST 0.39 -> 0.68 -> 0.77 -> 0.83 ... of its size frame by frame, still growing 0.4 s
 * later; OTHER 1.23 -> 1.14 -> 1.09 -> 1.06 ...). The old 0.27 s cubic stopped after 8 frames and the
 * word then stood still, which read as "static".
 */
export function rainEntryScale(dt: number, from: number, sec: number, p = 6): number {
  if (sec <= 0 || dt >= sec) return 1;
  return from + (1 - from) * easeOutPow(dt / sec, p);
}

/** Big word i of a big line at dt after it landed: x / y scale for its entry (only the line's first word moves). */
export function rainBigEntry(seg: RainSeg, i: number, dt: number, s: Pick<RainLyricsV1Settings, 'popFrom' | 'popSec' | 'scaleDownFrom' | 'scaleDownSec' | 'stretchFrom' | 'stretchSec'>): { sx: number; sy: number } {
  if (i > 0) return { sx: 1, sy: 1 };
  if (seg.entry === 'pop') {
    const k = rainEntryScale(dt, s.popFrom / 100, s.popSec, 6);
    return { sx: k, sy: k };
  }
  if (seg.entry === 'scaleDown') {
    const k = rainEntryScale(dt, s.scaleDownFrom / 100, s.scaleDownSec, 6);
    return { sx: k, sy: k };
  }
  if (seg.entry === 'stretch') return { sx: 1, sy: rainEntryScale(dt, s.stretchFrom / 100, s.stretchSec, 5) };
  return { sx: 1, sy: 1 };
}

/**
 * Circle radius in px at t. Measured on the reference: the circle does NOT step with the words, it
 * grows every frame from ~0.15 H to covering the frame as the line ends (diameter +16 px a frame at
 * 640 x 360 slowing to +12.5, i.e. speed falling ~25 %), while the colours swap on each word.
 */
export function rainCircleRadius(seg: RainSeg, t: number, s: Pick<RainLyricsV1Settings, 'circleStart' | 'circleEnd'>, W: number, H: number): number {
  const words = seg.words;
  if (!words.length || words[0].start > t + 1e-9) return 0;
  const r0 = (s.circleStart / 100) * Math.min(W, H);
  const r1 = Math.max(r0, (s.circleEnd / 100) * Math.hypot(W / 2, H / 2));
  const dur = Math.max(0.2, seg.until - seg.start);
  const u = Math.max(0, (t - seg.start) / dur);
  // g(u) = u (1.14 - 0.14 u): speed 1.14 -> 0.86, the reference's gentle slow-down; past the end it keeps going
  const g = u <= 1 ? u * (1.14 - 0.14 * u) : 1 + (u - 1) * 0.86;
  return r0 + (r1 - r0) * g;
}

/** Target band height (fraction of H) for word k: tall first, then thin / wide by turns (reference 0.63, 0.39, 0.57, then thin). */
export function rainBarTarget(seg: RainSeg, k: number, s: Pick<RainLyricsV1Settings, 'barMin' | 'barMax' | 'seed'>): number {
  const u = hash3(s.seed, seg.index * 64 + k, 61);
  const lo = s.barMin / 100;
  const hi = s.barMax / 100;
  if (k === 0) return hi;
  // the line's last word pulls the band in thin as the scene dissolves (reference "it": 0.55 -> 0.24 H)
  if (k === seg.words.length - 1 && k >= 2) return lo * 0.62;
  return k % 2 === 1 ? lo + (hi - lo) * 0.25 * u : lo + (hi - lo) * (0.7 + 0.25 * u);
}

/**
 * Band height (fraction of H) at t: it comes in covering the frame (1.0 H, reference first frame 0.94 H) and every word eases the band
 * (ease-out, barGlideSec) from where it is to that word's height, each step summed on the others, so the
 * band is always moving between words and never snaps (reference edges per frame at 360 p:
 * 11, 27, 39, 48, 56, 61, 65 ... then 74, 86, 95, 103, 108 ...).
 */
export function rainBarHeight(seg: RainSeg, t: number, s: Pick<RainLyricsV1Settings, 'barMin' | 'barMax' | 'barGlideSec' | 'seed'>): number {
  const glide = Math.max(0.01, s.barGlideSec);
  let prev = 1.0;
  let h = prev;
  for (let k = 0; k < seg.words.length && seg.words[k].start <= t + 1e-9; k++) {
    const target = rainBarTarget(seg, k, s);
    h += (target - prev) * easeOutPow((t - seg.words[k].start) / glide, 2);
    prev = target;
  }
  return h;
}

/** Band tilt (degrees) at t: a slow continuous turn within +-barTilt (reference +0.4 -> -0.3 over 0.7 s). */
export function rainBarTilt(seg: RainSeg, t: number, s: Pick<RainLyricsV1Settings, 'barTilt' | 'seed'>): number {
  return s.barTilt * 2 * smoothNoise1(s.seed, seg.index * 13 + 5, (t - seg.start) * 0.9 + seg.index * 0.37);
}

/**
 * Random-word exit zoom at t: (exitZoom)^(u^2) over the last exitSec of the hold (measured: ln zoom
 * = 6.3 t^2, 1.76x after 0.3 s, ~4x at 0.47 s), and how opaque the words are (they fade out only when a
 * gap follows; into the next line they stay solid and the next line cuts in).
 */
export function rainExitZoom(seg: RainSeg, t: number, s: Pick<RainLyricsV1Settings, 'exitZoom' | 'exitSec'>): { zoom: number; alpha: number } {
  if (seg.exit !== 'zoom') return { zoom: 1, alpha: 1 };
  const lastStart = seg.words[seg.words.length - 1].start;
  const win = Math.min(s.exitSec, Math.max(0, (seg.until - lastStart) * 0.75));
  if (win <= 0) return { zoom: 1, alpha: 1 };
  const u = Math.max(0, Math.min(1, (t - (seg.until - win)) / win));
  const zoom = Math.pow(s.exitZoom / 100, u * u);
  const alpha = seg.joined ? 1 : 1 - smooth01((u - 0.3) / 0.7);
  return { zoom, alpha };
}

/** The scene that dissolves out at t (a big-word or bars line just ending), with its own clock, opacity and zoom. */
export interface RainDissolve {
  seg: RainSeg;
  /** Time to draw the outgoing scene at (it keeps moving until its end, then holds). */
  tScene: number;
  alpha: number;
  zoom: number;
}

/**
 * Scene dissolves, measured on the reference: the last big word of a line (ME, LOVE, EYES) fades into
 * the next scene over ~0.3 s from the moment it starts, growing a little (LOVE ~1.2x); the bars scene
 * fades into the next one around the change (starting ~0.15 s before it, done ~0.1 s after). Random
 * words and the circle cut (the zoom exit / the full circle carry those changes).
 */
export function rainDissolveAt(plan: Pick<RainPlan, 'segs'>, t: number, s: Pick<RainLyricsV1Settings, 'fadeSec' | 'fadeZoom' | 'barFadeSec'>): RainDissolve | null {
  for (let i = plan.segs.length - 1; i >= 0; i--) {
    const a = plan.segs[i];
    if (a.until < t - 1.2) break;
    let pre = 0;
    let post = 0;
    if (a.effect === 'big') post = s.fadeSec;
    else if (a.effect === 'bars') {
      pre = s.barFadeSec * 0.6;
      post = s.barFadeSec * 0.4;
    } else continue;
    if (pre + post <= 0) continue;
    // never start before the line's last word has landed
    const lastStart = a.words[a.words.length - 1].start;
    const w0 = Math.max(a.until - pre, Math.min(a.until, lastStart + 0.05));
    const w1 = a.until + post;
    if (t < w0 || t >= w1) continue;
    const u = (t - w0) / Math.max(1e-3, w1 - w0);
    return {
      seg: a,
      tScene: Math.min(t, a.until - 1e-4),
      alpha: 1 - smooth01(u),
      zoom: a.effect === 'big' ? 1 + (s.fadeZoom / 100 - 1) * u : 1,
    };
  }
  return null;
}


// ---- random-word cluster layout ------------------------------------------------------------------------------

export interface RainPlaced {
  /** Word centre relative to the cluster origin, px. */
  x: number;
  y: number;
  /** Font px. */
  px: number;
  /** Advance width at px. */
  w: number;
  big: boolean;
}
export interface RainCluster {
  words: RainPlaced[];
}

/** Is word i of a line drawn small? Every other word (the 2nd, 4th, ...), each with a `randomSmallShare` % chance. */
export function rainIsSmall(text: string, i: number, s: Pick<RainLyricsV1Settings, 'randomSmallShare' | 'seed'>, key: number): boolean {
  if (i % 2 === 0) return false;
  void text;
  return hash3(s.seed, key * 31 + i, 71) * 100 < s.randomSmallShare;
}

/**
 * Lays the words of a random-words line out in rows (big and small words, rows no wider than
 * rowWidth, each row nudged sideways by a seeded amount, small words sitting on the big words'
 * baseline). Positions are relative to the first word's left baseline. `measure(text, px)` gives
 * advance widths. Words never overlap: each one starts after the previous one plus a gap, and rows
 * are a full big line apart.
 */
export function rainLayoutCluster(
  texts: string[],
  W: number,
  H: number,
  s: Pick<RainLyricsV1Settings, 'randomSize' | 'randomSmall' | 'randomSmallShare' | 'randomJitter' | 'randomRowWidth' | 'seed'> & Partial<Pick<RainLyricsV1Settings, 'randomTwoRows'>>,
  key: number,
  measure: (text: string, px: number) => number
): RainCluster {
  // sized on the height (the 16:9 reference), but never on more than 1.2x the width: a 9:16 frame laid
  // the words out at a 16:9 size and wrapped them into a tall stack of single words running into the paw
  // print; its rows may also take more of the (narrow) width
  const big = (s.randomSize / 100) * Math.min(H, 1.2 * W);
  const maxRow = Math.min(0.88 * W, (s.randomRowWidth / 100) * W * (W < H ? 1.45 : 1));
  const words: RainPlaced[] = [];
  let x = 0;
  let row = 0;
  let rowStart = 0;
  // reference: two rows, the words split in half ("that's the / best part", "baby, the / trust",
  // "that you right / need it now"); a row wider than rowWidth still wraps
  const split = s.randomTwoRows && texts.length >= 3 && texts.length <= 8 ? Math.ceil(texts.length / 2) : -1;
  texts.forEach((text, i) => {
    const small = rainIsSmall(text, i, s, key);
    const jit = 1 + ((hash3(s.seed, key * 17 + i, 72) - 0.5) * 2 * s.randomJitter) / 100;
    const px = (small ? big * (s.randomSmall / 100) : big) * jit;
    const w = measure(text, px);
    const gap = 0.16 * Math.min(px, big);
    let nx = i === 0 ? 0 : x + gap;
    // (a small word may run a little past the row width, never far: a 9:16 row of big + small words ran
    // off the side of the frame)
    if (i > 0 && (i === split || nx + w - rowStart > maxRow * (small ? 1.15 : 1))) {
      row++;
      // the next row starts under the previous one, nudged right or left
      rowStart = (hash3(s.seed, key * 13 + row, 73) - 0.3) * big * 1.4;
      nx = rowStart;
    }
    words.push({ x: nx + w / 2, y: row, px, w, big: !small });
    x = nx + w;
  });
  // rows stacked tight but never touching: each baseline sits under the row above by that row's
  // descent plus this row's ascent (reference "that's the" / "best part": ~0.9 of a big word apart)
  const rows = Math.max(0, ...words.map((w) => w.y)) + 1;
  const asc = new Array<number>(rows).fill(0);
  const desc = new Array<number>(rows).fill(0);
  for (const w of words) {
    asc[w.y] = Math.max(asc[w.y], w.px * 0.72);
    desc[w.y] = Math.max(desc[w.y], w.px * 0.2);
  }
  const base = new Array<number>(rows).fill(0);
  for (let r = 1; r < rows; r++) base[r] = base[r - 1] + desc[r - 1] + asc[r] + 0.03 * big;
  for (const w of words) w.y = base[w.y];
  return { words };
}

/** Bounding box of the first n placed words (baseline-relative y, cap ~0.72 px tall). */
export function rainClusterBox(c: RainCluster, n: number): { x0: number; x1: number; y0: number; y1: number } {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (let i = 0; i < Math.min(n, c.words.length); i++) {
    const w = c.words[i];
    x0 = Math.min(x0, w.x - w.w / 2);
    x1 = Math.max(x1, w.x + w.w / 2);
    y0 = Math.min(y0, w.y - w.px * 0.75);
    y1 = Math.max(y1, w.y + w.px * 0.22);
  }
  if (!Number.isFinite(x0)) return { x0: 0, x1: 0, y0: 0, y1: 0 };
  return { x0, x1, y0, y1 };
}

/** Do two placed words overlap (with a small margin)? */
export function rainOverlap(a: RainPlaced, b: RainPlaced): boolean {
  const ax0 = a.x - a.w / 2;
  const ax1 = a.x + a.w / 2;
  const bx0 = b.x - b.w / 2;
  const bx1 = b.x + b.w / 2;
  const ay0 = a.y - a.px * 0.72;
  const ay1 = a.y + a.px * 0.2;
  const by0 = b.y - b.px * 0.72;
  const by1 = b.y + b.px * 0.2;
  return ax0 < bx1 - 0.5 && bx0 < ax1 - 0.5 && ay0 < by1 - 0.5 && by0 < ay1 - 0.5;
}

/**
 * Where the cluster origin sits at t: a seeded start (upper left of the middle, reference 0.19 W /
 * 0.29 H for the first word), gliding by `follow` toward centring the words shown so far each time
 * one lands (ease-out over glideSec), plus a slow seeded drift. Clamped so the box stays inside the
 * frame (5 % margins) whatever the settings.
 */
export function rainClusterOrigin(
  seg: RainSeg,
  c: RainCluster,
  t: number,
  W: number,
  H: number,
  s: Pick<RainLyricsV1Settings, 'randomFollow' | 'randomGlideSec' | 'randomDrift' | 'textY' | 'seed'>
): { x: number; y: number } {
  const ax = (0.16 + 0.05 * hash3(s.seed, seg.index, 74)) * W;
  const ay = (s.textY / 100 - 0.06 + 0.04 * hash3(s.seed, seg.index, 75)) * H;
  const follow = s.randomFollow / 100;
  const offFor = (k: number) => {
    if (k <= 0) return { x: 0, y: 0 };
    const b = rainClusterBox(c, k);
    return { x: (W / 2 - (ax + (b.x0 + b.x1) / 2)) * follow, y: ((s.textY / 100) * H - (ay + (b.y0 + b.y1) / 2)) * follow };
  };
  // every landed word adds its own soft glide (starts and stops at rest), summed: a word that lands
  // mid-glide carries the motion on from where the cluster is, never snapping
  const glide = Math.max(0.05, s.randomGlideSec);
  let gx = 0;
  let gy = 0;
  let prev = offFor(0);
  for (let k = 0; k < seg.words.length && seg.words[k].start <= t + 1e-9; k++) {
    const cur = offFor(k + 1);
    const e = easeGlide((t - seg.words[k].start) / glide);
    gx += (cur.x - prev.x) * e;
    gy += (cur.y - prev.y) * e;
    prev = cur;
  }
  let x = ax + gx;
  let y = ay + gy;
  // keep the whole line (every word, shown or not yet) inside the frame
  const box = rainClusterBox(c, c.words.length);
  const mx = 0.05 * W;
  const my = 0.06 * H;
  if (box.x1 - box.x0 <= W - 2 * mx) x = Math.min(W - mx - box.x1, Math.max(mx - box.x0, x));
  else x = W / 2 - (box.x0 + box.x1) / 2;
  if (box.y1 - box.y0 <= H * 0.86 - 2 * my) y = Math.min(H * 0.86 - my - box.y1, Math.max(my - box.y0, y));
  else y = (s.textY / 100) * H - (box.y0 + box.y1) / 2;
  // the slide (reference: the cluster's left edge 129 -> 155 px at 640 wide over the 1.8 s line, quick
  // at first then slowing, ~0.04 W to the right; same in all three random lines). Added after the
  // clamp so a big line still slides instead of being pinned to the margin; it stays a few % inside.
  const dur = Math.max(0.3, seg.until - seg.start);
  const u = Math.max(0, Math.min(1.2, (t - seg.start) / dur));
  const g = Math.pow(u, 0.7);
  const dir = (hash3(s.seed, seg.index, 76) - 0.5) * 0.5;
  const dist = (s.randomDrift / 100) * 0.045 * W;
  // a random-words line right after another one slides the other way (never the same slide twice in a row)
  const side = (seg.variant ?? 0) % 2 === 1 ? -1 : 1;
  x += side * Math.cos(dir) * dist * g;
  y += Math.sin(dir) * dist * g * 0.4;
  // never past the frame edge, whatever the drift setting
  // (3 % in from the sides: at 0.5 % a long last word ran to the very edge of a 9:16 frame; above the paw print)
  const bw = box.x1 - box.x0;
  const bh = box.y1 - box.y0;
  if (bw <= W * 0.94) x = Math.min(W * 0.97 - box.x1, Math.max(W * 0.03 - box.x0, x));
  else if (bw <= W * 0.99) x = Math.min(W * 0.995 - box.x1, Math.max(W * 0.005 - box.x0, x));
  if (bh <= H * 0.85) y = Math.min(H * 0.88 - box.y1, Math.max(H * 0.03 - box.y0, y));
  else if (bh <= H * 0.99) y = Math.min(H * 0.995 - box.y1, Math.max(H * 0.005 - box.y0, y));
  return { x, y };
}

/**
 * A random-words line laid out to fit the frame: laid out again smaller while it is too big (smaller words
 * can re-flow into other rows, so it is checked again, up to four times). `scale` = the size used / the set size.
 */
export function rainClusterFitted(
  texts: string[],
  W: number,
  H: number,
  s: Parameters<typeof rainLayoutCluster>[3],
  key: number,
  measure: (text: string, px: number) => number
): { c: RainCluster; scale: number } {
  let size = s.randomSize;
  let c = rainLayoutCluster(texts, W, H, s, key, measure);
  let fit = rainClusterFit(c, W, H);
  for (let pass = 0; pass < 4 && fit < 0.995; pass++) {
    size *= fit * 0.99;
    c = rainLayoutCluster(texts, W, H, { ...s, randomSize: size }, key, measure);
    fit = rainClusterFit(c, W, H);
  }
  return { c, scale: size / Math.max(1e-6, s.randomSize) };
}

/** Fit a random-word cluster: the scale (<= 1) that keeps the whole line inside 90 % x 78 % of the frame. */
export function rainClusterFit(c: RainCluster, W: number, H: number): number {
  const b = rainClusterBox(c, c.words.length);
  const w = b.x1 - b.x0;
  const h = b.y1 - b.y0;
  return Math.min(1, (0.9 * W) / Math.max(1, w), (0.78 * H) / Math.max(1, h));
}

/** Big word fit: cap px and squeeze for a word `adv1` px wide at 1 px with cap `capEm`. Always inside bigWidth. */
export function rainBigFit(adv1: number, capEm: number, W: number, H: number, s: Pick<RainLyricsV1Settings, 'bigCap' | 'bigWidth'>, squeeze: number): { px: number; sx: number } {
  const pxCap = ((s.bigCap / 100) * H) / Math.max(0.3, capEm);
  const maxW = (s.bigWidth / 100) * W;
  const w = adv1 * pxCap * squeeze;
  if (w <= maxW) return { px: pxCap, sx: squeeze };
  return { px: maxW / (adv1 * squeeze), sx: squeeze };
}

// ---- fonts -------------------------------------------------------------------------------------------------

export const RAIN_LYRICS_V1_FONT_LOADS: readonly string[] = ['400 64px "Liberation Sans Narrow"', '400 96px "Op2 Big"', '400 96px "OPB Bebas Neue"', '500 48px "Onest"', '400 48px "Coolvetica"', '400 32px "Cadence Arial"', RAIN_ITALIC_FACE.load];

export function rainLyricsV1FontLoads(style: Pick<LyricStyleConfig, 'animationStyle' | 'rainLyricsV1'> | null | undefined): string[] {
  if (style?.animationStyle !== 'rain-lyrics-v1') return [];
  const s = rainLyricsV1Settings(style);
  const out = new Set<string>(RAIN_LYRICS_V1_FONT_LOADS);
  for (const [id, list] of [
    [s.randomFont, RAIN_RANDOM_FONTS],
    [s.bigFont, RAIN_BIG_FONTS],
    [s.smallFont, RAIN_SMALL_FONTS],
    [s.bxTallFont, RAIN_BIG_FONTS],
    [s.bxSerif, RAIN_SERIF_FONTS],
    [s.bxScript, RAIN_SCRIPT_FONTS],
  ] as const) {
    const f = (list as ReadonlyArray<{ id: string; load: string }>).find((x) => x.id === id);
    if (f) out.add(f.load);
    else if (id.startsWith('custom:')) out.add(`400 64px "${id.slice(7).replace(/"/g, '')}"`);
  }
  return [...out];
}

// ---- watermarks (v1 / v2 / v3), pure -------------------------------------------------------------------------

export interface RainBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Whether line `index` carries the watermark (every Nth line, the first line always). */
export function rainWmOnLine(index: number, every: number): boolean {
  const n = Math.max(1, Math.round(every || 1));
  return index % n === 0;
}

function rh(n: number): number {
  let x = (n | 0) ^ 0x2c1b3c6d;
  x = Math.imul(x ^ (x >>> 16), 0x297a2d39);
  x = Math.imul(x ^ (x >>> 15), 0x85ebca6b);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

type RainSpot = 'below-end' | 'below-centre' | 'below-start' | 'above-end' | 'above-centre' | 'above-start';
const RAIN_RANDOM_SPOTS: readonly RainSpot[] = ['below-end', 'below-centre', 'below-start', 'above-end', 'above-centre', 'above-start'];

/** Random place: line `index`'s spot, seeded, never the same as the line before. */
export function rainWmRandomSpot(index: number, seed: number): RainSpot {
  const N = RAIN_RANDOM_SPOTS.length;
  let prev = Math.floor(rh(seed * 7919) * N);
  for (let i = 1; i <= Math.max(0, index); i++) {
    const j = Math.floor(rh(i * 0x9e3779b1 + seed * 31) * (N - 1));
    prev = j >= prev ? j + 1 : j;
  }
  return RAIN_RANDOM_SPOTS[prev];
}

/**
 * Watermark v1's centre for this frame: around the text box drawn NOW (so it moves, grows and glides with
 * the words), never on the text, always inside the frame (flips above / below when it would leave it).
 * `w` / `h` = the handle's width / cap height. 'gaps' is not placed here (it sits in the middle of the frame).
 */
export function rainWmSpot(place: Exclude<RainWmPlace, 'gaps'>, box: RainBox, w: number, h: number, W: number, H: number, index: number, seed: number, gapPx?: number): { x: number; y: number; spot: RainSpot } {
  let spot: RainSpot;
  if (place === 'random') spot = rainWmRandomSpot(index, seed);
  else if (place === 'jump') spot = index % 2 === 0 ? 'below-end' : 'below-start';
  else spot = place === 'end' ? 'below-end' : place === 'start' ? 'below-start' : 'below-centre';
  const gap = gapPx ?? 1.1 * h;
  const margin = Math.max(4, 0.03 * Math.min(W, H));
  const xOf = (sp: RainSpot) => (sp.endsWith('end') ? box.x1 - w / 2 : sp.endsWith('start') ? box.x0 + w / 2 : (box.x0 + box.x1) / 2);
  const yOf = (sp: RainSpot) => (sp.startsWith('below') ? box.y1 + gap + h / 2 : box.y0 - gap - h / 2);
  let y = yOf(spot);
  if (y + h / 2 > H - margin || y - h / 2 < margin) {
    const flipped = (spot.startsWith('below') ? spot.replace('below', 'above') : spot.replace('above', 'below')) as RainSpot;
    const fy = yOf(flipped);
    if (fy + h / 2 <= H - margin && fy - h / 2 >= margin) {
      spot = flipped;
      y = fy;
    }
  }
  const x = Math.max(margin + w / 2, Math.min(W - margin - w / 2, xOf(spot)));
  y = Math.max(margin + h / 2, Math.min(H - margin - h / 2, y));
  return { x, y, spot };
}

/**
 * Watermark v2's band centre: through the letters of the text box (reference spot = across the lower
 * third, under the end of the text; random = upper / middle / lower third x start / centre / end, seeded
 * per line, never the same twice in a row).
 */
export function rainWm2Spot(place: RainWm2Place, box: RainBox, w: number, W: number, index: number, seed: number): { x: number; y: number } {
  const bh = box.y1 - box.y0;
  let row = 2;
  let col = 2;
  if (place === 'random') {
    let prev = -1;
    let pick = 0;
    for (let i = 0; i <= Math.max(0, index); i++) {
      const j = Math.floor(rh(i * 0x632be5ab + seed * 131) * (prev < 0 ? 9 : 8));
      pick = prev >= 0 && j >= prev ? j + 1 : j;
      prev = pick;
    }
    row = Math.floor(pick / 3);
    col = pick % 3;
  }
  const y = box.y0 + bh * (0.22 + 0.3 * row);
  const half = w / 2;
  const x = col === 0 ? box.x0 + half : col === 1 ? (box.x0 + box.x1) / 2 : box.x1 - half;
  return { x: Math.max(half + 2, Math.min(W - half - 2, x)), y };
}
