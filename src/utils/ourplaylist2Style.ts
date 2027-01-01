/**
 * "ourplaylist v2": pure (DOM-free, unit-tested) logic. A separate style from ourplaylist v1.
 *
 * Measured frame by frame on the reference clips 1000032849 / 1000032850 (1280x720, 29.96 fps):
 *  - Flat background in two colours, hard cut between them: purple (mean #734199, flickering in
 *    brightness every frame, 2nd-98th percentile 0.75x-1.15x, smooth: lag-1 correlation ~0.7) and
 *    navy #00001E (steady). The text is always the OTHER colour: navy #000226 on purple, a brighter
 *    purple #8F51C4 on navy (the text never flickers).
 *  - The colours swap on EVERY reveal step (each word, and each syllable of a word that is typed in
 *    syllables: "Pa" -> "Papa-" -> "Papa-pa" -> ... , "PRO" -> "PROMISE"). While a line holds with no
 *    new word the colours keep swapping about every 0.43-0.9 s (median ~0.55 s, the beat).
 *  - Normal lines: a heavy condensed grotesk (Archivo ExtraCondensed ExtraBold here, squeezed to
 *    87 %, word gaps 1.3x), centred and re-centred as it grows, cap height 9.9 % of the frame height, the cap middle on
 *    the frame centre (cap 322-393 px of 720, x-height 0.73 of the cap).
 *  - Big lines (about every other line, short ones): ONE word at a time, upper case, an ultra
 *    condensed grotesk (Anton, squeezed to 52 %), cap height 55.5 % of the frame height, centred.
 *  - A small 7-point star (outer radius 2.0 % of the height, inner 0.6 of that, soft tips) under the
 *    text at 93.8 % of the height, spinning clockwise ~73 deg/s: always the bright purple with a
 *    dark outline (so it reads filled on navy and as an outlined star on purple); it grows in over
 *    the first ~0.35 s of the video.
 *  - Watermark "- handle -" in a small bold sans (em 3.1 % of the height) tucked under the line
 *    (baseline 3.5 % below the line's baseline) on every 3rd normal line once it is complete; it
 *    jumps with the colour: right-aligned under the end of the line on navy, starting 27 % into the
 *    line on purple.
 *  - A grunge print texture (specks, thin scratches) eats into the letters in the reference; since
 *    v2 settings (2026-12-21, the user's call) it is OFF by default ("Worn print" slider brings it back).
 *  - The last ~0.45 s fades to black.
 *
 * Added on top of the reference (2026-12-21, the user's asks): normal lines in Coolvetica Rg (Onest
 * fallback), a choice of 12 big-word fonts, the big word filling in as it is sung,
 * corner decorations (stay or swap corners), more palettes and the app's Fractal warp.
 * v3 (2026-12-22, the user's asks): normal words in lower case by default (the first letter too;
 * CAPITALS / Letter case still selectable), big words on every 2nd line whatever the line's length
 * (adjustable 2-6), a black flash on each new line / big word, 30+ symbols for the bottom symbol and
 * the side / corner symbols (separate pickers, up to 800 %, kept inside the frame), slow spins by
 * default with fine control near zero, and a mirrored side pair (the left one turns right, the right
 * one turns left).
 *
 * v7 (2026-12-22, the user's asks): the old palettes replaced by 50 light + slightly darker combos
 * (default Cyan / Navy), big words in Bebas Neue, the dark strobe at 30 %, and a Fill style choice:
 * v1 (default) keeps what is sung filled, v2 fills only the syllable being sung.
 *
 * v8 (2026-12-22, the user's reference clips 1000032503 / 1000032976): the light combos replaced by
 * 57 muted tonal trios (dark / light / mid; default Navy / Gold / Khaki, sampled from the first
 * clip). Measured on both clips at 60 fps: the background swaps dark <-> light, the text is the
 * other end of the family, and the WHOLE frame (background, text, star) dips to the mid tone about
 * 7.7 times a second (gold #F3C87A -> khaki #BA9B5F, mist #D7E0EA -> slate #8D9399; navy dims the
 * same way). The flicker does exactly that, and by default the mid tone is also a background of
 * its own in the swaps (dark -> light -> dark -> mid). The star is solid, in the text colour. No
 * gradient: both clips are flat (top vs bottom within 3/255).
 *
 * v9 (2026-12-22, the user's three reference palettes): every combo replaced by 32 muted,
 * vintage / editorial combos, the references first (default Ink Navy / Parchment Cream / Burgundy
 * Leather), each with its own text colour per background; the flicker dims the whole frame evenly.
 *
 * v10 (2026-12-22, the user: "there should only be 2 colors inverting"): every combo is exactly TWO
 * colours, a dark one and a light one, that invert: light text on the dark background, then dark
 * text on the light background. No third (mid) colour anywhere: no mid screens, no flicker toward
 * a third tone. Symbols, the spinner, the corner bursts and the watermark take the text colour of
 * the screen. The strobe swaps the two colours (or dims them, by choice); the flicker (off by
 * default) only dims; the end fades into the dark colour. 31 pairs from the user's reference cards
 * and the v9 sheet.
 *
 * v11 (2026-12-22, the user: "most of them look similar ... do all the colors in the rainbow" and
 * "the preview ... it's flashing like crazy"): 39 full-spectrum two-colour combos (same-hue dark +
 * light, default Light Blue), Saturation / Brightness for each colour and a Hue shift on every combo
 * (Custom too), kept >= 3:1. The flashing came from the defaults: a swap-mode strobe at 10 flashes a
 * second (20 inversions a second) for 0.6 s on every new line, on top of a swap on every word /
 * syllable and every 0.55 s. Now the colours swap once per screen, the strobe is off by default and
 * never faster than 2.5 flashes a second, and no two swaps come closer than 1/6 s.
 *
 * v19 (2026-12-25, the user's asks): five lyric effects, all off by default - Word extend, Word pop,
 * Liquid drops, Liquid text v1 and Liquid text v2 (op2LiquidFx.ts, drawn by op2LiquidFxRender.ts) - and
 * 'Keep colours steady' (no auto invert at all), which the two Liquid text reference looks use.
 *
 * Everything here is a pure function of the lyrics + time, so the preview and the export match.
 */
import { opFlipPose, type OpFlipPose } from './opSymbolFlip';
import { AUTO_INVERT_MODES, SMART_BEATS_PER_INVERT, SMART_BEAT_OFFSET_MS, smartBeatFlips, sungWindows, type AutoInvertMode } from './smartInvert';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { wordChunks } from './wordChunks';
import { syllableSteps } from './syllableTiming';
import { TEXT_SHADOW_DEFAULTS, sanitizeTextShadow, type TextShadowSettings } from './textShadow';
import { ELECTRIC_BORDER_DEFAULTS, ELECTRIC_DEFAULTS, FIRE_DEFAULTS, FLUID_GLASS_DEFAULTS, LIGHTNING_DEFAULTS, METALLIC_DEFAULTS, STAR_BORDER_DEFAULTS, sanitizeElectric, sanitizeElectricBorder, sanitizeFire, sanitizeFluidGlass, sanitizeLightning, sanitizeMetallic, sanitizeStarBorder, type ElectricBorderSettings, type ElectricSettings, type FireSettings, type FluidGlassSettings, type LightningSettings, type MetallicSettings, type StarBorderSettings } from './op2EdgeFx';
import { MOVING_LINE_DEFAULTS, sanitizeMovingLine, type MovingLineSettings } from './movingLineFx';
import { WORD_FX_DEFAULTS, wordFxSettings, type WordFxSettings } from './wordFx';
import { SIZE_ALT_DEFAULTS, sizeAltSettings, type SizeAltSettings } from './sizeAlternator';
import { OP_SYMBOL_PAINT_MODES, opSymbolWasOutline, sanitizeSymbol, type OpSymbolPaintMode } from './opSymbols';
import { hexDeltaE } from './colorDedupe';
import { hexToOklch, oklchRoomFor, oklchToHex } from './op2Oklch';
import {
  OP_DECO_DEFAULTS,
  OP_SYMBOL_MAX_SIZE,
  sanitizeBigFont,
  sanitizeDeco,
  type OpColorMode,
  type OpDecoSettings,
  type OpFillMode,
  type OpFillStyle,
  OP_FILL_STYLES,
  type OpUnfilled,
} from './ourplaylistShared';
import { OP2_LIQUID_DEFAULTS, op2SongWordMedian, sanitizeOp2Liquid, type Op2LiquidSettings } from './op2LiquidFx';
import { OP2_TEXTFX_DEFAULTS, migrateOp2TextFx, sanitizeOp2TextFx, type Op2TextFxSettings, type Op2WordCase } from './op2TextFx';
import { OP2_FONTS_V20, migrateOp2FontId } from './op2Fonts';
import { SHARED_FONT_IDS, sharedFont } from './fontCatalogue';

// ---- Settings ----------------------------------------------------------------------------------

/**
 * A combo (v10): exactly two colours that invert. On the dark screens the text (and every symbol)
 * is the light colour; on the light screens it is the dark colour.
 */
export interface Op2Palette {
  id: string;
  label: string;
  bgDark: string;
  bgLight: string;
}

/** The two colours of a palette (or the user's own), without its id and label. */
export type Op2Colors = Omit<Op2Palette, 'id' | 'label'>;

