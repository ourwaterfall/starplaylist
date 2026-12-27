// Lyric timing modelled on the user's recording (1000033973): word starts read off the frames.
import type { LyricLine } from '../../types/studio';
const L = (id: string, words: Array<[string, number]>, end: number): LyricLine => ({
  id, text: words.map((w) => w[0]).join(' '), start: words[0][1], end,
  words: words.map(([text, s], i) => ({ text, start: s, end: i + 1 < words.length ? words[i + 1][1] : end })),
});
export const RECORDING_DURATION = 24.66;
export const recordingLyrics: LyricLine[] = [
  // clip start: nine words piled into 0.57 s
  L('s1', [["don't,", 0], ["don't,", 0.05], ["don't,", 0.083], ["don't", 0.1], ['face', 0.15]], 0.2),
  L('s2', [['it', 0.2]], 0.317),
  L('s3', [['let', 0.317], ['it', 0.383], ['go', 0.45]], 0.567),
  // normal pace (what the user expects)
  L('a1', [["DON'T,", 0.6]], 1.2), L('a2', [['FACE', 1.2]], 1.6), L('a3', [['IT', 1.6]], 1.9),
  L('a4', [['let-let,', 1.9], ['let', 2.0], ['it', 2.2], ['go', 2.4]], 3.0),
  L('a5', [["DON'T", 3.0]], 3.4), L('a6', [['FACE', 3.4]], 3.7), L('a7', [['IT', 3.7]], 4.0),
  L('b1', [['rage,', 4.0], ['love,', 4.6], ['lust,', 6.1], ['on', 6.6]], 7.5), L('b2', [['FIRE', 7.5]], 9.0),
  L('b3', [['rage,', 9.0], ['love,', 12.6], ['lust,', 13.4], ['on', 13.5]], 13.7), L('b4', [['FIRE', 13.7]], 17.9),
  L('c1', [['for-', 17.9], ['forgive', 18.1], ['me', 18.5], ['for', 18.7], ['breaking', 19.1]], 19.3),
  L('c2', [['MY', 19.3]], 19.5), L('c3', [['PROMISE,', 19.5]], 19.9), L('c4', [["I'M", 19.9]], 20.3), L('c5', [['SORRY', 20.3]], 20.7),
  L('d1', [['for-', 20.7], ['forgive', 21.1], ['me', 21.7], ['for', 22.1], ['breaking', 22.3]], 22.467),
  // clip end: fourteen words in 1.27 s
  L('d2', [['MY', 22.467]], 22.533), L('d3', [['PROMISE,', 22.533]], 22.6), L('d4', [["I'M", 22.6]], 22.667), L('d5', [['SORRY', 22.667]], 22.767),
  L('e1', [["i'm", 22.767], ['heartless,', 22.9], ["i'm", 23.0], ['nobody,', 23.133]], 23.267),
  L('e2', [['I', 23.267]], 23.367), L('e3', [['FEEL', 23.367]], 23.5), L('e4', [['LIKE', 23.5]], 23.6), L('e5', [["I'M", 23.6]], 23.733),
  L('e6', [['ROXAS', 23.733]], 24.66),
];
