/**
 * Style library: every video style, grouped into families of similar looks.
 *
 * This is the ONE place that says which family a style belongs to, in which order the families
 * and their versions are shown, and which example lyrics show the style off. The Style tab's
 * grouped picker and the full Style library both read it.
 *
 * Adding a new style: add its preset to ANIMATION_STYLES (data/presets.ts) and add one entry to
 * the matching family's `styles` below (or a new family). The registry test fails until every
 * preset sits in exactly one family.
 *
 * Pure data + pure helpers (no DOM), so it can be unit tested.
 */
import type { AspectRatio, LyricAnimationStyle, LyricLine } from '../types/studio';
import { ANIMATION_STYLES, type StylePreset } from './presets';

export type StyleFamilyId = 'primo' | 'kenn' | 'vibey' | 'rincvz' | 'ezret' | 'sirerok' | 'rainlyrics' | 'natlusmd' | 'evxlyrics' | 'thunderclouds' | 'ourplaylist' | 'ilham' | 'riri' | 'typoedit';

/**
 * WATERMARK CREATORS: the handle each family's styles draw when the watermark text box is left
 * blank (the user's own text always wins; a style loaded from a community preset uses its
 * uploader's handle instead). Change a handle here and every style in that family follows.
 */
export const FAMILY_CREATORS: Record<StyleFamilyId, string> = {
  primo: '@primo',
  // the kenn v1 reference credit (the style's own default before creator handles existed)
  kenn: '@Ken lyrics',
  vibey: '@vibey',
  rincvz: '@rincvz',
  // ezret v1: the reference clip's own credit
  ezret: '@erzel.lyrics',
  // the reference clips' own credits (sir.erok draws it without the '@' by default)
  sirerok: '@sir.erok',
  rainlyrics: '@rainnlyricsss',
  natlusmd: '@natlusmd',
  evxlyrics: '@evxlyrics',
  thunderclouds: '@thunderclouds',
  ourplaylist: '@ourplaylist',
  ilham: '@ilham',
  riri: '@riri',
  // typography edit v1-v5: no single creator across the five references (v3 signs "Xlorix", v5 credits
  // LEGENDAVFX; those are drawn by the styles' own signature / watermark settings)
  typoedit: '@typographyedit',
};

export interface StyleLibraryEntry {
  id: LyricAnimationStyle;
  /** Short version tag shown on the card ("v1", "v2", "Box"). */
  version: string;
  /** One or two plain sentences: what the style does on screen. */
  description: string;
  /** A few look words, also used by the library search. */
  tags: string[];
}

export interface StyleFamily {
  id: StyleFamilyId;
  name: string;
  /** Default watermark handle (from FAMILY_CREATORS). */
  creator: string;
  /** One line under the family heading: the look these styles share. */
  tagline: string;
  /** Example lyrics used for this family's previews (see STYLE_EXAMPLES). */
  exampleId: StyleExampleId;
  /** Versions in the order they are shown (oldest first). */
  styles: StyleLibraryEntry[];
}

/**
 * Families in display order. Neighbouring families look alike too (bold type -> poster type ->
 * floating words -> clips -> photo / glow -> CD player / glow), so similar looks stay close.
 */
