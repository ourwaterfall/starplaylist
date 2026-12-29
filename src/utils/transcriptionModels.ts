/**
 * Switchable lyrics-transcription models → one common word-timing format (pure; tested with
 * mocked HTTP replies). Whatever model writes down the sung words, its words + times are then
 * cut into the official song's lines and corrected with the official words
 * (songIdentify.mergeOfficialIntoTimedLines: official words, heard timings, only what is sung).
 *
 *   gemini               the current Gemini transcription + word sync (default, unchanged)
 *   gemini-transcribe-1  Interactions API, verbatim mode, word timestamps, custom vocabulary
 *   groq-whisper         Groq whisper-large-v3, verbose_json, word + segment timestamps
 *   whisperx             Replicate victor-upmeet/whisperx, align_output (forced alignment)
 *   gpu-*                the user's own GPU server (scripts/stt-server): one common words + times reply
 */
import { alignWords } from './songIdentify.ts';
import { lyricWords } from './songVerify.ts';
import { stripSectionHeaders } from './songProviders.ts';
import { dropHallucinatedWords, isHallucinationText, isSilentSegment } from './whisperHallucination.ts';

export interface ModelWord {
  text: string;
  start: number;
  end: number;
  /** 0..1 when the model gives one. */
  confidence?: number;
}

export interface ModelSegment {
  text: string;
  start: number;
  end: number;
}

export interface ModelTranscript {
  model: string;
  text: string;
  words: ModelWord[];
  segments: ModelSegment[];
  language?: string;
}

export interface TimedLine {
  text: string;
  start: number;
  end: number;
  words: Array<{ text: string; start: number; end: number }>;
}

const r3 = (n: number) => Number(n.toFixed(3));

/** "1.500s" / "1.5" / 1.5 / {seconds, nanos} → seconds. */
export function parseOffset(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') {
    const m = /^\s*(-?\d+(?:\.\d+)?)\s*s?\s*$/.exec(v);
    return m ? Number(m[1]) : null;
  }
  if (v && typeof v === 'object') {
    const o = v as { seconds?: unknown; nanos?: unknown };
    const s = Number(o.seconds || 0);
    const n = Number(o.nanos || 0);
    return Number.isFinite(s) && Number.isFinite(n) ? s + n / 1e9 : null;
  }
  return null;
}

/** Words with missing times get them from their neighbours (WhisperX leaves numbers untimed). */
export function fillMissingTimes(words: Array<{ text: string; start: number | null; end: number | null; confidence?: number }>): ModelWord[] {
  const out: ModelWord[] = [];
  const n = words.length;
  for (let i = 0; i < n; i++) {
    const w = words[i];
    let start = w.start;
    let end = w.end;
    if (start === null) {
      const prev = out[out.length - 1];
      start = prev ? prev.end : 0;
    }
    if (end === null) {
      let next: number | null = null;
      for (let k = i + 1; k < n; k++) if (words[k].start !== null) {
        next = words[k].start;
        break;
      }
      end = next !== null && next > start ? next : start + 0.25;
    }
    out.push({ text: w.text, start: r3(start), end: r3(Math.max(start, end)), ...(w.confidence !== undefined ? { confidence: w.confidence } : {}) });
  }
  return out;
}

