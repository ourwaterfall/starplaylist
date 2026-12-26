/**
 * Word accuracy + timing of the whole lyric pipeline on the user's example clips (offline, no keys).
 *
 *   npx tsx scripts/sync-eval/lyricAccuracyEval.ts [--root <checkout>] [--json out.json]
 *
 * `--root` points the run at another checkout (e.g. a `git worktree` of main) so old and new code
 * are measured on exactly the same inputs: the fixtures are always read from THIS checkout.
 *
 * Scenarios (fixture src/utils/__fixtures__/lyric-accuracy-sped-up-chorus.json):
 *   import/<ai>   - what a fresh import produces when the AI heard what <ai> heard: its words are cut
 *                   into lines at pauses, corrected with the official sheet (mergeOfficialIntoTimedLines),
 *                   then finalizeSyncV3 with LRCLIB synced + plain lyrics (the app's import path).
 *   improve/<set> - Improve sync on top of import/<first ai>: improveSyncLines with that candidate set.
 *   deep/<set>    - the full "deep sync" (src/utils/deepSync.ts) when present: import + lyric check +
 *                   vote with every candidate.
 * Metrics: word accuracy = 1 - (substituted + missing + extra) / sung words (case and punctuation
 * ignored; `exact` also requires the official spelling incl. apostrophes), timing on words that match
 * a scored gt word: mean abs error, share within 100 / 150 ms, early (> 150 ms before), worst.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

type W = { text: string; start: number; end: number };
type Line = { text: string; start: number; end: number; words: W[]; locked?: boolean };
type SyncCand = { source: string; words: W[] };

const args = process.argv.slice(2);
const argOf = (k: string) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};
const here = new URL('../../', import.meta.url);
const root = argOf('--root') ? pathToFileURL(resolve(argOf('--root')!) + '/') : here;
const mod = async (p: string) => {
  try {
    return await import(new URL(p, root).href);
  } catch {
    return null;
  }
};

export const rot13 = (s: string) => s.replace(/[a-z]/gi, (c) => String.fromCharCode(((c.toLowerCase().charCodeAt(0) - 97 + 13) % 26) + (c === c.toLowerCase() ? 97 : 65)));
const loose = (t: string) => t.toLowerCase().replace(/[\u2018\u2019`]/g, "'").replace(/[^a-z0-9']/g, '').replace(/'/g, '');
const exact = (t: string) => t.toLowerCase().replace(/[\u2018\u2019`]/g, "'").replace(/[^a-z0-9'-]/g, '');

/** Levenshtein alignment of output words onto the sung words: pairs + S/D/I counts. */
export function wordDiff(out: string[], ref: string[], norm: (t: string) => string) {
  const n = out.length;
  const m = ref.length;
  const d: number[][] = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (norm(out[i - 1]) === norm(ref[j - 1]) ? 0 : 1));
  let i = n;
  let j = m;
  let S = 0;
  let D = 0;
  let I = 0;
  const pairs: Array<[number, number]> = [];
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && d[i][j] === d[i - 1][j - 1] + (norm(out[i - 1]) === norm(ref[j - 1]) ? 0 : 1)) {
      if (norm(out[i - 1]) === norm(ref[j - 1])) pairs.push([i - 1, j - 1]);
      else S++;
      i--;
      j--;
    } else if (j > 0 && d[i][j] === d[i][j - 1] + 1) {
      D++;
      j--;
    } else {
      I++;
      i--;
    }
  }
  return { S, D, I, pairs: pairs.reverse(), accuracy: m ? Math.max(0, 1 - (S + D + I) / m) : 0 };
}

export function score(lines: Line[], sung: string[], gt: Array<number | null>) {
  const words = lines.flatMap((l) => l.words);
  const out = words.map((w) => w.text);
  const L = wordDiff(out, sung, loose);
  const E = wordDiff(out, sung, exact);
  const errs: number[] = [];
  for (const [o, r] of L.pairs) if (gt[r] !== null && gt[r] !== undefined) errs.push(words[o].start - (gt[r] as number));
  const scored = gt.filter((g) => g !== null).length;
  const abs = errs.map(Math.abs);
  return {
    words: out.length,
    accuracy: L.accuracy,
    exact: E.accuracy,
    S: L.S,
    D: L.D,
    I: L.I,
    timed: errs.length,
    scored,
    mae: abs.length ? abs.reduce((a, b) => a + b, 0) / abs.length : NaN,
    w100: abs.length ? abs.filter((x) => x <= 0.1).length / scored : 0,
    w150: abs.length ? abs.filter((x) => x <= 0.15).length / scored : 0,
    early: abs.length ? errs.filter((x) => x < -0.15).length / scored : 0,
    worst: abs.length ? Math.max(...abs) : NaN,
  };
}

