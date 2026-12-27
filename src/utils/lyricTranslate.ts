/**
 * "Translate lyrics" (2026-12-27, the user: "it's okay it has Asian or Spanish words ... I choose to
 * translate it to english or its selected language"). The official lyrics stay in their own language
 * (`line.text`); a translation is stored on each line (`translation` + `translationLang`) and the
 * video shows the original, the translation, or both, on the ORIGINAL timing (the line's span; the
 * translated words are spread over it by syllables). Free keyless translation through the server
 * (/api/translate: Google gtx, then MyMemory, then Lingva), cached.
 */
import type { LyricLine, LyricWord, LyricsTranslateSettings } from '../types/studio';
import { lineTokens, syllableWeight } from './excerptAlign';

export const TRANSLATE_LANGUAGES: Array<{ code: string; name: string }> = [
  { code: 'en', name: 'English' },
  { code: 'es', name: 'Spanish' },
  { code: 'fr', name: 'French' },
  { code: 'de', name: 'German' },
  { code: 'it', name: 'Italian' },
  { code: 'pt', name: 'Portuguese' },
  { code: 'ko', name: 'Korean' },
  { code: 'ja', name: 'Japanese' },
  { code: 'zh-CN', name: 'Chinese (Simplified)' },
  { code: 'zh-TW', name: 'Chinese (Traditional)' },
  { code: 'hi', name: 'Hindi' },
  { code: 'ar', name: 'Arabic' },
  { code: 'ru', name: 'Russian' },
  { code: 'tr', name: 'Turkish' },
  { code: 'id', name: 'Indonesian' },
  { code: 'vi', name: 'Vietnamese' },
  { code: 'th', name: 'Thai' },
  { code: 'tl', name: 'Filipino' },
  { code: 'nl', name: 'Dutch' },
  { code: 'pl', name: 'Polish' },
];

export const DEFAULT_TRANSLATE: LyricsTranslateSettings = { on: false, to: 'en', show: 'translated' };

export function translateSettingsOf(style: { lyricsTranslate?: Partial<LyricsTranslateSettings> | null } | null | undefined): LyricsTranslateSettings {
  const t = style?.lyricsTranslate || {};
  const show = t.show === 'original' || t.show === 'both' || t.show === 'translated' ? t.show : DEFAULT_TRANSLATE.show;
  return { on: t.on === true, to: typeof t.to === 'string' && /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(t.to) ? t.to : DEFAULT_TRANSLATE.to, show };
}

/** Words of `text` spread over [start, end] by syllables. */
function spread(text: string, start: number, end: number): LyricWord[] {
  const toks = lineTokens(text);
  if (!toks.length) return [];
  const w = toks.map(syllableWeight);
  const tot = w.reduce((a, b) => a + b, 0);
  const span = Math.max(0.1, end - start);
  let acc = 0;
  return toks.map((t, k) => {
    const s = start + (span * acc) / tot;
    acc += w[k];
    return { text: t, start: s, end: start + (span * acc) / tot };
  });
}

/**
 * The lines the video shows (display only; the project's lines are untouched). Lines without a
 * translation in the target language keep their original words.
 */
const shownCache = new WeakMap<LyricLine[], { sig: string; out: LyricLine[] }>();
export function translatedDisplayLyrics(lines: LyricLine[], cfg: LyricsTranslateSettings | null | undefined): LyricLine[] {
  if (!cfg?.on || cfg.show === 'original' || !Array.isArray(lines)) return lines;
  // (cached per lyrics array: the renderer asks every frame, and the hold step caches by array identity)
  const sig = `${cfg.to}|${cfg.show}|${lines.length}|${lines.map((l) => `${l.start},${l.end},${l.translation?.length ?? 0},${l.translationLang ?? ''},${l.words?.length ?? 0}`).join(';')}`;
  const hit = shownCache.get(lines);
  if (hit && hit.sig === sig) return hit.out;
  const out = shownUncached(lines, cfg);
  shownCache.set(lines, { sig, out });
  return out;
}

