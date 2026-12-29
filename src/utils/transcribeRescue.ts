/**
 * "Every song gets lyrics" (2026-12-26, the user: many TikTok clips ended as "RETRYING 2/3 … The AI
 * could not transcribe this song"). Pure helpers shared by the server routes and the import
 * pipeline for the rescue ladder that runs when the normal transcription gives nothing usable:
 *
 *  1. lenient reading of whatever the model wrote (JSON, fenced / cut-off JSON, LRC lines,
 *     "0:12 words" lines, or plain text with no times at all - timings are then made up from the
 *     vocal phrases of the audio),
 *  2. a re-worded ask ("what you hear, phonetic is fine") and short segments stitched by offset
 *     (the server side, see server.ts rescueTranscription), within a small call budget,
 *  3. the song's synced / plain lyrics from LRCLIB fitted to the clip,
 *  4. the last resort: an editable timeline of "…" lines over the sung stretches, flagged
 *     "Add lyrics" instead of an error.
 *
 * No Node / DOM APIs: server.ts imports this file directly.
 */
import { parseModelJson } from './modelJson';

export interface RescueLine {
  text: string;
  start: number;
  end: number;
  words?: Array<{ text: string; start: number; end: number }>;
}

export interface Span {
  start: number;
  end: number;
}

export type RescueSource = 'rephrased' | 'segments' | 'transcript' | 'lrclib-synced' | 'lrclib-plain' | 'partial' | 'placeholder';
export type QualityLevel = 'partial' | 'lrclib' | 'low' | 'placeholder';

/** How a rescued result was made; saved on the project so the UI can show a badge. */
export interface TranscriptQuality {
  level: QualityLevel;
  source: RescueSource;
  /** One short sentence for the user. */
  note: string;
  /** The underlying reason the normal path failed (finish reason / HTTP status), for logs. */
  reason?: string;
  /** Each transcription service that was tried and why it failed (sttDiagnostics.ts), for the card. */
  tried?: string[];
}

/** The text placeholder lines carry ("♪" is stripped by the app's lyric cleaner, "…" is kept). */
export const PLACEHOLDER_TEXT = '…';

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** True when a line has at least one real word (letters / digits in any script). */
export function hasRealWords(text: string | null | undefined): boolean {
  const t = String(text ?? '')
    .replace(/\[[^\]]*\]|\([^)]*\)|\{[^}]*\}/g, ' ')
    .replace(/[♪♫♬♩]/g, ' ');
  return /[\p{L}\p{N}]/u.test(t);
}

/** Lines that carry real words, in time order, inside [0, durationSec]. */
export function usableLines(lines: ReadonlyArray<RescueLine> | null | undefined, durationSec: number): RescueLine[] {
  const out: RescueLine[] = [];
  for (const l of lines || []) {
    if (!l || !hasRealWords(l.text)) continue;
    const start = Number(l.start);
    const end = Number(l.end);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    const s = Math.max(0, Math.min(durationSec, start));
    const e = Math.max(s + 0.2, Math.min(durationSec, end));
    out.push({ ...l, text: String(l.text).trim(), start: round3(s), end: round3(Math.min(Math.max(e, s + 0.2), Math.max(durationSec, s + 0.2))) });
  }
  return out.sort((a, b) => a.start - b.start);
}

/* ----------------------------------- timing synthesis ----------------------------------- */

const wordCount = (t: string) => t.trim().split(/\s+/).filter(Boolean).length || 1;

/**
 * Spreads untimed lines over the sung parts of the audio: over the vocal phrases when known
 * (each line gets time in proportion to its words), else evenly over the whole clip.
 */
export function synthesizeTimings(texts: ReadonlyArray<string>, durationSec: number, phrases?: ReadonlyArray<Span> | null): RescueLine[] {
  const clean = texts.map((t) => String(t || '').trim()).filter(Boolean);
  if (!clean.length || !(durationSec > 0)) return [];
  let spans = (phrases || [])
    .map((p) => ({ start: Math.max(0, Number(p.start)), end: Math.min(durationSec, Number(p.end)) }))
    .filter((p) => Number.isFinite(p.start) && Number.isFinite(p.end) && p.end - p.start >= 0.25)
    .sort((a, b) => a.start - b.start);
  const sungTotal = spans.reduce((n, s) => n + (s.end - s.start), 0);
  if (!spans.length || sungTotal < Math.min(3, durationSec * 0.15)) {
    const lead = Math.min(0.5, durationSec * 0.05);
    spans = [{ start: lead, end: Math.max(lead + 0.5, durationSec - lead) }];
  }
  const total = spans.reduce((n, s) => n + (s.end - s.start), 0);
  const weights = clean.map(wordCount);
  const wTotal = weights.reduce((a, b) => a + b, 0);
  // map a position on the "sung timeline" (0..total) to a real time
  const at = (pos: number) => {
    let left = pos;
    for (const s of spans) {
      const len = s.end - s.start;
      if (left <= len) return s.start + left;
      left -= len;
    }
    return spans[spans.length - 1].end;
  };
  const out: RescueLine[] = [];
  let acc = 0;
  for (let i = 0; i < clean.length; i++) {
    const a = (acc / wTotal) * total;
    acc += weights[i];
    const b = (acc / wTotal) * total;
    const start = at(a);
    let end = at(Math.max(a + 0.01, b - 0.01));
    if (end <= start) end = Math.min(durationSec, start + 0.4);
    out.push({ text: clean[i], start: round3(start), end: round3(Math.max(end, start + 0.2)) });
  }
  return out;
}

