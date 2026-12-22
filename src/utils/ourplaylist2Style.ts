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
 * Everything here is a pure function of the lyrics + time, so the preview and the export match.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { wordChunks } from './wordChunks';
import { OP_SYMBOL_PAINT_MODES, opSymbolWasOutline, sanitizeSymbol, type OpSymbolPaintMode } from './opSymbols';
import { hexDeltaE } from './colorDedupe';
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
 * v10 (2026-12-22, the user: "I want these colors and there should only be 2 colors inverting"):
 * 31 two-colour pairs. First the user's reference cards, colours exact (Ink Navy #1B2A3D /
 * Parchment Cream #EDE3C8 / Burgundy Leather #5C1F2E; Wine Red #7A1F3D / Blush Pink #F2D9DE /
 * Dusty Rose #C97B8B / Charcoal Plum #2B1B26; Blush Pink #DCB1C2 / Midnight Navy #201B31 / Carbon
 * #07060B), every readable dark + light pairing they give (Ink Navy + Burgundy is 1.2:1, left out).
 * Then the dark + light of each v9 combo of the swatch sheet, hex values unchanged, without the
 * look-alikes (Pine / Parchment ~ Forest / Bone, Plum / Pale Mauve ~ Charcoal Plum / Blush).
 * Every pair is >= 4.5:1 (WCAG) and no two look alike: checked by tests. Default: Ink Navy /
 * Parchment Cream.
 */
export const OP2_PALETTES: Op2Palette[] = [
  op2Pair('ink-parchment', 'Ink Navy / Parchment Cream', '#1B2A3D', '#EDE3C8'),
  op2Pair('burgundy-parchment', 'Burgundy Leather / Parchment Cream', '#5C1F2E', '#EDE3C8'),
  op2Pair('wine-blush', 'Wine Red / Blush Pink', '#7A1F3D', '#F2D9DE'),
  op2Pair('plum-dusty-rose', 'Charcoal Plum / Dusty Rose', '#2B1B26', '#C97B8B'),
  op2Pair('plum-blush', 'Charcoal Plum / Blush Pink', '#2B1B26', '#F2D9DE'),
  op2Pair('midnight-blush', 'Midnight Navy / Blush Pink', '#201B31', '#DCB1C2'),
  op2Pair('carbon-blush', 'Carbon / Blush Pink', '#07060B', '#DCB1C2'),
  op2Pair('forest-bone', 'Forest / Bone', '#1F2E25', '#E8E4D3'),
  op2Pair('espresso-latte', 'Espresso / Latte', '#2B1D16', '#E9D8C2'),
  op2Pair('slate-ivory', 'Slate / Ivory', '#232B35', '#EFEBE0'),
  op2Pair('olive-bone', 'Olive / Bone', '#2C2A18', '#ECE4CF'),
  op2Pair('oxblood-sand', 'Oxblood / Sand', '#3B1014', '#E6D5B8'),
  op2Pair('charcoal-oat', 'Charcoal / Oat', '#262523', '#E4DCCB'),
  op2Pair('teal-seafoam', 'Deep Teal / Seafoam Cream', '#13282B', '#DCE5DA'),
  op2Pair('navy-blush', 'Navy / Blush', '#1C2230', '#EBD4CF'),
  op2Pair('aubergine-champagne', 'Aubergine / Champagne', '#2A1830', '#EDE0C8'),
  op2Pair('ink-powder', 'Ink / Powder', '#151C28', '#D9E0E6'),
  op2Pair('smoke-lavender', 'Smoke / Lavender Grey', '#231F29', '#DDD6E3'),
  op2Pair('hunter-butter', 'Hunter / Butter', '#1B2A1F', '#EFE3BF'),
  op2Pair('petrol-fog', 'Petrol / Fog', '#142A33', '#DCE3E3'),
  op2Pair('teal-sand', 'Deep Teal / Sand', '#102A2E', '#EBD8C6'),
  op2Pair('navy-sage', 'Navy / Sage', '#1A2333', '#D7DECB'),
  op2Pair('espresso-rose', 'Espresso / Rose', '#2A1C18', '#EBD2D0'),
  op2Pair('carbon-bone', 'Carbon / Bone', '#0E0D0F', '#E8E0D0'),
  op2Pair('midnight-champagne', 'Midnight / Champagne', '#161A2B', '#EDE2C9'),
  op2Pair('spruce-lilac', 'Spruce / Lilac Grey', '#1E2B2A', '#DCD3E0'),
  op2Pair('indigo-oat', 'Indigo / Oat', '#1D1F3A', '#E9DFCF'),
  op2Pair('mahogany-champagne', 'Mahogany / Champagne', '#3A1A14', '#EADFC6'),
  op2Pair('oliveblack-blush', 'Olive Black / Blush', '#242618', '#EED6CF'),
  op2Pair('cocoa-mist', 'Cocoa / Mist Blue', '#2E1E19', '#D8DEE3'),
  op2Pair('burgundy-sage', 'Burgundy / Sage', '#4A1A24', '#D9DFCC'),
];

