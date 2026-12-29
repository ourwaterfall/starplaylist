/**
 * Prompts, schemas and answer parsing for the Lyrics Review agent's Gemini calls (pure, so tests feed
 * it recorded / mocked answers).
 *
 *   listen       one short window of the clip: every sung word with its time (ms in the window)
 *   final check  the whole clip (or 2-minute pieces of a long one) with the finished lyrics: what is
 *                still missing / wrong / off
 */
import { cleanTimedLines } from '../utils/lyricQuality.ts';
import { fmtTime, type ReviewLine, type ReviewWord } from '../utils/lyricsReview.ts';
import type { FinalCheckIssue } from './lyricsReview.ts';

/**
 * The answers are asked for in integer milliseconds; a model that answered in seconds anyway gives
 * small numbers with decimals. One stray value far outside the excerpt must not flip the unit.
 */
export function unitScale(values: number[], lenSec: number): number {
  const v = values.filter((x) => Number.isFinite(x) && x >= 0);
  if (!v.length) return 0.001;
  const seconds = v.every((x) => x <= lenSec + 2) && v.some((x) => !Number.isInteger(x));
  return seconds ? 1 : 0.001;
}

export const LISTEN_SCHEMA = {
  type: 'object',
  properties: {
    words: {
      type: 'array',
      description: 'Every word sung in THIS audio excerpt, in order (short words, repeats, ad-libs and backing vocals included).',
      items: {
        type: 'object',
        properties: {
          w: { type: 'string', description: 'The word as sung (no brackets, no descriptions).' },
          s: { type: 'integer', description: 'Start in integer MILLISECONDS from the start of this excerpt.' },
          e: { type: 'integer', description: 'End in integer MILLISECONDS from the start of this excerpt.' },
        },
        required: ['w', 's', 'e'],
      },
    },
  },
  required: ['words'],
} as const;

export const CHECK_SCHEMA = {
  type: 'object',
  properties: {
    complete: { type: 'boolean', description: 'True when the lyrics have every sung word, correctly spelled and timed.' },
    issues: {
      type: 'array',
      description: 'Only real problems you HEAR. Empty when the lyrics are complete and correct.',
      items: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['missing', 'wrong', 'timing', 'other'] },
          start_ms: { type: 'integer', description: 'Where the problem starts, ms from the start of this audio.' },
          end_ms: { type: 'integer', description: 'Where it ends, ms from the start of this audio.' },
          heard: { type: 'string', description: 'The words actually sung there.' },
          note: { type: 'string', description: 'A few words on what is wrong.' },
        },
        required: ['type', 'start_ms', 'end_ms'],
      },
    },
  },
  required: ['complete', 'issues'],
} as const;

export const LISTEN_SYSTEM =
  'You are an expert lyric transcriber with perfect hearing. You write down every sung word of the given audio with exact millisecond timing, and nothing that is not sung. You output only JSON matching the schema.';
export const CHECK_SYSTEM =
  'You are a meticulous lyric-video proofreader. You listen to the audio while reading the timed lyrics and report only problems you can actually hear. You output only JSON matching the schema.';

