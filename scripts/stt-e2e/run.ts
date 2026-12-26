/**
 * Live end-to-end check of the free transcription ensemble on a real clip (2026-12-26):
 *   npx tsx scripts/stt-e2e/run.ts <clip16k.wav> [expected lyrics text file]
 * Calls the real services from this machine (no Gemini: that needs the app server's key):
 * Shazam, vocal isolation (Spleeter Space), Cloudflare Worker (turbo / whisper / nova-3 when
 * deployed), OVH, Hugging Face Spaces; then the free lyric search by the heard words, the ≥ 60 %
 * guard, and the official-lyrics snap onto the voted timing. Prints a JSON report.
 */
import { readFileSync } from 'node:fs';
import { planSttWindows, buildWindowPrompt, type FetchFn } from '../../src/utils/sttLadder.ts';
import { cloudflareAdapter, isolateVocals, ovhAdapter, spaceAdapter, type AsrAdapter } from '../../src/utils/sttAdapters.ts';
import { runSttEnsemble } from '../../src/utils/sttRun.ts';
import { searchFreeSources, fetchFreeLyrics } from '../../src/server/freeSttRoutes.ts';
import { focusOfficialLines, rankSongHits } from '../../src/utils/lyricsSources.ts';
import { heardMatchesOfficial, officialRef } from '../../src/utils/sttClient.ts';
import { transcriptToParsed } from '../../src/utils/transcriptionModels.ts';
import { buildShazamSamples } from '../../src/utils/shazamSignature.ts';
import { mergeOfficialIntoTimedLines } from '../../src/utils/songIdentify.ts';
import { shazamRecognize } from '../../src/server/songProviders.ts';
import type { AsrProviderId } from '../../src/utils/sttProviders.ts';

const [wavPath, expectedPath] = process.argv.slice(2);
const wav = readFileSync(wavPath);
const fetchFn: FetchFn = (u, i) => fetch(u, i);
const WORKER = 'https://ourstarplaylist-stt.ourstarplaylist.workers.dev';

function pcm16(buf: Buffer) {
  const rate = buf.readUInt32LE(24);
  let off = 12;
  while (off < buf.length - 8 && buf.toString('ascii', off, off + 4) !== 'data') off += 8 + buf.readUInt32LE(off + 4);
  const len = buf.readUInt32LE(off + 4);
  const n = Math.floor(Math.min(len, buf.length - off - 8) / 2);
  const ch = new Float32Array(n);
  for (let i = 0; i < n; i++) ch[i] = buf.readInt16LE(off + 8 + i * 2) / 32768;
  return { rate, ch, durationSec: n / rate };
}

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').split(/\s+/).filter(Boolean);
/** Word error rate (Levenshtein on words). */
function wer(ref: string, hyp: string): number {
  const r = words(ref);
  const h = words(hyp);
  const d = Array.from({ length: r.length + 1 }, (_, i) => [i, ...new Array(h.length).fill(0)]);
  for (let j = 1; j <= h.length; j++) d[0][j] = j;
  for (let i = 1; i <= r.length; i++) for (let j = 1; j <= h.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1));
  return r.length ? d[r.length][h.length] / r.length : 0;
}