/** Word times spread across a line by letter count (only when the line has none). */
export function withEvenWords(line: RescueLine): RescueLine {
  if (line.words && line.words.length) return line;
  const toks = line.text.split(/\s+/).filter(Boolean);
  if (!toks.length) return { ...line, words: [] };
  const weights = toks.map((t) => Math.max(1, t.replace(/[^\p{L}\p{N}]/gu, '').length));
  const sum = weights.reduce((a, b) => a + b, 0);
  const span = Math.max(0.2, line.end - line.start);
  let acc = 0;
  const words = toks.map((t, i) => {
    const s = line.start + (acc / sum) * span;
    acc += weights[i];
    const e = line.start + (acc / sum) * span;
    return { text: t, start: round3(s), end: round3(Math.max(e, s + 0.05)) };
  });
  return { ...line, words };
}

/* ------------------------------------ lenient parsing ------------------------------------ */

const LRC_RE = /^\s*\[(\d{1,2}):(\d{1,2}(?:[.,]\d{1,3})?)\]\s*(.*)$/;
// "0:12 words", "00:12.5 - words", "(0:12) words", "12.3s: words", "[12.3] words"
const STAMP_RE = /^\s*[[(]?\s*(?:(\d{1,2}):)?(\d{1,2}(?:[.,]\d{1,3})?)\s*s?\s*[\])]?\s*(?:[-–—:|>]+\s*(?:(?:(\d{1,2}):)?(\d{1,2}(?:[.,]\d{1,3})?)\s*s?\s*[\])]?\s*[-–—:|]*\s*)?)?(.+)$/;

const num = (s: string | undefined) => Number(String(s ?? '').replace(',', '.'));

function linesFromJson(value: unknown): Array<{ text: string; start?: number; end?: number; words?: RescueLine['words'] }> | null {
  const pickArray = (v: unknown): unknown[] | null => {
    if (Array.isArray(v)) return v;
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      for (const k of ['lines', 'lyrics', 'segments', 'result', 'transcript', 'transcription']) {
        if (Array.isArray(o[k])) return o[k] as unknown[];
        if (o[k] && typeof o[k] === 'object') {
          const inner = pickArray(o[k]);
          if (inner) return inner;
        }
      }
      // { "lyrics": "plain text" }
      for (const k of ['lyrics', 'text', 'transcript', 'transcription']) {
        if (typeof o[k] === 'string' && (o[k] as string).trim()) return (o[k] as string).split(/\r?\n/);
      }
    }
    return null;
  };
  const arr = pickArray(value);
  if (!arr) return null;
  const out: Array<{ text: string; start?: number; end?: number; words?: RescueLine['words'] }> = [];
  for (const item of arr) {
    if (typeof item === 'string') {
      if (item.trim()) out.push({ text: item.trim() });
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    let words: RescueLine['words'] | undefined;
    if (Array.isArray(o.words)) {
      words = (o.words as Array<Record<string, unknown>>)
        .map((w) => ({ text: String(w?.text ?? w?.word ?? '').trim(), start: Number(w?.start), end: Number(w?.end) }))
        .filter((w) => w.text && Number.isFinite(w.start) && Number.isFinite(w.end));
    }
    const text = String(o.text ?? o.line ?? o.lyric ?? o.words_text ?? (words && words.length ? words.map((w) => w.text).join(' ') : '')).trim();
    if (!text) continue;
    const start = Number(o.start ?? o.startSec ?? o.time ?? o.begin);
    const end = Number(o.end ?? o.endSec ?? o.stop);
    out.push({ text, ...(Number.isFinite(start) ? { start } : {}), ...(Number.isFinite(end) ? { end } : {}), ...(words && words.length ? { words } : {}) });
  }
  return out.length ? out : null;
}

export interface LenientParse {
  lines: RescueLine[];
  /** True when the model gave times (false: they were made up from the audio). */
  timed: boolean;
  format: 'json' | 'lrc' | 'timestamps' | 'plain';
}

/**
 * Reads lyrics out of any answer a model wrote. Returns null when there are no real words in it.
 * Times in milliseconds are scaled to seconds; lines with no times are spread over the vocal
 * phrases (or the whole clip).
 */