/** Gemini Transcribe 1 (Interactions API) reply: steps[].content[].annotations[type=word_info]. */
export function parseGeminiTranscribe(json: unknown): ModelTranscript {
  const j = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>;
  const raw: Array<{ text: string; start: number | null; end: number | null }> = [];
  let text = typeof j.output_text === 'string' ? j.output_text : '';
  let language: string | undefined;
  const pushWord = (w: Record<string, unknown>) => {
    const token = typeof w.text === 'string' ? w.text.trim() : typeof w.word === 'string' ? w.word.trim() : '';
    if (!token) return;
    if (!language && typeof w.language_code === 'string') language = w.language_code;
    if (!language && typeof w.languageCode === 'string') language = w.languageCode;
    const start = parseOffset(w.start_offset ?? w.startOffset ?? w.start_time ?? w.startTime ?? w.start);
    const end = parseOffset(w.end_offset ?? w.endOffset ?? w.end_time ?? w.endTime ?? w.end);
    raw.push({ text: token, start, end });
  };
  const steps = Array.isArray(j.steps) ? (j.steps as Array<Record<string, unknown>>) : Array.isArray(j.outputs) ? [{ content: j.outputs }] : [];
  const texts: string[] = [];
  for (const step of steps) {
    const contents = Array.isArray(step.content) ? (step.content as Array<Record<string, unknown>>) : [];
    for (const c of contents) {
      if (typeof c.text === 'string') texts.push(c.text);
      const anns = Array.isArray(c.annotations) ? (c.annotations as Array<Record<string, unknown>>) : [];
      for (const a of anns) {
        if (a.type !== 'word_info' && a.type !== 'word') continue;
        pushWord(a);
      }
      if (Array.isArray(c.words)) {
        for (const w of c.words as Array<Record<string, unknown>>) pushWord(w);
      }
    }
  }
  if (raw.length === 0 && Array.isArray(j.words)) {
    for (const w of j.words as Array<Record<string, unknown>>) pushWord(w);
  }
  if (raw.length === 0 && Array.isArray(j.segments)) {
    for (const s of j.segments as Array<Record<string, unknown>>) {
      const segText = typeof s.text === 'string' ? s.text.trim() : '';
      const st = parseOffset(s.start_offset ?? s.startOffset ?? s.start_time ?? s.startTime ?? s.start);
      const en = parseOffset(s.end_offset ?? s.endOffset ?? s.end_time ?? s.endTime ?? s.end);
      if (!segText || st === null || en === null || en <= st) continue;
      if (!text) texts.push(segText);
      const toks = segText.split(/\s+/).filter(Boolean);
      toks.forEach((tok, k) => {
        raw.push({ text: tok, start: st + ((en - st) * k) / toks.length, end: st + ((en - st) * (k + 1)) / toks.length });
      });
    }
  }
  if (!text) text = texts.join('\n').trim();
  const timed = raw.filter((w) => w.start !== null || w.end !== null);
  return { model: 'gemini-transcribe-1', text, words: timed.length ? fillMissingTimes(raw) : [], segments: [], language };
}

/** Groq / OpenAI verbose_json with timestamp_granularities word + segment. */
export function parseGroqVerbose(json: unknown): ModelTranscript {
  const j = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>;
  const words = Array.isArray(j.words)
    ? fillMissingTimes(
        (j.words as Array<Record<string, unknown>>)
          .filter((w) => typeof w.word === 'string' && String(w.word).trim())
          .map((w) => ({ text: String(w.word).trim(), start: parseOffset(w.start), end: parseOffset(w.end) }))
      )
    : [];
  const rawSegs = Array.isArray(j.segments) ? (j.segments as Array<Record<string, unknown>>) : [];
  // made-up captions and silent stretches (2026-12-23): their words are not lyrics
  const silent = rawSegs.filter((x) => isSilentSegment(x)).map((x) => ({ start: Number(x.start) || 0, end: Number(x.end) || Number(x.start) || 0 }));
  const inSilent = (w: { start: number; end: number }) => silent.some((x) => (w.start + w.end) / 2 >= x.start - 0.05 && (w.start + w.end) / 2 <= x.end + 0.05);
  const segments = rawSegs
    .filter((x) => typeof x.text === 'string' && String(x.text).trim() && !isSilentSegment(x))
    .map((x) => ({ text: String(x.text).trim(), start: Number(x.start) || 0, end: Number(x.end) || Number(x.start) || 0 }));
  let keptWords = dropHallucinatedWords(words.filter((w) => !inSilent(w)));
  if (keptWords.length === 0 && segments.length > 0) {
    const spread: Array<{ text: string; start: number | null; end: number | null }> = [];
    for (const seg of segments) {
      if (seg.end <= seg.start) continue;
      const toks = seg.text.split(/\s+/).filter(Boolean);
      toks.forEach((tok, k) => {
        spread.push({ text: tok, start: seg.start + ((seg.end - seg.start) * k) / toks.length, end: seg.start + ((seg.end - seg.start) * (k + 1)) / toks.length });
      });
    }
    if (spread.length > 0) keptWords = dropHallucinatedWords(fillMissingTimes(spread));
  }
  const text = segments.length || !rawSegs.length ? (rawSegs.length ? segments.map((x) => x.text).join(' ') : isHallucinationText(String(j.text || '')) ? '' : String(j.text || '').trim()) : '';
  return { model: 'groq-whisper', text, words: keptWords, segments, language: typeof j.language === 'string' ? j.language : undefined };
}