export const STYLE_FAMILIES: StyleFamily[] = [
  {
    id: 'primo',
    name: 'Primo',
    creator: FAMILY_CREATORS.primo,
    tagline: 'Bold kinetic type, punch words and black / white invert',
    exampleId: 'neon',
    styles: [
      {
        id: 'editorial',
        version: 'v1',
        description: 'Big stacked Fraunces serif words with a metallic sheen; the whole line inverts on the beat.',
        tags: ['serif', 'editorial', 'invert', 'solid colour'],
      },
      {
        id: 'kinetic-flip',
        version: 'v2',
        description: 'Small Coolvetica verse lines that flip into huge uppercase punch words, word by word.',
        tags: ['kinetic', 'uppercase', 'punch words', 'solid colour'],
      },
      {
        id: 'primo-v1',
        version: 'v1 CD',
        description:
          'Black frame, white Arial Narrow lyrics landing word by word on the left (rows slide up with a motion smear), your photo on a spinning CD in a dark case on the right, a handwritten watermark under it and a gentle moving camera. Ring and flash intro.',
        tags: ['cd case', 'photo', 'disc', 'camera', 'black'],
      },
      {
        id: 'boxed-narrow',
        version: 'Box',
        description: 'Brat-style Arial Narrow sized to fill a box, with motion blur and black / white flips.',
        tags: ['narrow', 'brat', 'motion blur', 'invert'],
      },
    ],
  },
  {
    id: 'kenn',
    name: 'kenn',
    creator: FAMILY_CREATORS.kenn,
    tagline: 'Giant poster words over lines that type on',
    exampleId: 'poster',
    styles: [
      {
        id: 'kenn-v1',
        version: 'v1',
        description:
          'Navy / ice-blue colours flipping every word, lines typing on or one word at a time, giant League Gothic words with echo, build, outline fill and split, red script and faint giant ghost words behind.',
        tags: ['poster', 'giant words', 'two colour', 'outline'],
      },
    ],
  },
  {
    id: 'vibey',
    name: 'vibey',
    creator: FAMILY_CREATORS.vibey,
    tagline: 'Two flat colours cutting on every word, giant words, script and a mix of lyric moves',
    exampleId: 'vibe',
    styles: [
      {
        id: 'vibey-v1',
        version: 'v1',
        description:
          'A star grows to fill the screen, then espresso / greige (or 27 other combos) cut on every word: giant Bebas Neue words that slide in at first, script words over a see-through giant word, lines typing in and zooming, condensed stacks, single words, italic lines and soft serif rows fading in.',
        tags: ['big words', 'script', 'two colour', 'star intro', 'typing', 'fade'],
      },
    ],
  },
  {
    id: 'rincvz',
    name: 'rincvz',
    creator: FAMILY_CREATORS.rincvz,
    tagline: 'Two colours cutting on every syllable, giant condensed words and a ghost behind the line',
    exampleId: 'ghost',
    styles: [
      {
        id: 'rincvz-v1',
        version: 'v1',
        description:
          'Navy and pale blue-grey cut on every syllable: a small bold line typing in ("No~", "Nobo~", "Nobody"), the sung word huge and see-through behind it, giant ultra-condensed words one at a time, outlined giant words filling in part by part, with distressed letters and hair scratches.',
        tags: ['big words', 'two colour', 'syllables', 'outline', 'typing', 'grunge'],
      },
    ],
  },
  {
    id: 'ezret',
    name: 'ezret',
    creator: FAMILY_CREATORS.ezret,
    tagline: 'Two colours cutting on every syllable, an italic serif line typing in, giant squeezed words',
    exampleId: 'ghost',
    styles: [
      {
        id: 'ezret-v1',
        version: 'v1',
        description:
          'Two colours cut on every syllable with a soft flicker: a thin italic serif line types in word by word ("Baby, there\'s no o" -> "other"), giant ultra-condensed words slam whole or build up ("PA" -> "PAPA" -> "PAPARAZZI"), long words are outlined and fill in syllable by syllable, a soft halo glows behind the text and the @handle sits under a finished line. 20 smooth colour pairs.',
        tags: ['big words', 'two colour', 'syllables', 'outline', 'typing', 'serif', 'flicker'],
      },
    ],
  },
  {
    id: 'sirerok',
    name: 'sir.erok',
    creator: FAMILY_CREATORS.sirerok,
    tagline: 'Serif word type that always fits its box, a giant faint line behind and red stretching words',
    exampleId: 'poster',
    styles: [
      {
        id: 'sir-erok-v1',
        version: 'v1',
        description:
          'Black and vignetted white swapping per line: a serif line builds word by word, re-fitting its box on every word and zooming in slowly, the same line huge and 20 % see-through behind it; the last word of some lines stretches tall in red with a glow, plus red lines, stretching and tilted lines, hair cracks and slices.',
        tags: ['serif', 'word type', 'fit to box', 'red', 'stretch', 'black and white'],
      },
      {
        id: 'sir-erok-v2',
        version: 'v2',
        description:
          'Your CD image spinning clockwise in a clear jewel case seen in 3D (turned 15°, the right side toward you), the "@sir.erok" slab-serif handle above the case and a dashed baseline whose bar clusters pulse with the audio. White text on the left builds word by word, long words syllable by syllable ("te", "tele", "telephone"): every reveal re-wraps and re-fits the block, rows left-aligned, letters shrinking from left to right. Every 4th line lands in bold narrow red over the white line, which holds and fades. A 3 s camera loop gently zooms and drifts; a glowing dot opens into an iris with a bright band and a light line sweeps the frame at the start and end, black until the first lyric. Optional extras: red accent words, hollow outline words, a white background flip, echo of the line behind, block-tear glitch, red dust, star burst, stretched syllables and a CD sway.',
        tags: ['cd', 'jewel case', '3d', 'cd image', 'syllables', 'red line', 'camera', 'audio bars', 'accent', 'black'],
      },
    ],
  },
  {
    id: 'rainlyrics',
    name: 'rain lyrics',
    creator: FAMILY_CREATORS.rainlyrics,
    tagline: 'Random big and small words, giant popping words, a growing inverting circle and invert bars',
    exampleId: 'neon',
    styles: [
      {
        id: 'rain-lyrics-v1',
        version: 'v1',
        description:
          'A soft grey cloud and black swapping on every word: big and small Arial Narrow words gathering in random clusters and gliding away, giant Bebas Neue words with torn edges that pop in or scale down, a circle growing word by word with the colours inverting, wide invert bars, and a paw print.',
        tags: ['random words', 'big words', 'circle', 'invert', 'pop', 'black and white'],
      },
    ],
  },
  {
    id: 'natlusmd',
    name: 'natlusmd',
    creator: FAMILY_CREATORS.natlusmd,
    tagline: 'Floating word clusters on a two-colour plane',
    exampleId: 'drift',
    styles: [
      {
        id: 'natlusmd-v1',
        version: 'v1',
        description:
          'Arial Narrow words fade in one by one in loose clusters; the background flips colour every phrase on a slowly drifting plane with blurred echoes at the edges.',
        tags: ['floating', 'clusters', 'two colour', 'minimal'],
      },
    ],
  },
  {
    id: 'evxlyrics',
    name: 'evxlyrics',
    creator: FAMILY_CREATORS.evxlyrics,
    tagline: 'Tight bold word clusters on a turned 3D plane',
    exampleId: 'drift',
    styles: [
      {
        id: 'evxlyrics-v1',
        version: 'v1',
        description:
          'Bold condensed words pack into a tight block word by word (big and small, tucked together, never touching); the block glides to stay centred on a slowly turning 3D plane, with blurred echoes and a vignette.',
        tags: ['clusters', '3d tilt', 'two colour', 'bold'],
      },
      {
        id: 'evxlyrics-v2',
        version: 'v2',
        description:
          'Loose centred rows of words in three random fonts (Coolvetica Rg, Arial Narrow Bold and a serif italic); every word lands with a flicker, slides in from the right and drifts sideways while the background flips colour on each word, with one big blurred echo and three square dots in the gaps.',
        tags: ['three fonts', 'random', 'flicker', 'glide', 'echo', 'two colour'],
      },
    ],
  },
  {
    id: 'thunderclouds',
    name: 'thunderclouds',
    creator: FAMILY_CREATORS.thunderclouds,
    tagline: 'Night-drive lyric edits: glowing type and CD cases, or black & white script flips over dark video',
    exampleId: 'night',
    styles: [
      {
        id: 'thunderclouds-v1',
        version: 'v1',
        description:
          'Your video graded to a dark navy night drive; white glowing lyrics fade in word by word on the left; your photo spins on a CD in a case on the right (smoke, frost, gold, amethyst, chrome or outline) with a handwritten handle under it. The case breathes in and out, everything sways a little by hand. Ring and flash intro.',
        tags: ['cd case', 'night drive', 'glow', 'video', 'photo', 'disc'],
      },
      {
        id: 'thunderclouds-v2',
        version: 'v2',
        description:
          'One elegant script line builds syllable by syllable and sways in a slow loop; the background hard-cuts between white and black on every word with the text always the opposite colour, then a dark black & white night video. A small serif handle sits by the words.',
        tags: ['black & white', 'script', 'flip', 'video', 'auto invert'],
      },
    ],
  },
  {
    id: 'ourplaylist',
    name: 'ourplaylist',
    creator: FAMILY_CREATORS.ourplaylist,
    tagline: 'Black & white clips and flashes, or flat colours swapping on every word',
    exampleId: 'flash',
    styles: [
      {
        id: 'ourplaylist-v1',
        version: 'v1',
        description:
          'Your black & white clips switch on every line, a white flash with a huge first word opens each line, then white Coolvetica capitals type on, with sparkles in the corners.',
        tags: ['clips', 'black & white', 'flash', 'video'],
      },
      {
        id: 'ourplaylist-v2',
        version: 'v2',
        description:
          'Two colours that invert on every word and on the beat (default Ink Navy / Parchment Cream): light lines on the dark colour, dark lines on the light one, short lines as one huge word at a time that fills in as it is sung, sparkles in the corners, a small spinning star and a "- handle -" watermark that jumps under the line.',
        tags: ['colour swap', 'big words', 'word by word', 'star'],
      },
      {
        id: 'ourplaylist-v3',
        version: 'v3',
        description:
          'A black minimal music-player screen: your photo as cover art inside a turning rounded-square outline, the title and artist, repeat / progress / stop controls, a static white waveform, a grey gradient card whose bars get swept by a white wipe as the song plays, the home indicator, a small handle typed on at the top and the lyric line under the card, word by word.',
        tags: ['music player', 'minimal', 'black', 'card wipe', 'typed handle', 'photo'],
      },
      {
        id: 'ourplaylist-v4',
        version: 'v4',
        description:
          'White squeezed Inter words centred on a very dark black & white night drive: every word fades in on its own beat, the line hard-cuts to the next, a tiny glow on the letters. A small handle at the bottom centre types itself on with a cursor bar, holds, then wipes away again, in a 15 second loop.',
        tags: ['black & white', 'night drive', 'video', 'fade in', 'word by word', 'typewriter handle'],
      },
    ],
  },
  {
    id: 'ilham',
    name: 'ilham',
    creator: FAMILY_CREATORS.ilham,
    tagline: 'Night photos and glowing serif lyrics with fractal light',
    exampleId: 'night',
    styles: [
      {
        id: 'ilham-v1',
        version: 'v1',
        description: 'Night-city photos or video with zoom-bounce cuts; small Arial words blur in. 4:3.',
        tags: ['photos', 'video', 'night', 'zoom cuts'],
      },
      {
        id: 'ilham-v1-glow',
        version: 'v1 glow',
        description: 'Serif capitals that slowly spread apart, a glowing colour second row and fractal ridges.',
        tags: ['glow', 'serif', 'fractal', 'cinematic'],
      },
      {
        id: 'ilham-v2',
        version: 'v2',
        description: 'Colour-cycling glowing lyrics over a huge copy, with HUD, particles, zoom and wave warp. 1:1.',
        tags: ['glow', 'colour cycle', 'particles', 'square'],
      },
      {
        id: 'ilham-v3',
        version: 'v3',
        description:
          'Centred Arial Narrow lyrics over a night-highway video graded dark blue-grey: each word types in light cyan, brightens and settles to white, the line floats and settles on every line, a soft glow, a small grey handle at the bottom centre. 16:9.',
        tags: ['arial narrow', 'typing', 'word by word', 'cyan', 'glow', 'night drive', 'video', 'blue grey'],
      },
      {
        id: 'ilham-v5',
        version: 'v5',
        description:
          'Centred lower-case Arial Narrow lyrics over your dark grey video (or black): each word and syllable types in with a sideways smear, the line goes small then big on every word, and the first word of a line lands stretched tall. 34 colour combos, Black & White by default.',
        tags: ['arial narrow', 'typing', 'word by word', 'syllables', 'stretch', 'video', 'black and white'],
      },
    ],
  },
  {
    id: 'typoedit',
    name: 'typography edit',
    creator: FAMILY_CREATORS.typoedit,
    tagline: 'Kinetic typography edits: 3D cards, cameras gliding over words, glowing serif in starry scenes',
    exampleId: 'night',
    styles: [
      {
        id: 'typography-edit-v1',
        version: 'v1',
        description: 'Heavy black caps on white laid out as one big world: a camera glides, zooms and rolls from word to word over rows, justified stacks and upside-down blocks. 1:1.',
        tags: ['camera', 'roboto', 'black and white', 'stack', 'rotate', 'kinetic'],
      },
      {
        id: 'typography-edit-v2',
        version: 'v2',
        description: 'Glowing serif lyrics floating in 3D over bokeh: letters fly in, lines orbit and fly past the camera, a big star spins behind, and a yellow extruded word becomes a floor under a red one.',
        tags: ['3d', 'serif', 'glow', 'bokeh', 'stars', 'extrude'],
      },
      {
        id: 'typography-edit-v3',
        version: 'v3',
        description: 'One huge condensed word at a time in 3D: letters cascade in, the card turns in perspective, then whips away with a smear or breaks apart. Signature at the end.',
        tags: ['3d', 'oswald', 'cascade', 'whip', 'perspective', 'black'],
      },
      {
        id: 'typography-edit-v4',
        version: 'v4',
        description: 'Bebas cards spin, flip and converge in, swing in 3D, fly at the camera or dive through a letter into the next words, and the ending rewinds.',
        tags: ['3d', 'bebas', 'flip', 'zoom through', 'rewind', 'black'],
      },
      {
        id: 'typography-edit-v5',
        version: 'v5',
        description: 'Glowing serif caps in 3D across a grey, a cyan and a hearts scene with flashes between: bokeh, triangles, snow, a light tunnel, echo trails and zoom blur.',
        tags: ['3d', 'serif', 'glow', 'cyan', 'hearts', 'particles'],
      },
    ],
  },
  {
    id: 'riri',
    name: 'riri',
    creator: FAMILY_CREATORS.riri,
    tagline: 'CD player with your photo, navy serif with ridges, and colour-flip glitch lyrics',
    exampleId: 'disc',
    styles: [
      {
        id: 'riri-v1',
        version: 'v1',
        description: 'A clear CD player with your photo on the spinning disc, a moving camera and Arial Narrow lyrics.',
        tags: ['cd player', 'photo', 'disc', 'camera'],
      },
      {
        id: 'riri-v2',
        version: 'v2',
        description: 'Navy gradient with white serif lyrics over a huge expanding copy and fractal ridges. 1:1.',
        tags: ['serif', 'navy', 'fractal', 'square'],
      },
      {
        id: 'riri-v3',
        version: 'v3',
        description:
          'Navy and flickering mint swap on every word, then your background video takes over. Condensed lyrics pop in word by word, stretch-glitch at each new section, and a little outlined planet spins under them.',
        tags: ['colour flip', 'video', 'glitch', 'symbol'],
      },
      {
        id: 'riri-v4',
        version: 'v4',
        description:
          'Forest green and cream swap on every line. The whole line shows as an outline and each word fills in as it is sung, embossed Berkshire Swash switching to Mickten on every invert, a capital first word, a light sweep and an outlined planet turning at the bottom. Star intro.',
        tags: ['outline fill', 'invert', 'script', 'symbol'],
      },
    ],
  },
];

