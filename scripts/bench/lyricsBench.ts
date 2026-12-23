/**
 * Old vs new lyric generation, simulated (2026-12-22). A fake AI server answers like the real one
 * on a bad day: each request takes 12 s + 0.45 s per audio second, 20 % of requests drop with
 * Android's "network error", 4 % hang forever, and 15 % of answers stop early (the last third of
 * that audio comes back with no lines). The fake AI only returns lines it heard whole.
 *   OLD = before PR #124/#126 and this PR: parts one at a time, 4 s overlap, unequal parts,
 *         "network error" not retried (the song fails), no watchdog, no gap repair.
 *   NEW = parts 3 at a time, 12 s overlap, equal parts, reconnect + fallback, 150 s watchdog,
 *         gap repair, dropped-line guard.
 * 1 simulated second = 1 ms of real time. Run: npx tsx scripts/bench/lyricsBench.ts
 */
import { transcribeResilient } from '../../src/utils/transcribeRequest';
import { runPool } from '../../src/utils/runPool';
import { buildAudioChunks, mergeChunkTranscriptionLines, isNetworkFetchError, type AudioChunkSpec, type RawAlignedLine } from '../../src/utils/transcriptionPlan';
import { findUncoveredVocalSpans, linesFromRepair } from '../../src/utils/lyricCoverage';

let seed = 20261222;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const S = 1; // ms per simulated second
const CLEAN = process.env.CLEAN === '1'; // a good day: no drops, hangs or early stops
const sleep = (sec: number, signal?: AbortSignal) =>
  new Promise<void>((res, rej) => {
    const t = setTimeout(res, sec * S);
    signal?.addEventListener('abort', () => (clearTimeout(t), rej(new DOMException('Aborted', 'AbortError'))), { once: true });
  });

type Line = { text: string; start: number; end: number };
function makeSong(dur: number): Line[] {
  const out: Line[] = [];
  let t = 6 + rnd() * 6;
  let i = 0;
  while (t < dur - 4) {
    const len = 2.5 + rnd() * 3.5;
    out.push({ text: `line ${i++} ${Math.round(t)}`, start: t, end: Math.min(dur - 0.5, t + len) });
    t += len + 0.4 + (rnd() < 0.08 ? 8 + rnd() * 8 : rnd() * 1.2);
  }
  return out;
}

/** One request to the fake server for audio [a, b]. */
async function fakeAI(song: Line[], a: number, b: number, signal?: AbortSignal): Promise<RawAlignedLine[]> {
  if (!CLEAN && rnd() < 0.04) await sleep(1e9, signal); // hangs
  const dropAt = !CLEAN && rnd() < 0.2 ? rnd() : -1;
  const took = 12 + 0.45 * (b - a) + rnd() * 6;
  if (dropAt >= 0) {
    await sleep(took * dropAt, signal);
    throw new TypeError('network error');
  }
  await sleep(took, signal);
  const stopAt = !CLEAN && rnd() < 0.15 ? a + (b - a) * 0.66 : b;
  return song.filter((l) => l.start >= a && l.end <= Math.min(b, stopAt)).map((l) => ({ text: l.text, start: l.start - a, end: l.end - a }));
}

function oldChunks(duration: number): AudioChunkSpec[] {
  const core = 55;
  const overlap = 4;
  if (duration <= core + overlap * 1.5) return [{ index: 0, startSec: 0, endSec: duration, coreStartSec: 0, coreEndSec: duration, durationSec: duration }];
  const out: AudioChunkSpec[] = [];
  let cs = 0;
  let i = 0;
  while (cs < duration - 0.1) {
    const ce = Math.min(duration, cs + core);
    const s = i === 0 ? 0 : Math.max(0, cs - overlap / 2);
    const e = ce >= duration - 0.1 ? duration : Math.min(duration, ce + overlap / 2);
    out.push({ index: i, startSec: s, endSec: e, coreStartSec: cs, coreEndSec: ce, durationSec: e - s });
    if (ce >= duration - 0.1) break;
    cs = ce;
    i++;
  }
  return out;
}
const oldNetwork = (e: unknown) => /failed to fetch|load failed|networkerror|network request failed|fetch failed|econnreset|socket hang up|body stream/i.test(String((e as Error)?.message));

async function runOld(song: Line[], dur: number): Promise<Line[] | 'failed' | 'stuck'> {
  // the batch queue re-ran the whole song up to 3 times
  for (let attempt = 0; attempt < 3; attempt++) {
    const ctrl = new AbortController();
    const stuck = sleep(900).then(() => 'stuck' as const); // a user gives up after 15 min
    const work = (async () => {
      const outs: Array<{ chunk: AudioChunkSpec; lines: RawAlignedLine[] }> = [];
      for (const c of oldChunks(dur)) {
        let lines: RawAlignedLine[] | null = null;
        for (let s = 0; s < 2 && !lines; s++) {
          try {
            lines = await fakeAI(song, c.startSec, c.endSec, ctrl.signal);
          } catch (e) {
            if (!oldNetwork(e)) throw e; // "network error" fell through here
          }
        }
        if (!lines) for (let u = 0; u < 3 && !lines; u++) lines = await fakeAI(song, c.startSec, c.endSec, ctrl.signal).catch((e) => (oldNetwork(e) ? null : Promise.reject(e)));
        if (!lines) throw new Error('failed');
        outs.push({ chunk: c, lines });
      }
      return mergeChunkTranscriptionLines(outs, dur) as Line[];
    })();
    const r = await Promise.race([work.catch(() => 'failed' as const), stuck]);
    ctrl.abort();
    if (r === 'stuck') return 'stuck';
    if (r !== 'failed') return r;
  }
  return 'failed';
}