/**
 * Removed palette ids and the pair that replaces each (v10): every earlier id (the v9 trios, the v8
 * tonal trios, the v7 light combos and the combos before them) goes straight to one pair, the
 * nearest by the dark and light colours (CIEDE2000), so a saved project keeps roughly its look.
 */
export const OP2_PALETTE_ALIASES: Readonly<Record<string, string>> = {'navy-gold': 'midnight-champagne', 'charcoal-mist': 'ink-powder', 'espresso-cream': 'espresso-latte', 'forest-sage': 'teal-seafoam', 'burgundy-blush': 'plum-blush', 'ink-ice': 'ink-powder', 'plum-lilac': 'plum-blush', 'abyss-seafoam': 'teal-seafoam', 'olive-butter': 'hunter-butter', 'graphite-bone': 'carbon-bone', 'midnight-periwinkle': 'smoke-lavender', 'cocoa-peach': 'espresso-latte', 'oxblood-bone': 'oxblood-sand', 'pine-cream': 'forest-bone', 'slate-blush': 'navy-blush', 'black-lilac': 'smoke-lavender', 'navy-powder': 'ink-powder', 'wine-rose': 'plum-blush', 'moss-wheat': 'hunter-butter', 'smoke-quartz': 'plum-blush', 'teal-coral': 'teal-sand', 'hunter-lilac': 'spruce-lilac', 'espresso-sky': 'cocoa-mist', 'ink-bone': 'midnight-champagne', 'eggplant-mauve': 'plum-blush', 'forest-gold': 'hunter-butter', 'charcoal-sand': 'charcoal-oat', 'midnight-rose': 'navy-blush', 'plum-butter': 'aubergine-champagne', 'bark-mint': 'burgundy-sage', 'navy-coral': 'navy-blush', 'olive-lilac': 'spruce-lilac', 'graphite-sage': 'teal-seafoam', 'burgundy-butter': 'burgundy-parchment', 'umber-apricot': 'espresso-latte', 'ink-pistachio': 'navy-sage', 'black-gold': 'hunter-butter', 'pine-peach': 'teal-sand', 'wine-sky': 'cocoa-mist', 'indigo-peach': 'indigo-oat', 'smoke-mint': 'navy-sage', 'rust-mist': 'cocoa-mist', 'aubergine-sage': 'burgundy-sage', 'forest-blush': 'oliveblack-blush', 'navy-bone': 'indigo-oat', 'olive-blush': 'oliveblack-blush', 'navy-mint': 'navy-sage', 'espresso-pistachio': 'mahogany-champagne', 'black-coral': 'carbon-blush', 'plum-ice': 'ink-powder', 'teal-butter': 'hunter-butter', 'olive-sky': 'cocoa-mist', 'purple': 'smoke-lavender', 'red': 'plum-blush', 'blue': 'ink-powder', 'green': 'teal-seafoam', 'pink': 'plum-blush', 'orange': 'oxblood-sand', 'teal': 'teal-seafoam', 'yellow': 'hunter-butter', 'mono': 'carbon-bone', 'lilac': 'plum-blush', 'mono-white': 'ink-powder', 'cream': 'espresso-latte', 'cherry': 'plum-blush', 'lime': 'navy-sage', 'cyan': 'ink-powder', 'sky': 'ink-powder', 'coral': 'espresso-latte', 'violet': 'smoke-lavender', 'mint': 'navy-sage', 'peach': 'indigo-oat', 'rose': 'plum-blush', 'acid': 'navy-sage', 'indigo': 'ink-powder', 'bubblegum': 'plum-blush', 'wine': 'plum-blush', 'lavender': 'plum-blush', 'forest': 'teal-seafoam', 'denim': 'ink-powder', 'citrus': 'hunter-butter', 'grape': 'smoke-lavender', 'seafoam': 'navy-sage', 'flame': 'plum-blush', 'gold': 'hunter-butter', 'crimson': 'plum-blush', 'hot-pink': 'plum-blush', 'ice-navy': 'ink-powder', 'cyan-navy': 'ink-powder', 'grey-black': 'ink-powder', 'white-grey': 'carbon-bone', 'rose-wine': 'plum-blush', 'rose-dusty-rose': 'plum-blush', 'coral-rust': 'espresso-latte', 'coral-terracotta': 'plum-blush', 'peach-terracotta': 'oxblood-sand', 'peach-brown': 'espresso-latte', 'sand-brown': 'espresso-latte', 'sand-caramel': 'espresso-latte', 'butter-olive': 'hunter-butter', 'lemon-moss': 'hunter-butter', 'lemon-olive': 'forest-bone', 'pistachio-sage': 'teal-seafoam', 'mint-forest': 'teal-seafoam', 'mint-sage': 'teal-seafoam', 'seafoam-teal': 'teal-seafoam', 'aqua-teal': 'teal-seafoam', 'aqua-deep-sea': 'teal-seafoam', 'ice-deep-sea': 'ink-powder', 'ice-dusty-blue': 'petrol-fog', 'powder-denim': 'ink-powder', 'lavender-dusty-violet': 'smoke-lavender', 'lavender-indigo': 'plum-blush', 'lilac-mauve': 'plum-blush', 'orchid-plum': 'plum-blush', 'rose-navy': 'navy-blush', 'blush-black': 'navy-blush', 'coral-black': 'carbon-blush', 'coral-navy': 'indigo-oat', 'sand-black': 'espresso-latte', 'sand-navy': 'midnight-champagne', 'butter-navy': 'midnight-champagne', 'butter-black': 'hunter-butter', 'pistachio-black': 'navy-sage', 'pistachio-navy': 'navy-sage', 'mint-black': 'burgundy-sage', 'mint-navy': 'navy-sage', 'seafoam-navy': 'navy-sage', 'seafoam-black': 'navy-sage', 'sky-black': 'ink-powder', 'periwinkle-black': 'smoke-lavender', 'lilac-black': 'smoke-lavender', 'rose-sky': 'indigo-oat', 'peach-lavender': 'indigo-oat', 'lemon-sky': 'indigo-oat', 'mint-blush': 'oxblood-sand', 'periwinkle-butter': 'spruce-lilac', 'wine-dusty-rose': 'wine-blush', 'plum-mauve': 'plum-blush', 'aubergine-mauve': 'aubergine-champagne', 'pine-parchment': 'forest-bone', 'smoke-heather': 'smoke-lavender', 'petrol-pewter': 'petrol-fog', 'teal-brick': 'teal-sand', 'navy-lichen': 'navy-sage', 'espresso-mauve': 'espresso-rose', 'carbon-bone-oxblood': 'carbon-bone', 'moss-blush': 'oliveblack-blush'};

