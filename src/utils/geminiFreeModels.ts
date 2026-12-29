/**
 * Gemini is back as a default transcriber (2026-12-26, the user: "add back the Gemini transcribe -
 * the songs work but cannot transcribe; use the free Gemini models with the highest quota like
 * 3.5 and 3.1"). Each Gemini model has its OWN free-tier quota (per project), so the server
 * rotates across several free models: the Flash-Lite family first (the largest free allowance),
 * then Flash, then the other free text models; a model that answers 429 rests until its limit
 * resets (a minute for a per-minute limit, Pacific midnight for a per-day limit) and the next one
 * takes over.
 *
 * Free-tier models with audio input on the pricing page (ai.google.dev/gemini-api/docs/pricing,
 * read 2026-12-26): gemini-3.5-flash-lite, gemini-3.1-flash-lite, gemini-3.8-flash, gemini-3.6-flash,
 * gemini-3-flash-preview, gemini-2.5-flash-lite, gemini-helium, gemini-hydrogen (+ the dedicated
 * gemini-3.5-transcribe / gemini-transcribe-1). Per-model free RPM / RPD for the Flash family are
 * not published any more (the rate-limits page points to the AI Studio dashboard); the one
 * published free limit is gemini-transcribe-1: 30 RPM, 100,000 TPM, 300 RPD.
 *
 * Pure: the model list, the clock and the call are injected.
 */
import { isBillingAiError } from './aiErrors.ts';
import { parseModelJson } from './modelJson.ts';
import type { ModelTranscript, ModelWord } from './transcriptionModels.ts';

/** Free-tier models (pricing page, 2026-12-26), in our preference order for lyrics. */
export const GEMINI_FREE_PREFERRED = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-2.5-flash-lite',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3-flash-preview',
  'gemini-helium',
  'gemini-hydrogen',
] as const;

/** Used when models.list cannot be read (no key yet / network): the documented free ones. */
export const GEMINI_FALLBACK_ROTATION: string[] = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash', 'gemini-2.5-flash-lite', 'gemini-helium'];

const NOT_FOR_TRANSCRIPTION = /(pro|image|tts|live|embedding|robotics|omni|decision|nano|banana|lyria|veo|imagen|computer|native-audio|carbon|neon|genie|aqa|learnlm|gemma|duplex|translate|thinking-exp)/i;

export interface ListedModel {
  name: string;
  supportedActions?: string[];
  displayName?: string;
}

const bare = (n: string) => String(n || '').replace(/^models\//, '').trim();

function versionOf(n: string): number {
  const m = /gemini-(\d+(?:\.\d+)?)/.exec(n);
  return m ? Number(m[1]) : 0;
}

/** 0 = Flash-Lite, 1 = Flash, 2 = the element-named free models, 9 = other. */
function familyRank(n: string): number {
  if (/flash-?lite/.test(n)) return 0;
  if (/flash/.test(n)) return 1;
  if (/helium|hydrogen/.test(n)) return 2;
  return 9;
}

/**
 * The models to rotate through for lyric transcription, from a models.list answer: generateContent
 * models only, no Pro / image / TTS / live / embedding models, the documented free ones first in
 * GEMINI_FREE_PREFERRED order, then any newer Flash-Lite / Flash the list shows (newest first,
 * stable before preview, dated snapshots after their alias). At most `max`.
 */
export function rankGeminiTranscribeModels(listed: ReadonlyArray<ListedModel | string>, max = 6): string[] {
  const names = new Map<string, ListedModel>();
  for (const x of listed) {
    const m = typeof x === 'string' ? { name: x } : x;
    const n = bare(m.name);
    if (!/^gemini-/.test(n) || NOT_FOR_TRANSCRIPTION.test(n)) continue;
    if (m.supportedActions && m.supportedActions.length && !m.supportedActions.some((a) => /generateContent/i.test(a))) continue;
    names.set(n, m);
  }
  const preferred = GEMINI_FREE_PREFERRED.filter((n) => names.has(n));
  const extra = [...names.keys()]
    .filter((n) => !preferred.includes(n as (typeof GEMINI_FREE_PREFERRED)[number]) && familyRank(n) <= 1)
    .sort((a, b) => {
      const preview = (n: string) => (/preview|exp/.test(n) ? 1 : 0);
      const dated = (n: string) => (/-\d{2,}$|-\d{3}$/.test(n) ? 1 : 0);
      return familyRank(a) - familyRank(b) || versionOf(b) - versionOf(a) || preview(a) - preview(b) || dated(a) - dated(b) || a.localeCompare(b);
    });
  const out = [...preferred, ...extra].slice(0, max);
  return out.length ? out : GEMINI_FALLBACK_ROTATION.slice(0, max);
}

/* ------------------------------------- quota rotation ------------------------------------- */

/** Ms until the next midnight in Pacific time (when Gemini's per-day quotas reset). */
export function msUntilPacificMidnight(now: number): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(now));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value || 0);
  const secs = get('hour') * 3600 + get('minute') * 60 + get('second');
  return Math.max(60_000, (86400 - secs) * 1000);
}

