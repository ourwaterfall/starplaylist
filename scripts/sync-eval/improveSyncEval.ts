/**
 * Improve sync on the sped-up clip fixture (src/utils/__fixtures__/improve-sync-sped-up-clip.json):
 * word-start error of the old (exported) timing and of Improve sync with each set of sources.
 *   npx tsx scripts/sync-eval/improveSyncEval.ts
 */
import { readFileSync } from 'node:fs';
import { flattenWords, improveSyncLines, type ImproveLine, type SyncCandidate } from '../../src/utils/improveSync';

const fx = JSON.parse(readFileSync(new URL('../../src/utils/__fixtures__/improve-sync-sped-up-clip.json', import.meta.url), 'utf8'));
const lines: ImproveLine[] = fx.lines;
const gt: Array<number | null> = fx.gt;

export function measure(starts: number[]) {
  const e: number[] = [];
  gt.forEach((g, j) => {
    if (g !== null) e.push(starts[j] - g);
  });
  const abs = e.map(Math.abs);
  const sorted = e.slice().sort((a, b) => a - b);
  return {
    n: e.length,
    mae: abs.reduce((a, b) => a + b, 0) / e.length,
    median: sorted[Math.floor(sorted.length / 2)],
    within150: abs.filter((x) => x <= 0.15).length / e.length,
    within300: abs.filter((x) => x <= 0.3).length / e.length,
    early: e.filter((x) => x < -0.15).length / e.length,
    late: e.filter((x) => x > 0.15).length / e.length,
    worst: Math.max(...abs),
  };
}
const fmt = (m: ReturnType<typeof measure>) =>
  `MAE ${(m.mae * 1000).toFixed(0)} ms, median ${(m.median * 1000).toFixed(0)} ms, ≤150 ms ${(m.within150 * 100).toFixed(0)}%, ≤300 ms ${(m.within300 * 100).toFixed(0)}%, early ${(m.early * 100).toFixed(0)}%, late ${(m.late * 100).toFixed(0)}%, worst ${(m.worst * 1000).toFixed(0)} ms`;

const small: SyncCandidate = { source: 'groq-whisper', words: fx.candidates['whisper-small'] };
const medium: SyncCandidate = { source: 'whisperx', words: fx.candidates['whisper-medium'] };
// what the normal sync produced (the old times) offered as one more, weak, source
const oldAsCandidate: SyncCandidate = { source: 'gemini-words', words: flattenWords(lines) };

if (import.meta.url === `file://${process.argv[1]}`) {
  console.log('old (export)          ', fmt(measure(flattenWords(lines).map((w) => w.start))));
  for (const [label, c] of [
    ['small only', [small]],
    ['medium only', [medium]],
    ['small + medium', [small, medium]],
    ['small + medium + old', [small, medium, oldAsCandidate]],
    ['medium + old', [medium, oldAsCandidate]],
  ] as Array<[string, SyncCandidate[]]>) {
    const r = improveSyncLines(lines, c, { durationSec: fx.durationSec });
    console.log(label.padEnd(22), fmt(measure(flattenWords(r.lines).map((w) => w.start))), `| conf ${r.report.confidenceBefore}→${r.report.confidenceAfter}`, JSON.stringify(r.report.offsetSections));
  }
}