/**
 * Every combo the style ever had (v1-v9), keyed by its 'DARK/LIGHT' backgrounds, and the v10 pair
 * it now is. Editing any colour of a combo saved it as 'custom' with that combo's backgrounds, so a
 * 'custom' save that still matches one is an old combo, not the user's own colours: it moves to the
 * pair too (v10 migration).
 */
export const OP2_LEGACY_PAIRS: Readonly<Record<string, string>> = {'#00001E/#74429C': 'smoke-lavender', '#120003/#B0202E': 'plum-blush', '#000A1C/#2F5FC4': 'ink-powder', '#001408/#2F9A55': 'teal-seafoam', '#1A0014/#C2479A': 'plum-blush', '#170800/#D06A1E': 'oxblood-sand', '#001416/#1E8C8C': 'teal-seafoam', '#0E0C00/#C9A818': 'hunter-butter', '#050505/#7A7A7A': 'carbon-bone', '#1C0010/#9B7BD0': 'plum-blush', '#0B0B0D/#D7263D': 'plum-blush', '#0A0A0A/#E9E9E9': 'ink-powder', '#1A120B/#E8D9B5': 'espresso-latte', '#2A0008/#F1E3C8': 'plum-blush', '#0C0008/#FF3EA5': 'plum-blush', '#070A00/#B6F500': 'navy-sage', '#00081A/#22D3EE': 'ink-powder', '#0B0800/#E5B53A': 'hunter-butter', '#02081C/#8EC5FF': 'ink-powder', '#1E0306/#FF7A5C': 'espresso-latte', '#08000F/#8B3DFF': 'smoke-lavender', '#00140C/#7EE8B5': 'navy-sage', '#1A0D06/#FFB38A': 'indigo-oat', '#22030C/#F4A6B8': 'plum-blush', '#1A0033/#D4FF3A': 'navy-sage', '#05031A/#4B3BFF': 'ink-powder', '#00191A/#FF9AD5': 'plum-blush', '#12020A/#7A1035': 'plum-blush', '#0B0820/#C9B8FF': 'plum-blush', '#F1E9D2/#1F4D2E': 'teal-seafoam', '#0A1222/#3E5C8A': 'ink-powder', '#04102A/#FFE14D': 'hunter-butter', '#160626/#6A2C91': 'smoke-lavender', '#1A0618/#A8E6CF': 'navy-sage', '#030A1F/#FF3D2E': 'plum-blush', '#A4C1E0/#D9EAFC': 'ink-powder', '#37D2F2/#CCF8FA': 'ink-powder', '#BDBDBD/#E6E6E6': 'ink-powder', '#6E6E6E/#F7F7F7': 'carbon-bone', '#F4B2C5/#FFE5ED': 'plum-blush', '#926673/#FFE5ED': 'plum-blush', '#FFB6A4/#FFD7CC': 'espresso-latte', '#965447/#FFCBBD': 'plum-blush', '#905A32/#FFF2E9': 'oxblood-sand', '#FFC283/#FFDDBC': 'espresso-latte', '#BAA88B/#FCF4E6': 'espresso-latte', '#846324/#FAD9A2': 'espresso-latte', '#E6D17A/#F0E5B8': 'hunter-butter', '#726B26/#F7F6E7': 'hunter-butter', '#ABAE8E/#EFF1D7': 'forest-bone', '#5A7337/#CFE9B0': 'teal-seafoam', '#B0E299/#D3EEC7': 'teal-seafoam', '#3D784F/#ECF9EF': 'teal-seafoam', '#90B4A5/#D9F7EA': 'teal-seafoam', '#0A796F/#B8F2E9': 'teal-seafoam', '#6CE7ED/#E6FAFA': 'teal-seafoam', '#8AB3BA/#9DEDFA': 'ink-powder', '#0B758A/#E7F9FE': 'petrol-fog', '#456A9C/#BCE1FF': 'ink-powder', '#67609A/#EDEBFF': 'smoke-lavender', '#A9A7C6/#E2DFFF': 'plum-blush', '#84698B/#F6CDFF': 'plum-blush', '#CDAACB/#FCCCF9': 'plum-blush', '#C4A0A9/#FFE5ED': 'navy-blush', '#F7B3AE/#FFF0EF': 'navy-blush', '#C5A296/#FFCDB6': 'carbon-blush', '#FFBB91/#FFE8DB': 'indigo-oat', '#FEC57E/#FEF3E7': 'espresso-latte', '#BDA78C/#FFD6A4': 'midnight-champagne', '#D7C88B/#F9F5E6': 'midnight-champagne', '#B3AB8B/#EEDFA2': 'hunter-butter', '#C7DC88/#EBF2D9': 'navy-sage', '#B2BE93/#D7E6AB': 'navy-sage', '#9AB399/#BFEDBD': 'burgundy-sage', '#A1D7AE/#ECF9EF': 'navy-sage', '#92C4B0/#A9F0D4': 'navy-sage', '#8ED9C5/#D7F7ED': 'navy-sage', '#8EC0D4/#D6F4FF': 'ink-powder', '#AAB6DF/#CBDCFF': 'smoke-lavender', '#D9B9EE/#F6E8FF': 'smoke-lavender', '#8EC5EC/#FFE5ED': 'indigo-oat', '#C2B4EC/#FFF2E9': 'indigo-oat', '#83C9E4/#F2F0D6': 'indigo-oat', '#EDAAA5/#CDF0CC': 'oxblood-sand', '#C9BF83/#D3D9FF': 'spruce-lilac', '#0A1223/#F3C87A': 'midnight-champagne', '#1E2229/#D7E0EA': 'ink-powder', '#21150D/#F6E7C3': 'espresso-latte', '#092012/#C8DBBE': 'teal-seafoam', '#380811/#F4D1D0': 'plum-blush', '#03111E/#CEEFF5': 'ink-powder', '#250D27/#DDCDEB': 'plum-blush', '#011A1C/#BAE6D7': 'teal-seafoam', '#1E1E06/#F5E9B0': 'hunter-butter', '#1B1A18/#EAE4D7': 'carbon-bone', '#0D102E/#C5CAF5': 'smoke-lavender', '#2A140A/#FAD2B4': 'espresso-latte', '#300808/#EADCC9': 'oxblood-sand', '#031B13/#F1EBD5': 'forest-bone', '#250F23/#EFDFC4': 'aubergine-champagne', '#1B2025/#F5D6D2': 'navy-blush', '#0B0B0B/#E2D9F5': 'smoke-lavender', '#051638/#BAD8F4': 'ink-powder', '#011F26/#CEDEE1': 'petrol-fog', '#300015/#F6C0D1': 'plum-blush', '#1A2309/#ECDDB5': 'hunter-butter', '#211A23/#EBD3DD': 'plum-blush', '#011D1F/#F4BBAC': 'teal-sand', '#061E0D/#E0D1EC': 'spruce-lilac', '#012020/#EBD8BA': 'teal-sand', '#211209/#BFD9E8': 'cocoa-mist', '#0D1226/#E9E0CF': 'midnight-champagne', '#240C1D/#DDC1D3': 'plum-blush', '#06152F/#C4D8BF': 'navy-sage', '#062111/#ECC980': 'hunter-butter', '#1B1D20/#EBD3B4': 'charcoal-oat', '#090F27/#ECC5CD': 'navy-blush', '#250D27/#F2E9BB': 'aubergine-champagne', '#27190E/#CCEAD8': 'burgundy-sage', '#05122E/#F6BBA6': 'navy-blush', '#1F210D/#D9CFE7': 'spruce-lilac', '#1B1E1B/#CFD9C0': 'teal-seafoam', '#3C0816/#F3EDC7': 'burgundy-parchment', '#251807/#FCDBB7': 'espresso-latte', '#031222/#DDE7BB': 'navy-sage', '#090909/#EACE8C': 'hunter-butter', '#051D16/#F8D2B9': 'teal-sand', '#320819/#CBE2EE': 'cocoa-mist', '#110E39/#F4D4BA': 'indigo-oat', '#222027/#CDE9DB': 'navy-sage', '#26160E/#EDCAD1': 'espresso-rose', '#3A1406/#D6E0E7': 'cocoa-mist', '#250F23/#CCDEC8': 'burgundy-sage', '#071E10/#F1D2CF': 'oliveblack-blush', '#061431/#E9E4DA': 'indigo-oat', '#1F210A/#F8D5CF': 'oliveblack-blush', '#061431/#CAEFDD': 'navy-sage', '#23140A/#DCE8BB': 'mahogany-champagne', '#0B0B0B/#F6B5A4': 'carbon-blush', '#250D27/#D9E6F5': 'ink-powder', '#012021/#F2EAB8': 'hunter-butter', '#1F210A/#C7E3F1': 'cocoa-mist', '#1B2A3D/#EDE3C8': 'ink-parchment', '#5C1F2E/#EDE3C8': 'burgundy-parchment', '#2B1B26/#F2D9DE': 'plum-blush', '#7A1F3D/#F2D9DE': 'wine-blush', '#07060B/#DCB1C2': 'carbon-blush', '#1F2E25/#E8E4D3': 'forest-bone', '#2B1D16/#E9D8C2': 'espresso-latte', '#232B35/#EFEBE0': 'slate-ivory', '#2C2A18/#ECE4CF': 'olive-bone', '#2D1A2B/#E6D3DC': 'plum-blush', '#3B1014/#E6D5B8': 'oxblood-sand', '#262523/#E4DCCB': 'charcoal-oat', '#13282B/#DCE5DA': 'teal-seafoam', '#1C2230/#EBD4CF': 'navy-blush', '#2A1830/#EDE0C8': 'aubergine-champagne', '#18291F/#EEE6CF': 'forest-bone', '#151C28/#D9E0E6': 'ink-powder', '#231F29/#DDD6E3': 'smoke-lavender', '#1B2A1F/#EFE3BF': 'hunter-butter', '#142A33/#DCE3E3': 'petrol-fog', '#102A2E/#EBD8C6': 'teal-sand', '#1A2333/#D7DECB': 'navy-sage', '#2A1C18/#EBD2D0': 'espresso-rose', '#0E0D0F/#E8E0D0': 'carbon-bone', '#161A2B/#EDE2C9': 'midnight-champagne', '#1E2B2A/#DCD3E0': 'spruce-lilac', '#1D1F3A/#E9DFCF': 'indigo-oat', '#3A1A14/#EADFC6': 'mahogany-champagne', '#242618/#EED6CF': 'oliveblack-blush', '#2E1E19/#D8DEE3': 'cocoa-mist', '#4A1A24/#D9DFCC': 'burgundy-sage'};

