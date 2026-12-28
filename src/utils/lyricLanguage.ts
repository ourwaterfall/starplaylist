/**
 * The song's own language (2026-12-28, the user: "It has these Chinese lyrics and it's a big issue
 * it's on every audio I upload it should be english if english lyrics is Spanish then Spanish lyrics
 * if Chinese then Chinese lyrics etc.").
 *
 * An English song came out with Chinese lines mixed in: tiny Chinese lines (0.2-0.3 s each, every one
 * twice) squeezed in next to the real English lines. They were TRANSLATIONS of the English lines:
 *   - speech models that guess the language per window (Whisper, Fun-ASR, Qwen3-ASR, SenseVoice) can
 *     mis-detect a sung window and then write it down translated into the language they guessed;
 *     the ensemble kept those words ("no missing words"), and the official-lyrics merge kept heard
 *     words the sheet does not have (an "echo" pair, or a run in a gap) on their own heard times;
 *   - lyric sources (NetEase, QQ, Kugou, the aggregators) can answer bilingual LRC: the original row
 *     and its translation on the same timestamp, or a translated version of the whole song.
 *
 * This module tells scripts / languages apart (no network, no model) so every stage can keep only
 * the song's own language:
 *   - scriptOf / detectTextLanguage / languageFromHint: what a text or a hint is written in;
 *   - stripTranslationRows / stripAlternatingTranslation: bilingual LRC / plain text -> the original;
 *   - lyricsMatchSong: a candidate's lyrics are in the song's language (else they are rejected);
 *   - keepSongScriptMembers: speech-model answers in another script than the others are dropped;
 *   - dropTranslationLines: timed lines that are translations of other lines (same time slot, squeezed,
 *     echoed, or not in the official lyrics) are removed, genuine mixed-language lines are kept.
 *
 * Latin script is always allowed next to another script (English lines in K-pop, J-pop, C-pop, Latin
 * pop are real lyrics); two non-Latin scripts only mix as Japanese (kana + kanji).
 * Pure and deterministic.
 */

export type Script = 'latin' | 'han' | 'kana' | 'hangul' | 'cyrillic' | 'greek' | 'arabic' | 'hebrew' | 'devanagari' | 'thai' | 'other';

const SCRIPT_RES: Array<[Exclude<Script, 'other'>, RegExp]> = [
  ['latin', /\p{Script=Latin}/u],
  ['han', /\p{Script=Han}/u],
  ['kana', /[\p{Script=Hiragana}\p{Script=Katakana}]/u],
  ['hangul', /\p{Script=Hangul}/u],
  ['cyrillic', /\p{Script=Cyrillic}/u],
  ['greek', /\p{Script=Greek}/u],
  ['arabic', /\p{Script=Arabic}/u],
  ['hebrew', /\p{Script=Hebrew}/u],
  ['devanagari', /\p{Script=Devanagari}/u],
  ['thai', /\p{Script=Thai}/u],
];

/** One CJK character stands for about a syllable / short word; a Latin letter for much less. */
const WEIGHT: Partial<Record<Script, number>> = { han: 3, kana: 2, hangul: 2.5, thai: 1.2 };

/** Letters of each script in `text` (weighted so a CJK line weighs about what its Latin translation does). */
export function scriptCounts(text: string): Partial<Record<Script, number>> {
  const out: Partial<Record<Script, number>> = {};
  for (const ch of String(text || '')) {
    if (!/\p{L}/u.test(ch)) continue;
    let s: Script = 'other';
    for (const [name, re] of SCRIPT_RES) {
      if (re.test(ch)) {
        s = name;
        break;
      }
    }
    out[s] = (out[s] || 0) + (WEIGHT[s] ?? 1);
  }
  return out;
}

/** Kana in a Han text makes it Japanese (kanji + kana); Han alone is Chinese. */
function foldJapanese(c: Partial<Record<Script, number>>): Partial<Record<Script, number>> {
  const out = { ...c };
  if ((out.kana || 0) > 0 && (out.kana || 0) >= 0.1 * ((out.han || 0) + (out.kana || 0))) {
    out.kana = (out.kana || 0) + (out.han || 0);
    delete out.han;
  }
  return out;
}

function topScript(c: Partial<Record<Script, number>>): Script | null {
  let best: Script | null = null;
  let n = 0;
  for (const [s, v] of Object.entries(c) as Array<[Script, number]>) {
    if (s === 'other') continue;
    if (v > n) {
      n = v;
      best = s;
    }
  }
  return best;
}

