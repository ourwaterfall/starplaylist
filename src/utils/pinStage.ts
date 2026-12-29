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
import { formatSection, heardWordsWithLineStarts, rankSections } from './sectionPlacement';
import { heardExtraLines } from './heardExtras';
import { dropTranslationLines, songLanguage } from './lyricLanguage';

/** Heard words with the model's confidence when it gave one. */
function wordsWithConfidence(lines: unknown): Array<TimedWordIn & { confidence?: number }> {
  const out: Array<TimedWordIn & { confidence?: number }> = [];
  for (const l of Array.isArray(lines) ? lines : []) {
    const ws = Array.isArray((l as { words?: unknown })?.words) ? ((l as { words: Array<Record<string, unknown>> }).words) : [];
    if (ws.length) {
      for (const w of ws) {
        const text = String(w?.text ?? w?.word ?? '').trim();
        const start = Number(w?.start);
        if (!text || !Number.isFinite(start)) continue;
        const end = Number(w?.end);
        const c = Number(w?.confidence ?? w?.probability);
        out.push({ text, start, end: Number.isFinite(end) ? end : start + 0.25, ...(Number.isFinite(c) ? { confidence: c } : {}) });
      }
    } else out.push(...heardWordsOf([l]));
  }
  return out.sort((a, b) => a.start - b.start);
}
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
  /** "Wrong section?": the user's pick of where the clip sits in the song (skips the placement). */
  forceSection?: { songSecAtClipStart: number; speed: number } | null;
  /** The pipeline's lines already are the verified official words (re-pinning is skipped). */
  wordsAreOfficial?: boolean;
  /** The official lyrics the pipeline verified (for the review), when any. */
  officialText?: string | null;
  /** The language the user typed for the song (import window / batch), when any. */
  languageHint?: string;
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
  /** Where in the song the clip sits (the section the lyrics were taken from), when known. */
  section?: SongSection;
  /** Other places in the song the clip could be (for the "Wrong section?" picker), best first. */
  sectionChoices?: SectionChoice[];
}

/** Another place in the song the clip might sit ("Wrong section?" picker). */
export interface SectionChoice {
  songSecAtClipStart: number;
  speed: number;
  /** "1:42–2:05" */
  label: string;
  /** The first lyric line there. */
  preview: string;
}

