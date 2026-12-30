/**
 * Clean lyrics (2026-12-24, the user: "please fix the lyrics it has like [ or ] or ( or ) I don't
 * want those I want everything to be clean").
 *
 * No bracket character - [ ] ( ) { } (and the full-width / angle forms) - and no music note ever
 * reaches the shown lyrics, the video export or a text export. Every place lyrics enter the app
 * (Find song + sync, AI sync / Improve / Add missing words, the import, loading a saved project)
 * and every place they leave it (the renderer, SRT / VTT / LRC / TXT) runs them through here.
 *
 * The rule, per bracketed group (a group can span several words: "(oh", "yeah)"):
 *  1. Not lyrics -> the whole group is dropped: tags and annotations ("[Music]", "(instrumental)",
 *     "♪", "(applause)"), section headers ("[Chorus]", "[Verse 2]", "(Pre-Chorus)"), labels
 *     ("[Verse 1: Drake]", anything with a colon), credits ("(feat. X)"), repeat marks ("(x2)"),
 *     stage directions ("(spoken)", "(whispering)", "(laughs)"), and empty / symbol-only groups
 *     ("[?]", "()").
 *  2. Square brackets in untimed text (published / pasted lyrics: "[Ariana Grande]", "[?]") are
 *     headers and notes -> dropped. In a word-timed line they are the ad-libs the AI sync heard and
 *     timed ("[ayy]": the sync prompt writes heard ad-libs in square brackets) -> rule 3.
 *  3. Anything else is sung words (backing vocals / ad-libs: "(oh-oh)", "(yeah)", "[ayy]" - the AI
 *     sync itself writes heard ad-libs in square brackets). The words stay, without the brackets,
 *     each keeping its own timing, and are marked `backing` so a style that places backing vocals
 *     apart (ilham) still can. A word inside a group that has no real timing (a word-timed line
 *     where that word's start / end is not a number) was never placed on the audio -> dropped.
 * An unclosed bracket is a stray character: it goes, its words stay as ordinary words.
 * Then: music notes go, bracket characters left unmatched go, tokens left with no letter or digit
 * go (a lone "-" or "," that hung on a dropped group), leading punctuation and a dangling trailing
 * comma / dash are trimmed, spaces are single. A line with nothing sung left is dropped.
 *
 * Word timings stay aligned: words are only removed or have characters removed, never re-timed;
 * a word split by a bracket in its middle ("me(oh)") is split into two words sharing its time.
 * The line's start / end follow its remaining words (never outside the original span).
 * Pure: no DOM, no network.
 */
import type { LyricLine, LyricWord } from '../types/studio';
import { isNonLyricTag, tagWordIndexes } from './lyricTags.ts';
import { stretchWordRank } from '../data/stretchWords.ts';

const OPEN = '[({\uFF08\uFF3B\u3010\uFF5B\u3014\u3008<';
const CLOSE = '])}\uFF09\uFF3D\u3011\uFF5D\u3015\u3009>';
const SQUARE_OPEN = '[\uFF3B\u3010\u3014';
const BRACKET_RE = /[[\](){}\uFF08\uFF09\uFF3B\uFF3D\u3010\u3011\uFF5B\uFF5D\u3014\u3015\u3008\u3009<>]/;
const NOTE_RE = /[\u2669-\u266F\u{1F3B5}\u{1F3B6}\u{1F3BC}]/gu;
const HAS_NOTE = /[\u2669-\u266F\u{1F3B5}\u{1F3B6}\u{1F3BC}]/u;
const ALNUM = /[\p{L}\p{N}]/u;
/** 1-2 lowercase letters glued to a word by a bracket: the plural / gender part of "girl(s)", "(s)he". */
const SHORT_AFFIX = /^(?:\p{Ll}|es|ed|er|ly|in)$/u;
/**
 * Stretched spellings (2026-12-30, the user: "when lyrics does the ne-e-ed it should just be need"):
 * a vowel drawn out with hyphens inside the word - "ne-e-ed" -> "need", "lo-o-ove" -> "love",
 * "ye-e-es" -> "yes", "ba-a-ack" -> "back", "ple-e-ease" -> "please", "go-o-oone" -> "gone". The
 * first part is the start of the word up to the stretched vowel ("ne"), the middle parts repeat that
 * vowel ("e", "e-e") and the last part starts with it again ("ed", "ove", "es"). The plain word is
 * the first part plus the last part with the repeated vowel written once: "ne" + "ed" = "need",
 * "lo" + "ove" = "love" (the repeated vowel overlaps the last part's vowel run). Every such
 * spelling gives a few candidates ("need"/"ned"); the most common real word wins (stretchWords.ts).
 * Real stutters ("tha-tha-tha-that", "s-s-s-star", "la-la-la", "o-o-oh", "g-g-going"), repeated
 * words ("bye-bye", "go-go-go") and ordinary hyphenated words ("twenty-one", "good-bye",
 * "rock-and-roll", "jack-o-lantern") do not fit and stay as they are.
 */
