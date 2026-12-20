/**
 * The "AI: find song + sync" agent's pure decision logic, shared by server.ts, the React client and
 * node:test (no DOM, no network):
 *
 *   1. identify   – song guesses from what the user typed, Gemini listening to the audio, the file
 *                   name and (fallback) a web search on the transcript.
 *   2. search     – LRCLIB candidates for every guess are ranked by title/artist match AND by how
 *                   much of a Gemini transcript of the audio actually appears in their lyrics, so a
 *                   wrong song with the right-looking name is rejected.
 *   3. sync       – LRCLIB timestamps anchor the AI's line timing; the tempo ratio between the
 *                   upload and the original (sped-up / nightcore / slowed edits) is detected by
 *                   matching the clip's line times to LRCLIB's and scaled.
 */
import { fitLrcToClip, normToken, parseSyncedLrc, type LrcEntry, type LrcFit } from './syncCore.ts';

export type SongGuessSource = 'user' | 'audio' | 'web' | 'filename';

export interface SongGuess {
  title: string;
  artist: string;
  source: SongGuessSource;
}

export interface LrclibCandidate {
  id?: number;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  syncedLyrics?: string | null;
  plainLyrics?: string | null;
}

export interface RankedCandidate {
  candidate: LrclibCandidate;
  /** 0..1 overall. */
  score: number;
  /** 0..1 title/artist agreement with the best-matching guess. */
  metaScore: number;
  /** 0..1 share of the audio transcript found in this candidate's lyrics (null: no transcript). */
  lyricScore: number | null;
  /** Which guess it matched best. */
  matchedSource: SongGuessSource | null;
  /** The lyrics really match the audio (or, with no transcript, the name matches very well). */
  confirmed: boolean;
}

const SOURCE_WEIGHT: Record<SongGuessSource, number> = { user: 1, audio: 0.92, web: 0.85, filename: 0.7 };

