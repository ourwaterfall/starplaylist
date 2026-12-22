/**
 * "Find the song" v4: listen → search the web → verify line by line → official words.
 *
 * Pure decision logic shared by server.ts, the client and node:test (no DOM, no network; every
 * Gemini / web call is injected, so tests mock them).
 *
 *   1. LISTEN   Gemini hears the uploaded audio: a verbatim transcript of the sung lines plus a
 *               grounded (Google Search) guess of the song. Lyrics already in the project count as
 *               heard lines too.
 *   2. SEARCH   Guesses are checked on LRCLIB (duration + lyrics, see songVerify.ts). When that
 *               fails, Gemini with Google Search looks up distinctive heard lines (several different
 *               snippets, one retry per snippet set) and quotes, for each heard line, the line as
 *               published on a lyrics page.
 *   3. VERIFY   A song counts as VERIFIED only when several DISTINCT heard lines match its
 *               published lines (or LRCLIB confirms it). One matching line = LIKELY. Anything else is
 *               the best LOW-confidence guess, named with what matched — the title is never blank.
 *   4. WORDS    The verified song's official lyrics correct the heard words line by line, keeping
 *               every sung word's time from the audio (substitutions take the heard word's time,
 *               missing words split a neighbour's time, extra misheard fragments merge into a
 *               neighbour). Lines are never added: only what is sung is shown.
 */
import { normToken } from './syncCore.ts';
import {
  fuzzyWordEqual,
  groundingSourceUrls,
  inOrderOverlap,
  lyricWords,
  type SongIdCandidate,
  type VerifiedSong,
} from './songVerify.ts';
import { parseSongHintFromFileName } from './songSearch.ts';

/* ------------------------------------------ Types ----------------------------------------- */

export type IdConfidence = 'verified' | 'likely' | 'low';

export type IdMethod =
  | 'lrclib' // LRCLIB: duration and lyrics match
  | 'lyrics.ovh'
  | 'web-lyrics' // Google Search: several heard lines match published lines
  | 'shazam' // Shazam audio fingerprint
  | 'genius' // Genius search
  | 'providers' // two or more providers agree
  | 'audio-guess' // Gemini's guess from listening, nothing confirmed it
  | 'user' // what the user typed, nothing confirmed it
  | 'filename'
  | 'heard-hook' // no song found: named after its most repeated sung line
  | 'none';

export interface LinePair {
  heard: string;
  published: string;
}

export interface SongIdentity {
  /** Never blank. */
  title: string;
  artist: string;
  confidence: IdConfidence;
  /** 0..1 */
  score: number;
  method: IdMethod;
  /** Heard lines that matched the song's published lines (the evidence). */
  matchedLines: LinePair[];
  /** How many distinct heard lines were checked. */
  heardLineCount: number;
  /** Web pages / databases that back it. */
  sources: string[];
  /** One sentence for the UI. */
  note: string;
}

export interface WebLyricCheck {
  title: string;
  artist: string;
  /** For each heard line, the line as published (empty when the page does not have it). */
  pairs: LinePair[];
  sources: string[];
}

export interface GroundingLike {
  groundingChunks?: Array<{ web?: { uri?: string; title?: string } }>;
  groundingSupports?: Array<{ segment?: { text?: string }; groundingChunkIndices?: number[] }>;
}

/* --------------------------------------- Heard lines -------------------------------------- */

const TAG_RE = /\[[^\]]*\]|\([^)]*\)/g;

function normLine(s: string): string {
  return lyricWords(s).join(' ');
}

/** Distinct sung lines (≥ 2 words), in sung order, tags removed. */
export function heardLines(transcript: string, max = 120): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of String(transcript || '').split(/\r?\n/)) {
    const line = raw.replace(/^\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]\s*/, '').replace(TAG_RE, ' ').replace(/\s+/g, ' ').trim();
    const key = normLine(line);
    if (!key || key.split(' ').length < 2 || seen.has(key)) continue;
    seen.add(key);
    out.push(line);
    if (out.length >= max) break;
  }
  return out;
}

/** How often each distinct line is sung (for the hook / chorus). */
function lineCounts(transcript: string): Map<string, { line: string; n: number; first: number }> {
  const m = new Map<string, { line: string; n: number; first: number }>();
  String(transcript || '')
    .split(/\r?\n/)
    .forEach((raw, i) => {
      const line = raw.replace(TAG_RE, ' ').replace(/\s+/g, ' ').trim();
      const key = normLine(line);
      if (!key || key.split(' ').length < 2) return;
      const e = m.get(key);
      if (e) e.n++;
      else m.set(key, { line, n: 1, first: i });
    });
  return m;
}