async function runNew(song: Line[], dur: number): Promise<Line[] | 'failed'> {
  const ctrl = new AbortController();
  const ask = (c: AudioChunkSpec) =>
    transcribeResilient({
      fetch: async (url, init) => {
        const lines = await fakeAI(song, c.startSec, c.endSec, init.signal as AbortSignal);
        return new Response(JSON.stringify({ result: { lines } }), { headers: { 'content-type': 'application/json' } });
      },
      body: () => 'x',
      authHeaders: async () => ({}),
      consumeStream: async (r) => r.json(),
      signal: ctrl.signal,
      sleep: (ms) => sleep(ms / 1000),
      attemptTimeoutMs: 150 * S,
      deadlineMs: 360 * S,
    });
  const chunks = buildAudioChunks({ durationSec: dur, estimatedWavBytes: dur * 32000, maxChunkDurationSec: 55 });
  const res = await runPool(chunks.map((c) => () => ask(c).then((env) => ({ chunk: c, lines: (env.result?.lines || []) as RawAlignedLine[] }))), 3);
  const ok = res.filter((r) => r.status === 'fulfilled').map((r) => (r as PromiseFulfilledResult<{ chunk: AudioChunkSpec; lines: RawAlignedLine[] }>).value);
  if (!ok.length) return 'failed';
  let lines = (ok.length === 1 ? ok[0].lines.map((l) => l) : mergeChunkTranscriptionLines(ok, dur)) as RawAlignedLine[];
  const spans = findUncoveredVocalSpans(lines, song.map((l) => ({ start: l.start, end: l.end })), dur, { maxSpans: 3 });
  const reps = await runPool(spans.map((sp) => () => ask({ index: 1000, startSec: sp.start, endSec: sp.end, coreStartSec: sp.start, coreEndSec: sp.end, durationSec: sp.end - sp.start }).then((env) => ({ sp, lines: (env.result?.lines || []) as RawAlignedLine[] }))), 3);
  for (const r of reps) if (r.status === 'fulfilled') lines = [...lines, ...linesFromRepair(r.value.lines, r.value.sp, lines.map((l) => ({ text: String(l.text), start: Number(l.start), end: Number(l.end) })), dur)];
  return lines.map((l) => ({ text: String(l.text), start: Number(l.start), end: Number(l.end) })).sort((a, b) => a.start - b.start);
}

const coverage = (song: Line[], got: Line[]) => song.filter((l) => got.some((g) => g.text === l.text && Math.abs(g.start - l.start) < 0.01)).length / song.length;
const endOk = (song: Line[], got: Line[]) => got.some((g) => g.text === song[song.length - 1].text);

async function main() {
  void isNetworkFetchError;
  const N = 40;
  const rows: Record<string, { time: number[]; cov: number[]; failed: number; stuck: number; end: number }> = {
    old: { time: [], cov: [], failed: 0, stuck: 0, end: 0 },
    new: { time: [], cov: [], failed: 0, stuck: 0, end: 0 },
  };
  for (let i = 0; i < N; i++) {
    const dur = 120 + rnd() * 120;
    const song = makeSong(dur);
    for (const name of ['old', 'new'] as const) {
      const t0 = performance.now();
      const r = name === 'old' ? await runOld(song, dur) : await runNew(song, dur);
      const sec = (performance.now() - t0) / S;
      const row = rows[name];
      if (r === 'failed') row.failed++;
      else if (r === 'stuck') row.stuck++;
      else {
        row.time.push(sec);
        row.cov.push(coverage(song, r));
        if (endOk(song, r)) row.end++;
      }
    }
  }
  const med = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] ?? NaN;
  const avg = (a: number[]) => a.reduce((s, x) => s + x, 0) / Math.max(1, a.length);
  const out = Object.fromEntries(
    Object.entries(rows).map(([k, r]) => [
      k,
      {
        songs: N,
        finished: r.time.length,
        failed: r.failed,
        stuck: r.stuck,
        medianSec: Math.round(med(r.time)),
        avgSec: Math.round(avg(r.time)),
        lyricsFoundPct: Math.round(avg(r.cov) * 1000) / 10,
        endingPresentPct: Math.round((r.end / Math.max(1, r.time.length)) * 100),
      },
    ])
  );
  console.log(JSON.stringify(out, null, 1));
}
main();
