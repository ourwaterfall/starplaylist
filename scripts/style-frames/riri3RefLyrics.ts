/**
 * Word timings measured on reference clip 1000032851 (riri v3), as 1-based 30 fps frame numbers (the
 * frame each word first shows: a colour swap or a text box change). Used by riri3Compare.ts and the tests.
 */
import type { LyricLine } from '../../src/types/studio';

export const REF51_FRAMES: Array<[string, number[]]> = [
  ['Levanta las manos para que te vean', [161, 178, 187, 196, 208, 214, 224]],
  ['Levanta las manos para que te vean', [240, 258, 265, 276, 286, 294, 305]],
  ['Levanta las manos para que te vean', [321, 338, 346, 356, 364, 373, 385]],
  ['Y ahora enseñame', [403, 409, 425]],
  ['como se menea asi... (asi)', [446, 454, 460, 481, 557]],
];

/** Frame number -> seconds (frame 1 = 0 s). */
export const frameTime = (f: number) => (f - 1) / 30;

export function ref51Lyrics(): LyricLine[] {
  return REF51_FRAMES.map(([text, frames], i) => {
    const starts = frames.map(frameTime);
    const words = text.split(' ').map((w, j) => ({ text: w, start: starts[j], end: starts[j + 1] ?? starts[j] + 0.6 }));
    const next = REF51_FRAMES[i + 1];
    const nextStart = next ? frameTime(next[1][0]) : 22;
    return { id: `l${i}`, text, start: starts[0], end: Math.min(nextStart, words[words.length - 1].end + 3), words };
  });
}
