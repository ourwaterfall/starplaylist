/**
 * Word chunks for the "While typing" word finisher: a word is revealed in 1-5 readable pieces
 * ("per-" -> "perfect-" -> "perfection"), never letter by letter.
 *
 * The word is cut at syllable / morpheme boundaries:
 *  1. common endings are split off first ("perfect|ion", "noth|ing", "want|ed", "love|ly"),
 *  2. the rest is split between vowel groups: one consonant (or a digraph such as th / ch / ck)
 *     stays with the syllable before it and the rest starts the next one when it can start a word
 *     ("per|fect", "ex|tra", "lit|tle"), a single consonant starts the next syllable ("ba|by"),
 *  3. tiny pieces (one letter) are merged into a neighbour,
 *  4. the number of steps is the English syllable estimate (syncCore.estimateSyllables), capped by
 *     the word's length (wordStepCap: up to 3 letters 1 step, 4-5 letters 2, 6-7 letters 3, 8-9
 *     letters 4, longer 5) and never more than 5 ("ex-" -> "extra-" -> "extraor-" -> "extraordi-" ->
 *     "extraordinary"); when there are more pieces than steps they are merged evenly by syllables.
 *  Vowels that are sung apart (hiatus: "extra|ordinary", "pi|ano", "vid|e|o", "cre|ate") are split.
 *
 * Pure and deterministic. Every chunk is a prefix of the original text (case and punctuation kept);
 * the last chunk is always the whole word.
 */
import { estimateSyllables } from './syncCore';

export const MAX_WORD_CHUNKS = 5;

/** Most steps a word of `letters` letters is revealed in (short words come in whole). */
export function wordStepCap(letters: number): number {
  if (letters <= 3) return 1;
  if (letters <= 5) return 2;
  if (letters <= 7) return 3;
  if (letters <= 9) return 4;
  return MAX_WORD_CHUNKS;
}

/**
 * Two vowels side by side that are sung as two syllables (hiatus). `w` is the lower-case stem, `i`
 * the index of the first vowel. Conservative: common digraphs (ea, ee, oa, ou, ai, ie ...) stay one.
 */
function hiatus(w: string, i: number): boolean {
  const a = w[i];
  const b = w[i + 1];
  if (!b) return false;
  const pair = a + b;
  const prev = w[i - 1] ?? '';
  const last = i + 1 === w.length - 1;
  switch (pair) {
    case 'ao':
    case 'eo':
    case 'iu':
    case 'uo':
      return true;
    case 'ia':
    case 'io':
      // "pi|ano", "vi|olin", "di|amond"; not the -cial / -tion / -sion endings (handled as suffixes) or "-ian" after c/t/s
      return !/[cst]/.test(prev) || i === 1;
    case 'ua':
      return !/[qg]/.test(prev);
    case 'ue':
      // "cru|el", "flu|ent"; not "blue", "queen", "guess"
      return !last && !/[qg]/.test(prev) && /[lnt]/.test(w[i + 2] ?? '');
    case 'oe':
      return !last && w[i + 2] !== 's' && /[mtl]/.test(w[i + 2] ?? '');
    case 'ie':
      // "qui|et", "di|et", "sci|ence"
      return w[i + 2] === 't' || w.slice(i + 2, i + 4) === 'nc';
    case 'ea':
      // "cre|ate", "re|al-"; not "each", "beautiful", "great"
      return w.slice(i + 2, i + 4) === 'te' && i <= 3;
    default:
      return false;
  }
}

const VOWEL = /[aeiouyàáâãäåæèéêëìíîïòóôõöøùúûüýÿ\u0100-\u024f]/;
const LETTER = /[\p{L}\p{N}]/u;
/** Consonant pairs that are one sound and are never split. */
const DIGRAPHS = new Set(['th', 'ch', 'sh', 'ph', 'wh', 'ck', 'gh', 'qu']);
/** Consonant groups a syllable can start with. */
const ONSETS = new Set([
  'bl', 'br', 'cl', 'cr', 'dr', 'fl', 'fr', 'gl', 'gr', 'pl', 'pr', 'sc', 'sk', 'sl', 'sm', 'sn', 'sp',
  'st', 'sw', 'tr', 'tw', 'th', 'ch', 'sh', 'ph', 'wh', 'wr', 'kn', 'qu', 'str', 'spr', 'scr', 'spl',
  'thr', 'shr', 'squ', 'dw',
]);
/** Endings split off before syllabifying, longest first; `min` = shortest stem kept. */
const SUFFIXES: Array<{ s: string; min: number; ok?: (stem: string) => boolean }> = [
  { s: 'ness', min: 3 },
  { s: 'ment', min: 3 },
  { s: 'less', min: 3 },
  { s: 'ful', min: 3 },
  { s: 'able', min: 3 },
  { s: 'ible', min: 3 },
  { s: 'ing', min: 2 },
  // -ion after c / p / s / x / ss ("perfect|ion", "quest|ion"), -tion otherwise ("na|tion")
  { s: 'ion', min: 3, ok: (st) => /(c|p|s|x)t$/.test(st) || /ss$/.test(st) },
  { s: 'tion', min: 2 },
  { s: 'sion', min: 2 },
  { s: 'ous', min: 3 },
  { s: 'ly', min: 3 },
  // -ed is only its own syllable after t / d ("want|ed", "need|ed"; "loved" stays whole)
  { s: 'ed', min: 3, ok: (st) => /[td]$/.test(st) },
];