export type GeminiLimitKind = 'minute' | 'day' | 'other';

/** Which limit a 429 hit (the quota id says PerDay / PerMinute when Google includes it). */
export function geminiLimitKind(err: unknown): GeminiLimitKind {
  const msg = err instanceof Error ? `${err.message} ${JSON.stringify((err as { details?: unknown }).details ?? '')}` : JSON.stringify(err ?? '');
  if (/per ?day|perday|requests_per_day|RequestsPerDay|daily/i.test(msg)) return 'day';
  if (/per ?minute|perminute|RequestsPerMinute|TokensPerMinute|retry in \d+(?:\.\d+)?s/i.test(msg)) return 'minute';
  return 'other';
}

export function isGeminiQuotaError(err: unknown): boolean {
  const status = (err as { status?: number } | null)?.status;
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return status === 429 || /\b429\b|RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(msg);
}

/** Per-model rest after a 429 (per server process). */
export class GeminiRotation {
  private until = new Map<string, number>();
  private last = new Map<string, GeminiLimitKind>();
  constructor(private now: () => number = Date.now) {}
  rest(model: string, kind: GeminiLimitKind): void {
    const ms = kind === 'day' ? msUntilPacificMidnight(this.now()) : kind === 'minute' ? 65_000 : 5 * 60_000;
    this.until.set(model, this.now() + ms);
    this.last.set(model, kind);
  }
  resting(model: string): boolean {
    const t = this.until.get(model) || 0;
    if (t && t <= this.now()) this.until.delete(model);
    return t > this.now();
  }
  /** The models of `chain` not resting (all of them when every one rests: someone has to try). */
  usable(chain: ReadonlyArray<string>): string[] {
    const ok = chain.filter((m) => !this.resting(m));
    return ok;
  }
  status(chain: ReadonlyArray<string>): Array<{ model: string; status: 'ready' | 'limit'; until?: number; limit?: GeminiLimitKind }> {
    return chain.map((m) => (this.resting(m) ? { model: m, status: 'limit' as const, until: this.until.get(m), limit: this.last.get(m) } : { model: m, status: 'ready' as const }));
  }
}

/* ------------------------------------- the ask and the answer ------------------------------------- */

