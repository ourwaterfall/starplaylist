export const DEFAULT_BLUR_PROFANITY = true;

// Anchored whole-word profanity and masked-spelling patterns so clean words
// ("class", "hello", "cocktail", "shell", "bass", "scunthorpe", "therapist")
// never false-positive.
const CURSE_WORD_PATTERNS: readonly RegExp[] = [
  // fuck family + common censored variants (f*ck, f**k, phuck, fuk)
  /^(?:mother|motha|mutha|mf)?fuck(?:a|as|ed|er|ers|in|ing|ings|s|tard|tards|boy|boys|boi|bois|face|head|wit|off|ery)?$/,
  /^fuk(?:k|a|ed|er|in|ing|s)?$/,
  /^phuck(?:ed|er|in|ing|s)?$/,
  /^f[*@#$_-]+(?:c?k|u[*@#$_-]+k)(?:ed|er|ers|in|ing|s|a|as)?$/,
  /^fck(?:ed|er|ers|in|ing|s)?$/,
  /^wtf$/,
  /^stfu$/,

  // shit family
  /^(?:bull|dip|horse|bat|ape|chicken|dog|no)?shit(?:e|s|ty|tier|tiest|ting|ted|ter|ters|head|heads|hole|holes|show|post|stain|face)?$/,
  /^s(?:h[*@#$_-]+t|[*@#$_-]+it|[*@#$_-]+t)(?:ty|ting|ted|ter|s|head|hole)?$/,

  // bitch family
  /^bitch(?:es|ed|ing|in|y|ier|iest|ass)?$/,
  /^b(?:[*@#$_-]+tch|i[*@#$_-]+ch)(?:es|ed|ing|in|y)?$/,

  // ass family (strictly anchored so class/glass/bass/pass/assume stay clean)
  /^(?:dumb|jack|bad|fat|smart|hard|punk|candy|bitch|lazy|broke|dead|tight|half|lame)?ass(?:es|hole|holes|hat|hats|wipe|wipes|clown|face)?$/,
  /^a[*@#$_-]+s(?:hole|holes|es)?$/,

  // dick & cock families (cocktail/peacock/cockpit stay clean)
  /^dick(?:s|head|heads|weed|wad|face|bag)?$/,
  /^d[*@#$_-]+ck(?:s|head|heads)?$/,
  /^cock(?:s|sucker|suckers|sucking|head|heads|block|blocking|blocked)?$/,
  /^c[*@#$_-]+(?:ck|nt)(?:s)?$/,

  // pussy, cunt, whore, slut, bastard, slurs
  /^puss(?:y|ies)$/,
  /^p[*@#$_-]+ss(?:y|ies)$/,
  /^cunt(?:s|y)?$/,
  /^whor(?:e|es|ed|ing|ish)$/,
  /^slut(?:s|ty|tier|tiest)?$/,
  /^bastard(?:s|ized)?$/,
  /^nigg(?:a|as|ah|ahs|er|ers)$/,
  /^n[*@#$_-]+gg(?:a|as|er|ers)$/,
  /^fag(?:s|got|gots|gotry|gy)?$/,
  /^twat(?:s)?$/,
  /^wanker(?:s)?$/,
  /^bollocks$/,
  /^douche(?:bag|bags)?$/,
  /^skank(?:s|y)?$/,
  /^thot(?:s)?$/,
  /^hoe(?:s)?$/,

  // damn / goddamn
  /^(?:god)?damn(?:ed|it|s)?$/,
  /^dammit$/,
];

const EDGE_STRIP_RE = /^[^a-zA-Z0-9*@$#]+|[^a-zA-Z0-9*@$#]+$/g;

function normalizeSubToken(raw: string): string {
  const cleaned = raw
    .replace(/[\u2018\u2019\u2032`]/g, "'")
    .trim()
    .replace(EDGE_STRIP_RE, '')
    .toLowerCase();
  if (!cleaned) return '';
  // Strip trailing possessive/contraction apostrophe suffixes without harming stem
  return cleaned.replace(/'s$/i, '').replace(/'+$/g, '');
}

function matchesCurseSubToken(sub: string): boolean {
  const w = normalizeSubToken(sub);
  if (!w) return false;
  for (let i = 0; i < CURSE_WORD_PATTERNS.length; i++) {
    if (CURSE_WORD_PATTERNS[i].test(w)) return true;
  }
  return false;
}

/**
 * Returns true if the given lyric word or short token is a curse word
 * (handles punctuation, smart quotes, case variations, and masked spellings like f*ck).
 */
export function isCurseWord(token: string): boolean {
  if (!token) return false;
  const trimmed = token.trim();
  if (!trimmed) return false;

  // Check the unified token first (handles compounds like "bullshit" or "dumbass")
  const compact = normalizeSubToken(trimmed);
  if (compact && matchesCurseSubToken(compact)) {
    return true;
  }

  // Also check hyphenated/slashed sub-parts (e.g. "bitch-ass", "fuck/shit")
  const parts = trimmed.split(/[-/—–]+/).filter(Boolean);
  if (parts.length > 1) {
    for (const part of parts) {
      if (matchesCurseSubToken(part)) return true;
    }
  }
  return false;
}

/** Checks whether a lyric word should be visually blurred based on user setting (default ON). */
export function shouldBlurLyricWord(token: string, blurProfanity = true): boolean {
  if (blurProfanity === false) return false;
  return isCurseWord(token);
}

/** Checks whether any whitespace-separated word in a lyric line contains a curse word. */
export function containsCurseWord(lineText: string, blurProfanity = true): boolean {
  if (blurProfanity === false || !lineText) return false;
  const words = lineText.trim().split(/\s+/).filter(Boolean);
  for (const w of words) {
    if (isCurseWord(w)) return true;
  }
  return false;
}

export function computeProfanityBlurPx(fontPx: number): number {
  const safePx = Number.isFinite(fontPx) ? Math.max(8, fontPx) : 48;
  return Math.max(7, Math.min(72, Math.round(safePx * 0.24)));
}

function maskSingleCursePart(part: string): string {
  const leadMatch = part.match(/^([^a-zA-Z0-9*@$#]*)/);
  const trailMatch = part.match(/([^a-zA-Z0-9*@$#]*)$/);
  const leading = leadMatch ? leadMatch[1] : '';
  const trailing = trailMatch ? trailMatch[1] : '';
  const coreEnd = part.length - trailing.length;
  const core = coreEnd > leading.length ? part.slice(leading.length, coreEnd) : '';
  if (!core) return part;
  if (!matchesCurseSubToken(core)) return part;
  return `${leading}${core.charAt(0)}-${trailing}`;
}

/**
 * Replaces a curse word token with its first letter followed by a dash (e.g. "bitch" -> "b-",
 * "BITCH!" -> "B-!", "bitch-ass" -> "b--a-"), preserving case, punctuation, and clean words.
 */
export function maskCurseWord(token: string): string {
  if (!token) return token;
  if (!isCurseWord(token)) return token;

  // Handle slash or hyphenated compounds part-by-part (e.g. "bitch-ass" -> "b--a-", "fuck/shit" -> "f-/s-")
  if (/[-/—–]/.test(token)) {
    const pieces = token.split(/([-/—–]+)/);
    let maskedAny = false;
    const out = pieces.map((piece) => {
      if (!piece || /^[-/—–]+$/.test(piece)) return piece;
      const next = maskSingleCursePart(piece);
      if (next !== piece) maskedAny = true;
      return next;
    });
    if (maskedAny) return out.join('');
  }

  // Fallback for unified match (including edge punctuation)
  const leadMatch = token.match(/^([^a-zA-Z0-9*@$#]*)/);
  const trailMatch = token.match(/([^a-zA-Z0-9*@$#]*)$/);
  const leading = leadMatch ? leadMatch[1] : '';
  const trailing = trailMatch ? trailMatch[1] : '';
  const coreEnd = token.length - trailing.length;
  const core = coreEnd > leading.length ? token.slice(leading.length, coreEnd) : token;
  return `${leading}${core.charAt(0)}-${trailing}`;
}

/**
 * Replaces every curse word inside a lyric line with dashed shorthand (e.g. "b-"),
 * preserving exact whitespace and punctuation.
 */
export function maskProfanityInText(text: string, enabled = true): string {
  if (!text || enabled === false) return text;
  return text
    .split(/(\s+)/)
    .map((part) => (/^\s+$/.test(part) ? part : maskCurseWord(part)))
    .join('');
}

function setCtxLetterSpacing(ctx: CanvasRenderingContext2D, value: string) {
  if ('letterSpacing' in ctx) {
    (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = value;
  }
}

export interface DrawBlurredTokenOptions {
  font: string;
  fontPx: number;
  color: string;
  textAlign?: CanvasTextAlign;
  textBaseline?: CanvasTextBaseline;
  letterSpacing?: string;
  scaleX?: number;
  scaleY?: number;
  strokeWidth?: number;
  shadowColor?: string;
  shadowBlur?: number;
}

/**
 * Draws a censored curse word crisply as dashed shorthand (e.g. "b-", "f-"),
 * preserving font, color, scale, alignment, stroke, and shadow without blurring.
 */
export function drawBlurredTextToken(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  opts: DrawBlurredTokenOptions
): void {
  if (!text) return;
  const masked = maskCurseWord(text);
  const align = opts.textAlign ?? 'left';
  const baseline = opts.textBaseline ?? 'alphabetic';
  const spacing = opts.letterSpacing ?? '0px';
  const strokeW = opts.strokeWidth ?? 0;
  const sx = opts.scaleX ?? 1;
  const sy = opts.scaleY ?? 1;

  ctx.save();
  ctx.font = opts.font;
  setCtxLetterSpacing(ctx, spacing);
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.fillStyle = opts.color;
  if (opts.shadowColor && opts.shadowBlur) {
    ctx.shadowColor = opts.shadowColor;
    ctx.shadowBlur = opts.shadowBlur;
  }
  ctx.translate(x, y);
  if (sx !== 1 || sy !== 1) ctx.scale(sx, sy);
  ctx.fillText(masked, 0, 0);
  if (strokeW > 0) {
    ctx.lineWidth = strokeW;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = opts.color;
    ctx.strokeText(masked, 0, 0);
  }
  ctx.restore();
}