// ---------------------------------------------------------------------------------------------
// Lookups

export interface StyleLibraryItem extends StyleLibraryEntry {
  family: StyleFamily;
  preset: StylePreset;
  /** Card title, e.g. "Primo v2" (the preset's own label). */
  label: string;
  aspectRatio: AspectRatio;
}

/**
 * Styles taken out of the pickers (2026-12-28, the user asked to remove the five typography edits).
 * They stay registered (presets, renderers, panels), so a saved project that uses one still opens and
 * renders; they are only no longer offered. Delete an id here to bring a style back.
 */
export const HIDDEN_STYLES: ReadonlySet<LyricAnimationStyle> = new Set<LyricAnimationStyle>(['typography-edit-v1', 'typography-edit-v2', 'typography-edit-v3', 'typography-edit-v4', 'typography-edit-v5']);

export function isHiddenStyle(id: LyricAnimationStyle | string | null | undefined): boolean {
  return !!id && HIDDEN_STYLES.has(id as LyricAnimationStyle);
}

/** The families the pickers show: hidden styles left out, families left empty dropped. */
export function pickerFamilies(): StyleFamily[] {
  return STYLE_FAMILIES.map((f) => ({ ...f, styles: f.styles.filter((st) => !isHiddenStyle(st.id)) })).filter((f) => f.styles.length > 0);
}

