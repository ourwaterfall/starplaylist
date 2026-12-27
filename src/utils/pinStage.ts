/**
 * Last stage of every import (2026-12-27): find the song for sure, pin its official lyrics onto the
 * clip, then the automatic review (see songFinder.ts, lyricsPin.ts, autoReview.ts).
 *
 * Never fails the import: every step that cannot finish keeps what the pipeline already made.
 */
import { autoReviewLyrics, describeFixes, type ReviewFix } from './autoReview';
import { fetchReferenceLyrics, findSong, looksLikeFileId, confidenceWithLyrics, referenceTrust, type FetchLike, type FoundSong, type ReferenceLyrics } from './songFinder';
import { anchorLinesToLrc, estimateSongSecAtClipStart, pinReferenceLyrics, type PinHow } from './lyricsPin';
import { heardWordsOf, type TimedWordIn } from './excerptAlign';
import { artistForPart, dropUnsupportedLines, mashupParts, pinMashup } from './mashupPin';
import type { VocalAnalysis } from './audioRefine';
import { heardCoverage } from './lyricsSources';
import { lrcTimingAgreement, sameVersionTitle } from './lrcAgreement';
import type { LyricLine } from '../types/studio';

export interface PinStageInput {
  fetchFn: FetchLike;
  /** What the pipeline made (its final lines). */
  lines: LyricLine[];
  /** What the speech models heard, timed (before official lyrics were merged in). */
  heardLines: unknown;
  /** The raw heard lines (before any sync step), tried when `heardLines` cannot be placed. */
  rawHeardLines?: unknown;
  /** Extra heard text (the song agent's transcript), untimed. */
  heardText?: string;
  durationSec: number;
  fileName: string;
  titleHint?: string;
  artistHint?: string;
  shazamSamples?: unknown[];
  shazam?: { title: string; artist: string; songSecAtClipStart?: number; speed?: number } | null;
  pipelineSong?: { title: string; artist: string; confidence: number } | null;
  /** The pipeline's lines already are the verified official words (re-pinning is skipped). */
  wordsAreOfficial?: boolean;
  /** The official lyrics the pipeline verified (for the review), when any. */
  officialText?: string | null;
  analysis?: VocalAnalysis | null;
  parseFileName?: (name: string) => { title: string; artist: string };
  newId: () => string;
  signal?: AbortSignal;
  onStage?: (label: string) => void;
}

export interface SongInfo {
  title: string;
  artist: string;
  /** 0..1 */
  confidence: number;
  signals: string[];
  /** Where the official lyrics came from ("LRCLIB", "netease", "Genius"…), when pinned. */
  lyricsSource?: string;
  /** How the lyrics were timed onto the clip. */
  pinned?: PinHow;
  /** The lyrics had timestamps (synced LRC). */
  lyricsSynced?: boolean;
  /** Why the official lyrics were NOT pinned (when they were not). */
  note?: string;
  alternatives?: Array<{ title: string; artist: string; confidence: number }>;
}

export interface ReviewInfo {
  count: number;
  note: string;
  fixes: ReviewFix[];
}

export interface PinStageResult {
  lines: LyricLine[];
  song: SongInfo | null;
  review: ReviewInfo;
  /** Lines before the pin + review (for Undo and for "wrong song?" re-pinning). */
  before: LyricLine[];
  reference: ReferenceLyrics | null;
  tried: string[];
  /** The one-line status for the card / editor (pinStatusLine). */
  status: string;
}

function toLyricLines(ls: Array<{ text: string; start: number; end: number; words: Array<{ text: string; start: number; end: number }>; id?: string }>, newId: () => string): LyricLine[] {
  return ls.map((l) => ({ id: l.id || newId(), text: l.text, start: l.start, end: l.end, words: l.words.map((w) => ({ text: w.text, start: w.start, end: w.end })) }));
}

