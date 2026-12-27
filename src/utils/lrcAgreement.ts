/**
 * Which synced version to trust when several sources answer (lyrics round 3, 2026-12-27).
 *
 * Lil Jon "Get Low" (user clip 1000035621): NetEase's LRC read closest to the heard words (its lines
 * glue the "you scared, you scared" ad-libs on), so it won on text, but at Shazam's position its
 * line times were ~3 s off: LRCLIB, LyricsPlus, lrcmux (Deezer) and Megalobiz all put "Drop that ass
 * to the floor" / "Let me see you get low" within 0.3 s of each other, NetEase 1.5–2.6 s away.
 *
 * Two pure checks used by the pin stage:
 *   - `lrcTimingAgreement`: each synced version's line times, inside the clip's window of the song
 *     (Shazam's position), compared with every other version's: a version whose lines read like the
 *     others' but sit at different times, while the others agree with each other, is an outlier and
 *     may not win on text alone;
 *   - `sameVersionTitle`: the version named exactly like Shazam's match ("No Idea (CHOPNOTSLOP
 *     REMIX)"), which is the recording that was fingerprinted, beats the album version's lyrics.
 */
import type { LrcEntry } from './syncCore';

/* ------------------------------------------------------------------------------------------ */
/* Exact version title                                                                        */
/* ------------------------------------------------------------------------------------------ */

const VERSION_WORD = /\b(remix|mix|sped ?up|slowed|reverb(?:ed)?|chopped|screwed|nightcore|version|edit|live|acoustic|extended|bootleg|flip|vip|rework|cover)\b/i;
const FEAT_TAG = /\s*[([][^)\]]*\b(feat\.?|ft\.?|with|from)\b[^)\]]*[)\]]/gi;

const alnum = (s: string) => s.toLowerCase().replace(/[^a-z0-9\u00c0-\uffff]+/g, '');

/** "Diamonds (Remix) [feat. Kanye West]" -> { base: "diamonds", tag: "remix" }; tag empty when the title names no version. */
export function versionTitleParts(title: string): { base: string; tag: string } {
  const t = String(title || '').replace(FEAT_TAG, ' ');
  const tags: string[] = [];
  let base = t.replace(/\s*[([]([^)\]]*)[)\]]/g, (m, inner: string) => {
    if (VERSION_WORD.test(inner)) tags.push(alnum(inner));
    return ' ';
  });
  // "Song - Sped Up", "Song - CHOPNOTSLOP Remix"
  const dash = base.match(/\s[-–]\s(.*)$/);
  if (dash && VERSION_WORD.test(dash[1])) {
    tags.push(alnum(dash[1]));
    base = base.slice(0, dash.index);
  }
  return { base: alnum(base), tag: tags.filter(Boolean).sort().join('+') };
}

/** `refTitle` is the very version `foundTitle` names (a remix / sped-up / live… version, not just the same song). */
export function sameVersionTitle(foundTitle: string, refTitle: string): boolean {
  const a = versionTitleParts(foundTitle);
  if (!a.tag || !a.base) return false;
  const b = versionTitleParts(refTitle);
  return a.base === b.base && a.tag === b.tag;
}

/* ------------------------------------------------------------------------------------------ */
/* Line-time agreement between synced versions                                                */
/* ------------------------------------------------------------------------------------------ */

// spellings sources disagree on ("dat ass", "feelin'", "ayy" / "aye" / "ay")
const SPELL: Record<string, string> = { dat: 'that', da: 'the', ya: 'ay', aye: 'ay', ayy: 'ay', ayye: 'ay', hey: 'ay', em: 'them', cuz: 'cause', cos: 'cause', gon: 'gonna', ima: 'imma' };

