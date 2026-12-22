/**
 * Real-time lyric sync helpers (pure, zero Node/DOM deps — safe for both Vite and Node 22 native ESM).
 *
 * Benchmarks on real 45s & 120s WAV audio showed that verbose per-word JSON objects
 * (`{"text","start","end"}`) take 16-35s and risk output truncation on full songs,
 * while the compact format (`{ t, s, e, w: ["word|startMs|endMs"] }`) finishes in
 * ~3s on gemini-3.5-flash-lite (low) and ~7.5s on gemini-helium (medium).
 */

export const REALTIME_FAST_MODEL = 'gemini-3.5-flash-lite';
export const REALTIME_ACCURATE_MODEL = 'gemini-helium';

export interface ParsedWordTiming {
  text: string;
  start: number;
  end: number;
}

export interface ParsedAlignedLine {
  text: string;
  section?: string;
  start: number;
  end: number;
  words: ParsedWordTiming[];
}

export interface ParsedAlignedResult {
  title: string;
  artist: string;
  album: string;
  genre: string;
  language: string;
  mood: string;
  bpm: number;
  isIdentified: boolean;
  lines: ParsedAlignedLine[];
}

export interface IndexedWordEntry {
  i: number;
  s: number;
  e: number;
}

export interface CompactStreamPreview {
  title: string;
  artist: string;
  lines: ParsedAlignedLine[];
  wordsCount: number;
}

export function isTimeoutOrAbortError(err: unknown): boolean {
  if (!err) return false;
  const name = err instanceof Error ? err.name : '';
  if (name === 'AbortError' || name === 'TimeoutError') return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /timed? ?out|timeout|aborted|deadline[_ -]?exceeded|\b504\b|\b408\b|taking too long/i.test(msg);
}

/** Parses one compact word token `"word|startMs|endMs"` (tolerates `|` inside rare words by parsing from the right). */
export function parseCompactWordToken(token: unknown): ParsedWordTiming | null {
  if (typeof token === 'string') {
    const raw = token.trim();
    if (!raw) return null;
    const lastBar = raw.lastIndexOf('|');
    if (lastBar <= 0) return null;
    const prevBar = raw.lastIndexOf('|', lastBar - 1);
    if (prevBar <= 0) return null;
    const text = raw.slice(0, prevBar).trim();
    const sMs = Number(raw.slice(prevBar + 1, lastBar));
    const eMs = Number(raw.slice(lastBar + 1));
    if (!text || !Number.isFinite(sMs) || !Number.isFinite(eMs)) return null;
    const start = Math.max(0, sMs / 1000);
    const end = Math.max(start + 0.02, eMs / 1000);
    return {
      text,
      start: Number(start.toFixed(3)),
      end: Number(end.toFixed(3)),
    };
  }
  if (token && typeof token === 'object') {
    const o = token as Record<string, unknown>;
    const text = String(o.text ?? o.t ?? '').trim();
    const startRaw = Number(o.start ?? (typeof o.s === 'number' ? o.s / 1000 : NaN));
    const endRaw = Number(o.end ?? (typeof o.e === 'number' ? o.e / 1000 : NaN));
    if (!text || !Number.isFinite(startRaw) || !Number.isFinite(endRaw)) return null;
    const start = Math.max(0, startRaw);
    const end = Math.max(start + 0.02, endRaw);
    return {
      text,
      start: Number(start.toFixed(3)),
      end: Number(end.toFixed(3)),
    };
  }
  return null;
}