function hexRgb01(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
/** WCAG relative luminance of a #RRGGBB colour. */
export function op2Luminance(h: string): number {
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = hexRgb01(h).map(lin);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** WCAG contrast ratio of two #RRGGBB colours (1-21). */
export function op2Contrast(a: string, b: string): number {
  const x = op2Luminance(a);
  const y = op2Luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

export function op2Pair(id: string, label: string, dark: string, light: string): Op2Palette {
  return { id, label, bgDark: dark, bgLight: light };
}

/**
 * v11 (2026-12-22, the user: "make colors for example light blue, purple/pink, light red ... do all
 * the colors in the rainbow ... including other unique colors for example cyan, violet"): the muted
 * v10 pairs (most looked alike) replaced by a full-spectrum set, still exactly two colours that
 * invert, one dark and one light of the SAME hue family so each combo reads as one clear colour.
 * Designed in OKLCH (src/utils/op2Oklch.ts): saturated deep darks (L 0.22-0.38) with bright pastel
 * or bright vivid lights (L 0.67-0.96). Sorted around the colour wheel (red -> orange -> yellow ->
 * green -> cyan -> blue -> violet -> pink), then two neutrals (Mocha, Slate) and a few aesthetic
 * cross-hue pairs; Ink Navy & Parchment Cream (the v9/v10 reference look) is kept last.
 * Every pair is >= 4.5:1 (WCAG) and no two combos are perceptually close: weighted CIEDE2000 >=
 * OP2_PALETTE_MIN_DE and weighted OKLab >= OP2_PALETTE_MIN_OKLAB, enforced by op2Rainbow.test.ts.
 * Default: Light Blue.
 */
export const OP2_PALETTES: Op2Palette[] = [
  op2Pair('cherry', 'Cherry', '#410016', '#FED6DA'),
  op2Pair('red', 'Red', '#4B0003', '#FF5C53'),
  op2Pair('light-red', 'Light Red', '#751F23', '#FFB4AF'),
  op2Pair('coral', 'Coral', '#4F1505', '#FF9D82'),
  op2Pair('orange', 'Orange', '#582900', '#FF8B14'),
  op2Pair('peach', 'Peach', '#43260A', '#FDDABD'),
  op2Pair('amber', 'Amber', '#402804', '#FFB334'),
  op2Pair('gold', 'Gold', '#4D3603', '#F3D173'),
  op2Pair('yellow', 'Yellow', '#342F03', '#FFF694'),
  op2Pair('lime', 'Lime', '#2A4000', '#BAF54E'),
  op2Pair('green', 'Green', '#003909', '#4FCC5B'),
  op2Pair('mint', 'Mint', '#034A2E', '#B8F9D8'),
  op2Pair('seafoam', 'Seafoam', '#0A2A23', '#A9DECC'),
  op2Pair('teal', 'Teal', '#003C38', '#38C9BE'),
  op2Pair('turquoise', 'Turquoise', '#003030', '#40F5EC'),
  op2Pair('cyan', 'Cyan', '#003F4B', '#A8F3FF'),
  op2Pair('light-blue', 'Light Blue', '#00314D', '#A6D8FA'),
  op2Pair('azure', 'Azure', '#003362', '#60B0FF'),
  op2Pair('blue', 'Blue', '#000F67', '#628EFF'),
  op2Pair('periwinkle', 'Periwinkle', '#323570', '#BEC6FF'),
  op2Pair('indigo', 'Indigo', '#180153', '#E1E1FF'),
  op2Pair('lavender', 'Lavender', '#4A366B', '#E6DAFE'),
  op2Pair('violet', 'Violet', '#3B0072', '#B58BF9'),
  op2Pair('purple', 'Purple', '#3A004D', '#DBA6F3'),
  op2Pair('plum', 'Plum', '#391836', '#C899C3'),
  op2Pair('magenta', 'Magenta', '#4E0052', '#EA67E9'),
  op2Pair('pink', 'Pink', '#6B1346', '#FFB9DC'),
  op2Pair('fuchsia', 'Fuchsia', '#430023', '#F452A1'),
  op2Pair('rose', 'Rose', '#511C27', '#F196A4'),
  op2Pair('mocha', 'Mocha', '#2F1D12', '#C9AF92'),
  op2Pair('slate', 'Slate', '#28313D', '#B5BBC2'),
  op2Pair('navy-pink', 'Navy & Pink', '#14213D', '#F7B8D2'),
  op2Pair('purple-peach', 'Purple & Peach', '#3B1F5E', '#FFD3B0'),
  op2Pair('teal-coral', 'Teal & Coral', '#0E3B43', '#FFB4A2'),
  op2Pair('plum-mint', 'Plum & Mint', '#3A1838', '#BDF2D5'),
  op2Pair('indigo-lemon', 'Indigo & Lemon', '#1F1B4D', '#FFF2A6'),
  op2Pair('forest-blush', 'Forest & Blush', '#16362A', '#F6CFD6'),
  op2Pair('black-white', 'Black & White', '#0B0B0B', '#F5F5F5'),
  op2Pair('ink-parchment', 'Ink Navy & Parchment Cream', '#1B2A3D', '#EDE3C8'),
];

/** Default combo (v11): Light Blue. */
export const OP2_DEFAULT_PALETTE = 'light-blue';

/**
 * Removed palette ids and the combo that replaces each (v11): every earlier id (the v10 muted pairs,
 * the v9 trios, the v8 tonal trios, the v7 light combos and the combos before them) goes straight
 * to the nearest new combo by its dark and light colours (CIEDE2000). Ids that exist in the new set
 * (e.g. 'red', 'cyan', 'violet', 'ink-parchment') are the new combo of that name, never aliased.
 */
export const OP2_PALETTE_ALIASES: Readonly<Record<string, string>> = {'burgundy-parchment': 'cherry', 'wine-blush': 'cherry', 'plum-dusty-rose': 'rose', 'plum-blush': 'cherry', 'midnight-blush': 'navy-pink', 'carbon-blush': 'navy-pink', 'forest-bone': 'black-white', 'espresso-latte': 'mocha', 'slate-ivory': 'ink-parchment', 'olive-bone': 'black-white', 'oxblood-sand': 'mocha', 'charcoal-oat': 'black-white', 'teal-seafoam': 'black-white', 'navy-blush': 'ink-parchment', 'aubergine-champagne': 'purple-peach', 'ink-powder': 'black-white', 'smoke-lavender': 'black-white', 'hunter-butter': 'ink-parchment', 'petrol-fog': 'slate', 'teal-sand': 'ink-parchment', 'navy-sage': 'ink-parchment', 'espresso-rose': 'mocha', 'carbon-bone': 'black-white', 'midnight-champagne': 'ink-parchment', 'spruce-lilac': 'forest-blush', 'indigo-oat': 'ink-parchment', 'mahogany-champagne': 'peach', 'oliveblack-blush': 'forest-blush', 'cocoa-mist': 'black-white', 'burgundy-sage': 'plum-mint', 'navy-gold': 'ink-parchment', 'charcoal-mist': 'black-white', 'espresso-cream': 'mocha', 'forest-sage': 'black-white', 'burgundy-blush': 'cherry', 'ink-ice': 'black-white', 'plum-lilac': 'cherry', 'abyss-seafoam': 'black-white', 'olive-butter': 'ink-parchment', 'graphite-bone': 'black-white', 'midnight-periwinkle': 'black-white', 'cocoa-peach': 'mocha', 'oxblood-bone': 'mocha', 'pine-cream': 'black-white', 'slate-blush': 'ink-parchment', 'black-lilac': 'black-white', 'navy-powder': 'black-white', 'wine-rose': 'cherry', 'moss-wheat': 'ink-parchment', 'smoke-quartz': 'cherry', 'hunter-lilac': 'forest-blush', 'espresso-sky': 'black-white', 'ink-bone': 'ink-parchment', 'eggplant-mauve': 'cherry', 'forest-gold': 'ink-parchment', 'charcoal-sand': 'black-white', 'midnight-rose': 'ink-parchment', 'plum-butter': 'purple-peach', 'bark-mint': 'plum-mint', 'navy-coral': 'ink-parchment', 'olive-lilac': 'forest-blush', 'graphite-sage': 'black-white', 'burgundy-butter': 'cherry', 'umber-apricot': 'mocha', 'ink-pistachio': 'ink-parchment', 'black-gold': 'ink-parchment', 'pine-peach': 'ink-parchment', 'wine-sky': 'black-white', 'indigo-peach': 'ink-parchment', 'smoke-mint': 'ink-parchment', 'rust-mist': 'black-white', 'aubergine-sage': 'plum-mint', 'navy-bone': 'ink-parchment', 'olive-blush': 'forest-blush', 'navy-mint': 'ink-parchment', 'espresso-pistachio': 'peach', 'black-coral': 'navy-pink', 'plum-ice': 'black-white', 'teal-butter': 'ink-parchment', 'olive-sky': 'black-white', 'mono': 'black-white', 'lilac': 'cherry', 'mono-white': 'black-white', 'cream': 'mocha', 'sky': 'black-white', 'acid': 'ink-parchment', 'bubblegum': 'cherry', 'wine': 'cherry', 'forest': 'black-white', 'denim': 'black-white', 'citrus': 'ink-parchment', 'grape': 'black-white', 'flame': 'cherry', 'crimson': 'cherry', 'hot-pink': 'cherry', 'ice-navy': 'black-white', 'cyan-navy': 'black-white', 'grey-black': 'black-white', 'white-grey': 'black-white', 'rose-wine': 'cherry', 'rose-dusty-rose': 'cherry', 'coral-rust': 'mocha', 'coral-terracotta': 'cherry', 'peach-terracotta': 'mocha', 'peach-brown': 'mocha', 'sand-brown': 'mocha', 'sand-caramel': 'mocha', 'butter-olive': 'ink-parchment', 'lemon-moss': 'ink-parchment', 'lemon-olive': 'black-white', 'pistachio-sage': 'black-white', 'mint-forest': 'black-white', 'mint-sage': 'black-white', 'seafoam-teal': 'black-white', 'aqua-teal': 'black-white', 'aqua-deep-sea': 'black-white', 'ice-deep-sea': 'black-white', 'ice-dusty-blue': 'slate', 'powder-denim': 'black-white', 'lavender-dusty-violet': 'black-white', 'lavender-indigo': 'cherry', 'lilac-mauve': 'cherry', 'orchid-plum': 'cherry', 'rose-navy': 'ink-parchment', 'blush-black': 'ink-parchment', 'coral-black': 'navy-pink', 'coral-navy': 'ink-parchment', 'sand-black': 'mocha', 'sand-navy': 'ink-parchment', 'butter-navy': 'ink-parchment', 'butter-black': 'ink-parchment', 'pistachio-black': 'ink-parchment', 'pistachio-navy': 'ink-parchment', 'mint-black': 'plum-mint', 'mint-navy': 'ink-parchment', 'seafoam-navy': 'ink-parchment', 'seafoam-black': 'ink-parchment', 'sky-black': 'black-white', 'periwinkle-black': 'black-white', 'lilac-black': 'black-white', 'rose-sky': 'ink-parchment', 'peach-lavender': 'ink-parchment', 'lemon-sky': 'ink-parchment', 'mint-blush': 'mocha', 'periwinkle-butter': 'forest-blush', 'wine-dusty-rose': 'cherry', 'plum-mauve': 'cherry', 'aubergine-mauve': 'purple-peach', 'pine-parchment': 'black-white', 'smoke-heather': 'black-white', 'petrol-pewter': 'slate', 'teal-brick': 'ink-parchment', 'navy-lichen': 'ink-parchment', 'espresso-mauve': 'mocha', 'carbon-bone-oxblood': 'black-white', 'moss-blush': 'forest-blush'};

/**
 * Every combo the style ever had (v1-v10), keyed by its 'DARK/LIGHT' colours, and the v11 combo it
 * now is. Editing any colour of a combo saved it as 'custom' with that combo's colours, so a
 * 'custom' save that still matches one exactly is an old combo, not the user's own colours: it
 * moves to the nearest new combo too. Any other custom colours are kept.
 */
export const OP2_LEGACY_PAIRS: Readonly<Record<string, string>> = {'#00001E/#74429C': 'violet', '#120003/#B0202E': 'red', '#000A1C/#2F5FC4': 'blue', '#001408/#2F9A55': 'green', '#1A0014/#C2479A': 'fuchsia', '#170800/#D06A1E': 'orange', '#001416/#1E8C8C': 'teal', '#0E0C00/#C9A818': 'amber', '#050505/#7A7A7A': 'slate', '#1C0010/#9B7BD0': 'plum', '#0B0B0D/#D7263D': 'red', '#0A0A0A/#E9E9E9': 'black-white', '#1A120B/#E8D9B5': 'mocha', '#2A0008/#F1E3C8': 'mocha', '#0C0008/#FF3EA5': 'fuchsia', '#070A00/#B6F500': 'lime', '#00081A/#22D3EE': 'light-blue', '#0B0800/#E5B53A': 'amber', '#02081C/#8EC5FF': 'light-blue', '#1E0306/#FF7A5C': 'red', '#08000F/#8B3DFF': 'magenta', '#00140C/#7EE8B5': 'seafoam', '#1A0D06/#FFB38A': 'mocha', '#22030C/#F4A6B8': 'rose', '#1A0033/#D4FF3A': 'indigo-lemon', '#05031A/#4B3BFF': 'blue', '#00191A/#FF9AD5': 'navy-pink', '#12020A/#7A1035': 'fuchsia', '#0B0820/#C9B8FF': 'purple', '#F1E9D2/#1F4D2E': 'teal', '#0A1222/#3E5C8A': 'blue', '#04102A/#FFE14D': 'indigo-lemon', '#160626/#6A2C91': 'fuchsia', '#1A0618/#A8E6CF': 'plum-mint', '#030A1F/#FF3D2E': 'red', '#A4C1E0/#D9EAFC': 'lavender', '#37D2F2/#CCF8FA': 'cyan', '#BDBDBD/#E6E6E6': 'lavender', '#6E6E6E/#F7F7F7': 'slate', '#F4B2C5/#FFE5ED': 'lavender', '#926673/#FFE5ED': 'lavender', '#FFB6A4/#FFD7CC': 'light-red', '#965447/#FFCBBD': 'light-red', '#905A32/#FFF2E9': 'peach', '#FFC283/#FFDDBC': 'gold', '#BAA88B/#FCF4E6': 'gold', '#846324/#FAD9A2': 'gold', '#E6D17A/#F0E5B8': 'gold', '#726B26/#F7F6E7': 'yellow', '#ABAE8E/#EFF1D7': 'mint', '#5A7337/#CFE9B0': 'mint', '#B0E299/#D3EEC7': 'mint', '#3D784F/#ECF9EF': 'mint', '#90B4A5/#D9F7EA': 'mint', '#0A796F/#B8F2E9': 'mint', '#6CE7ED/#E6FAFA': 'mint', '#8AB3BA/#9DEDFA': 'cyan', '#0B758A/#E7F9FE': 'cyan', '#456A9C/#BCE1FF': 'light-blue', '#67609A/#EDEBFF': 'lavender', '#A9A7C6/#E2DFFF': 'lavender', '#84698B/#F6CDFF': 'lavender', '#CDAACB/#FCCCF9': 'lavender', '#C4A0A9/#FFE5ED': 'lavender', '#F7B3AE/#FFF0EF': 'light-red', '#C5A296/#FFCDB6': 'light-red', '#FFBB91/#FFE8DB': 'light-red', '#FEC57E/#FEF3E7': 'gold', '#BDA78C/#FFD6A4': 'gold', '#D7C88B/#F9F5E6': 'mint', '#B3AB8B/#EEDFA2': 'gold', '#C7DC88/#EBF2D9': 'mint', '#B2BE93/#D7E6AB': 'mint', '#9AB399/#BFEDBD': 'mint', '#A1D7AE/#ECF9EF': 'mint', '#92C4B0/#A9F0D4': 'mint', '#8ED9C5/#D7F7ED': 'mint', '#8EC0D4/#D6F4FF': 'cyan', '#AAB6DF/#CBDCFF': 'lavender', '#D9B9EE/#F6E8FF': 'lavender', '#8EC5EC/#FFE5ED': 'lavender', '#C2B4EC/#FFF2E9': 'lavender', '#83C9E4/#F2F0D6': 'mint', '#EDAAA5/#CDF0CC': 'gold', '#C9BF83/#D3D9FF': 'mint', '#0A1223/#F3C87A': 'ink-parchment', '#1E2229/#D7E0EA': 'slate', '#21150D/#F6E7C3': 'mocha', '#092012/#C8DBBE': 'seafoam', '#380811/#F4D1D0': 'cherry', '#03111E/#CEEFF5': 'black-white', '#250D27/#DDCDEB': 'plum', '#011A1C/#BAE6D7': 'seafoam', '#1E1E06/#F5E9B0': 'yellow', '#1B1A18/#EAE4D7': 'black-white', '#0D102E/#C5CAF5': 'indigo', '#2A140A/#FAD2B4': 'peach', '#300808/#EADCC9': 'mocha', '#031B13/#F1EBD5': 'black-white', '#250F23/#EFDFC4': 'purple-peach', '#1B2025/#F5D6D2': 'black-white', '#0B0B0B/#E2D9F5': 'black-white', '#051638/#BAD8F4': 'light-blue', '#011F26/#CEDEE1': 'slate', '#300015/#F6C0D1': 'cherry', '#1A2309/#ECDDB5': 'yellow', '#211A23/#EBD3DD': 'navy-pink', '#011D1F/#F4BBAC': 'teal-coral', '#061E0D/#E0D1EC': 'forest-blush', '#012020/#EBD8BA': 'ink-parchment', '#211209/#BFD9E8': 'black-white', '#0D1226/#E9E0CF': 'ink-parchment', '#240C1D/#DDC1D3': 'plum', '#06152F/#C4D8BF': 'ink-parchment', '#062111/#ECC980': 'yellow', '#1B1D20/#EBD3B4': 'ink-parchment', '#090F27/#ECC5CD': 'navy-pink', '#250D27/#F2E9BB': 'indigo-lemon', '#27190E/#CCEAD8': 'black-white', '#05122E/#F6BBA6': 'purple-peach', '#1F210D/#D9CFE7': 'forest-blush', '#1B1E1B/#CFD9C0': 'black-white', '#3C0816/#F3EDC7': 'plum-mint', '#251807/#FCDBB7': 'peach', '#031222/#DDE7BB': 'ink-parchment', '#090909/#EACE8C': 'mocha', '#051D16/#F8D2B9': 'forest-blush', '#320819/#CBE2EE': 'plum-mint', '#110E39/#F4D4BA': 'purple-peach', '#222027/#CDE9DB': 'black-white', '#26160E/#EDCAD1': 'cherry', '#3A1406/#D6E0E7': 'black-white', '#250F23/#CCDEC8': 'plum-mint', '#071E10/#F1D2CF': 'forest-blush', '#061431/#E9E4DA': 'ink-parchment', '#1F210A/#F8D5CF': 'forest-blush', '#061431/#CAEFDD': 'plum-mint', '#23140A/#DCE8BB': 'black-white', '#0B0B0B/#F6B5A4': 'teal-coral', '#250D27/#D9E6F5': 'indigo', '#012021/#F2EAB8': 'ink-parchment', '#1F210A/#C7E3F1': 'black-white', '#1B2A3D/#EDE3C8': 'ink-parchment', '#5C1F2E/#EDE3C8': 'cherry', '#2B1B26/#F2D9DE': 'cherry', '#7A1F3D/#F2D9DE': 'cherry', '#07060B/#DCB1C2': 'navy-pink', '#1F2E25/#E8E4D3': 'black-white', '#2B1D16/#E9D8C2': 'mocha', '#232B35/#EFEBE0': 'ink-parchment', '#2C2A18/#ECE4CF': 'black-white', '#2D1A2B/#E6D3DC': 'cherry', '#3B1014/#E6D5B8': 'mocha', '#262523/#E4DCCB': 'black-white', '#13282B/#DCE5DA': 'black-white', '#1C2230/#EBD4CF': 'ink-parchment', '#2A1830/#EDE0C8': 'purple-peach', '#18291F/#EEE6CF': 'black-white', '#151C28/#D9E0E6': 'black-white', '#231F29/#DDD6E3': 'black-white', '#1B2A1F/#EFE3BF': 'ink-parchment', '#142A33/#DCE3E3': 'slate', '#102A2E/#EBD8C6': 'ink-parchment', '#1A2333/#D7DECB': 'ink-parchment', '#2A1C18/#EBD2D0': 'mocha', '#0E0D0F/#E8E0D0': 'black-white', '#161A2B/#EDE2C9': 'ink-parchment', '#1E2B2A/#DCD3E0': 'forest-blush', '#1D1F3A/#E9DFCF': 'ink-parchment', '#3A1A14/#EADFC6': 'peach', '#242618/#EED6CF': 'forest-blush', '#2E1E19/#D8DEE3': 'black-white', '#4A1A24/#D9DFCC': 'plum-mint', '#2B1B26/#C97B8B': 'rose', '#201B31/#DCB1C2': 'navy-pink'};

/** Two pairs closer than this (weighted CIEDE2000, see op2PaletteDistance) look the same (migration-era threshold). */
export const OP2_PALETTE_DUPLICATE = 4;
/** v11: minimum weighted CIEDE2000 between any two combos (they must look clearly different). */
export const OP2_PALETTE_MIN_DE = 7.5;
/** v11: minimum weighted OKLab distance (×100) between any two combos. */
export const OP2_PALETTE_MIN_OKLAB = 5;

/** How different two pairs look: the dark and the light colour weigh the same (each fills every other screen). */
export function op2PaletteDistance(a: Pick<Op2Palette, 'bgDark' | 'bgLight'>, b: Pick<Op2Palette, 'bgDark' | 'bgLight'>): number {
  const sq = (x: string, y: string) => hexDeltaE(x, y) ** 2;
  return Math.sqrt(0.5 * sq(a.bgDark, b.bgDark) + 0.5 * sq(a.bgLight, b.bgLight));
}

/** The pair that looks closest to two colours. */
export function op2NearestPair(dark: string, light: string): Op2Palette {
  let best = OP2_PALETTES[0];
  let bd = Infinity;
  for (const p of OP2_PALETTES) {
    const d = op2PaletteDistance(p, { bgDark: dark, bgLight: light });
    if (d < bd) {
      bd = d;
      best = p;
    }
  }
  return best;
}

/** Own colours this close in contrast or worse cannot carry text on each other: they move to the nearest pair. */
export const OP2_OWN_MIN_CONTRAST = 3;

/** Brightness of the flicker's dip: the whole frame dims by the measured reference ratio (~0.77x). */
export const OP2_MID_DIM = 0.77;

/** Which lines are shown as big words. */
export type Op2BigRule = 'alternate' | 'short' | 'all' | 'none';
export const OP2_BIG_RULES: Op2BigRule[] = ['alternate', 'short', 'all', 'none'];
/** How a word comes in: in syllable steps (reference) or whole. */
export type Op2Reveal = 'syllable' | 'word';
/** Where the watermark sits under the line. 'jump' = the reference (end on dark, inside on light). */
/**
 * Where the watermark sits: under the line (jumping between the end and inside on light frames, at
 * its end, centre or start), or 'around': a different tidy spot around each line (below / above
 * left or right, below centre, beside), picked per line from the seed so preview and export match.
 */
export type Op2WmPlace = 'jump' | 'right' | 'centre' | 'left' | 'around';
export const OP2_WM_PLACES: Op2WmPlace[] = ['jump', 'right', 'centre', 'left', 'around'];

/**
 * Face of the normal lines: Coolvetica Rg (Onest until it is installed / uploaded), the reference
 * condensed grotesk, or any face of the one shared list (fontCatalogue.ts, 2026-12-31).
 */
export type Op2LineFont = string;
/** Normal words font choices: Coolvetica Rg, the style's condensed reference, then the whole shared list. */
export const OP2_LINE_FONTS: readonly Op2LineFont[] = ['coolvetica', 'condensed', ...SHARED_FONT_IDS.filter((id) => id !== 'coolvetica')];
/** Big words font 'same' (2026-12-29): the big words draw in the Normal words font. */
export const OP2_BIG_FONT_SAME = 'same';
/**
 * Letter case of the normal (small) lines (v22: fully customizable): ALL UPPERCASE, all lowercase
 * (default since v3, first letter too), Title Case, Sentence case, As typed, or 'asis' = the shared
 * Letter case (kept so saves that picked "Letter case…" look the same).
 */
export type Op2LineCase = Op2WordCase | 'asis';
export const OP2_LINE_CASES: readonly Op2LineCase[] = ['upper', 'lower', 'title', 'sentence', 'typed', 'asis'];
/**
 * Letter case of the big words (v22): one of the word cases, 'asis' = the shared Letter case, or
 * 'lines' = same as the normal lines (what big words did before v22 when Big words in CAPITALS was off).
 */
export type Op2BigCase = Op2WordCase | 'asis' | 'lines';
export const OP2_BIG_CASES: readonly Op2BigCase[] = ['upper', 'lower', 'title', 'sentence', 'typed', 'asis', 'lines'];
export const OP2_BIG_CASE_LABELS: Record<Op2BigCase, string> = {
  upper: 'ALL UPPERCASE',
  lower: 'all lowercase',
  title: 'Title Case',
  sentence: 'Sentence case',
  typed: 'As typed',
  asis: 'Letter case…',
  lines: 'Same as normal lines',
};
/** When the dark strobe fires: a burst on every new line, every big word, both, or all the time while lyrics are on screen. */
export type Op2BlackWhere = 'lines' | 'big' | 'both' | 'continuous';
export const OP2_BLACK_WHERE: readonly Op2BlackWhere[] = ['lines', 'big', 'both', 'continuous'];
/** What a strobe flash does: invert the two colours, or dim the frame. */
export type Op2StrobeMode = 'swap' | 'dim';
export const OP2_STROBE_MODES: readonly Op2StrobeMode[] = ['swap', 'dim'];
/**
 * Strobe speed range, flashes per second (one flash = a swap and a swap back, or a dark and a light
 * phase). v11 capped it at 2.5 (photosensitivity); v16 (2026-12-23, the user: "the strobe speed is
 * too slow, make the max like 15/s") goes up to 15, drawn frame-exact (op2StrobePhase): at 30 fps 15 /
 * s is 1 frame on, 1 frame off; at 24 fps the speed is capped at 12 / s (half the frame rate) so there
 * is always at least one clear frame between two flashes. The default stays 2 / s.
 */
export const OP2_STROBE_RATE_MIN = 1;
export const OP2_STROBE_RATE_MAX = 15;
/** Frame grid the preview's strobe is drawn on (the export uses its own frame rate). */
export const OP2_STROBE_PREVIEW_FPS = 30;
/** Strobe burst length range, ms. */
export const OP2_STROBE_BURST_MIN = 40;
export const OP2_STROBE_BURST_MAX = 3000;

/** v16 Script overlay: which big-word lines get it (every one, every other one starting with the first, none). */
export type Op2ScriptLines = 'all' | 'alternate' | 'none';
export const OP2_SCRIPT_LINES: readonly Op2ScriptLines[] = ['all', 'alternate', 'none'];
/** Which words of such a line: all of them, the first N, or the last N (N = scriptCount, 1-4). */
export type Op2ScriptWords = 'all' | 'first' | 'last';
export const OP2_SCRIPT_WORDS: readonly Op2ScriptWords[] = ['all', 'first', 'last'];
/** Script colour: own colour (default red) or the text colour (inverts with every step). */
export type Op2ScriptColorMode = 'custom' | 'ink';
/** Script face: Italianno, bundled for thunderclouds v2 as "Thunder Script" (public/fonts, SIL OFL). */
export const OP2_SCRIPT_STACK = '"Thunder Script", "Italianno", "Great Vibes", "Snell Roundhand", cursive';
export const OP2_SCRIPT_FONT_LOAD = '400 96px "Thunder Script"';

export interface Ourplaylist2Settings extends OpDecoSettings, Op2LiquidSettings, Op2TextFxSettings {
  v: number;
  palette: string;
  /** Own colours ('custom'): the two colours that invert. Text on each is the other one. */
  bgDark: string;
  bgLight: string;
  /**
   * v11 colour intensity, applied on top of whichever combo is picked (Custom too), saved with the
   * project. Saturation: % of the combo's own chroma (0 = grey, 100 = as designed, 200 = twice as
   * vivid, kept inside sRGB). Brightness: 100 = as designed, 0 = black, 200 = white. Hue shift
   * turns both colours round the wheel, degrees.
   */
  darkSat: number;
  darkBright: number;
  lightSat: number;
  lightBright: number;
  hueShift: number;
  /** First reveal lands on the dark colour (reference: the first word is on purple). */
  startDark: boolean;
  /** Normal line size, 100 = reference (cap 9.9 % of the height). */
  lineSize: number;
  /** Letter case of the normal lines ('lower' = every letter, the first one too). */
  lineCase: Op2LineCase;
  lineFont: Op2LineFont;
  /** Horizontal squeeze of the line font, % of the face's own width (100 = Coolvetica as drawn, the condensed face at the reference 87 %). */
  lineSqueeze: number;
  /** Extra word spacing, % of a normal space (100 = font's own). */
  wordSpace: number;
  /** Big word size, 100 = reference (cap 55.5 % of the height). */
  bigSize: number;
  /** Horizontal squeeze of the big word font, % of the face's recommended width (100 = Anton at the reference 52 %). */
  bigSqueeze: number;
  /** Big-word face: an OP_BIG_FONTS id or "user:<uploaded family>". */
  bigFont: string;
  /** The big word fills in as it is sung. */
  fillOn: boolean;
  fillMode: OpFillMode;
  /** v1: what is sung stays filled (cumulative). v2: only the syllable being sung is filled; sung and future parts are unfilled. */
  /** No longer read since v13 (2026-12-23): the fill follows the reveal steps and never un-fills (op2FillProgress). Kept so old saves round-trip. */
  fillStyle: OpFillStyle;
  fillUnfilled: OpUnfilled;
  fillColorMode: OpColorMode;
  fillColor: string;
  bigRule: Op2BigRule;
  /** 'alternate': every Nth line is a big-word line (2 = every second line, the reference). */
  bigEvery: number;
  /** 'short': lines with more words than this are never big. */
  bigMaxWords: number;
  /** Big words in CAPITALS (reference). */
  bigCaps: boolean;
  /**
   * v22: the letter case big words draw in ('lines' = same as normal lines). Saves from before v22
   * have no bigCase key: bigCaps true reads as 'upper', false as 'lines' (their old look).
   */
  bigCase: Op2BigCase;
  reveal: Op2Reveal;
  /** Colours swap on every reveal step (derived from `invertMode`: 'step' and 'smart'). */
  flipOnWords: boolean;
  /**
   * v14 Auto invert: 'screen' = once per screen (the default v11-v14), 'step' = on every word /
   * syllable step, 'smart' = every step while lyrics are sung and on the beat of the song whenever
   * none are (intro, instrumental gaps, outro) - the default since v15.
   */
  invertMode: AutoInvertMode;
  /** v14 Smart: shift the beats, ms (-100..100). */
  beatOffsetMs: number;
  /** v14 Smart: invert on every Nth beat (1, 2, 4). */
  beatsPerInvert: number;
  /** While a line holds, the colours keep swapping every this many seconds (0 = off). */
  idleFlipSec: number;
  /**
   * Flicker, %: the whole frame (both colours) dims briefly about 7-8 times a second, like the
   * reference clips (100 = their depth). Never a new colour, only darker. Off (0) by default since
   * v10, so the video shows exactly the two colours.
   */
  flicker: number;
  /** How long a finished line stays after its last word ends when nothing follows, s. */
  holdSec: number;
  symbol: boolean;
  /** Bottom-middle symbol: an id of the symbol set ('star-n' = the reference star with `symbolPoints`). */
  symbolShape: string;
  /** % of the reference star (up to 800 %, kept inside the frame). */
  symbolSize: number;
  /** Spin speed in degrees per second (reference 73, clockwise). Negative = anticlockwise. */
  symbolSpin: number;
  symbolPoints: number;
  /** Distance of the symbol below the centre, % of the reference. */
  symbolDistance: number;
  /** Sideways offset from the middle, % of the frame's short side (negative = left). */
  symbolOffsetX: number;
  /** Thickness, 0-100 %: pen width of outlines / lines (0 = hairline) and arm width of filled stars. */
  symbolWeight: number;
  /** Filled, outline only, or both (a soft fill under the outline). */
  symbolFill: OpSymbolPaintMode;
  /** Fill opacity in 'both' mode, %. */
  symbolFillOpacity: number;
  /** 'ink' = the text colour (swaps with the background), 'custom' = symbolColor. */
  symbolColorMode: OpColorMode;
  symbolColor: string;
  /** Opacity of the bottom symbol, %. */
  symbolOpacity: number;
  /** Fixed rotation added to the spin, degrees. */
  symbolRotate: number;
  /** Soft glow in the symbol colour, %. */
  symbolGlow: number;
  /** Grunge print texture on the type, % (100 = reference). */
  grunge: number;
  /** Fine grain over the frame, % (reference has almost none). */
  grain: number;
  endFade: boolean;
  /** Strobe: the frame flashes repeatedly (was a single black frame before v5). */
  blackOn: boolean;
  /** v10: 'swap' = each flash inverts the two colours (default); 'dim' = each flash darkens the frame by `blackIntensity`. */
  blackMode: Op2StrobeMode;
  blackWhere: Op2BlackWhere;
  /** Length of each strobe burst, ms (ignored when `blackWhere` is 'continuous'). */
  blackMs: number;
  /** Strobe speed, flashes per second (one dark + one light phase per flash). */
  blackRate: number;
  /** Darkness of the dark phase in 'dim' mode, % (100 = solid black, 0 = no strobe). */
  blackIntensity: number;
  wmText: string;
  /** Draw the watermark at all (blank text draws the creator handle; switch this off to hide it). */
  wmShow: boolean;
  /** Watermark on every Nth normal line (1 = every line, 0 = never). */
  wmEvery: number;
  wmDashes: boolean;
  wmPlace: Op2WmPlace;
  wmSize: number;
  /**
   * v13: 'v1' = the handle tucked under every Nth finished normal line (jumps with the colour);
   * 'v2' = the handle laid OVER a big word on a knock-out band (reference 1000033386 "CXNNIBAL").
   */
  wmMode: Op2WmMode;
  /**
   * v18: the TikTok stamp (Watermark v3) ALSO shows next to this style's own v1 / v2 watermark. Set
   * on every save made before Watermark v3 existed, when both drew at once, so nothing that showed
   * on an old save disappears; picking a watermark style again clears it.
   */
  wmStampToo: boolean;
  /** v13, Watermark v2: on every Nth big word (1-4). */
  wmBigEvery: number;
  /** v13: most words on a normal line (1-6, reference 4); the rest of that lyric line goes big. */
  normalMaxWords: number;
  /** v13: the first word of each normal line comes in stretched (reference 1000033386). */
  stretchOn: boolean;
  /** v13: stretch amount, % of the reference (0 = off; 100 = 5.28x tall, 1.83x wide). */
  stretchIntensity: number;
  /** v13: how many frames (at 30 fps) the stretch holds before it snaps back (reference 2). */
  stretchFrames: number;
  /** v13: also stretch the first big word of each big screen (the reference does it on most). */
  stretchBig: boolean;
  seed: number;
  /** v14: the spinning symbol mirrors (flips left-right) on every reveal step, its spin carrying on. */
  mirrorOnSteps: boolean;
  /**
   * v16 Script overlay (big words): the big word again in the Italianno script, in front of it and
   * centred over it (a signature over block type), while the block word behind drops to
   * `scriptBgOpacity`. Off by default (existing projects do not change).
   */
  scriptOn: boolean;
  scriptColorMode: Op2ScriptColorMode;
  /** Own script colour (default red). */
  scriptColor: string;
  /** Own colour only: inverts (RGB) on the inverted screens, with the text. Off: stays the chosen colour. */
  scriptFollowInvert: boolean;
  /** Script size, % (100 = about as wide as a mid-length block word). */
  scriptSize: number;
  /** Background (block) word opacity under the script, %. */
  scriptBgOpacity: number;
  /** Script tilt, degrees (0 = level). */
  scriptRotate: number;
  /** Script nudge, % of the big word's cap height (0 = centred on it). */
  scriptOffsetX: number;
  scriptOffsetY: number;
  scriptLines: Op2ScriptLines;
  scriptWords: Op2ScriptWords;
  /** First / last how many words (1-4). */
  scriptCount: number;
  /** v14, Watermark v1: shows on finished normal lines, big words, or both. */
  wmTarget: Op2WmTarget;
  /** v14, Watermark v1: on every Nth big word (1-4) when it shows on big words. */
  wm1BigEvery: number;
  /** v14, Watermark v1: entry / exit animation and its length, ms. */
  wmAnim: Op2WmAnim;
  wmAnimMs: number;
  /** v14, Watermark v2: shows over big words, normal lines, or both. */
  wm2Target: Op2WmTarget;
  /** v14, Watermark v2: on every Nth normal line when it shows on normal lines. */
  wm2Every: number;
  /** v14, Watermark v2: the reference spot every time, or a shuffled set of tidy spots. */
  wm2Place: Op2Wm2Place;
  /** v14, Watermark v2: its own size, % (v13 shared Size with v1). */
  wm2Size: number;
  wm2Anim: Op2WmAnim;
  wm2AnimMs: number;
  /** v14: seed of the random watermark spots (Re-roll). */
  wmSeed: number;
  /** Text shadow for the lyrics and the watermark (shared setting, textShadow.ts; None by default). */
  textShadow: TextShadowSettings;
  /** 2026-12-27 Star border (op2EdgeFx.ts): a comet of light round the text / watermark / symbols. Off by default. */
  starBorder: StarBorderSettings;
  /** 2026-12-27 Electric (op2EdgeFx.ts): electric strands and arcs round the text / watermark / symbols. Off by default. */
  electric: ElectricSettings;
  /** 2026-12-27 Fire (op2EdgeFx.ts / fireFx.ts, Wensity SVG Fire rebuilt): flames rising from the text / watermark / symbols. Off by default. */
  fire: FireSettings;
  /** 2026-12-27 React Bits Electric border / Fluid glass / Lightning / Metallic paint (op2EdgeFx.ts) on the picked elements. Off by default. */
  electricBorder: ElectricBorderSettings;
  fluidGlass: FluidGlassSettings;
  lightning: LightningSettings;
  metallic: MetallicSettings;
  /** 2026-12-28 Moving line (movingLineFx.ts): one smooth line (plain / glow / star line) crossing the video in a new pattern each pass. Off by default. */
  movingLine: MovingLineSettings;
  /** 2026-12-28 Word explode + Vertical bars + 'Hide symbols while these effects are on' (wordFx.ts; shared with Primo v2). Off by default. */
  wordFx: WordFxSettings;
  /** 2026-12-29 Text size alternator (sizeAlternator.ts; shared with Primo v2): small, big, small, big on every typed word, like ilham v5. Off by default. */
  sizeAlt: SizeAltSettings;
  /**
   * v19: keep the two colours steady (no auto invert at all: no swaps per screen, step or beat). Off
   * by default; the Liquid text quick looks switch it on (both references keep one background).
   */
  invertOff: boolean;
}

/** v1 / v2: this style's own watermark; v3: the shared TikTok stamp (Watermark v3) instead. */
export type Op2WmMode = 'v1' | 'v2' | 'v3';
export const OP2_WM_MODES: readonly Op2WmMode[] = ['v1', 'v2', 'v3'];
/** v14: which lyrics carry the watermark. */
export type Op2WmTarget = 'normal' | 'big' | 'both';
export const OP2_WM_TARGETS: readonly Op2WmTarget[] = ['normal', 'big', 'both'];
/** v14: Watermark v2 placement. */
export type Op2Wm2Place = 'reference' | 'random';
export const OP2_WM2_PLACES: readonly Op2Wm2Place[] = ['reference', 'random'];
/** v14: watermark entry / exit animations ('none' = a cut, as the references). */
export type Op2WmAnim = 'none' | 'fade' | 'slide-up' | 'slide-side' | 'scale' | 'blur' | 'type' | 'wipe';
export const OP2_WM_ANIMS: readonly Op2WmAnim[] = ['none', 'fade', 'slide-up', 'slide-side', 'scale', 'blur', 'type', 'wipe'];
export const OP2_WM_ANIM_LABELS: Record<Op2WmAnim, string> = {
  none: 'None (cut)',
  fade: 'Fade',
  'slide-up': 'Slide up',
  'slide-side': 'Slide from side',
  scale: 'Scale in',
  blur: 'Blur in',
  type: 'Type on',
  wipe: 'Mask wipe',
};

export const OP2_VERSION = 22;

export const OP2_DEFAULTS: Ourplaylist2Settings = {
  v: OP2_VERSION,
  palette: 'light-blue',
  bgDark: '#00314D',
  bgLight: '#A6D8FA',
  darkSat: 100,
  darkBright: 100,
  lightSat: 100,
  lightBright: 100,
  hueShift: 0,
  startDark: false,
  lineSize: 100,
  lineCase: 'lower',
  lineFont: 'coolvetica',
  lineSqueeze: 100,
  wordSpace: 100,
  bigSize: 100,
  bigSqueeze: 100,
  bigFont: 'bebas-neue',
  fillOn: true,
  fillMode: 'syllable',
  fillStyle: 'v1',
  fillUnfilled: 'outline',
  fillColorMode: 'ink',
  fillColor: '#FFFFFF',
  bigRule: 'alternate',
  bigEvery: 2,
  bigMaxWords: 5,
  bigCaps: true,
  bigCase: 'upper',
  reveal: 'syllable',
  // v15 (2026-12-23, the user: "on syllable / word-finisher steps the auto invert must still count"):
  // Smart - every word / syllable / finisher step inverts the background, text, watermark and
  // symbols while lyrics are sung, and the song's beats do it in the intro, gaps and outro. (v11-v14
  // swapped once per screen, so syllable steps never inverted; Per screen stays selectable.)
  flipOnWords: true,
  invertMode: 'smart',
  beatOffsetMs: 0,
  beatsPerInvert: 1,
  idleFlipSec: 0,
  flicker: 0,
  holdSec: 4.0,
  symbol: true,
  symbolShape: 'star-n',
  symbolSize: 100,
  symbolSpin: 24,
  symbolPoints: 7,
  symbolDistance: 100,
  symbolOffsetX: 0,
  // 2026-12-22 (the user: "the bottom spinning symbol ... it's too thick"): slim arms, no fat outline
  symbolWeight: 25,
  symbolFill: 'fill',
  symbolFillOpacity: 35,
  symbolColorMode: 'ink',
  symbolColor: '#FFFFFF',
  symbolOpacity: 100,
  symbolRotate: 0,
  symbolGlow: 0,
  grunge: 0,
  grain: 0,
  endFade: true,
  // v11: the strobe is off by default and never faster than 2.5 flashes a second (photosensitivity)
  blackOn: false,
  blackMode: 'swap',
  blackWhere: 'lines',
  blackMs: 600,
  blackRate: 2,
  blackIntensity: 30,
  wmText: '',
  wmShow: true,
  wmEvery: 3,
  wmDashes: true,
  wmPlace: 'jump',
  wmSize: 100,
  wmMode: 'v1',
  wmStampToo: false,
  // reference 1000033386: the handle on 1 of 9 big words in 20 s (the 5th), so not every word: the
  // sparsest choice of the selector
  wmBigEvery: 4,
  normalMaxWords: 4,
  stretchOn: true,
  stretchIntensity: 100,
  stretchFrames: 2,
  stretchBig: false,
  seed: 7,
  mirrorOnSteps: true,
  scriptOn: false,
  scriptColorMode: 'custom',
  scriptColor: '#E10600',
  scriptFollowInvert: false,
  scriptSize: 100,
  scriptBgOpacity: 50,
  scriptRotate: 0,
  scriptOffsetX: 0,
  scriptOffsetY: 0,
  scriptLines: 'all',
  scriptWords: 'all',
  scriptCount: 1,
  wmTarget: 'normal',
  wm1BigEvery: 3,
  wmAnim: 'none',
  wmAnimMs: 300,
  wm2Target: 'big',
  wm2Every: 3,
  wm2Place: 'random',
  wm2Size: 100,
  wm2Anim: 'none',
  wm2AnimMs: 300,
  wmSeed: 1,
  textShadow: { ...TEXT_SHADOW_DEFAULTS },
  starBorder: { ...STAR_BORDER_DEFAULTS, targets: [...STAR_BORDER_DEFAULTS.targets] },
  electric: { ...ELECTRIC_DEFAULTS, targets: [...ELECTRIC_DEFAULTS.targets] },
  fire: { ...FIRE_DEFAULTS, targets: [...FIRE_DEFAULTS.targets] },
  electricBorder: { ...ELECTRIC_BORDER_DEFAULTS, targets: [...ELECTRIC_BORDER_DEFAULTS.targets] },
  fluidGlass: { ...FLUID_GLASS_DEFAULTS, targets: [...FLUID_GLASS_DEFAULTS.targets] },
  lightning: { ...LIGHTNING_DEFAULTS, targets: [...LIGHTNING_DEFAULTS.targets] },
  metallic: { ...METALLIC_DEFAULTS, targets: [...METALLIC_DEFAULTS.targets] },
  movingLine: { ...MOVING_LINE_DEFAULTS },
  wordFx: wordFxSettings(WORD_FX_DEFAULTS),
  sizeAlt: sizeAltSettings(SIZE_ALT_DEFAULTS),
  invertOff: false,
  // v19 (2026-12-25): word extend, word pop, liquid drops, Liquid text v1 / v2 - all off by default
  ...OP2_LIQUID_DEFAULTS,
  // v20 (2026-12-26): Line sweep + Text spacing on for new projects (off for older saves, migrateOp2);
  // Random font and Fade in text off
  ...OP2_TEXTFX_DEFAULTS,
  ...OP_DECO_DEFAULTS,
  // v3: slow, mirrored side symbols (the left one turns right, the right one turns left)
  decoSpin: 8,
  decoMirror: true,
  // v6 (2026-12-22, the user's reference video): big thin-spiked bursts top-right + bottom-left,
  // each centre just inside its corner so most of it shows, spikes running off the edges
  decoPlacement: 'peek',
  decoShape: 'spike-burst',
  decoPair: 'trbl',
};

/** Defaults in v10 (an untouched one moves to the v11 default): the Ink Navy / Parchment Cream
 * pair, swaps on every word + on the beat, a 10 / s strobe on every new line. */
export const OP2_V10_PALETTE = 'ink-parchment';
export const OP2_V10_FLIP = { onWords: true, idleSec: 0.55 } as const;
/** The word-swap switch's default from v11 to v14 (once per screen). */
export const OP2_V14_FLIP_ON_WORDS = false;
export const OP2_V10_STROBE = { on: true, rate: 10 } as const;

/** Range of each intensity control (% of the combo's own value; hue shift in degrees). */
export const OP2_INTENSITY_RANGE = { sat: [0, 200], bright: [0, 200], hue: [-180, 180] } as const;
/** Below this contrast the two colours are nudged apart (and the panel says so). */
export const OP2_MIN_ADJUSTED_CONTRAST = 3;

/** Default palette in v9 (Ink Navy / Parchment Cream / Burgundy, now the Ink Navy / Parchment Cream pair). */
export const OP2_V9_PALETTE = 'ink-parchment';
/** v9 colours of an untouched save (the v9 defaults), for 'custom' saves that left some unset. */
export const OP2_V9_COLOURS = { bgDark: '#1B2A3D', bgLight: '#EDE3C8' } as const;
/** Flicker default before v10 (the reference depth); an untouched one goes off. */
export const OP2_V9_FLICKER = 100;

/** Default palette in v8 (Navy / Gold / Khaki, now an alias of its nearest pair). */
export const OP2_V8_PALETTE = 'navy-gold';

/** Default palette in v7 (light cyan / navy text). */
export const OP2_V7_PALETTE = 'cyan-navy';

/** Defaults before v7: the old palette, the Anton big words and a solid-black strobe (now 30 %). */
export const OP2_V6_PALETTE = 'purple';
export const OP2_V6_BIG_FONT = 'anton';
export const OP2_V6_BLACK_INTENSITY = 100;

/** v2 corner defaults before v6 (an untouched one moves to the reference look). */
export const OP2_V5_DECO = { placement: 'bleed', shape: 'sparkle', pair: 'tlbr' } as const;

/** Defaults that were too fast before v3 (the user: "way too fast"). */
export const OP2_V2_STAR_SPIN = 73;
export const OP2_V2_DECO_SPIN = 30;

/** Word spacing default before v4. */
export const OP2_V3_WORD_SPACE = 130;

/** Reference squeezes before v2 settings stored them as absolute %, now % of each face's own width. */
export const OP2_V1_LINE_SQUEEZE = 87;
export const OP2_V1_BIG_SQUEEZE = 52;

/**
 * Version-1 saves -> v2: the worn-print texture at its old default (100) goes off (the user found the
 * specks "weird"); the squeezes move to the new relative scale (87 % -> 100 %, 52 % -> 100 %).
 */
export function migrateOp2(raw: Record<string, unknown>): Record<string, unknown> {
  const r = { ...raw };
  const v = typeof r.v === 'number' ? r.v : 1;
  if (v >= OP2_VERSION) return r;
  if (v < 2) {
    if (r.grunge === undefined || r.grunge === 100) r.grunge = 0;
    if (typeof r.lineSqueeze === 'number') r.lineSqueeze = Math.round((r.lineSqueeze / OP2_V1_LINE_SQUEEZE) * 1000) / 10;
    if (typeof r.bigSqueeze === 'number') r.bigSqueeze = Math.round((r.bigSqueeze / OP2_V1_BIG_SQUEEZE) * 1000) / 10;
  }
  if (v < 3) {
    // v3 (the user's asks, 2026-12-22): normal words in lower case (the first letter too), the
    // untouched old spin speeds slowed down, mirrored side symbols. Changed values are kept.
    delete r.smallCaps;
    r.lineCase = 'lower';
    if (r.symbolSpin === undefined || r.symbolSpin === OP2_V2_STAR_SPIN) r.symbolSpin = OP2_DEFAULTS.symbolSpin;
    if (r.decoSpin === undefined || r.decoSpin === OP2_V2_DECO_SPIN) r.decoSpin = OP2_DEFAULTS.decoSpin;
    if (r.decoMirror === undefined) r.decoMirror = true;
  }
  if (v < 4) {
    // v4 (2026-12-22): natural word gaps. The old default (130 %) on top of the font's own space
    // spread lines out like justified text; an untouched 130 goes to the new 100.
    if (r.wordSpace === undefined || r.wordSpace === OP2_V3_WORD_SPACE) r.wordSpace = OP2_DEFAULTS.wordSpace;
  }
  if (v < 5) {
    // v5 (2026-12-22): the black flash became a dark strobe. The old `blackMs` was the length of
    // one 1-2 frame flash (17-400 ms, 60 by default); it now means the length of a strobe burst,
    // so old values take the new burst length and the default speed. On/off, trigger and
    // darkness are kept as they were.
    r.blackMs = OP2_DEFAULTS.blackMs;
    if (r.blackRate === undefined) r.blackRate = OP2_DEFAULTS.blackRate;
  }
  if (v < 6) {
    // v6 (2026-12-22): the corner symbols take the user's reference look - peek placement (centre
    // just inside the corner, mostly visible), the thin spiky burst, top-right + bottom-left.
    // Only untouched (missing or old-default) values move; anything the user picked is kept.
    if (r.decoPlacement === undefined || r.decoPlacement === OP2_V5_DECO.placement) r.decoPlacement = OP2_DEFAULTS.decoPlacement;
    if (r.decoShape === undefined || r.decoShape === OP2_V5_DECO.shape) r.decoShape = OP2_DEFAULTS.decoShape;
    if (r.decoPair === undefined || r.decoPair === OP2_V5_DECO.pair) r.decoPair = OP2_DEFAULTS.decoPair;
  }
  if (v < 7) {
    // v7 (2026-12-22, the user's asks): every old palette was replaced by light + slightly darker
    // combos (a saved or untouched old palette moves to its nearest new one via
    // OP2_PALETTE_ALIASES), big words in Bebas Neue, the dark strobe at 30 % instead of solid black.
    // Only untouched (missing or old-default) values move.
    // (an empty object is no save at all: it takes the new defaults)
    if (r.palette === undefined && typeof raw.v === 'number') r.palette = OP2_V6_PALETTE;
    if (r.bigFont === undefined || r.bigFont === OP2_V6_BIG_FONT) r.bigFont = OP2_DEFAULTS.bigFont;
    if (r.blackIntensity === undefined || r.blackIntensity === OP2_V6_BLACK_INTENSITY) r.blackIntensity = OP2_DEFAULTS.blackIntensity;
  }
  if (v < 8) {
    // v8 (2026-12-22, the user's reference clips): the light combos were replaced by tonal trios.
    // A saved or untouched v7 palette moves on via OP2_PALETTE_ALIASES.
    if (r.palette === undefined && typeof raw.v === 'number') r.palette = OP2_V7_PALETTE;
  }
  if (v < 9) {
    // v9 (2026-12-22, the user's reference palettes): every combo was replaced by muted editorial
    // ones. A saved or untouched v8 palette moves to its nearest new combo via OP2_PALETTE_ALIASES;
    // own colours are kept.
    if (r.palette === undefined && typeof raw.v === 'number') r.palette = OP2_V8_PALETTE;
  }
  if (v < 10) {
    // v10 (2026-12-22, the user: "there should only be 2 colors inverting"): exactly two colours.
    // An old palette id moves to its pair (OP2_PALETTE_ALIASES, read by ourplaylist2Settings); a
    // 'custom' save whose backgrounds are an old combo's moves to that combo's pair; own colours
    // keep their dark and light (text on each is now the other one) unless they are too close to
    // read, then they move to the nearest pair. The mid tone, the separate text colours and the
    // mid-tone cycle are gone; the symbols / fill take the text colour; the untouched flicker goes off.
    if (r.palette === undefined && typeof raw.v === 'number') r.palette = OP2_V9_PALETTE;
    if (r.palette === 'custom') {
      const ok = (x: unknown): x is string => typeof x === 'string' && /^#[0-9a-f]{6}$/i.test(x);
      const dark = ok(r.bgDark) ? r.bgDark.toUpperCase() : OP2_V9_COLOURS.bgDark;
      const light = ok(r.bgLight) ? r.bgLight.toUpperCase() : OP2_V9_COLOURS.bgLight;
      const was = OP2_LEGACY_PAIRS[`${dark}/${light}`];
      if (was) r.palette = was;
      else if (op2Contrast(dark, light) < OP2_OWN_MIN_CONTRAST) r.palette = op2NearestPair(dark, light).id;
      else {
        r.bgDark = dark;
        r.bgLight = light;
      }
    }
    for (const k of ['bgMid', 'textOnDark', 'textOnLight', 'textOnMid', 'toneCycle']) delete r[k];
    if (r.palette !== 'custom') {
      delete r.bgDark;
      delete r.bgLight;
    }
    if (r.flicker === undefined || r.flicker === OP2_V9_FLICKER) r.flicker = OP2_DEFAULTS.flicker;
    for (const k of ['symbolColorMode', 'fillColorMode', 'decoColorMode']) if (r[k] === 'custom') r[k] = 'ink';
  }
  if (v < 11) {
    // v11 (2026-12-22, the user: "most of them look similar ... do all the colors in the rainbow" and
    // "fix the preview because it's flashing like crazy"): the muted pairs became a full-spectrum
    // set. An old palette id moves to the nearest new combo (OP2_PALETTE_ALIASES, read by
    // ourplaylist2Settings); a 'custom' save that is exactly an old combo's colours moves to that
    // combo's nearest new one; any other own colours are kept. The untouched v10 default (Ink Navy /
    // Parchment Cream) moves to the new default (Light Blue; Ink Navy stays in the list). The
    // flashing defaults go: colours swap once per screen (not per word / syllable / beat), the strobe
    // is off and at most 2.5 flashes a second. Values the user changed are kept (the strobe speed is
    // capped at 2.5 / s).
    // the old default (saved as such, or never saved), not an old combo that is nearest to it
    if (r.palette === undefined && typeof raw.v === 'number') r.palette = OP2_V10_PALETTE;
    if (r.palette === OP2_V10_PALETTE && (raw.palette === OP2_V10_PALETTE || raw.palette === undefined)) r.palette = OP2_DEFAULTS.palette;
    if (r.palette === 'custom') {
      const ok = (x: unknown): x is string => typeof x === 'string' && /^#[0-9a-f]{6}$/i.test(x);
      if (ok(r.bgDark) && ok(r.bgLight)) {
        const was = OP2_LEGACY_PAIRS[`${r.bgDark.toUpperCase()}/${r.bgLight.toUpperCase()}`];
        if (was) {
          r.palette = was;
          delete r.bgDark;
          delete r.bgLight;
        }
      }
    }
    if (r.flipOnWords === undefined || r.flipOnWords === OP2_V10_FLIP.onWords) r.flipOnWords = OP2_V14_FLIP_ON_WORDS;
    if (r.idleFlipSec === undefined || r.idleFlipSec === OP2_V10_FLIP.idleSec) r.idleFlipSec = OP2_DEFAULTS.idleFlipSec;
    if (r.blackOn === undefined || r.blackOn === OP2_V10_STROBE.on) r.blackOn = OP2_DEFAULTS.blackOn;
    if (r.blackRate === undefined || r.blackRate === OP2_V10_STROBE.rate) r.blackRate = OP2_DEFAULTS.blackRate;
  }
  if (v < 12) {
    // v12 (2026-12-22, the user: "Remove the glow on the text and symbols"): the soft halo around the
    // side / corner symbols and the bottom spinner goes off on every save made before this, whatever
    // it was set to (crisp edges). The Glow sliders stay (default 0 %) for anyone who wants it back.
    r.decoGlow = 0;
    r.symbolGlow = 0;
  }
  if (v < 13) {
    // v13 (2026-12-23, the user's asks from reference 1000033386): Watermark v2 (handle over a big
    // word), the first-word stretch, at most 4 words on a normal line (the rest goes big). Old saves
    // keep Watermark v1 (the placement they had); the new keys take their defaults.
    if (r.wmMode === undefined) r.wmMode = 'v1';
  }
  if (v < 14) {
    // v14 (2026-12-23): each watermark keeps its own settings. Saves from before keep their look:
    // v1 on normal lines only; v2 on big words at the reference spot (v13 had only that spot), cut
    // in / out, with the Size they shared with v1. The symbol mirror on each step is new (on).
    if (r.wmTarget === undefined) r.wmTarget = 'normal';
    if (r.wm2Target === undefined) r.wm2Target = 'big';
    if (r.wm2Place === undefined && typeof raw.v === 'number') r.wm2Place = 'reference';
    if (r.wm2Size === undefined && typeof r.wmSize === 'number') r.wm2Size = r.wmSize;
  }
  if (v < 15) {
    // v15 (2026-12-23, the user: the auto invert must work on the symbols and the text, and on
    // syllable / word-finisher steps it must still count): every save that inverted once per screen
    // (the v11-v14 default 'Per screen', or the old word-swap switch off) moves to Smart, which
    // inverts on every reveal step while lyrics are sung and on the beat in the gaps. A save already
    // on Every step or Smart keeps it. One-time: once saved at v15, Per screen can be picked again.
    if (op2V14InvertMode(r) === 'screen') {
      r.invertMode = 'smart';
      r.flipOnWords = true;
    }
  }
  if (v < 16) {
    // v16 (2026-12-23, the user: "the NORMAL words - still it doesn't invert the symbols at all"): a
    // symbol / corner symbol / fill colour saved as 'custom' with exactly one of the two colours of
    // the pair (the text hex picked by hand, or a copied hex) never inverts: it stays that one colour
    // on every screen, and vanishes on the screens of that colour. Such saves go back to "follow the
    // text colour" (op2FixFrozenInk, run once the colours are resolved). Any other own colour is kept.
    r[OP2_INK_FIX] = true;
  }
  if (v < 17) {
    // v17 (2026-12-23, the user: "symbol mirror invert ... on word finishers rather than waiting for
    // a full word"): 'Mirror symbols on each step' is on for every save made before, so the star and
    // the corner symbols flip on each word / syllable / word-finisher step. One-time: once saved at
    // v17 it can be switched off again.
    r.mirrorOnSteps = true;
  }
  if (v < 18 && Object.keys(raw).length > 0) {
    // v18 (2026-12-23): the TikTok stamp became "Watermark v3" in the watermark picker and only
    // shows when picked. Saves made before drew it beside their own watermark (on unless switched
    // off in its own section), so they keep it: the stamp still follows its own on / off switch.
    if (r.wmStampToo === undefined) r.wmStampToo = true;
  }
  // v19 (2026-12-25): word extend, word pop, liquid drops, Liquid text v1 / v2 and 'Keep colours
  // steady' are new keys that read as off when missing, so older saves look exactly as before.
  // v20 (2026-12-26): Line sweep and Text spacing are on by default for NEW projects; a save made
  // before (it has keys) gets them off so it keeps its look. Random font / Fade in text read as off.
  if (v < 20) migrateOp2TextFx(r, Object.keys(raw).length > 0);
  // v21 (2026-12-26): Random font has 50 faces and new projects start on a curated eight; a save made
  // before that never chose its faces keeps picking from the v20 six (its look does not change).
  if (v < 21 && Object.keys(raw).length > 0 && r.fontRandList === undefined) r.fontRandList = [...OP2_FONTS_V20];
  r.v = OP2_VERSION;
  return r;
}

/**
 * Whether ourplaylist v2 draws the shared TikTok stamp: Watermark v3 picked, or an older save that
 * drew it beside its own watermark (v18 migration). Its own on / off switch still applies on top.
 */
export function op2StampShows(raw: unknown): boolean {
  const r = migrateOp2(raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {});
  return r.wmMode === 'v3' || r.wmStampToo === true;
}

/**
 * The Auto invert mode of a (migrated) save: its mode, unless an older control set only the
 * word-swap switch against it (Effects "Colour swap on words": on = Every step, off = Per screen).
 * No mode and no switch = the default.
 */
export function op2ResolveInvertMode(r: Record<string, unknown>, d: AutoInvertMode): AutoInvertMode {
  const fallback: AutoInvertMode = r.flipOnWords === true ? 'step' : r.flipOnWords === false ? 'screen' : d;
  const m = pick(r.invertMode, AUTO_INVERT_MODES, fallback);
  if (r.flipOnWords === true && m === 'screen') return 'step';
  if (r.flipOnWords === false && m !== 'screen') return 'screen';
  return m;
}

/** What a pre-v15 save resolved to under v14 (its default was 'Per screen'). */
function op2V14InvertMode(r: Record<string, unknown>): AutoInvertMode {
  const fallback: AutoInvertMode = r.flipOnWords === true ? 'step' : 'screen';
  const m = pick(r.invertMode, AUTO_INVERT_MODES, fallback);
  if (r.flipOnWords === true && m === 'screen') return 'step';
  if (r.flipOnWords === false && m !== 'screen') return 'screen';
  return m;
}

function num(v: unknown, lo: number, hi: number, d: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
}
function hex(v: unknown, d: string): string {
  return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toUpperCase() : d;
}
function bool(v: unknown, d: boolean): boolean {
  return typeof v === 'boolean' ? v : d;
}
function pick<T extends string>(v: unknown, all: readonly T[], d: T): T {
  return typeof v === 'string' && (all as readonly string[]).includes(v) ? (v as T) : d;
}

/** Marks a save from before v16 for op2FixFrozenInk (never stored: ourplaylist2Settings drops it). */
export const OP2_INK_FIX = '__op2InkFix';

/**
 * v16: a 'custom' symbol / corner symbol / fill colour that is one of the pair's two colours (as
 * picked, or as drawn after the intensity controls) follows the text again ('ink'), so it inverts
 * with the text on every step. Only for saves from before v16 (see migrateOp2).
 */
export function op2FixFrozenInk(s: Ourplaylist2Settings): Ourplaylist2Settings {
  const info = op2ColorInfo(s);
  const pair = new Set([info.base.bgDark, info.base.bgLight, info.colors.bgDark, info.colors.bgLight].map((c) => c.toUpperCase()));
  const out = { ...s };
  if (out.symbolColorMode === 'custom' && pair.has(out.symbolColor.toUpperCase())) out.symbolColorMode = 'ink';
  if (out.decoColorMode === 'custom' && pair.has(out.decoColor.toUpperCase())) out.decoColorMode = 'ink';
  if (out.fillColorMode === 'custom' && pair.has(out.fillColor.toUpperCase())) out.fillColorMode = 'ink';
  return out;
}

export function ourplaylist2Settings(style: Pick<LyricStyleConfig, 'ourplaylist2'> | null | undefined): Ourplaylist2Settings {
  const r = migrateOp2((style?.ourplaylist2 && typeof style.ourplaylist2 === 'object' ? style.ourplaylist2 : {}) as Record<string, unknown>);
  const D = OP2_DEFAULTS;
  const isPair = (id: unknown) => OP2_PALETTES.some((p) => p.id === id);
  const rawPalette = typeof r.palette === 'string' ? (isPair(r.palette) ? r.palette : OP2_PALETTE_ALIASES[r.palette] ?? r.palette) : '';
  const palette = rawPalette === 'custom' || OP2_PALETTES.some((p) => p.id === rawPalette) ? rawPalette : D.palette;
  const out: Ourplaylist2Settings = {
    v: OP2_VERSION,
    palette,
    bgDark: hex(r.bgDark, D.bgDark),
    bgLight: hex(r.bgLight, D.bgLight),
    darkSat: num(r.darkSat, OP2_INTENSITY_RANGE.sat[0], OP2_INTENSITY_RANGE.sat[1], D.darkSat),
    darkBright: num(r.darkBright, OP2_INTENSITY_RANGE.bright[0], OP2_INTENSITY_RANGE.bright[1], D.darkBright),
    lightSat: num(r.lightSat, OP2_INTENSITY_RANGE.sat[0], OP2_INTENSITY_RANGE.sat[1], D.lightSat),
    lightBright: num(r.lightBright, OP2_INTENSITY_RANGE.bright[0], OP2_INTENSITY_RANGE.bright[1], D.lightBright),
    hueShift: num(r.hueShift, OP2_INTENSITY_RANGE.hue[0], OP2_INTENSITY_RANGE.hue[1], D.hueShift),
    startDark: bool(r.startDark, D.startDark),
    lineSize: num(r.lineSize, 40, 250, D.lineSize),
    lineCase: pick(r.lineCase, OP2_LINE_CASES, D.lineCase),
    // 2026-12-31 the whole shared list (old library ids keep working: they are shared ids; 'condensed' stays the style's own look)
    lineFont: typeof r.lineFont === 'string' && (r.lineFont === 'condensed' || sharedFont(r.lineFont)) ? (r.lineFont === 'condensed' ? 'condensed' : (sharedFont(r.lineFont)?.id ?? D.lineFont)) : D.lineFont,
    lineSqueeze: num(r.lineSqueeze, 40, 200, D.lineSqueeze),
    wordSpace: num(r.wordSpace, 40, 300, D.wordSpace),
    bigSize: num(r.bigSize, 30, 150, D.bigSize),
    bigSqueeze: num(r.bigSqueeze, 40, 250, D.bigSqueeze),
    bigFont: sanitizeBigFont(r.bigFont, D.bigFont, [OP2_BIG_FONT_SAME]),
    fillOn: bool(r.fillOn, D.fillOn),
    fillMode: pick(r.fillMode, ['syllable', 'smooth'] as const, D.fillMode),
    fillStyle: pick(r.fillStyle, OP_FILL_STYLES, D.fillStyle),
    fillUnfilled: pick(r.fillUnfilled, ['outline', 'dim'] as const, D.fillUnfilled),
    fillColorMode: pick(r.fillColorMode, ['ink', 'custom'] as const, D.fillColorMode),
    fillColor: hex(r.fillColor, D.fillColor),
    bigRule: pick(r.bigRule, OP2_BIG_RULES, D.bigRule),
    bigEvery: Math.round(num(r.bigEvery, 2, 6, D.bigEvery)),
    bigMaxWords: Math.round(num(r.bigMaxWords, 1, 6, D.bigMaxWords)),
    bigCaps: bool(r.bigCaps, D.bigCaps),
    // v22: a save from before has no bigCase: CAPITALS on = 'upper', off = same as the normal lines
    bigCase: r.bigCase === undefined ? (bool(r.bigCaps, D.bigCaps) ? 'upper' : 'lines') : pick(r.bigCase, OP2_BIG_CASES, D.bigCase),
    reveal: pick(r.reveal, ['syllable', 'word'] as const, D.reveal),
    // Auto invert: the mode, unless an older control set only the word-swap switch against it
    // (Effects "Colour swap on words": on = Every step, off = Per screen)
    ...((m: AutoInvertMode) => ({ invertMode: m, flipOnWords: m !== 'screen' }))(op2ResolveInvertMode(r, D.invertMode)),
    beatOffsetMs: Math.round(num(r.beatOffsetMs, -SMART_BEAT_OFFSET_MS, SMART_BEAT_OFFSET_MS, D.beatOffsetMs)),
    beatsPerInvert: SMART_BEATS_PER_INVERT.includes(Math.round(Number(r.beatsPerInvert))) ? Math.round(Number(r.beatsPerInvert)) : D.beatsPerInvert,
    // a beat swap faster than every 1/3 s would strobe (more than 3 inversions + back a second)
    idleFlipSec: ((x) => (x > 0 ? Math.max(OP2_MIN_IDLE_FLIP, x) : 0))(num(r.idleFlipSec, 0, 5, D.idleFlipSec)),
    flicker: num(r.flicker, 0, 100, D.flicker),
    holdSec: num(r.holdSec, 0, 10, D.holdSec),
    symbol: bool(r.symbol, D.symbol),
    symbolShape: sanitizeSymbol(r.symbolShape, D.symbolShape),
    symbolSize: num(r.symbolSize, 30, OP_SYMBOL_MAX_SIZE, D.symbolSize),
    symbolSpin: num(r.symbolSpin, -720, 720, D.symbolSpin),
    symbolPoints: Math.round(num(r.symbolPoints, 4, 12, D.symbolPoints)),
    symbolDistance: num(r.symbolDistance, 30, 150, D.symbolDistance),
    symbolOffsetX: num(r.symbolOffsetX, -45, 45, D.symbolOffsetX),
    symbolWeight: num(r.symbolWeight, 0, 100, D.symbolWeight),
    // a removed outline shape (star outline, heart outline) opens as its kept shape in outline mode
    symbolFill: pick(r.symbolFill, OP_SYMBOL_PAINT_MODES, opSymbolWasOutline(r.symbolShape) ? 'outline' : D.symbolFill),
    symbolFillOpacity: num(r.symbolFillOpacity, 0, 100, D.symbolFillOpacity),
    symbolColorMode: pick(r.symbolColorMode, ['ink', 'custom'] as const, D.symbolColorMode),
    symbolColor: hex(r.symbolColor, D.symbolColor),
    symbolOpacity: num(r.symbolOpacity, 5, 100, D.symbolOpacity),
    symbolRotate: num(r.symbolRotate, -180, 180, D.symbolRotate),
    symbolGlow: num(r.symbolGlow, 0, 100, D.symbolGlow),
    grunge: num(r.grunge, 0, 200, D.grunge),
    grain: num(r.grain, 0, 100, D.grain),
    endFade: bool(r.endFade, D.endFade),
    blackOn: bool(r.blackOn, D.blackOn),
    blackMode: pick(r.blackMode, OP2_STROBE_MODES, D.blackMode),
    blackWhere: pick(r.blackWhere, OP2_BLACK_WHERE, D.blackWhere),
    blackMs: num(r.blackMs, OP2_STROBE_BURST_MIN, OP2_STROBE_BURST_MAX, D.blackMs),
    blackRate: num(r.blackRate, OP2_STROBE_RATE_MIN, OP2_STROBE_RATE_MAX, D.blackRate),
    blackIntensity: num(r.blackIntensity, 0, 100, D.blackIntensity),
    wmText: typeof r.wmText === 'string' ? r.wmText.slice(0, 64) : D.wmText,
    wmShow: bool(r.wmShow, D.wmShow),
    wmEvery: Math.round(num(r.wmEvery, 0, 8, D.wmEvery)),
    wmDashes: bool(r.wmDashes, D.wmDashes),
    wmPlace: pick(r.wmPlace, OP2_WM_PLACES, D.wmPlace),
    wmSize: num(r.wmSize, 40, 250, D.wmSize),
    wmMode: pick(r.wmMode, OP2_WM_MODES, D.wmMode),
    wmStampToo: bool(r.wmStampToo, D.wmStampToo),
    wmBigEvery: Math.round(num(r.wmBigEvery, 1, 4, D.wmBigEvery)),
    normalMaxWords: Math.round(num(r.normalMaxWords, 1, 6, D.normalMaxWords)),
    stretchOn: bool(r.stretchOn, D.stretchOn),
    stretchIntensity: num(r.stretchIntensity, 0, 200, D.stretchIntensity),
    stretchFrames: Math.round(num(r.stretchFrames, 1, 8, D.stretchFrames)),
    stretchBig: bool(r.stretchBig, D.stretchBig),
    seed: Math.round(num(r.seed, 0, 99999, D.seed)),
    mirrorOnSteps: bool(r.mirrorOnSteps, D.mirrorOnSteps),
    scriptOn: bool(r.scriptOn, D.scriptOn),
    scriptColorMode: pick(r.scriptColorMode, ['custom', 'ink'] as const, D.scriptColorMode),
    scriptColor: hex(r.scriptColor, D.scriptColor),
    scriptFollowInvert: bool(r.scriptFollowInvert, D.scriptFollowInvert),
    scriptSize: num(r.scriptSize, 40, 200, D.scriptSize),
    scriptBgOpacity: num(r.scriptBgOpacity, 0, 100, D.scriptBgOpacity),
    scriptRotate: num(r.scriptRotate, -20, 20, D.scriptRotate),
    scriptOffsetX: num(r.scriptOffsetX, -60, 60, D.scriptOffsetX),
    scriptOffsetY: num(r.scriptOffsetY, -60, 60, D.scriptOffsetY),
    scriptLines: pick(r.scriptLines, OP2_SCRIPT_LINES, D.scriptLines),
    scriptWords: pick(r.scriptWords, OP2_SCRIPT_WORDS, D.scriptWords),
    scriptCount: Math.round(num(r.scriptCount, 1, 4, D.scriptCount)),
    wmTarget: pick(r.wmTarget, OP2_WM_TARGETS, D.wmTarget),
    wm1BigEvery: Math.round(num(r.wm1BigEvery, 1, 4, D.wm1BigEvery)),
    wmAnim: pick(r.wmAnim, OP2_WM_ANIMS, D.wmAnim),
    wmAnimMs: Math.round(num(r.wmAnimMs, 80, 1000, D.wmAnimMs)),
    wm2Target: pick(r.wm2Target, OP2_WM_TARGETS, D.wm2Target),
    wm2Every: Math.round(num(r.wm2Every, 1, 8, D.wm2Every)),
    wm2Place: pick(r.wm2Place, OP2_WM2_PLACES, D.wm2Place),
    wm2Size: num(r.wm2Size, 40, 250, D.wm2Size),
    wm2Anim: pick(r.wm2Anim, OP2_WM_ANIMS, D.wm2Anim),
    wm2AnimMs: Math.round(num(r.wm2AnimMs, 80, 1000, D.wm2AnimMs)),
    wmSeed: Math.round(num(r.wmSeed, 0, 99999, D.wmSeed)),
    textShadow: sanitizeTextShadow(r.textShadow),
    starBorder: sanitizeStarBorder(r.starBorder),
    electric: sanitizeElectric(r.electric),
    fire: sanitizeFire(r.fire),
    electricBorder: sanitizeElectricBorder(r.electricBorder),
    fluidGlass: sanitizeFluidGlass(r.fluidGlass),
    lightning: sanitizeLightning(r.lightning),
    metallic: sanitizeMetallic(r.metallic),
    movingLine: sanitizeMovingLine(r.movingLine),
    wordFx: wordFxSettings(r.wordFx),
    sizeAlt: sizeAltSettings(r.sizeAlt),
    invertOff: bool(r.invertOff, D.invertOff),
    ...sanitizeOp2Liquid(r, D),
    ...sanitizeOp2TextFx(r, D),
    ...sanitizeDeco(r, D),
  };
  return r[OP2_INK_FIX] === true ? op2FixFrozenInk(out) : out;
}


/** The intensity settings (all optional: missing = the combo as designed). */
export type Op2Intensity = Partial<Pick<Ourplaylist2Settings, 'darkSat' | 'darkBright' | 'lightSat' | 'lightBright' | 'hueShift'>>;

/** The picked pair's two colours, or the user's own ('custom'), before the intensity controls. */
export function op2BaseColors(s: Pick<Ourplaylist2Settings, 'palette' | 'bgDark' | 'bgLight'>): Op2Colors {
  const p = OP2_PALETTES.find((x) => x.id === s.palette);
  if (p) return { bgDark: p.bgDark, bgLight: p.bgLight };
  return { bgDark: s.bgDark, bgLight: s.bgLight };
}

/**
 * One colour under the intensity controls, in OKLCH: saturation scales the chroma, brightness
 * moves the lightness toward black (< 100) or white (> 100), the hue shift turns the hue.
 */
export function op2AdjustColor(hexIn: string, sat = 100, bright = 100, hue = 0): string {
  if (sat === 100 && bright === 100 && hue === 0) return hexIn.toUpperCase();
  const c = hexToOklch(hexIn);
  const b = (bright - 100) / 100;
  let l = b >= 0 ? c.l + (1 - c.l) * b : c.l * (1 + b);
  const chroma = (c.c * Math.max(0, sat)) / 100;
  const h = c.h + hue;
  // more saturation than fits at this lightness (a bright pastel at the sRGB edge): give it a little
  // depth (up to 0.12 L at 200 %) so the boost still shows, instead of clipping back to the same colour
  if (sat > 100) l = oklchRoomFor(l, chroma, h, 0.12 * Math.min(1, (sat - 100) / 100));
  return oklchToHex({ l, c: chroma, h });
}

export interface Op2ColorInfo {
  /** The two colours the frame uses (after the intensity controls and any contrast nudge). */
  colors: Op2Colors;
  /** The combo's own two colours. */
  base: Op2Colors;
  /** Contrast of the two colours as drawn. */
  contrast: number;
  /** The settings dropped the contrast under OP2_MIN_ADJUSTED_CONTRAST: the colours were nudged apart. */
  clamped: boolean;
  /** Contrast the settings alone would give. */
  rawContrast: number;
}

const isNeutralIntensity = (s: Op2Intensity) =>
  (s.darkSat ?? 100) === 100 && (s.darkBright ?? 100) === 100 && (s.lightSat ?? 100) === 100 && (s.lightBright ?? 100) === 100 && (s.hueShift ?? 0) === 0;

/** Colours for a combo / own colours under the intensity controls, kept readable (>= 3:1). */
export function op2ApplyIntensity(base: Op2Colors, s: Op2Intensity): Omit<Op2ColorInfo, 'base'> {
  if (isNeutralIntensity(s)) {
    const k = op2Contrast(base.bgDark, base.bgLight);
    return { colors: { ...base }, contrast: k, rawContrast: k, clamped: false };
  }
  const hue = s.hueShift ?? 0;
  let dark = op2AdjustColor(base.bgDark, s.darkSat ?? 100, s.darkBright ?? 100, hue);
  let light = op2AdjustColor(base.bgLight, s.lightSat ?? 100, s.lightBright ?? 100, hue);
  const rawContrast = op2Contrast(dark, light);
  let clamped = false;
  if (rawContrast < OP2_MIN_ADJUSTED_CONTRAST || op2Luminance(dark) >= op2Luminance(light)) {
    // nudge the dark one darker and the light one lighter (same hue and chroma) until readable; the
    // dark colour always stays the darker one, so the dark and light screens keep their roles
    clamped = true;
    const d = hexToOklch(dark);
    const l = hexToOklch(light);
    const ok = () => op2Luminance(dark) < op2Luminance(light) && op2Contrast(dark, light) >= OP2_MIN_ADJUSTED_CONTRAST;
    for (let i = 1; i <= 120 && !ok(); i++) {
      const step = 0.01 * i;
      dark = oklchToHex({ ...d, l: d.l - step });
      light = oklchToHex({ ...l, l: l.l + step });
    }
  }
  return { colors: { bgDark: dark, bgLight: light }, contrast: op2Contrast(dark, light), rawContrast, clamped };
}

/** Everything the panel needs to show the colours: as drawn, as designed, and whether they were nudged. */
export function op2ColorInfo(s: Pick<Ourplaylist2Settings, 'palette' | 'bgDark' | 'bgLight'> & Op2Intensity): Op2ColorInfo {
  const base = op2BaseColors(s);
  return { base, ...op2ApplyIntensity(base, s) };
}

/**
 * The two colours the frame uses: the picked pair's, or the user's own ('custom'), under the
 * intensity controls (v11). The only colour source of the renderer, the export and the panel.
 */
export function op2Colors(s: Pick<Ourplaylist2Settings, 'palette' | 'bgDark' | 'bgLight'> & Op2Intensity): Op2Colors {
  return op2ColorInfo(s).colors;
}

// ---- Measured geometry (fractions of the layout unit; the unit is the height on 16:9) -------------

/** Normal line cap height. */
export const OP2_LINE_CAP = 0.099;
/** Big word cap height. */
export const OP2_BIG_CAP = 0.555;
/** Star: outer radius at size 100 % (was 0.0201, a speck; now about the corner sparkles), inner/outer ratio, centre below the frame centre. */
export const OP2_STAR_R = 0.05;
export const OP2_STAR_INNER = 0.6;
export const OP2_STAR_DY = 0.438;
/** Watermark em, its baseline below the line baseline, inset from the line end, start inside the line. */
export const OP2_WM_EM = 0.0306;
export const OP2_WM_DROP = 0.0347;
export const OP2_WM_INSET = 0.008;
export const OP2_WM_INNER = 0.27;
/** Widest a big word may get, share of the frame width. */
export const OP2_MAX_W = 0.9;
/** Widest a normal line may get, share of the frame width (a margin each side, not edge to edge). */
export const OP2_LINE_MAX_W = 0.84;
/** Word gap at "Word spacing 100 %": the font's own space, kept inside this share of the em. */
export const OP2_GAP_MIN_EM = 0.2;
export const OP2_GAP_MAX_EM = 0.3;

/**
 * Gap between two words of a normal line, px. The font's measured space is clamped to a natural
 * 0.2 - 0.3 em (some faces, an uploaded font or a fallback still loading report a space close to
 * a full em, which spread the line out like justified text), then scaled by the Word spacing slider.
 */
export function op2WordGap(measuredSpace: number, px: number, wordSpacePct: number): number {
  const sp = Number.isFinite(measuredSpace) && measuredSpace > 0 ? measuredSpace : px * 0.25;
  const natural = Math.min(px * OP2_GAP_MAX_EM, Math.max(px * OP2_GAP_MIN_EM, sp));
  return natural * (wordSpacePct / 100);
}

/**
 * Radius of the spinning symbol under the text, px: OP2_STAR_R of the layout unit at 100 % (about
 * the corner sparkles' size), scaled by the Size slider (up to 800 %), never more than 45 % of the
 * frame's short side so it always fits.
 */
export function op2StarRadius(W: number, H: number, sizePct: number): number {
  return Math.min(OP2_STAR_R * op2Unit(W, H) * (sizePct / 100), Math.min(W, H) * 0.45);
}
/** End fade length, s. */
export const OP2_END_FADE = 0.45;

/**
 * Layout unit: the frame height on landscape frames (as measured), and 0.75 x the width on narrow
 * ones, so a 9:16 phone frame gets type sized for its width instead of overflowing.
 */
export function op2Unit(width: number, height: number): number {
  return Math.max(1, Math.min(height, width * 0.75));
}

// ---- Plan --------------------------------------------------------------------------------------

export interface Op2Step {
  /** Time this step appears. */
  t: number;
  /** Word index in the line. */
  w: number;
  /** Text of that word shown so far ("Pa", "Papa-", ...). */
  part: string;
}

export interface Op2Line {
  index: number;
  big: boolean;
  /** v16: 0-based count of this big screen among the big screens (-1 on normal lines; Script overlay 'every other'). */
  bigLine?: number;
  words: string[];
  /**
   * Each word's time on screen (for the fill-in). `sungEnd`: when the voice really ends it (the
   * display hold keeps a word up until the next one starts); fill style v2 follows it.
   */
  wordTimes: Array<{ start: number; end: number; sungEnd: number }>;
  /** Words of all earlier lines (counts words across the song). */
  stepBase: number;
  /**
   * Reveal steps (words, syllables and word-finisher steps) of all earlier lines: the corner
   * decorations' "every word" swap counts these, so they swap on every syllable / finisher step too
   * (2026-12-30, the user: "when lyrics are doing syllables or word finishers the our playlist v2
   * symbols actually should be auto invert on those words like for example per- perfect").
   */
  stepCountBase?: number;
  /** v13: big words on all earlier screens (Watermark v2 every-N count). */
  bigWordBase: number;
  steps: Op2Step[];
  start: number;
  /** When the line leaves the screen. */
  end: number;
  /** Time the line is complete (its last step). */
  doneAt: number;
  /** Watermark shown under this line once complete. */
  wm: boolean;
  /** v22: median sung length of the song's words, s (word extend only triggers well above it). */
  wordMedian?: number;
}

export interface Op2Plan {
  lines: Op2Line[];
  /** Colour swap times (sorted). */
  flips: number[];
  /** Black flash start times (sorted). */
  flashes: number[];
  /** v14: reveal step times (sorted): the spinning symbol mirrors on each one ('Mirror symbol on each step'). */
  mirrors: number[];
}

function cleanWords(line: LyricLine): Array<{ text: string; start: number; end: number; sungEnd?: number }> {
  const ws = Array.isArray(line?.words) ? line.words : [];
  const out: Array<{ text: string; start: number; end: number; sungEnd?: number }> = [];
  for (const w of ws) {
    const text = typeof w?.text === 'string' ? w.text.trim() : '';
    if (!text) continue;
    const start = Number.isFinite(w.start) ? w.start : line.start;
    const end = Number.isFinite(w.end) && w.end > start ? w.end : start + 0.3;
    const sung = typeof w.sungEnd === 'number' && Number.isFinite(w.sungEnd) && w.sungEnd > start ? Math.min(end, w.sungEnd) : undefined;
    out.push({ text, start, end, sungEnd: sung });
  }
  if (!out.length && typeof line?.text === 'string' && line.text.trim()) {
    // a line without word timing: spread its words over the line
    const parts = line.text.trim().split(/\s+/);
    const dur = Math.max(0.2, (line.end ?? line.start + parts.length * 0.3) - line.start);
    parts.forEach((p, i) => out.push({ text: p, start: line.start + (dur * i) / parts.length, end: line.start + (dur * (i + 1)) / parts.length }));
  }
  return out;
}

/**
 * Whether screen `i` (the i-th display line drawn, 0-based) with `nWords` words is a big-word line.
 * 'alternate': every `every`-th screen (2 = the default and the reference: strictly normal, big,
 * normal, big... starting with normal), whatever its
 * length (a big line shows one word at a time, so long lines work too; before v3 lines over
 * `maxWords` words were skipped, so with real lyrics big words almost never came).
 * 'short': every line of at most `maxWords` words. 'all' / 'none'.
 */
export function op2IsBig(rule: Op2BigRule, i: number, nWords: number, maxWords: number, every = 2): boolean {
  if (rule === 'none' || nWords < 1) return false;
  if (rule === 'all') return true;
  if (rule === 'short') return nWords <= maxWords;
  const n = Math.max(2, Math.round(every) || 2);
  return i % n === n - 1;
}

/** Shortest syllable step, s: a word sung faster than this per step comes in whole. */
export const OP2_MIN_STEP = 0.09;

/**
 * The steps a word is revealed in (syllables when the word is long enough in time). With the word
 * finisher (`sym`, "While typing") every step but the last carries the mark ("ex-", "extra-",
 * "extraordinary"; `keepMark` keeps it on the finished word too).
 */
export function op2WordSteps(text: string, start: number, end: number, reveal: Op2Reveal, w: number, sym = '', keepMark = false): Op2Step[] {
  const whole = [{ t: start, w, part: keepMark && sym ? text + sym : text }];
  if (reveal === 'word' && !sym) return [{ t: start, w, part: text }];
  const chunks = wordChunks(text);
  if (chunks.length <= 1) return sym ? whole : [{ t: start, w, part: text }];
  // 2026-12-23: a word with no time left (its first step was pushed to / past its sung end by the
  // steps before it) comes in whole. syllableSteps reads end <= start as "no end known" and spread
  // the syllables over ~0.3 s each, so the word finished late and pushed every later word with it
  // (improveSync fixture: a word sung at 0.06 s shown at 0.48 s).
  if (!(end - start >= OP2_MIN_STEP)) return sym ? whole : [{ t: start, w, part: text }];
  // the shared syllable timing (syllableTiming.ts): inside [start, end], OP2_MIN_STEP apart, a word
  // sung too fast for its steps drops the middle ones (or comes in whole)
  const st = syllableSteps(
    chunks.map((c) => c.text),
    start,
    end,
    { minGap: OP2_MIN_STEP, shares: chunks.map((c) => c.share) }
  );
  if (st.idx.length <= 1) return sym ? whole : [{ t: start, w, part: text }];
  const last = chunks.length - 1;
  return st.idx.map((i, k) => ({ t: st.times[k], w, part: i === last ? (keepMark && sym ? chunks[i].text + sym : chunks[i].text) : chunks[i].text + sym }));
}

/** Word finisher as ourplaylist v2 draws it: the symbol after each syllable step, or after each line's last word. */
export interface Op2Finisher {
  mode: 'none' | 'typing' | 'line-end';
  sym: string;
  keepMark: boolean;
}

/** v14: a gap this long (s) between two words of one lyric line cuts it into two lines (a merged verse). */
export const OP2_LINE_GAP_SPLIT = 2;

/** A word that is only punctuation / symbols ("...", "…", "♪"): an instrumental marker. */
export function op2IsMarkerWord(text: string): boolean {
  return !/[\p{L}\p{N}]/u.test(text);
}

/** The words of one lyric line cut at every gap of OP2_LINE_GAP_SPLIT s or more (sung start to previous end). */
export function op2SplitAtGaps<T extends { start: number; end: number; sungEnd?: number }>(words: T[]): T[][] {
  const out: T[][] = [];
  let cur: T[] = [];
  for (const w of words) {
    const prev = cur[cur.length - 1];
    if (prev && w.start - (prev.sungEnd ?? prev.end) >= OP2_LINE_GAP_SPLIT) {
      out.push(cur);
      cur = [];
    }
    cur.push(w);
  }
  if (cur.length) out.push(cur);
  return out;
}

/**
 * v14: how one lyric line of `n` words on screen turn `screen` is shown, and the screen counter after
 * it. Root cause of "stuck in big words for the rest of the song" (2026-12-23): v13 put EVERY word
 * after the 4th of a lyric line on one big screen, and a long line landing on a big turn went big as
 * a whole, with no limit either way. A lyric line holding a whole verse (merged lines, an import
 * without line breaks, 'Add missing words' filling a long stretch) then showed big words one at a
 * time for minutes, and normal lines never came back. Now a long line is cut into screens that keep
 * the normal / BIG alternation: normal screens of at most `maxNormal` words, big screens of at most
 * 2 x `maxNormal` words (a 10-word line is still 4 normal + 6 big), so a normal screen always comes
 * back within 2 x `maxNormal` big words. A long line starts on a normal screen unless its turn is a
 * big one (two normal screens in a row was the 2026-12-22 complaint), and the next line takes the
 * turn after its last screen.
 * 'all' keeps every screen big and 'none' every screen normal (both the user's choice), cut into
 * `maxNormal`-word screens; 'short' lines (<= its max) are big, longer ones alternate from normal.
 */
export function op2SplitLine(
  rule: Op2BigRule,
  screen: number,
  n: number,
  bigMaxWords: number,
  every: number,
  maxNormal: number
): { chunks: Array<{ n: number; big: boolean }>; screen: number } {
  const m = Math.max(1, Math.min(6, Math.round(maxNormal) || 4));
  const turnBig = op2IsBig(rule, screen, n, bigMaxWords, every);
  if (n <= m || (rule === 'short' && turnBig)) return { chunks: [{ n, big: turnBig }], screen };
  const chunks: Array<{ n: number; big: boolean }> = [];
  if (rule === 'all' || rule === 'none') {
    for (let i = 0; i < n; i += m) chunks.push({ n: Math.min(m, n - i), big: rule === 'all' });
    return { chunks, screen };
  }
  let big = rule === 'alternate' && turnBig;
  for (let i = 0; i < n; ) {
    const take = Math.min(big ? 2 * m : m, n - i);
    chunks.push({ n: take, big });
    i += take;
    big = !big;
  }
  if (rule !== 'alternate') return { chunks, screen };
  // the next line takes the turn after the last screen: normal after a big one, big after a normal one
  const k = Math.max(2, Math.round(every) || 2);
  const lastBig = chunks[chunks.length - 1].big;
  const base = Math.floor(screen / k) * k;
  return { chunks, screen: lastBig ? base + k - 1 : base + k - 2 };
}

export function buildOp2Plan(lines: LyricLine[], s: Ourplaylist2Settings, durationSec = 0, fin: Op2Finisher = { mode: 'none', sym: '', keepMark: false }, beats: number[] | null = null, beatOn = true): Op2Plan {
  const src = (Array.isArray(lines) ? lines : []).filter((l) => l && Number.isFinite(l.start)).slice().sort((a, b) => a.start - b.start);
  const out: Op2Line[] = [];
  let normalCount = 0;
  let stepBase = 0;
  let stepCountBase = 0;
  // Big lines alternate per SCREEN (each display line the viewer sees), normal first: normal, BIG,
  // normal, BIG... across the whole song. Before 2026-12-22 they alternated per sung line, so a long
  // line the app cuts into display chunks (6+ words) gave two or three normal screens in a row before
  // a big one (the user: "normal words and normal words then big words"). Lines with no words are
  // never drawn and never take a turn; an instrumental gap does not reset the count.
  let screen = -1;
  let prevStepT = -Infinity;
  let lastStepT = -Infinity;
  let bigWordBase = 0;
  let bigLines = 0;
  const maxNormal = Math.max(1, Math.min(6, Math.round(s.normalMaxWords ?? 6)));
  src.forEach((l) => {
    const words0 = cleanWords(l);
    if (!words0.length) return;
    if (fin.mode === 'line-end' && fin.sym) {
      const lw = words0[words0.length - 1];
      lw.text = (lw.text.replace(/[,.;:]+$/, '') || lw.text) + fin.sym;
    }
    // v14 (2026-12-23, the user: "stuck in big-word mode for the rest of the song"): see op2SplitLine.
    // A lyric line merged across a gap (a whole verse in one line, from an import or 'Add missing
    // words') is cut at its gaps into lines of its own; each one starts on a normal screen.
    const chunks: Array<{ words: typeof words0; big: boolean }> = [];
    for (const all of op2SplitAtGaps(words0)) {
      // a line of only punctuation ("...", "♪") is shown as a normal screen and takes no turn
      const marker = all.every((w) => op2IsMarkerWord(w.text));
      if (marker) {
        chunks.push({ words: all, big: false });
        continue;
      }
      screen++;
      const plan = op2SplitLine(s.bigRule, screen, all.length, s.bigMaxWords, s.bigEvery, maxNormal);
      let at = 0;
      for (const c of plan.chunks) {
        chunks.push({ words: all.slice(at, at + c.n), big: c.big });
        at += c.n;
      }
      screen = plan.screen;
    }
    chunks.forEach((c, ci) => {
      const words = c.words;
      const big = c.big;
      const idx = out.length;
      const steps: Op2Step[] = [];
      const typing = fin.mode === 'typing' && Boolean(fin.sym);
      // syllable steps are timed by the voice (the sung end), not by the display hold that keeps a
      // word up until the next one (a held word would otherwise sit on its first syllable for seconds)
      // 2026-12-23: each word's steps are timed from where its first step can really land (after the
      // step before it, + OP2_MIN_REVEAL_GAP with per-step swaps) to its sung end, so the spacing below
      // never pushes a syllable late past its word (it used to drift into the next word)
      let floorT = Math.max(lastStepT, s.flipOnWords ? prevStepT + OP2_MIN_REVEAL_GAP : Number.NEGATIVE_INFINITY);
      words.forEach((w, k) => {
        const st0 = Math.max(w.start, floorT);
        const ws = op2WordSteps(w.text, st0, Math.max(st0, w.sungEnd ?? w.end), typing ? 'syllable' : s.reveal, k, typing ? fin.sym : '', typing && fin.keepMark);
        steps.push(...ws);
        floorT = Math.max(floorT, ws[ws.length - 1].t + (s.flipOnWords ? OP2_MIN_REVEAL_GAP : 0));
      });
      // reveal steps in word order, never earlier than the step before: a word whose time is out of
      // order never shows up before (or pulls in) the words sung ahead of it
      for (let k = 1; k < steps.length; k++) if (steps[k].t < steps[k - 1].t) steps[k].t = steps[k - 1].t;
      // v14: never before the previous screen's last step either (a line whose words are timed
      // before the line ahead of it would break the time order every lookup relies on)
      for (const st of steps) if (st.t < lastStepT) st.t = lastStepT;
      if (s.flipOnWords) {
        // every reveal step swaps the colours (2026-12-23 fix): steps that land almost together (two
        // words sung at once, a word finisher syllable right on the next word, a line right after
        // the last one) are spread to OP2_MIN_REVEAL_GAP so each one gets its own swap on screen,
        // its text and its colours changing on the same frame
        for (let k = 0; k < steps.length; k++) {
          const floor = (k ? steps[k - 1].t : prevStepT) + OP2_MIN_REVEAL_GAP;
          if (steps[k].t < floor) steps[k].t = floor;
        }
        prevStepT = steps[steps.length - 1].t;
      }
      const lastEnd = ci === chunks.length - 1 ? Math.max(words[words.length - 1].end, l.end ?? 0) : words[words.length - 1].end;
      let wm = false;
      if (!big) {
        normalCount++;
        wm = s.wmEvery > 0 && normalCount % s.wmEvery === 0;
      }
      out.push({
        index: idx,
        big,
        bigLine: big ? bigLines++ : -1,
        words: words.map((w) => w.text),
        wordTimes: words.map((w) => ({ start: w.start, end: w.end, sungEnd: w.sungEnd ?? w.end })),
        stepBase,
        stepCountBase,
        bigWordBase,
        steps,
        start: steps[0].t,
        end: lastEnd + s.holdSec,
        doneAt: steps[steps.length - 1].t,
        wm,
      });
      stepBase += words.length;
      stepCountBase += steps.length;
      if (big) bigWordBase += words.length;
      lastStepT = steps[steps.length - 1].t;
    });
  });
  // a line leaves when the next one starts
  for (let i = 0; i + 1 < out.length; i++) out[i].end = Math.min(out[i].end, out[i + 1].start);
  if (durationSec > 0 && out.length) out[out.length - 1].end = Math.max(out[out.length - 1].end, Math.min(durationSec, out[out.length - 1].end + 60));
  for (const l of out) l.end = Math.max(l.end, l.doneAt + 0.05);
  // v22 word extend: a word extends only when held far longer than the song's typical word
  const wordMedian = op2SongWordMedian(out.flatMap((l) => l.wordTimes));
  for (const l of out) l.wordMedian = wordMedian;

  // colour swaps: every reveal step, and on the beat while a line holds
  const flips: number[] = [];
  let lastAll = -Infinity;
  for (const l of out) {
    const times = s.flipOnWords ? l.steps.map((x) => x.t) : [l.start];
    let last = -Infinity;
    for (let k = 0; k < times.length; k++) {
      const t = times[k];
      // v11: once-per-screen swaps never closer than OP2_MIN_SWAP_GAP (no more than 3 swap-and-back
      // a second). With "Swap colours on every word / syllable" EVERY reveal step swaps: each word,
      // each syllable, each word finisher step ("per-" -> "perfect-" -> "perfection") and each big
      // word (before 2026-12-23 steps under 1/6 s apart were dropped, so the finisher's quick
      // syllable steps changed the text without inverting the colours, symbol and watermark). The
      // steps are already at least OP2_MIN_REVEAL_GAP apart (above).
      if (!s.flipOnWords && (t - last < OP2_MIN_SWAP_GAP || t - lastAll < OP2_MIN_SWAP_GAP)) continue;
      // idle swaps in the gap before this step (not in Smart: no beat swaps while lyrics are sung)
      if (s.idleFlipSec > 0 && s.invertMode !== 'smart' && Number.isFinite(last)) {
        for (let x = last + s.idleFlipSec; x < t - s.idleFlipSec * 0.6; x += s.idleFlipSec) flips.push(x);
      }
      flips.push(t);
      last = t;
      lastAll = t;
    }
    // after the last word: on the beat until the line leaves (not right before the next line's first swap)
    const next = out[l.index + 1];
    const stop = next && next.start <= l.end + 1e-6 ? l.end - s.idleFlipSec * 0.6 : l.end - 0.05;
    if (s.idleFlipSec > 0 && s.invertMode !== 'smart') for (let x = last + s.idleFlipSec; x < stop; x += s.idleFlipSec) {
      flips.push(x);
      lastAll = x;
    }
  }
  // v14 Smart auto invert: on the beat wherever no lyrics are sung (smartInvert.ts)
  if (s.invertMode === 'smart' && beatOn) {
    const windows = sungWindows(out.map((l) => ({ start: l.start, sungEnd: Math.max(l.doneAt, ...l.wordTimes.map((w) => w.sungEnd)) })));
    flips.push(...smartBeatFlips(windows, { beats, durationSec, offsetMs: s.beatOffsetMs, every: s.beatsPerInvert, stepFlips: flips, minGap: OP2_MIN_REVEAL_GAP }));
  }
  flips.sort((a, b) => a - b);
  if (s.invertMode !== 'screen') {
    // per-step inversion (Every step / Smart): the symbol mirrors exactly when the colours invert
    // (v19 'Keep colours steady': the symbol still mirrors on those moments, the colours stay put)
    return { lines: out, flips: s.invertOff ? [] : flips, flashes: op2FlashTimes(out, s.blackWhere), mirrors: flips.slice() };
  }
  // v14: the spinning symbol mirrors once on every reveal step (steps are >= OP2_MIN_REVEAL_GAP apart)
  // (one toggle per step; steps closer than OP2_MIN_REVEAL_GAP - only possible with 'Swap colours on
  // every word / syllable' off, which spaces them - share one toggle, so two never cancel on a frame)
  const all: number[] = [];
  for (const l of out) for (const st of l.steps) all.push(st.t);
  all.sort((a, b) => a - b);
  const mirrors: number[] = [];
  for (const x of all) if (!mirrors.length || x - mirrors[mirrors.length - 1] >= OP2_MIN_REVEAL_GAP - 1e-9) mirrors.push(x);
  return { lines: out, flips: s.invertOff ? [] : flips, flashes: op2FlashTimes(out, s.blackWhere), mirrors };
}

/** When a strobe burst starts: each new line (not the very first), and / or each big word as it lands. 'continuous' has no burst starts. */
export function op2FlashTimes(lines: Op2Line[], where: Op2BlackWhere): number[] {
  const out: number[] = [];
  if (where === 'continuous') return out;
  lines.forEach((l, i) => {
    if ((where === 'lines' || where === 'both') && i > 0) out.push(l.start);
    if ((where === 'big' || where === 'both') && l.big) {
      for (const wt of l.wordTimes) {
        const t = Math.max(l.start, wt.start);
        if (!(where === 'both' && i > 0 && Math.abs(t - l.start) < 1e-6)) out.push(t);
      }
    }
  });
  out.sort((a, b) => a - b);
  return out;
}

/** v11: minimum time between two colour swaps, s (1/6 s = at most 3 swap-and-back a second). */
export const OP2_MIN_SWAP_GAP = 1 / 6;
/** v11: shortest beat-swap interval, s (a swap and its swap back take 2 of them: <= 1.5 Hz). */
export const OP2_MIN_IDLE_FLIP = 1 / 3;
/**
 * Shortest time between two reveal steps when every step swaps the colours, s: one frame at 24 fps
 * (the slowest export), so each step's swap gets a frame of its own at 24 / 30 / 60 fps and two
 * swaps never land on one frame (where they would cancel). 2026-12-23: was 0.09 s (~2.7 frames),
 * which delayed words sung almost together by up to 0.09 s EACH (3-4 quick words: 0.2-0.3 s late);
 * now spacing delays a word by at most one frame per word sung at the same instant.
 */
export const OP2_MIN_REVEAL_GAP = 1 / 24;

/** Share of each strobe cycle that is dark (a square wave: half dark, half light). */
export const OP2_STROBE_DUTY = 0.5;

/** Is the strobe in its dark phase `sinceStart` seconds after it started, at `rate` flashes / s? (continuous time) */
export function op2StrobeDark(sinceStart: number, rate: number): boolean {
  if (!(sinceStart >= 0) || !(rate > 0)) return false;
  const phase = sinceStart * rate;
  // tiny epsilon so a frame landing exactly on a cycle boundary counts as the new (dark) cycle
  const frac = phase - Math.floor(phase + 1e-9);
  return frac < OP2_STROBE_DUTY || frac > 1 - 1e-9;
}

/** The strobe speed actually drawn at `fps`: the setting, within range, never above half the frame rate. */
export function op2StrobeRate(rate: unknown, fps: number = OP2_STROBE_PREVIEW_FPS): number {
  const f = fps > 0 && Number.isFinite(fps) ? fps : OP2_STROBE_PREVIEW_FPS;
  const r = Math.min(OP2_STROBE_RATE_MAX, Math.max(OP2_STROBE_RATE_MIN, Number(rate) || OP2_DEFAULTS.blackRate));
  return Math.min(r, f / 2);
}

/**
 * v16: the strobe on whole frames. Frame `f` after the strobe started (f = 0 is its first frame)
 * falls in cycle `k`; cycle k starts on frame ceil(k * fps / rate), so the flashes keep the exact
 * average speed, and each cycle of `len` frames (>= 2, as rate <= fps / 2) has `on` = ceil(len / 2)
 * frames in its first (dark / inverted) part and len - on >= 1 clear frames after it.
 * Returns the cycle, the frame inside it and the cycle's frame counts; null before the start.
 */
export function op2StrobePhase(sinceStart: number, rate: number, fps: number = OP2_STROBE_PREVIEW_FPS): { k: number; at: number; len: number; on: number; start: number } | null {
  if (!(sinceStart >= -1e-9)) return null;
  const F = fps > 0 && Number.isFinite(fps) ? fps : OP2_STROBE_PREVIEW_FPS;
  const r = op2StrobeRate(rate, F);
  const f = Math.max(0, Math.floor(sinceStart * F + 1e-6));
  const per = F / r;
  const k = Math.floor((f + 1e-9) / per);
  const start = Math.ceil(k * per - 1e-9);
  const next = Math.ceil((k + 1) * per - 1e-9);
  const len = Math.max(2, next - start);
  return { k, at: f - start, len, on: Math.ceil(len / 2), start };
}

/** Dark phase of the frame-exact strobe (op2StrobePhase): the first part of every cycle. */
export function op2StrobeDarkFrame(sinceStart: number, rate: number, fps: number = OP2_STROBE_PREVIEW_FPS): boolean {
  const p = op2StrobePhase(sinceStart, rate, fps);
  return !!p && p.at < p.on;
}

/**
 * Opacity of the dark strobe at `t` (0 = light phase / off). After each trigger (new line, big
 * word) the frame flashes dark/light at `blackRate` flashes per second for `blackMs`; in
 * 'continuous' mode it flashes the whole time lyrics are on screen. The dark phase is
 * `blackIntensity` % black. The preview and the export both draw it through this one function, on
 * whole frames of `fps` (v16; the preview on a 30 fps grid).
 */
export function op2BlackAlpha(
  plan: Op2Plan,
  t: number,
  s: Pick<Ourplaylist2Settings, 'blackOn' | 'blackMs' | 'blackIntensity'> & Partial<Pick<Ourplaylist2Settings, 'blackRate' | 'blackWhere'>>,
  fps: number = OP2_STROBE_PREVIEW_FPS
): number {
  if (!s.blackOn || s.blackIntensity <= 0) return 0;
  const peak = Math.min(1, s.blackIntensity / 100);
  if (s.blackWhere === 'continuous') {
    const first = plan.lines[0];
    if (!first) return 0;
    const last = plan.lines.reduce((m, l) => Math.max(m, l.end), first.end);
    if (t < first.start || t > last) return 0;
    return op2StrobeDarkFrame(t - first.start, s.blackRate ?? OP2_DEFAULTS.blackRate, fps) ? peak : 0;
  }
  if (!plan.flashes.length) return 0;
  const n = op2FlipCount(plan.flashes, t);
  if (n === 0) return 0;
  const since = t - plan.flashes[n - 1];
  if (since < 0 || since >= s.blackMs / 1000) return 0;
  return op2StrobeDarkFrame(since, s.blackRate ?? OP2_DEFAULTS.blackRate, fps) ? peak : 0;
}

/** Number of swaps at or before `t` (binary search). */
export function op2FlipCount(flips: number[], t: number): number {
  let lo = 0;
  let hi = flips.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (flips[m] <= t) lo = m + 1;
    else hi = m;
  }
  return lo;
}

/** True when the background is the light colour at `t`. Before the first swap it is dark (so the first word lands on light). */
export function op2IsLight(plan: Op2Plan, t: number, startDark: boolean): boolean {
  const odd = op2FlipCount(plan.flips, t) % 2 === 1;
  return startDark ? !odd : odd;
}

/** Which of the two colours fills the frame (v10: no mid tone). */
export type Op2Tone = 'dark' | 'light';

/** Background tone at `t` (op2IsLight). A swap-mode strobe flash inverts it (`inverted`). */
export function op2ToneAt(plan: Op2Plan, t: number, startDark: boolean, inverted = false): Op2Tone {
  return op2IsLight(plan, t, startDark) !== inverted ? 'light' : 'dark';
}

/** Background and text colour of a tone: always the two colours of the pair, the text on each the other one. */
export function op2ToneColors(c: Op2Colors, tone: Op2Tone): { bg: string; ink: string } {
  return tone === 'light' ? { bg: c.bgLight, ink: c.bgDark } : { bg: c.bgDark, ink: c.bgLight };
}

/** Is a swap-mode strobe flash inverting the colours at `t`? */
export function op2StrobeSwapped(
  plan: Op2Plan,
  t: number,
  s: Parameters<typeof op2BlackAlpha>[2] & Partial<Pick<Ourplaylist2Settings, 'blackMode'>>,
  fps: number = OP2_STROBE_PREVIEW_FPS
): boolean {
  if (!s.blackOn || (s.blackMode ?? 'swap') !== 'swap') return false;
  // v16: on whole frames (op2StrobePhase), up to 15 / s. In a burst the line's own swap is the
  // first change, so each cycle shows the new colours first and inverts in its second part (at
  // 15 / s and 30 fps: line, inverted, line, inverted...); in 'continuous' the first part inverts.
  // Each inversion is a whole phase or nothing: it is dropped when it would be cut by the end of
  // its burst, or when a screen swap (a reveal step, a beat) lands inside it or on the frame right
  // before / after it, so a step's own swap always shows for at least one frame and is never undone.
  const F = fps > 0 && Number.isFinite(fps) ? fps : OP2_STROBE_PREVIEW_FPS;
  let base: number;
  let stop: number;
  const cont = s.blackWhere === 'continuous';
  if (cont) {
    const first = plan.lines[0];
    if (!first) return false;
    base = first.start;
    stop = plan.lines.reduce((m, l) => Math.max(m, l.end), first.end);
  } else {
    const n = op2FlipCount(plan.flashes, t);
    if (n === 0) return false;
    base = plan.flashes[n - 1];
    // a burst ends at its length, or when the next one starts
    stop = Math.min(plan.flashes[n - 1] + s.blackMs / 1000, plan.flashes[n] ?? Infinity);
  }
  if (t < base || t >= stop) return false;
  const p = op2StrobePhase(t - base, s.blackRate ?? OP2_DEFAULTS.blackRate, F);
  if (!p) return false;
  const invFrom = cont ? 0 : p.on;
  const invTo = cont ? p.on : p.len;
  if (p.at < invFrom || p.at >= invTo) return false;
  const p0 = base + (p.start + invFrom) / F;
  const p1 = base + (p.start + invTo) / F;
  if (p1 > stop + 1e-6) return false;
  const gap = 1 / F;
  const i = op2FlipCount(plan.flips, p0 - gap + 1e-6);
  return !(i < plan.flips.length && plan.flips[i] < p1 + gap - 1e-6);
}

export function op2LineAt(plan: Op2Plan, t: number): Op2Line | null {
  // lines are sorted by start
  let lo = 0;
  let hi = plan.lines.length - 1;
  let best = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (plan.lines[m].start <= t) {
      best = m;
      lo = m + 1;
    } else hi = m - 1;
  }
  if (best < 0) return null;
  const l = plan.lines[best];
  return t < l.end ? l : null;
}

/** Index of the last line that started at or before `t` (-1 before the first): keeps the corner decorations put in gaps. */
export function op2LastLineAt(plan: Op2Plan, t: number): number {
  let lo = 0;
  let hi = plan.lines.length - 1;
  let best = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (plan.lines[m].start <= t) {
      best = m;
      lo = m + 1;
    } else hi = m - 1;
  }
  return best;
}