const STRETCH_MAX_LETTERS = 16;
const STRETCH_VOWEL = /^[aeiou]+$/;
export function unstretchWord(raw: string): string | null {
  const t = String(raw ?? '');
  const core = t.replace(/^[^A-Za-z]+/, '').replace(/[^A-Za-z]+$/, '');
  if (core.indexOf('-') < 0) return null;
  const lead = t.slice(0, t.indexOf(core));
  const tail = t.slice(t.indexOf(core) + core.length);
  const parts = core.split('-');
  if (parts.length < 3 || parts.some((p) => !/^[A-Za-z]+$/.test(p))) return null;
  if (parts.join('').length > STRETCH_MAX_LETTERS) return null;
  const lower = parts.map((p) => p.toLowerCase());
  if (new Set(lower).size === 1) return null;
  const first = lower[0];
  const v = first.match(/[aeiou]+$/)?.[0] ?? '';
  // the stretched vowel needs a start before it ("ne-e-ed" has "n"; "o-o-oh" has none: a stutter)
  if (!v || first.length <= v.length) return null;
  for (let i = 1; i < lower.length - 1; i++) {
    const p = lower[i];
    if (!STRETCH_VOWEL.test(p) || !v.startsWith(p)) return null;
  }
  const lastRaw = parts[parts.length - 1];
  const lastLower = lower[lower.length - 1];
  const vLast = lastLower.match(/^[aeiou]+/)?.[0] ?? '';
  const onset = first.slice(0, first.length - v.length);
  // candidates: the first part + the last part, with the repeated vowel written once. When the
  // last part starts with the stretched vowel again ("ed", "ove", "es", "ease") the vowel run can
  // overlap by 0..len of it, and the vowel itself can be one letter ("me-e-e" -> "me") or all of
  // it ("go-o-oone" -> "gone"); when it does not ("ba-a-by": "by"), the parts just join ("baby").
  const cands: string[] = [];
  const add = (c: string) => {
    if (c.length >= 2 && !cands.includes(c)) cands.push(c);
  };
  if (vLast && vLast[0] === v[0]) {
    for (let k = 0; k <= vLast.length; k++) {
      add(first + lastLower.slice(k));
      add(onset + v[0] + lastLower.slice(k));
      add(onset + v + lastLower.slice(k));
    }
  } else {
    add(first + lastLower);
  }
  let best: string | null = null;
  let bestRank = Number.POSITIVE_INFINITY;
  for (const c of cands) {
    const r = stretchWordRank(c);
    if (r >= 0 && r < bestRank) {
      bestRank = r;
      best = c;
    }
  }
  if (!best) return null;
  // keep the original casing: "NE-E-ED" -> "NEED", "Ne-e-ed" -> "Need"
  const coreLetters = parts.join('');
  const word = coreLetters === coreLetters.toUpperCase() ? best.toUpperCase() : /^[A-Z]/.test(parts[0]) ? best[0].toUpperCase() + best.slice(1) : best;
  return `${lead}${word}${tail}`;
}
const hasStretchedWord = (text: string): boolean => String(text ?? '').split(/\s+/).some((w) => unstretchWord(w) !== null);
/** Does this text hold anything the cleaner removes (a bracket or a music note)? */
export function hasBracketOrNote(text: string | null | undefined): boolean {
  const t = String(text ?? '');
  return BRACKET_RE.test(t) || HAS_NOTE.test(t);
}