/** Second halves of compound words ("every|thing", "some|body", "mid|night"); the head needs 3+ letters. */
const COMPOUND_TAILS = ['body', 'where', 'ever', 'time', 'times', 'day', 'days', 'night', 'nights', 'light', 'self', 'way', 'fly', 'heart', 'beat', 'more'];
/** "-thing" / "-one" only after these heads ("every|thing", "some|one"; not "brea|thing", "postp|one"). */
const PRONOUN_HEADS = new Set(['every', 'some', 'any']);
/** Digraphs that close the syllable before them ("noth|ing", "moth|er"); the others start the next. */
const CLOSING_DIGRAPHS = new Set(['th', 'ch', 'sh', 'ck', 'gh']);

function hasVowel(s: string): boolean {
  for (const c of s) if (VOWEL.test(c)) return true;
  return false;
}

/** Splits a letters-only, lower-case run into consonant "units" (digraphs kept together). */
function units(cluster: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < cluster.length; i++) {
    const pair = cluster.slice(i, i + 2);
    if (pair.length === 2 && DIGRAPHS.has(pair)) {
      out.push(pair);
      i++;
    } else out.push(cluster[i]);
  }
  return out;
}

/** Syllable piece lengths of a lower-case letters-only stem (no suffix logic). */
function syllabifyStem(w: string): number[] {
  // nuclei: vowel groups; a leading y is a consonant, "qu" keeps its u, a final silent e is dropped
  const isV = (i: number) => {
    const c = w[i];
    if (!VOWEL.test(c)) return false;
    if (c === 'y' && (i === 0 || (i + 1 < w.length && /[aeiou]/.test(w[i + 1])))) return false;
    if (c === 'u' && i > 0 && w[i - 1] === 'q') return false;
    return true;
  };
  const nuclei: Array<[number, number]> = [];
  for (let i = 0; i < w.length; i++) {
    if (!isV(i)) continue;
    let j = i;
    while (j + 1 < w.length && isV(j + 1) && !hiatus(w, j)) j++;
    nuclei.push([i, j]);
    i = j;
  }
  // silent final e ("smile", "lone"), but "-le" after a consonant is a syllable ("lit|tle")
  if (nuclei.length > 1) {
    const [a, b] = nuclei[nuclei.length - 1];
    if (a === b && a === w.length - 1 && w[a] === 'e' && !/[^aeiouy]le$/.test(w)) nuclei.pop();
    else if (b === w.length - 2 && w.slice(a) === 'es' && a === b) nuclei.pop();
  }
  if (nuclei.length <= 1) return [w.length];
  const cuts: number[] = [];
  for (let k = 0; k < nuclei.length - 1; k++) {
    const from = nuclei[k][1] + 1;
    const to = nuclei[k + 1][0];
    const cl = w.slice(from, to);
    if (!cl) {
      cuts.push(from); // vowel-vowel hiatus is rare in a group split; cut between them
      continue;
    }
    const u = units(cl);
    let left: number;
    if (k === nuclei.length - 2 && /[^aeiouy]le$/.test(w) && to === w.length - 1) {
      // "-le" takes the consonant before it ("lit|tle", "bot|tle", "mid|dle", "ta|ble")
      cuts.push(to - 2);
      continue;
    }
    if (u.length === 1) {
      // th / ch / ck ... , x and r stay with the syllable before ("noth|ing", "ex|it", "for|ev|er");
      // any other single consonant starts the next one ("ba|by", "re|mem|ber")
      left = CLOSING_DIGRAPHS.has(u[0]) || u[0] === 'x' || u[0] === 'r' ? 1 : 0;
    } else {
      // keep one unit on the left, then more until what is left can start a syllable
      left = 1;
      while (left < u.length - 1 && !ONSETS.has(u.slice(left).join('')) && u.slice(left).length > 1) left++;
    }
    cuts.push(from + u.slice(0, left).join('').length);
  }
  const pieces: number[] = [];
  let prev = 0;
  for (const c of cuts) {
    if (c > prev && c < w.length) {
      pieces.push(c - prev);
      prev = c;
    }
  }
  pieces.push(w.length - prev);
  return mergeTiny(pieces);
}

/** Piece lengths of a lower-case letters-only word: endings split off, then syllables. */
function pieceLengths(w: string): number[] {
  for (const tl of ['thing', 'one']) {
    const head = w.slice(0, w.length - tl.length);
    if (w.endsWith(tl) && PRONOUN_HEADS.has(head)) return [...pieceLengths(head), tl.length];
  }
  for (const tl of COMPOUND_TAILS) {
    const head = w.slice(0, w.length - tl.length);
    if (w.endsWith(tl) && head.length >= 3 && hasVowel(head)) return [...pieceLengths(head), tl.length];
  }
  const tail: number[] = [];
  let stem = w;
  for (let guard = 0; guard < 3; guard++) {
    const hit = SUFFIXES.find(
      (x) => stem.endsWith(x.s) && stem.length - x.s.length >= x.min && hasVowel(stem.slice(0, stem.length - x.s.length)) && (!x.ok || x.ok(stem.slice(0, stem.length - x.s.length)))
    );
    if (!hit) break;
    tail.unshift(hit.s.length);
    stem = stem.slice(0, stem.length - hit.s.length);
  }
  return [...syllabifyStem(stem), ...tail];
}