/** The main script of a text (null: no letters). */
export function scriptOf(text: string): Script | null {
  return topScript(foldJapanese(scriptCounts(text)));
}

/**
 * May a line in `line` script stand in a song written in `song` script? Latin always may; Han may in a
 * Japanese song (kanji-only lines); otherwise only the same script.
 */
export function scriptFits(line: Script | null, song: Script | null): boolean {
  if (!line || !song || line === song || line === 'latin' || line === 'other') return true;
  if (line === 'han' && song === 'kana') return true;
  return false;
}

/* ------------------------------------- Latin languages ------------------------------------- */

/** Very common short words; distinctive per language (shared ones like "a", "no", "me" left out). */
const STOP: Record<string, string[]> = {
  en: ['the', 'and', 'you', 'your', 'i', "i'm", 'is', 'are', 'it', "it's", 'my', 'love', 'what', 'with', 'this', 'that', 'be', 'all', 'just', 'know', 'baby', 'oh', 'we', 'when', 'don\'t', 'can', 'want', 'of', 'to', 'in', 'on', 'like', 'never', 'so', 'up', 'get'],
  es: ['el', 'la', 'los', 'las', 'y', 'que', 'yo', 'tu', 'tú', 'mi', 'es', 'por', 'para', 'con', 'una', 'un', 'pero', 'como', 'quiero', 'amor', 'del', 'lo', 'se', 'si', 'cuando', 'más', 'ya', 'nada', 'estoy', 'eres', 'contigo', 'bebé', 'muy', 'esta', 'está'],
  pt: ['o', 'os', 'as', 'e', 'que', 'eu', 'você', 'voce', 'meu', 'minha', 'não', 'nao', 'com', 'um', 'uma', 'é', 'pra', 'para', 'do', 'da', 'amor', 'te', 'quero', 'mais', 'tudo', 'só', 'isso', 'sou', 'estou', 'vai', 'nós'],
  fr: ['le', 'la', 'les', 'et', 'je', 'tu', 'est', 'des', 'une', 'un', 'pas', 'que', 'qui', 'mon', 'ma', 'moi', 'toi', 'pour', 'dans', 'avec', 'mais', "c'est", "j'ai", 'suis', 'nous', 'vous', 'sur', 'au', 'du', 'ce', 'amour', 'plus'],
  de: ['der', 'die', 'das', 'und', 'ich', 'du', 'ist', 'nicht', 'ein', 'eine', 'mit', 'mich', 'dich', 'mir', 'dir', 'wir', 'sie', 'es', 'auf', 'für', 'auch', 'so', 'noch', 'nur', 'wie', 'wenn', 'liebe', 'bin', 'hab', 'kein'],
  it: ['il', 'lo', 'la', 'gli', 'le', 'e', 'che', 'io', 'tu', 'non', 'mi', 'ti', 'di', 'per', 'con', 'una', 'un', 'sono', 'sei', 'ma', 'amore', 'come', 'più', 'questo', 'cosa', 'anche', 'nel', 'della', 'ho', 'voglio'],
  id: ['aku', 'kau', 'kamu', 'yang', 'dan', 'di', 'ini', 'itu', 'tak', 'tidak', 'cinta', 'dengan', 'untuk', 'akan', 'ada', 'ku', 'mu', 'dia', 'kita', 'hati', 'saja', 'bisa', 'sudah', 'jangan', 'selalu'],
  tl: ['ang', 'ng', 'sa', 'ako', 'ikaw', 'mo', 'ko', 'na', 'ay', 'mga', 'hindi', 'kita', 'pag', 'lang', 'ka', 'siya', 'naman', 'ito', 'mahal', 'puso', 'kung', 'bakit'],
};
const STOP_SETS: Record<string, Set<string>> = Object.fromEntries(Object.entries(STOP).map(([k, v]) => [k, new Set(v)]));

