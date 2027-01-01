/**
 * Browser orchestration for multiple songs in one audio file (2026-12-31).
 *
 *  1. plan overlapping 12 s windows over the whole audio (planScanWindows);
 *  2. fingerprint each window with Shazam (server route /api/providers/shazam-scan), plus a
 *     speed-corrected pass for windows Shazam could not place (sped-up / slowed uploads) and an
 *     on-device landmark-database match (no network);
 *  3. find song-change points from the audio's own chroma (detectAcousticBoundaries) and group the
 *     windows into song sections (segmentSongSections);
 *  4. for every section run the full free recognition ensemble on the server (LRCLIB, NetEase,
 *     Genius, lyrics.ovh, iTunes, Deezer, MusicBrainz, file name, Gemini when a key exists) together
 *     with the audio votes from step 2, check the winner's free 30 s preview against the section's
 *     audio (preview fingerprint), and let voteSongEnsemble decide — one wrong engine is outvoted by
 *     the others;
 *  5. fetch the winning song's lyrics (synced preferred) and time them ONLY inside that section;
 *  6. merge every section's lines into one timeline tagged with songTitle / songArtist.
 *
 * Single-song audio returns `singleSong: true` and no lyrics replacement: the app keeps its old
 * single-song behaviour exactly.
 */
import { makeShazamSample, toMono16k, EDIT_SPEEDS } from './shazamSignature.ts';
import {
  planScanWindows,
  detectAcousticBoundaries,
  detectAcousticChanges,
  segmentSongSections,
  placeSectionLyrics,
  mergeSectionLyrics,
  hasMultipleSongs,
  mergeSameSongSections,
  sameSectionSong,
  type WindowResult,
  type SongSection,
  type MergedLyricLine,
  type SectionLyricsInput,
  type WindowRecognition,
} from './multiSong.ts';
import {
  voteSongEnsemble,
  type EngineVote,
  type EngineVoteResult,
  type EnsembleVerdict,
  type EnsembleEngineId,
  type EnsembleAlternative,
} from './songEnsemble.ts';
import {
  chromaFrames,
  chromaSimilarity,
  landmarkHashes,
  loadLocalFingerprintDb,
  addLocalFingerprint,
  matchLocalDatabase,
} from './audioFingerprint.ts';
import { providerAuthHeaders } from './providerClient';

export interface DecodedAudioLike {
  numberOfChannels: number;
  sampleRate: number;
  duration: number;
  getChannelData(channel: number): Float32Array;
}

export interface HeardLine {
  start: number;
  text: string;
}

export interface EngineStatusLike {
  engine: EnsembleEngineId;
  ok: boolean;
  detail: string;
  ms?: number;
}

export interface SectionReport extends SongSection {
  verdict?: EnsembleVerdict;
  votes?: EngineVoteResult[];
  statuses?: EngineStatusLike[];
  alternatives?: EnsembleAlternative[];
  note?: string;
  lyricProvider?: string;
  lyricLineCount?: number;
  lyricMatch?: number | null;
}

export interface MultiSongScanResult {
  sections: SectionReport[];
  /** Every section's timed lyrics on one timeline (empty for single-song audio). */
  lyrics: MergedLyricLine[];
  /** True when only one song was heard: the app must leave its existing lyrics alone. */
  singleSong: boolean;
  /** False when not a single window could be recognised (sections is then empty: nothing was changed). */
  recognised?: boolean;
  windows: WindowResult[];
  durationSec: number;
  /** Engines that were tried but could not vote, with the reason. */
  statuses: EngineStatusLike[];
}

export interface MultiSongScanOptions {
  audioBuffer: DecodedAudioLike;
  fileName?: string;
  /** The project's transcript (what is sung), used as "heard words" for lyric search + checking. */
  heardLines?: HeardLine[];
  onStage?: (stage: string) => void;
  /** Shazam scan time budget (ms). */
  deadlineMs?: number;
  maxWindows?: number;
  fetchFn?: typeof fetch;
  /** Waiting (tests pass an instant one). */
  sleepFn?: (ms: number) => Promise<void>;
}

interface ShazamScanWindow {
  windowIndex: number;
  atSec: number;
  match: { title: string; artist: string; coverArt?: string; url?: string; album?: string; speed?: number } | null;
  offsetSec: number | null;
  speed: number;
  error?: string;
}

