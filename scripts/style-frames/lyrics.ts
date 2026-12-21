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

export function lyricSet(name: string | undefined): LyricLine[] {
  return name === 'thunder' ? THUNDER_LYRICS : name === 'vibey' ? VIBEY_LYRICS : name === 'dhan' ? DHAN_LYRICS : DEFAULT_LYRICS;
}