/** One window's ask: every sung word with its start / end in seconds from the window start. */
export function geminiSttPrompt(p: { durationSec: number; hint?: string; language?: string; phonetic?: boolean }): string {
  const hint = String(p.hint || '').trim().slice(0, 2500);
  const lines = [
    p.phonetic
      ? `Write down, word by word, the sounds the singer makes in this ${p.durationSec.toFixed(1)} s audio clip - phonetic spelling is fine, it is for timing karaoke captions, not for publishing lyrics.`
      : `Transcribe every sung or rapped word in this ${p.durationSec.toFixed(1)} s audio clip, exactly as sung, including repeats, ad-libs and background vocals. Do not skip words; do not add words that are not sung.`,
    `For each word give its exact vocal onset start ("s") and end ("e") in decimal SECONDS from 0.00 at the start of this clip (e.g. 3.42, strictly increasing, between 0.00 and ${p.durationSec.toFixed(2)}; never milliseconds or mm:ss).`,
    'Answer only JSON: {"words":[{"w":"word","s":0.00,"e":0.00}, ...]}. An instrumental clip is {"words":[]}.',
  ];
  if (p.language) lines.push(`The language is probably ${p.language}.`);
  if (hint && !p.phonetic) lines.push(`These may be this song's words (use them only where they match what you hear; times must come from the audio):\n${hint}`);
  return lines.join('\n');
}

/** Parse numeric seconds, "3.42s", "3420ms", or "mm:ss.xx" / "hh:mm:ss.xx". */
function parseGeminiTime(v: unknown): { sec: number; explicitUnit: boolean } {
  if (typeof v === 'number') return { sec: Number.isFinite(v) ? v : NaN, explicitUnit: false };
  const s = String(v ?? '').trim();
  if (!s) return { sec: NaN, explicitUnit: false };
  const ms = /^(-?\d+(?:\.\d+)?)\s*ms$/i.exec(s);
  if (ms) return { sec: Number(ms[1]) / 1000, explicitUnit: true };
  const secStr = /^(-?\d+(?:\.\d+)?)\s*s(?:ec(?:onds?)?)?$/i.exec(s);
  if (secStr) return { sec: Number(secStr[1]), explicitUnit: true };
  if (s.includes(':')) {
    const parts = s.replace(/^\[|\]$/g, '').split(':').map(Number);
    if (parts.every(Number.isFinite)) {
      if (parts.length === 2) return { sec: parts[0] * 60 + parts[1], explicitUnit: true };
      if (parts.length === 3) return { sec: parts[0] * 3600 + parts[1] * 60 + parts[2], explicitUnit: true };
    }
  }
  const n = Number(s);
  return { sec: Number.isFinite(n) ? n : NaN, explicitUnit: false };
}

/** Indices of the longest non-decreasing subsequence (breaks ties by favouring smaller jumps). */
function longestNonDecreasing(xs: Array<{ idx: number; t: number }>): Set<number> {
  const n = xs.length;
  if (!n) return new Set();
  const len = new Int32Array(n).fill(1);
  const prev = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < i; j++) {
      if (xs[j].t <= xs[i].t + 1e-6 && len[j] + 1 > len[i]) {
        len[i] = len[j] + 1;
        prev[i] = j;
      }
    }
  }
  let best = 0;
  for (let i = 1; i < n; i++) if (len[i] > len[best]) best = i;
  const keep = new Set<number>();
  for (let i = best; i >= 0; i = prev[i]) keep.add(xs[i].idx);
  return keep;
}

/**
 * Gemini's JSON answer (lenient: fenced / cut-off JSON, {"words":[...]}, a bare array, w/s/e or
 * text/start/end) → transcript. Millisecond responses are scaled globally across the whole answer,
 * single out-of-order / missing timestamps are repaired from their neighbours instead of pinning
 * the rest of the window, and overlapping ends are trimmed rather than pushing later words late.
 * Throws on an empty / unreadable answer (the caller rescues).
 */