interface PreviewResult {
  title: string;
  artist: string;
  score: number;
  offsetSec: number;
  url: string;
}

const HOP = 0.25;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function postJson<T>(fetchFn: typeof fetch, url: string, body: unknown): Promise<T> {
  const auth = await providerAuthHeaders();
  const resp = await fetchFn(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...auth }, body: JSON.stringify(body) });
  const text = await resp.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!resp.ok) {
    const msg = (json as { error?: string } | null)?.error || `Request failed (HTTP ${resp.status})`;
    throw new Error(msg);
  }
  return json as T;
}

async function scanShazamWindows(
  fetchFn: typeof fetch,
  windows: Array<{ windowIndex: number; atSec: number; samples: ReturnType<typeof makeShazamSample>[] }>,
  deadlineMs: number
): Promise<ShazamScanWindow[]> {
  const out = await scanShazamBatch(fetchFn, windows, deadlineMs);
  return out.windows;
}

/** One scan request, also returning how long Shazam asked this server to wait (rate limit). */
async function scanShazamBatch(
  fetchFn: typeof fetch,
  windows: Array<{ windowIndex: number; atSec: number; samples: ReturnType<typeof makeShazamSample>[] }>,
  deadlineMs: number
): Promise<{ windows: ShazamScanWindow[]; backoffMs: number }> {
  const payload = { windows: windows.map((w) => ({ windowIndex: w.windowIndex, atSec: w.atSec, samples: w.samples.filter(Boolean) })), deadlineMs };
  const out = await postJson<{ windows?: ShazamScanWindow[]; backoffMs?: number }>(fetchFn, '/api/providers/shazam-scan', payload);
  return { windows: Array.isArray(out.windows) ? out.windows : [], backoffMs: Math.max(0, Number(out.backoffMs) || 0) };
}

function shazamVote(engine: EnsembleEngineId, w: ShazamScanWindow): EngineVote | null {
  if (!w.match || !w.match.title) return null;
  return {
    engine,
    title: w.match.title,
    artist: w.match.artist || '',
    confidence: engine === 'shazam' ? 0.92 : 0.86,
    via: 'audio-fingerprint',
    ...(w.match.coverArt ? { coverArt: w.match.coverArt } : {}),
    ...(typeof w.offsetSec === 'number' ? { songSecAtWindow: w.offsetSec } : {}),
    speed: w.speed && w.speed > 0 ? w.speed : 1,
    ...(w.match.url ? { url: w.match.url } : {}),
  };
}

/** Chroma of a free 30 s preview (cached per URL); null when it cannot be loaded/decoded. */
const previewChromaCache = new Map<string, Float32Array[] | null>();

async function loadPreviewChroma(fetchFn: typeof fetch, url: string): Promise<Float32Array[] | null> {
  if (previewChromaCache.has(url)) return previewChromaCache.get(url) ?? null;
  let chroma: Float32Array[] | null = null;
  try {
    const resp = await fetchFn(`/api/song-ensemble/preview?url=${encodeURIComponent(url)}`);
    if (resp.ok) {
      const buf = await resp.arrayBuffer();
      const Offline: typeof OfflineAudioContext | undefined = (globalThis as { OfflineAudioContext?: typeof OfflineAudioContext }).OfflineAudioContext;
      if (Offline && buf.byteLength > 1000) {
        const ctx = new Offline(1, 1, 44100);
        const decoded = await ctx.decodeAudioData(buf);
        const pcm = toMono16k([decoded.getChannelData(0)], decoded.sampleRate, { speed: 1 });
        chroma = chromaFrames(pcm, 16000, { hopSec: HOP });
      }
    }
  } catch {
    chroma = null;
  }
  previewChromaCache.set(url, chroma);
  return chroma;
}

