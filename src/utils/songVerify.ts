/**
 * "Find the REAL song" — identification that never presents a made-up song.
 *
 * Gemini (with Google Search grounding) only *suggests* songs. A suggestion is accepted only when a
 * real, free lyrics database confirms it:
 *
 *   - LRCLIB (https://lrclib.net, free, no key): the track's duration must be within ±4 s of the
 *     uploaded audio AND the words transcribed from the audio must appear, in order, in its lyrics
 *     (≥ 50 % of the snippet's words). A sped-up / slowed edit or a clip (length off by more than
 *     4 s) is accepted only on much stronger word evidence (≥ 75 % of at least 10 words).
 *   - lyrics.ovh (free, no key) is a text-only fallback and must pass the same in-order overlap check
 *     (with a longer snippet, since it has no duration to check).
 *
 * When nothing verifies, the result is "not identified" and the app keeps the plain transcription:
 * no title, artist or lyrics that a real source did not confirm are ever shown as the song.
 *
 * Everything network-bound takes an injectable `fetchFn` / Gemini callbacks so node:test can mock
 * them. Timing is NOT touched here (except LRCLIB's own synced timestamps, passed through as-is).
 */
import { normToken } from './syncCore.ts';
import { phoneticSimilarity } from './lyricReconcile.ts';

/* ----------------------------------------- Types ----------------------------------------- */

export type SongCandidateOrigin = 'user' | 'shazam' | 'genius' | 'grounded-audio' | 'grounded-lyrics' | 'audio' | 'filename';

export interface SongIdCandidate {
  title: string;
  artist: string;
  /** 0..1 how sure the suggester is (1 for what the user typed). */
  confidence: number;
  origin: SongCandidateOrigin;
}

/** What one grounded Gemini identification pass returned. */
export interface GroundedIdentifyResult {
  candidates: SongIdCandidate[];
  /** Web pages Google Search grounding used (groundingChunks[].web.uri). */
  sourceUrls: string[];
  /** Lines Gemini heard in the audio (only for the audio pass). */
  heardLyrics?: string;
}

export interface LrclibRecord {
  id?: number;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  instrumental?: boolean;
  syncedLyrics?: string | null;
  plainLyrics?: string | null;
}

export type VerifySource = 'LRCLIB' | 'lyrics.ovh';

export type RejectReason = 'no_lyrics' | 'no_duration' | 'duration_mismatch' | 'lyrics_mismatch' | 'no_snippet';

export interface CandidateCheck {
  ok: boolean;
  reason?: RejectReason;
  /** |candidate duration − audio duration| in seconds (null when unknown). */
  durationDelta: number | null;
  /** 0..1 share of the snippet's words found in order in the candidate's lyrics. */
  overlap: number;
  /** Accepted as an edit of the song (sped up / slowed / a clip): its length differs, its words match. */
  edit?: boolean;
}

export interface VerifiedSong {
  status: 'verified';
  title: string;
  artist: string;
  album: string;
  source: VerifySource;
  /** Which suggestion led to it. */
  origin: SongCandidateOrigin;
  overlap: number;
  durationDelta: number | null;
  /** The upload is an edit of this song (sped up / slowed / a clip): its synced times need fitting. */
  edit?: boolean;
  lrclib: LrclibRecord | null;
  /** Authoritative lyric text (LRCLIB plainLyrics, or the LRC text without times, or lyrics.ovh). */
  plainLyrics: string;
  /** LRCLIB synced lyrics, when present (its own timestamps, usable as-is). */
  syncedLyrics: string | null;
  sourceUrls: string[];
}

export interface NotIdentified {
  status: 'not_identified';
  sourceUrls: string[];
  /** Why each tried candidate was rejected (for logs / debugging, never shown as the song). */
  rejected: Array<{ title: string; artist: string; reason: RejectReason | 'not_found' }>;
}

export type SongVerification = VerifiedSong | NotIdentified;

export type FetchFn = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}>;

/* --------------------------------------- Constants --------------------------------------- */

export const DURATION_TOLERANCE_SEC = 4;
/**
 * Sped-up / slowed / nightcore edits and short clips of a song are much shorter or longer than the
 * original, so the ±4 s check alone threw their real lyrics away and left only a transcription of
 * pitched vocals. Such an edit is accepted when the words match strongly and the length fits an
 * edit: anything shorter (a clip, a sped-up version) or up to this much longer (a slowed version).
 */