export function lineTokens(text: string): string[] {
  return String(text || '')
    .toLowerCase()
    .replace(/[’`]/g, "'")
    .replace(/\*+/g, '')
    .split(/[^a-z0-9'\u00c0-\uffff]+/)
    .map((w) => w.replace(/'/g, ''))
    .filter(Boolean)
    .map((w) => SPELL[w] || (w.length > 3 && w.endsWith('in') ? `${w}g` : w));
}

function lcsLen(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  let prev = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const cur = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    prev = cur;
  }
  return prev[b.length];
}

/** The two lines say the same thing: most of the shorter one's words, in order, are in the longer one. */
export function linesMatch(a: string[], b: string[]): boolean {
  const n = Math.min(a.length, b.length);
  if (n < 2) return false;
  return lcsLen(a, b) / n >= 0.6;
}

export interface VersionTiming {
  /** Other versions (distinct) whose lines agree with this one's times. */
  support: number;
  /** Other versions whose matching lines sit at clearly different times. */
  disagree: number;
  /** Disagrees with versions that agree with each other: must not win on text alone. */
  outlier: boolean;
}

export interface TimedVersion {
  source: string;
  entries: ReadonlyArray<LrcEntry> | null;
}

/**
 * Compares every synced version's line times inside the clip's window of the song (song seconds,
 * from Shazam's position and speed). Returns one verdict per version (same order); plain versions
 * get a neutral verdict.
 */
export function lrcTimingAgreement(
  versions: ReadonlyArray<TimedVersion>,
  at: { songSecAtClipStart: number; speed?: number | null; durationSec: number },
  opts: { agreeSec?: number; searchSec?: number } = {}
): VersionTiming[] {
  const speed = at.speed && at.speed > 0 ? at.speed : 1;
  const lo = at.songSecAtClipStart - 1.5 * speed;
  const hi = at.songSecAtClipStart + (at.durationSec + 1.5) * speed;
  const agreeSec = (opts.agreeSec ?? 0.75) * speed;
  const searchSec = (opts.searchSec ?? 6) * speed;
  const tok = versions.map((v) => (v.entries || []).map((e) => ({ t: e.time, w: lineTokens(e.text) })).filter((e) => e.w.length));
  // the same LRC answered twice (QQ listed twice) counts once
  const sig = tok.map((es) => es.slice(0, 40).map((e) => `${e.t.toFixed(2)}:${e.w.join(' ')}`).join('|'));
  const first = sig.map((s, i) => sig.indexOf(s) === i);
  const ratio = (i: number, j: number): { comparable: number; agree: number } => {
    let comparable = 0;
    let agree = 0;
    for (const a of tok[i]) {
      if (a.t < lo || a.t > hi || a.w.length < 2) continue;
      let best = Infinity;
      for (const b of tok[j]) {
        if (Math.abs(b.t - a.t) > searchSec) continue;
        if (linesMatch(a.w, b.w)) best = Math.min(best, Math.abs(b.t - a.t));
      }
      if (best === Infinity) continue;
      comparable++;
      if (best <= agreeSec) agree++;
    }
    return { comparable, agree };
  };
  const out: VersionTiming[] = versions.map(() => ({ support: 0, disagree: 0, outlier: false }));
  for (let i = 0; i < versions.length; i++) {
    if (!tok[i].length) continue;
    for (let j = 0; j < versions.length; j++) {
      if (i === j || !tok[j].length || !first[j] || sig[j] === sig[i]) continue;
      const ab = ratio(i, j);
      const ba = ratio(j, i);
      if (ab.comparable < 2 || ba.comparable < 2) continue;
      const r = Math.min(ab.agree / ab.comparable, ba.agree / ba.comparable);
      if (r >= 0.6) out[i].support++;
      else if (r < 0.34) out[i].disagree++;
    }
  }
  const maxSupport = Math.max(0, ...out.map((o) => o.support));
  for (const o of out) o.outlier = maxSupport >= 2 && o.disagree >= 2 && o.disagree > 2 * o.support && maxSupport > o.support + 1;
  return out;
}