/** Lowercase, drop (feat. …), [brackets], "sped up" / "nightcore" tags and punctuation. */
export function normalizeSongText(s: string): string {
  return String(s || '')
    .toLowerCase()
    .replace(/\((?:[^)]*)\)|\[(?:[^\]]*)\]/g, ' ')
    .replace(/\b(?:feat|ft)\.?\s.*$/g, ' ')
    .replace(/\b(?:sped\s*up|speed\s*up|nightcore|slowed|reverb|remix|tiktok|version|lyrics?|official|audio|video)\b/g, ' ')
    .replace(/[^a-z0-9\u00c0-\u024f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 0..1 similarity of two names (exact, contained, or token overlap). */
export function nameSimilarity(a: string, b: string): number {
  const x = normalizeSongText(a);
  const y = normalizeSongText(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.includes(y) || y.includes(x)) return 0.85;
  const tx = new Set(x.split(' '));
  const ty = new Set(y.split(' '));
  let common = 0;
  for (const t of tx) if (ty.has(t)) common++;
  return common / Math.max(tx.size, ty.size);
}

/** Plain lyric text of an LRC body (timestamps and tags removed). */
export function lrcToPlainText(lrc: string): string {
  return parseSyncedLrc(lrc)
    .map((e) => e.text)
    .filter(Boolean)
    .join('\n');
}

function lyricTokens(text: string): string[] {
  return String(text || '')
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .split(/\s+/)
    .map(normToken)
    .filter((t) => t.length > 0);
}

/**
 * How much of the transcript (what Gemini heard in the audio) appears in a candidate's lyrics, 0..1:
 * share of transcript word pairs (bigrams) found in the lyrics, blended with single-word overlap.
 * Mishearings lower it a little; a different song scores near 0.
 */
export function lyricMatchScore(transcript: string, lyrics: string): number {
  const a = lyricTokens(transcript);
  const b = lyricTokens(lyrics);
  if (a.length === 0 || b.length === 0) return 0;
  const bWords = new Set(b);
  const bPairs = new Set<string>();
  for (let i = 0; i + 1 < b.length; i++) bPairs.add(`${b[i]} ${b[i + 1]}`);
  let wordHits = 0;
  for (const t of a) if (bWords.has(t)) wordHits++;
  const wordScore = wordHits / a.length;
  if (a.length < 2) return wordScore;
  let pairHits = 0;
  for (let i = 0; i + 1 < a.length; i++) if (bPairs.has(`${a[i]} ${a[i + 1]}`)) pairHits++;
  const pairScore = pairHits / (a.length - 1);
  return Math.max(0, Math.min(1, pairScore * 0.7 + wordScore * 0.3));
}

function candidateLyricsText(c: LrclibCandidate): string {
  if (c.plainLyrics && c.plainLyrics.trim()) return c.plainLyrics;
  if (c.syncedLyrics && c.syncedLyrics.trim()) return lrcToPlainText(c.syncedLyrics);
  return '';
}

/** A transcript needs this many words before its lyric match is trusted over the names. */
export const MIN_TRANSCRIPT_WORDS = 6;
/** Lyric match needed to call a candidate the song in the audio. */
export const LYRIC_CONFIRM_THRESHOLD = 0.35;

/**
 * Rank LRCLIB candidates for the song in the upload. With a usable transcript, the lyric match
 * decides (a cover of the right title with other words loses); names break ties.
 * The upload may be a snippet or a sped-up / slowed edit, so its length only rules out a candidate
 * when the clip is far longer than the original could be even slowed down.
 */
export function rankLrclibCandidates(params: {
  candidates: LrclibCandidate[];
  guesses: SongGuess[];
  transcript?: string;
  clipDurationSec?: number;
}): RankedCandidate[] {
  const transcriptWords = lyricTokens(params.transcript || '').length;
  const useLyrics = transcriptWords >= MIN_TRANSCRIPT_WORDS;
  const seen = new Set<string>();
  const out: RankedCandidate[] = [];
  for (const c of params.candidates) {
    if (!c) continue;
    const key = c.id !== undefined ? `id:${c.id}` : `${normalizeSongText(c.trackName || '')}|${normalizeSongText(c.artistName || '')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const lyricsText = candidateLyricsText(c);
    if (!lyricsText) continue;

    let metaScore = 0;
    let matchedSource: SongGuessSource | null = null;
    for (const g of params.guesses) {
      if (!g.title) continue;
      const t = nameSimilarity(g.title, c.trackName || '');
      const a = g.artist ? nameSimilarity(g.artist, c.artistName || '') : 0.5;
      const m = (t * 0.65 + a * 0.35) * SOURCE_WEIGHT[g.source];
      if (m > metaScore) {
        metaScore = m;
        matchedSource = g.source;
      }
    }

    const lyricScore = useLyrics ? lyricMatchScore(params.transcript || '', lyricsText) : null;
    let score = lyricScore !== null ? lyricScore * 0.6 + metaScore * 0.4 : metaScore;
    if (c.syncedLyrics) score += 0.04;
    const clip = params.clipDurationSec || 0;
    if (clip > 0 && c.duration && clip > c.duration * 1.5 + 10) score *= 0.5;
    score = Math.max(0, Math.min(1, score));
    const confirmed = lyricScore !== null ? lyricScore >= LYRIC_CONFIRM_THRESHOLD : metaScore >= 0.8;
    out.push({ candidate: c, score, metaScore, lyricScore, matchedSource, confirmed });
  }
  return out.sort((x, y) => Number(y.confirmed) - Number(x.confirmed) || y.score - x.score);
}

/** Unique, non-empty song guesses in priority order (what the user typed always comes first). */
export function collectSongGuesses(guesses: Array<Partial<SongGuess> | null | undefined>): SongGuess[] {
  const out: SongGuess[] = [];
  const seen = new Set<string>();
  for (const g of guesses) {
    if (!g || !g.source) continue;
    const title = String(g.title || '').trim().slice(0, 160);
    const artist = String(g.artist || '').trim().slice(0, 160);
    if (!title || /^(?:unknown|unconfirmed|n\/a|none)$/i.test(title)) continue;
    const key = `${normalizeSongText(title)}|${normalizeSongText(artist)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ title, artist: /^(?:unknown|unconfirmed)(?: artist)?$/i.test(artist) ? '' : artist, source: g.source });
  }
  return out;
}

/* --------------------------------- Tempo (sped-up / slowed) --------------------------------- */

export interface TempoEstimate {
  /** clipTime = scale * originalTime + offset. */
  scale: number;
  offset: number;
  /** Playback speed of the upload vs the original: 1.25 = 25 % faster (sped up / nightcore). */
  speed: number;
  kind: 'normal' | 'sped-up' | 'slowed';
  inliers: number;
  fit: LrcFit;
}

/**
 * Detect how much faster or slower the upload plays than the original by matching the clip's
 * line times to LRCLIB's synced timestamps (clip = scale * lrc + offset; speed = 1 / scale).
 * Returns null when the lyrics do not line up well enough to trust.
 */
export function estimateTempoRatio(
  clipLines: Array<{ text: string; start: number }>,
  lrc: string | LrcEntry[]
): TempoEstimate | null {
  const entries = typeof lrc === 'string' ? parseSyncedLrc(lrc) : lrc;
  const fit = fitLrcToClip(clipLines, entries);
  if (!fit) return null;
  const speed = 1 / fit.scale;
  const kind: TempoEstimate['kind'] = Math.abs(speed - 1) < 0.025 ? 'normal' : speed > 1 ? 'sped-up' : 'slowed';
  return { scale: fit.scale, offset: fit.offset, speed: kind === 'normal' ? 1 : speed, kind, inliers: fit.inliers, fit };
}

/** Map an original-song time onto the upload's timeline. */
export function scaleOriginalTime(originalSec: number, tempo: Pick<TempoEstimate, 'scale' | 'offset'>): number {
  return tempo.scale * originalSec + tempo.offset;
}

/** "sped up 1.25×", "slowed 0.80×" or "original speed". */
export function describeTempo(speed: number | undefined | null): string {
  if (!speed || !Number.isFinite(speed) || Math.abs(speed - 1) < 0.025) return 'original speed';
  return `${speed > 1 ? 'sped up' : 'slowed'} ${speed.toFixed(2)}×`;
}

/** One line for the UI: which song the agent found and how sure it is. */
export function describeSongMatch(m: {
  title?: string;
  artist?: string;
  lyricScore?: number | null;
  confirmed?: boolean;
  hasSynced?: boolean;
  speed?: number | null;
}): string {
  const name = [m.title || 'Unknown song', m.artist ? `— ${m.artist}` : ''].filter(Boolean).join(' ');
  const bits: string[] = [];
  if (typeof m.lyricScore === 'number') bits.push(`${Math.round(m.lyricScore * 100)}% lyric match`);
  if (m.hasSynced) bits.push('LRCLIB synced');
  if (m.speed && Math.abs(m.speed - 1) >= 0.025) bits.push(describeTempo(m.speed));
  if (m.confirmed === false) bits.push('not confirmed');
  return bits.length ? `${name} (${bits.join(' · ')})` : name;
}