function shownUncached(lines: LyricLine[], cfg: LyricsTranslateSettings): LyricLine[] {
  let changed = false;
  const out = lines.map((l) => {
    const tr = l.translation && l.translationLang === cfg.to ? l.translation.trim() : '';
    if (!tr || tr.toLowerCase() === l.text.trim().toLowerCase()) return l;
    changed = true;
    const ws = Array.isArray(l.words) && l.words.length ? l.words : spread(l.text, l.start, l.end);
    // the translated words sung over the line's own sung span (first word start .. last word end)
    const s0 = ws.length ? ws[0].start : l.start;
    const e0 = ws.length ? Math.max(ws[ws.length - 1].end, s0 + 0.2) : l.end;
    if (cfg.show === 'translated') return { ...l, text: tr, words: spread(tr, s0, e0) };
    // both: the original words on their timing, then the translation shown with the last word
    const last = ws.length ? ws[ws.length - 1] : { start: s0, end: e0 };
    const trWords = lineTokens(`(${tr})`).map((t) => ({ text: t, start: last.start, end: Math.max(last.end, last.start + 0.05) }));
    return { ...l, text: `${l.text} (${tr})`, words: [...ws, ...trWords] };
  });
  return changed ? out : lines;
}

/** Lines still missing a translation in `to`. */
export function linesNeedingTranslation(lines: LyricLine[], to: string): LyricLine[] {
  return lines.filter((l) => l.text.trim() && !(l.translation && l.translationLang === to));
}

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
const memo = new Map<string, string>();

/**
 * Translate the lines (only those without a translation in `to`) through /api/translate; returns
 * new lines with `translation` / `translationLang` set. A line already in the target language keeps
 * its own words as its translation.
 */
export async function translateLines(lines: LyricLine[], to: string, fetchFn: FetchLike = fetch): Promise<{ lines: LyricLine[]; translated: number; provider: string }> {
  const need = linesNeedingTranslation(lines, to);
  const texts = [...new Set(need.map((l) => l.text.trim()))].filter((t) => !memo.has(`${to}|${t}`));
  let provider = 'cache';
  for (let i = 0; i < texts.length; i += 40) {
    const chunk = texts.slice(i, i + 40);
    const resp = await fetchFn('/api/translate', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ texts: chunk, to }) });
    const j = (await resp.json().catch(() => ({}))) as { translations?: string[]; provider?: string; error?: string };
    if (!resp.ok || !Array.isArray(j.translations) || j.translations.length !== chunk.length) throw new Error(j.error || `Translation failed (HTTP ${resp.status}).`);
    provider = j.provider || provider;
    chunk.forEach((t, k) => memo.set(`${to}|${t}`, String(j.translations![k] || '').trim() || t));
  }
  let translated = 0;
  const out = lines.map((l) => {
    if (!need.includes(l)) return l;
    const tr = memo.get(`${to}|${l.text.trim()}`);
    if (!tr) return l;
    translated++;
    return { ...l, translation: tr, translationLang: to };
  });
  return { lines: out, translated, provider };
}

/** Copy translations onto the current lines by line id (the lines may have been edited meanwhile). */
export function mergeTranslations(current: LyricLine[], translated: LyricLine[]): LyricLine[] {
  const byId = new Map(translated.map((l) => [l.id, l]));
  return current.map((l) => {
    const t = byId.get(l.id);
    return t && t.translation && t.text === l.text ? { ...l, translation: t.translation, translationLang: t.translationLang } : l;
  });
}

const DEFAULT_KEY = 'starplaylist.translateDefault.v1';
/** Batch-wide default for new imports ("Translate new songs to …"); off unless the user turned it on. */
export function loadTranslateDefault(): LyricsTranslateSettings {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(DEFAULT_KEY) : null;
    return raw ? translateSettingsOf({ lyricsTranslate: JSON.parse(raw) }) : { ...DEFAULT_TRANSLATE };
  } catch {
    return { ...DEFAULT_TRANSLATE };
  }
}
export function saveTranslateDefault(cfg: LyricsTranslateSettings): void {
  try {
    localStorage.setItem(DEFAULT_KEY, JSON.stringify(cfg));
  } catch {
    /* private mode */
  }
}

/** Turn translation on/off for a project: the setting plus any missing translations. */
export async function applyTranslation<P extends { lyrics: LyricLine[]; style: { lyricsTranslate?: LyricsTranslateSettings } }>(
  project: P,
  cfg: LyricsTranslateSettings,
  fetchFn: FetchLike = fetch
): Promise<{ project: P; translated: number; provider: string }> {
  const withCfg = { ...project, style: { ...project.style, lyricsTranslate: { ...cfg } } };
  if (!cfg.on || !project.lyrics.length) return { project: withCfg, translated: 0, provider: '' };
  const r = await translateLines(project.lyrics, cfg.to, fetchFn);
  return { project: { ...withCfg, lyrics: r.lines }, translated: r.translated, provider: r.provider };
}