/** Replicate WhisperX prediction output: { segments:[{start,end,text,words:[{word,start,end,score}]}], detected_language }. */
export function parseWhisperxOutput(json: unknown): ModelTranscript {
  const j = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>;
  const out = (j.output && typeof j.output === 'object' ? j.output : j) as Record<string, unknown>;
  const segs = Array.isArray(out.segments) ? (out.segments as Array<Record<string, unknown>>) : [];
  const raw: Array<{ text: string; start: number | null; end: number | null; confidence?: number }> = [];
  const segments: ModelSegment[] = [];
  for (const s of segs) {
    if (isSilentSegment(s)) continue; // a made-up caption, not singing
    const st = parseOffset(s.start) ?? 0;
    const en = parseOffset(s.end) ?? st;
    if (typeof s.text === 'string' && s.text.trim()) segments.push({ text: s.text.trim(), start: st, end: en });
    const ws = Array.isArray(s.words) ? (s.words as Array<Record<string, unknown>>) : [];
    if (ws.length === 0 && typeof s.text === 'string') {
      // not aligned (language without an alignment model): spread the segment over its words
      const toks = s.text.trim().split(/\s+/).filter(Boolean);
      toks.forEach((t, k) => raw.push({ text: t, start: st + ((en - st) * k) / toks.length, end: st + ((en - st) * (k + 1)) / toks.length }));
      continue;
    }
    for (const w of ws) {
      if (typeof w.word !== 'string' || !w.word.trim()) continue;
      raw.push({ text: w.word.trim(), start: parseOffset(w.start), end: parseOffset(w.end), ...(typeof w.score === 'number' ? { confidence: w.score } : {}) });
    }
  }
  return {
    model: 'whisperx',
    text: segments.map((s) => s.text).join('\n'),
    words: dropHallucinatedWords(fillMissingTimes(raw)),
    segments,
    language: typeof out.detected_language === 'string' ? out.detected_language : undefined,
  };
}

/**
 * "https://<app>.modal.run <token>" (the STT_SERVER key) → { url, token }. The URL must be https
 * (http only for localhost while testing); a trailing slash or /v1 is dropped.
 */
export function parseGpuServerSecret(raw: unknown): { url: string; token: string } | null {
  const parts = String(raw ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return null;
  let url = parts[0].replace(/\/+$/, '').replace(/\/v1$/, '');
  if (!/^https:\/\/[^\s/]+/i.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(url)) return null;
  url = url.replace(/\/+$/, '');
  return { url, token: parts[1] || '' };
}

/**
 * The GPU server's reply → the common transcript. Shape (scripts/stt-server/modal_app.py):
 * { model, text, language, words: [{ text|word, start, end, confidence? }], segments: [{ text, start, end }] }.
 * Segments without words (VibeVoice gives who / when / what per segment) are spread over their words.
 */
export function parseGpuServerOutput(json: unknown, tag = 'gpu-server'): ModelTranscript {
  const j = (json && typeof json === 'object' ? json : {}) as Record<string, unknown>;
  const raw: Array<{ text: string; start: number | null; end: number | null; confidence?: number }> = [];
  for (const w of Array.isArray(j.words) ? (j.words as Array<Record<string, unknown>>) : []) {
    const text = String(w.text ?? w.word ?? '').trim();
    if (!text) continue;
    const conf = Number(w.confidence ?? w.score);
    raw.push({ text, start: parseOffset(w.start), end: parseOffset(w.end), ...(Number.isFinite(conf) && w.confidence !== undefined ? { confidence: conf } : {}) });
  }
  const segments: ModelSegment[] = [];
  for (const sg of Array.isArray(j.segments) ? (j.segments as Array<Record<string, unknown>>) : []) {
    const text = String(sg.text ?? sg.Content ?? '').trim();
    const st = parseOffset(sg.start ?? sg.Start);
    const en = parseOffset(sg.end ?? sg.End);
    if (!text || st === null || en === null || en < st) continue;
    segments.push({ text, start: st, end: en });
  }
  if (raw.length === 0) {
    for (const sg of segments) {
      const toks = sg.text.split(/\s+/).filter(Boolean);
      toks.forEach((tok, k) => raw.push({ text: tok, start: sg.start + ((sg.end - sg.start) * k) / toks.length, end: sg.start + ((sg.end - sg.start) * (k + 1)) / toks.length }));
    }
  }
  const timed = raw.filter((w) => w.start !== null || w.end !== null);
  const words = timed.length ? dropHallucinatedWords(fillMissingTimes(raw)) : [];
  return {
    model: tag,
    text: typeof j.text === 'string' && j.text.trim() ? j.text.trim() : words.map((w) => w.text).join(' '),
    words,
    segments,
    language: typeof j.language === 'string' && j.language ? j.language : undefined,
  };
}

/** Up to `max` vocabulary terms: title, artist, then the official lyrics' distinct words (rarer first). */
export function buildCustomVocabulary(params: { title?: string; artist?: string; officialLyrics?: string }, max = 1000): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (t: string) => {
    const v = t.trim();
    const k = v.toLowerCase();
    if (!v || v.length > 80 || seen.has(k) || out.length >= max) return;
    seen.add(k);
    out.push(v);
  };
  if (params.title) add(params.title);
  if (params.artist) add(params.artist);
  const words = String(stripSectionHeaders(params.officialLyrics || ''))
    .split(/\s+/)
    .map((w) => w.replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, ''))
    .filter((w) => w.length >= 2);
  const freq = new Map<string, { w: string; n: number }>();
  for (const w of words) {
    const k = w.toLowerCase();
    const e = freq.get(k) || { w, n: 0 };
    e.n++;
    freq.set(k, e);
  }
  // uncommon words help recognition most; very common ones ("the", "and") are skipped when long lists overflow
  const COMMON = new Set(['the', 'and', 'you', 'me', 'my', 'to', 'in', 'it', 'is', 'of', 'on', 'that', 'a', 'i', 'be', 'we', 'so', 'do', 'for', 'oh', 'yeah']);
  const ranked = [...freq.values()].filter((e) => !COMMON.has(e.w.toLowerCase())).sort((a, b) => a.n - b.n || b.w.length - a.w.length);
  for (const e of ranked) add(e.w);
  return out;
}