/** Parses compact word-sync tokens (`"i|startMs|endMs"` or `{ i, s, e }`). */
export function parseCompactIndexedWords(rawList: unknown): IndexedWordEntry[] {
  if (!Array.isArray(rawList)) return [];
  const out: IndexedWordEntry[] = [];
  for (const item of rawList) {
    if (typeof item === 'string') {
      const parts = item.trim().split('|');
      if (parts.length < 3) continue;
      const i = Math.round(Number(parts[0]));
      const s = Math.round(Number(parts[1]));
      const e = Math.round(Number(parts[2]));
      if (!Number.isInteger(i) || i < 0 || !Number.isFinite(s) || !Number.isFinite(e)) continue;
      out.push({ i, s: Math.max(0, s), e: Math.max(Math.max(0, s) + 20, e) });
    } else if (item && typeof item === 'object') {
      const o = item as Record<string, unknown>;
      const i = Math.round(Number(o.i));
      const s = Math.round(Number(o.s));
      const e = Math.round(Number(o.e));
      if (!Number.isInteger(i) || i < 0 || !Number.isFinite(s) || !Number.isFinite(e)) continue;
      out.push({ i, s: Math.max(0, s), e: Math.max(Math.max(0, s) + 20, e) });
    }
  }
  return out;
}

function toSeconds(val: unknown, isMsHint: boolean): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return NaN;
  return isMsHint ? n / 1000 : n;
}

function clampSec(val: number, lo: number, hi: number): number {
  if (!Number.isFinite(val)) return lo;
  return Math.max(lo, Math.min(hi, val));
}

function spreadWordsFallback(text: string, start: number, end: number): ParsedWordTiming[] {
  const tokens = text.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const span = Math.max(0.08 * tokens.length, end - start);
  const weights = tokens.map((t) => Math.max(1, t.replace(/[^a-zA-Z0-9]/g, '').length));
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  let cursor = start;
  return tokens.map((tok, i) => {
    const dur = (weights[i] / total) * span;
    const ws = cursor;
    const we = i === tokens.length - 1 ? start + span : cursor + dur;
    cursor = we;
    return {
      text: tok,
      start: Number(ws.toFixed(3)),
      end: Number(Math.max(ws + 0.02, we).toFixed(3)),
    };
  });
}

/**
 * Parses either the compact alignment format (`{ title, ..., l: [{ t, s, e, sec?, w: ["word|sMs|eMs"] }] }`)
 * or the legacy verbose format (`{ title, ..., lines: [{ text, section?, start, end, words: [...] }] }`).
 * Sanitizes runaway line/word ends so one bad timestamp can never crush or hide subsequent lines.
 */
export function parseCompactAlignmentObject(raw: unknown, durationSec: number): ParsedAlignedResult {
  const safeDur = Math.max(1, Number.isFinite(durationSec) ? durationSec : 180);
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawLines = Array.isArray(obj.lines)
    ? obj.lines
    : Array.isArray(obj.l)
      ? obj.l
      : [];

  const parsed: ParsedAlignedLine[] = [];
  for (const item of rawLines) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const isCompact = typeof r.t === 'string' || Array.isArray(r.w) || ('s' in r && !('start' in r));
    const text = String(r.text ?? r.t ?? '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const section = String(r.section ?? r.sec ?? '').trim() || undefined;

    const rawWordsSrc = Array.isArray(r.words) ? r.words : Array.isArray(r.w) ? r.w : [];
    const words: ParsedWordTiming[] = [];
    for (const wt of rawWordsSrc) {
      const pw = parseCompactWordToken(wt);
      if (pw) words.push(pw);
    }

    let lineStart = isCompact ? toSeconds(r.s, true) : toSeconds(r.start, false);
    let lineEnd = isCompact ? toSeconds(r.e, true) : toSeconds(r.end, false);
    if (!Number.isFinite(lineStart) && words.length > 0) lineStart = words[0].start;
    if (!Number.isFinite(lineEnd) && words.length > 0) lineEnd = words[words.length - 1].end;
    if (!Number.isFinite(lineStart)) continue;
    if (!Number.isFinite(lineEnd) || lineEnd <= lineStart) lineEnd = lineStart + 2.4;

    lineStart = clampSec(lineStart, 0, Math.max(0, safeDur - 0.1));
    lineEnd = clampSec(Math.max(lineStart + 0.12, lineEnd), lineStart + 0.12, safeDur);

    const textTokens = text.split(/\s+/).filter(Boolean);
    const finalWords =
      words.length > 0 && words.length >= Math.max(1, Math.floor(textTokens.length * 0.5))
        ? words.map((w) => ({
            text: w.text,
            start: Number(clampSec(w.start, 0, safeDur).toFixed(3)),
            end: Number(clampSec(Math.max(w.start + 0.02, w.end), 0.02, safeDur).toFixed(3)),
          }))
        : spreadWordsFallback(text, lineStart, lineEnd);

    parsed.push({
      text,
      ...(section ? { section } : {}),
      start: Number(lineStart.toFixed(3)),
      end: Number(lineEnd.toFixed(3)),
      words: finalWords,
    });
  }

  parsed.sort((a, b) => a.start - b.start);

  // Prevent any runaway line `end` from extending past the next line's start (stuck-line guard).
  for (let i = 0; i < parsed.length - 1; i++) {
    const cur = parsed[i];
    const next = parsed[i + 1];
    if (next.start > cur.start + 0.12 && cur.end > next.start) {
      cur.end = Number(next.start.toFixed(3));
      cur.words = cur.words.map((w) => ({
        ...w,
        start: Number(Math.min(w.start, Math.max(cur.start, cur.end - 0.02)).toFixed(3)),
        end: Number(Math.min(w.end, cur.end).toFixed(3)),
      }));
    }
  }

  return {
    title: String(obj.title ?? '').trim(),
    artist: String(obj.artist ?? '').trim(),
    album: String(obj.album ?? '').trim(),
    genre: String(obj.genre ?? '').trim(),
    language: String(obj.language ?? '').trim() || 'English',
    mood: String(obj.mood ?? '').trim(),
    bpm: Math.max(0, Math.min(320, Math.round(Number(obj.bpm) || 0))),
    isIdentified: Boolean(obj.isIdentified),
    lines: parsed,
  };
}