export const EDIT_MAX_SLOWDOWN = 1 / 0.7;
/** Lyric evidence an edit needs instead of a matching length (in-order share of the snippet). */
export const EDIT_OVERLAP_THRESHOLD = 0.75;
/** ...measured on at least this many transcribed words. */
export const EDIT_MIN_SNIPPET_WORDS = 10;
/** A long snippet (this many words) needs less in-order share: chance matches do not add up over it. */
export const LONG_SNIPPET_WORDS = 20;
export const EDIT_OVERLAP_THRESHOLD_LONG = 0.6;
export const SNIPPET_OVERLAP_THRESHOLD = 0.5;
/** Fewer transcribed words than this cannot verify anything (instrumental / failed transcription). */
export const MIN_SNIPPET_WORDS = 5;
/** lyrics.ovh has no duration, so it needs a longer snippet to be trusted. */
export const MIN_SNIPPET_WORDS_TEXT_ONLY = 10;
export const SNIPPET_MAX_WORDS = 50;
/** How many suggested songs are checked against LRCLIB. */
export const MAX_CANDIDATES = 4;

const LRCLIB_BASE = 'https://lrclib.net/api';
const LYRICS_OVH_BASE = 'https://api.lyrics.ovh/v1';
export const LRCLIB_USER_AGENT = 'starplaylist lyric video app v1.0 (https://github.com/ourwaterfall/starplaylist)';

/* ------------------------------------- Text matching ------------------------------------- */

/** Lyric words, normalized; [Chorus] / (ad-lib) tags and LRC timestamps removed. */
export function lyricWords(text: string): string[] {
  return String(text || '')
    .replace(/\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/g, ' ')
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .split(/\s+/)
    .map(normToken)
    .filter((t) => t.length > 0);
}

function editDistanceAtMost1(a: string, b: string): boolean {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < la && j < lb) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (la > lb) i++;
    else if (lb > la) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (la - i) + (lb - j) <= 1;
}

/** Same word, allowing one-letter mishearings / spellings on longer words ("gonna"/"gona"). */
export function fuzzyWordEqual(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length >= 4 && b.length >= 4) return editDistanceAtMost1(a, b) || phoneticSimilarity(a, b) >= 0.8;
  return false;
}

/**
 * Share (0..1) of the snippet's words found IN ORDER in the lyrics, measured on the best local
 * alignment (Smith–Waterman: match +1, skipped word −0.35). Scattered hits of common words across
 * a different song's lyrics do not add up, because every gap between them costs.
 */
export function inOrderOverlap(snippet: string, lyrics: string): number {
  const a = lyricWords(snippet);
  const b = lyricWords(lyrics);
  if (a.length === 0 || b.length === 0) return 0;
  const GAP = 0.35;
  const MISMATCH = 0.5;
  const m = b.length;
  let prevScore = new Float64Array(m + 1);
  let prevHits = new Int32Array(m + 1);
  let curScore = new Float64Array(m + 1);
  let curHits = new Int32Array(m + 1);
  let bestScore = 0;
  let bestHits = 0;
  for (let i = 1; i <= a.length; i++) {
    curScore[0] = 0;
    curHits[0] = 0;
    for (let j = 1; j <= m; j++) {
      const eq = fuzzyWordEqual(a[i - 1], b[j - 1]);
      let s = prevScore[j - 1] + (eq ? 1 : -MISMATCH);
      let h = prevHits[j - 1] + (eq ? 1 : 0);
      const up = prevScore[j] - GAP; // snippet word not in lyrics (misheard / ad-lib)
      if (up > s) {
        s = up;
        h = prevHits[j];
      }
      const left = curScore[j - 1] - GAP; // lyric word not heard
      if (left > s) {
        s = left;
        h = curHits[j - 1];
      }
      if (s <= 0) {
        s = 0;
        h = 0;
      }
      curScore[j] = s;
      curHits[j] = h;
      if (s > bestScore || (s === bestScore && h > bestHits)) {
        bestScore = s;
        bestHits = h;
      }
    }
    [prevScore, curScore] = [curScore, prevScore];
    [prevHits, curHits] = [curHits, prevHits];
  }
  return Math.max(0, Math.min(1, bestHits / a.length));
}