async function main() {
  const report: Record<string, unknown> = {};
  const { rate, ch, durationSec } = pcm16(wav);
  report.durationSec = durationSec;

  // 1. Shazam
  try {
    const samples = buildShazamSamples([ch], rate);
    const sh = await shazamRecognize((u, i) => fetch(u, i), samples, { deadline: Date.now() + 25_000 });
    report.shazam = sh.match ? { title: sh.match.title, artist: sh.match.artist, speed: (sh as { speed?: number }).speed } : { match: null, error: (sh as { error?: string }).error };
  } catch (e) {
    report.shazam = { error: String(e).slice(0, 160) };
  }

  // 2. per-model answers (each alone) and the ensemble
  const health = await fetch(WORKER).then((r) => r.json()).catch(() => null) as { models?: string[] } | null;
  report.workerModels = health?.models;
  const ids: AsrProviderId[] = ['cf-whisper-turbo', ...(health?.models?.includes('nova-3') ? (['cf-nova-3'] as AsrProviderId[]) : []), 'hf-qwen3-asr-demo', 'ovh-whisper-turbo', 'hf-crisper-whisper-2', 'hf-whisper-large-v3', 'cf-whisper', 'hf-sensevoice'];
  const build = (id: AsrProviderId): AsrAdapter | null =>
    id.startsWith('cf-') ? cloudflareAdapter(id, { url: WORKER, fetchFn }) : id.startsWith('ovh-') ? ovhAdapter(id as 'ovh-whisper-turbo', { fetchFn }) : spaceAdapter(id, { fetchFn, timeoutMs: 60_000 });
  const adapters = ids.map(build).filter((a): a is AsrAdapter => Boolean(a));
  const blob = new Blob([new Uint8Array(wav)], { type: 'audio/wav' });
  const t0 = Date.now();
  const vocals = await isolateVocals(fetchFn, blob, { timeoutMs: 40_000 });
  report.vocalIsolation = vocals ? { ok: true, bytes: vocals.size, ms: Date.now() - t0 } : { ok: false };

  const windows = planSttWindows(durationSec);
  const ens = await runSttEnsemble({
    windows,
    adapters,
    parallel: 3,
    minAnswers: 3,
    prepareWindow: async () => ({ audio: blob, mime: 'audio/wav' }),
    promptFor: () => '',
    isolate: vocals ? async () => vocals : null,
    onLabel: (l) => console.error(l),
  });
  report.ensemble = { text: ens.transcript.text, contributors: ens.contributors, badge: ens.badge, lowConfidence: ens.lowConfidence, steps: ens.steps.map((s) => `${s.provider}:${s.ok ? 'ok' : s.kind}`) };

  // 3. find the song from the heard words + lyrics, ≥ 60 % guard
  const heard = ens.transcript.text;
  const hits = await searchFreeSources((u, i) => fetch(u, i), { heard });
  const shz = report.shazam as { title?: string; artist?: string };
  if (shz?.title) hits.push(...(await searchFreeSources((u, i) => fetch(u, i), { title: shz.title, artist: shz.artist })));
  let ranked = rankSongHits(hits, { heard, title: shz?.title, artist: shz?.artist });
  const lyrics = await fetchFreeLyrics((u, i) => fetch(u, i), ranked[0].hit, hits);
  report.lyricsFor = `${ranked[0].hit.title} - ${ranked[0].hit.artist}`;
  ranked = rankSongHits(hits, { heard, title: shz?.title, artist: shz?.artist }, (h) => (h === ranked[0].hit ? lyrics[0]?.plain : null));
  report.songId = ranked.slice(0, 3).map((r) => ({ title: r.hit.title, artist: r.hit.artist, sources: r.agree, score: r.score, coverage: r.coverage }));
  report.lyricsSources = lyrics.map((l) => `${l.source}${l.synced ? ' (synced)' : ''}`);
  const official = lyrics[0] ? { title: lyrics[0].title, artist: lyrics[0].artist, syncedLyrics: lyrics[0].synced, plainLyrics: lyrics[0].plain, songDurationSec: lyrics[0].durationSec } : null;
  const guard = heardMatchesOfficial(ens.transcript, officialRef(official), durationSec);
  report.officialGuard60 = guard;

  // 4. second pass with the official lyrics as the models' guide (what the app does once the song is known)
  let second = null as null | typeof ens;
  if (official) {
    const full = officialRef(official);
    const focused = focusOfficialLines(full?.plainLines || [], heard);
    report.focusedLines = focused;
    const ref = { synced: null, plainLines: focused, songDurationSec: null };
    second = await runSttEnsemble({
      windows,
      adapters,
      parallel: 3,
      minAnswers: 3,
      prepareWindow: async () => ({ audio: blob, mime: 'audio/wav' }),
      promptFor: (w) => buildWindowPrompt({ title: official.title, artist: official.artist, official: ref, window: w, durationSec }),
      isolate: vocals ? async () => vocals : null,
    }).catch(() => null);
    report.ensembleWithLyrics = second ? { text: second.transcript.text, contributors: second.contributors } : null;
  }
  const finalT = second || ens;
  const guard2 = Boolean(second && heardMatchesOfficial(second.transcript, officialRef(official), durationSec));
  report.officialGuard60SecondPass = guard2;
  const focusedText = ((report.focusedLines as string[] | undefined) || []).join('\n');
  const useOfficial = (guard || guard2) && focusedText;
  const parsed = transcriptToParsed(finalT.transcript, { officialLyrics: useOfficial ? focusedText : '', title: official?.title || '', artist: official?.artist || '' });
  const snapped = useOfficial ? mergeOfficialIntoTimedLines(parsed.lines, focusedText) : { lines: parsed.lines, wordsChanged: 0 };
  parsed.lines = snapped.lines;
  report.officialWordsSnapped = snapped.wordsChanged;
  report.final = parsed.lines.map((l) => `[${l.start.toFixed(2)}-${l.end.toFixed(2)}] ${l.text}`);
  if (expectedPath) {
    const expected = readFileSync(expectedPath, 'utf8');
    report.expected = expected.trim().split('\n');
    report.wer = { ensembleNoLyrics: Number(wer(expected, ens.transcript.text).toFixed(3)), ensembleWithLyrics: second ? Number(wer(expected, second.transcript.text).toFixed(3)) : null, final: Number(wer(expected, parsed.lines.map((l) => l.text).join(' ')).toFixed(3)) };
  }
  console.log(JSON.stringify(report, null, 1));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