/** Whisper's `prompt` (≤ 224 tokens): who it is by, then the first official lines. */
export function buildWhisperPrompt(params: { title?: string; artist?: string; officialLyrics?: string }, maxChars = 700): string {
  const head = params.title ? `Song lyrics: "${params.title}"${params.artist ? ` by ${params.artist}` : ''}.` : 'Song lyrics.';
  const body = stripSectionHeaders(params.officialLyrics || '').replace(/\s*\n\s*/g, ' / ').trim();
  const p = body ? `${head} ${body}` : head;
  if (p.length <= maxChars) return p;
  const cut = p.slice(0, maxChars);
  return cut.slice(0, Math.max(head.length, cut.lastIndexOf(' ')));
}

function officialLines(officialText: string): string[] {
  return stripSectionHeaders(officialText)
    .split(/\r?\n/)
    .map((l) => l.replace(/^\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]\s*/, '').trim())
    .filter((l) => lyricWords(l).length > 0);
}

function lineOf(words: ModelWord[]): TimedLine {
  return {
    text: words.map((w) => w.text).join(' '),
    start: words[0].start,
    end: Math.max(words[words.length - 1].end, words[0].start),
    words: words.map((w) => ({ text: w.text, start: w.start, end: w.end })),
  };
}

/** No official lyrics: lines from segments, or by pauses / length. */
function linesByPauses(t: ModelTranscript, gapSec = 0.7, maxWords = 10): TimedLine[] {
  const ws = t.words;
  if (ws.length === 0) return [];
  const out: TimedLine[] = [];
  const segEnds = t.segments.map((s) => s.end);
  let cur: ModelWord[] = [];
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i];
    const prev = cur[cur.length - 1];
    const crossesSeg = prev && segEnds.some((e) => prev.end <= e + 0.05 && w.start >= e - 0.05);
    if (prev && (w.start - prev.end >= gapSec || cur.length >= maxWords || /[.!?]$/.test(prev.text) || crossesSeg)) {
      out.push(lineOf(cur));
      cur = [];
    }
    cur.push(w);
  }
  if (cur.length) out.push(lineOf(cur));
  return out;
}