/** Common words don't identify a song; long rarer words do. */
function distinctiveness(line: string): number {
  const COMMON = new Set(['i', 'you', 'the', 'a', 'and', 'to', 'me', 'my', 'it', 'oh', 'yeah', 'baby', 'na', 'la', 'ooh', 'uh', 'in', 'on', 'of', 'is', 'that', 'we', 'so', 'be', 'im', 'your', 'do', 'dont', 'love', 'like', 'just', 'know', 'got', 'get']);
  const words = lyricWords(line);
  const uniq = new Set(words);
  let s = 0;
  for (const w of uniq) if (!COMMON.has(w)) s += Math.min(8, w.length) / 4;
  return s + Math.min(words.length, 10) * 0.15;
}

/**
 * Different sets of heard lines to search with, best first: the most distinctive lines, the hook
 * (most repeated line) with the opening lines, then lines from the middle. A retry uses the next
 * set, so a misheard first snippet does not sink the search.
 */
export function pickSearchSnippets(transcript: string, sets = 3, perSet = 4): string[][] {
  const lines = heardLines(transcript).filter((l) => lyricWords(l).length >= 3);
  if (lines.length === 0) return [];
  const counts = lineCounts(transcript);
  const byDistinct = [...lines].sort((a, b) => distinctiveness(b) - distinctiveness(a));
  const hook = [...counts.values()].filter((e) => lyricWords(e.line).length >= 3).sort((a, b) => b.n - a.n || a.first - b.first)[0]?.line;
  const mid = Math.floor(lines.length / 2);
  const candidates: string[][] = [
    byDistinct.slice(0, perSet),
    [...(hook ? [hook] : []), ...lines.slice(0, perSet)],
    lines.slice(Math.max(0, mid - Math.floor(perSet / 2)), mid + Math.ceil(perSet / 2)),
    byDistinct.slice(perSet, perSet * 2),
    lines.slice(-perSet),
  ];
  const out: string[][] = [];
  const seenSets = new Set<string>();
  for (const c of candidates) {
    const uniq: string[] = [];
    for (const l of c) if (!uniq.some((u) => normLine(u) === normLine(l))) uniq.push(l);
    const set = uniq.slice(0, perSet);
    if (set.length === 0) continue;
    const key = set.map(normLine).sort().join('|');
    if (seenSets.has(key)) continue;
    seenSets.add(key);
    out.push(set);
    if (out.length >= sets) break;
  }
  return out;
}