function presetFor(id: LyricAnimationStyle): StylePreset | undefined {
  return ANIMATION_STYLES.find((p) => p.id === id);
}

/** Every library style the pickers offer, in display order (families in order, versions in order);
 *  `includeHidden` adds the HIDDEN_STYLES back (registry checks). */
export function libraryItems(opts: { includeHidden?: boolean } = {}): StyleLibraryItem[] {
  const out: StyleLibraryItem[] = [];
  for (const family of STYLE_FAMILIES) {
    for (const entry of family.styles) {
      if (!opts.includeHidden && isHiddenStyle(entry.id)) continue;
      const preset = presetFor(entry.id);
      if (!preset) continue;
      out.push({
        ...entry,
        family,
        preset,
        label: preset.label,
        aspectRatio: (preset.patch.aspectRatio as AspectRatio | undefined) ?? '16:9',
      });
    }
  }
  return out;
}

export function familyOf(id: LyricAnimationStyle): StyleFamily | undefined {
  return STYLE_FAMILIES.find((f) => f.styles.some((s) => s.id === id));
}

/** The family creator handle for a style ('' for a style no family lists). */
export function familyCreator(id: LyricAnimationStyle | string | undefined): string {
  return STYLE_FAMILIES.find((f) => f.styles.some((s) => s.id === id))?.creator ?? '';
}