/** A Latin-script text's language by its common words; null when too short or unclear. */
export function guessLatinLanguage(text: string): { lang: string; share: number } | null {
  const toks = String(text || '')
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .split(/[^\p{L}']+/u)
    .map((t) => t.replace(/^'+|'+$/g, ''))
    .filter((t) => t && /\p{Script=Latin}/u.test(t));
  if (toks.length < 20) return null;
  const scores = Object.entries(STOP_SETS).map(([lang, set]) => ({ lang, n: toks.filter((t) => set.has(t)).length }));
  scores.sort((a, b) => b.n - a.n);
  const [a, b] = scores;
  const share = a.n / toks.length;
  if (share < 0.12 || a.n < 1.6 * Math.max(1, b.n)) return null;
  return { lang: a.lang, share };
}

/* ------------------------------------- languages ------------------------------------- */

export interface TextLanguage {
  script: Script | null;
  /** ISO 639-1 when known ("en", "es", "zh", "ja", "ko"…); null when only the script is known. */
  lang: string | null;
}

const SCRIPT_LANG: Partial<Record<Script, string>> = { han: 'zh', kana: 'ja', hangul: 'ko', greek: 'el', hebrew: 'he', thai: 'th', devanagari: 'hi' };

/** What a whole text is written in (script, plus the language for Latin texts long enough to tell). */
export function detectTextLanguage(text: string): TextLanguage {
  const script = scriptOf(text);
  if (!script) return { script: null, lang: null };
  if (script === 'latin') {
    // only the Latin part decides (a K-pop song's English lines would not)
    const latin = String(text || '').replace(/[^\p{Script=Latin}\s'’]+/gu, ' ');
    return { script, lang: guessLatinLanguage(latin)?.lang ?? null };
  }
  return { script, lang: SCRIPT_LANG[script] ?? null };
}

const HINTS: Array<[RegExp, TextLanguage]> = [
  [/^(en|eng|english|inglés|ingles|anglais)\b/i, { script: 'latin', lang: 'en' }],
  [/^(es|spa|spanish|español|espanol|castellano)\b/i, { script: 'latin', lang: 'es' }],
  [/^(pt|por|portuguese|português|portugues|brazilian)\b/i, { script: 'latin', lang: 'pt' }],
  [/^(fr|fra|fre|french|français|francais)\b/i, { script: 'latin', lang: 'fr' }],
  [/^(de|deu|ger|german|deutsch)\b/i, { script: 'latin', lang: 'de' }],
  [/^(it|ita|italian|italiano)\b/i, { script: 'latin', lang: 'it' }],
  [/^(id|ind|indonesian|bahasa)\b/i, { script: 'latin', lang: 'id' }],
  [/^(tl|fil|tagalog|filipino)\b/i, { script: 'latin', lang: 'tl' }],
  [/^(nl|dutch|nederlands|pl|polish|polski|tr|turkish|türkçe|vi|vietnamese|tiếng việt|ro|romanian|sv|swedish|da|danish|no|norwegian|fi|finnish|cs|czech|hu|hungarian)\b/i, { script: 'latin', lang: null }],
  [/^(zh|chi|zho|chinese|mandarin|cantonese|yue|中文|普通话|國語|国语|粤语)/i, { script: 'han', lang: 'zh' }],
  [/^(ja|jpn|japanese|日本語)/i, { script: 'kana', lang: 'ja' }],
  [/^(ko|kor|korean|한국어)/i, { script: 'hangul', lang: 'ko' }],
  [/^(ru|rus|russian|uk|ukrainian|bg|bulgarian|sr|serbian|русский)\b/i, { script: 'cyrillic', lang: null }],
  [/^(el|greek)\b/i, { script: 'greek', lang: 'el' }],
  [/^(ar|ara|arabic|fa|farsi|persian|ur|urdu)\b/i, { script: 'arabic', lang: null }],
  [/^(he|hebrew)\b/i, { script: 'hebrew', lang: 'he' }],
  [/^(hi|hindi)\b/i, { script: 'devanagari', lang: 'hi' }],
  [/^(th|thai)\b/i, { script: 'thai', lang: 'th' }],
];

/** A typed / detected language name or code ("English", "es-MX", "zh", "Korean") → script + language. */
export function languageFromHint(hint: string | null | undefined): TextLanguage | null {
  const h = String(hint || '').trim();
  if (!h || /^(auto|auto-detect|unknown|multi|mixed)\b/i.test(h)) return null;
  for (const [re, l] of HINTS) if (re.test(h)) return l;
  return null;
}

/** false = clearly another language; true = same (or compatible); null = can't tell. */
export function sameLanguage(a: TextLanguage | null | undefined, b: TextLanguage | null | undefined): boolean | null {
  if (!a?.script || !b?.script) return null;
  if (a.script !== b.script) {
    if ((a.script === 'han' && b.script === 'kana') || (a.script === 'kana' && b.script === 'han')) return null;
    return false;
  }
  if (a.script === 'latin') {
    if (!a.lang || !b.lang) return null;
    return a.lang === b.lang;
  }
  return true;
}

/**
 * Do a candidate's lyrics fit the song's language? A Latin-script song (English, Spanish…) takes
 * Latin lyrics in the same language when both can be told; a non-Latin song takes lyrics mostly in its
 * own script (its English lines are fine).
 */
export function lyricsMatchSong(lyrics: string, song: TextLanguage | null | undefined): boolean {
  if (!song?.script) return true;
  const got = detectTextLanguage(lyrics);
  if (!got.script) return true;
  if (song.script === 'latin') {
    if (got.script !== 'latin') return false;
    return sameLanguage(got, song) !== false;
  }
  // a non-Latin song: its own script must be a real part of the text (English lines are allowed)
  const c = foldJapanese(scriptCounts(lyrics));
  const total = Object.values(c).reduce((x, y) => x + (y || 0), 0) || 1;
  const own = (c[song.script] || 0) + (song.script === 'kana' ? c.han || 0 : 0);
  if (own / total >= 0.25) return true;
  // none of the song's script at all, but another non-Latin script: a translation
  return got.script === 'latin' ? own > 0 : false;
}

/**
 * The song's language from what is known, strongest first: a typed language, what was heard, the
 * lyric candidates (majority), the title / artist script.
 */
export function songLanguage(p: { hint?: string | null; heard?: string | null; candidates?: ReadonlyArray<string | { text: string; weight: number }>; title?: string | null; artist?: string | null }): TextLanguage | null {
  const hinted = languageFromHint(p.hint);
  if (hinted) return hinted;
  const heard = String(p.heard || '');
  if (heard.replace(/\s+/g, '').length >= 12) {
    const h = detectTextLanguage(heard);
    if (h.script) return h;
  }
  const cands = (p.candidates || []).map((c) => (typeof c === 'string' ? { text: c, weight: 1 } : c)).filter((c) => c.text && c.text.trim());
  if (cands.length) {
    const votes = new Map<string, { n: number; l: TextLanguage }>();
    for (const c of cands) {
      const l = detectTextLanguage(c.text);
      if (!l.script) continue;
      const k = `${l.script}|${l.lang || ''}`;
      const v = votes.get(k) || { n: 0, l };
      v.n += c.weight;
      votes.set(k, v);
    }
    const top = [...votes.values()].sort((a, b) => b.n - a.n);
    // a clear majority only (a 1:1 split can't tell the original from its translation)
    if (top[0] && (top.length === 1 || top[0].n > top[1].n)) return top[0].l;
  }
  const t = `${p.title || ''} ${p.artist || ''}`;
  const ts = scriptOf(t);
  if (ts && ts !== 'latin') return { script: ts, lang: SCRIPT_LANG[ts] ?? null };
  return null;
}

/* ------------------------------------- bilingual LRC / plain text ------------------------------------- */

const STAMP_RE = /\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g;

interface Row {
  i: number;
  times: number[];
  text: string;
}

function lrcRows(lrc: string): { rows: Row[]; lines: string[] } {
  const lines = String(lrc || '').split(/\r?\n/);
  const rows: Row[] = [];
  lines.forEach((line, i) => {
    const times: number[] = [];
    let m: RegExpExecArray | null;
    STAMP_RE.lastIndex = 0;
    let lastEnd = 0;
    while ((m = STAMP_RE.exec(line)) && m.index === lastEnd) {
      times.push(Number(m[1]) * 60 + Number(m[2].replace(':', '.')));
      lastEnd = STAMP_RE.lastIndex;
    }
    if (!times.length) return;
    const text = line.slice(lastEnd).trim();
    if (text && /\p{L}/u.test(text)) rows.push({ i, times, text });
  });
  return { rows, lines };
}

/** Which of two text sets is in the song's language (0 / 1), or null when they can't be told apart. */
function pickOriginal(a: string[], b: string[], expected: TextLanguage | null | undefined, reference: string[]): 0 | 1 | null {
  const la = detectTextLanguage(a.join('\n'));
  const lb = detectTextLanguage(b.join('\n'));
  const differ = sameLanguage(la, lb) === false;
  if (!differ) return null;
  if (expected?.script) {
    const ma = sameLanguage(la, expected);
    const mb = sameLanguage(lb, expected);
    if (ma !== false && mb === false) return 0;
    if (mb !== false && ma === false) return 1;
  }
  if (reference.length >= 2) {
    const lr = detectTextLanguage(reference.join('\n'));
    const ma = sameLanguage(la, lr);
    const mb = sameLanguage(lb, lr);
    if (ma !== false && mb === false) return 0;
    if (mb !== false && ma === false) return 1;
  }
  // the usual layout (NetEase / QQ merged LRC): the original first, its translation under it
  return 0;
}

/**
 * Bilingual LRC → the original only. Rows that share a timestamp (within 50 ms) with a row in another
 * language are a translation layout: the rows in the song's language are kept (the expected language,
 * else the language of the rows that have no pair, else the first row of each pair). LRC without such
 * pairs is returned unchanged.
 */
export function stripTranslationRows(lrc: string, expected?: TextLanguage | null): string {
  const { rows, lines } = lrcRows(lrc);
  if (rows.length < 2) return lrc;
  const single = rows.filter((r) => r.times.length === 1);
  const sorted = single.slice().sort((a, b) => a.times[0] - b.times[0] || a.i - b.i);
  // groups of rows on the same time
  const groups: Row[][] = [];
  for (const r of sorted) {
    const g = groups[groups.length - 1];
    if (g && Math.abs(g[0].times[0] - r.times[0]) <= 0.05) g.push(r);
    else groups.push([r]);
  }
  const pairs = groups.filter((g) => g.length >= 2);
  if (!pairs.length) return lrc;
  // first and second row of each pair (file order), and the rows with no pair
  const first = pairs.map((g) => g.slice().sort((a, b) => a.i - b.i)[0]);
  const second = pairs.map((g) => g.slice().sort((a, b) => a.i - b.i)[1]);
  const unpaired = groups.filter((g) => g.length === 1).map((g) => g[0].text);
  let keep = pickOriginal(first.map((r) => r.text), second.map((r) => r.text), expected, unpaired);
  if (keep === null) {
    // the same script / language on both rows (a duet, a repeated echo): only rows in another script
    // than the song's go, pair by pair
    const song = expected?.script ? expected : detectTextLanguage(rows.map((r) => r.text).join('\n'));
    const drop = new Set<number>();
    for (const g of pairs) {
      const fits = g.filter((r) => scriptFits(scriptOf(r.text), song.script ?? null));
      if (fits.length && fits.length < g.length) for (const r of g) if (!fits.includes(r)) drop.add(r.i);
    }
    if (!drop.size) return lrc;
    return lines.filter((_, i) => !drop.has(i)).join('\n');
  }
  const drop = new Set<number>();
  for (const g of pairs) {
    const ordered = g.slice().sort((a, b) => a.i - b.i);
    const want = ordered[keep];
    const wantLang = detectTextLanguage(want.text);
    for (const r of ordered) {
      if (r === want) continue;
      // a row in the same script as the kept one in the same group (a short echo) stays when it can't be a translation
      if (r.text.toLowerCase() === want.text.toLowerCase()) continue;
      if (scriptOf(r.text) === wantLang.script && wantLang.script !== 'latin') continue;
      drop.add(r.i);
    }
  }
  if (!drop.size) return lrc;
  return lines.filter((_, i) => !drop.has(i)).join('\n');
}

/**
 * Plain lyrics written as "original line / translated line" in turn (two scripts alternating) → the
 * original lines. Same-script alternation (a Spanish song with English under each line) is left as it
 * is here: whole-text checks catch a translated version.
 */
export function stripAlternatingTranslation(plain: string, expected?: TextLanguage | null): string {
  const all = String(plain || '').split(/\r?\n/);
  const idx = all.map((l, i) => (l.trim() && /\p{L}/u.test(l) ? i : -1)).filter((i) => i >= 0);
  if (idx.length < 6) return plain;
  const scripts = idx.map((i) => scriptOf(all[i]));
  const differ = (a: Script | null, b: Script | null) => Boolean(a && b && a !== b && !(a === 'han' && b === 'kana') && !(a === 'kana' && b === 'han'));
  const pairs = Math.floor(idx.length / 2);
  if (pairs < 4) return plain;
  // one script on the even lines, another on the odd lines, nearly every time (a genuinely mixed song
  // switches script now and then, not on every single line)
  const main = (ss: Array<Script | null>) => {
    const n = new Map<Script, number>();
    for (const x of ss) if (x) n.set(x, (n.get(x) || 0) + 1);
    const top = [...n.entries()].sort((a, b) => b[1] - a[1])[0];
    return top && top[1] >= ss.length * 0.85 ? top[0] : null;
  };
  const evenS = main(scripts.filter((_, k) => k % 2 === 0));
  const oddS = main(scripts.filter((_, k) => k % 2 === 1));
  if (!differ(evenS, oddS)) return plain;
  let alternating = 0;
  for (let k = 0; k + 1 < idx.length; k += 2) if (differ(scripts[k], scripts[k + 1])) alternating++;
  if (alternating < pairs * 0.85) return plain;
  const even = idx.filter((_, k) => k % 2 === 0).map((i) => all[i]);
  const odd = idx.filter((_, k) => k % 2 === 1).map((i) => all[i]);
  const keep = pickOriginal(even, odd, expected, []) ?? 0;
  const drop = new Set(idx.filter((_, k) => k % 2 !== keep));
  return all.filter((_, i) => !drop.has(i)).join('\n');
}

/* ------------------------------------- speech-model answers ------------------------------------- */

/**
 * Speech-model answers for one window: an answer written mostly in a script that does not fit the
 * others' (a model that guessed the wrong language and translated) is dropped. With one answer, or a
 * tie, the song's language decides when it is known (a typed language or earlier windows). An answer
 * in the song's own script is never dropped.
 */
export function keepSongScriptMembers<M extends { weight: number; transcript: { words: ReadonlyArray<{ text: string }>; language?: string } }>(
  members: ReadonlyArray<M>,
  expected?: TextLanguage | null
): { kept: M[]; dropped: M[] } {
  const info = members.map((m) => {
    const text = m.transcript.words.map((w) => w.text).join(' ');
    const c = scriptCounts(text);
    const letters = Object.values(c).reduce((a, b) => a + (b || 0), 0);
    return { m, script: scriptOf(text), letters };
  });
  const votes = new Map<Script, number>();
  for (const x of info) if (x.script && x.letters >= 3) votes.set(x.script, (votes.get(x.script) || 0) + x.m.weight);
  const ranked = [...votes.entries()].sort((a, b) => b[1] - a[1]);
  let song: Script | null = null;
  if (ranked.length === 1) song = ranked[0][0];
  else if (ranked.length > 1) {
    const [a, b] = ranked;
    const clear = a[1] >= b[1] * 1.3;
    // the song's known script wins a close vote (and a lone model that disagrees with it)
    if (expected?.script && votes.has(expected.script) && (!clear || a[0] === expected.script)) song = expected.script;
    else if (clear) song = a[0];
    else song = expected?.script ?? null;
  }
  if (expected?.script && ranked.length === 1 && !scriptFits(ranked[0][0], expected.script)) {
    // only one script was heard and it is not the song's: keep it only when several models agree on it
    const agreeing = info.filter((x) => x.script === ranked[0][0]).length;
    song = agreeing >= 2 ? ranked[0][0] : expected.script;
  }
  if (!song) return { kept: members.slice(), dropped: [] };
  const kept: M[] = [];
  const dropped: M[] = [];
  for (const x of info) (x.script && x.letters >= 3 && !scriptFits(x.script, song) ? dropped : kept).push(x.m);
  return { kept, dropped };
}

/* ------------------------------------- timed lines ------------------------------------- */

const norm = (t: string) => String(t || '').toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '');

/** Sung units of a line: CJK / kana / Hangul characters, else Latin-ish syllables. */
function units(text: string): number {
  let cjk = 0;
  for (const ch of String(text || '')) if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u.test(ch)) cjk++;
  if (cjk) return cjk;
  const words = String(text || '').toLowerCase().split(/[^\p{L}']+/u).filter(Boolean);
  return words.reduce((n, w) => n + Math.max(1, (w.match(/[aeiouyáéíóúàèìòùäëïöüâêîôûãõ]+/g) || []).length), 0);
}

/**
 * The main script of timed lines, weighed by how long each line is sung: a translation squeezed in next to
 * the real lines (0.2 s) weighs next to nothing, whatever its character count.
 */
function timedMainScript(lines: ReadonlyArray<TimedLineLike>): Script | null {
  const n = new Map<Script, number>();
  for (const l of lines) {
    const s = scriptOf(l.text);
    if (!s || s === 'other') continue;
    n.set(s, (n.get(s) || 0) + Math.max(0.1, Math.min(15, l.end - l.start)));
  }
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

export interface TimedLineLike {
  text: string;
  start: number;
  end: number;
}

/**
 * Timed lines → without the lines that are translations of other lines. A line whose script does not fit
 * the song's goes when:
 *   - the official lyrics are known and do not contain it, or
 *   - it shares a time slot with a line in the song's script (starts within 0.25 s, or overlaps most of it), or
 *   - it is squeezed far shorter than its words could be sung (under 60 ms a character / syllable), or
 *   - the same foreign line is repeated within 3 s and it is short (an echo pair the merge kept).
 * Genuine lines in another script (a Korean verse in a mostly-English song) keep their own time and
 * length, so they stay. Without a song language nothing is removed.
 */
export function dropTranslationLines<L extends TimedLineLike>(
  lines: ReadonlyArray<L>,
  opts: { expected?: TextLanguage | null; official?: string | null } = {}
): { lines: L[]; dropped: number } {
  const list = lines.slice();
  if (list.length < 2) return { lines: list, dropped: 0 };
  const officialText = String(opts.official || '');
  const song: Script | null = opts.expected?.script ?? (officialText.trim() ? scriptOf(officialText) : null) ?? timedMainScript(list);
  if (!song) return { lines: list, dropped: 0 };
  const officialKeys = officialText.trim() ? new Set(officialText.split(/\r?\n/).map(norm).filter(Boolean)) : null;
  const officialAll = officialText.trim() ? norm(officialText) : '';
  const scripts = list.map((l) => scriptOf(l.text));
  const foreign = (i: number) => Boolean(scripts[i]) && !scriptFits(scripts[i], song) && scripts[i] !== 'latin';
  // a Latin line in a non-Latin song is only a translation when it sits on another line's slot
  const latinInOther = (i: number) => song !== 'latin' && scripts[i] === 'latin';
  const fits = (i: number) => !foreign(i) && !latinInOther(i);
  const drop = new Set<number>();
  for (let i = 0; i < list.length; i++) {
    if (fits(i)) continue;
    const l = list[i];
    const dur = Math.max(0, l.end - l.start);
    const sameSlot = list.some((o, j) => {
      if (j === i || !fits(j)) return false;
      if (Math.abs(o.start - l.start) <= 0.25) return true;
      const ov = Math.min(o.end, l.end) - Math.max(o.start, l.start);
      return ov > 0 && ov >= 0.6 * Math.max(0.05, Math.min(dur, o.end - o.start));
    });
    if (latinInOther(i)) {
      if (sameSlot) drop.add(i);
      continue;
    }
    const key = norm(l.text);
    if (officialKeys && key && !officialKeys.has(key) && !officialAll.includes(key)) {
      drop.add(i);
      continue;
    }
    if (officialKeys) continue;
    const squeezed = dur < 0.06 * Math.max(1, units(l.text));
    const echo = dur < 1 && list.some((o, j) => j !== i && foreign(j) && norm(o.text) === key && Math.abs(o.start - l.start) <= 3);
    if (sameSlot || squeezed || echo) drop.add(i);
  }
  if (!drop.size) return { lines: list, dropped: 0 };
  return { lines: list.filter((_, i) => !drop.has(i)), dropped: drop.size };
}

/**
 * Heard words → only those whose script fits the song's (for heard extras: a word the official lyrics
 * do not have, written in another script, is a translation, not an ad-lib). `allowedFrom` is the text
 * whose scripts are allowed (the official lyrics): every script making up >= 10 % of it, plus Latin.
 */
export function allowedScripts(allowedFrom: string): Set<Script> {
  const c = foldJapanese(scriptCounts(allowedFrom));
  const total = Object.values(c).reduce((a, b) => a + (b || 0), 0);
  const out = new Set<Script>(['latin']);
  if (!total) return out;
  for (const [s, v] of Object.entries(c) as Array<[Script, number]>) if (s !== 'other' && v / total >= 0.1) out.add(s);
  if (out.has('kana')) out.add('han');
  return out;
}

export function textFitsScripts(text: string, allowed: ReadonlySet<Script>): boolean {
  const s = scriptOf(text);
  return !s || s === 'other' || allowed.has(s);
}