/** Merges pieces shorter than 2 letters into a neighbour (the last into the one before, others into the next). */
function mergeTiny(p: number[]): number[] {
  const out = p.slice();
  for (let i = 0; i < out.length && out.length > 1; ) {
    if (out[i] >= 2) {
      i++;
      continue;
    }
    if (i < out.length - 1) {
      out[i + 1] += out[i];
      out.splice(i, 1);
    } else {
      out[i - 1] += out[i];
      out.splice(i, 1);
    }
  }
  return out;
}

/** Groups `n` pieces into `k` runs as evenly as possible (by piece count), returning run sizes. */
function groupEvenly(n: number, k: number): number[] {
  const sizes: number[] = [];
  let prev = 0;
  for (let i = 1; i <= k; i++) {
    const b = Math.round((n * i) / k);
    sizes.push(b - prev);
    prev = b;
  }
  return sizes.filter((s) => s > 0);
}

export interface WordChunk {
  /** Prefix of the original word shown at this step (no mark; the last one is the whole word). */
  text: string;
  /** Share of the word's sung time (syllables in this step, summing to 1). */
  share: number;
}

const CACHE = new Map<string, WordChunk[]>();

/**
 * The steps a word is revealed in. One-syllable and short words: one step (the whole word).
 * Hyphenated words split at their hyphens first ("be-beez" -> "be", "be-beez").
 */
export function wordChunks(text: string): WordChunk[] {
  const hit = CACHE.get(text);
  if (hit) return hit;
  const res = computeChunks(text);
  if (CACHE.size > 4000) CACHE.clear();
  CACHE.set(text, res);
  return res;
}

function computeChunks(text: string): WordChunk[] {
  const whole = [{ text, share: 1 }];
  const chars = Array.from(text);
  const letterIdx: number[] = [];
  chars.forEach((c, i) => {
    if (LETTER.test(c)) letterIdx.push(i);
  });
  if (letterIdx.length < 3) return whole;
  const steps = Math.max(1, Math.min(MAX_WORD_CHUNKS, wordStepCap(letterIdx.length), estimateSyllables(text)));
  if (steps <= 1) return whole;

  // letter runs separated by hyphens / apostrophes inside the word; contractions ("can't") stay one run
  const lowerLetters = letterIdx.map((i) => chars[i].toLowerCase()).join('');
  if (/^[0-9]+$/.test(lowerLetters)) return whole;
  const runs: number[] = []; // run lengths in letters
  let run = 0;
  for (let k = 0; k < letterIdx.length; k++) {
    run++;
    const next = letterIdx[k + 1];
    if (next !== undefined && chars.slice(letterIdx[k] + 1, next).some((c) => c === '-' || c === '–')) {
      runs.push(run);
      run = 0;
    }
  }
  runs.push(run);
  // piece lengths in letters across the whole word
  // letters after the word's last apostrophe ("somebody's", "you'll", "can't") ride on the last piece
  let apoTail = 0;
  const lastApo = Math.max(chars.lastIndexOf("'"), chars.lastIndexOf('’'));
  if (lastApo > letterIdx[0]) {
    apoTail = letterIdx.filter((i) => i > lastApo).length;
    if (apoTail > 3 || apoTail >= runs[runs.length - 1]) apoTail = 0;
  }
  let pieces: number[] = [];
  let off = 0;
  runs.forEach((r, ri) => {
    const tail = ri === runs.length - 1 ? apoTail : 0;
    const part = lowerLetters.slice(off, off + r - tail);
    off += r;
    const ps = /^[a-z\u00c0-\u024f]+$/.test(part) ? pieceLengths(part) : [part.length];
    ps[ps.length - 1] += tail;
    pieces.push(...mergeTiny(ps));
  });
  pieces = mergeTiny(pieces);
  if (pieces.length <= 1) return whole;

  const k = Math.min(steps, pieces.length);
  const sizes = groupEvenly(pieces.length, k);
  const chunks: WordChunk[] = [];
  let pi = 0;
  let letters = 0;
  for (const s of sizes) {
    for (let j = 0; j < s; j++) letters += pieces[pi++];
    const lastLetter = letterIdx[letters - 1];
    let end = lastLetter + 1;
    // trailing punctuation belongs to the finished word only; inner apostrophes ride along
    if (letters === letterIdx.length) end = chars.length;
    let shown = chars.slice(0, end).join('');
    if (letters < letterIdx.length) shown = shown.replace(/[-–'’]+$/, '');
    chunks.push({ text: shown, share: s / pieces.length });
  }
  return chunks.length ? chunks : whole;
}
