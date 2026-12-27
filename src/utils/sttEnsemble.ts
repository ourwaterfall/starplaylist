/**
 * Ensemble transcription (2026-12-26, the user: "timing and accuracy, all the words, no missing
 * words"): several free models hear the same window side by side and their word sequences are
 * merged ROVER-style (NIST ROVER: align every hypothesis into one word "confusion network", then
 * vote in each slot, weighted by how much each model is trusted).
 *
 *  - a word two models agree on wins over one that only one model heard;
 *  - a word only one model heard is kept when no model clearly heard silence there (no missing
 *    words), with a low confidence so the editor can flag it;
 *  - word times come from the models that give word timestamps (averaged over the voters);
 *    text-only models (Qwen3-ASR demo, SenseVoice, ...) vote on the words but never set a time.
 *
 * Pure: no DOM / Node APIs.
 */
import type { ModelTranscript, ModelWord } from './transcriptionModels.ts';
import { countSyllables } from './sttLadder.ts';

export interface EnsembleMember {
  id: string;
  /** Trust for word text voting (1 = a good Whisper). */
  weight: number;
  /** Timing trust (defaults to `weight`; acoustic ASR models > free-form LLM JSON). */
  timeWeight?: number;
  /** Its word times are real (false: text-only model, times are made up). */
  timed: boolean;
  transcript: ModelTranscript;
}

export interface EnsembleWord extends ModelWord {
  /** Share of the voting weight behind this word (0..1). */
  confidence: number;
  /** Models that heard this word. */
  by: string[];
  /** True when only one of several models heard it (shown as "check this word"). */
  low: boolean;
}