const SECTION = /^(?:pre[-\s]?|post[-\s]?)?(?:chorus|verse|intro|outro|hook|bridge|refrain|interlude|breakdown|skit|coda|vamp|instrumental|drop)(?:\s*\d+)?(?:\s*[-\u2013\u2014]\s*.*)?$/i;
const DIRECTION = /^(?:spoken(?:\s+word)?|whisper(?:s|ed|ing)?|talking|speaking|singing|sung|echo(?:es|ing)?|ad[-\s]?libs?|background\s+vocals?|backing\s+vocals?|harmon(?:y|ies)|vocali[sz]ing|laugh(?:s|ing|ter)?|scream(?:s|ing)?|sigh(?:s|ing)?|gasp(?:s|ing)?|inhales?|exhales?|breath(?:es|ing)?|scoffs?|chuckles?|giggles?|coughs?|sniffs?|cries|crying|groans?|moans?|claps?|clapping|snaps?|snapping|beatbox(?:ing)?|repeat(?:s)?(?:\s+.*)?|fade(?:s)?\s*out|end|unknown|foreign(?:\s+language)?|blank[_\s]audio|no\s+speech|speaker\s*\d*|sings?|\?+)$/i;
const CREDIT = /^(?:feat\.?|ft\.?|featuring|prod\.?|produced\s+by|w\/)\s/i;
const REPEAT = /^(?:x\s*\d+|\d+\s*x)$/i;

/** Is the content of one bracketed group a tag / header / label / direction (not sung words)? */
export function isNonSungGroup(content: string): boolean {
  const c = content.replace(NOTE_RE, '').replace(/\s+/g, ' ').trim();
  if (!c || !ALNUM.test(c)) return true;
  if (c.includes(':')) return true;
  const bare = c.replace(/[.!,;]+$/, '').trim();
  if (isNonLyricTag(`(${bare})`)) return true;
  return SECTION.test(bare) || DIRECTION.test(bare) || CREDIT.test(`${bare} `) || REPEAT.test(bare);
}

interface Tok {
  text: string;
  start?: number;
  end?: number;
  backing?: boolean;
}

interface Piece {
  text: string;
  group: number; // -1 = outside any bracket
}

