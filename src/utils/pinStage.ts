/**
 * Last stage of every import (2026-12-27): find the song for sure, pin its official lyrics onto the
 * clip, then the automatic review (see songFinder.ts, lyricsPin.ts, autoReview.ts).
 *
 * Never fails the import: every step that cannot finish keeps what the pipeline already made.
 */
import { autoReviewLyrics, describeFixes, type ReviewFix } from './autoReview';
import { fetchReferenceLyrics, findSong, looksLikeFileId, confidenceWithLyrics, type FetchLike, type FoundSong, type ReferenceLyrics } from './songFinder';
import { anchorLinesToLrc, estimateSongSecAtClipStart, pinReferenceLyrics, type PinHow } from './lyricsPin';
import { heardWordsOf, type TimedWordIn } from './excerptAlign';
import type { VocalAnalysis } from './audioRefine';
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
  try {
    const userNamed = Boolean(p.titleHint?.trim() && !looksLikeFileId(p.titleHint));
    const pipelineSure = p.wordsAreOfficial && (p.pipelineSong?.confidence ?? 0) >= 0.8 && !userNamed;
    let found: FoundSong | null = null;
    if (pipelineSure && p.pipelineSong) {
      found = { title: p.pipelineSong.title, artist: p.pipelineSong.artist, confidence: p.pipelineSong.confidence, signals: ['pipeline'], alternatives: [] };
      if (p.shazam?.songSecAtClipStart != null) found = { ...found, songSecAtClipStart: p.shazam.songSecAtClipStart, speed: p.shazam.speed };
    } else {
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
      found = r.found;
    }
    songSecAt = found?.songSecAtClipStart;
    songSpeed = found?.speed;
    if (found && found.confidence >= 0.35 && !p.signal?.aborted) {
      song = { title: found.title, artist: found.artist, confidence: found.confidence, signals: found.signals, alternatives: found.alternatives };
      if (!pipelineSure) {
        p.onStage?.(`Getting the official lyrics of "${found.title}"…`);
        const refs = await fetchReferenceLyrics({ fetchFn: p.fetchFn, title: found.title, artist: found.artist, durationSec: p.durationSec, heardText, signal: p.signal });
        tried.push(...refs.tried);
        reference = refs.best;
        if (reference) {
          const conf = confidenceWithLyrics(found, reference.coverage, heard.length);
          song = { ...song, confidence: Math.round(conf * 1000) / 1000 };
          const usable = conf >= 0.5 || found.signals.includes('user');
          if (usable) {
            p.onStage?.('Pinning the official lyrics to the singing…');
            let pin = pinReferenceLyrics({
              heardLines: p.heardLines,
              durationSec: p.durationSec,
              ref: reference,
              songSecAtClipStart: found.songSecAtClipStart ?? null,
              speed: found.speed ?? null,
              analysis: p.analysis,
              heardText,
            });
            if ((!pin || pin.how !== 'aligned') && p.rawHeardLines && heardWordsOf(p.rawHeardLines).length >= 3) {
              const raw = pinReferenceLyrics({ heardLines: p.rawHeardLines, durationSec: p.durationSec, ref: reference, songSecAtClipStart: found.songSecAtClipStart ?? null, speed: found.speed ?? null, analysis: p.analysis, heardText });
              if (raw && (!pin || raw.how === 'aligned')) pin = raw;
            }
            // the best-matching version had no timestamps: another version's synced lines can still place it
            if (!pin) {
              for (const alt of refs.all) {
                if (alt === reference || !alt.entries) continue;
                pin = pinReferenceLyrics({ heardLines: p.heardLines, durationSec: p.durationSec, ref: alt, songSecAtClipStart: found.songSecAtClipStart ?? null, speed: found.speed ?? null, analysis: p.analysis, heardText });
                if (pin) {
                  reference = alt;
                  break;
                }
              }
            }
            if (pin && pin.lines.length && pin.confidence >= 0.45) {
              lines = toLyricLines(pin.lines, p.newId);
              referenceLines = pin.lines.map((l) => l.text);
              song = { ...song, lyricsSource: reference.source, pinned: pin.how };
            }
          }
        }
      } else {
        song = { ...song, lyricsSource: 'verified by the song agent' };
      }
    }
  } catch (err) {
    if (p.signal?.aborted) throw err;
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
  return {
    lines: rv.lines as LyricLine[],
    song,
    review: { count: fixes.length, note: describeFixes(fixes), fixes: fixes.slice(0, 40) },
    before,
    reference,
    tried,
  };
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
}

const KEY = (projectId: string) => `starplaylist.autoReview.v1.${projectId}`;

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