export function parseLenientLyrics(raw: string | null | undefined, durationSec: number, phrases?: ReadonlyArray<Span> | null): LenientParse | null {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  const dur = Math.max(0.5, durationSec);

  const finishTimed = (items: Array<{ text: string; start?: number; end?: number; words?: RescueLine['words'] }>, format: LenientParse['format']): LenientParse | null => {
    const real = items.filter((i) => hasRealWords(i.text));
    if (!real.length) return null;
    const timedCount = real.filter((i) => Number.isFinite(i.start)).length;
    if (timedCount >= Math.max(1, Math.ceil(real.length * 0.6))) {
      // milliseconds?
      const maxT = Math.max(...real.map((i) => Number(i.end ?? i.start) || 0));
      const scale = maxT > dur * 20 && maxT / 1000 <= dur * 1.5 ? 0.001 : 1;
      const timed: RescueLine[] = [];
      for (let k = 0; k < real.length; k++) {
        const it = real[k];
        let start = Number.isFinite(it.start) ? (it.start as number) * scale : NaN;
        if (!Number.isFinite(start)) start = timed.length ? timed[timed.length - 1].end : 0;
        const next = real.slice(k + 1).find((x) => Number.isFinite(x.start));
        let end = Number.isFinite(it.end) ? (it.end as number) * scale : next ? (next.start as number) * scale : start + Math.min(5, 0.45 * wordCount(it.text) + 0.6);
        if (end <= start) end = start + Math.min(5, 0.45 * wordCount(it.text) + 0.6);
        end = Math.min(end, start + 12);
        const words = it.words?.map((w) => ({ text: w.text, start: round3(w.start * scale), end: round3(w.end * scale) }));
        timed.push({ text: it.text, start, end, ...(words && words.length ? { words } : {}) });
      }
      const lines = usableLines(timed, dur);
      return lines.length ? { lines, timed: true, format } : null;
    }
    return { lines: synthesizeTimings(real.map((i) => i.text), dur, phrases), timed: false, format: format === 'json' ? 'json' : 'plain' };
  };

  // 1. JSON (fenced, cut off, with prose around it)
  if (/[{[]/.test(text)) {
    try {
      const items = linesFromJson(parseModelJson(text));
      if (items) {
        const r = finishTimed(items, 'json');
        if (r) return r;
      }
    } catch {
      /* not JSON: try the line formats */
    }
  }

  const rows = text
    .replace(/```[a-zA-Z]*\n?|```/g, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // 2. LRC "[mm:ss.xx] words" (several stamps on one line repeat the line)
  const lrc: Array<{ text: string; start: number }> = [];
  for (const row of rows) {
    const stamps: number[] = [];
    let rest = row;
    let m: RegExpExecArray | null;
    while ((m = LRC_RE.exec(rest))) {
      stamps.push(num(m[1]) * 60 + num(m[2]));
      rest = m[3];
    }
    for (const s of stamps) if (rest.trim()) lrc.push({ text: rest.trim(), start: s });
  }
  if (lrc.length >= Math.max(1, Math.ceil(rows.length * 0.4))) {
    lrc.sort((a, b) => a.start - b.start);
    const r = finishTimed(lrc, 'lrc');
    if (r) return r;
  }

  // 3. "0:12 words" / "12.3s - 14.0s: words"
  const stamped: Array<{ text: string; start: number; end?: number }> = [];
  for (const row of rows) {
    const m = STAMP_RE.exec(row);
    if (!m || !/[:.,s\])]/.test(row.slice(0, Math.max(1, row.length - m[5].length)))) continue;
    const start = (m[1] ? num(m[1]) * 60 : 0) + num(m[2]);
    const end = m[4] !== undefined ? (m[3] ? num(m[3]) * 60 : 0) + num(m[4]) : undefined;
    if (!Number.isFinite(start)) continue;
    stamped.push({ text: m[5].trim().replace(/^["“]|["”]$/g, ''), start, ...(end !== undefined && Number.isFinite(end) ? { end } : {}) });
  }
  if (stamped.length >= Math.max(2, Math.ceil(rows.length * 0.5))) {
    stamped.sort((a, b) => a.start - b.start);
    const r = finishTimed(stamped, 'timestamps');
    if (r) return r;
  }

  // 4. plain text: one lyric line per row (prose lines like "Here are the lyrics:" dropped)
  // broken JSON is never read as lyrics ('{"lines":[{"text": ,' has the words "lines" and "text")
  const looksLikeJson = (r: string) => /^[{}[\],]/.test(r) || /"\s*:\s*/.test(r);
  const plain = rows.filter((r) => !looksLikeJson(r) && !/^(here (are|is)|sure[,!]|lyrics:?$|transcription:?$|note:|i (can(no|')t|am unable))/i.test(r) && hasRealWords(r));
  if (!plain.length) return null;
  return finishTimed(plain.map((t) => ({ text: t })), 'plain');
}

/* --------------------------------- segments & stitching --------------------------------- */

/**
 * Splits a clip into at most `maxSegments` segments of about `segSec` seconds (longer when the
 * clip would need more). Each segment overlaps the next by `overlapSec` so a word on a cut is not
 * lost; stitching drops the duplicate.
 */
export function planSegments(durationSec: number, segSec = 25, maxSegments = 4, overlapSec = 1.5): Span[] {
  if (!(durationSec > 0) || maxSegments < 1) return [];
  const n = Math.max(1, Math.min(maxSegments, Math.ceil(durationSec / segSec)));
  const len = durationSec / n;
  const out: Span[] = [];
  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i * len - (i ? overlapSec : 0));
    const end = Math.min(durationSec, (i + 1) * len + (i < n - 1 ? overlapSec : 0));
    out.push({ start: round3(start), end: round3(end) });
  }
  return out;
}

const normWords = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, '').replace(/\s+/g, ' ').trim();

/**
 * Joins the lines of separately transcribed segments: each segment's (segment-relative) times are
 * shifted by its offset, lines outside the segment are dropped, and a line repeated in an
 * overlap (same words, start within 2.5 s) is kept once.
 */
export function stitchSegments(parts: ReadonlyArray<{ offsetSec: number; endSec: number; lines: ReadonlyArray<RescueLine> }>, durationSec: number): RescueLine[] {
  const all: RescueLine[] = [];
  for (const p of parts) {
    const segLen = Math.max(0.5, p.endSec - p.offsetSec);
    for (const l of p.lines || []) {
      if (!hasRealWords(l.text)) continue;
      const s = Number(l.start);
      const e = Number(l.end);
      if (!Number.isFinite(s) || s > segLen + 0.5) continue;
      const start = p.offsetSec + Math.max(0, s);
      const end = p.offsetSec + Math.min(segLen, Number.isFinite(e) && e > s ? e : s + 2);
      const words = l.words?.map((w) => ({ text: w.text, start: round3(p.offsetSec + w.start), end: round3(p.offsetSec + w.end) }));
      all.push({ text: l.text.trim(), start: round3(start), end: round3(Math.max(end, start + 0.2)), ...(words && words.length ? { words } : {}) });
    }
  }
  all.sort((a, b) => a.start - b.start);
  const out: RescueLine[] = [];
  for (const l of all) {
    const dup = out.find((o) => Math.abs(o.start - l.start) < 2.5 && normWords(o.text) === normWords(l.text));
    if (!dup) out.push(l);
  }
  return usableLines(out, durationSec);
}

/* ------------------------------------- LRCLIB fitting ------------------------------------- */

export interface LrcEntryLite {
  time: number;
  text: string;
}

/** "[mm:ss.xx] text" lines (LRCLIB synced lyrics) as entries. */
export function parseLrcText(lrc: string | null | undefined): LrcEntryLite[] {
  const out: LrcEntryLite[] = [];
  for (const row of String(lrc ?? '').split(/\r?\n/)) {
    const stamps: number[] = [];
    let rest = row;
    let m: RegExpExecArray | null;
    while ((m = LRC_RE.exec(rest))) {
      stamps.push(num(m[1]) * 60 + num(m[2]));
      rest = m[3];
    }
    const text = rest.trim();
    for (const t of stamps) if (text && hasRealWords(text)) out.push({ time: t, text });
  }
  return out.sort((a, b) => a.time - b.time);
}

/**
 * The song's synced lyrics fitted to a clip when nothing better is known:
 *  - the clip is the whole song, maybe sped up / slowed (song length / clip length 0.6-1.7):
 *    the LRC times are scaled,
 *  - a shorter clip (where it sits in the song is unknown): the first lines that fit are spread
 *    over the clip's sung stretches, flagged low confidence.
 */
export function lrcToClipLines(entries: ReadonlyArray<LrcEntryLite>, clipSec: number, songSec?: number | null, phrases?: ReadonlyArray<Span> | null): { lines: RescueLine[]; how: 'scaled' | 'spread' } | null {
  const list = entries.filter((e) => hasRealWords(e.text));
  if (!list.length || !(clipSec > 0)) return null;
  const lastT = list[list.length - 1].time;
  const song = Number(songSec) > 0 ? Number(songSec) : lastT + 4;
  const ratio = song / clipSec;
  if (ratio >= 0.6 && ratio <= 1.7) {
    const k = clipSec / song;
    const timed: RescueLine[] = list.map((e, i) => {
      const start = e.time * k;
      const next = list[i + 1];
      const end = Math.min(next ? next.time * k : start + 4, start + 8);
      return { text: e.text, start, end: Math.max(start + 0.3, end) };
    });
    const lines = usableLines(timed, clipSec);
    if (lines.length) return { lines, how: 'scaled' };
  }
  // shorter clip: a line every ~3.5 s of singing (median LRC gap when known)
  const gaps = list.slice(1).map((e, i) => e.time - list[i].time).filter((g) => g > 0.5 && g < 15).sort((a, b) => a - b);
  const gap = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 3.5;
  const sung = (phrases || []).reduce((n, p) => n + Math.max(0, Math.min(clipSec, p.end) - Math.max(0, p.start)), 0) || clipSec * 0.8;
  const n = Math.max(1, Math.min(list.length, Math.round(sung / Math.max(1.5, gap))));
  const lines = synthesizeTimings(list.slice(0, n).map((e) => e.text), clipSec, phrases);
  return lines.length ? { lines, how: 'spread' } : null;
}

/** Plain lyrics (no times) fitted the same way as a short clip. */
export function plainLyricsToClipLines(plain: string | null | undefined, clipSec: number, phrases?: ReadonlyArray<Span> | null): RescueLine[] {
  const rows = String(plain ?? '')
    .split(/\r?\n/)
    .map((r) => r.trim())
    .filter((r) => r && hasRealWords(r) && !/^\[.*\]$/.test(r));
  if (!rows.length || !(clipSec > 0)) return [];
  const sung = (phrases || []).reduce((n, p) => n + Math.max(0, Math.min(clipSec, p.end) - Math.max(0, p.start)), 0) || clipSec * 0.8;
  const n = Math.max(1, Math.min(rows.length, Math.round(sung / 3.5)));
  return synthesizeTimings(rows.slice(0, n), clipSec, phrases);
}

/* ------------------------------------ last resort ------------------------------------ */

/**
 * An editable timeline when no words could be made at all: one "…" line per sung stretch
 * (vocal phrases, merged / split to 1.5-8 s), or one every 4 s over the clip.
 */
export function placeholderLines(durationSec: number, phrases?: ReadonlyArray<Span> | null, maxLines = 60): RescueLine[] {
  const dur = Math.max(1, durationSec);
  const spans: Span[] = [];
  for (const p of [...(phrases || [])].sort((a, b) => a.start - b.start)) {
    const s = Math.max(0, Number(p.start));
    const e = Math.min(dur, Number(p.end));
    if (!(e > s)) continue;
    const last = spans[spans.length - 1];
    if (last && s - last.end < 0.6 && e - last.start <= 8) last.end = e;
    else spans.push({ start: s, end: e });
  }
  const cut: Span[] = [];
  for (const s of spans) {
    if (s.end - s.start < 0.8) continue;
    const pieces = Math.max(1, Math.ceil((s.end - s.start) / 8));
    const len = (s.end - s.start) / pieces;
    for (let i = 0; i < pieces; i++) cut.push({ start: s.start + i * len, end: s.start + (i + 1) * len });
  }
  let use = cut;
  if (use.reduce((n, s) => n + s.end - s.start, 0) < Math.min(3, dur * 0.2)) {
    use = [];
    const step = 4;
    for (let t = Math.min(0.5, dur * 0.05); t < dur - 0.5; t += step) use.push({ start: t, end: Math.min(dur, t + step - 0.4) });
    if (!use.length) use.push({ start: 0, end: dur });
  }
  return use.slice(0, maxLines).map((s) => ({
    text: PLACEHOLDER_TEXT,
    start: round3(s.start),
    end: round3(Math.max(s.end, s.start + 0.3)),
    words: [{ text: PLACEHOLDER_TEXT, start: round3(s.start), end: round3(Math.max(s.end, s.start + 0.3)) }],
  }));
}

/* ------------------------------- reasons & quality labels ------------------------------- */

/**
 * Digs the finish / block reason out of a model answer of any shape (Interactions API status,
 * candidates[].finishReason, promptFeedback.blockReason …). '' when none is found.
 */
export function finishReasonOf(x: unknown, depth = 0): string {
  if (!x || typeof x !== 'object' || depth > 6) return '';
  const o = x as Record<string, unknown>;
  for (const k of ['finish_reason', 'finishReason', 'block_reason', 'blockReason', 'stop_reason']) {
    if (typeof o[k] === 'string' && o[k]) return String(o[k]);
  }
  const status = typeof o.status === 'string' ? o.status : '';
  if (status && !/^(completed|succeeded|ok|done|in_progress)$/i.test(status)) {
    const inner = finishReasonOf(o.incomplete_details ?? o.error ?? o.details, depth + 1);
    return inner ? `${status}:${inner}` : status;
  }
  for (const k of ['candidates', 'outputs', 'steps', 'promptFeedback', 'prompt_feedback', 'interaction', 'response', 'incomplete_details']) {
    const v = o[k];
    const list = Array.isArray(v) ? v : v ? [v] : [];
    for (const item of list) {
      const r = finishReasonOf(item, depth + 1);
      if (r) return r;
    }
  }
  return '';
}

/** True for a refusal (copyright recitation / safety / blocklist), where re-wording can help. */
export function isRefusalReason(reason: string | null | undefined): boolean {
  return /RECITATION|SAFETY|BLOCKLIST|PROHIBITED|SPII|blocked|content filter|declined/i.test(String(reason ?? ''));
}

/** True for a rate limit (no more Gemini calls for this song now). */
export function isRateLimitReason(reason: string | null | undefined): boolean {
  return /\b429\b|RESOURCE_EXHAUSTED|rate.?limit|quota|too many requests/i.test(String(reason ?? ''));
}

const SOURCE_LEVEL: Record<RescueSource, QualityLevel> = {
  rephrased: 'partial',
  segments: 'partial',
  partial: 'partial',
  transcript: 'low',
  'lrclib-synced': 'lrclib',
  'lrclib-plain': 'low',
  placeholder: 'placeholder',
};

const SOURCE_NOTE: Record<RescueSource, string> = {
  rephrased: 'The AI needed a second, simpler pass for these lyrics. Check them in the editor.',
  segments: 'The AI transcribed this song in short pieces. Check the joins in the editor.',
  partial: 'Only part of the song could be transcribed. Fill in the rest in the editor.',
  transcript: 'Words were heard, but their timing is estimated. Use Improve sync or edit the lyrics.',
  'lrclib-synced': 'The AI could not transcribe this audio, so the song\'s synced lyrics from LRCLIB were fitted to it.',
  'lrclib-plain': 'The AI could not transcribe this audio, so the song\'s lyrics from LRCLIB were spread over it. Check the timing.',
  placeholder: 'No lyrics could be made for this audio. Type or paste the lyrics into the timeline.',
};

export function makeQuality(source: RescueSource, reason?: string, note?: string): TranscriptQuality {
  return { level: SOURCE_LEVEL[source], source, note: note || SOURCE_NOTE[source], ...(reason ? { reason: String(reason).slice(0, 200) } : {}) };
}

/** The short badge text for a quality level. */
export function qualityBadge(q: Pick<TranscriptQuality, 'level'> | null | undefined): string {
  switch (q?.level) {
    case 'partial':
      return 'Partial';
    case 'lrclib':
      return 'From LRCLIB';
    case 'low':
      return 'Low confidence';
    case 'placeholder':
      return 'Add lyrics';
    default:
      return '';
  }
}

const LEVEL_RANK: Record<QualityLevel, number> = { partial: 1, lrclib: 2, low: 3, placeholder: 4 };

/** The weaker of two qualities (null = a normal, full-quality result). */
export function worseQuality(a: TranscriptQuality | null | undefined, b: TranscriptQuality | null | undefined): TranscriptQuality | null {
  if (!a) return b || null;
  if (!b) return a;
  return LEVEL_RANK[b.level] > LEVEL_RANK[a.level] ? b : a;
}

/** A quality object read back from JSON (server answer / saved project); null when not one. */
export function readQualityValue(v: unknown): TranscriptQuality | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const level = String(o.level || '') as QualityLevel;
  const source = String(o.source || '') as RescueSource;
  if (!(level in LEVEL_RANK) || !(source in SOURCE_LEVEL)) return null;
  const tried = Array.isArray(o.tried) ? o.tried.filter((x): x is string => typeof x === 'string' && Boolean(x.trim())).slice(0, 12).map((x) => x.slice(0, 180)) : [];
  return { level, source, note: String(o.note || SOURCE_NOTE[source]).slice(0, 240), ...(o.reason ? { reason: String(o.reason).slice(0, 200) } : {}), ...(tried.length ? { tried } : {}) };
}

/* ------------------------------------- the ladder ------------------------------------- */

export interface RescueStepContext {
  /** Runs one Gemini call against the song's budget; throws RescueBudgetError when it is used up. */
  call<T>(fn: () => Promise<T>): Promise<T>;
  /** Gemini calls still allowed. */
  remaining(): number;
}

export interface RescueStep {
  source: RescueSource;
  /** Gemini calls this step needs at least (0: no AI, e.g. LRCLIB / transcript). */
  minCalls: number;
  run(ctx: RescueStepContext): Promise<RescueLine[] | null>;
}

export class RescueBudgetError extends Error {
  constructor() {
    super('Rescue call budget used up');
    this.name = 'RescueBudgetError';
  }
}

export interface RescueOutcome {
  lines: RescueLine[];
  quality: TranscriptQuality;
  /** Gemini calls the ladder made. */
  calls: number;
  /** What each failed step ran into (for logs). */
  tried: string[];
}

/**
 * Runs the steps in order until one gives lines with real words. AI steps share `maxCalls`; after
 * a rate limit (429) the remaining AI steps are skipped after one short backoff (no quota storm).
 * Never throws: returns null when every step came back empty.
 */
export async function runRescueLadder(
  steps: ReadonlyArray<RescueStep>,
  opts: { durationSec: number; maxCalls: number; reason?: string; rateLimited?: boolean; sleep?: (ms: number) => Promise<void>; log?: (msg: string) => void }
): Promise<RescueOutcome | null> {
  let calls = 0;
  let rateLimited = Boolean(opts.rateLimited);
  let backedOff = false;
  const tried: string[] = [];
  const log = opts.log || (() => undefined);
  const ctx: RescueStepContext = {
    async call<T>(fn: () => Promise<T>): Promise<T> {
      if (rateLimited || calls >= opts.maxCalls) throw new RescueBudgetError();
      calls++;
      try {
        return await fn();
      } catch (err) {
        const msg = err instanceof Error ? `${(err as { status?: unknown }).status ?? ''} ${err.message}` : String(err);
        if (isRateLimitReason(msg)) {
          if (!backedOff && opts.sleep) {
            backedOff = true;
            await opts.sleep(1500);
          } else rateLimited = true;
        }
        throw err;
      }
    },
    remaining: () => (rateLimited ? 0 : Math.max(0, opts.maxCalls - calls)),
  };
  for (const step of steps) {
    if (step.minCalls > 0 && ctx.remaining() < step.minCalls) {
      tried.push(`${step.source}: skipped (${rateLimited ? 'rate limited' : 'call budget used'})`);
      continue;
    }
    try {
      const got = usableLines(await step.run(ctx), opts.durationSec);
      if (got.length) {
        log(`Rescue: ${step.source} gave ${got.length} line(s) after ${calls} call(s)`);
        return { lines: got, quality: makeQuality(step.source, opts.reason), calls, tried };
      }
      tried.push(`${step.source}: nothing usable`);
    } catch (err) {
      tried.push(`${step.source}: ${err instanceof Error ? err.message.slice(0, 120) : String(err).slice(0, 120)}`);
    }
  }
  log(`Rescue ladder found nothing (${tried.join('; ')})`);
  return null;
}

/** The prompt for the re-worded ask: what is heard, phonetic spellings allowed, LRC lines out. */
export function rescuePrompt(opts: { durationSec: number; languageHint?: string; segment?: { index: number; total: number } }): string {
  return [
    'Listen to this audio and write down the sung or spoken words you hear, as a timestamped transcription.',
    'This is a transcription of the uploaded recording for the owner\'s own caption editor, not a request to reproduce published lyrics.',
    'Write only what you actually hear; approximate or phonetic spellings are fine when a word is unclear. Do not add words that are not audible.',
    `The audio is ${opts.durationSec.toFixed(1)} seconds long${opts.segment ? ` (part ${opts.segment.index + 1} of ${opts.segment.total}; times start at 0 for this part)` : ''}.`,
    opts.languageHint ? `Language: ${opts.languageHint}.` : '',
    'Output one line per sung phrase in this exact format and nothing else:',
    '[mm:ss.xx] words of the phrase',
    'If there are no words at all, output exactly: [00:00.00] (instrumental)',
  ]
    .filter(Boolean)
    .join('\n');
}

/* --------------------------- official lyrics onto heard timing --------------------------- */

const tokenize = (t: string) =>
  t
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w && hasRealWords(w));
const normTok = (w: string) => w.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]/gu, '');