/** Narrow a full song's official lines to the contiguous section matching a short heard clip. */
function narrowOfficialLines(lines: string[], heardTokens: string[]): string[] {
  const lineWords = lines.map((l) => lyricWords(l));
  const totalOff = lineWords.reduce((n, ws) => n + ws.length, 0);
  if (totalOff <= Math.max(heardTokens.length * 1.8, heardTokens.length + 25)) return lines;
  const bag = new Map<string, number>();
  for (const t of heardTokens) {
    const k = t.toLowerCase().replace(/[^a-z0-9']/g, '');
    if (k) bag.set(k, (bag.get(k) || 0) + 1);
  }
  const scores = lineWords.map((ws) => {
    let hit = 0;
    for (const w of ws) if (bag.has(w)) hit++;
    return ws.length ? hit / Math.sqrt(ws.length) : 0;
  });
  // Estimate how many official lines cover the heard word count (+ generous margin)
  const avgPerLine = Math.max(2, totalOff / Math.max(1, lines.length));
  const win = Math.min(lines.length, Math.max(6, Math.ceil((heardTokens.length / avgPerLine) * 1.6) + 4));
  let bestStart = 0;
  let bestScore = -1;
  for (let i = 0; i <= lines.length - win; i++) {
    let s = 0;
    for (let k = 0; k < win; k++) s += scores[i + k];
    if (s > bestScore) {
      bestScore = s;
      bestStart = i;
    }
  }
  if (bestScore <= 0.5) return [];
  return lines.slice(bestStart, Math.min(lines.length, bestStart + win));
}

/**
 * Cut the model's timed words into lines. With official lyrics, the heard word sequence is
 * aligned to the official word sequence and each heard word goes to the official line its match
 * belongs to — lines nobody sang get no words and are left out (only what is sung). Without
 * official lyrics, lines follow the model's segments / pauses.
 */
export function wordsToLines(t: ModelTranscript, officialText?: string): TimedLine[] {
  const ws = t.words.filter((w) => w.text.trim());
  if (ws.length === 0) return [];
  const rawLines = officialText ? officialLines(officialText) : [];
  const lines = rawLines.length ? narrowOfficialLines(rawLines, ws.map((w) => w.text)) : [];
  if (lines.length === 0) return linesByPauses({ ...t, words: ws });
  const offTokens: string[] = [];
  const offLine: number[] = [];
  lines.forEach((l, li) =>
    l
      .split(/\s+/)
      .filter(Boolean)
      .forEach((tok) => {
        offTokens.push(tok);
        offLine.push(li);
      })
  );
  const ops = alignWords(
    ws.map((w) => w.text),
    offTokens
  );
  // each heard word → official line index (matches/subs direct; extra words follow the last line)
  const lineOfHeard = new Array<number>(ws.length).fill(-1);
  let last = -1;
  for (const op of ops) {
    if (op.kind === 'match' || op.kind === 'sub') {
      lineOfHeard[op.h] = offLine[op.o];
      last = offLine[op.o];
    } else if (op.kind === 'del') {
      lineOfHeard[op.h] = last;
    }
  }
  // leading extra words join the first matched line
  const firstLine = lineOfHeard.find((x) => x >= 0) ?? 0;
  for (let i = 0; i < lineOfHeard.length && lineOfHeard[i] < 0; i++) lineOfHeard[i] = firstLine;
  // A repeated chorus is a new occurrence of the official line when the line index goes back or a
  // long pause separates words of the same line: cut there.
  const out: TimedLine[] = [];
  let cur: ModelWord[] = [];
  let curLine = -2;
  for (let i = 0; i < ws.length; i++) {
    const li = lineOfHeard[i];
    const prev = cur[cur.length - 1];
    if (cur.length && (li !== curLine || (prev && ws[i].start - prev.end > 2.5))) {
      out.push(lineOf(cur));
      cur = [];
    }
    curLine = li;
    cur.push(ws[i]);
  }
  if (cur.length) out.push(lineOf(cur));
  return out;
}

/** The `parsed` shape the existing sync pipeline / client expects. */
export function transcriptToParsed(t0: ModelTranscript, params: { officialLyrics?: string; title?: string; artist?: string }) {
  // every model's words are cleaned of made-up captions before they become lines (2026-12-23)
  const t = { ...t0, words: dropHallucinatedWords(t0.words) };
  const lines = wordsToLines(t, params.officialLyrics);
  return {
    title: params.title || '',
    artist: params.artist || '',
    isIdentified: Boolean(params.title),
    language: t.language,
    lines,
    syncMeta: { transcriptionModel: t.model, heardWords: t.words.length },
  };
}