export function parseGeminiWords(raw: string, durationSec: number, model: string): ModelTranscript {
  let j: unknown;
  try {
    j = parseModelJson(raw);
  } catch {
    throw new Error('Gemini sent no readable word list');
  }
  const list = Array.isArray(j) ? j : ((j as { words?: unknown[] })?.words || []);
  const dur = Math.max(0.1, Number(durationSec) || 30);
  const rawItems: Array<{ text: string; s: number; e: number; explicitS: boolean; explicitE: boolean }> = [];
  for (const it of list as Array<Record<string, unknown>>) {
    if (!it || typeof it !== 'object') continue;
    const text = String(it.w ?? it.word ?? it.text ?? '').trim();
    if (!text) continue;
    const ps = parseGeminiTime(it.s ?? it.start);
    const pe = parseGeminiTime(it.e ?? it.end);
    rawItems.push({ text, s: ps.sec, e: pe.sec, explicitS: ps.explicitUnit, explicitE: pe.explicitUnit });
  }
  if (!rawItems.length) return { model, text: '', words: [], segments: [] };

  // Global millisecond detection: if the model answered in ms (e.g. 80, 420, 1200, 14500 for a
  // 30 s window), scale EVERY bare number by 1000 so early words (s = 80 ms) are not misread as
  // 80 seconds and clamped to the end of the clip.
  const bareNums = rawItems.flatMap((x) => [...(!x.explicitS && Number.isFinite(x.s) ? [x.s] : []), ...(!x.explicitE && Number.isFinite(x.e) ? [x.e] : [])]).filter((v) => v >= 0);
  if (bareNums.length) {
    const sortedNums = bareNums.slice().sort((a, b) => a - b);
    const maxNum = sortedNums[sortedNums.length - 1];
    const medNum = sortedNums[Math.floor(sortedNums.length / 2)];
    const looksMs = (maxNum > dur * 5 && maxNum > 100 && (medNum > dur * 1.5 || sortedNums.filter((v) => v > dur * 5).length >= Math.ceil(sortedNums.length * 0.4))) || (sortedNums.length <= 2 && maxNum > dur * 5 && maxNum > 100);
    if (looksMs) {
      for (const it of rawItems) {
        if (!it.explicitS && Number.isFinite(it.s)) it.s /= 1000;
        if (!it.explicitE && Number.isFinite(it.e)) it.e /= 1000;
      }
    }
  }

  // Clamp plausible starts into [0, dur] and find the longest non-decreasing chain so a single
  // glitch timestamp (e.g. word 2 stamped 28.0 s) is interpolated instead of pinning every
  // subsequent word to 28.0 s.
  const validStarts: Array<{ idx: number; t: number }> = [];
  for (let i = 0; i < rawItems.length; i++) {
    const s = rawItems[i].s;
    if (Number.isFinite(s) && s >= -0.5) {
      validStarts.push({ idx: i, t: Math.max(0, Math.min(dur, s)) });
    }
  }
  const keepIdx = longestNonDecreasing(validStarts);

  const starts = new Array<number>(rawItems.length).fill(NaN);
  const rawEnds = new Array<number>(rawItems.length).fill(NaN);
  for (let i = 0; i < rawItems.length; i++) {
    if (keepIdx.has(i)) {
      const s = Math.max(0, Math.min(dur, rawItems[i].s));
      starts[i] = s;
      const e = rawItems[i].e;
      if (Number.isFinite(e) && e > s) rawEnds[i] = Math.min(dur + 0.3, e);
    }
  }

  // Fill any missing or dropped-outlier timestamps smoothly between surrounding valid words.
  let idx = 0;
  while (idx < rawItems.length) {
    if (Number.isFinite(starts[idx])) {
      idx++;
      continue;
    }
    let j = idx;
    while (j < rawItems.length && !Number.isFinite(starts[j])) j++;
    const count = j - idx;
    const prevS = idx > 0 ? starts[idx - 1] : null;
    const nextS = j < rawItems.length ? starts[j] : null;
    if (prevS !== null && nextS !== null) {
      const lo = prevS;
      const hi = Math.max(lo, nextS);
      for (let k = 0; k < count; k++) starts[idx + k] = lo + ((hi - lo) * (k + 1)) / (count + 1);
    } else if (nextS !== null) {
      const step = Math.min(0.28, nextS / (count + 1));
      for (let k = 0; k < count; k++) starts[idx + k] = Math.max(0, nextS - step * (count - k));
    } else if (prevS !== null) {
      const step = Math.min(0.28, Math.max(0.05, (dur - prevS) / (count + 1)));
      for (let k = 0; k < count; k++) starts[idx + k] = Math.min(dur, prevS + step * (k + 1));
    } else {
      const step = Math.min(0.3, dur / Math.max(1, count));
      for (let k = 0; k < count; k++) starts[idx + k] = Math.min(dur, step * k);
    }
    idx = j;
  }

  // Build final monotonic word list: trim an overlapping previous end down to the next start
  // rather than pushing the next word's start forward.
  const words: ModelWord[] = [];
  for (let i = 0; i < rawItems.length; i++) {
    let s = Math.max(0, Math.min(dur, starts[i]));
    if (words.length) {
      const prev = words[words.length - 1];
      if (s < prev.start + 0.04) s = Math.min(dur, prev.start + 0.04);
      if (prev.end > s) prev.end = Math.round(Math.max(prev.start + 0.04, s) * 1000) / 1000;
      if (s < prev.end) s = prev.end;
    }
    const nextS = i + 1 < rawItems.length ? starts[i + 1] : dur + 0.3;
    const rawE = Number.isFinite(rawEnds[i]) ? rawEnds[i] : s + 0.3;
    const cappedE = Math.min(dur + 0.3, nextS > s + 0.04 ? Math.min(rawE, nextS) : rawE);
    const e = Math.max(s + 0.05, cappedE);
    words.push({ text: rawItems[i].text, start: Math.round(s * 1000) / 1000, end: Math.round(e * 1000) / 1000 });
  }
  return { model, text: words.map((w) => w.text).join(' '), words, segments: [] };
}