export async function runPinStage(p: PinStageInput): Promise<PinStageResult> {
  const before = p.lines.map((l) => ({ ...l, words: l.words.map((w) => ({ ...w })) }));
  const heard: TimedWordIn[] = heardWordsOf(p.heardLines).length >= 3 ? heardWordsOf(p.heardLines) : heardWordsOf(p.rawHeardLines);
  const heardText = [heard.map((w) => w.text).join(' '), heard.length < 6 ? p.heardText || '' : ''].join(' ').trim();
  const tried: string[] = [];
  let lines: LyricLine[] = p.lines;
  let song: SongInfo | null = null;
  let reference: ReferenceLyrics | null = null;
  let songSecAt: number | undefined;
  let songSpeed: number | undefined;
  let referenceLines: string[] | null = p.wordsAreOfficial && p.lines.length ? p.lines.map((l) => l.text) : null;
  // why the official lyrics were not pinned (shown on the card / editor, so failures are visible)
  let why = '';
  try {
    // The song agent's "verified" words used to skip this whole stage (2026-12-27: in the deployed app,
    // which has a Gemini key, every import with a verified song kept Gemini's lyrics and timing, so the
    // Shazam placement / LRC anchoring / pin never ran; the sandbox has no key and always pinned). Its
    // answer is now one strong vote, and its lines are the heard timing the pin aligns to.
    const r = await findSong({
      fetchFn: p.fetchFn,
      heardText,
      fileName: p.fileName,
      titleHint: p.titleHint,
      artistHint: p.artistHint,
      durationSec: p.durationSec,
      shazamSamples: p.shazam ? undefined : p.shazamSamples,
      shazam: p.shazam,
      pipeline: p.pipelineSong,
      parseFileName: p.parseFileName,
      signal: p.signal,
      onStage: p.onStage,
    });
    tried.push(...r.tried);
    const found: FoundSong | null = r.found;
    if (!found) why = r.votes.length ? 'no song name the signals agree on' : `song not found (tried ${r.tried.join(', ') || 'nothing: no fingerprint or words'})`;
    songSecAt = found?.songSecAtClipStart;
    songSpeed = found?.speed;
    if (found && found.confidence < 0.35) why = `not sure which song (best guess "${found.title}" ${Math.round(found.confidence * 100)}%)`;
    if (found && found.confidence >= 0.35 && !p.signal?.aborted) {
      song = { title: found.title, artist: found.artist, confidence: found.confidence, signals: found.signals, alternatives: found.alternatives };
      {
        p.onStage?.(`Getting the official lyrics of "${found.title}"…`);
        const refs = await fetchReferenceLyrics({ fetchFn: p.fetchFn, title: found.title, artist: found.artist, durationSec: p.durationSec, heardText, signal: p.signal });
        tried.push(...refs.tried);
        reference = refs.best;
        if (!reference) why = `no lyrics found for "${found.title}" (tried ${refs.tried.join(', ')})`;
        if (reference) {
          const conf = confidenceWithLyrics(found, reference.coverage, heard.length);
          song = { ...song, confidence: Math.round(conf * 1000) / 1000 };
          const usable = conf >= 0.5 || found.signals.includes('user');
          if (!usable) why = `lyrics found (${reference.source}) but they don't match what is sung (${Math.round((reference.coverage ?? 0) * 100)}% of heard words)`;
          if (usable) {
            p.onStage?.('Pinning the official lyrics to the singing…');
            // Shazam's fingerprint placed the clip in THIS song (not a name / lyric-search guess)
            const shazamSure = found.signals.includes('shazam') && Number.isFinite(found.songSecAtClipStart as number);
            // (round 3, 2026-12-27) at Shazam's position, a synced version whose line times disagree with the
            // other versions (which agree with each other) may not win on text: NetEase's "Get Low" read closest
            // to the heard words but sat ~3 s off LRCLIB / LyricsPlus / Deezer / Megalobiz (lrcAgreement.ts)
            const timing = shazamSure ? lrcTimingAgreement(refs.all, { songSecAtClipStart: found.songSecAtClipStart as number, speed: found.speed, durationSec: p.durationSec }) : null;
            const outlier = (r: ReferenceLyrics | null) => Boolean(r && timing?.[refs.all.indexOf(r)]?.outlier);
            // the version Shazam named exactly ("No Idea (CHOPNOTSLOP REMIX)") is the recording that was
            // fingerprinted: its own synced lyrics beat the album version's, whatever the heard words say
            const exact = shazamSure ? refs.all.find((r) => r.entries && sameVersionTitle(found.title, r.title)) || null : null;
            if (exact) reference = exact;
            else if (outlier(reference)) reference = refs.all.find((r) => !outlier(r)) || reference;
            if (timing) {
              const out = refs.all.filter((r, i) => timing[i]?.outlier).map((r) => r.source);
              if (out.length) tried.push(`timing outliers skipped: ${[...new Set(out)].join(', ')}`);
            }
            let pin = pinReferenceLyrics({
              heardLines: p.heardLines,
              durationSec: p.durationSec,
              ref: reference,
              songSecAtClipStart: found.songSecAtClipStart ?? null,
              speed: found.speed ?? null,
              analysis: p.analysis,
              heardText,
              shazamSure,
            });
            // Shazam-placed skeleton: the synced version whose lines the heard words land on best (a remix's
            // own LRC, not the album version's: e2e Diamonds remix, 2026-12-27, BetterLyrics' album LRC ranked first)
            if (shazamSure) {
              for (const alt of refs.all) {
                if (alt === reference || !alt.entries || outlier(alt)) continue;
                // the exact version placed: kept
                if (exact && reference === exact && pin?.how === 'shazam-lrc') break;
                const other = pinReferenceLyrics({ heardLines: p.heardLines, durationSec: p.durationSec, ref: alt, songSecAtClipStart: found.songSecAtClipStart ?? null, speed: found.speed ?? null, analysis: p.analysis, heardText, shazamSure });
                if (other?.how !== 'shazam-lrc') continue;
                // no heard times to tell them apart (made-up even spacing): the version whose lines at
                // Shazam's position read clearly closer to the heard words, in order (e2e No Idea remix,
                // 2026-12-27: a remix LRC without the sung "I'm feeling like I did too much" lines)
                // (only for heard words: the song agent's own lines are its idea of the lyrics, not what was heard)
                const sec = (x: typeof pin) => (x && heardText && !p.wordsAreOfficial ? heardCoverage(heardText, x.lines.map((l) => l.text).join('\n')) : 0);
                const tie = pin && pin.how === 'shazam-lrc' && Math.abs(other.heardTimed - pin.heardTimed) <= 1;
                // (a version whose skeleton found the heard times unusable has 0 timed: more "timed" words on another
                // version then only means its LRC sits closer to the same made-up times, e2e Gemini mock)
                if (!pin || pin.how !== 'shazam-lrc' || (pin.heardTimed > 0 && other.heardTimed > pin.heardTimed + 1) || (tie && sec(other) + referenceTrust(alt) > sec(pin) + referenceTrust(reference) + 0.1)) {
                  pin = other;
                  reference = alt;
                }
              }
            }
            if ((!pin || (pin.how !== 'aligned' && pin.how !== 'shazam-lrc')) && p.rawHeardLines && heardWordsOf(p.rawHeardLines).length >= 3) {
              const raw = pinReferenceLyrics({ heardLines: p.rawHeardLines, durationSec: p.durationSec, ref: reference, songSecAtClipStart: found.songSecAtClipStart ?? null, speed: found.speed ?? null, analysis: p.analysis, heardText, shazamSure });
              if (raw && (!pin || raw.how === 'aligned')) pin = raw;
            }
            // the best-matching version had no timestamps: another version's synced lines can still place it
            if (!pin) {
              for (const alt of refs.all) {
                if (alt === reference || !alt.entries || outlier(alt)) continue;
                pin = pinReferenceLyrics({ heardLines: p.heardLines, durationSec: p.durationSec, ref: alt, songSecAtClipStart: found.songSecAtClipStart ?? null, speed: found.speed ?? null, analysis: p.analysis, heardText, shazamSure });
                if (pin) {
                  reference = alt;
                  break;
                }
              }
            }
            if (!(pin && pin.lines.length && pin.confidence >= 0.45)) why = `lyrics found (${reference.source}) but they could not be placed on the singing${reference.entries ? '' : ' (no timestamps)'}`;
            if (pin && pin.lines.length && pin.confidence >= 0.45) {
              lines = toLyricLines(pin.lines, p.newId);
              referenceLines = pin.lines.map((l) => l.text);
              song = { ...song, lyricsSource: reference.source, lyricsSynced: Boolean(reference.entries), pinned: pin.how };
              if (Number.isFinite(pin.songSecAtClipStart as number)) {
                songSecAt = pin.songSecAtClipStart;
                songSpeed = pin.speed;
              }
            }
          }
        }
      }
      if (!song.pinned && p.wordsAreOfficial) song = { ...song, lyricsSource: 'verified by the song agent' };
      // a mashup with no lyrics of its own: its songs' lyrics, line by line (mashupPin.ts)
      const parts = !song.pinned ? mashupParts(found.title, found.artist) : [];
      if (parts.length >= 2 && !p.signal?.aborted) {
        p.onStage?.(`Mashup: getting the lyrics of ${parts.map((x) => `"${x}"`).join(' and ')}…`);
        const named = [...(found.alternatives || []), { title: found.title, artist: found.artist }];
        const got = await Promise.all(parts.map((part) => fetchReferenceLyrics({ fetchFn: p.fetchFn, title: part, artist: artistForPart(part, named), heardText, signal: p.signal }).catch(() => null)));
        const partRefs = got.map((g, i) => ({ part: parts[i], ref: g?.best || null })).filter((x): x is { part: string; ref: ReferenceLyrics } => Boolean(x.ref));
        for (const g of got) if (g) tried.push(...g.tried);
        if (partRefs.length) {
          const mp = pinMashup({ heardLines: p.heardLines, durationSec: p.durationSec, parts: partRefs, analysis: p.analysis });
          if (mp && mp.lines.length) {
            lines = toLyricLines(mp.lines, p.newId);
            referenceLines = mp.lines.map((l) => l.text);
            song = { ...song, lyricsSource: [...new Set(partRefs.map((r) => r.ref.source))].join(' + '), lyricsSynced: partRefs.some((r) => r.ref.entries), pinned: 'mashup' };
          } else {
            // nothing could be pinned: at least the heard lines no song's lyrics contain go
            const kept = dropUnsupportedLines(lines, partRefs.map((r) => r.ref));
            if (kept.length && kept.length < lines.length) lines = kept;
          }
        }
      }
    }
  } catch (err) {
    if (p.signal?.aborted) throw err;
    why = `error: ${err instanceof Error ? err.message : String(err)}`.slice(0, 160);
    console.warn('Song pin skipped:', err instanceof Error ? err.message : String(err));
  }
  // line starts checked against the synced lyrics at Shazam's position (when both are known)
  let lrcMoved = 0;
  if (reference?.entries && song?.pinned && !Number.isFinite(songSecAt as number) && lines.length) {
    // no Shazam position: estimate it from the lines that match the synced lyrics
    const est = estimateSongSecAtClipStart(lines, reference.entries);
    if (est != null) {
      songSecAt = est;
      songSpeed = 1;
    }
  }
  if (reference?.entries && song && Number.isFinite(songSecAt as number) && lines.length) {
    const a = anchorLinesToLrc(lines, reference.entries, songSecAt as number, songSpeed || 1, p.durationSec);
    if (a.moved) {
      lines = a.lines;
      lrcMoved = a.moved;
    }
  }
  if (!referenceLines && p.officialText && p.wordsAreOfficial) referenceLines = p.officialText.split(/\r?\n/).filter((l) => l.trim());
  p.onStage?.('Auto-review: checking missing lines, timing and words…');
  const rv = autoReviewLyrics({ lines, durationSec: p.durationSec, reference: referenceLines, heardWords: referenceLines ? null : heard, newId: p.newId });
  // the pin itself counts as a fix when it changed the words
  const fixes = rv.fixes.slice();
  // lines the review added or re-spread (a missing repeat spread over a long gap: the e2e Odetari run,
  // 2026-12-27, a 2nd "Rage, love, lust, on fire" over 5.8-17.7 s) are checked against the synced lyrics again
  if (reference?.entries && song && Number.isFinite(songSecAt as number) && rv.lines.length) {
    const a2 = anchorLinesToLrc(rv.lines as LyricLine[], reference.entries, songSecAt as number, songSpeed || 1, p.durationSec);
    if (a2.moved) {
      rv.lines = a2.lines;
      lrcMoved += a2.moved;
    }
  }
  if (lrcMoved) fixes.unshift({ kind: 'order', at: 0, detail: `${lrcMoved} line${lrcMoved === 1 ? '' : 's'} moved to where the song's synced lyrics put ${lrcMoved === 1 ? 'it' : 'them'}` });
  if (song?.pinned) {
    const changed = before.map((l) => l.text.toLowerCase()).join('\n') !== rv.lines.map((l) => l.text.toLowerCase()).join('\n');
    if (changed) fixes.unshift({ kind: 'words', at: 0, detail: `official lyrics pinned from ${song.lyricsSource}` });
  }
  if (song && !song.pinned) song = { ...song, note: why || 'the official lyrics could not be pinned' };
  const review = { count: fixes.length, note: describeFixes(fixes), fixes: fixes.slice(0, 40) };
  return {
    lines: rv.lines as LyricLine[],
    song,
    review,
    before,
    reference,
    tried,
    status: pinStatusLine(song, review, why),
  };
}

