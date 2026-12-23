/**
 * Whisper hallucinations (2026-12-23, the user: Improve sync "removes all the words and says
 * 'thank you for listening'" / "Subtítulos por la comunidad de Subtitulado"). On music and
 * silence Whisper invents the captions it learned from subtitle files. They are never lyrics:
 * every Whisper answer (Groq, OpenRouter, WhisperX, on-device) is cleaned of them before it can
 * time or replace a single word.
 */

const norm = (t: string) =>
  String(t || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Phrases Whisper makes up (normalized: lower case, no accents or punctuation). */
const PHRASES: string[] = [
  // Spanish
  'subtitulos por la comunidad de amara org',
  'subtitulos por la comunidad de subtitulado',
  'subtitulos realizados por la comunidad de amara org',
  'subtitulado por la comunidad de amara org',
  'subtitulos por la comunidad',
  'subtitulos realizados por',
  'gracias por ver el video',
  'gracias por ver',
  'gracias por mirar',
  'suscribete al canal',
  'no olvides suscribirte',
  // English
  'thank you for watching',
  'thanks for watching',
  'thank you for listening',
  'thanks for listening',
  'thank you so much for watching',
  'please subscribe',
  'like and subscribe',
  'subscribe to my channel',
  'subtitles by the amara org community',
  'transcribed by',
  'transcription by',
  'subtitles by',
  'captions by',
  'see you in the next video',
  'see you next time',
  // Portuguese / French / German / Italian
  'legendas pela comunidade amara org',
  'obrigado por assistir',
  'sous titres realises par la communaute d amara org',
  'sous titrage',
  'merci d avoir regarde',
  'untertitel der amara org community',
  'untertitel im auftrag des zdf',
  'vielen dank fur ihre aufmerksamkeit',
  'sottotitoli creati dalla comunita amara org',
  'grazie per la visione',
  // Asian
  'ご視聴ありがとうございました',
  'チャンネル登録',
  '시청해주셔서 감사합니다',
  'mbc 뉴스',
  '请不吝点赞 订阅 转发 打赏支持明镜与点点栏目',
  '字幕由amara org社区提供',
  // bare credits
  'amara org',
];
const PHRASE_TOKENS = PHRASES.map((p) => norm(p).split(' ').filter(Boolean)).filter((p) => p.length);

/** Is this whole line / segment a made-up caption rather than something sung? */
export function isHallucinationText(text: string): boolean {
  const n = norm(text);
  if (!n) return false;
  return PHRASE_TOKENS.some((p) => {
    const joined = p.join(' ');
    // the phrase is most of the line (a real lyric that merely contains "thank you" stays)
    return n.includes(joined) && joined.length >= n.length * 0.6;
  });
}

/**
 * Drops runs of words that spell a made-up caption. Works on timed words of any shape that have
 * `text`, keeping everything else exactly as it was.
 */
export function dropHallucinatedWords<W extends { text: string }>(words: ReadonlyArray<W>): W[] {
  const toks = words.map((w) => norm(w.text));
  const drop = new Array<boolean>(words.length).fill(false);
  for (const p of PHRASE_TOKENS) {
    // CJK phrases are one token; compare joined text then
    for (let i = 0; i < toks.length; i++) {
      if (drop[i] || !toks[i]) continue;
      let k = 0;
      let j = i;
      let consumed = '';
      const target = p.join(' ');
      while (j < toks.length && consumed.length < target.length) {
        if (!toks[j]) {
          j++;
          continue;
        }
        consumed = consumed ? `${consumed} ${toks[j]}` : toks[j];
        j++;
        k++;
        if (!target.startsWith(consumed) && !target.replace(/ /g, '').startsWith(consumed.replace(/ /g, ''))) break;
      }
      const hit = consumed === target || consumed.replace(/ /g, '') === target.replace(/ /g, '');
      if (hit && k > 0) for (let x = i; x < j; x++) drop[x] = true;
    }
  }
  return words.filter((_, i) => !drop[i]);
}

/** Whisper segment signals that nothing was sung there (verbose_json fields). */
export function isSilentSegment(s: { no_speech_prob?: unknown; avg_logprob?: unknown; compression_ratio?: unknown; text?: unknown }): boolean {
  const ns = Number(s.no_speech_prob);
  const lp = Number(s.avg_logprob);
  const cr = Number(s.compression_ratio);
  if (Number.isFinite(cr) && cr > 2.6) return true; // looping repeats
  if (Number.isFinite(ns) && ns > 0.6 && (!Number.isFinite(lp) || lp < -0.8)) return true;
  return isHallucinationText(String(s.text || ''));
}