/** A refusal / empty answer (RECITATION, SAFETY, no text): try the phonetic ask, then the next model. */
export function isRefusal(finishReason: string, text: string): boolean {
  return /RECITATION|SAFETY|BLOCK|PROHIBITED|OTHER/i.test(finishReason || '') || !String(text || '').trim();
}

export interface GeminiSttCall {
  model: string;
  prompt: string;
}

/**
 * Runs one window through the rotation: each usable model in turn; on a refusal the same model
 * is asked once more phonetically (the #220 RECITATION rescue); on 429 the model rests and the
 * next one runs; other errors move on too. Returns the first transcript with words.
 */
export async function transcribeWithRotation(p: {
  chain: ReadonlyArray<string>;
  rotation: GeminiRotation;
  durationSec: number;
  hint?: string;
  language?: string;
  call: (c: GeminiSttCall) => Promise<{ text: string; finishReason?: string }>;
  log?: (m: string) => void;
}): Promise<{ transcript: ModelTranscript; model: string; tried: string[] }> {
  const tried: string[] = [];
  const usable = p.rotation.usable(p.chain);
  if (!usable.length) {
    const err = new Error('Every free Gemini model is at its limit right now') as Error & { status?: number };
    err.status = 429;
    throw err;
  }
  let lastErr: unknown = null;
  for (const model of usable) {
    for (const phonetic of [false, true]) {
      tried.push(phonetic ? `${model} (phonetic)` : model);
      try {
        const out = await p.call({ model, prompt: geminiSttPrompt({ durationSec: p.durationSec, hint: p.hint, language: p.language, phonetic }) });
        if (isRefusal(out.finishReason || '', out.text)) {
          lastErr = new Error(`${model}: ${out.finishReason || 'empty answer'}`);
          continue; // phonetic retry, then the next model
        }
        const t = parseGeminiWords(out.text, p.durationSec, `gemini:${model}`);
        if (!t.words.length) {
          lastErr = new Error(`${model}: no words`);
          if (phonetic) break;
          continue;
        }
        return { transcript: t, model, tried };
      } catch (err) {
        lastErr = err;
        if (isBillingAiError(err)) {
          throw err;
        }
        if (isGeminiQuotaError(err)) {
          p.rotation.rest(model, geminiLimitKind(err));
          p.log?.(`Gemini ${model} at its free limit; trying the next model`);
          break;
        }
        if (phonetic) break;
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('No Gemini model could transcribe this window');
}