/**
 * Extracts completed lyric lines from a partial streamed JSON string in either
 * compact (`"l":[{"t":"...","s":1200,"e":3400,"w":["a|1200|1500"]}]`) or verbose format.
 */
export function extractCompactStreamLines(partial: string): CompactStreamPreview {
  const titleMatch = /"title"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(partial);
  const artistMatch = /"artist"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(partial);
  const decodeStr = (s: string) => {
    try {
      return JSON.parse(`"${s}"`) as string;
    } catch {
      return s;
    }
  };
  const title = titleMatch ? decodeStr(titleMatch[1]).trim() : '';
  const artist = artistMatch ? decodeStr(artistMatch[1]).trim() : '';

  const lines: ParsedAlignedLine[] = [];
  let wordsCount = 0;

  // Match compact line objects `{... "t": "...", "s": ..., "e": ..., "w": [...] }`
  const compactRe = /\{[^{}]*"t"\s*:\s*"((?:[^"\\]|\\.)*)"[^{}]*"s"\s*:\s*(\d+(?:\.\d+)?)[^{}]*"e"\s*:\s*(\d+(?:\.\d+)?)(?:[^{}]*"w"\s*:\s*\[([^\]]*)\])?[^{}]*\}/g;
  let m: RegExpExecArray | null;
  while ((m = compactRe.exec(partial)) !== null) {
    const text = decodeStr(m[1]).replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const start = Math.max(0, Number(m[2]) / 1000);
    const end = Math.max(start + 0.1, Number(m[3]) / 1000);
    const words: ParsedWordTiming[] = [];
    if (m[4]) {
      const strRe = /"((?:[^"\\]|\\.)*)"/g;
      let wm: RegExpExecArray | null;
      while ((wm = strRe.exec(m[4])) !== null) {
        const pw = parseCompactWordToken(decodeStr(wm[1]));
        if (pw) words.push(pw);
      }
    }
    wordsCount += words.length || text.split(/\s+/).filter(Boolean).length;
    lines.push({
      text,
      start: Number(start.toFixed(3)),
      end: Number(end.toFixed(3)),
      words,
    });
  }

  return { title, artist, lines, wordsCount };
}