export function libraryItem(id: LyricAnimationStyle): StyleLibraryItem | undefined {
  return libraryItems().find((i) => i.id === id);
}

/**
 * Presets no family lists yet (a style just added to ANIMATION_STYLES). The pickers show them in
 * an "Other" group so a new style is never hidden; the registry test keeps this list empty.
 */
export function ungroupedPresets(): StylePreset[] {
  const listed = new Set(STYLE_FAMILIES.flatMap((f) => f.styles.map((s) => s.id)));
  return ANIMATION_STYLES.filter((p) => !listed.has(p.id));
}

/** Case-insensitive search over name, family, version, description and tags. */
export function matchesLibraryQuery(item: StyleLibraryItem, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = [item.label, item.family.name, item.family.tagline, item.version, item.description, ...item.tags]
    .join(' ')
    .toLowerCase();
  return q.split(/\s+/).every((part) => hay.includes(part));
}

// ---------------------------------------------------------------------------------------------
// Example lyrics (original lines written for the library, not from any song)

export type StyleExampleId = 'neon' | 'poster' | 'drift' | 'flash' | 'night' | 'disc' | 'vibe' | 'ghost';

export interface StyleExample {
  title: string;
  artist: string;
  /** Lines in order. A word ending in "~" is held (sung longer); the "~" is not shown. */
  lines: string[];
}

