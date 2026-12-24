/**
 * Lyric work for the AI tab agent (2026-12-24, the user: "improve AI lyrics word accuracy /
 * timing / missing words"). The heard-words transcript (Gemini) is the ear; a free cloud LLM is the
 * editor. Everything here is pure (tested in lyricsAgent.test.ts); the panel runs the models.
 *
 *   alignLinesToHeard   word timing from the heard words (sequence alignment, sound-alike words
 *                       match): matched words take the heard times, the rest are spread between
 *                       their matched neighbours; lines nobody heard and locked lines keep theirs.
 *   missingLineCandidates  stretches the transcript heard that no lyric line covers.
 *   improve prompts     one batch of ~8 lines at a time (small context windows) with the words
 *                       heard during each line; the reply is checked so an edit can only use words
 *                       the line had, the transcript heard, or the official lyrics have (no made-up lines).
 */
import type { LyricLine } from '../../types/studio';
import { distributeWordsProportionally } from '../lyrics';
import { tokenMatch } from '../lyricReconcile';
import { findJsonObjects, looseJsonParse, stripThinking } from './toolProtocol';

export type HeardWord = { text: string; start: number; end: number };

const clean = (w: string) => w.replace(/[^\p{L}\p{N}']/gu, '').toLowerCase();

/** Words heard during a line (with a little padding), in order. */
export function heardForLine(words: readonly HeardWord[], line: Pick<LyricLine, 'start' | 'end'>, padSec = 0.5): HeardWord[] {
  return words.filter((w) => w.start >= line.start - padSec && w.start <= line.end + padSec);
}

/**
 * Aligns every lyric word to the heard words (Needleman-Wunsch, sound-alike matches score) and
 * re-times the lines. Returns the new lines and how many lyric words were heard.
 */
export function alignLinesToHeard(lines: readonly LyricLine[], heard: readonly HeardWord[], durationSec: number): { lines: LyricLine[]; matched: number; total: number; linesMoved: number } {
  const toks: Array<{ line: number; word: number; text: string }> = [];
  lines.forEach((l, li) => {
    if (l.locked) return;
    l.text
      .split(/\s+/)
      .filter(Boolean)
      .forEach((t, wi) => toks.push({ line: li, word: wi, text: t }));
  });
  const H = heard.filter((w) => clean(w.text));
  const n = toks.length;
  const m = H.length;
  if (!n || !m) return { lines: lines.map((l) => ({ ...l })), matched: 0, total: n, linesMoved: 0 };
  // DP over (n+1)(m+1); score 1 per sound-alike match, 0 for gaps
  const W = m + 1;
  const score = new Float32Array((n + 1) * W);
  const sim = (i: number, j: number) => {
    const s = tokenMatch(clean(toks[i].text), clean(H[j].text));
    return s >= 0.6 ? s : -1;
  };
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const s = sim(i, j);
      const diag = s > 0 ? score[(i + 1) * W + j + 1] + s : -Infinity;
      score[i * W + j] = Math.max(diag, score[(i + 1) * W + j], score[i * W + j + 1]);
    }
  }
  const at = new Array<number>(n).fill(-1);
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    const s = sim(i, j);
    if (s > 0 && Math.abs(score[i * W + j] - (score[(i + 1) * W + j + 1] + s)) < 1e-4) {
      at[i] = j;
      i++;
      j++;
    } else if (score[(i + 1) * W + j] >= score[i * W + j + 1]) i++;
    else j++;
  }
  const matched = at.filter((x) => x >= 0).length;
  const out = lines.map((l) => ({ ...l, words: [...l.words] }));
  let linesMoved = 0;
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    if (line.locked) continue;
    const idx = toks.map((t, k) => (t.line === li ? k : -1)).filter((k) => k >= 0);
    const tokens = idx.map((k) => toks[k].text);
    const hits = idx.filter((k) => at[k] >= 0);
    if (!tokens.length || hits.length < Math.max(1, Math.ceil(tokens.length * 0.34))) continue;
    // known times; unknown words spread between neighbours
    const times: Array<{ start: number; end: number } | null> = idx.map((k) => (at[k] >= 0 ? { start: H[at[k]].start, end: H[at[k]].end } : null));
    const words: LyricLine['words'] = [];
    let k = 0;
    while (k < tokens.length) {
      if (times[k]) {
        const prevEnd = words.length ? words[words.length - 1].end : -Infinity;
        const s = Math.max(times[k]!.start, prevEnd === -Infinity ? 0 : Math.min(prevEnd, times[k]!.start));
        words.push({ text: tokens[k], start: r3(s), end: r3(Math.max(s + 0.06, times[k]!.end)) });
        k++;
        continue;
      }
      let e = k;
      while (e < tokens.length && !times[e]) e++;
      const lo = words.length ? words[words.length - 1].end : Math.max(0, (times[e]?.start ?? line.start) - 0.35 * (e - k));
      const hi = e < tokens.length ? times[e]!.start : Math.max(lo + 0.3 * (e - k), Math.min(durationSec || Infinity, lo + 0.45 * (e - k)));
      words.push(...distributeWordsProportionally(tokens.slice(k, e).join(' '), lo, Math.max(lo + 0.06 * (e - k), hi)));
      k = e;
    }
    // keep words inside the line and ordered
    for (let q = 1; q < words.length; q++) if (words[q].start < words[q - 1].start) words[q].start = words[q - 1].start;
    const start = words[0].start;
    const end = Math.max(words[words.length - 1].end, start + 0.2);
    if (Math.abs(start - line.start) > 0.05 || Math.abs(end - line.end) > 0.05) linesMoved++;
    out[li] = { ...line, start: r3(start), end: r3(Math.min(durationSec > 0 ? durationSec : end, end)), words };
  }
  return { lines: out, matched, total: n, linesMoved };
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Heard stretches (≥ minWords words) that fall between lyric lines: probably missing lines. */
export function missingLineCandidates(lines: readonly Pick<LyricLine, 'start' | 'end'>[], heard: readonly HeardWord[], minWords = 3, gapSec = 0.8): Array<{ text: string; start: number; end: number }> {
  const covered = (t: number) => lines.some((l) => t >= l.start - 0.3 && t <= l.end + 0.3);
  const out: Array<{ text: string; start: number; end: number }> = [];
  let run: HeardWord[] = [];
  const flush = () => {
    if (run.length >= minWords) out.push({ text: run.map((w) => w.text.trim()).join(' '), start: run[0].start, end: run[run.length - 1].end });
    run = [];
  };
  for (const w of heard) {
    if (covered(w.start)) {
      flush();
      continue;
    }
    if (run.length && w.start - run[run.length - 1].end > gapSec) flush();
    run.push(w);
  }
  flush();
  return out;
}