/** The first sung words of a transcript (in order, repeats kept), as the verification fingerprint. */
export function buildVerificationSnippet(transcript: string, maxWords = SNIPPET_MAX_WORDS): string {
  const out: string[] = [];
  for (const line of String(transcript || '').split(/\r?\n/)) {
    const cleaned = line.replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').trim();
    if (!cleaned) continue;
    const words = cleaned.split(/\s+/).filter((w) => normToken(w));
    if (words.length === 0) continue;
    const room = maxWords - out.reduce((n, l) => n + l.split(/\s+/).length, 0);
    if (room <= 0) break;
    out.push(words.slice(0, room).join(' '));
  }
  return out.join('\n');
}

/** Plain lyric text of an LRC body. */
export function lrcBodyToPlain(lrc: string): string {
  return String(lrc || '')
    .split(/\r?\n/)
    .map((l) => l.replace(/\[[^\]]*\]/g, '').trim())
    .filter(Boolean)
    .join('\n');
}

export function lrclibLyricsText(c: LrclibRecord): string {
  if (c.plainLyrics && c.plainLyrics.trim()) return c.plainLyrics;
  if (c.syncedLyrics && c.syncedLyrics.trim()) return lrcBodyToPlain(c.syncedLyrics);
  return '';
}

/* -------------------------------------- Verification ------------------------------------- */

/** Accept an LRCLIB track only when its duration AND its lyrics match the uploaded audio. */
export function checkLrclibCandidate(
  c: LrclibRecord,
  params: { audioDurationSec: number; snippet: string }
): CandidateCheck {
  const lyrics = c.instrumental ? '' : lrclibLyricsText(c);
  const duration = Number(c.duration);
  const durationDelta =
    Number.isFinite(duration) && duration > 0 && params.audioDurationSec > 0 ? Math.abs(duration - params.audioDurationSec) : null;
  if (!lyrics) return { ok: false, reason: 'no_lyrics', durationDelta, overlap: 0 };
  if (lyricWords(params.snippet).length < MIN_SNIPPET_WORDS) return { ok: false, reason: 'no_snippet', durationDelta, overlap: 0 };
  if (durationDelta === null) return { ok: false, reason: 'no_duration', durationDelta, overlap: 0 };
  const overlap = inOrderOverlap(params.snippet, lyrics);
  if (durationDelta > DURATION_TOLERANCE_SEC) {
    const fitsEdit = params.audioDurationSec <= duration * EDIT_MAX_SLOWDOWN;
    // (Dec 2026) a clip's AI transcript of sung, sped-up / pitched vocals mishears a third of the
    // words; a long snippet still matching in order (well above what another song's lyrics give)
    // is the song. 0.75 threw the real lyrics of the user's clips away and left the misheard words.
    const n = lyricWords(params.snippet).length;
    const strong = n >= EDIT_MIN_SNIPPET_WORDS && overlap >= (n >= LONG_SNIPPET_WORDS ? EDIT_OVERLAP_THRESHOLD_LONG : EDIT_OVERLAP_THRESHOLD);
    if (fitsEdit && strong) return { ok: true, durationDelta, overlap, edit: true };
    return { ok: false, reason: 'duration_mismatch', durationDelta, overlap };
  }
  if (overlap < SNIPPET_OVERLAP_THRESHOLD) return { ok: false, reason: 'lyrics_mismatch', durationDelta, overlap };
  return { ok: true, durationDelta, overlap };
}

/** Text-only source (no duration): accept only on the in-order overlap with a longer snippet. */
export function checkTextOnlyLyrics(lyrics: string, snippet: string): CandidateCheck {
  if (!lyrics.trim()) return { ok: false, reason: 'no_lyrics', durationDelta: null, overlap: 0 };
  if (lyricWords(snippet).length < MIN_SNIPPET_WORDS_TEXT_ONLY) return { ok: false, reason: 'no_snippet', durationDelta: null, overlap: 0 };
  const overlap = inOrderOverlap(snippet, lyrics);
  return overlap >= SNIPPET_OVERLAP_THRESHOLD
    ? { ok: true, durationDelta: null, overlap }
    : { ok: false, reason: 'lyrics_mismatch', durationDelta: null, overlap };
}

/* ------------------------------------- Free sources -------------------------------------- */