/** Which lyric pipeline this build runs (shown by /api/lyrics-diag and the status line's tooltip). */
export const LYRICS_PIPELINE_VERSION = 'lyrics-round3 (2026-12-27): pin on every path, Shazam skeleton, mashups, cross-source timing agreement, exact remix version';

/**
 * One visible line for the card / editor: "Song: Diamonds – Rihanna (94%) · Lyrics: LRCLIB synced ·
 * Pinned ✓ · Auto-review: 3 fixes", or why it did not pin ("Not pinned: no lyrics found for …").
 */
export function pinStatusLine(song: SongInfo | null, review: { count: number } | null, why = ''): string {
  const bits: string[] = [];
  if (song) bits.push(`Song: ${song.title}${song.artist ? ` – ${song.artist}` : ''} (${Math.round(song.confidence * 100)}%)`);
  else bits.push(`Song: not found${why ? ` (${why})` : ''}`);
  if (song?.pinned) {
    bits.push(`Lyrics: ${song.lyricsSource || '?'}${song.lyricsSynced ? ' synced' : ''}`);
    bits.push(`Pinned ✓${song.pinned === 'mashup' ? ' (mashup, per song)' : ''}`);
  } else if (song) {
    bits.push(`Not pinned: ${song.note || why || 'unknown reason'}`);
  }
  if (review) bits.push(`Auto-review: ${review.count} fix${review.count === 1 ? '' : 'es'}`);
  return bits.join(' · ');
}