/** Does the section's audio match one of the candidates' free previews? (preview fingerprint engine) */
async function previewFingerprintVotes(fetchFn: typeof fetch, sectionChroma: Float32Array[], votes: EngineVote[]): Promise<PreviewResult[]> {
  const withPreview = new Map<string, EngineVote>();
  for (const v of votes) {
    if (v.previewUrl && v.title) {
      const key = `${v.title.toLowerCase()}|${(v.artist || '').toLowerCase()}`;
      if (!withPreview.has(key)) withPreview.set(key, v);
    }
  }
  if (withPreview.size === 0 || sectionChroma.length < 12) return [];
  const results: PreviewResult[] = [];
  for (const v of [...withPreview.values()].slice(0, 3)) {
    const ref = await loadPreviewChroma(fetchFn, v.previewUrl!);
    if (!ref || ref.length < 12) continue;
    const m = chromaSimilarity(sectionChroma, ref, HOP, 20);
    if (m.score >= 0.6 && m.frames >= 12) {
      results.push({ title: v.title, artist: v.artist || '', score: m.score, offsetSec: m.offsetSec, url: v.previewUrl! });
    }
  }
  results.sort((a, b) => b.score - a.score);
  // only the best preview match votes, so two similar candidates cannot both "confirm"
  return results.slice(0, 1);
}

function heardInRange(lines: HeardLine[] | undefined, start: number, end: number): string {
  if (!lines || lines.length === 0) return '';
  return lines
    .filter((l) => l && typeof l.text === 'string' && l.text.trim() && l.start >= start - 0.75 && l.start < end)
    .map((l) => l.text.trim())
    .join('\n')
    .slice(0, 3000);
}

/**
 * Scan the whole audio for songs. See the file header for the steps. Network calls all go through
 * the app's own server routes (never to Shazam / LRCLIB etc. from the browser).
 */
