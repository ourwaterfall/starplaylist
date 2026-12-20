/**
 * Lyrics quality guards shared by server.ts and node:test (pure, no DOM, no network):
 *
 *   - parseModelJson        – tolerant JSON parsing of model output (code fences, chatter around
 *                             the JSON, trailing commas, output cut off mid-array).
 *   - cleanTranscriptText   – turns a free-text "transcribe the lyrics" answer into lyric lines only
 *                             (no preamble, section headers, timestamps, markdown or runaway loops).
 *   - assessAlignment       – sanity checks on an aligned result that decide whether to re-ask.
 *   - buildNumberedWordList – the numbered word list for one word-sync chunk (global indices).
 *
 * Imports only syncCore.ts so server.ts can load it directly.
 */
import { normToken, tokenizeLine } from './syncCore.ts';

/* ------------------------------------------------------------------------------------------ */
/* Tolerant JSON                                                                               */
/* ------------------------------------------------------------------------------------------ */

function stripFences(raw: string): string {
  let t = String(raw ?? '').replace(/^\uFEFF/, '').trim();
  const fence = t.match(/```(?:json|JSON)?\s*([\s\S]*?)(?:```|$)/);
  if (fence && fence[1].trim()) t = fence[1].trim();
  return t;
}

/** Remove commas that sit right before a closing bracket (outside strings). */
export function removeTrailingCommas(json: string): string {
  let out = '';
  let inStr = false;
  let esc = false;
  for (let i = 0; i < json.length; i++) {
    const c = json[i];
    if (inStr) {
      out += c;
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') {
      inStr = true;
      out += c;
      continue;
    }
    if (c === ',') {
      let j = i + 1;
      while (j < json.length && /\s/.test(json[j])) j++;
      if (json[j] === '}' || json[j] === ']') continue;
    }
    out += c;
  }
  return out;
}

/**
 * Close a JSON document that was cut off (token limit, dropped stream): cut back to the last
 * complete element and close every open array/object. Returns null when nothing parses.
 */
export function repairTruncatedJson(json: string): unknown {
  const cuts: Array<{ at: number; closers: string }> = [];
  const stack: string[] = [];
  let inStr = false;
  let esc = false;
  for (let i = 0; i < json.length; i++) {
    const c = json[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') stack.push('}');
    else if (c === '[') stack.push(']');
    else if (c === '}' || c === ']') {
      stack.pop();
      cuts.push({ at: i + 1, closers: stack.slice().reverse().join('') });
      if (stack.length === 0) break;
    } else if (c === ',') cuts.push({ at: i, closers: stack.slice().reverse().join('') });
  }
  for (let k = cuts.length - 1, tries = 0; k >= 0 && tries < 400; k--, tries++) {
    const { at, closers } = cuts[k];
    const candidate = json.slice(0, at).replace(/[\s,]+$/, '') + closers;
    try {
      return JSON.parse(removeTrailingCommas(candidate));
    } catch {
      /* try an earlier cut */
    }
  }
  return null;
}

/**
 * Parse JSON written by a model. Accepts code fences, prose before/after the JSON, trailing
 * commas and output truncated mid-array (keeps every complete element). Throws when nothing
 * usable is found; `repaired` says whether anything had to be fixed.
 */
export function parseModelJson(raw: string): { value: unknown; repaired: boolean } {
  const text = stripFences(raw);
  if (!text) throw new Error('Empty model output');
  try {
    return { value: JSON.parse(text), repaired: false };
  } catch {
    /* fall through */
  }
  const firstObj = text.indexOf('{');
  const firstArr = text.indexOf('[');
  const first = firstObj < 0 ? firstArr : firstArr < 0 ? firstObj : Math.min(firstObj, firstArr);
  if (first < 0) throw new Error('No JSON found in model output');
  const body = text.slice(first);
  const lastClose = Math.max(body.lastIndexOf('}'), body.lastIndexOf(']'));
  if (lastClose > 0) {
    const whole = body.slice(0, lastClose + 1);
    for (const candidate of [whole, removeTrailingCommas(whole)]) {
      try {
        return { value: JSON.parse(candidate), repaired: true };
      } catch {
        /* next */
      }
    }
  }
  const fixed = repairTruncatedJson(body);
  if (fixed !== null && typeof fixed === 'object') return { value: fixed, repaired: true };
  throw new Error('Could not repair model JSON');
}