/* ------------------------------------------------------------------------------------------ */
/* Saved per project (device): the undo copy and the song card                                 */
/* ------------------------------------------------------------------------------------------ */

export interface SavedReview {
  note: string;
  count: number;
  song: SongInfo | null;
  /** Lines before the pin + review. */
  before: LyricLine[];
  savedAt: number;
  /** The visible status line (pinStatusLine), when saved by this version. */
  status?: string;
}

const KEY = (projectId: string) => `starplaylist.autoReview.v1.${projectId}`;

/**
 * The project's lyrics are a song's official lyrics pinned by the pin stage (and still read like
 * them): AI Resync / Improve sync / Re-sync may then only move words in time, never bring back
 * words the official lyrics do not have (2026-12-27).
 */
export function hasPinnedOfficialLyrics(saved: Pick<SavedReview, 'song'> | null | undefined, lines?: ReadonlyArray<{ text: string }>): boolean {
  if (!saved?.song?.pinned) return false;
  return !lines || lines.some((l) => l.text.trim());
}


export function saveAutoReview(projectId: string, r: SavedReview): void {
  try {
    localStorage.setItem(KEY(projectId), JSON.stringify(r));
  } catch {
    /* storage full: Undo just won't be offered */
  }
}

export function loadAutoReview(projectId: string): SavedReview | null {
  try {
    const raw = localStorage.getItem(KEY(projectId));
    return raw ? (JSON.parse(raw) as SavedReview) : null;
  } catch {
    return null;
  }
}

export function clearAutoReview(projectId: string): void {
  try {
    localStorage.removeItem(KEY(projectId));
  } catch {
    /* nothing */
  }
}

/**
 * "Wrong song?" on a finished card: the corrected name's lyrics pinned onto the lines the import
 * had before its pin (their timing is what was heard), then reviewed again.
 */
export async function repinWithSong(p: { fetchFn: FetchLike; projectId: string; current: LyricLine[]; durationSec: number; title: string; artist: string; newId: () => string }): Promise<PinStageResult> {
  const saved = loadAutoReview(p.projectId);
  const base = saved?.before?.length ? saved.before : p.current;
  return runPinStage({
    fetchFn: p.fetchFn,
    lines: base,
    heardLines: base,
    durationSec: p.durationSec,
    fileName: '',
    titleHint: p.title,
    artistHint: p.artist,
    newId: p.newId,
  });
}