export async function scanMultiSong(opts: MultiSongScanOptions): Promise<MultiSongScanResult> {
  const fetchFn = opts.fetchFn || fetch;
  const buf = opts.audioBuffer;
  const duration = Number(buf.duration) || (buf.numberOfChannels ? buf.getChannelData(0).length / buf.sampleRate : 0);
  const channels: ArrayLike<number>[] = [];
  for (let c = 0; c < buf.numberOfChannels; c++) channels.push(buf.getChannelData(c));
  const stage = (s: string) => {
    try {
      opts.onStage?.(s);
    } catch {
      /* a UI callback must never break the scan */
    }
  };
  const plan = planScanWindows(duration, { maxWindows: opts.maxWindows ?? 14 });
  if (plan.length === 0) return { sections: [], lyrics: [], singleSong: true, recognised: false, windows: [], durationSec: duration, statuses: [] };

  // 1 — the audio's own chroma: song-change points + a fingerprint of every window
  stage('Listening for song changes…');
  const pcmAll = toMono16k(channels, buf.sampleRate, { speed: 1 });
  const chromaAll = duration <= 900 ? chromaFrames(pcmAll, 16000, { hopSec: HOP }) : [];
  const acousticChanges = chromaAll.length > 8 ? detectAcousticChanges(chromaAll, HOP, { compareSec: 5, minGapSec: 12 }) : [];
  const acousticBoundaries = acousticChanges.map((c) => c.time);
  const chromaOfWindow = (atSec: number, sampleSec: number): Float32Array[] => {
    const from = Math.max(0, Math.round(atSec / HOP));
    const to = Math.min(chromaAll.length, Math.round((atSec + sampleSec) / HOP));
    return chromaAll.slice(from, Math.max(from, to));
  };

  // 2 — Shazam on every window at its uploaded speed
  stage(`Shazam is listening to ${plan.length} windows…`);
  const pass1 = await scanShazamBatch(
    fetchFn,
    plan.map((w) => ({ windowIndex: w.index, atSec: w.atSec, samples: [makeShazamSample(channels, buf.sampleRate, w.atSec, 1, w.sampleSec)] })),
    opts.deadlineMs ?? 60_000
  ).catch(() => ({ windows: [] as ShazamScanWindow[], backoffMs: 0 }));
  const byIndex = new Map<number, ShazamScanWindow>();
  for (const r of pass1.windows) byIndex.set(r.windowIndex, r);

  // 2a — windows Shazam could not answer (it asked to slow down, or the time budget ran out):
  // ask again for exactly those, after the wait Shazam asked for. A rate-limited second half used
  // to stay unanswered and be handed to the first song, so a two-song file came back as one song.
  const errored = plan.filter((w) => {
    const r = byIndex.get(w.index);
    return !r || (!r.match && Boolean(r.error));
  });
  if (errored.length) {
    const waitMs = Math.min(9000, Math.max(2500, pass1.backoffMs));
    stage(`Shazam asked to slow down — retrying ${errored.length} window${errored.length === 1 ? '' : 's'}…`);
    await (opts.sleepFn || sleep)(waitMs);
    const again = await scanShazamBatch(
      fetchFn,
      errored.map((w) => ({ windowIndex: w.index, atSec: w.atSec, samples: [makeShazamSample(channels, buf.sampleRate, w.atSec, 1, w.sampleSec)] })),
      45_000
    ).catch(() => ({ windows: [] as ShazamScanWindow[], backoffMs: 0 }));
    for (const r of again.windows) {
      const prev = byIndex.get(r.windowIndex);
      if (r.match || !prev) byIndex.set(r.windowIndex, r);
    }
  }

  // 2b — sped-up / slowed audio (nightcore, pitched edits): Shazam cannot tag these at their own
  // speed, so work out the file's speed ONCE (one missed window tried at every edit speed in one
  // request) and re-tag EVERY window that missed at that speed. Before, only the first three
  // missed windows were retried and only at ×1.25 / ×0.85, so a ×1.15 two-song medley lost a
  // whole song and was reported as one song (or as four copies of the other one).
  const missed = plan.filter((w) => !byIndex.get(w.index)?.match);
  const speedResults = new Map<number, ShazamScanWindow>();
  let fileSpeed = 1;
  if (missed.length) {
    stage('Shazam is re-checking sped-up / slowed audio…');
    for (const probe of pickSpeedProbes(missed)) {
      const samples = EDIT_SPEEDS.map((sp) => makeShazamSample(channels, buf.sampleRate, probe.atSec, sp, probe.sampleSec));
      if (!samples.some(Boolean)) continue;
      const res = await scanShazamWindows(fetchFn, [{ windowIndex: probe.index, atSec: probe.atSec, samples }], 45_000).catch(() => [] as ShazamScanWindow[]);
      const hit = res.find((r) => r.match && r.match.title);
      if (!hit) continue;
      fileSpeed = hit.speed && hit.speed > 0.5 ? hit.speed : 1;
      speedResults.set(probe.index, hit);
      break;
    }
    const rest = missed.filter((w) => !speedResults.has(w.index));
    if (fileSpeed !== 1 && rest.length) {
      const retry = await scanShazamWindows(
        fetchFn,
        rest.map((w) => ({ windowIndex: w.index, atSec: w.atSec, samples: [makeShazamSample(channels, buf.sampleRate, w.atSec, fileSpeed, w.sampleSec)] })),
        60_000
      ).catch(() => [] as ShazamScanWindow[]);
      for (const r of retry) if (r.match && r.match.title) speedResults.set(r.windowIndex, r);
    }
    // the file is sped up, yet some windows were tagged at their own speed: Shazam was naming a
    // nightcore re-upload of the song (same title, the channel as "artist") instead of the song.
    // Re-tag those at the file's speed too, so every part of the file is named the same way.
    if (fileSpeed !== 1) {
      const plainMatched = plan.filter((w) => byIndex.get(w.index)?.match && !speedResults.has(w.index));
      if (plainMatched.length) {
        const retry = await scanShazamWindows(
          fetchFn,
          plainMatched.map((w) => ({ windowIndex: w.index, atSec: w.atSec, samples: [makeShazamSample(channels, buf.sampleRate, w.atSec, fileSpeed, w.sampleSec)] })),
          60_000
        ).catch(() => [] as ShazamScanWindow[]);
        for (const r of retry) if (r.match && r.match.title) speedResults.set(r.windowIndex, r);
      }
    }
  }

  // on-device landmark database (no network): only when this device has songs stored
  const localDb = loadLocalFingerprintDb();
  const windowVotes = new Map<number, EngineVote[]>();
  const windowSpeeds = new Map<number, number>();
  const windows: WindowResult[] = [];
  const recordWindow = (
    w: { index: number; atSec: number; sampleSec: number; endSec: number },
    plain: ShazamScanWindow | undefined,
    speedHit: ShazamScanWindow | undefined,
    error?: string,
    withLocal = true
  ): WindowResult => {
    const votes: EngineVote[] = [];
    const v1 = plain ? shazamVote('shazam', plain) : null;
    const v2 = speedHit ? shazamVote('shazam-speed', speedHit) : null;
    // when the corrected tag and the as-uploaded tag disagree (a sped-up re-upload by another
    // channel), the corrected one names the actual song: keep only that vote
    const correctedWins = Boolean(v2 && v1 && !sameSectionSong({ title: v1.title, artist: v1.artist || '' }, { title: v2.title, artist: v2.artist || '' }));
    if (v1 && !correctedWins) votes.push(v1);
    if (v2) votes.push(v2);
    windowSpeeds.set(w.index, v2 && speedHit ? (speedHit.speed > 0.5 ? speedHit.speed : fileSpeed) : 1);
    if (withLocal && localDb.length) {
      try {
        const pcm = toMono16k(channels, buf.sampleRate, { startSec: w.atSec, durationSec: w.sampleSec, speed: 1 });
        const hit = matchLocalDatabase(landmarkHashes(pcm, 16000), localDb);
        if (hit) {
          votes.push({
            engine: 'local-fingerprint',
            title: hit.entry.title,
            artist: hit.entry.artist,
            confidence: Math.min(0.92, 0.55 + hit.score * 4 + Math.min(0.2, hit.count / 100)),
            via: 'local-fingerprint-db',
            songSecAtWindow: hit.offsetSec,
            speed: 1,
          });
        }
      } catch {
        /* hashing failed on this window: other engines still vote */
      }
    }
    windowVotes.set(w.index, votes);
    const verdict = voteSongEnsemble(votes);
    const song: WindowRecognition | null = verdict
      ? {
          title: verdict.title,
          artist: verdict.artist,
          confidence: verdict.score,
          engines: verdict.engines,
          ...(verdict.songSecAtWindow != null ? { songSecAtWindow: verdict.songSecAtWindow } : {}),
          ...(verdict.speed ? { speed: verdict.speed } : {}),
        }
      : null;
    const rec: WindowResult = {
      windowIndex: w.index,
      atSec: w.atSec,
      sampleSec: w.sampleSec,
      endSec: w.endSec,
      song,
      ...(error && !song ? { error } : {}),
    };
    windows.push(rec);
    return rec;
  };
  for (const w of plan) {
    const plain = byIndex.get(w.index);
    recordWindow(w, plain, speedResults.get(w.index), plain?.error);
  }

  // 3 — group the windows into song sections
  stage('Grouping the songs…');
  const sections = segmentSongSections(windows, { durationSec: duration, acousticBoundaries, acousticChanges });
  if (sections.length === 0) {
    return { sections: [], lyrics: [], singleSong: true, recognised: false, windows, durationSec: duration, statuses: [] };
  }

  // 4 — full ensemble per section (server engines + audio votes + preview fingerprint)
  const reports: SectionReport[] = sections.map((s) => ({ ...s }));
  const allStatuses: EngineStatusLike[] = [];
  const manySections = sections.length > 1;

  for (let i = 0; i < reports.length; i++) {
    const sec = reports[i];
    const clientVotes: EngineVote[] = [];
    for (const wi of sec.windows) for (const v of windowVotes.get(wi) || []) clientVotes.push(v);
    const heard = heardInRange(opts.heardLines, sec.start, sec.end);

    // a second Shazam tag at a different point of this section confirms (or contradicts) its song
    if (manySections && sec.end - sec.start >= 20) {
      const sampleSec = 12;
      const altAt = Math.min(Math.max(0, duration - sampleSec), sec.start + Math.min(sampleSec + 6, Math.max(sampleSec, (sec.end - sec.start) * 0.55)));
      const altSample = makeShazamSample(channels, buf.sampleRate, altAt, fileSpeed, sampleSec);
      if (altSample) {
        try {
          const alt = await scanShazamWindows(fetchFn, [{ windowIndex: 100 + i, atSec: altAt, samples: [altSample] }], 15_000);
          const hit = alt[0];
          if (hit && hit.match) {
            const v = shazamVote('shazam-alt', hit);
            if (v) clientVotes.push(v);
          }
        } catch {
          /* the confirmation tag is optional */
        }
      }
    }

    stage(`Checking ${sec.title || 'the song'} with every engine…`);
    const voteBody: Record<string, unknown> = {
      title: sec.title || '',
      artist: sec.artist || '',
      heard,
      durationSec: Number((sec.end - sec.start).toFixed(2)),
      fileName: opts.fileName || '',
      // the file name of a medley ("Song A x Song B") names every song in it: it cannot tell the
      // parts apart, so it must not vote on which song a single part is
      ...(manySections ? { skip: ['filename'] } : {}),
    };
    let serverVotes: EngineVote[] = [];
    let statuses: EngineStatusLike[] = [];
    try {
      const res = await postJson<{ votes?: EngineVote[]; statuses?: EngineStatusLike[] }>(fetchFn, '/api/song-ensemble/vote', voteBody);
      serverVotes = Array.isArray(res.votes) ? res.votes : [];
      statuses = Array.isArray(res.statuses) ? res.statuses : [];
    } catch (err) {
      statuses = [{ engine: 'lrclib', ok: false, detail: err instanceof Error ? err.message : 'ensemble request failed' }];
    }
    let votes: EngineVote[] = [...clientVotes, ...serverVotes];
    let verdict = voteSongEnsemble(votes);

    // preview fingerprint: compare this section's audio with the winner's / alternatives' free previews
    if (manySections) {
      const anchorWindow = windows.find((w) => w.windowIndex === sec.windows[0]) || windows[0];
      const secChroma = anchorWindow ? chromaOfWindow(anchorWindow.atSec, anchorWindow.sampleSec) : [];
      if (secChroma.length >= 12 && verdict) {
        try {
          const previews = await previewFingerprintVotes(fetchFn, secChroma, votes);
          if (previews.length) {
            const p = previews[0];
            votes = [...votes, { engine: 'preview-fingerprint', title: p.title, artist: p.artist, confidence: Math.max(0.6, Math.min(0.95, p.score)), via: 'preview-audio-match' }];
            verdict = voteSongEnsemble(votes);
          }
        } catch {
          /* previews unavailable: the other engines still decided */
        }
      }
    }

    if (verdict) {
      const before = { title: sec.title, artist: sec.artist };
      sec.title = verdict.title;
      sec.artist = verdict.artist;
      sec.confidence = verdict.score;
      sec.engines = verdict.engines;
      sec.verdict = verdict;
      sec.votes = verdict.votes;
      sec.alternatives = verdict.alternatives;
      sec.note = verdict.note;
      if (verdict.coverArt) sec.coverArt = verdict.coverArt;
      if (verdict.lrclibId) sec.lrclibId = verdict.lrclibId;
      // song position at the section start: from the earliest fingerprint vote for the winning song
      // in this section (songSecAtWindow is the song position at that window's start)
      let mapped = false;
      for (const wi of [...sec.windows].sort((a, b) => a - b)) {
        const w = windows.find((x) => x.windowIndex === wi);
        if (!w) continue;
        const hit = (windowVotes.get(wi) || []).find(
          (v) => typeof v.songSecAtWindow === 'number' && (v.engine === 'shazam' || v.engine === 'shazam-speed' || v.engine === 'local-fingerprint') && verdict.votes.some((x) => x.agrees && x.engine === v.engine && x.title === v.title)
        );
        if (!hit || hit.songSecAtWindow == null) continue;
        const sp = hit.speed && hit.speed > 0 ? hit.speed : 1;
        sec.songSecAtStart = Math.max(0, Number((hit.songSecAtWindow - (w.atSec - sec.start) * sp).toFixed(2)));
        sec.speed = sp;
        mapped = true;
        break;
      }
      if (!mapped && verdict.songSecAtWindow != null) {
        sec.songSecAtStart = Math.max(0, Number(verdict.songSecAtWindow.toFixed(2)));
        sec.speed = verdict.speed && verdict.speed > 0 ? verdict.speed : 1;
      }
      void before;
    }
    sec.statuses = statuses;
    allStatuses.push(...statuses);
  }

  // 4b — the votes can show that two neighbouring parts are the same song after all (Shazam first
  // named one of them differently): join them before timing any lyrics, so a song is never
  // listed twice with half its lyrics in each copy.
  const finalReports = mergeSameSongSections(reports);
  const single = !hasMultipleSongs(finalReports);

  // 5 — every song's lyrics, timed only inside its own part
  const lyricsInputs: SectionLyricsInput[] = [];
  for (const sec of finalReports) {
    const verdict = sec.verdict;
    if (!verdict || !verdict.title || (single && verdict.confidence === 'low')) continue;
    const heard = heardInRange(opts.heardLines, sec.start, sec.end);
    stage(`Fetching lyrics for ${verdict.title}…`);
    try {
      const res = await postJson<{ lyrics?: { provider: string; title: string; artist: string; syncedLyrics: string | null; plainLyrics: string | null; synced: Array<{ time: number; text: string }>; lyricMatch?: number | null; durationSec?: number } | null }>(
        fetchFn,
        '/api/song-ensemble/lyrics',
        { title: verdict.title, artist: verdict.artist, heard, durationSec: Number((sec.end - sec.start).toFixed(2)) }
      );
      const lyr = res.lyrics;
      if (lyr) {
        const plain = lyr.plainLyrics ? lyr.plainLyrics.split(/\r?\n/).map((l) => l.trim()).filter(Boolean) : [];
        const lines = placeSectionLyrics(sec, { synced: lyr.synced && lyr.synced.length >= 2 ? lyr.synced : null, plain });
        if (lines.length) {
          lyricsInputs.push({ sectionId: sec.id, lines });
          sec.lyricProvider = lyr.provider;
          sec.lyricLineCount = lines.length;
          sec.lyricMatch = lyr.lyricMatch ?? null;
          if (lyr.provider === 'lrclib' || lyr.provider === 'netease' || lyr.provider === 'genius' || lyr.provider === 'lyricsovh') sec.lyricsProvider = lyr.provider;
        }
      }
    } catch {
      /* no lyrics for this section: its part simply has no lines */
    }
    // remember this song's landmarks on this device for offline recognition next time
    try {
      if (verdict.confidence !== 'low') {
        const pcm = toMono16k(channels, buf.sampleRate, { startSec: sec.start, durationSec: Math.min(12, sec.end - sec.start), speed: 1 });
        if (pcm.length > 16000 * 4) addLocalFingerprint({ title: verdict.title, artist: verdict.artist, durationSec: Math.round(sec.end - sec.start), hashes: landmarkHashes(pcm, 16000) });
      }
    } catch {
      /* storage may be full / unavailable */
    }
  }

  // 6 — one timeline for the preview / export
  const lyrics = single ? [] : mergeSectionLyrics(finalReports, lyricsInputs);
  stage(single ? 'One song in this audio' : `${finalReports.length} songs found in this audio`);
  return { sections: finalReports, lyrics, singleSong: single, recognised: true, windows, durationSec: duration, statuses: allStatuses };
}