/** Whisper words -> AI lines: a new line after a pause or a phrase-ending comma / full stop. */
export function wordsToLines(ws: W[]): Line[] {
  const lines: Line[] = [];
  let cur: W[] = [];
  const flush = () => {
    if (cur.length) lines.push({ text: cur.map((w) => w.text).join(' '), start: cur[0].start, end: cur[cur.length - 1].end, words: cur });
    cur = [];
  };
  ws.forEach((w, k) => {
    if (cur.length && (w.start - cur[cur.length - 1].end > 0.6 || cur.length >= 8)) flush();
    cur.push({ ...w });
    if (/[.,!?]$/.test(w.text) && cur.length >= 2 && k + 1 < ws.length && ws[k + 1].start - w.end > 0.15) flush();
  });
  flush();
  return lines;
}

const fmtRow = (label: string, s: ReturnType<typeof score>) =>
  `${label.padEnd(44)} words ${String(s.words).padStart(3)}  acc ${(s.accuracy * 100).toFixed(1).padStart(5)}%  exact ${(s.exact * 100).toFixed(1).padStart(5)}%  (S${s.S} D${s.D} I${s.I})  timed ${s.timed}/${s.scored}  MAE ${(s.mae * 1000).toFixed(0).padStart(4)} ms  ≤100 ${(s.w100 * 100).toFixed(0).padStart(3)}%  ≤150 ${(s.w150 * 100).toFixed(0).padStart(3)}%  early ${(s.early * 100).toFixed(0).padStart(2)}%  worst ${(s.worst * 1000).toFixed(0)} ms`;

/**
 * The fixture keeps every lyric / transcript as ROT13 (no lyric text in the repo); it is decoded in
 * memory here because sound-alike matching needs the real spelling.
 */
export function loadFixture(name = 'lyric-accuracy-sped-up-chorus.json') {
  const fx = JSON.parse(readFileSync(new URL(`src/utils/__fixtures__/${name}`, here), 'utf8'));
  const dec = (w: W) => ({ ...w, text: rot13(w.text) });
  fx.sung = fx.sung.map(rot13);
  for (const k of Object.keys(fx.candidates)) fx.candidates[k] = fx.candidates[k].map(dec);
  fx.reference = Object.fromEntries(Object.entries(fx.reference as Record<string, string>).map(([k, v]) => [k, rot13(v)]));
  return fx;
}