export interface ImproveItem {
  i: number;
  text: string;
  heard: string;
  official?: string;
}

/** The editing prompt for one batch of lines. */
export function buildImprovePrompt(items: readonly ImproveItem[], notes = ''): string {
  const rows = items.map((it) => `${it.i}. lyric: ${it.text}\n   heard: ${it.heard || '(nothing)'}${it.official ? `\n   official: ${it.official}` : ''}`).join('\n');
  return [
    'Fix these song lyric lines. "heard" is what speech recognition heard while the line plays (it can be wrong too). "official" (when given) is the published lyric.',
    'Fix misheard or misspelled words and add words that are sung but missing. Keep lines that are already right exactly as they are. Never invent new lines or words that are not sung.',
    notes ? `User notes: ${notes}` : '',
    rows,
    'Reply with ONLY JSON: {"lines": [{"i": <number>, "text": "<fixed line>"}]} listing only the lines you changed.',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * The fixed lines from a reply, keeping only safe edits: most of the new line's words must come
 * from the old line, the heard words or the official line, and the line may not grow or shrink a lot.
 */
export function parseImproveReply(text: string, items: readonly ImproveItem[]): Map<number, string> {
  const out = new Map<number, string>();
  const body = stripThinking(text).replace(/```(?:json)?/g, '');
  let rows: unknown[] = [];
  for (const b of findJsonObjects(body)) {
    try {
      const o = looseJsonParse(b) as { lines?: unknown[] };
      if (Array.isArray(o?.lines)) {
        rows = o.lines;
        break;
      }
    } catch {
      /* next */
    }
  }
  if (!rows.length) {
    const arr = body.match(/\[[\s\S]*\]/);
    if (arr) {
      try {
        const a = looseJsonParse(arr[0]);
        if (Array.isArray(a)) rows = a;
      } catch {
        /* nothing usable */
      }
    }
  }
  const byI = new Map(items.map((it) => [it.i, it]));
  for (const r of rows) {
    const row = r as { i?: unknown; text?: unknown; line?: unknown };
    const i = Number(row?.i ?? row?.line);
    const t = typeof row?.text === 'string' ? row.text.replace(/\s+/g, ' ').trim() : '';
    const it = byI.get(i);
    if (!it || !t || t === it.text.trim()) continue;
    const allowed = new Set([...it.text.split(/\s+/), ...it.heard.split(/\s+/), ...(it.official || '').split(/\s+/)].map(clean).filter(Boolean));
    const words = t.split(/\s+/).map(clean).filter(Boolean);
    if (!words.length) continue;
    const known = words.filter((w) => allowed.has(w) || [...allowed].some((a) => tokenMatch(a, w) >= 0.8)).length;
    const oldLen = it.text.split(/\s+/).filter(Boolean).length;
    if (known / words.length < 0.75) continue;
    if (oldLen && (words.length > oldLen * 2 + 3 || words.length < oldLen * 0.5)) continue;
    out.set(i, t);
  }
  return out;
}

/** The official line most like a lyric line (by shared words), for the prompt. */
export function closestOfficialLine(text: string, official: readonly string[]): string | undefined {
  const a = new Set(text.split(/\s+/).map(clean).filter(Boolean));
  if (!a.size) return undefined;
  let best: string | undefined;
  let bestScore = 0;
  for (const o of official) {
    const b = o.split(/\s+/).map(clean).filter(Boolean);
    if (!b.length) continue;
    const shared = b.filter((w) => a.has(w)).length;
    const score = (2 * shared) / (a.size + b.length);
    if (score > bestScore) {
      bestScore = score;
      best = o;
    }
  }
  return bestScore >= 0.45 ? best : undefined;
}

/** Proposed full lyric text list (edits applied, missing lines inserted by time). */
export function proposedTexts(lines: readonly LyricLine[], edits: ReadonlyMap<number, string>, missing: ReadonlyArray<{ text: string; start: number }>): string[] {
  const items: Array<{ t: number; text: string }> = lines.map((l, i) => ({ t: l.start, text: edits.get(i) ?? l.text }));
  for (const m of missing) items.push({ t: m.start, text: m.text });
  return items.sort((a, b) => a.t - b.t).map((x) => x.text);
}

export function chunk<T>(arr: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let k = 0; k < arr.length; k += size) out.push(arr.slice(k, k + size));
  return out;
}