/** Cleans one line's tokens (words, or the text split on spaces). Null when nothing sung is left. */
function cleanTokens(tokens: Tok[], timed: boolean): Tok[] | null {
  // 1. a line that is only an annotation word ("music", "instrumental"); bracketed tags are groups
  const joined = tokens.map((t) => t.text).join(' ');
  if (!BRACKET_RE.test(joined) && isNonLyricTag(joined)) return null;
  const toks = tokens.slice();
  // 2. split each token into pieces at the brackets, numbering the groups
  const groups: Array<{ open: string; parts: string[]; tokens: Set<number>; closed: boolean; prev: string }> = [];
  let cur = -1;
  let lastOutside = '';
  const pieces: Piece[][] = toks.map((t, ti) => {
    const out: Piece[] = [];
    let buf = '';
    const flush = () => {
      if (buf) out.push({ text: buf, group: cur });
      if (buf && cur >= 0) groups[cur].parts.push(buf);
      if (buf && cur < 0 && ALNUM.test(buf)) lastOutside = buf;
      buf = '';
    };
    for (const ch of t.text.replace(NOTE_RE, ' ')) {
      if (OPEN.includes(ch)) {
        flush();
        if (cur >= 0) continue; // nested: stays in the outer group
        groups.push({ open: ch, parts: [], tokens: new Set([ti]), closed: false, prev: lastOutside });
        cur = groups.length - 1;
        continue;
      }
      if (CLOSE.includes(ch)) {
        flush();
        if (cur >= 0) groups[cur].closed = true;
        cur = -1;
        continue;
      }
      if (/\s/.test(ch)) {
        flush();
        out.push({ text: ' ', group: cur });
        continue;
      }
      buf += ch;
      if (cur >= 0) groups[cur].tokens.add(ti);
    }
    flush();
    return out;
  });
  // 3. decide each group: dropped (not sung) or kept (sung words, brackets removed)
  const drop = groups.map((g) => {
    // an unclosed bracket is a stray character: its words are ordinary words
    if (!g.closed) return false;
    const content = g.parts.join(' ');
    // an echo of the word just sung ("talking (talking)", "crying (crying)") is a backing vocal
    const first = normEcho(content.split(/\s+/)[0] || '');
    if (first && first === normEcho(g.prev)) return false;
    if (isNonSungGroup(content)) return true;
    // square brackets in untimed text are headers / notes (published lyrics); in word-timed lines
    // they are the ad-libs the AI heard and timed ("[ayy]")
    if (!timed && SQUARE_OPEN.includes(g.open)) return true;
    return false;
  });
  // 4. rebuild tokens: kept pieces, timing shared when one token splits into several words
  const out: Tok[] = [];
  toks.forEach((t, ti) => {
    const ps = pieces[ti];
    // words: runs of kept pieces between spaces / group changes
    const words: Array<{ text: string; group: number }> = [];
    let acc: { text: string; group: number } | null = null;
    for (const p of ps) {
      if (p.text === ' ' || (p.group >= 0 && drop[p.group])) {
        if (acc) words.push(acc);
        acc = null;
        continue;
      }
      // a bracket inside a word: "girl(s)" / "(s)he" read as one word; "me(oh)" is two words
      const affix = acc && acc.group !== p.group && (SHORT_AFFIX.test(p.text) || SHORT_AFFIX.test(acc.text));
      if (acc && acc.group !== p.group && ALNUM.test(acc.text) && ALNUM.test(p.text) && !affix) {
        words.push(acc);
        acc = null;
      }
      if (!acc) acc = { text: p.text, group: p.group };
      else {
        acc.text += p.text;
        if (affix) acc.group = -1;
        else if (acc.group < 0 && p.group >= 0 && ALNUM.test(p.text)) acc.group = p.group;
      }
    }
    if (acc) words.push(acc);
    // punctuation-only words hang on their neighbour ("(yeah)," -> "yeah,"), else they go
    const merged: Array<{ text: string; group: number }> = [];
    for (const w of words) {
      if (ALNUM.test(w.text)) merged.push({ ...w });
      else if (merged.length) merged[merged.length - 1].text += w.text;
    }
    const kept = merged.filter((w) => ALNUM.test(w.text));
    if (!kept.length) return;
    const hasTime = Number.isFinite(t.start) && Number.isFinite(t.end);
    const inGroup = (w: { group: number }) => w.group >= 0 && groups[w.group].closed;
    // a sung group word with no real timing in a word-timed line was never placed: dropped
    const usable = timed && !hasTime ? kept.filter((w) => !inGroup(w)) : kept;
    if (!usable.length) return;
    const total = usable.reduce((n, w) => n + w.text.length, 0) || 1;
    let at = hasTime ? (t.start as number) : 0;
    const span = hasTime ? Math.max(0, (t.end as number) - (t.start as number)) : 0;
    for (const w of usable) {
      const tok: Tok = { text: w.text };
      if (hasTime) {
        const len = usable.length === 1 ? span : (span * w.text.length) / total;
        tok.start = round3(at);
        tok.end = round3(usable.length === 1 ? (t.end as number) : at + len);
        at += len;
      }
      if (t.backing || inGroup(w)) tok.backing = true;
      out.push(tok);
    }
  });
  if (!out.length) return null;
  // 5. tidy: no leading punctuation, no dangling comma / dash at the end, single spaces
  out[0].text = out[0].text.replace(/^[^\p{L}\p{N}'"\u2018\u201C¿¡&]+/u, '');
  const last = out[out.length - 1];
  last.text = last.text.replace(/\s*[,;:\u2013\u2014-]+$/u, '');
  for (const t of out) {
    t.text = t.text.replace(/\s+/g, ' ').trim();
    const plain = unstretchWord(t.text);
    if (plain !== null) t.text = plain;
  }
  const final = out.filter((t) => ALNUM.test(t.text));
  return final.length ? final : null;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;
const normEcho = (w: string) => String(w || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** True when the line (its text or any word) holds a bracket, a music note or a tag. */
export function lineNeedsCleaning(line: { text?: string; words?: ReadonlyArray<{ text: string }> } | null | undefined): boolean {
  if (!line) return false;
  if (hasBracketOrNote(line.text)) return true;
  const ws = Array.isArray(line.words) ? line.words : [];
  if (ws.some((w) => w && hasBracketOrNote(w.text))) return true;
  if (ws.some((w) => w && unstretchWord(w.text) !== null)) return true;
  if (hasStretchedWord(line.text ?? '')) return true;
  if (ws.length) return tagWordIndexes(ws).size > 0;
  return typeof line.text === 'string' && line.text.trim() !== '' && tagWordIndexes(line.text.trim().split(/\s+/).map((text) => ({ text }))).size > 0;
}

/**
 * One line, clean (see the file comment). Returns the same object when there was nothing to clean,
 * null when nothing sung is left. Keeps the line's own fields (id, section, locked).
 */
export function cleanLyricLineBrackets<T extends Pick<LyricLine, 'text' | 'start' | 'end'> & { words?: LyricWord[] }>(line: T): T | null {
  if (!line || !lineNeedsCleaning(line)) return line;
  const ws = (Array.isArray(line.words) ? line.words : []).filter((w) => w && typeof w.text === 'string' && w.text.trim() !== '');
  if (ws.length) {
    const timed = ws.every((w) => Number.isFinite(w.start) && Number.isFinite(w.end));
    const toks = cleanTokens(ws.map((w) => ({ text: w.text, start: w.start, end: w.end, ...(w.backing ? { backing: true } : {}) })), timed);
    if (!toks) return null;
    const words: LyricWord[] = toks.map((t) => ({
      text: t.text,
      start: Number.isFinite(t.start) ? (t.start as number) : line.start,
      end: Number.isFinite(t.end) ? (t.end as number) : line.end,
      ...(t.backing ? { backing: true } : {}),
    }));
    const lo = Math.min(...words.map((w) => w.start));
    const hi = Math.max(...words.map((w) => w.end));
    const start = Number.isFinite(line.start) ? Math.max(line.start, Math.min(lo, line.end)) : lo;
    const end = Number.isFinite(line.end) ? Math.min(line.end, Math.max(hi, start)) : hi;
    return { ...line, words, text: words.map((w) => w.text).join(' '), start, end: end > start ? end : line.end };
  }
  const text = typeof line.text === 'string' ? line.text.trim() : '';
  if (!text) return line;
  if (isNonLyricTag(text)) return null;
  const toks = cleanTokens(text.split(/\s+/).map((t) => ({ text: t })), false);
  return toks ? { ...line, text: toks.map((t) => t.text).join(' ') } : null;
}

/** Every line clean; lines with nothing sung left are dropped. Same array when nothing changed. */
export function cleanLyricLinesBrackets<T extends Pick<LyricLine, 'text' | 'start' | 'end'> & { words?: LyricWord[] }>(lines: ReadonlyArray<T> | null | undefined): T[] {
  if (!Array.isArray(lines)) return [];
  let changed = false;
  const out: T[] = [];
  for (const l of lines) {
    const c = cleanLyricLineBrackets(l);
    if (c !== l) changed = true;
    if (c) out.push(c);
  }
  return changed ? out : (lines as T[]);
}

/** One line of plain text, clean ('' when nothing sung is left). */
export function cleanLyricTextBrackets(text: string | null | undefined): string {
  const t = String(text ?? '').trim();
  if (!t) return '';
  const c = cleanLyricLineBrackets({ text: t, start: 0, end: 0 });
  return c ? c.text : '';
}

/**
 * The lyrics as text for the sync models: backing-vocal words go back in round brackets, so the
 * alignment still knows they are not the lead line (the saved / shown lyrics never have brackets).
 */
export function lyricsTextForSync(lines: ReadonlyArray<Pick<LyricLine, 'text' | 'words'>> | null | undefined): string {
  return (lines || [])
    .map((l) => {
      const ws = Array.isArray(l?.words) ? l.words : [];
      if (!ws.some((w) => w?.backing)) return String(l?.text ?? '');
      const parts: string[] = [];
      ws.forEach((w, i) => {
        const prev = ws[i - 1]?.backing === true;
        const next = ws[i + 1]?.backing === true;
        let s = w.text;
        if (w.backing && !prev) s = `(${s}`;
        if (w.backing && !next) s = `${s})`;
        parts.push(s);
      });
      return parts.join(' ');
    })
    .join('\n');
}