export async function run() {
  const fx = loadFixture();
  const v3 = await mod('src/utils/syncEngineV3.ts');
  const si = await mod('src/utils/songIdentify.ts');
  const im = await mod('src/utils/improveSync.ts');
  const deep = await mod('src/utils/deepSync.ts');
  const sung: string[] = fx.sung.flatMap((l: string) => l.split(/\s+/)).filter(Boolean);
  const gt: Array<number | null> = fx.gt;
  const dur: number = fx.durationSec;
  const ref = fx.reference;
  const lrclib = { syncedLyrics: ref.lrclibSynced, plainLyrics: ref.lrclibPlain };
  const rows: Array<{ label: string; s: ReturnType<typeof score> }> = [];
  const add = (label: string, lines: Line[]) => {
    const s = score(lines, sung, gt);
    rows.push({ label, s });
    console.log(fmtRow(label, s));
  };
  const cands: Record<string, W[]> = fx.candidates;
  // the example edit itself (what the user showed as the goal)
  add('example edit (on-screen reveals)', [{ text: '', start: 0, end: dur, words: sung.map((t, k) => ({ text: t, start: fx.edit[k], end: fx.edit[k] + 0.2 })) }]);
  for (const [name, ws] of Object.entries(cands)) add(`raw ASR: ${name}`, wordsToLines(ws));

  // the app's import path: the new helper when this checkout has it, else the old two steps
  const importWith = (ai: W[]): Line[] => {
    const raw = wordsToLines(ai);
    const p = { rawLines: raw, durationSec: dur, lrclib, referenceText: null, speedHint: null, analysis: null, revealLeadMs: 0 };
    if (v3.finalizeWithOfficialLyrics) return v3.finalizeWithOfficialLyrics({ ...p, officialText: ref.sheetPlain }, si.mergeOfficialIntoTimedLines).result.lines;
    const merged = si.mergeOfficialIntoTimedLines(raw, ref.sheetPlain).lines;
    return v3.finalizeSyncV3({ ...p, rawLines: merged, referenceText: ref.sheetPlain }).lines;
  };
  const aiSources = ['whisper-medium-focus', 'whisper-small-focus', 'whisper-medium-vocals', 'whisper-small-vocals'];
  const imported: Record<string, Line[]> = {};
  for (const a of aiSources) {
    imported[a] = importWith(cands[a]);
    add(`import, AI heard = ${a}`, imported[a]);
  }
  const sets: Record<string, string[]> = {
    'mix only (what the app had)': ['whisper-small-mix'],
    'mix + vocal focus (new app)': ['whisper-small-mix', 'whisper-small-focus', 'whisper-medium-focus'],
    'stems small+medium (oracle Demucs)': ['whisper-small-vocals', 'whisper-medium-vocals'],
  };
  const src = (n: string) => (n.includes('medium') ? 'whisperx' : 'groq-whisper') + (n.includes('focus') ? '-focus' : '');
  const onsets = (fx.onsets?.focus || []).map((o: number[]) => ({ t: o[0], strength: o[1], silenceBefore: o[2] }));
  for (const baseName of ['whisper-medium-focus', 'whisper-small-focus']) {
    const base = imported[baseName];
    for (const [label, names] of Object.entries(sets)) {
      const cs = names.map((n) => ({ source: src(n), words: cands[n] })).filter((c) => c.words.length);
      const tag = `[import ${baseName.replace('whisper-', '')}]`;
      if (!cs.length) {
        add(`${tag} improve/${label}: nothing heard`, base);
        continue;
      }
      const r = im.improveSyncLines(base, cs, { durationSec: dur });
      add(`${tag} improve/${label}`, r.lines);
      if (deep?.deepSyncLines) {
        const d = deep.deepSyncLines({ lines: base, candidates: cs, durationSec: dur, reference: { lrclib, referenceText: ref.sheetPlain }, onsets: label.includes('focus') ? onsets : null });
        add(`${tag} deep/${label}`, d.lines);
      }
    }
  }

  // Free Review & Fix (2026-12-25, no key): on top of each import, with the official sheet as the
  // reference and an on-device listener that hears what another Whisper model heard (a stand-in for
  // the browser's on-device Whisper: medium-focus, or small-focus for the medium-focus import). Flash / hidden counts are the timing doctor's measurements.
  const fr = await mod('src/utils/freeReviewAgent.ts');
  const td = await mod('src/utils/lyricTimingDoctor.ts');
  if (fr?.runFreeReview) {
    console.log('\n--- Free Review & Fix (on-device, no key) on top of each import ---');
    const health = (ls: Line[]) => {
      const h = td.measureTimingHealth(ls, { minWordSec: 0.1 });
      return `flashing ${h.flashing}, hidden ${h.hidden}, overlaps ${h.overlaps}, strays ${h.strays}`;
    };
    for (const a of aiSources) {
      // the on-device model is a different model from the one the import heard
      const listener = cands[a === 'whisper-medium-focus' ? 'whisper-small-focus' : 'whisper-medium-focus'];
      const base = imported[a];
      const out = await fr.runFreeReview({
        lines: base.map((l, i) => ({ id: `l${i}`, ...l })),
        durationSec: dur,
        reference: async () => ({ text: ref.sheetPlain, source: 'sheet' }),
        listen: async (req: { start: number; end: number }) => listener.filter((w) => w.end > req.start && w.start < req.end),
        onEvent: () => {},
      });
      console.log(`  import ${a}: before ${health(base)} | after ${health(out.lines)} | quality ${out.report.quality.scoreBefore} -> ${out.report.quality.score}${out.report.quality.ready ? ' (ready)' : ''}`);
      add(`[import ${a.replace('whisper-', '')}] free review`, out.lines);
    }
  }

  // fixture 1 (the user's earlier sped-up edit, PR 105): timing only (no lyrics in that fixture)
  console.log('\n--- improve-sync-sped-up-clip.json (timing only; gt = mean of the two Whisper models, not independent) ---');
  const f1 = JSON.parse(readFileSync(new URL('src/utils/__fixtures__/improve-sync-sped-up-clip.json', here), 'utf8'));
  const dl = (l: Line) => ({ ...l, text: rot13(l.text), words: l.words.map((w) => ({ ...w, text: rot13(w.text) })) });
  const f1lines: Line[] = f1.lines.map(dl);
  const f1sung = f1lines.flatMap((l) => l.words.map((w) => w.text));
  const f1c = (k: string, source: string) => ({ source, words: f1.candidates[k].map((w: W) => ({ ...w, text: rot13(w.text) })) });
  const f1on = (f1.onsets?.focus || []).map((o: number[]) => ({ t: o[0], strength: o[1], silenceBefore: o[2] }));
  const add1 = (label: string, lines: Line[]) => {
    const s = score(lines, f1sung, f1.gt);
    rows.push({ label: `clip1 ${label}`, s });
    console.log(fmtRow(`clip1 ${label}`, s));
  };
  add1('exported (old)', f1lines);
  for (const [label, cs] of [
    ['small only', [f1c('whisper-small', 'groq-whisper')]],
    ['medium only', [f1c('whisper-medium', 'whisperx')]],
    ['small + medium', [f1c('whisper-small', 'groq-whisper'), f1c('whisper-medium', 'whisperx')]],
  ] as Array<[string, SyncCand[]]>) {
    add1(`improve/${label}`, im.improveSyncLines(f1lines, cs, { durationSec: f1.durationSec }).lines);
    if (deep?.deepSyncLines) add1(`deep/${label}`, deep.deepSyncLines({ lines: f1lines, candidates: cs, durationSec: f1.durationSec, onsets: f1on }).lines);
  }
  const out = argOf('--json');
  if (out) writeFileSync(out, JSON.stringify(rows, null, 1));
  return rows;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) void run();