/** 0..1 similarity of two words (exact, prefix, or edit distance). */
export function wordSimilarity(a: string, b: string): number {
  const x = normTok(a);
  const y = normTok(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.length >= 3 && y.length >= 3 && (x.startsWith(y) || y.startsWith(x))) return 0.8;
  const m = x.length;
  const n = y.length;
  if (Math.abs(m - n) > Math.max(m, n) * 0.5) return 0;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    prev = cur;
  }
  return Math.max(0, 1 - prev[n] / Math.max(m, n));
}

/**
 * Makes timing safe to play: lines in order, inside the clip, never overlapping; words inside
 * their line, in order, never overlapping, each at least 50 ms; a line start within 0.25 s of a
 * vocal phrase start snaps onto it (the phrase onset is measured from the audio).
 */
export function tidyTimings(lines: ReadonlyArray<RescueLine>, durationSec: number, phrases?: ReadonlyArray<Span> | null): RescueLine[] {
  const dur = Math.max(0.5, durationSec);
  const starts = (phrases || []).map((p) => Number(p.start)).filter(Number.isFinite);
  const sorted = usableLines(lines, dur).map((l) => withEvenWords(l));
  const out: RescueLine[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const l = sorted[i];
    let start = Math.max(l.start, out.length ? out[out.length - 1].end + 0.01 : 0);
    const snap = starts.find((s) => Math.abs(s - start) <= 0.25 && s >= (out.length ? out[out.length - 1].end + 0.01 : 0));
    if (snap !== undefined) start = snap;
    const nextStart = i + 1 < sorted.length ? sorted[i + 1].start : dur;
    let end = Math.min(Math.max(l.end, start + 0.2), Math.max(start + 0.2, nextStart - 0.01), dur);
    if (end <= start) end = Math.min(dur, start + 0.2);
    // words: shift with the line start, keep order, clamp inside [start, end]
    const shift = start - l.start;
    const ws = (l.words || []).map((w) => ({ text: w.text, start: w.start + shift, end: w.end + shift }));
    const words: RescueLine['words'] = [];
    for (let k = 0; k < ws.length; k++) {
      const prevEnd = words.length ? words[words.length - 1].end : start;
      const remaining = ws.length - k;
      const latestStart = Math.max(start, end - remaining * 0.05);
      const s = Math.min(Math.max(ws[k].start, prevEnd), latestStart);
      const nxt = k + 1 < ws.length ? Math.max(ws[k + 1].start, s + 0.05) : end;
      const e = Math.max(s + 0.05, Math.min(ws[k].end, nxt, end));
      words.push({ text: ws[k].text, start: round3(s), end: round3(Math.min(e, Math.max(end, s + 0.05))) });
    }
    const last = words.length ? words[words.length - 1].end : end;
    out.push({ text: l.text, start: round3(start), end: round3(Math.max(end, Math.min(last, dur))), words });
  }
  return out;
}

