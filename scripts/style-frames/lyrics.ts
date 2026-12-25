/**
 * Sample lyric sets for the style frame harnesses (scripts/style-frames/render.ts in node and
 * src/harness/StyleFramesHarness.ts in the browser), so both render exactly the same lines.
 */
import type { LyricLine } from '../../src/types/studio';

export function line(text: string, start: number, per = 0.32): LyricLine {
  const ws = text.split(' ').map((w, i) => ({ text: w, start: start + i * per, end: start + (i + 1) * per }));
  return { id: `l${start}`, text, start, end: start + ws.length * per + 0.2, words: ws } as unknown as LyricLine;
}
/** Words at given start times (the last word ends at `end`). */
export function timed(text: string, starts: number[], end: number): LyricLine {
  const parts = text.split(' ');
  const ws = parts.map((w, i) => ({ text: w, start: starts[i], end: i + 1 < parts.length ? starts[i + 1] : end }));
  return { id: `l${starts[0]}`, text, start: starts[0], end, words: ws } as unknown as LyricLine;
}

export const VIBEY_LYRICS: LyricLine[] = [
  line('late night drive with the windows down', 1.0, 0.3),
  line("you're my favourite kind of dream", 3.6, 0.3),
  { ...line('stay', 5.9, 1.4) },
  line('under neon skies we fall', 7.6, 0.32),
  line('under neon skies we fall', 10.0, 0.32),
  line('hold me SLOWLY in the glow', 12.4, 0.3),
  line('floating', 14.8, 1.2),
  line("and I don't wanna wake up", 16.6, 0.3),
];

// ourplaylist v1 / v2 fill-in check (the user's example: "SHADOW" fills "SHA" then "DOW")
export const OPFILL_LYRICS: LyricLine[] = [
  timed('I can see your', [0.0, 0.35, 0.7, 1.05], 1.6),
  timed('shadow', [1.7], 3.1),
  timed('dancing in the dark', [3.3, 3.75, 4.2, 4.55], 5.4),
  timed('see', [5.6], 6.4),
];

// ourplaylist v2: reference clip 1000032849's lyric, word starts timed from its colour swaps
export const OP2_LYRICS: LyricLine[] = [
  timed("I'll, I'll, I'll show you", [0.0, 0.401, 0.634, 0.801, 1.469], 2.0),
  timed('What we are', [2.103, 2.704, 3.104], 4.4),
  timed("I'm, I'm, I'm a star", [4.54, 5.107, 5.775, 6.342, 6.976], 7.4),
  timed('Haunt you you you', [9.88, 10.715, 11.549, 12.283], 12.8),
  timed('They call us cuckoo', [12.884, 13.752, 14.253, 14.653], 15.6),
  timed('Haunt you you you you', [19.026, 19.927, 20.395, 20.962, 21.396], 22.3),
];

// dhan: the reference clip's lyric, timed from its frames (word start = the frame the word lands)
export const DHAN_LYRICS: LyricLine[] = [
  timed('dishes breaking', [0.5, 1.167], 2.05),
  timed('dishes breaking', [2.1, 2.933], 3.75),
  timed('dishes', [3.8], 4.12),
  timed("I'm breaking dishes up in here", [4.167, 4.367, 4.933, 5.5, 5.767, 6.067], 6.62),
  timed('all night', [6.69, 7.167], 8.45),
  timed("I ain't gon stop until", [8.62, 8.95, 9.15, 9.37, 9.72], 10.34),
  timed('i see police lights', [10.467, 10.667, 10.933, 11.533], 12.8),
  timed("i'mma fight a man tonight", [12.867, 13.4, 13.667, 13.933, 14.633], 15.15),
  timed("i'mma fight a man tonight", [15.2, 15.633, 16.03, 16.3, 16.867], 17.4),
  timed("i'mma fight a man", [17.433, 17.967, 18.267, 18.5], 19.4),
  timed('man', [19.467], 23.0),
];

