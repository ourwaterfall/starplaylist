/**
 * Multiple songs inside ONE audio file (2026-12-31): a medley / mashup / compilation (e.g. Macarena
 * followed by Heart Attack) is scanned in overlapping windows, each window is recognised, and the
 * windows are grouped into song sections. Each section gets its own title / artist and its own timed
 * lyrics placed inside that section only, so the preview and export show Macarena's lyrics while the
 * Macarena part plays and Heart Attack's while that part plays.
 *
 * Pure (no DOM, no network): window planning, acoustic boundary detection, section segmentation,
 * per-section lyrics placement and merging into one flat timeline (the shape the preview, export and
 * every style already use: LyricLine[] with start/end and words[]).
 */
import { nameSimilarity } from './lyricsAgent.ts';

/* ------------------------------------------ Types ------------------------------------------ */

export interface ScanWindow {
  index: number;
  /** Start of the window in the audio (seconds). */
  atSec: number;
  /** Length of the sampled audio (seconds). */
  sampleSec: number;
  endSec: number;
}

export interface WindowPlanOptions {
  /** Length of each fingerprint window (default 12 s, Shazam's own sample length). */
  sampleSec?: number;
  /** Smallest gap between window starts (default 6 s). */
  hopSec?: number;
  /** Most windows to fingerprint (default 14). */
  maxWindows?: number;
  /** Audio shorter than this is always a single window (default 20 s). */
  minMultiSec?: number;
}

/**
 * Where to listen across the audio. Short audio = one window at the start (exactly the old
 * single-song behaviour); longer audio = overlapping windows spread over the whole file so every
 * part is heard, capped so Shazam is not flooded.
 */
export function planScanWindows(durationSec: number, opts: WindowPlanOptions = {}): ScanWindow[] {
  const dur = Number(durationSec);
  if (!(dur > 0)) return [];
  const sampleSec = Math.min(opts.sampleSec ?? 12, dur);
  const minMultiSec = opts.minMultiSec ?? 20;
  const maxWindows = Math.max(1, opts.maxWindows ?? 14);
  if (dur <= sampleSec + 2 || dur < minMultiSec || maxWindows === 1) {
    return [{ index: 0, atSec: 0, sampleSec: Number(dur.toFixed(2)), endSec: Number(dur.toFixed(2)) }];
  }
  const usable = dur - sampleSec;
  const minHop = opts.hopSec ?? 6;
  const hop = Math.max(minHop, usable / Math.max(1, maxWindows - 1));
  const starts: number[] = [];
  for (let i = 0; i < maxWindows; i++) {
    const at = Math.min(usable, i * hop);
    if (starts.length && Math.abs(at - starts[starts.length - 1]) < 1) break;
    starts.push(Number(at.toFixed(2)));
    if (at >= usable - 0.05) break;
  }
  return starts.map((atSec, index) => ({ index, atSec, sampleSec, endSec: Number(Math.min(dur, atSec + sampleSec).toFixed(2)) }));
}

/** What the ensemble decided about one window. */
export interface WindowRecognition {
  title: string;
  artist: string;
  confidence: number;
  engines: string[];
  /** Song position (seconds into the release) at the window start, when a fingerprint engine knew it. */
  songSecAtWindow?: number;
  speed?: number;
}

export interface WindowResult {
  windowIndex: number;
  atSec: number;
  sampleSec: number;
  endSec: number;
  song: WindowRecognition | null;
  /** Why nothing was recognised (rate limit, silence, no match). */
  error?: string;
}

export interface SongSection {
  id: string;
  /** Audio time (seconds) where this song starts / ends. */
  start: number;
  end: number;
  title: string;
  artist: string;
  /** 0..1 confidence of the section's song. */
  confidence: number;
  /** Engine ids that named this song in this section. */
  engines: string[];
  /** Song position at `start` (for placing synced lyrics), when known. */
  songSecAtStart?: number;
  speed?: number;
  /** Window indexes that heard this song. */
  windows: number[];
  coverArt?: string;
  lrclibId?: number;
  lyricsProvider?: string;
}