/** Words sung so far in the whole song at `t` (the "every word" swap count of the corner decorations). */
export function op2WordCount(plan: Op2Plan, t: number): number {
  const i = op2LastLineAt(plan, t);
  if (i < 0) return 0;
  const l = plan.lines[i];
  let n = 0;
  for (const wt of l.wordTimes) if (wt.start <= t) n++;
  return l.stepBase + n;
}

/**
 * Reveal steps shown so far in the whole song at `t`: every word, every syllable step and every
 * word-finisher step (line.steps) up to `t`. A word typed in syllables ("per-" -> "perfect")
 * counts once per step, so the corner decorations swap on each of them.
 */
export function op2StepCount(plan: Op2Plan, t: number): number {
  const i = op2LastLineAt(plan, t);
  if (i < 0) return 0;
  const l = plan.lines[i];
  let n = 0;
  for (const st of l.steps) if (st.t <= t) n++;
  return (l.stepCountBase ?? 0) + n;
}
/**
 * The corner decorations' swap count at `t`: lines so far ('line') or reveal steps so far
 * ('word': every word, syllable step and word-finisher step - "per-" -> "perfect" swaps on both).
 */
export function op2DecoIndex(plan: Op2Plan, t: number, on: 'line' | 'word'): number {
  return on === 'word' ? Math.max(0, op2StepCount(plan, t) - 1) : Math.max(0, op2LastLineAt(plan, t));
}