export interface EnsembleResult {
  transcript: Omit<ModelTranscript, 'words'> & { words: EnsembleWord[] };
  /** Words each model contributed to the result. */
  contributions: Record<string, number>;
  /** Models that took part (had at least one word). */
  members: string[];
  lowConfidence: number;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

const CANON: Record<string, string> = { cause: 'because', cuz: 'because', coz: 'because', bout: 'about', em: 'them', ya: 'you', yall: 'you all', till: 'until', til: 'until', ok: 'okay', gonna: 'going to', wanna: 'want to', gotta: 'got to' };

/** Token for comparing words: lower case, letters / digits only, a few sung spellings folded. */
export function normWord(w: string): string {
  const t = String(w || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’`]/g, "'")
    .replace(/in'$/, 'ing')
    .replace(/^'+|'+$/g, '')
    .replace(/[^\p{L}\p{N}]/gu, '');
  return CANON[t] || t;
}

function lev(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < best) best = cur[j];
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** Same word, allowing a letter or two of spelling difference on longer words. */
export function wordsMatch(a: string, b: string): boolean {
  const x = normWord(a);
  const y = normWord(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const n = Math.min(x.length, y.length);
  if (n >= 7) return lev(x, y, 2) <= 2;
  if (n >= 5) return lev(x, y, 1) <= 1;
  return false;
}

interface TimeVote {
  id: string;
  start: number;
  end: number;
  w: number;
}

interface Cand {
  norm: string;
  surface: string;
  surfaceWeight: number;
  weight: number;
  by: Set<string>;
  times: TimeVote[];
}

interface Slot {
  cands: Cand[];
  /** Weight of the members that had nothing here. */
  nullWeight: number;
}

const best = (s: Slot): Cand => s.cands.reduce((a, b) => (b.weight > a.weight ? b : a));

function weightedMedian(xs: ReadonlyArray<{ v: number; w: number }>): number {
  const s = xs.slice().sort((a, b) => a.v - b.v);
  const total = s.reduce((a, x) => a + x.w, 0);
  let acc = 0;
  for (const x of s) {
    acc += x.w;
    if (acc >= total / 2 - 1e-9) return x.v;
  }
  return s[s.length - 1].v;
}

function addVote(slot: Slot, w: ModelWord, m: EnsembleMember): void {
  const norm = normWord(w.text);
  let c = slot.cands.find((x) => x.norm === norm) || slot.cands.find((x) => wordsMatch(x.norm, norm));
  if (!c) {
    c = { norm, surface: w.text, surfaceWeight: 0, weight: 0, by: new Set(), times: [] };
    slot.cands.push(c);
  }
  c.weight += m.weight;
  c.by.add(m.id);
  if (m.weight > c.surfaceWeight) {
    c.surface = w.text;
    c.surfaceWeight = m.weight;
  }
  const tw = m.timeWeight ?? m.weight;
  if (m.timed && tw > 0 && Number.isFinite(w.start) && Number.isFinite(w.end)) c.times.push({ id: m.id, start: w.start, end: w.end, w: tw });
}

/**
 * Aligns a member's words to the network's current best words (edit-distance DP, with time
 * penalties when both sides are timed so repeated chorus words align to the right repeat and
 * unrelated words seconds apart are never forced into the same slot).
 */
function alignToNetwork(slots: Slot[], words: ModelWord[], timed: boolean): Array<[number, number]> {
  const n = slots.length;
  const m = words.length;
  const ref = slots.map((s) => {
    const b = best(s);
    const t = b.times.length ? weightedMedian(b.times.map((x) => ({ v: x.start, w: x.w }))) : NaN;
    return { norm: b.norm, t };
  });
  const cost = (i: number, j: number) => {
    const match = wordsMatch(ref[i].norm, words[j].text);
    let c = match ? 0 : 1;
    if (timed && Number.isFinite(ref[i].t)) {
      const dt = Math.abs(ref[i].t - words[j].start);
      if (match && dt > 3) c += Math.min(1.8, 0.8 + (dt - 3) * 0.25); // same word, far away: probably another repeat
      else if (!match && dt < 0.4) c -= 0.15; // a different word at the same moment: a substitution
      else if (!match && dt > 2) c += Math.min(1.5, (dt - 2) * 0.4); // unrelated words seconds apart: keep separate
    }
    return c;
  };
  const D: Float64Array[] = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const B: Uint8Array[] = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1));
  for (let i = 1; i <= n; i++) {
    D[i][0] = i;
    B[i][0] = 1;
  }
  for (let j = 1; j <= m; j++) {
    D[0][j] = j;
    B[0][j] = 2;
  }
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const sub = D[i - 1][j - 1] + cost(i - 1, j - 1);
      const del = D[i - 1][j] + 1; // slot without this member's word
      const ins = D[i][j - 1] + 1; // member word without a slot
      if (sub <= del && sub <= ins) {
        D[i][j] = sub;
        B[i][j] = 0;
      } else if (del <= ins) {
        D[i][j] = del;
        B[i][j] = 1;
      } else {
        D[i][j] = ins;
        B[i][j] = 2;
      }
    }
  }
  const pairs: Array<[number, number]> = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const b = B[i][j];
    if (i > 0 && j > 0 && b === 0) pairs.push([--i, --j]);
    else if (i > 0 && (j === 0 || b === 1)) pairs.push([--i, -1]);
    else pairs.push([-1, --j]);
  }
  return pairs.reverse();
}

/** Pivot (first into the network): a timed, trusted model that heard the most. */
function pivotScore(m: EnsembleMember): number {
  const tw = m.timed ? Math.max(m.weight, m.timeWeight ?? m.weight) : m.weight * 0.45;
  return tw * Math.sqrt(Math.max(1, m.transcript.words.length));
}

/**
 * Measure systematic per-member timing bias (e.g. Gemini lead/lag or MP3 encoder priming delay)
 * against models trusted at least as much for timing. A strong model is never shifted by a weak one.
 */
function estimateMemberTimingBias(picked: ReadonlyArray<{ c: Cand }>, members: ReadonlyArray<EnsembleMember>): Map<string, number> {
  const bias = new Map<string, number>();
  const timed = members.filter((m) => m.timed && (m.timeWeight ?? m.weight) > 0);
  if (timed.length < 2) return bias;
  const twOf = new Map(timed.map((m) => [m.id, m.timeWeight ?? m.weight]));
  for (const m of timed) {
    const mw = twOf.get(m.id)!;
    const peers = timed.filter((o) => o.id !== m.id && twOf.get(o.id)! >= mw);
    if (!peers.length || (peers.length === 1 && twOf.get(peers[0].id)! <= mw)) continue;
    const peerIds = new Set(peers.map((p) => p.id));
    const diffs: number[] = [];
    for (const { c } of picked) {
      const mine = c.times.find((t) => t.id === m.id);
      if (!mine) continue;
      const others = c.times.filter((t) => peerIds.has(t.id));
      if (!others.length) continue;
      const refStart = weightedMedian(others.map((t) => ({ v: t.start, w: t.w })));
      const d = mine.start - refStart;
      if (Math.abs(d) <= 2.0) diffs.push(d);
    }
    if (diffs.length >= 4) {
      diffs.sort((a, b) => a - b);
      const med = diffs[Math.floor(diffs.length / 2)];
      if (Math.abs(med) >= 0.05 && Math.abs(med) <= 1.5) bias.set(m.id, med);
    }
  }
  return bias;
}

/**
 * Merges the members' words for one window (window-relative times). `minShare` is the vote share
 * below which a word counts as low-confidence. Members with no words are ignored; one member is
 * returned as it is (with confidence 1 for every word it timed).
 */
export function mergeTranscripts(members: ReadonlyArray<EnsembleMember>, opts: { minShare?: number; durationSec?: number } = {}): EnsembleResult {
  const minShare = opts.minShare ?? 0.5;
  const live = members.filter((m) => m.transcript.words.some((w) => normWord(w.text)));
  const contributions: Record<string, number> = {};
  if (!live.length) return { transcript: { model: 'ensemble', text: '', words: [], segments: [] }, contributions, members: [], lowConfidence: 0 };
  const ordered = live.slice().sort((a, b) => pivotScore(b) - pivotScore(a));
  const totalWeight = ordered.reduce((a, m) => a + m.weight, 0);
  const slots: Slot[] = [];
  let seenWeight = 0;
  for (const m of ordered) {
    const words = m.transcript.words.filter((w) => normWord(w.text));
    if (!slots.length) {
      for (const w of words) {
        const s: Slot = { cands: [], nullWeight: 0 };
        addVote(s, w, m);
        slots.push(s);
      }
    } else {
      const pairs = alignToNetwork(slots, words, m.timed);
      const out: Slot[] = [];
      for (const [si, wi] of pairs) {
        if (si >= 0 && wi >= 0) {
          addVote(slots[si], words[wi], m);
          out.push(slots[si]);
        } else if (si >= 0) {
          slots[si].nullWeight += m.weight;
          out.push(slots[si]);
        } else {
          const s: Slot = { cands: [], nullWeight: seenWeight };
          addVote(s, words[wi], m);
          out.push(s);
        }
      }
      slots.splice(0, slots.length, ...out);
    }
    seenWeight += m.weight;
  }

  // vote
  const picked: Array<{ c: Cand; share: number }> = [];
  for (const s of slots) {
    const c = best(s);
    const share = c.weight / totalWeight;
    // no missing words: a word stays unless clearly more weight heard nothing there
    if (c.weight < s.nullWeight * 0.8 && c.by.size < 2) continue;
    picked.push({ c, share });
  }

  // times: remove systematic per-member bias, reject outliers (> 0.35 s from weighted median),
  // and fuse inliers; untimed words are placed between their neighbours
  const bias = estimateMemberTimingBias(picked, ordered);
  const words: EnsembleWord[] = picked.map(({ c, share }) => {
    let start = NaN;
    let end = NaN;
    if (c.times.length) {
      const adj = c.times.map((t) => {
        const b = bias.get(t.id) || 0;
        return { start: Math.max(0, t.start - b), end: Math.max(0.04, t.end - b), w: t.w };
      });
      const med = weightedMedian(adj.map((x) => ({ v: x.start, w: x.w })));
      const inliers = adj.filter((x) => Math.abs(x.start - med) <= 0.35);
      const use = inliers.length ? inliers : adj;
      const tw = use.reduce((a, x) => a + x.w, 0);
      start = tw ? use.reduce((a, x) => a + x.start * x.w, 0) / tw : med;
      end = weightedMedian(use.map((x) => ({ v: Math.max(x.end, x.start + 0.04), w: x.w })));
    }
    return { text: c.surface, start, end, confidence: round3(Math.min(1, share)), by: [...c.by], low: (live.length > 1 && c.by.size < 2) || share < minShare * 0.5 };
  });
  fillUntimed(words, opts.durationSec);
  // Enforce monotonic non-overlapping times by trimming a long previous end rather than pushing the
  // next word's start forward.
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    let s = Math.max(0, w.start);
    if (i > 0) {
      const prev = words[i - 1];
      const minNext = round3(prev.start + 0.04);
      if (s < minNext) s = minNext;
      if (prev.end > s) prev.end = round3(Math.max(minNext, s));
      if (s < prev.end) s = prev.end;
    }
    w.start = round3(s);
    w.end = round3(Math.max(w.start + 0.04, w.end));
  }
  for (const w of words) for (const id of w.by) contributions[id] = (contributions[id] || 0) + 1;
  const lowConfidence = words.filter((w) => w.low).length;
  const segments = live.find((m) => m.timed && m.transcript.segments.length)?.transcript.segments || [];
  return {
    transcript: { model: 'ensemble', text: words.map((w) => w.text).join(' '), words, segments, language: ordered.find((m) => m.transcript.language)?.transcript.language },
    contributions,
    members: ordered.map((m) => m.id),
    lowConfidence,
  };
}

/** Untimed runs get syllable-weighted times between the timed words around them. */
function fillUntimed(words: EnsembleWord[], durationSec?: number): void {
  let i = 0;
  while (i < words.length) {
    if (Number.isFinite(words[i].start)) {
      i++;
      continue;
    }
    let j = i;
    while (j < words.length && !Number.isFinite(words[j].start)) j++;
    const left = i > 0 ? words[i - 1].end : 0;
    const rightRaw = j < words.length ? words[j].start : durationSec && durationSec > left ? durationSec : left + 0.45 * (j - i);
    const right = Math.max(left + 0.12 * (j - i), rightRaw);
    const weights = words.slice(i, j).map((w) => countSyllables(w.text) + 0.35);
    const total = weights.reduce((a, b) => a + b, 0);
    let t = left;
    for (let k = i; k < j; k++) {
      const d = ((right - left) * weights[k - i]) / total;
      words[k].start = t;
      words[k].end = t + d;
      t += d;
    }
    i = j;
  }
}

/** "Gemini + Whisper turbo + Qwen3-ASR" style badge text from the contributions. */
export function ensembleBadge(contributions: Record<string, number>, labelOf: (id: string) => string, max = 3): string {
  const ids = Object.entries(contributions)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => labelOf(id));
  if (!ids.length) return '';
  return ids.length > max ? `${ids.slice(0, max).join(' + ')} +${ids.length - max}` : ids.join(' + ');
}