/** The most repeated sung line (the hook), shortened: a fair name for a song nobody could find. */
export function hookTitle(transcript: string): string {
  const best = [...lineCounts(transcript).values()].sort((a, b) => b.n - a.n || a.first - b.first)[0];
  if (!best) return '';
  const words = best.line.replace(/[.,!?;:"“”]+$/g, '').split(/\s+/).filter(Boolean);
  const short = words.slice(0, 8).join(' ');
  return short.charAt(0).toUpperCase() + short.slice(1);
}

/* -------------------------------- Grounded web lyric check -------------------------------- */

function firstJsonObject(text: string): Record<string, unknown> | null {
  const s = String(text || '').replace(/```(?:json)?/gi, '');
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const j = JSON.parse(s.slice(start, end + 1));
    return j && typeof j === 'object' && !Array.isArray(j) ? (j as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const PLACEHOLDER_RE = /^(?:unknown|unconfirmed|unidentified|n\/?a|none|not found|untitled(?: track)?|unknown (?:artist|song)|null)$/i;

/**
 * Parse the grounded lyric check reply:
 * {"title","artist","lines":[{"heard","published"}]} (Google Search grounding cannot use a response
 * schema, so the model writes JSON text). Placeholders ("unknown") count as nothing.
 */
export function parseWebLyricCheck(text: string, meta?: GroundingLike | null): WebLyricCheck {
  const j = firstJsonObject(text) || {};
  const title = String(j.title || '').trim().slice(0, 160);
  const artist = String(j.artist || '').trim().slice(0, 160);
  const pairs: LinePair[] = [];
  const list = Array.isArray(j.lines) ? j.lines : [];
  for (const item of list.slice(0, 120)) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const heard = String(r.heard || '').trim();
    const published = r.published === null ? '' : String(r.published || '').trim();
    if (heard) pairs.push({ heard: heard.slice(0, 300), published: PLACEHOLDER_RE.test(published) ? '' : published.slice(0, 300) });
  }
  return {
    title: PLACEHOLDER_RE.test(title) ? '' : title,
    artist: PLACEHOLDER_RE.test(artist) ? '' : artist,
    pairs,
    sources: groundingSourceUrls(meta || null),
  };
}

/** Share (0..1) of the words two lines agree on, in order, measured both ways (the smaller). */
export function lineAgreement(a: string, b: string): number {
  if (!normLine(a) || !normLine(b)) return 0;
  return Math.min(inOrderOverlap(a, b), inOrderOverlap(b, a));
}

export const LINE_MATCH_THRESHOLD = 0.5;

/**
 * Heard lines whose quoted published line really matches what was heard (≥ 50 % of words in
 * order both ways, at least 2 words) — distinct lines only, and only lines we actually heard (the
 * model cannot add its own "heard" lines).
 */
export function matchedLinePairs(check: Pick<WebLyricCheck, 'pairs'>, heard: string[]): LinePair[] {
  const heardKeys = new Map(heard.map((h) => [normLine(h), h] as const));
  const out: LinePair[] = [];
  const seenPublished = new Set<string>();
  const seenHeard = new Set<string>();
  for (const p of check.pairs) {
    if (!p.published) continue;
    let hk = normLine(p.heard);
    if (!heardKeys.has(hk)) {
      // the model may re-punctuate or slightly re-word the heard line: map it back to ours
      let best = '';
      let bestScore = 0;
      for (const k of heardKeys.keys()) {
        const sc = lineAgreement(k, hk);
        if (sc > bestScore) {
          bestScore = sc;
          best = k;
        }
      }
      if (bestScore < 0.8) continue;
      hk = best;
    }
    const pk = normLine(p.published);
    if (!pk || seenPublished.has(pk) || seenHeard.has(hk)) continue;
    const agree = lineAgreement(hk, pk);
    const shared = Math.round(agree * Math.min(hk.split(' ').length, pk.split(' ').length));
    if (agree < LINE_MATCH_THRESHOLD || shared < 2) continue;
    seenPublished.add(pk);
    seenHeard.add(hk);
    out.push({ heard: heardKeys.get(hk) || p.heard, published: p.published });
  }
  return out;
}

/** Distinct matching lines needed to call a song verified (2, or 3 when there is enough to check). */
export function linesNeededToVerify(heardCount: number): number {
  return heardCount >= 4 ? 3 : 2;
}

/* -------------------------------------- The decision -------------------------------------- */

export interface WebAttempt {
  check: WebLyricCheck;
  matches: LinePair[];
  /** How many heard lines this attempt asked about. */
  asked: number;
}

function displayName(title: string, artist: string): string {
  return `${artist ? `${artist} – ` : ''}${title}`;
}

/**
 * Decide what the song is. Order: LRCLIB-verified, web-verified (several distinct lines), likely
 * (one line, or the best web match), then the best unconfirmed guess (user > audio > file name),
 * then the heard hook. The title is never blank.
 */
export function decideSongIdentity(params: {
  transcript: string;
  lrclib?: Pick<VerifiedSong, 'title' | 'artist' | 'source' | 'overlap' | 'sourceUrls'> | null;
  web?: WebAttempt[];
  candidates?: SongIdCandidate[];
  fileName?: string;
  extraSources?: string[];
}): SongIdentity {
  const heard = heardLines(params.transcript);
  const heardLineCount = heard.length;
  const extra = params.extraSources || [];
  const uniq = (xs: string[]) => xs.filter((u, i) => u && xs.indexOf(u) === i).slice(0, 12);

  if (params.lrclib && params.lrclib.title) {
    const v = params.lrclib;
    return {
      title: v.title,
      artist: v.artist || '',
      confidence: 'verified',
      score: Math.max(0.85, Math.min(1, 0.7 + v.overlap * 0.3)),
      method: v.source === 'lyrics.ovh' ? 'lyrics.ovh' : 'lrclib',
      matchedLines: [],
      heardLineCount,
      sources: uniq([...(v.sourceUrls || []), ...extra]),
      note: `Verified: ${Math.round(v.overlap * 100)}% of the heard words match the published lyrics on ${v.source}.`,
    };
  }

  const web = (params.web || []).filter((w) => w.check.title);
  // Merge attempts that named the same song: evidence adds up across snippet sets.
  const bySong = new Map<string, { title: string; artist: string; matches: LinePair[]; sources: string[] }>();
  for (const w of web) {
    const key = `${normLine(w.check.title)}|${normLine(w.check.artist)}`;
    const e = bySong.get(key) || { title: w.check.title, artist: w.check.artist, matches: [], sources: [] };
    for (const m of w.matches) if (!e.matches.some((x) => normLine(x.heard) === normLine(m.heard))) e.matches.push(m);
    for (const s of w.check.sources) if (!e.sources.includes(s)) e.sources.push(s);
    bySong.set(key, e);
  }
  const ranked = [...bySong.values()].sort((a, b) => b.matches.length - a.matches.length || b.sources.length - a.sources.length);
  const best = ranked[0];
  const need = linesNeededToVerify(heardLineCount);
  if (best && best.matches.length >= need && best.sources.length > 0) {
    return {
      title: best.title,
      artist: best.artist,
      confidence: 'verified',
      score: Math.min(1, 0.75 + best.matches.length * 0.05),
      method: 'web-lyrics',
      matchedLines: best.matches,
      heardLineCount,
      sources: uniq([...best.sources, ...extra]),
      note: `Verified: ${best.matches.length} different sung lines match the published lyrics of ${displayName(best.title, best.artist)}.`,
    };
  }
  if (best && best.matches.length >= 1) {
    return {
      title: best.title,
      artist: best.artist,
      confidence: 'likely',
      score: 0.5 + Math.min(0.2, best.matches.length * 0.1),
      method: 'web-lyrics',
      matchedLines: best.matches,
      heardLineCount,
      sources: uniq([...best.sources, ...extra]),
      note: `Likely: ${best.matches.length} sung line${best.matches.length === 1 ? '' : 's'} match${best.matches.length === 1 ? 'es' : ''} the published lyrics (${need} needed to verify).`,
    };
  }

  // Nothing matched line by line: best guess, clearly low confidence.
  const rank: Record<string, number> = { user: 0, shazam: 0.5, genius: 1.5, 'grounded-audio': 1, 'grounded-lyrics': 2, audio: 3, filename: 4 };
  const guesses = (params.candidates || [])
    .filter((c) => c && c.title && c.title.trim() && !PLACEHOLDER_RE.test(c.title.trim()))
    .sort((a, b) => (rank[a.origin] ?? 5) - (rank[b.origin] ?? 5) || b.confidence - a.confidence);
  const fromWeb = best ? { title: best.title, artist: best.artist, sources: best.sources } : null;
  const g = guesses[0];
  if (g && (g.origin === 'user' || !fromWeb)) {
    const method: IdMethod = g.origin === 'user' ? 'user' : g.origin === 'filename' ? 'filename' : 'audio-guess';
    return {
      title: g.title.trim(),
      artist: PLACEHOLDER_RE.test(g.artist.trim()) ? '' : g.artist.trim(),
      confidence: 'low',
      score: Math.min(0.45, 0.15 + g.confidence * 0.3),
      method,
      matchedLines: [],
      heardLineCount,
      sources: uniq(extra),
      note:
        method === 'user'
          ? 'Not verified: no published lyrics matched what is sung — using the title you entered.'
          : method === 'filename'
            ? 'Low confidence: taken from the file name; no published lyrics matched what is sung.'
            : 'Low confidence: best guess from listening; no published lyrics matched what is sung.',
    };
  }
  if (fromWeb) {
    return {
      title: fromWeb.title,
      artist: fromWeb.artist,
      confidence: 'low',
      score: 0.3,
      method: 'audio-guess',
      matchedLines: [],
      heardLineCount,
      sources: uniq([...fromWeb.sources, ...extra]),
      note: 'Low confidence: the web search suggested this song, but none of its published lines matched what is sung.',
    };
  }
  const fileHint = parseSongHintFromFileName(params.fileName || '');
  if (fileHint.title) {
    return {
      title: fileHint.title,
      artist: fileHint.artist,
      confidence: 'low',
      score: 0.2,
      method: 'filename',
      matchedLines: [],
      heardLineCount,
      sources: uniq(extra),
      note: 'Low confidence: taken from the file name; no published lyrics matched what is sung.',
    };
  }
  const hook = hookTitle(params.transcript);
  if (hook) {
    return {
      title: hook,
      artist: '',
      confidence: 'low',
      score: 0.1,
      method: 'heard-hook',
      matchedLines: [],
      heardLineCount,
      sources: uniq(extra),
      note: 'Song not found online: named after its most repeated sung line. Enter the real title to search again.',
    };
  }
  return {
    title: 'Unknown song',
    artist: '',
    confidence: 'low',
    score: 0,
    method: 'none',
    matchedLines: [],
    heardLineCount,
    sources: uniq(extra),
    note: 'No sung words were heard, so the song could not be searched. Enter the title to search again.',
  };
}

/** One status line for the UI. */
export function describeIdentity(id: Pick<SongIdentity, 'title' | 'artist' | 'confidence'> | null | undefined): string {
  if (!id || !id.title) return 'Song not identified';
  const name = displayName(id.title, id.artist);
  if (id.confidence === 'verified') return `Verified: ${name}`;
  if (id.confidence === 'likely') return `Likely: ${name}`;
  return `Best guess (low confidence): ${name}`;
}

/* ---------------------------------- Official lyric words ---------------------------------- */

/** The published lines quoted for the heard lines (in sung order, repeats once). */
export function officialTextFromPairs(pairs: LinePair[], heard: string[]): string {
  const ok = matchedLinePairs({ pairs }, heard);
  return ok.map((p) => p.published).join('\n');
}

type Op = { kind: 'match' | 'sub'; h: number; o: number } | { kind: 'del'; h: number } | { kind: 'ins'; o: number };

/** Word alignment heard → official (edit distance, fuzzy-equal words cost nothing). */
export function alignWords(heard: string[], official: string[]): Op[] {
  const n = heard.length;
  const m = official.length;
  const hn = heard.map(normToken);
  const on = official.map(normToken);
  const D: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = 0; i <= n; i++) D[i][0] = i;
  for (let j = 0; j <= m; j++) D[0][j] = j;
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const eq = hn[i - 1] === on[j - 1] || (hn[i - 1] && on[j - 1] && fuzzyWordEqual(hn[i - 1], on[j - 1]));
      D[i][j] = Math.min(D[i - 1][j - 1] + (eq ? 0 : 1), D[i - 1][j] + 1, D[i][j - 1] + 1);
    }
  }
  const ops: Op[] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0) {
      const eq = hn[i - 1] === on[j - 1] || (hn[i - 1] && on[j - 1] && fuzzyWordEqual(hn[i - 1], on[j - 1]));
      if (D[i][j] === D[i - 1][j - 1] + (eq ? 0 : 1)) {
        ops.push({ kind: eq ? 'match' : 'sub', h: i - 1, o: j - 1 });
        i--;
        j--;
        continue;
      }
    }
    if (i > 0 && D[i][j] === D[i - 1][j] + 1) {
      ops.push({ kind: 'del', h: i - 1 });
      i--;
    } else {
      ops.push({ kind: 'ins', o: j - 1 });
      j--;
    }
  }
  return ops.reverse();
}

export interface TimedWord {
  text: string;
  start: number;
  end: number;
}

/**
 * Official words onto one sung line, keeping the audio's timing:
 *   - match / substitution: the official word takes the heard word's start/end;
 *   - extra heard word (a misheard split, "a mist" for "amidst"): its time joins the word before
 *     (or after, at the start of the line);
 *   - official word that was not heard: it shares the time of the word before (or after).
 */
export function correctTimedWords(heard: TimedWord[], officialTokens: string[]): TimedWord[] {
  if (heard.length === 0 || officialTokens.length === 0) return heard;
  const ops = alignWords(
    heard.map((w) => w.text),
    officialTokens
  );
  type Slot = { text: string; start: number; end: number; inserted: boolean };
  const out: Slot[] = [];
  let carryStart: number | null = null; // time of leading extra heard words, given to the next word
  const pendingIns: string[] = []; // official words before any timed word
  for (const op of ops) {
    if (op.kind === 'match' || op.kind === 'sub') {
      const w = heard[op.h];
      const start = carryStart !== null ? Math.min(carryStart, w.start) : w.start;
      carryStart = null;
      if (pendingIns.length) {
        // leading official words the transcript missed: split this word's span among them
        const span = Math.max(0, w.end - start);
        const parts = pendingIns.length + 1;
        pendingIns.forEach((t, k) => out.push({ text: t, start: start + (span * k) / parts, end: start + (span * (k + 1)) / parts, inserted: true }));
        out.push({ text: officialTokens[op.o], start: start + (span * pendingIns.length) / parts, end: w.end, inserted: false });
        pendingIns.length = 0;
      } else {
        out.push({ text: officialTokens[op.o], start, end: w.end, inserted: false });
      }
    } else if (op.kind === 'del') {
      const w = heard[op.h];
      const prev = out[out.length - 1];
      if (prev) prev.end = Math.max(prev.end, w.end);
      else carryStart = carryStart === null ? w.start : Math.min(carryStart, w.start);
    } else {
      const prev = out[out.length - 1];
      if (prev) {
        const mid = prev.start + (prev.end - prev.start) / 2;
        const end = prev.end;
        prev.end = mid;
        out.push({ text: officialTokens[op.o], start: mid, end, inserted: true });
      } else {
        pendingIns.push(officialTokens[op.o]);
      }
    }
  }
  if (pendingIns.length) {
    // nothing timed in the line matched (cannot happen for accepted lines): keep what was heard
    return heard;
  }
  return out.map((s) => ({ text: s.text, start: Number(s.start.toFixed(3)), end: Number(Math.max(s.start, s.end).toFixed(3)) }));
}

export interface TimedLineLike {
  text?: string;
  start?: number;
  end?: number;
  words?: Array<{ text?: string; start?: number; end?: number }>;
}

function officialLineList(officialText: string): string[] {
  return String(officialText || '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]\s*/, '').trim())
    .filter((l) => l && !/^\[[^\]]*\]$/.test(l) && normLine(l));
}

/**
 * Published lines often carry backing vocals in brackets, "(oh-oh)". Keep a bracketed part only
 * when most of its words were heard in this line — otherwise it is not shown (only what is sung).
 */
export function keepHeardBacking(officialLine: string, sung: string): string {
  const BR = /\(([^)]*)\)|\[([^\]]*)\]/g;
  if (!BR.test(officialLine)) return officialLine;
  // heard words left over once the main (unbracketed) part of the line is accounted for
  const left = new Map<string, number>();
  for (const w of lyricWords(sung)) left.set(w, (left.get(w) || 0) + 1);
  for (const w of lyricWords(officialLine.replace(BR, ' '))) if ((left.get(w) || 0) > 0) left.set(w, (left.get(w) || 0) - 1);
  return officialLine
    .replace(BR, (all, a: string | undefined, b: string | undefined) => {
      const ws = String(a ?? b ?? '')
        .split(/\s+/)
        .map(normToken)
        .filter(Boolean);
      if (ws.length === 0) return ' ';
      let hits = 0;
      for (const w of ws) {
        if ((left.get(w) || 0) > 0) {
          hits++;
          left.set(w, (left.get(w) || 0) - 1);
        }
      }
      return hits / ws.length >= 0.5 ? all : ' ';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

/** Best official line for a sung line (≥ 50 % agreement both ways, ≥ 2 shared words), or null. */
export function bestOfficialLine(sung: string, official: string[]): { line: string; agreement: number } | null {
  const sk = normLine(sung);
  if (!sk) return null;
  let best: { line: string; agreement: number } | null = null;
  for (const o of official) {
    const a = lineAgreement(sung, o);
    if (a > (best?.agreement ?? 0)) best = { line: o, agreement: a };
  }
  if (!best || best.agreement < LINE_MATCH_THRESHOLD) return null;
  const shared = Math.round(best.agreement * Math.min(sk.split(' ').length, normLine(best.line).split(' ').length));
  if (shared < 2 && sk.split(' ').length > 1) return null;
  return best;
}

/**
 * Correct every sung line's words with the official lyrics (see `correctTimedWords`). Lines with
 * no close official line keep the heard words; no line is added or removed; a line whose text
 * was blank but has timed words gets its text back from them.
 */
export function mergeOfficialIntoTimedLines<T extends TimedLineLike>(lines: T[], officialText: string): { lines: T[]; corrected: number; wordsChanged: number } {
  const official = officialLineList(officialText);
  let corrected = 0;
  let wordsChanged = 0;
  if (!Array.isArray(lines)) return { lines, corrected, wordsChanged };
  const out = lines.map((line) => {
    const words = Array.isArray(line.words)
      ? line.words
          .filter((w) => w && String(w.text || '').trim())
          .map((w) => ({ text: String(w.text).trim(), start: Number(w.start) || 0, end: Number(w.end) || Number(w.start) || 0 }))
      : null;
    let text = String(line.text || '').trim();
    if (!text && words && words.length) text = words.map((w) => w.text).join(' ');
    const base = text !== String(line.text || '').trim() ? ({ ...line, text } as T) : line;
    if (official.length === 0 || !text) return base;
    const found = bestOfficialLine(text, official);
    if (!found) return base;
    const hit = { ...found, line: keepHeardBacking(found.line, text) || found.line };
    const tokens = hit.line.split(/\s+/).filter(Boolean);
    if (normLine(hit.line) === normLine(text) && hit.line === text) return base;
    if (words && words.length) {
      const fixed = correctTimedWords(words, tokens);
      if (fixed === words) return base;
      const changed = fixed.length !== words.length || fixed.some((w, i) => w.text !== words[i].text);
      if (!changed) return base;
      corrected++;
      wordsChanged += alignWords(
        words.map((w) => w.text),
        tokens
      ).filter((o) => o.kind !== 'match').length;
      return { ...line, text: fixed.map((w) => w.text).join(' '), words: fixed } as T;
    }
    corrected++;
    wordsChanged += alignWords(text.split(/\s+/).filter(Boolean), tokens).filter((o) => o.kind !== 'match').length;
    return { ...line, text: hit.line } as T;
  });
  return { lines: out, corrected, wordsChanged };
}

/** The same correction on a plain transcript (one sung line per row; rows are never added). */
export function correctTranscriptWithOfficial(transcript: string, officialText: string): { text: string; replaced: number } {
  const official = officialLineList(officialText);
  if (official.length === 0) return { text: transcript, replaced: 0 };
  let replaced = 0;
  const rows = String(transcript || '')
    .split(/\r?\n/)
    .map((row) => {
      const t = row.trim();
      if (!t) return row;
      const found = bestOfficialLine(t, official);
      if (!found) return row;
      const line = keepHeardBacking(found.line, t) || found.line;
      if (line === t) return row;
      replaced++;
      return line;
    });
  return { text: rows.join('\n'), replaced };
}

/* ------------------------------------- Orchestration -------------------------------------- */

export type IdStage = 'recognizing' | 'listening' | 'searching' | 'verifying' | 'official-lyrics' | 'done';

export interface IdentifyDeps {
  /** LISTEN: transcript + suggestions (already ordered). */
  listen: () => Promise<{ transcript: string; candidates: SongIdCandidate[]; sources: string[] }>;
  /** SEARCH (database): LRCLIB / lyrics.ovh verification of the candidates (songVerify.verifyRealSong). */
  verifyDatabase: (transcript: string, candidates: SongIdCandidate[]) => Promise<VerifiedSong | null>;
  /** VERIFY (web): Google-Search-grounded lyric check of some heard lines, optional hint of the song. */
  webLyricCheck: (lines: string[], hint: { title: string; artist: string } | null) => Promise<WebLyricCheck | null>;
  /** Full official lyric text of a song from a database (LRCLIB/lyrics.ovh), when available. */
  officialFromDatabase?: (title: string, artist: string, transcript: string) => Promise<{ text: string; source: string } | null>;
  onStage?: (stage: IdStage, label: string) => void;
  /** Stop starting new web attempts after this time (ms since epoch). */
  deadline?: number;
  now?: () => number;
}

export interface IdentifyOutcome {
  identity: SongIdentity;
  transcript: string;
  /** Transcript with official words where a line matched (never adds lines). */
  correctedTranscript: string;
  official: { text: string; source: string; lineCount: number } | null;
  lrclibVerified: VerifiedSong | null;
  attempts: number;
}

/**
 * The whole agent: listen, search, verify with retries on different lyric snippets, decide (never
 * blank), then fetch the official words of a verified / likely song.
 */
export async function runSongIdentification(input: { fileName?: string; existingLyrics?: string; maxWebAttempts?: number }, deps: IdentifyDeps): Promise<IdentifyOutcome> {
  const now = deps.now || (() => Date.now());
  const stage = (s: IdStage, label: string) => deps.onStage?.(s, label);
  const timeLeft = () => (deps.deadline ? deps.deadline - now() : Infinity);

  stage('listening', 'Listening to the song and writing down the sung lines…');
  const heardRaw = await deps.listen().catch(() => ({ transcript: '', candidates: [] as SongIdCandidate[], sources: [] as string[] }));
  const userLyrics = String(input.existingLyrics || '').trim();
  // Lyrics already in the project are what is sung too: search with them when listening heard little.
  const transcript = heardRaw.transcript.trim() || userLyrics;
  const searchText = [transcript, userLyrics && userLyrics !== transcript ? userLyrics : ''].filter(Boolean).join('\n');
  const heard = heardLines(searchText);

  stage('searching', heard.length ? `Searching lyric databases and the web for “${heard[0].slice(0, 60)}”…` : 'Searching for the song…');
  const lrclib = heard.length || heardRaw.candidates.length ? await deps.verifyDatabase(searchText, heardRaw.candidates).catch(() => null) : null;

  const web: WebAttempt[] = [];
  let attempts = 0;
  if (!lrclib && heard.length > 0) {
    const sets = pickSearchSnippets(searchText, input.maxWebAttempts ?? 3);
    const hintCand = heardRaw.candidates.find((c) => c.origin !== 'filename') || null;
    for (let k = 0; k < sets.length; k++) {
      if (timeLeft() < 12_000) break;
      attempts++;
      stage('verifying', `Verifying against published lyrics (attempt ${k + 1} of ${sets.length})…`);
      // first attempt checks the best guess, later ones search the lines with no hint (a wrong
      // guess must not steer every retry)
      const check = await deps.webLyricCheck(sets[k], k === 0 && hintCand ? { title: hintCand.title, artist: hintCand.artist } : null).catch(() => null);
      if (!check) continue;
      const matches = matchedLinePairs(check, heard);
      web.push({ check, matches, asked: sets[k].length });
      const id = decideSongIdentity({ transcript: searchText, web, candidates: heardRaw.candidates, fileName: input.fileName });
      if (id.confidence === 'verified') break;
    }
  }

  const identity = decideSongIdentity({
    transcript: searchText,
    lrclib,
    web,
    candidates: heardRaw.candidates,
    fileName: input.fileName,
    extraSources: heardRaw.sources,
  });

  // Official words for every heard line (only for a song the lyrics actually matched).
  let official: IdentifyOutcome['official'] = null;
  if (lrclib && lrclib.plainLyrics) {
    official = { text: lrclib.plainLyrics, source: lrclib.source, lineCount: officialLineList(lrclib.plainLyrics).length };
  } else if (identity.confidence !== 'low' && identity.title) {
    stage('official-lyrics', `Getting the official lyrics of ${displayName(identity.title, identity.artist)}…`);
    const db = deps.officialFromDatabase ? await deps.officialFromDatabase(identity.title, identity.artist, searchText).catch(() => null) : null;
    if (db && db.text) {
      official = { text: db.text, source: db.source, lineCount: officialLineList(db.text).length };
    } else {
      const pairs: LinePair[] = [];
      for (const w of web) pairs.push(...w.check.pairs);
      const missing = heard.filter((h) => !pairs.some((p) => p.published && normLine(p.heard) === normLine(h)));
      for (let i = 0; i < missing.length && timeLeft() > 10_000; i += 40) {
        const check = await deps.webLyricCheck(missing.slice(i, i + 40), { title: identity.title, artist: identity.artist }).catch(() => null);
        if (check) pairs.push(...check.pairs);
      }
      const text = officialTextFromPairs(pairs, heard);
      if (text) official = { text, source: 'web', lineCount: officialLineList(text).length };
    }
  }

  const corrected = official ? correctTranscriptWithOfficial(transcript, official.text) : { text: transcript, replaced: 0 };
  stage('done', `${describeIdentity(identity)}${official ? ` · official lyrics from ${official.source}` : ''}`);
  return { identity, transcript, correctedTranscript: corrected.text, official, lrclibVerified: lrclib, attempts };
}

/** The project still has its default / empty song name (a low-confidence guess may fill it). */
export function isDefaultTitle(title: string | undefined | null): boolean {
  const t = String(title || '').trim();
  return !t || /^(?:untitled(?: track)?|unknown(?: song)?|new project|track\s*\d*)$/i.test(t);
}

/** The project still has its default / empty artist. */
export function isDefaultArtist(artist: string | undefined | null): boolean {
  const a = String(artist || '').trim();
  return !a || /^unknown(?: artist)?$/i.test(a);
}