async function getJson(fetchFn: FetchFn, url: string, timeoutMs = 4500): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetchFn(url, {
      headers: { 'User-Agent': LRCLIB_USER_AGENT, Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function toRecord(x: unknown): LrclibRecord | null {
  if (!x || typeof x !== 'object') return null;
  const r = x as Record<string, unknown>;
  return {
    id: typeof r.id === 'number' ? r.id : undefined,
    trackName: typeof r.trackName === 'string' ? r.trackName : undefined,
    artistName: typeof r.artistName === 'string' ? r.artistName : undefined,
    albumName: typeof r.albumName === 'string' ? r.albumName : undefined,
    duration: typeof r.duration === 'number' ? r.duration : undefined,
    instrumental: r.instrumental === true,
    syncedLyrics: typeof r.syncedLyrics === 'string' ? r.syncedLyrics.slice(0, 60000) : null,
    plainLyrics: typeof r.plainLyrics === 'string' ? r.plainLyrics.slice(0, 30000) : null,
  };
}

/** LRCLIB /api/get (exact title + artist + duration, ±2 s server-side) and /api/search hits. */
export async function lrclibLookup(
  fetchFn: FetchFn,
  guess: { title: string; artist: string },
  audioDurationSec: number
): Promise<LrclibRecord[]> {
  const title = guess.title.trim();
  const artist = guess.artist.trim();
  if (!title) return [];
  const calls: Array<Promise<unknown>> = [];
  if (artist && audioDurationSec > 0) {
    const p = new URLSearchParams({ track_name: title, artist_name: artist, duration: String(Math.round(audioDurationSec)) });
    calls.push(getJson(fetchFn, `${LRCLIB_BASE}/get?${p.toString()}`));
  } else {
    calls.push(Promise.resolve(null));
  }
  const strict = new URLSearchParams({ track_name: title });
  if (artist) strict.set('artist_name', artist);
  calls.push(getJson(fetchFn, `${LRCLIB_BASE}/search?${strict.toString()}`));
  const q = [title, artist].filter(Boolean).join(' ');
  calls.push(q.length >= 3 ? getJson(fetchFn, `${LRCLIB_BASE}/search?${new URLSearchParams({ q }).toString()}`) : Promise.resolve(null));
  const [exact, s1, s2] = await Promise.all(calls);
  const out: LrclibRecord[] = [];
  const seen = new Set<string>();
  const push = (x: unknown) => {
    const r = toRecord(x);
    if (!r) return;
    const key = r.id !== undefined ? `id:${r.id}` : `${r.trackName}|${r.artistName}|${r.duration}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(r);
  };
  push(exact);
  for (const list of [s1, s2]) if (Array.isArray(list)) list.slice(0, 15).forEach(push);
  return out;
}

/** lyrics.ovh plain lyrics (free, no key). Never throws. */
export async function lyricsOvhLookup(fetchFn: FetchFn, guess: { title: string; artist: string }): Promise<string> {
  if (!guess.title.trim() || !guess.artist.trim()) return '';
  const url = `${LYRICS_OVH_BASE}/${encodeURIComponent(guess.artist.trim())}/${encodeURIComponent(guess.title.trim())}`;
  const j = (await getJson(fetchFn, url, 5000)) as { lyrics?: unknown } | null;
  return j && typeof j.lyrics === 'string' ? j.lyrics.slice(0, 30000) : '';
}

/* --------------------------------------- Candidates -------------------------------------- */

const PLACEHOLDER_RE = /^(?:unknown|unconfirmed|unidentified|n\/?a|none|not found|untitled(?: track)?|unknown artist)$/i;

function normName(s: string): string {
  return String(s || '')
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[^a-z0-9\u00c0-\u024f]+/g, ' ')
    .trim();
}

/** Unique guesses, best first: what the user typed, then grounded suggestions by confidence, then the file name. */
export function orderCandidates(list: Array<SongIdCandidate | null | undefined>, max = MAX_CANDIDATES): SongIdCandidate[] {
  const rank: Record<SongCandidateOrigin, number> = { user: 0, shazam: 0, genius: 1, 'grounded-audio': 1, 'grounded-lyrics': 1, audio: 1, filename: 2 };
  const clean = list
    .filter((c): c is SongIdCandidate => Boolean(c && c.title && c.title.trim() && !PLACEHOLDER_RE.test(c.title.trim())))
    .map((c) => ({
      ...c,
      title: c.title.trim().slice(0, 160),
      artist: PLACEHOLDER_RE.test(c.artist.trim()) ? '' : c.artist.trim().slice(0, 160),
      confidence: Math.max(0, Math.min(1, Number(c.confidence) || 0)),
    }))
    .sort((x, y) => rank[x.origin] - rank[y.origin] || y.confidence - x.confidence);
  const out: SongIdCandidate[] = [];
  const seen = new Set<string>();
  for (const c of clean) {
    const key = `${normName(c.title)}|${normName(c.artist)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(c);
    if (out.length >= max) break;
  }
  return out;
}

/* ---------------------------------- Grounded Gemini output ------------------------------- */

function firstJsonValue(text: string): unknown {
  const s = String(text || '').replace(/```(?:json)?/gi, '');
  for (const [open, close] of [['{', '}'], ['[', ']']] as const) {
    const start = s.indexOf(open);
    const end = s.lastIndexOf(close);
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(s.slice(start, end + 1));
      } catch {
        /* try the other shape */
      }
    }
  }
  return null;
}

/**
 * Parse the grounded identify reply: {"candidates":[{"title","artist","confidence"}], "heardLyrics"}.
 * (Google Search grounding cannot be combined with a response schema, so the model writes JSON text.)
 */
export function parseGroundedIdentify(text: string, origin: SongCandidateOrigin): { candidates: SongIdCandidate[]; heardLyrics: string } {
  const j = firstJsonValue(text) as { candidates?: unknown; heardLyrics?: unknown } | unknown[] | null;
  const list = Array.isArray(j) ? j : j && typeof j === 'object' && Array.isArray((j as { candidates?: unknown }).candidates) ? ((j as { candidates: unknown[] }).candidates) : [];
  const candidates: SongIdCandidate[] = [];
  for (const item of list.slice(0, 6)) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const title = String(r.title || '').trim();
    if (!title) continue;
    candidates.push({ title, artist: String(r.artist || '').trim(), confidence: Number(r.confidence) || 0, origin });
  }
  const heard = j && !Array.isArray(j) && typeof j === 'object' ? (j as { heardLyrics?: unknown }).heardLyrics : '';
  return { candidates, heardLyrics: typeof heard === 'string' ? heard.trim().slice(0, 4000) : '' };
}

interface GroundingLike {
  groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
  groundingSupports?: Array<{ segment?: { text?: string }; groundingChunkIndices?: number[] }>;
}

/** The web pages Google Search grounding cited. */
export function groundingSourceUrls(meta: GroundingLike | null | undefined): string[] {
  const out: string[] = [];
  for (const ch of meta?.groundingChunks || []) {
    const uri = ch?.web?.uri;
    if (typeof uri === 'string' && /^https?:\/\//i.test(uri) && !out.includes(uri)) out.push(uri);
  }
  return out.slice(0, 12);
}

/* ------------------------------ Grounded word corrections -------------------------------- */

export interface LyricCorrection {
  heard: string;
  corrected: string;
}

export function parseCorrections(text: string): LyricCorrection[] {
  const j = firstJsonValue(text) as { corrections?: unknown } | unknown[] | null;
  const list = Array.isArray(j) ? j : j && typeof j === 'object' && Array.isArray((j as { corrections?: unknown }).corrections) ? (j as { corrections: unknown[] }).corrections : [];
  const out: LyricCorrection[] = [];
  for (const item of list.slice(0, 60)) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const heard = String(r.heard || '').trim();
    const corrected = String(r.corrected || '').trim();
    if (heard && corrected && heard !== corrected) out.push({ heard, corrected });
  }
  return out;
}

const normLine = (s: string) => lyricWords(s).join(' ');

/** Word-level edit distance (a one-letter spelling difference on a long word counts as equal). */
function wordEditDistance(a: string[], b: string[]): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (fuzzyWordEqual(a[i - 1], b[j - 1]) ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/**
 * Apply web-found corrections to a transcript, only where a cited web source agrees:
 *   - the corrected words are covered by a Google Search grounding support (a span of the reply
 *     that Google ties to at least one found page);
 *   - it is a mishearing fix, not a rewrite: same length (±1 word) and at most 40 % of words edited;
 *   - the heard line really is in the transcript.
 */
export function applyGroundedCorrections(
  transcript: string,
  corrections: LyricCorrection[],
  meta: GroundingLike | null | undefined
): { text: string; applied: number; rejected: number } {
  const supported = (meta?.groundingSupports || [])
    .filter((s) => Array.isArray(s.groundingChunkIndices) && s.groundingChunkIndices.length > 0 && s.segment?.text)
    .map((s) => normLine(String(s.segment?.text)));
  const lines = String(transcript || '').split(/\r?\n/);
  let applied = 0;
  let rejected = 0;
  for (const c of corrections) {
    const heardN = normLine(c.heard);
    const corrN = normLine(c.corrected);
    const hw = heardN.split(' ').filter(Boolean);
    const cw = corrN.split(' ').filter(Boolean);
    const backed = corrN.length > 0 && supported.some((seg) => seg.includes(corrN));
    const changed = wordEditDistance(hw, cw);
    const small = hw.length > 0 && Math.abs(hw.length - cw.length) <= 1 && changed <= Math.max(1, Math.floor(hw.length * 0.4));
    const idx = lines.findIndex((l) => normLine(l) === heardN);
    if (!backed || !small || idx < 0) {
      rejected++;
      continue;
    }
    for (let k = idx; k < lines.length; k++) if (normLine(lines[k]) === heardN) lines[k] = c.corrected;
    applied++;
  }
  return { text: lines.join('\n'), applied, rejected };
}

/* ---------------------------------------- Orchestration ---------------------------------- */

/**
 * Check suggestions against the free sources in order; return the first verified song or
 * "not identified". `identifyFromLyrics` (a grounded web search on the transcript) runs only when
 * no suggestion verified.
 */
export async function verifyRealSong(params: {
  fetchFn: FetchFn;
  audioDurationSec: number;
  transcript: string;
  suggestions: Array<SongIdCandidate | null | undefined>;
  sourceUrls?: string[];
  identifyFromLyrics?: (snippet: string) => Promise<GroundedIdentifyResult | null>;
  useLyricsOvh?: boolean;
}): Promise<SongVerification> {
  const snippet = buildVerificationSnippet(params.transcript);
  const sourceUrls = [...(params.sourceUrls || [])];
  const rejected: NotIdentified['rejected'] = [];
  const tried = new Set<string>();

  const tryLrclib = async (guesses: SongIdCandidate[]): Promise<VerifiedSong | null> => {
    const fresh = guesses.filter((g) => {
      const k = `${normName(g.title)}|${normName(g.artist)}`;
      if (tried.has(k)) return false;
      tried.add(k);
      return true;
    });
    const lookups = await Promise.all(fresh.map((g) => lrclibLookup(params.fetchFn, g, params.audioDurationSec)));
    for (let gi = 0; gi < fresh.length; gi++) {
      const g = fresh[gi];
      const hits = lookups[gi];
      if (hits.length === 0) {
        rejected.push({ title: g.title, artist: g.artist, reason: 'not_found' });
        continue;
      }
      let best: { rec: LrclibRecord; check: CandidateCheck } | null = null;
      let firstReject: RejectReason | undefined;
      for (const rec of hits) {
        const check = checkLrclibCandidate(rec, { audioDurationSec: params.audioDurationSec, snippet });
        if (!check.ok) {
          firstReject = firstReject || check.reason;
          continue;
        }
        // A version of the same length beats an edit match; then synced lyrics; then the better overlap.
        const exact = !check.edit;
        const bestExact = best ? !best.check.edit : false;
        const better =
          !best ||
          (exact && !bestExact) ||
          (exact === bestExact &&
            (Number(Boolean(rec.syncedLyrics)) > Number(Boolean(best.rec.syncedLyrics)) ||
              (Boolean(rec.syncedLyrics) === Boolean(best.rec.syncedLyrics) && check.overlap > best.check.overlap)));
        if (better) best = { rec, check };
      }
      if (best) {
        const rec = best.rec;
        return {
          status: 'verified',
          title: rec.trackName || g.title,
          artist: rec.artistName || g.artist,
          album: rec.albumName || '',
          source: 'LRCLIB',
          origin: g.origin,
          overlap: best.check.overlap,
          durationDelta: best.check.durationDelta,
          ...(best.check.edit ? { edit: true } : {}),
          lrclib: rec,
          plainLyrics: lrclibLyricsText(rec),
          syncedLyrics: rec.syncedLyrics || null,
          sourceUrls: [rec.id ? `https://lrclib.net/api/get/${rec.id}` : 'https://lrclib.net', ...sourceUrls],
        };
      }
      rejected.push({ title: g.title, artist: g.artist, reason: firstReject || 'not_found' });
    }
    return null;
  };

  let guesses = orderCandidates(params.suggestions);
  const first = await tryLrclib(guesses);
  if (first) return first;

  if (params.identifyFromLyrics && lyricWords(snippet).length >= MIN_SNIPPET_WORDS) {
    const web = await params.identifyFromLyrics(snippet).catch(() => null);
    if (web) {
      for (const u of web.sourceUrls) if (!sourceUrls.includes(u)) sourceUrls.push(u);
      const more = orderCandidates(web.candidates);
      guesses = orderCandidates([...guesses, ...more], MAX_CANDIDATES * 2);
      const second = await tryLrclib(more);
      if (second) return second;
    }
  }

  if (params.useLyricsOvh !== false) {
    const ovhGuesses = guesses.filter((x) => x.artist).slice(0, MAX_CANDIDATES);
    const texts = await Promise.all(ovhGuesses.map((g) => lyricsOvhLookup(params.fetchFn, g)));
    for (let i = 0; i < ovhGuesses.length; i++) {
      const g = ovhGuesses[i];
      const text = texts[i];
      if (!text) continue;
      const check = checkTextOnlyLyrics(text, snippet);
      if (!check.ok) continue;
      return {
        status: 'verified',
        title: g.title,
        artist: g.artist,
        album: '',
        source: 'lyrics.ovh',
        origin: g.origin,
        overlap: check.overlap,
        durationDelta: null,
        lrclib: null,
        plainLyrics: text,
        syncedLyrics: null,
        sourceUrls: [`https://api.lyrics.ovh/v1/${encodeURIComponent(g.artist)}/${encodeURIComponent(g.title)}`, ...sourceUrls],
      };
    }
  }

  return { status: 'not_identified', sourceUrls, rejected };
}

/** The one status line the UI shows. */
export function describeVerification(v: { status: string; title?: string; artist?: string; source?: string } | null | undefined): string {
  if (v && v.status === 'verified' && v.title) {
    return `Verified: ${v.artist ? `${v.artist} – ` : ''}${v.title} (${v.source || 'LRCLIB'})`;
  }
  return 'Not identified – transcribed from audio';
}

/* ---------------------------- Verified words onto aligned lines -------------------------- */

interface AlignedWordLike {
  text?: string;
}
interface AlignedLineLike {
  text?: string;
  words?: AlignedWordLike[];
}

/**
 * Put the verified lyrics' spelling onto the AI-aligned lines WITHOUT touching any time: a line is
 * replaced only when it closely matches one verified line (≥ 60 % of words, in order) and has the
 * same number of words, so each word keeps exactly its own start/end.
 */
export function snapLinesToVerifiedLyrics<T extends AlignedLineLike>(lines: T[], verifiedText: string): { lines: T[]; replaced: number } {
  const refLines = String(verifiedText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^\[[^\]]*\]$/.test(l))
    .map((l) => l.replace(/^\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]\s*/, ''))
    .filter(Boolean);
  if (refLines.length === 0 || !Array.isArray(lines)) return { lines, replaced: 0 };
  let replaced = 0;
  const out = lines.map((line) => {
    const text = String(line?.text || '').trim();
    const tokens = text.split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return line;
    let bestRef = '';
    let bestScore = 0;
    for (const ref of refLines) {
      const refTokens = ref.split(/\s+/).filter(Boolean);
      if (refTokens.length !== tokens.length) continue;
      const score = inOrderOverlap(text, ref);
      if (score > bestScore) {
        bestScore = score;
        bestRef = ref;
      }
    }
    if (!bestRef || bestScore < 0.6 || bestRef === text) return line;
    const refTokens = bestRef.split(/\s+/).filter(Boolean);
    const words = Array.isArray(line.words) ? line.words : null;
    if (words && words.length !== refTokens.length) return line;
    replaced++;
    return {
      ...line,
      text: bestRef,
      ...(words ? { words: words.map((w, i) => ({ ...w, text: refTokens[i] })) } : {}),
    };
  });
  return { lines: out, replaced };
}
