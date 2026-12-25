/**
 * The Gemini word passes of /api/improve-sync per effort ([source, chunk s, overlap s]).
 * 5x effort (2026-12-24, the user: "improve all of the lyrics generation modes to 5x more effort"):
 * normal 2 -> 6 passes, Powerful 3 -> 12, Ultra Max 6 -> 24. Every pass cuts the audio at other
 * points, so each is an independent vote. They run a few at a time (GEMINI_PASS_CONCURRENCY,
 * default 4) and no new pass starts late in the request, so the answer always comes back inside the
 * server's 5 min request limit and a burst never trips the Gemini rate limit (a pass that is limited
 * is skipped, the others still vote).
 */
export const WORD_PASS_WINDOWS: ReadonlyArray<readonly [number, number]> = [
  [60, 6], [30, 4], [20, 3], [45, 5], [25, 3], [15, 2],
  [50, 5], [35, 4], [40, 4], [28, 3], [22, 3], [18, 2],
  [55, 5], [33, 4], [26, 3], [17, 2], [42, 4], [24, 3],
  [38, 4], [31, 3], [21, 2], [48, 5], [27, 3], [16, 2],
];
export const WORD_PASS_COUNT = { normal: 6, power: 12, ultra: 24 } as const;
export function geminiWordPasses(effort: string, durationSec = Infinity): ReadonlyArray<readonly [string, number, number]> {
  const n = effort === 'ultra' ? WORD_PASS_COUNT.ultra : effort === 'power' ? WORD_PASS_COUNT.power : WORD_PASS_COUNT.normal;
  const out: Array<readonly [string, number, number]> = [];
  let wholeClip = 0;
  for (const [chunk, overlap] of WORD_PASS_WINDOWS.slice(0, n)) {
    // windows longer than a short clip are all the same one window: at most 3 such samples
    if (chunk >= durationSec && ++wholeClip > 3) continue;
    const k = out.length;
    // 'gemini-words', 'gemini-words-b' ... 'gemini-words-x' (the first names are the ones used before)
    out.push([k === 0 ? 'gemini-words' : `gemini-words-${String.fromCharCode(97 + Math.min(k, 25))}`, chunk, overlap]);
  }
  return out;
}