/** The part of the song the clip's lyrics were taken from (shown on the card: "Section 1:42–2:05"). */
export interface SongSection {
  /** Song time at the clip's first sample, s. */
  songSecAtClipStart: number;
  /** Clip speed vs the release (1.25 = sped up). */
  speed: number;
  /** Song time span the clip covers, s. */
  fromSec: number;
  toSec: number;
  /** What placed it: Shazam's fingerprint, the heard words, or the user's pick. */
  how: 'shazam' | 'heard' | 'user' | 'estimated';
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
  let sectionHow: SongSection['how'] = 'shazam';
  let sectionChoices: SectionChoice[] = [];
  const placements = new Map<ReferenceLyrics, Placement>();
  // the words used to find the clip's place: what the speech models really heard. The pipeline's own
  // lines are official words (the song agent's / Gemini's idea of the lyrics, often another chorus)
  // when wordsAreOfficial: then only the raw heard lines count, and with none Shazam alone places it
  const rawCount = heardWordsOf(p.rawHeardLines).length;
  const heardIsOwnText = Boolean(p.wordsAreOfficial) && rawCount < 3;
  const placementHeard = heardWordsWithLineStarts(p.wordsAreOfficial && rawCount >= 3 ? p.rawHeardLines : heardWordsOf(p.heardLines).length >= 3 ? p.heardLines : p.rawHeardLines);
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
        const refs = await fetchReferenceLyrics({ fetchFn: p.fetchFn, title: found.title, artist: found.artist, durationSec: p.durationSec, heardText, languageHint: p.languageHint, signal: p.signal });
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
            // where in the song the clip sits, per lyric version (each version has its own timeline)
            // (sectionPlacement.ts: scored on the heard words at their times, not by the first matching line)
            const posFor = (ref: ReferenceLyrics | null): Placement => {
              const cached = ref ? placements.get(ref) : undefined;
              if (cached) return cached;
              const pl = placeClip({ ref, found, shazamSure, heard: placementHeard, heardIsOwnText, durationSec: p.durationSec, force: p.forceSection || null });
              if (ref) placements.set(ref, pl);
              return pl;
            };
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
              songSecAtClipStart: posFor(reference).at,
              speed: posFor(reference).speed,
              analysis: p.analysis,
              heardText,
              shazamSure: posFor(reference).sure,
            });
            // Shazam-placed skeleton: the synced version whose lines the heard words land on best (a remix's
            // own LRC, not the album version's: e2e Diamonds remix, 2026-12-27, BetterLyrics' album LRC ranked first)
            if (shazamSure || posFor(reference).sure) {
              for (const alt of refs.all) {
                if (alt === reference || !alt.entries || outlier(alt)) continue;
                // the exact version placed: kept
                if (exact && reference === exact && pin?.how === 'shazam-lrc') break;
                const other = pinReferenceLyrics({ heardLines: p.heardLines, durationSec: p.durationSec, ref: alt, songSecAtClipStart: posFor(alt).at, speed: posFor(alt).speed, analysis: p.analysis, heardText, shazamSure: posFor(alt).sure });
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
              const raw = pinReferenceLyrics({ heardLines: p.rawHeardLines, durationSec: p.durationSec, ref: reference, songSecAtClipStart: posFor(reference).at, speed: posFor(reference).speed, analysis: p.analysis, heardText, shazamSure: posFor(reference).sure });
              if (raw && (!pin || raw.how === 'aligned')) pin = raw;
            }
            // the best-matching version had no timestamps: another version's synced lines can still place it
            if (!pin) {
              for (const alt of refs.all) {
                if (alt === reference || !alt.entries || outlier(alt)) continue;
                pin = pinReferenceLyrics({ heardLines: p.heardLines, durationSec: p.durationSec, ref: alt, songSecAtClipStart: posFor(alt).at, speed: posFor(alt).speed, analysis: p.analysis, heardText, shazamSure: posFor(alt).sure });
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
              const pl = posFor(reference);
              sectionHow = pl.how;
              sectionChoices = pl.choices;
              if (pl.note) tried.push(pl.note);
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
      sectionHow = 'estimated';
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
  // spoken words / ad-libs heard clear of the official lines (confirmed by two transcriptions or a
  // high model confidence, voice active): their own lines, tagged "heard" (heardExtras.ts)
  if (song?.pinned && reference && !heardIsOwnText && rv.lines.length) {
    const officialText = [...(reference.entries || []).map((e) => e.text), ...(reference.plain || [])].join('\n');
    const extras = heardExtraLines({ lines: rv.lines, officialText, heardA: wordsWithConfidence(p.heardLines), heardB: wordsWithConfidence(p.rawHeardLines), durationSec: p.durationSec, analysis: p.analysis });
    if (extras.length) {
      rv.lines = [...(rv.lines as LyricLine[]), ...extras.map((e) => ({ id: p.newId(), text: e.text, start: e.start, end: e.end, words: e.words, heard: true }))].sort((a, b) => a.start - b.start);
      fixes.push({ kind: 'words', at: extras[0].start, detail: `${extras.length} heard line${extras.length === 1 ? '' : 's'} not in the official lyrics kept (tagged "heard")` });
    }
  }
  if (song?.pinned) {
    const changed = before.map((l) => l.text.toLowerCase()).join('\n') !== rv.lines.map((l) => l.text.toLowerCase()).join('\n');
    if (changed) fixes.unshift({ kind: 'words', at: 0, detail: `official lyrics pinned from ${song.lyricsSource}` });
  }
  // only the song's own language (2026-12-28): lines that are translations of other lines (a speech
  // model's translated words, a bilingual source's translation rows) go; genuine mixed-language lines stay
  {
    const officialForLang = song?.pinned && reference ? [...(reference.entries || []).map((e) => e.text), ...(reference.plain || [])].join('\n') : p.wordsAreOfficial && p.officialText ? p.officialText : '';
    const lang = songLanguage({ hint: p.languageHint, heard: officialForLang || heardText, title: song?.title || p.titleHint, artist: song?.artist || p.artistHint });
    const kept = dropTranslationLines(rv.lines as LyricLine[], { expected: lang, official: officialForLang || null });
    if (kept.dropped && kept.lines.length) {
      rv.lines = kept.lines;
      fixes.push({ kind: 'words', at: 0, detail: `${kept.dropped} line${kept.dropped === 1 ? '' : 's'} in another language than the song removed (translations)` });
    }
  }
  if (song && !song.pinned) song = { ...song, note: why || 'the official lyrics could not be pinned' };
  if (song?.pinned && Number.isFinite(songSecAt as number)) {
    const sec = sectionOf(songSecAt as number, songSpeed || 1, p.durationSec, sectionHow);
    const others = sectionChoices.filter((c) => Math.abs(c.songSecAtClipStart - sec.songSecAtClipStart) > 2 || Math.abs(c.speed / sec.speed - 1) > 0.04);
    song = { ...song, section: sec, ...(others.length ? { sectionChoices: others.slice(0, 6) } : {}) };
  }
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

interface Placement {
  at: number | null;
  speed: number | null;
  /** Use the synced lines at this position as the skeleton (Shazam-sure, heard-sure or the user's pick). */
  sure: boolean;
  how: SongSection['how'];
  choices: SectionChoice[];
  note?: string;
}

/**
 * Where the clip sits in one lyric version (2026-12-27, "the wrong song lyrics section even if the
 * song is identified"): Shazam's position when it has one, unless the heard words clearly sit
 * elsewhere in this version (another recording's timeline: a sped-up re-upload, a radio edit);
 * with no Shazam position, the best time-aware placement of the heard words when it is clear.
 */
export function placeClip(p: {
  ref: ReferenceLyrics | null;
  found: Pick<FoundSong, 'songSecAtClipStart' | 'speed'>;
  shazamSure: boolean;
  heard: TimedWordIn[];
  heardIsOwnText: boolean;
  durationSec: number;
  force: { songSecAtClipStart: number; speed: number } | null;
}): Placement {
  const shz = p.shazamSure ? { at: p.found.songSecAtClipStart as number, speed: p.found.speed && p.found.speed > 0.5 && p.found.speed < 2 ? p.found.speed : 1 } : null;
  if (p.force && Number.isFinite(p.force.songSecAtClipStart)) return { at: p.force.songSecAtClipStart, speed: p.force.speed || 1, sure: Boolean(p.ref?.entries), how: 'user', choices: [] };
  const base: Placement = { at: shz?.at ?? null, speed: shz?.speed ?? null, sure: p.shazamSure, how: 'shazam', choices: [] };
  if (!p.ref?.entries || p.heardIsOwnText || p.heard.length < 3) return base;
  const rk = rankSections({ entries: p.ref.entries, heard: p.heard, durationSec: p.durationSec, prior: shz ? { songSecAtClipStart: shz.at, speed: shz.speed } : null });
  const choices: SectionChoice[] = rk.candidates.map((c) => ({ songSecAtClipStart: c.songSecAtClipStart, speed: c.speed, label: formatSection(c.songSecAtClipStart, c.songSecAtClipStart + p.durationSec * c.speed), preview: c.firstLine }));
  const b = rk.best;
  if (shz) {
    const away = b ? Math.abs(b.songSecAtClipStart - shz.at) > 4 || Math.abs(b.speed / shz.speed - 1) > 0.06 : false;
    if (b && away && rk.confident && rk.priorScore != null && b.matched >= 6 && b.score >= rk.priorScore + Math.max(3, Math.abs(rk.priorScore) * 0.6)) {
      return { at: b.songSecAtClipStart, speed: b.speed, sure: true, how: 'heard', choices, note: `section: heard words sit at ${formatSection(b.songSecAtClipStart, b.songSecAtClipStart + p.durationSec * b.speed)} of this version, not at Shazam's position (another recording's timeline)` };
    }
    return { ...base, choices };
  }
  // no Shazam position: the heard-word alignment (pinReferenceLyrics) places the lines; a time-aware
  // placement used as the skeleton here scored worse on the user's clips (transcripts whose word times
  // are spread evenly over each line: 4/10 vs 5/10), so it only feeds the "Wrong section?" choices.
  // The section that is shown comes from the pinned lines (estimateSongSecAtClipStart, every repeat weighed).
  return { ...base, choices: b && rk.confident ? choices : choices.slice(0, 6) };
}

/** The song span a clip covers at a position / speed. */
export function sectionOf(songSecAtClipStart: number, speed: number, durationSec: number, how: SongSection['how']): SongSection {
  const sp = speed > 0.5 && speed < 2 ? speed : 1;
  const r = (n: number) => Math.round(n * 100) / 100;
  return { songSecAtClipStart: r(songSecAtClipStart), speed: Math.round(sp * 1000) / 1000, fromSec: r(Math.max(0, songSecAtClipStart)), toSec: r(songSecAtClipStart + durationSec * sp), how };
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
    if (song.section) bits.push(`Section ${formatSection(song.section.fromSec, song.section.toSec)} of song${Math.abs(song.section.speed - 1) > 0.02 ? ` at ${song.section.speed}x` : ''}`);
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

/**
 * "Wrong section?": the same song's lyrics from the place in the song the user picked, on the timing
 * the import heard (its lines before the pin).
 */
export async function repinAtSection(p: { fetchFn: FetchLike; projectId: string; current: LyricLine[]; durationSec: number; title: string; artist: string; section: { songSecAtClipStart: number; speed: number }; newId: () => string }): Promise<PinStageResult> {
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
    forceSection: p.section,
    newId: p.newId,
  });
}