/** Two pairs closer than this (weighted CIEDE2000, see op2PaletteDistance) look the same. */
export const OP2_PALETTE_DUPLICATE = 4;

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

/** Face of the normal lines: Coolvetica Rg (Onest until it is installed / uploaded) or the reference condensed grotesk. */
export type Op2LineFont = 'coolvetica' | 'condensed';
/** Letter case of the normal (small) lines: all lower case (default since v3, first letter too), CAPITALS, or the shared Letter case. */
export type Op2LineCase = 'lower' | 'upper' | 'asis';
export const OP2_LINE_CASES: readonly Op2LineCase[] = ['lower', 'upper', 'asis'];
/** When the dark strobe fires: a burst on every new line, every big word, both, or all the time while lyrics are on screen. */
export type Op2BlackWhere = 'lines' | 'big' | 'both' | 'continuous';
export const OP2_BLACK_WHERE: readonly Op2BlackWhere[] = ['lines', 'big', 'both', 'continuous'];
/** What a strobe flash does: invert the two colours, or dim the frame. */
export type Op2StrobeMode = 'swap' | 'dim';
export const OP2_STROBE_MODES: readonly Op2StrobeMode[] = ['swap', 'dim'];
/** Strobe speed range, flashes per second. Above half the export frame rate the flashes alias (30 fps shows at most 15). */
export const OP2_STROBE_RATE_MIN = 1;
export const OP2_STROBE_RATE_MAX = 30;
/** Strobe burst length range, ms. */
export const OP2_STROBE_BURST_MIN = 40;
export const OP2_STROBE_BURST_MAX = 3000;