/** What a line shows at `t`: normal lines the words so far, big lines only the current word. */
export function op2Visible(line: Op2Line, t: number): { text: string; part: string; word: number; complete: boolean } {
  let k = -1;
  for (let i = 0; i < line.steps.length; i++) if (line.steps[i].t <= t) k = i;
  if (k < 0) return { text: '', part: '', word: -1, complete: false };
  const st = line.steps[k];
  const complete = k === line.steps.length - 1;
  if (line.big) return { text: st.part, part: st.part, word: st.w, complete };
  const parts = line.words.slice(0, st.w);
  parts.push(st.part);
  return { text: parts.join(' '), part: st.part, word: st.w, complete };
}

// ---- Motion / texture ----------------------------------------------------------------------------

/**
 * Flicker period, s. Measured on both references at 60 fps: the whole frame (background, text,
 * star) dims for ~1-2 frames, comes back through a half step and holds at full
 * brightness, about 7.7 times a second (dips ~0.13 s apart). v11: slowed to 3 dips a second (the
 * photosensitivity limit for anything that flashes); still off by default, at most 100 %.
 */
export const OP2_DIP_PERIOD = 1 / 3;

function dipHash(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * How far the frame dims at `t` (0 = full colours, 1 = the reference dip, >1 deeper), scaled by
 * the Flicker slider (100 = reference; off by default since v10). Each period: a
 * full dip for 22-34 % of it (jittered per period so it never looks mechanical), a half step for
 * the next 20 %, then full brightness.
 */
export function op2Dip(t: number, amount: number): number {
  if (amount <= 0) return 0;
  const x = Math.max(0, t) / OP2_DIP_PERIOD;
  const n = Math.floor(x);
  const ph = x - n;
  const w = 0.22 + 0.12 * dipHash(n);
  const d = ph < w ? 1 : ph < w + 0.2 ? 0.45 : 0;
  return d * (amount / 100);
}

/**
 * Per-channel brightness factors of a dip: every colour on the frame is dimmed by the same
 * measured reference ratio (OP2_MID_DIM, gold #F3C87A -> khaki #BA9B5F), so background, text and
 * symbols dim together and keep their hue and contrast. Never a new hue (v10).
 */
export function op2DipFactors(dip: number): [number, number, number] {
  const f = Math.max(0.15, 1 - dip * (1 - OP2_MID_DIM));
  return [f, f, f];
}

/** A colour under the dip factors, as #RRGGBB. */
export function op2DipColor(h: string, f: [number, number, number]): string {
  const c = hexRgb01(h);
  return '#' + c.map((x, i) => Math.max(0, Math.min(255, Math.round(x * 255 * f[i]))).toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** Star rotation in radians at `t` (positive = clockwise on screen). */
export function op2StarAngle(t: number, degPerSec: number): number {
  return (t * degPerSec * Math.PI) / 180;
}

/** Star outline (n points), centred on 0,0, first tip straight up, rotated by `angle`. */
export function op2StarPoints(n: number, rOut: number, rIn: number, angle: number): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < n * 2; i++) {
    const r = i % 2 === 0 ? rOut : rIn;
    const a = angle - Math.PI / 2 + (i * Math.PI) / n;
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return pts;
}

/** Star scale during its grow-in at the start of the video (0 -> 1 between 0.1 s and 0.4 s). */
export function op2StarIntro(t: number): number {
  const x = Math.max(0, Math.min(1, (t - 0.1) / 0.3));
  return 1 - (1 - x) * (1 - x);
}

/** Whole-frame fade at the end of the song (1 = full, 0 = black). */
export function op2EndFade(t: number, durationSec: number, on: boolean): number {
  if (!on || !(durationSec > 0)) return 1;
  const left = durationSec - t;
  if (left >= OP2_END_FADE) return 1;
  return Math.max(0, left / OP2_END_FADE);
}

/** Watermark x (left edge) for a line spanning [x0, x1], watermark width `w`. */
export function op2WmX(place: Op2WmPlace, light: boolean, x0: number, x1: number, w: number, inset: number): number {
  const lw = x1 - x0;
  const right = x1 - inset - w;
  const inner = x0 + OP2_WM_INNER * lw;
  if (place === 'right') return right;
  if (place === 'left') return x0 + inset;
  if (place === 'centre') return (x0 + x1) / 2 - w / 2;
  return light ? Math.min(inner, right) : right;
}

/** A box in frame px. */
export interface Op2Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Spots the 'around' watermark picks from (relative to the line's text box). */
export const OP2_WM_SPOTS = ['below-right', 'below-left', 'below-centre', 'above-right', 'above-left', 'beside-right', 'beside-left'] as const;
export type Op2WmSpot = (typeof OP2_WM_SPOTS)[number];

function boxesOverlap(a: Op2Box, b: Op2Box): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}

export interface Op2WmPlacementInput {
  place: Op2WmPlace;
  /** Light frame (the 'jump' mode moves inside the line on light frames). */
  light: boolean;
  lineIndex: number;
  seed: number;
  W: number;
  H: number;
  /** The finished line's measured ink box (ascenders to descenders). */
  text: Op2Box;
  /** Watermark width, ascent and descent, px. */
  w: number;
  ascent: number;
  descent: number;
  /** Gap kept from the text (and from everything in `avoid`). */
  pad: number;
  /** The old under-the-line drop: baseline this far below the line's baseline at least. */
  minBaseline: number;
  /** Inset from the line end (end / jump modes). */
  inset: number;
  /** Other things the watermark must not touch (corner symbols, the spinning star). */
  avoid?: Op2Box[];
}

/**
 * Where the watermark is drawn (left x, alphabetic baseline). It never touches the lyric text: every
 * candidate spot keeps `pad` clear of the measured text box, stays inside the safe margins (3 % of the
 * short side) and off the corner symbols; the first candidate that fits wins. 'around' tries the
 * spots in a seeded order per line, the other modes try their own spot first, then the rest.
 */
export function op2WmPlacement(p: Op2WmPlacementInput): { x: number; y: number; spot: Op2WmSpot | 'under' } {
  const { W, H, text: b, w, ascent, descent, pad } = p;
  const m = 0.03 * Math.min(W, H);
  const below = Math.max(p.minBaseline, b.y1 + pad + ascent);
  const above = b.y0 - pad - descent;
  const midY = (b.y0 + b.y1) / 2 + (ascent - descent) / 2;
  const at = (spot: Op2WmSpot): { x: number; y: number } => {
    switch (spot) {
      case 'below-right':
        return { x: b.x1 - p.inset - w, y: below };
      case 'below-left':
        return { x: b.x0 + p.inset, y: below };
      case 'below-centre':
        return { x: (b.x0 + b.x1) / 2 - w / 2, y: below };
      case 'above-right':
        return { x: b.x1 - p.inset - w, y: above };
      case 'above-left':
        return { x: b.x0 + p.inset, y: above };
      case 'beside-right':
        return { x: b.x1 + pad * 1.5, y: midY };
      case 'beside-left':
        return { x: b.x0 - pad * 1.5 - w, y: midY };
    }
  };
  const boxOf = (x: number, y: number): Op2Box => ({ x0: x, y0: y - ascent, x1: x + w, y1: y + descent });
  const grown = (r: Op2Box, g: number): Op2Box => ({ x0: r.x0 - g, y0: r.y0 - g, x1: r.x1 + g, y1: r.y1 + g });
  const fits = (x: number, y: number) => {
    const r = boxOf(x, y);
    if (r.x0 < m || r.x1 > W - m || r.y0 < m || r.y1 > H - m) return false;
    if (boxesOverlap(r, grown(b, pad * 0.999))) return false;
    for (const a of p.avoid ?? []) if (boxesOverlap(r, grown(a, pad * 0.5))) return false;
    return true;
  };
  let order: Op2WmSpot[];
  if (p.place === 'around') {
    // seeded shuffle per line (Fisher-Yates on op2Hash): same spot in the preview and the export
    order = [...OP2_WM_SPOTS];
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(op2Hash(p.seed, 900 + p.lineIndex, i) * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
  } else {
    const first: Op2WmSpot = p.place === 'left' ? 'below-left' : p.place === 'centre' ? 'below-centre' : 'below-right';
    order = [first, ...OP2_WM_SPOTS.filter((x) => x !== first)];
  }
  if (p.place === 'jump' || p.place === 'right' || p.place === 'left' || p.place === 'centre') {
    // the classic look first: under the line at the mode's x (jump: inside the line on light frames)
    const x = op2WmX(p.place, p.light, b.x0, b.x1, w, p.inset);
    if (fits(x, below)) return { x, y: below, spot: 'under' };
  }
  for (const spot of order) {
    const c = at(spot);
    if (fits(c.x, c.y)) return { ...c, spot };
  }
  // nothing fits (a line filling the frame): under the line, kept on screen, still clear of the text
  const x = Math.max(m, Math.min(W - m - w, (b.x0 + b.x1) / 2 - w / 2));
  return { x, y: Math.min(H - m - descent, below), spot: 'below-centre' };
}

export function op2WmLabel(text: string, dashes: boolean): string {
  const t = text.trim();
  if (!t) return '';
  return dashes ? `- ${t} -` : t;
}

/** Simple seeded hash in [0, 1). */
export function op2Hash(seed: number, a: number, b = 0): number {
  let h = (seed * 374761393 + a * 668265263 + b * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return ((h >>> 0) % 100000) / 100000;
}

// ---- v13: first-word stretch and Watermark v2 (reference 1000033386, 1280x720 @ 30 fps) ------------

/**
 * Measured on reference 1000033386: the first word of each line ("i", frames 133-134 and 354-355)
 * comes in 5.28x as tall and 1.83x as wide as it then sits (bbox 22x391 px vs 12x74 px), scaled
 * about the word's centre and the line's cap middle (the frame centre; fitted anchor y 357-358 of
 * 720), held for exactly 2 frames with no easing, then cut to normal on the 3rd frame. The big
 * screens' first word does the same (CXN at frames 271-272 / 299-300 / 492-493: 2.32x wide, taller
 * than the frame).
 */
export const OP2_STRETCH_REF = { sy: 5.28, sx: 1.83, frames: 2, fps: 30, bigSx: 2.32 } as const;

/** Stretch factors at `t` for a line that started at `start` ([1, 1] = none). */
export function op2StretchAt(
  s: Pick<Ourplaylist2Settings, 'stretchOn' | 'stretchIntensity' | 'stretchFrames'>,
  start: number,
  t: number
): { sx: number; sy: number } {
  const k = s.stretchOn ? Math.max(0, s.stretchIntensity) / 100 : 0;
  const dt = t - start;
  if (k <= 0 || dt < -1e-6 || dt >= s.stretchFrames / OP2_STRETCH_REF.fps - 1e-6) return { sx: 1, sy: 1 };
  return { sx: 1 + (OP2_STRETCH_REF.sx - 1) * k, sy: 1 + (OP2_STRETCH_REF.sy - 1) * k };
}

/**
 * Watermark v2, measured on reference 1000033386 (frames 511-519, "CXNNIBAL" with "@willlyricsss"):
 *  - the handle in a bold grotesk (Arial / Helvetica Bold like), in the TEXT colour, laid over the
 *    big word on a band in the BACKGROUND colour that cuts through the big letters;
 *  - handle cap (ascender) height 65 px = 0.171 of the big word's cap (380 px); x-height 0.74 of it;
 *  - baseline at 0.548 of the big word's cap height down from its top (y 397 in 189-568);
 *  - band from 1.43 caps above the baseline to 0.62 below (y 304-437), ~0.1 cap past the text at
 *    each end (x 209-712 around the handle at 210-700);
 *  - the handle's centre 0.16 of the word's width left of the word's centre (x 455 vs 639);
 *  - shown with the big word's COMPLETE step (not its syllable steps) until the next word.
 */
export const OP2_WM2 = { cap: 0.171, baseline: 0.548, bandUp: 1.43, bandDown: 0.62, padX: 0.1, shift: -0.16 } as const;

/** Is Watermark v2 on big word `globalBigIndex` (0-based count of big words so far)? */
export function op2Wm2On(globalBigIndex: number, every: number): boolean {
  const n = Math.max(1, Math.min(4, Math.round(every) || 1));
  return globalBigIndex % n === n - 1;
}

/** Whether `line`'s current step at `t` is the complete step of the word shown (Watermark v2 timing). */
export function op2WordComplete(line: Op2Line, t: number): boolean {
  let k = -1;
  for (let i = 0; i < line.steps.length; i++) if (line.steps[i].t <= t) k = i;
  if (k < 0) return false;
  const w = line.steps[k].w;
  return k === line.steps.length - 1 || line.steps[k + 1].w !== w;
}

/**
 * Where Watermark v2 sits over a big word of box `word` (x0..x1, cap top..baseline): the handle's
 * left / baseline and the knock-out band, kept inside the frame width.
 */
export function op2Wm2Layout(word: { x0: number; x1: number; top: number; baseline: number }, handleW: number, handleCap: number, W: number) {
  const capH = word.baseline - word.top;
  const cx = (word.x0 + word.x1) / 2 + OP2_WM2.shift * (word.x1 - word.x0);
  const pad = OP2_WM2.padX * handleCap;
  let x = cx - handleW / 2;
  x = Math.max(pad, Math.min(W - pad - handleW, x));
  const y = word.top + OP2_WM2.baseline * capH;
  return { x, y, band: { x0: x - pad, x1: x + handleW + pad, y0: y - OP2_WM2.bandUp * handleCap, y1: y + OP2_WM2.bandDown * handleCap } };
}

// ---- v13: word fill-in from the reveal steps ---------------------------------------------------------

/**
 * How much of big word `w` of `line` is filled at `t` (2026-12-23 fix). The fill follows the word's
 * own reveal steps (its syllable chunks / word finisher steps, the same steps the text and the
 * colour swaps follow), so:
 *  - a word with one step (no chunks: a plain word) is simply full from the moment it shows;
 *  - the filled part only grows: the syllables reached so far ("CXN" -> "CXNNI" -> "CXNNIBAL"),
 *    with 'smooth' sweeping from one step's syllables to the next one's over the step;
 *  - from its last step on (and so at the end of the line) the word is full.
 * `prefix`: the filled leading text (null = the whole word), `next` + `p`: the smooth sweep towards
 * the next step's text. Before 2026-12-23 the fill ran on the word's sung timing instead (opFillSpan):
 * with Fill style v2 a word filled only while sung and went back to unfilled after it, one-syllable
 * words filled whole and then emptied, a word held past its sung end ended the line unfilled, and
 * the fill was out of step with the reveal steps (which the colour-swap spacing can move).
 */
export function op2FillProgress(line: Op2Line, w: number, t: number, mode: 'syllable' | 'smooth' = 'syllable'): { prefix: string | null; next: string | null; p: number } {
  const full = { prefix: null, next: null, p: 1 };
  const word = line.words[w] ?? '';
  const steps = line.steps.filter((x) => x.w === w);
  if (steps.length <= 1) return t >= (steps[0]?.t ?? -Infinity) ? full : { prefix: '', next: null, p: 0 };
  let k = -1;
  for (let i = 0; i < steps.length; i++) if (steps[i].t <= t) k = i;
  if (k < 0) return { prefix: '', next: null, p: 0 };
  if (k === steps.length - 1) return full;
  const common = (part: string) => {
    let i = 0;
    while (i < part.length && i < word.length && part[i] === word[i]) i++;
    return word.slice(0, i);
  };
  const cur = common(steps[k].part);
  if (mode !== 'smooth') return { prefix: cur, next: null, p: 0 };
  const nxt = k + 1 === steps.length - 1 ? word : common(steps[k + 1].part);
  const span = Math.max(1e-3, steps[k + 1].t - steps[k].t);
  return { prefix: cur, next: nxt, p: Math.max(0, Math.min(1, (t - steps[k].t) / span)) };
}

// ---- v14: watermark targets, tidy random spots and entry / exit animations ----------------------

/** Ease-out cubic on [0, 1] (clamped): fast start, soft landing, no overshoot. */
export function op2EaseOut(x: number): number {
  const c = Math.max(0, Math.min(1, x));
  return 1 - (1 - c) ** 3;
}

/**
 * How far a watermark shown over [t0, t1) is "in" at `t` (0 = gone, 1 = fully in). Ease-out cubic
 * over `ms` on the way in, and the same curve mirrored on the way out (it ends exactly at t1); the
 * animation never takes more than half the time it is on screen. 'none' is a cut (the references).
 */
export function op2WmAnimProgress(t: number, t0: number, t1: number, ms: number, anim: Op2WmAnim): number {
  if (!(t >= t0) || !(t < t1)) return 0;
  if (anim === 'none') return 1;
  const d = Math.max(1e-3, Math.min(ms / 1000, (t1 - t0) / 2));
  return Math.min(op2EaseOut((t - t0) / d), op2EaseOut((t1 - t) / d));
}

/** One time a watermark shows: on a finished normal line, or on a finished big word. */
export interface Op2WmInst {
  kind: 'normal' | 'big';
  /** Count of earlier watermarks of the same kind (the shuffle-bag position). */
  slot: number;
  line: number;
  /** Word of the big screen (-1 on a normal line). */
  word: number;
  t0: number;
  t1: number;
}

/** Shows on this target? */
export function op2WmTargets(target: Op2WmTarget, kind: 'normal' | 'big'): boolean {
  return target === 'both' || target === kind;
}

/**
 * Every watermark of the song, in time order, for the watermark style in use: Watermark v1 on every
 * `wmEvery`-th finished normal line and / or every `wm1BigEvery`-th finished big word; Watermark v2
 * on every `wmBigEvery`-th big word and / or every `wm2Every`-th normal line. A big word carries it
 * from its complete step until the next word (or the screen leaves), a normal line from its last
 * step until it leaves. Instrumental marker lines ("...") never carry it and are not counted.
 */
export function op2WmInstances(
  plan: Op2Plan,
  s: Pick<Ourplaylist2Settings, 'wmMode' | 'wmTarget' | 'wm2Target' | 'wmEvery' | 'wm1BigEvery' | 'wmBigEvery' | 'wm2Every'>
): Op2WmInst[] {
  // Watermark v3 is the shared TikTok stamp (tiktokWatermark.ts): none of this style's own
  if (s.wmMode === 'v3') return [];
  const v2 = s.wmMode === 'v2';
  const target = v2 ? s.wm2Target : s.wmTarget;
  const everyN = v2 ? s.wm2Every : s.wmEvery;
  const everyB = v2 ? s.wmBigEvery : s.wm1BigEvery;
  const out: Op2WmInst[] = [];
  let ordinal = 0;
  let nSlot = 0;
  let bSlot = 0;
  for (const line of plan.lines) {
    if (!line.big) {
      if (line.words.every(op2IsMarkerWord)) continue;
      ordinal++;
      if (op2WmTargets(target, 'normal') && everyN > 0 && ordinal % everyN === 0 && line.end > line.doneAt) {
        out.push({ kind: 'normal', slot: nSlot++, line: line.index, word: -1, t0: line.doneAt, t1: line.end });
      }
      continue;
    }
    if (!op2WmTargets(target, 'big')) continue;
    for (let w = 0; w < line.words.length; w++) {
      if (!op2Wm2On(line.bigWordBase + w, everyB)) continue;
      let t0 = NaN;
      let t1 = line.end;
      for (const st of line.steps) {
        if (st.w === w) t0 = st.t;
        else if (st.w > w) {
          t1 = Math.min(t1, st.t);
          break;
        }
      }
      if (Number.isFinite(t0) && t1 > t0) out.push({ kind: 'big', slot: bSlot++, line: line.index, word: w, t0, t1 });
    }
  }
  return out;
}

/** The watermarks of one line (sorted by time). */
export function op2WmInstancesOf(all: Op2WmInst[], lineIndex: number): Op2WmInst[] {
  return all.filter((x) => x.line === lineIndex);
}

const bagMemo = new Map<string, number[]>();

/**
 * Shuffle-bag order of `n` spots for bag `bag` (seeded Fisher-Yates): every spot once per bag, so
 * the spots spread evenly, and a bag never opens on the spot the last one closed on.
 */
export function op2WmBag(seed: number, bag: number, n: number, salt = 0): number[] {
  const key = `${seed}|${bag}|${n}|${salt}`;
  const hit = bagMemo.get(key);
  if (hit) return hit;
  const p = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(op2Hash(seed, 5000 + salt * 7919 + bag, i) * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  if (bag > 0 && n > 1) {
    const prev = op2WmBag(seed, bag - 1, n, salt);
    if (p[0] === prev[n - 1]) [p[0], p[1]] = [p[1], p[0]];
  }
  if (bagMemo.size > 4000) bagMemo.clear();
  bagMemo.set(key, p);
  return p;
}

/** Candidate order for watermark `slot` of `n` spots: its bag's pick first, then the rest of the bag in turn. */
export function op2WmBagOrder(seed: number, slot: number, n: number, salt = 0): number[] {
  if (n <= 0) return [];
  const bag = Math.floor(slot / n);
  const pos = slot % n;
  const p = op2WmBag(seed, bag, n, salt);
  return [...p.slice(pos), ...p.slice(0, pos)];
}

/** A place a watermark can take: the handle's left / baseline and everything it covers (its band on v2). */
export interface Op2WmPos {
  id: string;
  x: number;
  y: number;
  /** What it covers (text box, or the band on Watermark v2). */
  box: Op2Box;
  /** Watermark v2's knock-out band. */
  band?: Op2Box;
  /** Which side it slides in from ('Slide from side'). */
  side: -1 | 0 | 1;
}

export interface Op2WmChooseInput {
  spots: Op2WmPos[];
  /** 'random' = shuffle-bag by slot; otherwise the id of the fixed spot to try first. */
  mode: 'random' | string;
  seed: number;
  slot: number;
  /** Spot the previous watermark of this kind took (never repeated in 'random'). */
  prevId?: string | null;
  W: number;
  H: number;
  /** Safe margin, px. */
  margin: number;
  /** Must stay clear of these (the spinning star, the corner symbols). */
  avoid?: Op2Box[];
  /** Must stay clear of this too (the lyric itself, for Watermark v1) with `pad`. */
  text?: Op2Box | null;
  pad?: number;
  salt?: number;
}

/** Is spot `sp` inside the frame's safe area and clear of what it must avoid? */
export function op2WmSpotFits(sp: Op2WmPos, p: Pick<Op2WmChooseInput, 'W' | 'H' | 'margin' | 'avoid' | 'text' | 'pad'>): boolean {
  const b = sp.box;
  const m = p.margin;
  if (b.x0 < m - 1e-6 || b.x1 > p.W - m + 1e-6 || b.y0 < m - 1e-6 || b.y1 > p.H - m + 1e-6) return false;
  const pad = p.pad ?? 0;
  if (p.text && boxesOverlap(b, { x0: p.text.x0 - pad * 0.999, y0: p.text.y0 - pad * 0.999, x1: p.text.x1 + pad * 0.999, y1: p.text.y1 + pad * 0.999 })) return false;
  for (const a of p.avoid ?? []) if (boxesOverlap(b, a)) return false;
  return true;
}

/**
 * Picks the spot: in 'random' the slot's shuffle-bag pick, else the next one of the bag that fits,
 * never the previous watermark's spot; a fixed mode its own spot first, then the others in order.
 * When nothing fits, the first candidate is moved inside the safe area (never off frame).
 */
export function op2WmChoose(p: Op2WmChooseInput): Op2WmPos & { fitted: boolean } {
  const n = p.spots.length;
  let order: number[];
  if (p.mode === 'random') order = op2WmBagOrder(p.seed, p.slot, n, p.salt ?? 0);
  else {
    const f = Math.max(0, p.spots.findIndex((x) => x.id === p.mode));
    order = [f, ...p.spots.map((_, i) => i).filter((i) => i !== f)];
  }
  const random = p.mode === 'random';
  for (const i of order) {
    const sp = p.spots[i];
    if (random && p.prevId && sp.id === p.prevId && n > 1) continue;
    if (op2WmSpotFits(sp, p)) return { ...sp, fitted: true };
  }
  const first = p.spots[order[0]];
  if (!first) return { id: 'none', x: 0, y: 0, box: { x0: 0, y0: 0, x1: 0, y1: 0 }, side: 0, fitted: false };
  // nothing fits: keep the first candidate on screen
  const b = first.box;
  const dx = Math.max(p.margin - b.x0, Math.min(0, p.W - p.margin - b.x1));
  const dy = Math.max(p.margin - b.y0, Math.min(0, p.H - p.margin - b.y1));
  const mv = (r: Op2Box): Op2Box => ({ x0: r.x0 + dx, x1: r.x1 + dx, y0: r.y0 + dy, y1: r.y1 + dy });
  return { ...first, x: first.x + dx, y: first.y + dy, box: mv(b), band: first.band ? mv(first.band) : undefined, fitted: false };
}

/** Rows of Watermark v2's band through the letters (handle baseline, share of the word's cap from its top). */
export const OP2_WM2_ROWS = { upper: 0.33, middle: OP2_WM2.baseline, lower: 0.8 } as const;
/** Watermark v2 on a normal line: handle cap height, share of the line's cap (the big-word 0.171 would be a speck). */
export const OP2_WM2_NORMAL_CAP = 0.3;

/**
 * Watermark v2's spots over a word / line of box `word` (x0..x1, cap top..baseline): the reference
 * spot ('ref': middle row, 0.16 of the width left of centre) and a 3 x 3 grid: upper / middle / lower
 * band through the letters x left edge / centre / right edge (the band flush with the word's edges).
 * Each band always covers the whole handle; rows move inside the letters when the handle is large.
 */
export function op2Wm2Spots(word: { x0: number; x1: number; top: number; baseline: number }, handleW: number, handleCap: number, W: number, margin = 0): Op2WmPos[] {
  const capH = Math.max(1, word.baseline - word.top);
  const pad = OP2_WM2.padX * handleCap;
  const up = OP2_WM2.bandUp * handleCap;
  const down = OP2_WM2.bandDown * handleCap;
  const lo = word.top + up + 0.03 * capH;
  const hi = word.baseline - down - 0.03 * capH;
  const rowY = (f: number) => (lo > hi ? (word.top + word.baseline) / 2 + (up - down) / 2 : Math.max(lo, Math.min(hi, word.top + f * capH)));
  const cx = (word.x0 + word.x1) / 2;
  const clampX = (x: number) => Math.max(margin + pad, Math.min(W - margin - pad - handleW, x));
  const cols: Array<[string, number, -1 | 0 | 1]> = [
    ['left', word.x0 + pad, -1],
    ['centre', cx - handleW / 2, 0],
    ['right', word.x1 - pad - handleW, 1],
  ];
  const mk = (id: string, x0: number, y: number, side: -1 | 0 | 1): Op2WmPos => {
    const x = clampX(x0);
    const band = { x0: x - pad, x1: x + handleW + pad, y0: y - up, y1: y + down };
    return { id, x, y, box: band, band, side };
  };
  const out: Op2WmPos[] = [mk('ref', cx + OP2_WM2.shift * (word.x1 - word.x0) - handleW / 2, rowY(OP2_WM2_ROWS.middle), -1)];
  for (const [rk, f] of Object.entries(OP2_WM2_ROWS)) for (const [ck, x, side] of cols) out.push(mk(`${rk}-${ck}`, x, rowY(f), side));
  return out;
}

/** Watermark v1 on a big word: em (font size), share of the big word's cap height. */
export const OP2_WM1_BIG_EM = 0.11;
/** Gap between a big word and Watermark v1 above / under it, share of the big word's cap. */
export const OP2_WM1_BIG_GAP = 0.1;

/**
 * Watermark v1's spots around a big word (x0..x1, cap top..baseline, ink bottom `bottom`): under or
 * above it, flush with its left edge, centred, or flush with its right edge. `under` (first) is the
 * Watermark place setting's own x under the word ('jump' moves inside on light screens).
 */
export function op2Wm1BigSpots(
  word: { x0: number; x1: number; top: number; baseline: number; bottom: number },
  w: number,
  ascent: number,
  descent: number,
  place: Op2WmPlace,
  light: boolean
): Op2WmPos[] {
  const cap = Math.max(1, word.baseline - word.top);
  const gap = OP2_WM1_BIG_GAP * cap;
  const below = word.bottom + gap + ascent;
  const above = word.top - gap - descent;
  const cx = (word.x0 + word.x1) / 2;
  const mk = (id: string, x: number, y: number, side: -1 | 0 | 1): Op2WmPos => ({ id, x, y, box: { x0: x, x1: x + w, y0: y - ascent, y1: y + descent }, side });
  const underX = place === 'around' ? cx - w / 2 : op2WmX(place, light, word.x0, word.x1, w, 0);
  return [
    mk('under', underX, below, underX + w / 2 < cx - 1 ? -1 : underX + w / 2 > cx + 1 ? 1 : 0),
    mk('below-left', word.x0, below, -1),
    mk('below-centre', cx - w / 2, below, 0),
    mk('below-right', word.x1 - w, below, 1),
    mk('above-left', word.x0, above, -1),
    mk('above-centre', cx - w / 2, above, 0),
    mk('above-right', word.x1 - w, above, 1),
  ];
}

/**
 * Watermark v1's random spots around a finished normal line (the 'Random spots' place): under or
 * above it at its left edge / centre / right edge, or beside it, kept `pad` clear of the line.
 */
export function op2Wm1NormalSpots(text: Op2Box, w: number, ascent: number, descent: number, pad: number, minBaseline: number): Op2WmPos[] {
  const below = Math.max(minBaseline, text.y1 + pad + ascent);
  const above = text.y0 - pad - descent;
  const midY = (text.y0 + text.y1) / 2 + (ascent - descent) / 2;
  const cx = (text.x0 + text.x1) / 2;
  const mk = (id: string, x: number, y: number, side: -1 | 0 | 1): Op2WmPos => ({ id, x, y, box: { x0: x, x1: x + w, y0: y - ascent, y1: y + descent }, side });
  return [
    mk('below-left', text.x0, below, -1),
    mk('below-centre', cx - w / 2, below, 0),
    mk('below-right', text.x1 - w, below, 1),
    mk('above-left', text.x0, above, -1),
    mk('above-centre', cx - w / 2, above, 0),
    mk('above-right', text.x1 - w, above, 1),
    mk('beside-right', text.x1 + pad * 1.5, midY, 1),
    mk('beside-left', text.x0 - pad * 1.5 - w, midY, -1),
  ];
}

/** Count of reveal steps up to `t` (the symbol's mirror count). */
export function op2MirrorCount(plan: Op2Plan, t: number): number {
  return op2FlipCount(plan.mirrors ?? [], t);
}

/** Is the spinning symbol mirrored at `t` (an odd number of reveal steps so far, 'Mirror symbol on each step')? */
export function op2Mirrored(plan: Op2Plan, t: number, on: boolean): boolean {
  return on && op2MirrorCount(plan, t) % 2 === 1;
}

/**
 * When the symbols (the spinning star and the corner symbols) mirror, 'Mirror symbols on each
 * step': every reveal step (word, syllable, word-finisher step, big word, stretch frame) and, in
 * Every step / Smart, every colour invert (Smart's beat inverts in the gaps too). Empty when off.
 */
export function op2SymbolFlipTimes(plan: Op2Plan, on: boolean): readonly number[] {
  return on ? plan.mirrors ?? [] : [];
}

/** The spinning star's pose at `t` after the step flips in `times` (screen angle + flip count). */
export function op2StarPose(times: readonly number[], t: number, s: Pick<Ourplaylist2Settings, 'symbolSpin' | 'symbolRotate' | 'symbolShape' | 'symbolPoints'>): OpFlipPose {
  const phi0 = (x: number) => op2StarAngle(x, s.symbolSpin) + (s.symbolRotate * Math.PI) / 180;
  return opFlipPose(times, t, phi0, s.symbolShape, s.symbolPoints);
}

// ---- v16 Script overlay (big words) -----------------------------------------------------------------

/** Does word `w` (0-based) of big screen `bigLine` (0-based among big screens) with `n` words get the script? */
export function op2ScriptShows(s: Pick<Ourplaylist2Settings, 'scriptOn' | 'scriptLines' | 'scriptWords' | 'scriptCount'>, bigLine: number, w: number, n: number): boolean {
  if (!s.scriptOn || s.scriptLines === 'none' || bigLine < 0 || w < 0 || w >= n) return false;
  if (s.scriptLines === 'alternate' && bigLine % 2 === 1) return false;
  const c = Math.max(1, Math.min(4, Math.round(s.scriptCount) || 1));
  if (s.scriptWords === 'first') return w < c;
  if (s.scriptWords === 'last') return w >= n - c;
  return true;
}

/** RGB inverse of a #RRGGBB colour. */
export function op2InvertHex(h: string): string {
  const v = parseInt(h.slice(1), 16);
  return '#' + (0xffffff - v).toString(16).padStart(6, '0').toUpperCase();
}

/**
 * The script colour at a moment: the text colour ('ink', inverts with every step), or the own colour,
 * which stays put unless 'Follow invert' is on (then its RGB inverse on the inverted screens:
 * `inverted` = an odd number of swaps so far, strobe included).
 */
export function op2ScriptColor(s: Pick<Ourplaylist2Settings, 'scriptColorMode' | 'scriptColor' | 'scriptFollowInvert'>, ink: string, inverted: boolean): string {
  if (s.scriptColorMode === 'ink') return ink;
  return s.scriptFollowInvert && inverted ? op2InvertHex(s.scriptColor) : s.scriptColor;
}