/* ------------------------------------------------------------------------------------------ */
/* Free-text transcript cleanup                                                                */
/* ------------------------------------------------------------------------------------------ */

const SECTION_WORDS =
  'intro|verse|chorus|pre[- ]?chorus|post[- ]?chorus|hook|bridge|outro|refrain|interlude|breakdown|drop|instrumental|break|skit|spoken|rap|ad[- ]?libs?|coda|tag|vamp';
const SECTION_HEADER_RE = new RegExp(
  `^\\s*(?:\\*\\*|__|#+\\s*)?[\\[(]?\\s*(?:${SECTION_WORDS})(?:\\s*\\d+)?(?:\\s*[:\\-–—]\\s*[^\\])]{0,40})?\\s*[\\])]?\\s*:?\\s*(?:\\*\\*|__)?\\s*$`,
  'i'
);
const NON_LYRIC_RE = /^\s*[\[(]?\s*(?:music|instrumental(?: break)?|no vocals|inaudible|silence|applause|laughs?|beat|music playing|♪+|end)\s*[\])]?\s*$/i;
/** A model's chatty intro line ("Here are the lyrics:", "Sure! Below is the transcription."). */
function isPreamble(line: string): boolean {
  if (!/\b(?:lyrics?|transcri\w*|the song|this song|the audio)\b/i.test(line)) return false;
  return /:\s*$/.test(line) || /^\s*(?:sure|okay|ok|certainly|of course|here(?:'s| is| are)|below)\b/i.test(line);
}
const TIMESTAMP_PREFIX_RE = /^\s*[\[(]?\d{1,2}:\d{2}(?:[.:]\d{1,3})?(?:\s*[-–—]\s*\d{1,2}:\d{2}(?:[.:]\d{1,3})?)?[\])]?\s*[-–—:]?\s*/;

/** Normalised comparison key for a lyric line. */
export function lineKey(text: string): string {
  return tokenizeLine(text).map(normToken).filter(Boolean).join(' ');
}

/**
 * Cap runs of the same line repeated back to back. Songs do repeat a line, but a model stuck in a
 * loop repeats it dozens of times; when `durationSec` is known and the text holds more words than
 * could be sung in it (5 words/s), runs are capped harder.
 */
export function collapseRunawayRepeats(lines: string[], opts: { durationSec?: number; maxRun?: number } = {}): string[] {
  const words = lines.reduce((s, l) => s + tokenizeLine(l).length, 0);
  const implausible = opts.durationSec && opts.durationSec > 0 ? words > opts.durationSec * 5 : false;
  const maxRun = opts.maxRun ?? (implausible ? 4 : 12);
  const out: string[] = [];
  let run = 0;
  let prevKey = '';
  for (const l of lines) {
    const k = lineKey(l);
    run = k && k === prevKey ? run + 1 : 1;
    prevKey = k;
    if (run <= maxRun) out.push(l);
  }
  return out;
}

/**
 * Keep only the sung lyric lines of a free-text transcription: drops chatty preamble, code
 * fences, markdown, section headers ("[Chorus]", "Verse 2:"), stage directions ("[Music]"),
 * timestamps, and runaway repeat loops. Backing vocals in (parentheses) inside a line are kept.
 */
export function cleanTranscriptText(text: string, opts: { durationSec?: number } = {}): string {
  const raw = String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/```[a-z]*\n?/gi, '');
  const lines: string[] = [];
  let seenLyric = false;
  for (const rawLine of raw.split('\n')) {
    let l = rawLine.replace(/\*\*|__/g, '').replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim();
    if (!l) continue;
    if (!seenLyric && isPreamble(l)) continue;
    if (SECTION_HEADER_RE.test(l) || NON_LYRIC_RE.test(l)) continue;
    l = l.replace(TIMESTAMP_PREFIX_RE, '').replace(/^["“]|["”]$/g, '').trim();
    if (!l || /^[\p{P}\p{S}\s]+$/u.test(l)) continue;
    lines.push(l.replace(/\s+/g, ' '));
    seenLyric = true;
  }
  return collapseRunawayRepeats(lines, opts).join('\n');
}

/** Number of sung words in a lyric text (section headers and stage directions excluded). */
export function countLyricWords(text: string): number {
  return cleanTranscriptText(text)
    .split('\n')
    .reduce((s, l) => s + tokenizeLine(l).filter((t) => normToken(t)).length, 0);
}

/* ------------------------------------------------------------------------------------------ */
/* Alignment sanity checks                                                                     */
/* ------------------------------------------------------------------------------------------ */

export type AlignmentIssue = 'empty' | 'evenly_spaced' | 'missing_lyrics' | 'ends_early' | 'starts_late' | 'crushed_words';

export interface AlignmentAssessment {
  /** 0..1, higher is better; used to pick between a first try and a re-ask. */
  score: number;
  issues: AlignmentIssue[];
  /** One of the issues is bad enough to ask the model again. */
  needsRetry: boolean;
  words: number;
}

export interface AssessInput {
  lines: Array<{ text: string; start: number; end: number; words?: Array<{ start: number; end: number }> }>;
  durationSec: number;
  /** Per-line "model spaced the words evenly" flags from repairAlignedLines. */
  evenlySpaced?: boolean[];
  /** Words in a reference transcript / known lyrics for this same audio, if any. */
  referenceWords?: number;
  /** Where vocals are audible, from the waveform analysis, if known. */
  vocalStartSec?: number;
  vocalEndSec?: number;
}

/**
 * Decide whether an aligned result is trustworthy: no lines, mostly evenly spaced (guessed)
 * words, far fewer words than the reference transcript (skipped verses), lyrics stopping long
 * before or starting long after the vocals, or many words crushed into impossibly short slots.
 */
export function assessAlignment(input: AssessInput): AlignmentAssessment {
  const lines = (input.lines || []).filter((l) => l && String(l.text || '').trim());
  const words = lines.reduce((s, l) => s + tokenizeLine(l.text).length, 0);
  if (lines.length === 0 || words === 0) return { score: 0, issues: ['empty'], needsRetry: true, words: 0 };
  const issues: AlignmentIssue[] = [];
  let score = 1;
  let retry = false;

  const even = (input.evenlySpaced || []).filter(Boolean).length;
  if (lines.length >= 4 && even / lines.length > 0.5) {
    issues.push('evenly_spaced');
    score -= 0.3 * (even / lines.length);
    retry = true;
  }

  const ref = input.referenceWords || 0;
  if (ref >= 20 && words < ref * 0.6) {
    issues.push('missing_lyrics');
    score -= 0.4 * (1 - words / ref);
    retry = true;
  }

  const firstStart = Math.min(...lines.map((l) => Number(l.start)).filter(Number.isFinite));
  const lastEnd = Math.max(...lines.map((l) => Number(l.end)).filter(Number.isFinite));
  const vStart = Number.isFinite(input.vocalStartSec) ? (input.vocalStartSec as number) : NaN;
  const vEnd = Number.isFinite(input.vocalEndSec) ? (input.vocalEndSec as number) : NaN;
  if (Number.isFinite(vStart) && Number.isFinite(vEnd) && vEnd > vStart) {
    const span = vEnd - vStart;
    const slack = Math.max(20, span * 0.25);
    if (Number.isFinite(lastEnd) && lastEnd < vEnd - slack) {
      issues.push('ends_early');
      score -= Math.min(0.35, (vEnd - lastEnd) / Math.max(1, span));
      retry = true;
    }
    if (Number.isFinite(firstStart) && firstStart > vStart + slack) {
      issues.push('starts_late');
      score -= Math.min(0.25, (firstStart - vStart) / Math.max(1, span));
    }
  }

  // Words squeezed to ~minimum length across a whole line usually means the timeline collapsed.
  let crushedLines = 0;
  for (const l of lines) {
    const ws = l.words || [];
    if (ws.length >= 3 && ws.every((w) => Number(w.end) - Number(w.start) <= 0.07)) crushedLines++;
  }
  if (lines.length >= 3 && crushedLines / lines.length > 0.2) {
    issues.push('crushed_words');
    score -= 0.3 * (crushedLines / lines.length);
    retry = true;
  }

  return { score: Math.max(0, Math.min(1, score)), issues, needsRetry: retry, words };
}

/** Extra prompt text for a re-ask, naming what was wrong with the first answer. */
export function buildAlignmentRetryNote(issues: AlignmentIssue[], ctx: { referenceWords?: number; words?: number; vocalEndSec?: number } = {}): string {
  const notes: string[] = [];
  for (const i of issues) {
    if (i === 'empty') notes.push('Your previous answer contained no usable lyric lines. Transcribe every sung line.');
    if (i === 'evenly_spaced') notes.push('Your previous word times were evenly spaced guesses. Listen again and time each word at its real sung onset.');
    if (i === 'missing_lyrics')
      notes.push(
        `Your previous answer had only ${ctx.words ?? 'too few'} words but about ${ctx.referenceWords ?? 'many more'} are sung. Do not skip verses, repeats or ad-libs that are actually sung.`
      );
    if (i === 'ends_early')
      notes.push(`Your previous answer stopped too early; vocals continue until about ${Number(ctx.vocalEndSec || 0).toFixed(1)} s. Cover the whole vocal performance.`);
    if (i === 'starts_late') notes.push('Your previous answer started after the vocals begin. Include the first sung line.');
    if (i === 'crushed_words') notes.push('Your previous answer crushed many words into a few milliseconds. Every word must span the time it is really sung.');
  }
  return notes.length ? `\nCorrections required (a previous attempt failed automatic checks):\n- ${notes.join('\n- ')}` : '';
}

/** Where vocals start and end, from the client's energy-hints JSON (null when absent). */
export function readVocalWindow(rawEnergyHints: string): { startSec: number; endSec: number } | null {
  if (!rawEnergyHints) return null;
  try {
    const eh = JSON.parse(rawEnergyHints) as {
      firstActiveSec?: number;
      lastActiveSec?: number;
      vocalPhrases?: Array<{ start: number; end: number }>;
    };
    const phrases = (eh.vocalPhrases || []).filter((p) => p && Number.isFinite(p.start) && Number.isFinite(p.end));
    const start = phrases.length ? Math.min(...phrases.map((p) => p.start)) : Number(eh.firstActiveSec);
    const end = phrases.length ? Math.max(...phrases.map((p) => p.end)) : Number(eh.lastActiveSec);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
    return { startSec: start, endSec: end };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------------------------------ */
/* Word-sync chunk word list                                                                   */
/* ------------------------------------------------------------------------------------------ */

/**
 * "i: word" lines for the word-sync prompt, keeping GLOBAL indices so chunk answers stitch
 * directly. `indices` limits the list to one chunk's words (null = every word). A " /" marks the
 * end of a lyric line, and a "…" line marks words left out between two kept runs.
 */
export function buildNumberedWordList(tokens: string[], lineOfWord: number[], indices: number[] | null = null): string {
  const list = indices ?? tokens.map((_, i) => i);
  let out = '';
  for (let k = 0; k < list.length; k++) {
    const i = list[k];
    if (i < 0 || i >= tokens.length) continue;
    if (k > 0 && i !== list[k - 1] + 1) out += '…\n';
    const lineEnds = i < tokens.length - 1 && lineOfWord[i + 1] !== lineOfWord[i];
    out += `${i}: ${tokens[i]}${lineEnds ? ' /' : ''}\n`;
  }
  return out;
}