// thunderclouds v2: reference clip 1000032847's flip section, word starts = the frame the word shows
export const THUNDER_LYRICS: LyricLine[] = [
  timed('Right now, right now', [0.033, 0.367, 1.333, 1.733], 2.45),
  timed("'Cause when the sun goes down", [2.467, 2.667, 2.9, 3.133, 3.533, 3.967], 4.35),
  timed('The beast comes out', [4.367, 4.833, 5.267, 5.8], 7.05),
  timed('Comes out, comes out', [7.067, 7.5, 7.967, 8.4], 9.9),
  timed("'Cause when the stars align", [9.933, 10.6, 10.9, 11.3, 11.8], 13.4),
  timed('You might bring the beast out', [13.5, 13.9, 14.3, 14.7, 15.1, 15.6], 17.0),
  timed("One look and you're mine", [17.1, 17.5, 17.9, 18.3, 18.8], 20.5),
]

export const DEFAULT_LYRICS: LyricLine[] = [
  line('In the sun all you took away from me', 1.0),
  line('These days I think are so strange', 4.6),
  line("And what the hell were we?", 7.6, 0.26),
  line('Tell me we were just friends', 9.6, 0.28),
  line("I'm good without you no no no", 11.6, 0.3),
  line('scared of my own image IMMATURITY', 14.2, 0.36),
  line('fear might be the death of me', 17.0, 0.3),
  line("Don't know what's inside of me", 19.4, 0.3),
];

// thunderclouds v1: the first lines of reference clip 1000032840, timed from its frames
export const THUNDER1_LYRICS: LyricLine[] = [
  timed('Ten- ten- ten- tengo su criptonita', [5.47, 5.73, 6.03, 6.4, 6.6, 6.87], 7.5),
  timed("Y para sus mujere'", [7.8, 8.07, 8.37, 8.6], 9.0),
  timed('les tengo una vitamina', [9.07, 9.33, 9.8, 10.2], 10.9),
  timed("Cuando les meto se guilla'", [11.17, 11.4, 11.8, 12.07, 12.3], 13.2),
];

// primo v1: the first lines of reference clip 1000032839, word starts read off its frames
export const PRIMO_LYRICS: LyricLine[] = [
  timed('Forget about your boyfriend', [1.35, 1.9, 2.35, 2.9], 3.9),
  timed('Y vente para el hotel room', [3.95, 4.3, 4.5, 5.0, 5.4, 5.95], 6.3),
  timed('Trae a tus amigas wey y vente para', [6.4, 6.6, 6.9, 7.4, 7.8, 8.2, 8.5, 8.9], 10.4),
  timed('Y lo vamos a matar', [10.45, 10.7, 10.9, 11.4, 11.9], 13.4),
];

// single lines of reference clips 1000032843 (gold look) and 1000032844 (amethyst look), complete at 10 s
export const THUNDER1_GOLD_LYRICS: LyricLine[] = [timed('I let you get too close', [8.6, 8.8, 9.0, 9.2, 9.6], 10.6)];
export const THUNDER1_AMETHYST_LYRICS: LyricLine[] = [timed('var, var, var,', [9.2, 9.5, 9.8], 10.6)];

// natlusmd v1: reference clip 1000032909's lyric, word starts read off its frames
export const NAT_LYRICS: LyricLine[] = [
  timed("Why don't you give me a play", [0.2, 0.45, 0.65, 0.85, 1.2, 1.6, 1.95], 3.4),
  timed('So we can break it down the Long Beach way', [3.6, 3.8, 4.0, 4.3, 4.5, 4.75, 4.95, 5.15, 5.4, 5.75], 7.0),
  timed('And if you give me more', [7.3, 7.6, 8.0, 8.4, 8.9, 9.4], 11.8),
];

// evxlyrics v1: reference clip 1000032853's lyric, word starts read off its frames
export const EVX_LYRICS: LyricLine[] = [
  timed('It makes me want it more', [1.17, 1.5, 1.67, 2.17, 2.5, 2.67], 4.2),
  timed('fame is a gun', [4.33, 4.83, 5.4, 5.6], 6.3),
  timed('and i point it blind', [6.4, 6.9, 7.2, 7.6, 7.9], 8.8),
  timed('burn and crash', [8.9, 9.3, 9.6], 10.2),
  timed('baby swallow it dry', [10.3, 10.6, 11.4, 11.7], 12.4),
  timed('you got a front row seat', [12.5, 12.9, 13.2, 13.5, 13.9, 14.4], 15.0),
  timed('and i got a taste', [15.1, 15.6, 15.9, 16.2, 16.6], 17.2),
  timed('of the glamorous life', [17.3, 17.6, 17.9, 18.8], 19.9),
];