export const STYLE_EXAMPLES: Record<StyleExampleId, StyleExample> = {
  neon: {
    title: 'Neon Heartbeat',
    artist: 'Example',
    lines: [
      'we light it up tonight',
      'turn the city GOLD~',
      'every heartbeat louder now',
      'never letting GO~',
      'hands up to the neon sky',
      'we were born to SHINE~',
    ],
  },
  poster: {
    title: 'Paper Planes',
    artist: 'Example',
    lines: [
      'i wrote your name in capitals',
      'on every wall in TOWN~',
      'you said the sky was overrated',
      'so we never came DOWN~',
      'paper planes and borrowed time',
      'we fly until it BREAKS~',
    ],
  },
  drift: {
    title: 'Slow Orbit',
    artist: 'Example',
    lines: [
      'quiet rooms and open windows',
      'drifting where the light~ goes',
      'say it soft and say it slow',
      'every word a falling star~',
      'we stay here in the afterglow',
      'floating where we are~',
    ],
  },
  flash: {
    title: 'Polaroid Summer',
    artist: 'Example',
    lines: [
      'flash goes off and we are frozen',
      'black and white and seventeen',
      'running down the empty highway',
      'louder than we have ever been~',
      'keep this moment, keep it golden',
      'nothing ever felt so real~',
    ],
  },
  night: {
    title: 'City Lights',
    artist: 'Example',
    lines: [
      'midnight on the boulevard',
      'CITY LIGHTS~',
      'your shadow dancing next to mine',
      'we were made for this~',
      'stay until the morning breaks',
      'FOREVER~',
    ],
  },
  vibe: {
    title: 'Velvet Static',
    artist: 'Example',
    lines: [
      'so BIG~',
      'have mercy on the night',
      'why i keep on dancing like i do',
      'all this gold up in my jeans',
      'LORD~',
      'you cannot get in between',
    ],
  },
  ghost: {
    title: 'Paper Moon',
    artist: 'Example',
    lines: [
      'Melody',
      'nobody hears it like I do',
      'everybody calls me lonely',
      'lonely for the sound',
      'Melody',
      'nobody hears it like I do',
      'waiting on the radio',
      'hold on to the quiet',
    ],
  },
  disc: {
    title: 'Spin It Back',
    artist: 'Example',
    lines: [
      'press play on the memory',
      'spin it back again~',
      'every song i ever loved',
      'sounds like you somehow~',
      'round and round the silver ring',
      'never let it end~',
    ],
  },
};