export function buildListenPrompt(p: { start: number; end: number; wholeFile?: boolean; totalSec: number; context: string; expected: string[] }): string {
  const len = p.end - p.start;
  return [
    p.wholeFile
      ? `This is a ${p.totalSec.toFixed(1)} s song clip. Listen ONLY to the part from ${p.start.toFixed(2)} s to ${p.end.toFixed(2)} s, and give times in milliseconds from the start of the FILE.`
      : `This is a ${len.toFixed(2)} s excerpt (from ${p.start.toFixed(2)} s to ${p.end.toFixed(2)} s) of a ${p.totalSec.toFixed(1)} s song clip. Times are integer milliseconds from the start of THIS excerpt (0 = its first sample).`,
    'Task: write down EVERY word that is sung, in order, with the moment each starts (s) and stops sounding (e).',
    'Rules:',
    '1. Include short words (a, I, to, the, oh), every repeat (a line or word sung twice is written twice), ad-libs and backing vocals.',
    '2. Fast parts and words sung quietly count too. Do not skip a word because it repeats the line before.',
    '3. Never write a word you do not hear. No [Music], no descriptions, no punctuation-only entries. Nothing sung: an empty list.',
    '4. The audio may be sped up or slowed: measure THIS audio only, never the original recording.',
    '5. A word cut off at the very edge of the excerpt may be left out.',
    p.context.trim() ? `\nThe current lyrics around here (they are MISSING words - do not copy them blindly, write what you hear):\n${p.context.trim()}` : '',
    p.expected.length
      ? `\nThe official lyrics say these words should be sung around here: "${p.expected.join(' ')}". When you hear them, use exactly this spelling. If they are not sung, leave them out.`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Words from a listen answer, on the CLIP's timeline. Accepts ms (asked for) or seconds (a model
 * that ignored the unit), drops tags / descriptions / made-up captions and words outside the window.
 */
export function parseListenAnswer(parsed: unknown, win: { start: number; end: number; wholeFile?: boolean }): ReviewWord[] {
  const list = (parsed as { words?: unknown })?.words;
  if (!Array.isArray(list)) return [];
  const raw = list
    .map((x) => x as { w?: unknown; text?: unknown; s?: unknown; e?: unknown; start?: unknown; end?: unknown })
    .map((x) => ({ text: String(x.w ?? x.text ?? '').trim(), s: Number(x.s ?? x.start), e: Number(x.e ?? x.end) }))
    .filter((x) => x.text && Number.isFinite(x.s));
  if (!raw.length) return [];
  const len = win.wholeFile ? win.end : win.end - win.start;
  const scale = unitScale(raw.flatMap((x) => [x.s, x.e]).filter(Number.isFinite), len);
  const offset = win.wholeFile ? 0 : win.start;
  const words = raw.map((x) => {
    const start = offset + x.s * scale;
    const e = Number.isFinite(x.e) ? offset + x.e * scale : start + 0.25;
    return { text: x.text, start, end: Math.max(start + 0.05, e) };
  });
  // tags ("[Music]"), made-up captions ("Thanks for watching") and punctuation-only entries go
  const clean = cleanTimedLines([{ text: words.map((w) => w.text).join(' '), start: words[0].start, end: words[words.length - 1].end, words }]);
  const kept = (clean[0]?.words || []) as ReviewWord[];
  return kept
    .filter((w) => /[\p{L}\p{N}]/u.test(w.text) && w.start >= win.start - 0.5 && w.start <= win.end + 0.5)
    .map((w) => ({ text: w.text.replace(/^[[(]+|[\])]+$/g, ''), start: Math.round(w.start * 1000) / 1000, end: Math.round(w.end * 1000) / 1000 }))
    .filter((w) => /[\p{L}\p{N}]/u.test(w.text))
    .sort((a, b) => a.start - b.start);
}

export function buildCheckPrompt(p: { lines: ReadonlyArray<ReviewLine>; start: number; end: number; totalSec: number }): string {
  const inWin = p.lines.filter((l) => l.end > p.start && l.start < p.end);
  const sheet = inWin.map((l) => `[${fmtTime(Math.max(0, l.start - p.start))}] ${l.text}`).join('\n');
  const piece = p.start > 0.01 || p.end < p.totalSec - 0.01;
  return [
    piece
      ? `This audio is the part from ${p.start.toFixed(1)} s to ${p.end.toFixed(1)} s of a ${p.totalSec.toFixed(1)} s lyric video. Times below and in your answer are from the start of THIS audio.`
      : `This audio is a ${p.totalSec.toFixed(1)} s lyric video's song. Times below and in your answer are from its start.`,
    'Here are the finished, timed lyrics ([m:ss.s] line start):',
    sheet || '(no lyrics in this part)',
    '',
    'Listen to the whole audio while reading them. Report every place where:',
    '- missing: words are sung that the lyrics do not have (a missing word, half line, line, repeat or ad-lib);',
    '- wrong: the lyrics have a different word than the one sung;',
    '- timing: a line is shown clearly (more than half a second) before or after it is sung.',
    'Report only what you can actually hear. If everything is complete and correct, answer complete=true with no issues.',
  ].join('\n');
}

export function parseCheckAnswer(parsed: unknown, offsetSec: number, lenSec: number): FinalCheckIssue[] {
  const list = (parsed as { issues?: unknown })?.issues;
  if (!Array.isArray(list)) return [];
  const vals = list.flatMap((x) => [Number((x as { start_ms?: unknown }).start_ms), Number((x as { end_ms?: unknown }).end_ms)]).filter(Number.isFinite);
  const scale = unitScale(vals, lenSec);
  const out: FinalCheckIssue[] = [];
  for (const x of list as Array<Record<string, unknown>>) {
    const type = ['missing', 'wrong', 'timing', 'other'].includes(String(x.type)) ? (String(x.type) as FinalCheckIssue['type']) : 'other';
    const s = Number(x.start_ms) * scale;
    const e = Number(x.end_ms) * scale;
    if (!Number.isFinite(s)) continue;
    const start = Math.max(0, Math.min(lenSec, s)) + offsetSec;
    const end = Math.max(start, Math.min(lenSec, Number.isFinite(e) ? e : s + 2) + offsetSec);
    out.push({ type, start: Math.round(start * 1000) / 1000, end: Math.round(end * 1000) / 1000, ...(x.heard ? { heard: String(x.heard).slice(0, 200) } : {}), ...(x.note ? { note: String(x.note).slice(0, 200) } : {}) });
  }
  return out;
}

/** Pieces for the final check of a long clip: the whole clip up to `maxWholeSec`, else ~2 min pieces. */
export function checkPieces(durationSec: number, maxWholeSec = 300, pieceSec = 120, overlapSec = 5, maxPieces = 6): Array<{ start: number; end: number }> {
  const dur = Math.max(0, durationSec);
  if (dur <= maxWholeSec) return [{ start: 0, end: dur }];
  const out: Array<{ start: number; end: number }> = [];
  for (let s = 0; s < dur && out.length < maxPieces; s += pieceSec - overlapSec) out.push({ start: s, end: Math.min(dur, s + pieceSec) });
  return out;
}

/* ---------------- Free providers (Dec 2026): Whisper hears, a text model compares ---------------- */

export const TEXT_CHECK_SYSTEM =
  'You are a meticulous lyric-video proofreader. You get the finished, timed lyrics and a speech-recognition transcript of the same audio with times. The transcript can mishear sung words and miss fast or quiet ones, so only report a problem the transcript clearly supports. You output only one JSON object.';

/** Heard words → "[m:ss.s] words" rows (a new row after a pause or every 12 words), times from `offsetSec`. */
export function heardRows(words: ReadonlyArray<{ text: string; start: number; end: number }>, offsetSec = 0): string {
  const rows: string[] = [];
  let cur: string[] = [];
  let curStart = 0;
  let lastEnd = -1;
  for (const w of words) {
    if (cur.length && (w.start - lastEnd > 0.6 || cur.length >= 12)) {
      rows.push(`[${fmtTime(Math.max(0, curStart - offsetSec))}] ${cur.join(' ')}`);
      cur = [];
    }
    if (!cur.length) curStart = w.start;
    cur.push(w.text);
    lastEnd = w.end;
  }
  if (cur.length) rows.push(`[${fmtTime(Math.max(0, curStart - offsetSec))}] ${cur.join(' ')}`);
  return rows.join('\n');
}

/** The final check for a text model: lyrics sheet + what Whisper heard → the CHECK_SCHEMA answer. */
export function buildTextCheckPrompt(p: { lines: ReadonlyArray<ReviewLine>; heard: ReadonlyArray<{ text: string; start: number; end: number }>; start: number; end: number; totalSec: number }): string {
  const inWin = p.lines.filter((l) => l.end > p.start && l.start < p.end);
  const sheet = inWin.map((l) => `[${fmtTime(Math.max(0, l.start - p.start))}] ${l.text}`).join('\n');
  return [
    `Audio: ${p.start > 0.01 || p.end < p.totalSec - 0.01 ? `the part from ${p.start.toFixed(1)} s to ${p.end.toFixed(1)} s of` : 'the whole of'} a ${p.totalSec.toFixed(1)} s lyric video. All times are from the start of THIS part.`,
    'Finished lyrics ([m:ss.s] line start):',
    sheet || '(no lyrics in this part)',
    '',
    'What the speech recognizer heard ([m:ss.s] start of each phrase):',
    heardRows(p.heard, p.start) || '(nothing heard)',
    '',
    'Compare them. Report:',
    '- missing: words clearly heard that the lyrics do not have (a missing word, half line, line, repeat or ad-lib);',
    '- wrong: the lyrics have a clearly different word than the one heard (not a spelling variant or a near-homophone);',
    '- timing: a line starts more than 1 second away from where the recognizer heard it.',
    'Ignore words the recognizer probably misheard. If nothing is clearly wrong, answer complete=true with no issues.',
    'Answer as JSON: {"complete": boolean, "issues": [{"type": "missing"|"wrong"|"timing"|"other", "start_ms": integer, "end_ms": integer, "heard": string, "note": string}]} with times in integer milliseconds from the start of this part.',
  ].join('\n');
}