/* ----------------------------------- Acoustic boundaries ----------------------------------- */

function unit(v: ArrayLike<number>): Float32Array {
  let sum = 0;
  for (let i = 0; i < v.length; i++) sum += v[i] * v[i];
  const n = Math.sqrt(sum);
  const out = new Float32Array(v.length);
  if (n > 1e-9) for (let i = 0; i < v.length; i++) out[i] = v[i] / n;
  return out;
}

function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na < 1e-9 || nb < 1e-9) return 0;
  return dot / Math.sqrt(na * nb);
}

export interface AcousticBoundaryOptions {
  /** Half-window of frames compared before / after a point (default 6 s). */
  compareSec?: number;
  /** Smallest gap between two boundaries (default 10 s). */
  minGapSec?: number;
  /** Novelty needed to call a boundary (0..1, default 0.12). */
  threshold?: number;
}

/** One acoustic song-change candidate with how strongly the audio changes there (0..1). */
export interface AcousticChange {
  /** Audio time in seconds. */
  time: number;
  /** 1 − cosine(before, after): 0 = identical, 1 = completely different. */
  strength: number;
}

/**
 * Song-change candidates from audio features (chroma frames, one per hop, e.g. 0.25 s) WITH their
 * strength: at each point the mean chroma of the seconds before is compared with the seconds after;
 * a drop in similarity is a novelty peak. Peaks above the threshold (spaced at least minGapSec
 * apart) are returned as audio times in seconds.
 */
export function detectAcousticChanges(frames: ArrayLike<number>[], hopSec: number, opts: AcousticBoundaryOptions = {}): AcousticChange[] {
  const n = frames.length;
  if (n < 8 || !(hopSec > 0)) return [];
  const compareFrames = Math.max(2, Math.round((opts.compareSec ?? 6) / hopSec));
  const minGapFrames = Math.max(1, Math.round((opts.minGapSec ?? 10) / hopSec));
  const threshold = opts.threshold ?? 0.12;
  const u = frames.map((f) => unit(f));
  const novelty = new Float64Array(n);
  for (let i = compareFrames; i < n - compareFrames; i++) {
    const before = new Float32Array(u[0].length);
    const after = new Float32Array(u[0].length);
    for (let k = 1; k <= compareFrames; k++) {
      const a = u[i - k];
      const b = u[i + k - 1];
      for (let d = 0; d < before.length; d++) {
        before[d] += a[d];
        after[d] += b[d];
      }
    }
    novelty[i] = Math.max(0, 1 - cosine(before, after));
  }
  const peaks: Array<{ i: number; v: number }> = [];
  for (let i = 1; i < n - 1; i++) {
    if (novelty[i] < threshold) continue;
    if (novelty[i] < novelty[i - 1] || novelty[i] < novelty[i + 1]) continue;
    peaks.push({ i, v: novelty[i] });
  }
  peaks.sort((a, b) => b.v - a.v);
  const picked: Array<{ i: number; v: number }> = [];
  for (const p of peaks) {
    if (picked.some((q) => Math.abs(q.i - p.i) < minGapFrames)) continue;
    picked.push(p);
  }
  return picked
    .sort((a, b) => a.i - b.i)
    .map((p) => ({ time: Number((p.i * hopSec).toFixed(2)), strength: Number(p.v.toFixed(4)) }));
}

/**
 * Song-change candidates from audio features (chroma frames, one per hop, e.g. 0.25 s): at each
 * point the mean chroma of the seconds before is compared with the seconds after; a drop in
 * similarity is a novelty peak. Peaks above the threshold (spaced at least minGapSec apart) are
 * returned as audio times in seconds.
 */