/** Long words for the word finisher check ("per-" -> "perfect-" -> "perfection"). */
export const FINISHER_LYRICS: LyricLine[] = [
  timed('you are perfection', [0.6, 0.9, 1.2], 2.6),
  timed('the glamorous life', [3.0, 3.3, 4.3], 5.2),
  timed('everything I wanted', [5.5, 6.7, 7.0], 8.4),
];

// ourplaylist v2 spacing check (the user's screenshot line), big word every 2nd line
export const OP2_CREEP_LYRICS: LyricLine[] = [
  timed('i feel you creeping, i can', [0.0, 0.3, 0.6, 0.9, 1.4, 1.7], 3.0),
  timed('feel', [3.1], 4.4),
  timed('you getting closer to me', [4.5, 4.8, 5.1, 5.5, 5.9], 7.0),
  timed('now', [7.1], 8.4),
];


// vibey v1: the reference clip 1000033422's lyric, word starts timed from the frames where each word lands (30 fps)
export const VIBEY1_LYRICS: LyricLine[] = [
  timed('booty so big work lord', [3.167, 3.567, 4.067, 4.6, 5.0], 5.68),
  timed('have mercy works', [5.7, 6.0, 6.4], 6.62),
  timed('why i keep bossing like i do?', [6.633, 6.8, 6.9, 7.0, 7.467, 7.6, 7.8], 8.28),
  timed('why i keep flossing like i do?', [8.3, 8.533, 8.667, 8.8, 9.367, 9.467, 9.667], 10.18),
  timed('why i keep saucing like i do?', [10.2, 10.3, 10.467, 10.667, 11.133, 11.3, 11.533], 12.04),
  timed('why i keep costing like i do?', [12.067, 12.2, 12.3, 12.5, 13.0, 13.2, 13.4], 13.88),
  timed('all this a \u2013 up in my jeans', [13.9, 14.067, 14.333, 14.5, 14.75, 15.0, 15.2, 15.4], 15.78),
  timed("you can't get up in between", [15.8, 15.967, 16.2, 16.4, 16.667, 16.867], 17.54),
  timed('you tryna get a piece of me', [17.567, 17.733, 17.9, 18.2, 18.433, 18.733, 18.9], 19.34),
  timed('i can teach you a couple things', [19.367, 19.6, 19.933, 20.1, 20.4, 20.6, 20.8], 21.8),
];

/** Words with their own start / end (end = sung end, for syllable timing), the line held until `lineEnd`. */
function wordsAt(text: string, spans: Array<[number, number]>, lineEnd: number): LyricLine {
  const parts = text.split(' ');
  const ws = parts.map((w, i) => ({ text: w, start: spans[i][0], end: spans[i][1] }));
  return { id: `l${spans[0][0]}`, text, start: spans[0][0], end: lineEnd, words: ws } as unknown as LyricLine;
}

// rincvz v1: the reference clip 1000033478's lyric, word starts from the frames where each word / syllable
// lands (29.94 fps); multi-syllable words end where the shared syllable timing puts their syllable steps
// closest to the reference ("Har" 0.10 / "vey" 0.70 -> end 1.185)
export const RINCVZ1_LYRICS: LyricLine[] = [
  wordsAt('Harvey', [[0.1, 1.185]], 1.7),
  wordsAt('Nobody knows what I see', [[1.7, 2.61], [2.61, 3.01], [3.01, 3.44], [3.44, 4.04], [4.04, 4.6]], 5.14),
  wordsAt("Everyone thinks I'm crazy", [[5.14, 5.91], [6.05, 6.38], [6.38, 6.88], [6.88, 7.965]], 8.52),
  wordsAt('Crazy for you, oh boy', [[8.52, 9.15], [9.15, 9.39], [9.39, 9.79], [9.79, 10.22], [10.22, 10.8]], 13.56),
  wordsAt('Harvey', [[13.56, 14.645]], 15.23),
  wordsAt('Nobody knows what I see', [[15.23, 16.13], [16.13, 16.57], [16.57, 16.97], [16.97, 17.6], [17.6, 18.1]], 18.64),
  wordsAt("Nobody knows I'm waiting", [[18.64, 19.54], [19.54, 19.94], [19.94, 20.37], [20.37, 21.575]], 21.91),
  wordsAt('Waiting for you to call', [[21.91, 22.71], [22.71, 22.91], [22.91, 23.31], [23.31, 23.75], [23.75, 24.3]], 24.7),
];

