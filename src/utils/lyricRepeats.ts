/**
 * Repeat marks in published lyrics (Dec 2026, lyrics review: "the lyrics are always missing words").
 *
 * Root cause: lyric sites often write a repeated part ONCE and mark the repeat instead of writing
 * it out again:
 *   - a trailing mark on a line: "Baby I love you (x2)", "Oh-oh x3", "[2x]";
 *   - a header with a count: "[Chorus x2]" (the block under it is sung twice);
 *   - an empty header / instruction that stands for an earlier section: "[Chorus]" followed straight
 *     by the next header, "(Chorus)", "Repeat chorus".
 * Every cleaner downstream drops those marks and headers as non-lyrics, so the reference the AI's
 * words were forced onto had ONE copy of the line / chorus while the singer sang it twice - and the
 * "official words only" steps (enforceOfficialWords, findSungSection) then threw away the second
 * copy that the AI had heard. This writes the repeats out before anything else reads the text.
 *
 * Pure and deterministic; text without marks comes back unchanged.
 */

const MAX_REPEAT = 8;

/** "(x2)", "x2", "[2x]", "(×3)", "(repeat x2)", "(2 times)" at the end of a line. */
const TRAILING_MARK = /\s*[([{]?\s*(?:repeat\s*)?(?:[x×]\s*(\d{1,2})|(\d{1,2})\s*[x×]|(\d{1,2})\s+times)\s*[)\]}]?\s*$/i;
const HEADER = /^\s*[[(]\s*([^\])]{1,60}?)\s*[\])]\s*:?\s*$/;
const BARE_INSTRUCTION = /^\s*(?:repeat\s+(?:the\s+)?)?(chorus|hook|refrain|pre[-\s]?chorus|post[-\s]?chorus|bridge)\s*(?:\d+)?\s*(?:[x×]\s*\d{1,2}|\d{1,2}\s*[x×])?\s*:?\s*$/i;
const SECTION_WORD = /(pre[-\s]?chorus|post[-\s]?chorus|chorus|hook|refrain|verse|bridge|intro|outro|interlude|breakdown|drop)/i;

interface Section {
  key: string;
  header: string;
  body: string[];
  repeat: number;
  /** An instruction to sing an earlier section again (no body of its own expected). */
  instruction: boolean;
}

function headerInfo(line: string): { key: string; repeat: number; instruction: boolean } | null {
  const h = HEADER.exec(line);
  const bare = BARE_INSTRUCTION.exec(line);
  const inner = h ? h[1] : bare ? line.trim() : '';
  if (!inner) return null;
  const sec = SECTION_WORD.exec(inner);
  if (!sec) return null;
  // "[Chorus: Drake]" -> chorus; "[Verse 2]" -> verse 2; "(Chorus x2)" -> chorus, twice
  const label = inner.split(':')[0];
  const num = /(?:verse|chorus|hook|bridge|refrain)\s*(\d+)/i.exec(label)?.[1] || '';
  const key = `${sec[1].toLowerCase().replace(/[-\s]/g, '')}${num}`;
  const m = /(?:[x×]\s*(\d{1,2})|(\d{1,2})\s*[x×])/i.exec(label.replace(/(?:verse|chorus|hook|bridge|refrain)\s*\d+/i, ''));
  const repeat = m ? Math.max(1, Math.min(MAX_REPEAT, Number(m[1] || m[2]))) : 1;
  return { key, repeat, instruction: Boolean(bare) || /\brepeat\b/i.test(inner) };
}

/** The line without its trailing repeat mark and how many times it is sung (1 when no mark). */
export function trailingRepeat(line: string): { text: string; times: number } {
  const m = TRAILING_MARK.exec(line);
  if (!m) return { text: line, times: 1 };
  const text = line.slice(0, m.index).trim();
  // a mark alone on a line is not a line to repeat here (handled as a block / header)
  if (!/[\p{L}\p{N}]/u.test(text)) return { text: line, times: 1 };
  const n = Number(m[1] || m[2] || m[3]);
  // "x2" with no brackets must be clearly a mark: keep words like "Malcolm X" or "Area 51"
  const bracketed = /[([{]/.test(m[0]);
  if (!bracketed && !/[x×]/i.test(m[0])) return { text: line, times: 1 };
  if (!Number.isFinite(n) || n < 2) return { text, times: 1 };
  return { text, times: Math.min(MAX_REPEAT, n) };
}

/**
 * The lyrics with every marked repeat written out (see the file comment). Headers stay (the
 * cleaners downstream remove them); the marks themselves are removed.
 */
export function expandRepeatMarks(text: string | null | undefined): string {
  const src = String(text ?? '');
  if (!src.trim()) return src;
  const rawLines = src.split(/\r?\n/);
  // quick exit: nothing that looks like a mark or a header
  if (!rawLines.some((l) => TRAILING_MARK.test(l) || HEADER.test(l) || BARE_INSTRUCTION.test(l))) return src;

  // 1. split into sections at headers
  const sections: Section[] = [{ key: '', header: '', body: [], repeat: 1, instruction: false }];
  for (const line of rawLines) {
    const info = headerInfo(line);
    if (info) {
      sections.push({ key: info.key, header: line, body: [], repeat: info.repeat, instruction: info.instruction });
      continue;
    }
    sections[sections.length - 1].body.push(line);
  }

  // 2. write each section out: trailing marks, header counts, empty / instruction headers
  const out: string[] = [];
  const lastBody = new Map<string, string[]>();
  for (const s of sections) {
    let body = s.body.flatMap((l) => {
      const r = trailingRepeat(l);
      return Array.from({ length: r.times }, () => r.text);
    });
    const sung = body.filter((l) => /[\p{L}\p{N}]/u.test(l));
    if (!sung.length && s.key) {
      // an empty header (or "Repeat chorus") stands for the last section of the same kind
      const earlier = lastBody.get(s.key);
      if (earlier && earlier.length) body = [...earlier, ...body];
    } else if (s.key && sung.length) {
      lastBody.set(s.key, body.filter((l) => /[\p{L}\p{N}]/u.test(l)));
    }
    if (s.header) out.push(s.header.replace(/\s*(?:[x×]\s*\d{1,2}|\d{1,2}\s*[x×])\s*(?=[\])]|$)/i, ''));
    for (let k = 0; k < s.repeat; k++) out.push(...body);
  }
  return out.join('\n');
}