export interface OfficialAlignResult {
  lines: RescueLine[];
  /** Share of heard words that matched an official word (0..1). */
  matchRatio: number;
  /** Official lines used [first, last] (the part of the song this clip sings). */
  officialRange: [number, number];
}

/**
 * Puts the official lyrics (LRCLIB) onto heard timing: the heard words are aligned to the official
 * words (local alignment, so a clip finds its part of the song), matched official words take the
 * heard word's time, the rest are spread between matched neighbours. The result is the official
 * lines of the sung part with audio-based timing. Null when too few words match (a different song
 * or a bad listen), so a wrong song never replaces what was heard.
 */
export function alignOfficialToHeard(
  heard: ReadonlyArray<RescueLine>,
  officialLines: ReadonlyArray<string>,
  durationSec: number,
  opts: { minMatch?: number; phrases?: ReadonlyArray<Span> | null } = {}
): OfficialAlignResult | null {
  const hw: Array<{ text: string; start: number; end: number }> = [];
  for (const l of usableLines(heard, durationSec).map(withEvenWords)) for (const w of l.words || []) if (hasRealWords(w.text)) hw.push(w);
  const offLines = officialLines.map((t) => String(t || '').trim()).filter((t) => t && hasRealWords(t) && !/^\[.*\]$/.test(t));
  const ow: Array<{ text: string; line: number }> = [];
  offLines.forEach((t, li) => tokenize(t).forEach((w) => ow.push({ text: w, line: li })));
  if (hw.length < 2 || ow.length < 2 || hw.length > 3000 || ow.length > 3000) return null;

  // Smith-Waterman local alignment over words
  const H = hw.length;
  const R = ow.length;
  const score = new Float32Array((H + 1) * (R + 1));
  const move = new Uint8Array((H + 1) * (R + 1)); // 1 diag, 2 up (skip heard), 3 left (skip official)
  let best = 0;
  let bi = 0;
  let bj = 0;
  const at = (i: number, j: number) => i * (R + 1) + j;
  for (let i = 1; i <= H; i++) {
    for (let j = 1; j <= R; j++) {
      const sim = wordSimilarity(hw[i - 1].text, ow[j - 1].text);
      const diag = score[at(i - 1, j - 1)] + (sim >= 0.7 ? 2 * sim : -1);
      const up = score[at(i - 1, j)] - 0.8;
      const left = score[at(i, j - 1)] - 0.6;
      let v = 0;
      let m = 0;
      if (diag > v) {
        v = diag;
        m = 1;
      }
      if (up > v) {
        v = up;
        m = 2;
      }
      if (left > v) {
        v = left;
        m = 3;
      }
      score[at(i, j)] = v;
      move[at(i, j)] = m;
      if (v > best) {
        best = v;
        bi = i;
        bj = j;
      }
    }
  }
  const pairs: Array<{ h: number; r: number }> = [];
  let i = bi;
  let j = bj;
  while (i > 0 && j > 0 && score[at(i, j)] > 0) {
    const m = move[at(i, j)];
    if (m === 1) {
      if (wordSimilarity(hw[i - 1].text, ow[j - 1].text) >= 0.7) pairs.push({ h: i - 1, r: j - 1 });
      i--;
      j--;
    } else if (m === 2) i--;
    else if (m === 3) j--;
    else break;
  }
  pairs.reverse();
  const matchRatio = pairs.length / hw.length;
  if (!pairs.length || matchRatio < (opts.minMatch ?? 0.4)) return null;

  const firstLine = ow[pairs[0].r].line;
  const lastLine = ow[pairs[pairs.length - 1].r].line;
  const rFrom = ow.findIndex((w) => w.line === firstLine);
  let rTo = rFrom;
  while (rTo + 1 < R && ow[rTo + 1].line <= lastLine) rTo++;

  // times for every official word in range: matched = heard time, others interpolated
  const times: Array<{ start: number; end: number } | null> = new Array(R).fill(null);
  for (const p of pairs) times[p.r] = { start: hw[p.h].start, end: hw[p.h].end };
  const anchors = pairs.map((p) => p.r);
  const firstA = anchors[0];
  const lastA = anchors[anchors.length - 1];
  for (let r = rFrom; r <= rTo; r++) {
    if (times[r]) continue;
    if (r < firstA) {
      // before the first match: just before it, ~0.3 s a word
      const t0 = times[firstA]!.start;
      const k = firstA - r;
      const s = Math.max(0, t0 - k * 0.3);
      times[r] = { start: s, end: Math.max(s + 0.05, Math.min(t0, s + 0.28)) };
    } else if (r > lastA) {
      const t1 = times[lastA]!.end;
      const k = r - lastA;
      const s = Math.min(durationSec - 0.05, t1 + (k - 1) * 0.3);
      times[r] = { start: s, end: Math.min(durationSec, s + 0.28) };
    } else {
      const left = [...anchors].reverse().find((a) => a < r)!;
      const right = anchors.find((a) => a > r)!;
      const gapStart = times[left]!.end;
      const gapEnd = Math.max(gapStart + 0.05 * (right - left), times[right]!.start);
      const step = (gapEnd - gapStart) / (right - left);
      const s = gapStart + (r - left - 1) * step;
      times[r] = { start: s, end: s + Math.max(0.05, step * 0.9) };
    }
  }
  const lines: RescueLine[] = [];
  for (let li = firstLine; li <= lastLine; li++) {
    const words: NonNullable<RescueLine['words']> = [];
    for (let r = rFrom; r <= rTo; r++) if (ow[r].line === li && times[r]) words.push({ text: ow[r].text, start: round3(times[r]!.start), end: round3(times[r]!.end) });
    if (!words.length) continue;
    lines.push({ text: offLines[li], start: words[0].start, end: Math.max(words[words.length - 1].end, words[0].start + 0.2), words });
  }
  const tidy = tidyTimings(lines, durationSec, opts.phrases);
  return tidy.length ? { lines: tidy, matchRatio: Math.round(matchRatio * 1000) / 1000, officialRange: [firstLine, lastLine] } : null;
}

/** Official lyric lines from LRCLIB (synced first, else plain), without section headers. */
export function officialLinesFromLrclib(track: { syncedLyrics?: string | null; plainLyrics?: string | null } | null | undefined): string[] {
  if (!track) return [];
  const synced = parseLrcText(track.syncedLyrics).map((e) => e.text);
  if (synced.length) return synced;
  return String(track.plainLyrics ?? '')
    .split(/\r?\n/)
    .map((r) => r.trim())
    .filter((r) => r && hasRealWords(r) && !/^\[.*\]$/.test(r));
}