export interface Ourplaylist2Settings extends OpDecoSettings {
  v: number;
  palette: string;
  /** Own colours ('custom'): the two colours that invert. Text on each is the other one. */
  bgDark: string;
  bgLight: string;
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
  reveal: Op2Reveal;
  /** Colours swap on every reveal step. */
  flipOnWords: boolean;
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
  seed: number;
}

export const OP2_VERSION = 10;

export const OP2_DEFAULTS: Ourplaylist2Settings = {
  v: OP2_VERSION,
  palette: 'ink-parchment',
  bgDark: '#1B2A3D',
  bgLight: '#EDE3C8',
  startDark: false,
  lineSize: 100,
  lineCase: 'lower',
  lineFont: 'coolvetica',
  lineSqueeze: 100,
  wordSpace: 100,
  bigSize: 100,
  bigSqueeze: 100,
  bigFont: 'bebas',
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
  reveal: 'syllable',
  flipOnWords: true,
  idleFlipSec: 0.55,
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
  blackOn: true,
  blackMode: 'swap',
  blackWhere: 'lines',
  blackMs: 600,
  blackRate: 10,
  blackIntensity: 30,
  wmText: '',
  wmShow: true,
  wmEvery: 3,
  wmDashes: true,
  wmPlace: 'jump',
  wmSize: 100,
  seed: 7,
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
  r.v = OP2_VERSION;
  return r;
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

export function ourplaylist2Settings(style: Pick<LyricStyleConfig, 'ourplaylist2'> | null | undefined): Ourplaylist2Settings {
  const r = migrateOp2((style?.ourplaylist2 && typeof style.ourplaylist2 === 'object' ? style.ourplaylist2 : {}) as Record<string, unknown>);
  const D = OP2_DEFAULTS;
  const rawPalette = typeof r.palette === 'string' ? OP2_PALETTE_ALIASES[r.palette] ?? r.palette : '';
  const palette = rawPalette === 'custom' || OP2_PALETTES.some((p) => p.id === rawPalette) ? rawPalette : D.palette;
  return {
    v: OP2_VERSION,
    palette,
    bgDark: hex(r.bgDark, D.bgDark),
    bgLight: hex(r.bgLight, D.bgLight),
    startDark: bool(r.startDark, D.startDark),
    lineSize: num(r.lineSize, 40, 250, D.lineSize),
    lineCase: pick(r.lineCase, OP2_LINE_CASES, D.lineCase),
    lineFont: pick(r.lineFont, ['coolvetica', 'condensed'] as const, D.lineFont),
    lineSqueeze: num(r.lineSqueeze, 40, 200, D.lineSqueeze),
    wordSpace: num(r.wordSpace, 40, 300, D.wordSpace),
    bigSize: num(r.bigSize, 30, 150, D.bigSize),
    bigSqueeze: num(r.bigSqueeze, 40, 250, D.bigSqueeze),
    bigFont: sanitizeBigFont(r.bigFont, D.bigFont),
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
    reveal: pick(r.reveal, ['syllable', 'word'] as const, D.reveal),
    flipOnWords: bool(r.flipOnWords, D.flipOnWords),
    idleFlipSec: num(r.idleFlipSec, 0, 5, D.idleFlipSec),
    flicker: num(r.flicker, 0, 300, D.flicker),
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
    seed: Math.round(num(r.seed, 0, 99999, D.seed)),
    ...sanitizeDeco(r, D),
  };
}


/** The two colours the frame uses: the picked pair's, or the user's own ('custom'). The only colour source of the renderer and the panel. */
export function op2Colors(s: Pick<Ourplaylist2Settings, 'palette' | 'bgDark' | 'bgLight'>): Op2Colors {
  const p = OP2_PALETTES.find((x) => x.id === s.palette);
  if (p) return { bgDark: p.bgDark, bgLight: p.bgLight };
  return { bgDark: s.bgDark, bgLight: s.bgLight };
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
  words: string[];
  /**
   * Each word's time on screen (for the fill-in). `sungEnd`: when the voice really ends it (the
   * display hold keeps a word up until the next one starts); fill style v2 follows it.
   */
  wordTimes: Array<{ start: number; end: number; sungEnd: number }>;
  /** Reveal steps of all earlier lines (counts words for the corner decorations' "every word" swap). */
  stepBase: number;
  steps: Op2Step[];
  start: number;
  /** When the line leaves the screen. */
  end: number;
  /** Time the line is complete (its last step). */
  doneAt: number;
  /** Watermark shown under this line once complete. */
  wm: boolean;
}

export interface Op2Plan {
  lines: Op2Line[];
  /** Colour swap times (sorted). */
  flips: number[];
  /** Black flash start times (sorted). */
  flashes: number[];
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
  const dur = Math.max(0, end - start);
  if (chunks.length <= 1 || dur / chunks.length < OP2_MIN_STEP) return sym ? whole : [{ t: start, w, part: text }];
  const out: Op2Step[] = [];
  let acc = 0;
  chunks.forEach((c, i) => {
    const last = i === chunks.length - 1;
    out.push({ t: start + acc * dur, w, part: last ? (keepMark && sym ? c.text + sym : c.text) : c.text + sym });
    acc += c.share;
  });
  return out;
}

/** Word finisher as ourplaylist v2 draws it: the symbol after each syllable step, or after each line's last word. */
export interface Op2Finisher {
  mode: 'none' | 'typing' | 'line-end';
  sym: string;
  keepMark: boolean;
}

export function buildOp2Plan(lines: LyricLine[], s: Ourplaylist2Settings, durationSec = 0, fin: Op2Finisher = { mode: 'none', sym: '', keepMark: false }): Op2Plan {
  const src = (Array.isArray(lines) ? lines : []).filter((l) => l && Number.isFinite(l.start)).slice().sort((a, b) => a.start - b.start);
  const out: Op2Line[] = [];
  let normalCount = 0;
  let stepBase = 0;
  // Big lines alternate per SCREEN (each display line the viewer sees), normal first: normal, BIG,
  // normal, BIG... across the whole song. Before 2026-12-22 they alternated per sung line, so a long
  // line the app cuts into display chunks (6+ words) gave two or three normal screens in a row before
  // a big one (the user: "normal words and normal words then big words"). Lines with no words are
  // never drawn and never take a turn; an instrumental gap does not reset the count.
  let screen = -1;
  src.forEach((l) => {
    const words = cleanWords(l);
    if (!words.length) return;
    const idx = out.length;
    screen++;
    const big = op2IsBig(s.bigRule, screen, words.length, s.bigMaxWords, s.bigEvery);
    const steps: Op2Step[] = [];
    if (fin.mode === 'line-end' && fin.sym) {
      const lw = words[words.length - 1];
      lw.text = (lw.text.replace(/[,.;:]+$/, '') || lw.text) + fin.sym;
    }
    const typing = fin.mode === 'typing' && Boolean(fin.sym);
    words.forEach((w, k) => steps.push(...op2WordSteps(w.text, w.start, w.end, typing ? 'syllable' : s.reveal, k, typing ? fin.sym : '', typing && fin.keepMark)));
    // reveal steps in word order, never earlier than the step before: a word whose time is out of
    // order never shows up before (or pulls in) the words sung ahead of it
    for (let k = 1; k < steps.length; k++) if (steps[k].t < steps[k - 1].t) steps[k].t = steps[k - 1].t;
    const lastEnd = Math.max(words[words.length - 1].end, l.end ?? 0);
    let wm = false;
    if (!big) {
      normalCount++;
      wm = s.wmEvery > 0 && normalCount % s.wmEvery === 0;
    }
    out.push({
      index: idx,
      big,
      words: words.map((w) => w.text),
      wordTimes: words.map((w) => ({ start: w.start, end: w.end, sungEnd: w.sungEnd ?? w.end })),
      stepBase,
      steps,
      start: steps[0].t,
      end: lastEnd + s.holdSec,
      doneAt: steps[steps.length - 1].t,
      wm,
    });
    stepBase += words.length;
  });
  // a line leaves when the next one starts
  for (let i = 0; i + 1 < out.length; i++) out[i].end = Math.min(out[i].end, out[i + 1].start);
  if (durationSec > 0 && out.length) out[out.length - 1].end = Math.max(out[out.length - 1].end, Math.min(durationSec, out[out.length - 1].end + 60));
  for (const l of out) l.end = Math.max(l.end, l.doneAt + 0.05);

  // colour swaps: every reveal step, and on the beat while a line holds
  const flips: number[] = [];
  for (const l of out) {
    const times = s.flipOnWords ? l.steps.map((x) => x.t) : [l.start];
    let last = -Infinity;
    for (let k = 0; k < times.length; k++) {
      const t = times[k];
      if (t - last < 1 / 30) continue; // never two swaps in one frame
      // idle swaps in the gap before this step
      if (s.idleFlipSec > 0 && Number.isFinite(last)) {
        for (let x = last + s.idleFlipSec; x < t - s.idleFlipSec * 0.6; x += s.idleFlipSec) flips.push(x);
      }
      flips.push(t);
      last = t;
    }
    // after the last word: on the beat until the line leaves (not right before the next line's first swap)
    const next = out[l.index + 1];
    const stop = next && next.start <= l.end + 1e-6 ? l.end - s.idleFlipSec * 0.6 : l.end - 0.05;
    if (s.idleFlipSec > 0) for (let x = last + s.idleFlipSec; x < stop; x += s.idleFlipSec) flips.push(x);
  }
  flips.sort((a, b) => a - b);
  return { lines: out, flips, flashes: op2FlashTimes(out, s.blackWhere) };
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

/** Share of each strobe cycle that is dark (a square wave: half dark, half light). */
export const OP2_STROBE_DUTY = 0.5;

/** Is the strobe in its dark phase `sinceStart` seconds after it started, at `rate` flashes / s? */
export function op2StrobeDark(sinceStart: number, rate: number): boolean {
  if (!(sinceStart >= 0) || !(rate > 0)) return false;
  const phase = sinceStart * rate;
  // tiny epsilon so a frame landing exactly on a cycle boundary counts as the new (dark) cycle
  const frac = phase - Math.floor(phase + 1e-9);
  return frac < OP2_STROBE_DUTY || frac > 1 - 1e-9;
}

/**
 * Opacity of the dark strobe at `t` (0 = light phase / off). After each trigger (new line, big
 * word) the frame flashes dark/light at `blackRate` flashes per second for `blackMs`; in
 * 'continuous' mode it flashes the whole time lyrics are on screen. The dark phase is
 * `blackIntensity` % black. The preview and the export both draw it through this one function.
 */
export function op2BlackAlpha(
  plan: Op2Plan,
  t: number,
  s: Pick<Ourplaylist2Settings, 'blackOn' | 'blackMs' | 'blackIntensity'> & Partial<Pick<Ourplaylist2Settings, 'blackRate' | 'blackWhere'>>
): number {
  if (!s.blackOn || s.blackIntensity <= 0) return 0;
  const rate = Math.min(OP2_STROBE_RATE_MAX, Math.max(OP2_STROBE_RATE_MIN, Number(s.blackRate) || OP2_DEFAULTS.blackRate));
  const peak = Math.min(1, s.blackIntensity / 100);
  if (s.blackWhere === 'continuous') {
    const first = plan.lines[0];
    if (!first) return 0;
    const last = plan.lines.reduce((m, l) => Math.max(m, l.end), first.end);
    if (t < first.start || t > last) return 0;
    return op2StrobeDark(t - first.start, rate) ? peak : 0;
  }
  if (!plan.flashes.length) return 0;
  const n = op2FlipCount(plan.flashes, t);
  if (n === 0) return 0;
  const since = t - plan.flashes[n - 1];
  if (since < 0 || since >= s.blackMs / 1000) return 0;
  return op2StrobeDark(since, rate) ? peak : 0;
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
export function op2StrobeSwapped(plan: Op2Plan, t: number, s: Parameters<typeof op2BlackAlpha>[2] & Partial<Pick<Ourplaylist2Settings, 'blackMode'>>): boolean {
  return (s.blackMode ?? 'swap') === 'swap' && op2BlackAlpha(plan, t, { ...s, blackIntensity: 100 }) > 0;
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

/** The corner decorations' swap count at `t` (lines or words so far). */
export function op2DecoIndex(plan: Op2Plan, t: number, on: 'line' | 'word'): number {
  return on === 'word' ? Math.max(0, op2WordCount(plan, t) - 1) : Math.max(0, op2LastLineAt(plan, t));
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
 * brightness, about 7.7 times a second (dips ~0.13 s apart).
 */
export const OP2_DIP_PERIOD = 0.13;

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