export interface ExampleTiming {
  /** Seconds before the first word. */
  leadIn?: number;
  /** Seconds per normal word. */
  wordSec?: number;
  /** Extra seconds a held ("~") word lasts. */
  holdSec?: number;
  /** Silence between lines. */
  gapSec?: number;
  /** Use only the first N lines. */
  maxLines?: number;
}

/**
 * Turns an example into timed lyric lines (fake but musical timings: steady words, held words
 * longer, a short breath between lines). Deterministic, so a card always loops the same way.
 */
export function buildExampleLyrics(
  example: StyleExample,
  timing: ExampleTiming = {}
): { lyrics: LyricLine[]; durationSec: number } {
  const leadIn = timing.leadIn ?? 0.4;
  const wordSec = timing.wordSec ?? 0.34;
  const holdSec = timing.holdSec ?? 0.7;
  const gapSec = timing.gapSec ?? 0.45;
  const lines = example.lines.slice(0, timing.maxLines ?? example.lines.length);
  let t = leadIn;
  const lyrics: LyricLine[] = lines.map((raw, li) => {
    const tokens = raw.split(/\s+/).filter(Boolean);
    const lineStart = t;
    const words = tokens.map((tok) => {
      const held = tok.endsWith('~');
      const text = held ? tok.slice(0, -1) : tok;
      const start = t;
      const end = start + wordSec * (text.length > 7 ? 1.25 : 1) + (held ? holdSec : 0);
      t = end;
      return { text, start: round3(start), end: round3(end) };
    });
    const line: LyricLine = {
      id: `example_${li}`,
      text: words.map((w) => w.text).join(' '),
      start: round3(lineStart),
      end: round3(t),
      words,
    };
    t += gapSec;
    return line;
  });
  return { lyrics, durationSec: round3(t + 0.6) };
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/** Short loop for a library card (the first lines) and the longer full example (every line). */
export function exampleForStyle(id: LyricAnimationStyle, length: 'card' | 'full') {
  const family = familyOf(id);
  const example = STYLE_EXAMPLES[family?.exampleId ?? 'neon'];
  return {
    example,
    ...buildExampleLyrics(example, length === 'card' ? { maxLines: 2, leadIn: 0.15, gapSec: 0.25 } : { leadIn: 0.6, wordSec: 0.4, holdSec: 0.85, gapSec: 0.6 }),
  };
}