/**
 * Tracks models that just errored (429 / 503 / timeout) so subsequent chunks skip them immediately
 * instead of paying their timeout penalty over and over.
 */
export class ModelCooldownTracker {
  private readonly until = new Map<string, number>();
  private readonly defaultCooldownMs: number;

  constructor(defaultCooldownMs = 45_000) {
    this.defaultCooldownMs = defaultCooldownMs;
  }

  markFailure(model: string, nowMs = Date.now(), cooldownMs = this.defaultCooldownMs): void {
    this.until.set(model, nowMs + Math.max(1000, cooldownMs));
  }

  markSuccess(model: string): void {
    this.until.delete(model);
  }

  isCoolingDown(model: string, nowMs = Date.now()): boolean {
    const exp = this.until.get(model);
    if (!exp) return false;
    if (nowMs >= exp) {
      this.until.delete(model);
      return false;
    }
    return true;
  }
}

export interface RealtimeModelAttempt {
  model: string;
  thinkingLevel: 'low' | 'medium';
}

/**
 * Orders models for real-time interactive sync:
 *   1. `gemini-3.5-flash-lite` with `thinking_level: 'low'` (benchmark: ~3.0s on 45s WAV)
 *   2. `gemini-helium` with `thinking_level: 'medium'` (benchmark: ~7.5s on 45s WAV; avoids 'low' stall!)
 * Never includes `gemini-3.8-flash` (which hangs 58s -> 503) in real-time ordering unless all else is cooling down.
 */
export function pickRealtimeOrder(
  cooldown?: ModelCooldownTracker,
  nowMs = Date.now(),
  preferAccurate = false
): RealtimeModelAttempt[] {
  const base: RealtimeModelAttempt[] = preferAccurate
    ? [
        { model: REALTIME_ACCURATE_MODEL, thinkingLevel: 'medium' },
        { model: REALTIME_FAST_MODEL, thinkingLevel: 'low' },
      ]
    : [
        { model: REALTIME_FAST_MODEL, thinkingLevel: 'low' },
        { model: REALTIME_ACCURATE_MODEL, thinkingLevel: 'medium' },
      ];
  if (!cooldown) return base;
  const ready = base.filter((a) => !cooldown.isCoolingDown(a.model, nowMs));
  return ready.length > 0 ? ready : base;
}

/** Runs async tasks with bounded concurrency, preserving input order in results. */
export async function runWithPool<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const cap = Math.max(1, Math.min(items.length, Math.floor(concurrency) || 1));
  const results = new Array<R>(items.length);
  let nextIdx = 0;

  const runWorker = async () => {
    while (true) {
      const idx = nextIdx++;
      if (idx >= items.length) return;
      results[idx] = await worker(items[idx], idx);
    }
  };

  await Promise.all(Array.from({ length: cap }, () => runWorker()));
  return results;
}

/** Rejects with a timeout Error if a single async step or stream read stalls past `timeoutMs`. */
export async function nextWithTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label = 'AI stream'
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s.`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** Instant `t = 0` Stage 4 progress payload so the UI never appears frozen at 0%. */
export function buildInitialRefiningProgress(
  lines: Array<{ text: string; section?: string; start?: number; end?: number; words?: ParsedWordTiming[] }>,
  totalChunks: number
) {
  const wordsDone = lines.reduce(
    (sum, l) => sum + (Array.isArray(l.words) && l.words.length > 0 ? l.words.length : l.text.split(/\s+/).filter(Boolean).length),
    0
  );
  return {
    phase: 'refining' as const,
    linesDone: lines.length,
    wordsDone,
    estimatedTotalLines: Math.max(1, lines.length),
    chunkDone: 0,
    chunkTotal: Math.max(1, totalChunks),
    progressPct: 86,
    recentLines: lines.slice(-6).map((l) => ({
      text: l.text,
      ...(l.section ? { section: l.section } : {}),
      start: Number(l.start) || 0,
      end: Number(l.end) || 0,
      ...(Array.isArray(l.words) ? { words: l.words } : {}),
    })),
  };
}