export function detectAcousticBoundaries(frames: ArrayLike<number>[], hopSec: number, opts: AcousticBoundaryOptions = {}): number[] {
  return detectAcousticChanges(frames, hopSec, opts).map((c) => c.time);
}

/* --------------------------------------- Segmentation -------------------------------------- */

function sectionKey(title: string, artist: string): string {
  const t = String(title || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\((?:feat|ft|with|from|remaster|version|edit)[^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[^a-z0-9]+/g, '');
  const a = String(artist || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/,|&| and | x | feat\.?| ft\.?/)[0]
    .replace(/[^a-z0-9]+/g, '');
  return `${t}|${a}`;
}

export function sameSectionSong(a: { title: string; artist: string }, b: { title: string; artist: string }): boolean {
  const ta = String(a.title || '');
  const tb = String(b.title || '');
  if (!ta || !tb) return false;
  const sim = nameSimilarity(ta, tb);
  if (sim < 0.85 && sectionKey(ta, '') !== sectionKey(tb, '')) return false;
  const aa = String(a.artist || '').trim();
  const ba = String(b.artist || '').trim();
  if (!aa || !ba) return true;
  const ka = sectionKey('', aa);
  const kb = sectionKey('', ba);
  return ka === kb || ka.includes(kb) || kb.includes(ka) || nameSimilarity(aa, ba) >= 0.5;
}

export interface SegmentOptions {
  durationSec: number;
  /** Acoustic song-change candidates (detectAcousticBoundaries). */
  acousticBoundaries?: number[];
  /** The same candidates with their strength (detectAcousticChanges); used to place the split inside a stretch of unheard windows. */
  acousticChanges?: AcousticChange[];
  /** A section shorter than this is a stray window, not a song (default 12 s). */
  minSectionSec?: number;
  /** How far a boundary may move to sit on an acoustic change (default 6 s). */
  snapSec?: number;
  /** Smallest acoustic change strength that may place a boundary between two songs inside unheard windows (default 0.1). */
  splitThreshold?: number;
}

/** Where the change between two adjacent windows most likely is: the middle of their overlap. */
export function boundaryBetween(a: WindowResult, b: WindowResult): number {
  const lo = b.atSec;
  const hi = Math.min(a.endSec, b.endSec);
  if (hi > lo) return (lo + hi) / 2;
  return (a.endSec + b.atSec) / 2;
}

function snapToAcoustic(t: number, boundaries: number[], tolerance: number): number {
  let best: number | null = null;
  let bestD = tolerance;
  for (const b of boundaries) {
    const d = Math.abs(b - t);
    if (d <= bestD) {
      bestD = d;
      best = b;
    }
  }
  return best != null ? best : t;
}

/**
 * Turn per-window recognitions into song sections:
 *   1. windows with no match take the song of their neighbours (a quiet gap or one failed tag in the
 *      middle of a song is still that song);
 *   2. consecutive windows naming the same song form a section;
 *   3. the boundary between two sections sits in the overlap of the two windows, snapped onto an
 *      acoustic change when one is close;
 *   4. sections shorter than minSectionSec are absorbed into their neighbour (a single stray window);
 *   5. the first section starts at 0 and the last ends at the audio's length.
 */
export function segmentSongSections(windows: WindowResult[], opts: SegmentOptions): SongSection[] {
  const dur = Math.max(0, Number(opts.durationSec) || 0);
  const sorted = [...windows].sort((a, b) => a.atSec - b.atSec);
  if (sorted.length === 0) return [];
  const minSec = opts.minSectionSec ?? 12;
  const snap = opts.snapSec ?? 6;
  const boundaries = (opts.acousticBoundaries || []).filter((t) => Number.isFinite(t) && t > 0 && t < dur).sort((a, b) => a - b);
  const changes = (opts.acousticChanges || []).filter((c) => c && Number.isFinite(c.time) && c.time > 0 && c.time < dur);

  // 1 — windows with no match take a neighbour's song, but never blindly across a song change: a
  // stretch of unheard windows between two different songs is split where the audio changes (or,
  // with no acoustic hint, in the middle of the stretch) so the boundary stays between the two
  // windows that really heard each song instead of snapping to the edge of one window.
  const labels: Array<WindowRecognition | null> = sorted.map((w) => w.song && w.song.title ? w.song : null);
  const splitStrength = opts.splitThreshold ?? 0.1;
  for (let i = 0; i < labels.length; i++) {
    if (labels[i]) continue;
    let j = i;
    while (j < labels.length && !labels[j]) j++;
    const left = i > 0 ? labels[i - 1] : null;
    const right = j < labels.length ? labels[j] : null;
    if (left && right && !sameSectionSong(left, right)) {
      const lo = Math.min(sorted[i - 1].endSec ?? sorted[i - 1].atSec, sorted[j].atSec);
      const hi = Math.max(sorted[i - 1].endSec ?? sorted[i - 1].atSec, sorted[j].atSec);
      const middle = (lo + hi) / 2;
      let split = middle;
      const inSpan = changes.filter((c) => c.time >= lo - 2 && c.time <= hi + 2 && c.strength >= splitStrength).sort((a, b) => b.strength - a.strength);
      if (inSpan.length) split = inSpan[0].time;
      else {
        const near = boundaries.filter((t) => t >= lo - 2 && t <= hi + 2);
        if (near.length) split = near.reduce((best, t) => (Math.abs(t - middle) < Math.abs(best - middle) ? t : best), near[0]);
      }
      for (let k = i; k < j; k++) labels[k] = (sorted[k].atSec + sorted[k].endSec) / 2 < split ? left : right;
    } else {
      for (let k = i; k < j; k++) labels[k] = left || right;
    }
    i = j;
  }
  if (labels.every((l) => !l)) return [];

  // 2 — runs of the same song
  type Run = { song: WindowRecognition; windows: number[] };
  const runs: Run[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const l = labels[i]!;
    const last = runs[runs.length - 1];
    if (last && sameSectionSong(last.song, l)) last.windows.push(i);
    else runs.push({ song: l, windows: [i] });
  }

  // 3/4 — boundaries, then absorb runs that are too short
  const build = (): SongSection[] => {
    const sections: SongSection[] = [];
    for (let r = 0; r < runs.length; r++) {
      const run = runs[r];
      const first = sorted[run.windows[0]];
      const last = sorted[run.windows[run.windows.length - 1]];
      let start = r === 0 ? 0 : boundaryBetween(sorted[runs[r - 1].windows[runs[r - 1].windows.length - 1]], first);
      let end = r === runs.length - 1 ? dur : boundaryBetween(last, sorted[runs[r + 1].windows[0]]);
      if (r > 0) start = snapToAcoustic(start, boundaries, snap);
      if (r < runs.length - 1) end = snapToAcoustic(end, boundaries, snap);
      start = Math.max(0, Math.min(dur, start));
      end = Math.max(start, Math.min(dur, end));
      const speed = run.song.speed && run.song.speed > 0 ? run.song.speed : 1;
      // song position at the section start from every window that knew its position (median)
      const positions = run.windows
        .map((wi) => {
          const w = sorted[wi];
          const s = w.song?.songSecAtWindow;
          if (typeof s !== 'number' || !Number.isFinite(s)) return null;
          const sp = w.song?.speed && w.song.speed > 0 ? w.song.speed : 1;
          return s - (w.atSec - start) * sp;
        })
        .filter((x): x is number => x != null && Number.isFinite(x))
        .sort((a, b) => a - b);
      const songSecAtStart = positions.length ? Number(positions[Math.floor(positions.length / 2)].toFixed(2)) : undefined;
      sections.push({
        id: `sec-${r + 1}`,
        start: Number(start.toFixed(2)),
        end: Number(end.toFixed(2)),
        title: run.song.title,
        artist: run.song.artist,
        confidence: run.song.confidence,
        engines: run.song.engines,
        windows: run.windows.map((wi) => sorted[wi].windowIndex),
        ...(songSecAtStart != null && songSecAtStart >= -1 ? { songSecAtStart: Math.max(0, songSecAtStart) } : {}),
        speed,
      });
    }
    return sections;
  };

  let sections = build();
  // absorb sections shorter than minSec (keep the neighbour's song), repeat while it changes
  for (let guard = 0; guard < 8; guard++) {
    const shortIdx = sections.findIndex((s) => s.end - s.start < minSec);
    if (shortIdx < 0 || sections.length === 1) break;
    const victim = sections[shortIdx];
    const prev = sections[shortIdx - 1];
    const next = sections[shortIdx + 1];
    const into = prev && (!next || prev.end - prev.start >= next.end - next.start) ? prev : next;
    if (into) {
      into.windows = [...new Set([...into.windows, ...victim.windows])].sort((a, b) => a - b);
    }
    sections.splice(shortIdx, 1);
    // extend the neighbour over the removed span
    if (into === prev && next) prev.end = next.start;
    if (into === next && prev) next.start = prev.end;
    if (shortIdx === 0 && next) next.start = 0;
    if (shortIdx === sections.length && prev) prev.end = dur;
    sections = sections.map((s, i) => ({ ...s, id: `sec-${i + 1}` }));
  }
  // merge neighbours that ended up as the same song
  const merged: SongSection[] = [];
  for (const s of sections) {
    const last = merged[merged.length - 1];
    if (last && sameSectionSong(last, s)) {
      last.end = s.end;
      last.windows = [...new Set([...last.windows, ...s.windows])].sort((a, b) => a - b);
      if (s.confidence > last.confidence) {
        last.confidence = s.confidence;
        last.engines = [...new Set([...last.engines, ...s.engines])];
      }
    } else merged.push({ ...s });
  }
  merged.forEach((s, i) => (s.id = `sec-${i + 1}`));
  if (merged.length) {
    merged[0].start = 0;
    merged[merged.length - 1].end = dur;
  }
  return merged;
}

/** The section playing at `time` (seconds). */
export function sectionAt(sections: ReadonlyArray<Pick<SongSection, 'start' | 'end'>>, time: number): number {
  for (let i = 0; i < sections.length; i++) if (time >= sections[i].start && time < sections[i].end) return i;
  if (sections.length && time >= sections[sections.length - 1].end) return sections.length - 1;
  return -1;
}

/** Does this audio hold more than one distinct song? */
export function hasMultipleSongs(sections: ReadonlyArray<Pick<SongSection, 'title' | 'artist'>>): boolean {
  const named = sections.filter((s) => s.title && s.title.trim());
  if (named.length < 2) return false;
  for (let i = 1; i < named.length; i++) if (!sameSectionSong(named[0], named[i])) return true;
  return false;
}

/**
 * Merge neighbouring sections that the ensemble (after voting) decided are the same song — e.g. a
 * part Shazam first named differently but the lyric / catalogue engines then agreed on. The merged
 * section spans both and keeps the first section's song position.
 */
export function mergeSameSongSections<T extends SongSection>(sections: T[]): T[] {
  const out: T[] = [];
  for (const s of sections) {
    const last = out[out.length - 1];
    if (last && last.title && s.title && sameSectionSong(last, s)) {
      last.end = Math.max(last.end, s.end);
      last.windows = [...new Set([...last.windows, ...s.windows])].sort((a, b) => a - b);
      last.engines = [...new Set([...last.engines, ...s.engines])];
      if (s.confidence > last.confidence) {
        last.confidence = s.confidence;
        last.coverArt = s.coverArt ?? last.coverArt;
        last.lrclibId = s.lrclibId ?? last.lrclibId;
        last.lyricsProvider = s.lyricsProvider ?? last.lyricsProvider;
      }
      if (last.songSecAtStart == null && s.songSecAtStart != null) {
        // the second part started this song at its own position
        last.songSecAtStart = s.songSecAtStart;
        last.speed = s.speed ?? last.speed;
      }
    } else out.push({ ...s });
  }
  out.forEach((s, i) => (s.id = `sec-${i + 1}`));
  return out;
}

/* ------------------------------------ Section lyrics -------------------------------------- */

export interface TimedWord {
  text: string;
  start: number;
  end: number;
}

export interface TimedSectionLine {
  text: string;
  start: number;
  end: number;
  words: TimedWord[];
}

/** Split a line's words across [start, end], longer words taking a little longer. */
export function splitWordsInSpan(text: string, start: number, end: number): TimedWord[] {
  const tokens = String(text || '').split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const span = Math.max(0.1, end - start);
  const weights = tokens.map((t) => Math.max(1, t.replace(/[^\p{L}\p{N}]/gu, '').length));
  const total = weights.reduce((a, b) => a + b, 0) || tokens.length;
  let t = start;
  return tokens.map((tok, i) => {
    const w = (span * weights[i]) / total;
    const out = { text: tok, start: Number(t.toFixed(3)), end: Number((t + w).toFixed(3)) };
    t += w;
    return out;
  });
}

export interface SectionLyricsSource {
  /** Timed lines in SONG time (LRCLIB synced lyrics / LRC entries). */
  synced?: ReadonlyArray<{ time: number; text: string }> | null;
  /** Plain sung lines when the song has no synced lyrics. */
  plain?: ReadonlyArray<string> | null;
}

export interface PlaceLyricsOptions {
  /** Longest a line may stay on screen when the next line is far away (default 4 s). */
  maxLineSec?: number;
}

/**
 * Time one song's lyrics INSIDE its section only:
 *   - synced lyrics: every timestamp is moved to audio time using the song position at the section
 *     start (`songSecAtStart`) and the section's speed; lines before the section or after its end
 *     are dropped, the rest are clipped to [start, end];
 *   - plain lyrics: lines are spread across the section proportionally to their length.
 * Every line gets word timings inside it so every style / the export can animate it.
 */
export function placeSectionLyrics(
  section: Pick<SongSection, 'start' | 'end' | 'songSecAtStart' | 'speed'>,
  src: SectionLyricsSource,
  opts: PlaceLyricsOptions = {}
): TimedSectionLine[] {
  const start = Math.max(0, Number(section.start) || 0);
  const end = Math.max(start, Number(section.end) || 0);
  if (!(end - start > 0.2)) return [];
  const speed = section.speed && section.speed > 0 ? section.speed : 1;
  const maxLine = opts.maxLineSec ?? 4;
  const synced = (src.synced || [])
    .map((e) => ({ time: Number(e.time), text: String(e.text || '').trim() }))
    .filter((e) => Number.isFinite(e.time) && e.text)
    .sort((a, b) => a.time - b.time);
  if (synced.length >= 2) {
    const offset = Number.isFinite(section.songSecAtStart) ? (section.songSecAtStart as number) : 0;
    const mapped = synced
      .map((e) => ({ abs: start + (e.time - offset) / speed, text: e.text }))
      .filter((e) => e.abs >= start - 0.15 && e.abs < end - 0.15)
      .map((e) => ({ abs: Math.max(start, Math.min(end, e.abs)), text: e.text }));
    const out: TimedSectionLine[] = [];
    for (let i = 0; i < mapped.length; i++) {
      const cur = mapped[i];
      const nextAbs = i + 1 < mapped.length ? mapped[i + 1].abs : end;
      const lineEnd = Math.max(cur.abs + 0.25, Math.min(end, Math.min(nextAbs - 0.05, cur.abs + maxLine)));
      const lineStart = Math.min(cur.abs, lineEnd - 0.1);
      out.push({ text: cur.text, start: Number(lineStart.toFixed(3)), end: Number(lineEnd.toFixed(3)), words: splitWordsInSpan(cur.text, lineStart, lineEnd) });
    }
    return out;
  }
  const plain = (src.plain || []).map((l) => String(l || '').trim()).filter(Boolean);
  if (plain.length === 0) return [];
  const weights = plain.map((l) => Math.max(4, l.length));
  const total = weights.reduce((a, b) => a + b, 0);
  const span = end - start;
  let t = start;
  return plain.map((text, i) => {
    const dur = (span * weights[i]) / total;
    const lineStart = t;
    const lineEnd = i === plain.length - 1 ? end : Math.min(end, t + dur - 0.05);
    t += dur;
    return { text, start: Number(lineStart.toFixed(3)), end: Number(Math.max(lineStart + 0.1, lineEnd).toFixed(3)), words: splitWordsInSpan(text, lineStart, Math.max(lineStart + 0.1, lineEnd)) };
  });
}

/** The shape the preview / export / styles use (a subset of LyricLine). */
export interface MergedLyricLine {
  id: string;
  text: string;
  start: number;
  end: number;
  words: TimedWord[];
  /** Which song this line belongs to (multi-song audio). */
  songTitle?: string;
  songArtist?: string;
  songSectionId?: string;
}

export interface SectionLyricsInput {
  sectionId: string;
  lines: TimedSectionLine[];
}

/**
 * Merge every section's timed lyrics into ONE timeline (sorted by start, no overlaps). Each line is
 * tagged with its song so the editor and panel can say which song it is; styles and export keep
 * working unchanged because they only read text / start / end / words.
 */
export function mergeSectionLyrics(
  sections: ReadonlyArray<Pick<SongSection, 'id' | 'start' | 'end' | 'title' | 'artist'>>,
  inputs: ReadonlyArray<SectionLyricsInput>
): MergedLyricLine[] {
  const byId = new Map(sections.map((s) => [s.id, s] as const));
  const out: MergedLyricLine[] = [];
  for (const input of inputs) {
    const sec = byId.get(input.sectionId);
    if (!sec) continue;
    let lastEnd = sec.start;
    const lines = [...input.lines].sort((a, b) => a.start - b.start);
    lines.forEach((line, i) => {
      const start = Math.max(sec.start, Math.min(sec.end, Number(line.start) || 0));
      const end = Math.max(start + 0.05, Math.min(sec.end, Number(line.end) || start + 0.5));
      if (!String(line.text || '').trim()) return;
      const words = (line.words && line.words.length ? line.words : splitWordsInSpan(line.text, start, end)).map((w) => ({
        text: w.text,
        start: Number(Math.max(start, Math.min(end, w.start)).toFixed(3)),
        end: Number(Math.max(start, Math.min(end, Math.max(w.start + 0.02, w.end))).toFixed(3)),
      }));
      out.push({
        id: `${sec.id}-l${i + 1}`,
        text: String(line.text).trim(),
        start: Number(start.toFixed(3)),
        end: Number(Math.max(start + 0.05, end).toFixed(3)),
        words,
        ...(sec.title ? { songTitle: sec.title } : {}),
        ...(sec.artist ? { songArtist: sec.artist } : {}),
        songSectionId: sec.id,
      });
      lastEnd = Math.max(lastEnd, end);
    });
  }
  out.sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  // never let a line run into the next one (different songs' lines stay inside their own section)
  for (let i = 0; i < out.length - 1; i++) {
    const cur = out[i];
    const next = out[i + 1];
    if (cur.end > next.start - 0.02) {
      const end = Math.max(cur.start + 0.05, next.start - 0.02);
      cur.end = Number(end.toFixed(3));
      if (cur.words.length) {
        const last = cur.words[cur.words.length - 1];
        last.end = Number(Math.max(last.start + 0.02, Math.min(last.end, cur.end)).toFixed(3));
      }
    }
  }
  return out;
}

/** "1:05" for the section list. */
export function formatClock(sec: number): string {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
