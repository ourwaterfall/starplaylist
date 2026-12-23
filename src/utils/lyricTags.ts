/**
 * Non-lyric tags (2026-12-23, the user: remove the "[music]" shown at the end). Transcription and
 * 'Add missing words' can leave annotations in the lyrics: "[music]", "[Music]", "[instrumental]",
 * "(music)", "♪", "[applause]", "[outro]", "[Chorus]"... They are never shown, in any style, in the
 * preview or the export: the display layer (displayHold.ts) drops them and their time becomes a gap
 * (the line before them stops holding where a tag starts). The saved lyrics are not changed.
 *
 * What counts as a tag:
 *  - anything in square brackets ("[Music]", "[Verse 1]", "[background music playing]"): lyric
 *    lines practically never use square brackets for sung words;
 *  - parentheses / braces / angle brackets around a known annotation word ("(music)", "(applause)",
 *    "(instrumental break)", "<laughs>"), but not sung ad-libs like "(oh yeah)";
 *  - music notes only ("♪", "♫♫", "♪ ♪");
 *  - a bare annotation word that is the whole line ("music", "instrumental", "applause", "outro").
 * A tag can span several words ("[background", "music]"): the bracketed run is dropped as a whole.
 */
import type { LyricLine, LyricWord } from '../types/studio';

/** Annotation words a transcript puts in round brackets (or alone on a line). */
const ANNOTATION =
  /^(?:(?:soft|upbeat|dramatic|gentle|background|instrumental|intro|outro|ambient|light|loud|slow|sad|happy|tense|suspenseful|electronic|rock|piano|guitar)\s+)*(?:music(?:\s+(?:playing|continues|fades(?:\s+out)?|ends|plays|swells))?|instrumental(?:\s+(?:break|music|interlude))?|applause|clapping|cheering|cheers|laughter|laughs|laughing|crowd(?:\s+cheering)?|silence|inaudible|unintelligible|indistinct|no\s+lyrics|intro|outro|interlude|break|beat(?:\s+drops?)?|bridge|chorus|pre-chorus|hook|verse(?:\s+\d+)?|refrain|solo|guitar\s+solo|piano\s+solo|drum\s+solo|humming|hums|vocalizing|whistling|breathing|sighs|static|end|fade\s*out|fades\s+out)$/i;

const NOTES = /[\u2669-\u266F\u{1F3B5}\u{1F3B6}\u{1F3BC}]/u;
const ONLY_NOTES = /^[\s\u2669-\u266F\u{1F3B5}\u{1F3B6}\u{1F3BC}]+$/u;

/** Is this whole text (a line, or a bracketed run of words) a non-lyric tag? */
export function isNonLyricTag(text: string): boolean {
  const t = (text ?? '').trim();
  if (!t) return false;
  if (ONLY_NOTES.test(t)) return true;
  // notes around a tag: "♪ [music] ♪"
  const bare = t.replace(new RegExp(NOTES.source, 'gu'), '').trim();
  if (!bare) return true;
  if (/^\[[^\]]*\]$/.test(bare)) return true;
  const m = /^[([{<]\s*([^)\]}>]*?)\s*[.!]*\s*[)\]}>]$/.exec(bare);
  if (m) return ANNOTATION.test(m[1].trim()) || m[1].trim() === '';
  return ANNOTATION.test(bare.replace(/[.!…]+$/, '').trim()) && /^(?:[a-z]+\s*){1,3}[.!…]*$/i.test(bare) && !/^(?:break|end|hook|beat|solo|bridge|static)$/i.test(bare);
}

/**
 * Indexes of the words of a line that are tags: bracketed runs ("[music]", "[background" "music]",
 * "(applause)") and note-only words. A run opened by "[" is closed by the first word ending in "]".
 */
export function tagWordIndexes(words: Array<Pick<LyricWord, 'text'>>): Set<number> {
  const out = new Set<number>();
  const txt = words.map((w) => (typeof w?.text === 'string' ? w.text.trim() : ''));
  for (let i = 0; i < txt.length; i++) {
    const w = txt[i];
    if (!w) continue;
    if (ONLY_NOTES.test(w)) {
      out.add(i);
      continue;
    }
    const open = w.replace(new RegExp(`^${NOTES.source}+`, 'u'), '')[0];
    if (open === '[' || open === '(' || open === '{' || open === '<') {
      const close = open === '[' ? ']' : open === '(' ? ')' : open === '{' ? '}' : '>';
      let j = i;
      while (j < txt.length && !txt[j].replace(new RegExp(`${NOTES.source}+$`, 'u'), '').replace(/[.,!?;:]+$/, '').endsWith(close)) j++;
      if (j < txt.length && j - i < 8) {
        const run = txt.slice(i, j + 1).join(' ').replace(/[,;:]+$/, '');
        if (isNonLyricTag(run)) {
          for (let k = i; k <= j; k++) out.add(k);
          i = j;
        }
      }
    }
  }
  // a line that is only an annotation word ("music", "instrumental")
  if (!out.size && txt.filter(Boolean).length && isNonLyricTag(txt.filter(Boolean).join(' '))) txt.forEach((w, i) => w && out.add(i));
  return out;
}

/** The line without its tags (null when nothing sung is left), or the same object when it had none. */
export function stripLineTags(line: LyricLine): LyricLine | null {
  const ws = Array.isArray(line?.words) ? line.words : [];
  if (ws.length) {
    const tags = tagWordIndexes(ws);
    if (!tags.size) return line;
    const words = ws.filter((_, i) => !tags.has(i));
    if (!words.some((w) => typeof w?.text === 'string' && w.text.trim())) return null;
    const start = Math.min(...words.map((w) => (Number.isFinite(w.start) ? w.start : line.start)));
    const end = Math.max(...words.map((w) => (Number.isFinite(w.end) ? w.end : line.end)));
    return { ...line, words, text: words.map((w) => w.text).join(' '), start: Math.max(line.start, Math.min(start, line.end)), end: Math.min(line.end, Math.max(end, start)) };
  }
  const text = typeof line?.text === 'string' ? line.text : '';
  if (!text.trim()) return line;
  if (isNonLyricTag(text)) return null;
  const parts = text.trim().split(/\s+/);
  const tags = tagWordIndexes(parts.map((p) => ({ text: p })));
  if (!tags.size) return line;
  const kept = parts.filter((_, i) => !tags.has(i));
  return kept.length ? { ...line, text: kept.join(' ') } : null;
}

/** Does this line (or any of its words) hold a tag? Cheap check before building a new array. */
export function lineHasTag(line: LyricLine): boolean {
  return stripLineTags(line) !== line;
}