/**
 * Which missed windows to try at the edit speeds: the middle of the longest run of missed windows
 * first (most likely to be music that Shazam simply could not tag at its own speed), then the
 * middle of the second-longest run (e.g. the other half of a two-song medley, in case the first
 * pick was a spoken intro or a gap).
 */
export function pickSpeedProbes<T extends { index: number; atSec: number; sampleSec: number }>(missed: T[]): T[] {
  const runs: T[][] = [];
  for (const w of [...missed].sort((a, b) => a.index - b.index)) {
    const last = runs[runs.length - 1];
    if (last && w.index === last[last.length - 1].index + 1) last.push(w);
    else runs.push([w]);
  }
  return runs
    .slice()
    .sort((a, b) => b.length - a.length)
    .slice(0, 2)
    .map((run) => run[Math.floor((run.length - 1) / 2)]);
}

/** Compact form saved on the project (no votes / statuses). */
export function sectionsForProject(reports: SectionReport[]): Array<{ id: string; start: number; end: number; title: string; artist: string; confidence: number; engines: string[]; coverArt?: string; lyricsProvider?: string; score?: number }> {
  return reports.map((s) => ({
    id: s.id,
    start: s.start,
    end: s.end,
    title: s.title,
    artist: s.artist,
    confidence: s.confidence,
    engines: s.engines,
    ...(s.coverArt ? { coverArt: s.coverArt } : {}),
    ...(s.lyricsProvider ? { lyricsProvider: s.lyricsProvider } : {}),
  }));
}