// ilham v4: reference clip 1000033503, word starts read off its frames (15 fps)
export const ILHAM4_LYRICS: LyricLine[] = [
  timed("Can't communicate", [0.73, 1.13], 2.3),
  timed('all these tho- thoughts', [2.53, 2.73, 2.93, 3.2], 3.4),
  timed("i can't escape", [3.67, 3.93, 4.27], 5.45),
  timed("No, i'm not okay", [5.73, 6.07, 6.4, 6.73], 7.3),
  timed("I can't change this face", [7.6, 7.93, 8.27, 8.67, 9.0], 9.8),
  timed("This ain't what i want", [10.13, 10.4, 10.73, 11.0, 11.33], 11.8),
  timed('this is everything i need', [12.07, 12.47, 12.93, 13.33, 13.8], 15.0),
  timed("No, i don't belong", [15.27, 15.6, 15.93, 16.27], 16.8),
  timed("Can't contain my jealousy", [17.07, 17.53, 18.07, 18.53], 19.4),
];

// vibey v1, 3rd reference (1000033510, 960x720): the random-words part ("never planned that one
// day,", word starts read from its background cuts) and the camera-focus check line ("we'd keep all
// our promises", word starts read from the frames)
export const VIBEY3_LYRICS: LyricLine[] = [
  timed('never planned that one day,', [3.5, 4.5, 4.9, 5.1, 5.37], 5.77),
  timed("we'd keep all our promises", [15.93, 16.53, 17.2, 18.1, 18.75], 20.27),
  timed('be us against the world', [20.3, 20.9, 21.5, 22.0, 22.4], 24.1),
];

/** Spans from word starts: each word ends where the next starts (the last at `lastEnd`). */
function startsAt(text: string, starts: number[], lastEnd: number, lineEnd: number): LyricLine {
  return wordsAt(text, starts.map((t, i) => [t, starts[i + 1] ?? lastEnd] as [number, number]), lineEnd);
}

// ilham v5: the reference clip 1000033619's lyric, word starts from the frames where each word lands
// (30 fps; the smear frame is the step). "inside" types as "in–" (2.933) then "inside" (3.233).
export const ILHAM5_LYRICS: LyricLine[] = [
  startsAt('i hate to see you cry', [0.033, 0.2, 0.433, 0.7, 0.933, 1.167], 1.55, 1.567),
  startsAt('my love is dying inside', [1.567, 1.833, 2.133, 2.5, 2.933], 3.45, 3.467),
  startsAt('i can fix all those lies', [3.467, 4.033, 4.333, 4.6, 4.933, 5.233], 5.9, 5.933),
  startsAt('oh, baby, babe, i run', [5.933, 6.233, 6.533, 6.9, 7.2], 7.6, 7.633),
  startsAt("but i'm running to you", [7.633, 7.8, 8.1, 8.5, 8.733], 9.5, 9.567),
  startsAt("you won't see me cry", [9.567, 9.833, 10.067, 10.333, 10.733], 11.4, 11.433),
  startsAt("i'm hiding inside", [11.433, 11.633, 11.9], 13.1, 13.233),
  startsAt('my heart is in pain', [13.233, 13.467, 13.733, 14.0, 14.367], 14.8, 14.867),
  startsAt("but i'm smiling for you", [14.867, 15.1, 15.4, 15.8, 16.033], 16.4, 16.42),
];

export function lyricSet(name: string | undefined): LyricLine[] {
  if (name === 'ilham5') return ILHAM5_LYRICS;
  if (name === 'sirerok') return SIR_EROK_LYRICS;
  if (name === 'vibey3') return VIBEY3_LYRICS;
  if (name === 'ilham4') return ILHAM4_LYRICS;
  if (name === 'rincvz1') return RINCVZ1_LYRICS;
  if (name === 'op2creep') return OP2_CREEP_LYRICS;
  if (name === 'vibey1') return VIBEY1_LYRICS;
  if (name === 'star') return STAR_LYRICS;
  if (name === 'finisher') return FINISHER_LYRICS;
  if (name === 'opfill') return OPFILL_LYRICS;
  if (name === 'nat') return NAT_LYRICS;
  if (name === 'evx') return EVX_LYRICS;
  if (name === 'thunder1') return THUNDER1_LYRICS;
  if (name === 'primo') return PRIMO_LYRICS;
  if (name === 'thunder1-gold') return THUNDER1_GOLD_LYRICS;
  if (name === 'thunder1-amethyst') return THUNDER1_AMETHYST_LYRICS;
  return name === 'op2' ? OP2_LYRICS : name === 'thunder' ? THUNDER_LYRICS : name === 'vibey' ? VIBEY_LYRICS : name === 'dhan' ? DHAN_LYRICS : DEFAULT_LYRICS;
}

// vibey v1 small-text check: the lyric of a vibey v1 export where the long line rendered tiny
// (1000033481, 960x720), word starts read from its scene cuts
function starLine(text: string, starts: number[], end: number): LyricLine {
  const parts = text.split(' ');
  const words = parts.map((w, i) => ({ text: w, start: starts[i], end: i + 1 < parts.length ? starts[i + 1] : end }));
  return { id: `s${starts[0]}`, text, start: starts[0], end, words } as unknown as LyricLine;
}
export const STAR_LYRICS: LyricLine[] = [
  starLine('you should lower your expectations', [0.6, 1.167, 1.533, 1.7, 2.1], 3.4),
  starLine("i'm no quick-curl barbie", [3.483, 3.767, 4.133, 4.883], 6.3),
  starLine('i was never cut out for prom queen', [6.35, 6.6, 6.85, 7.1, 7.35, 7.6, 7.85, 8.2], 8.6),
  starLine('if i get more pretty', [8.683, 8.867, 9.2, 9.467, 9.883], 11.0),
  starLine('do you think he will like me?', [11.083, 11.167, 11.433, 11.75, 11.983, 12.45, 12.967], 13.7),
  starLine('dishes breaking', [14.2, 14.7], 15.6),
  starLine("i'm breaking dishes up in here", [15.8, 16.2, 16.6, 17.0, 17.3, 17.6], 18.3),
  starLine('all night', [18.5, 19.0], 20.0),
  starLine("i ain't gon stop until", [20.2, 20.5, 20.8, 21.2, 21.7], 22.6),
  starLine('i see police lights', [22.8, 23.0, 23.5, 24.0], 25.0),
  starLine("i'mma fight a man tonight", [25.2, 25.6, 25.9, 26.1, 26.5], 27.4),
  starLine("i'mma fight a man tonight", [27.5, 27.9, 28.2, 28.4, 28.8], 29.6),
  starLine('a man', [29.8, 30.2], 32.6),
];

// sir.erok v1: the reference clip's first 16 s (1000033511, 768x576), word starts read frame by frame
export const SIR_EROK_LYRICS: LyricLine[] = [
  timed('I KNEW YOU WERE', [0.4, 0.4, 0.667, 0.967], 1.967),
  timed('YOU WERE GONNA', [2.37, 2.4, 2.667], 3.03),
  timed('COME TO ME', [3.03, 3.23, 3.57], 3.93),
  timed('AND HERE YOU ARE', [3.93, 4.1, 4.23, 4.5], 5.23),
  timed('BUT YOU BETTER', [5.3, 5.5, 5.833], 6.3),
  timed('CHOOSE CAREFULLY', [6.33, 6.733], 7.5),
  timed("'CAUSE I", [7.53, 7.733], 8.93),
  timed("I'M CAPABLE OF ANYTHING", [9.333, 9.533, 10.167, 10.433], 10.93),
  timed('OF ANYTHING', [12.03, 12.267], 13.4),
  timed('AND EVERYTHING', [13.767, 14.1], 14.767),
  timed('MAKE ME YOUR', [14.967, 15.3, 15.567], 15.967),
  timed('APHRODITE', [15.967], 16.667),
];
