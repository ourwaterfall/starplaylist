/**
 * vibey v1 "effect director": decides which enabled effect each lyric part gets.
 *
 * Two modes:
 *  - Automatic (default): an AI-style director reads the lyric (line length, how fast it is sung,
 *    pauses / section starts, chorus repeats, emphatic words, held last words) and, when the song's
 *    beats are known, how many words land on a beat. It scores every ENABLED effect for each part
 *    (shape fit x intensity matched to the line's energy x the original / 2nd-video balance x
 *    variety x a seeded random draw) and keeps professional pacing: never the same effect twice in
 *    a row, nothing over-used, calmer effects for long lines, bigger hits on high-energy lines and
 *    section starts, a repeated chorus line often keeping its first look. The seed mixes the lyric
 *    text with the style's seed, so one video is stable across preview and export (and every reload)
 *    but two different songs get different orders; "Shuffle" just changes the style seed.
 *  - Custom: the user's ordered sequence of effects is used in turn (cycling), and any part can be
 *    pinned to a specific effect. Pins also win in Automatic mode.
 * Only enabled effects (weight > 0) are ever used, except the legacy "same effect on every line"
 * setting, which forces its one effect.
 *
 * Pure and DOM-free (unit-tested). Imports only types from vibeyV1Style.ts (no runtime cycle).
 */
import type { VibeyEffect } from './vibeyV1Style';

/** Effects that came with vibey v1. */
export const VIBEY_ORIG_EFFECTS = ['big', 'script', 'type', 'stack', 'single', 'italic', 'fade'] as const;
/** Effects recreated from the 2nd reference video. */
export const VIBEY_REF_EFFECTS = ['slam', 'outline', 'scatter', 'corner', 'build', 'caps', 'band', 'stutter', 'spell'] as const;
/** Effects from the 3rd reference video (1000033510): natlusmd-style random words, camera focus. */
export const VIBEY_REF3_EFFECTS = ['natlus', 'camera'] as const;
/** A second pass over the 2nd (red / black) reference video: its own six looks. */
export const VIBEY_RED_PASS_EFFECTS = ['words', 'walk', 'serif', 'redOutline', 'left', 'redStutter'] as const;

export interface VibeyEffectInfo {
  id: VibeyEffect;
  label: string;
  /** 'orig' = vibey v1's own, 'ref' = from the 2nd video, 'ref3' = from the 3rd video, 'red' = the
   * second pass over the 2nd (red / black) video ('ref3' and 'red' count as 'ref' in the mix). */
  family: 'orig' | 'ref' | 'ref3' | 'red';
  /** Effects picker group: giant words, whole lines, or words one at a time / placed. */
  group: 'big' | 'lines' | 'words';
  /** 1 calm .. 3 big hit. */
  intensity: number;
  /** The settings key of its weight (0 = off). */
  weightKey: string;
  hint: string;
}

export const VIBEY_EFFECT_INFO: VibeyEffectInfo[] = [
  { id: 'big', label: 'Big words', family: 'orig', intensity: 3, weightKey: 'wBig', group: 'big', hint: 'Giant capitals filling the frame, one word at a time.' },
  { id: 'script', label: 'Script words', family: 'orig', intensity: 2, weightKey: 'wScript', group: 'big', hint: 'A script word over a see-through giant word.' },
  { id: 'type', label: 'Typed lines', family: 'orig', intensity: 1, weightKey: 'wType', group: 'lines', hint: 'Lines typing in letter by letter, zooming in.' },
  { id: 'stack', label: 'Stacked words', family: 'orig', intensity: 2, weightKey: 'wStack', group: 'words', hint: 'Condensed words stacking up in rows.' },
  { id: 'single', label: 'Single words', family: 'orig', intensity: 2, weightKey: 'wSingle', group: 'words', hint: 'One condensed word at a time, centred.' },
  { id: 'italic', label: 'Italic lines', family: 'orig', intensity: 1, weightKey: 'wItalic', group: 'lines', hint: 'A bold italic line building word by word.' },
  { id: 'fade', label: 'Fading rows', family: 'orig', intensity: 1, weightKey: 'wFade', group: 'lines', hint: 'Soft serif rows fading in word by word.' },
  { id: 'slam', label: 'Motion-blur slam', family: 'ref', intensity: 3, weightKey: 'wSlam', group: 'big', hint: 'One giant word per beat, smearing in with motion blur, then slowly pushing in.' },
  { id: 'outline', label: 'Outline + fill stack', family: 'ref', intensity: 2, weightKey: 'wOutline', group: 'big', hint: 'An outlined giant word, the next one rising in filled below it.' },
  { id: 'scatter', label: 'Scattered words', family: 'ref', intensity: 2, weightKey: 'wScatter', group: 'words', hint: 'One word at a time, each in a new spot on the screen.' },
  { id: 'corner', label: 'Corner stack + side tag', family: 'ref', intensity: 2, weightKey: 'wCorner', group: 'words', hint: 'Words stacking from the top left, a heavy last word, and a sideways tag sliding in on the right.' },
  { id: 'build', label: 'Word build', family: 'ref', intensity: 1, weightKey: 'wBuild', group: 'lines', hint: 'A lower-case line building word by word, each word softly fading in.' },
  { id: 'caps', label: 'Caps build + flash', family: 'ref', intensity: 3, weightKey: 'wCaps', group: 'lines', hint: 'An upper-case line building word by word, its strongest word flashing giant for a beat.' },
  { id: 'band', label: 'Slit band', family: 'ref', intensity: 2, weightKey: 'wBand', group: 'lines', hint: 'A band slices open across the last frame and the new line builds inside it.' },
  { id: 'stutter', label: 'Letter stutter', family: 'ref', intensity: 3, weightKey: 'wStutter', group: 'big', hint: 'A held last word stutters through its letters on the beat, then fades out.' },
  { id: 'spell', label: 'Letter fade', family: 'ref', intensity: 1, weightKey: 'wSpell', group: 'lines', hint: 'Bold words whose letters fade in one after another.' },
  { id: 'natlus', label: 'Random words (natlusmd)', family: 'ref3', intensity: 2, weightKey: 'wNatlus', group: 'words', hint: 'natlusmd v1 for a line: each word appears as it is sung at its own random spot and size (spread out, never overlapping) in Arial Narrow, sliding in from the left, right, top or bottom, and every word stays until the line ends.' },
  { id: 'camera', label: 'Camera focus', family: 'ref3', intensity: 1, weightKey: 'wCamera', group: 'lines', hint: 'A normal line; a camera zooms in on the word being sung and glides to the next one, then zooms back out when the next line uses another effect.' },
  { id: 'words', label: 'Word-by-word line', family: 'red', group: 'lines', intensity: 1, weightKey: 'wWords', hint: 'A small bold line building word by word; a repeated line comes back in CAPS with one-frame flashes, long words stretch-snap.' },
  { id: 'walk', label: 'Scattered words (in place)', family: 'red', group: 'words', intensity: 2, weightKey: 'wWalk', hint: 'One small word at a time, each where it sits in the line, the colours swapping.' },
  { id: 'serif', label: 'Big serif words', family: 'red', group: 'big', intensity: 3, weightKey: 'wSerif', hint: 'Heavy condensed serif capitals with a blur or a vertical smear coming in.' },
  { id: 'redOutline', label: 'Outline + filled + band', family: 'red', group: 'big', intensity: 2, weightKey: 'wRedOutline', hint: 'An outline-only serif word on top, a filled one under it, more words in a band across the middle.' },
  { id: 'left', label: 'Left stack + side panel', family: 'red', group: 'words', intensity: 2, weightKey: 'wLeft', hint: 'Bold soft serif rows from the top left, the last big in CAPS; the final word turned 90° in a side panel that sweeps across at the end.' },
  { id: 'redStutter', label: 'Held-word stutter', family: 'red', group: 'big', intensity: 3, weightKey: 'wRedStutter', hint: 'A held big serif word flickers through its letters (A, MA, AN), the colours swapping on each beat.' },
];

export const VIBEY_ALL_EFFECTS: VibeyEffect[] = VIBEY_EFFECT_INFO.map((e) => e.id);
export const vibeyEffectInfo = (id: string) => VIBEY_EFFECT_INFO.find((e) => e.id === id);

/** One lyric part as the director sees it. */
export interface VibeyPartInfo {
  n: number;
  start: number;
  end: number;
  /** Silence before / after the part (s); Infinity at the ends of the song. */
  gapBefore: number;
  gapAfter: number;
  /** How long the last word holds (sung + held until the next part), s. */
  lastHold: number;
  /** Normalised text (lower case, letters / digits / spaces). */
  key: string;
  /** Raw words (for emphasis). */
  words: string[];
  /** Word start times. */
  starts: number[];
}

export interface VibeyPin {
  /** Part index. */
  i: number;
  /** The part's text when it was pinned (first 40 normalised chars); a pin whose text changed is ignored. '' = any text. */
  t: string;
  fx: string;
}

export interface VibeyDirectorInput {
  mode: 'auto' | 'custom';
  /** Legacy "same effect on every line" ('auto' = off). */
  only: string;
  /** Weight per effect (0 = disabled). */
  weights: Record<string, number>;
  /** Share of 2nd-video effects, 0..100. */
  refMix: number;
  order: string[];
  pins: VibeyPin[];
  seed: number;
  beats?: number[] | null;
}

export interface VibeyDirection {
  effect: VibeyEffect;
  /** Why (shown in the panel). */
  reason: string;
  /** Pinned by the user. */
  pinned?: boolean;
  /** Energy 0..1 the director read for the part. */
  energy: number;
}

// ---- helpers ---------------------------------------------------------------------------------------

function hash(seed: number, a: number, b = 0): number {
  let h = Math.imul((seed | 0) ^ 0x2f6b1d3, 0x9e3779b1) ^ Math.imul((a | 0) + 0x7f4a7c15, 0x85ebca77) ^ Math.imul((b | 0) + 0x165667b1, 0xc2b2ae3d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** FNV-1a of a string (the lyric's own seed). */
export function vibeyTextHash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function vibeyPartKey(words: string[]): string {
  return words
    .join(' ')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Pin text tag of a part. */
export const vibeyPinTag = (key: string) => key.slice(0, 40);

/**
 * How well a part's shape suits an effect (0 = never in Automatic). n = words, spw = seconds per
 * word, hold = how long the last word holds.
 */
export function vibeyFit(effect: VibeyEffect, n: number, spw: number, hold: number): number {
  const slowish = spw >= 0.25 ? 1.2 : spw < 0.15 ? 0.5 : 1;
  switch (effect) {
    case 'big':
      return (n <= 2 ? 2.2 : n <= 4 ? 1.5 : n <= 6 ? 0.7 : 0.3) * slowish;
    case 'script':
      return n <= 2 ? 1.8 : n <= 4 ? 1.0 : n <= 6 ? 0.35 : 0;
    case 'single':
      return (n <= 3 ? 1.0 : n <= 6 ? 0.9 : 0.4) * (spw < 0.15 ? 0.5 : 1);
    case 'stack':
      return n < 2 ? 0 : n <= 7 ? 1.0 : 0.5;
    case 'type':
      return n <= 2 ? 0.5 : n <= 8 ? 1.0 : 0.9;
    case 'italic':
      return n <= 2 ? 0.3 : n <= 8 ? 1.0 : 0.9;
    case 'fade':
      return n <= 2 ? 0.2 : n <= 9 ? 1.2 : 0.8;
    case 'slam':
      return (n <= 2 ? 2.0 : n <= 4 ? 1.2 : n <= 6 ? 0.45 : 0.1) * slowish;
    case 'outline':
      return n === 2 ? 2.0 : n === 3 ? 1.4 : n === 1 ? 0.5 : n === 4 ? 0.7 : 0.05;
    case 'scatter':
      return (n <= 2 ? 0.7 : n <= 5 ? 1.3 : n <= 7 ? 0.7 : 0.25) * (spw < 0.15 ? 0.5 : 1);
    case 'corner':
      return n < 3 ? 0.1 : n <= 5 ? 1.7 : n <= 6 ? 0.9 : 0.1;
    case 'build':
      return n <= 2 ? 0.3 : n <= 9 ? 1.1 : 1.0;
    case 'caps':
      return n <= 2 ? 0.3 : n <= 7 ? 1.2 : 0.6;
    case 'band':
      return n <= 1 ? 0.3 : n <= 6 ? 1.0 : 0.45;
    case 'stutter':
      return (n <= 3 ? 1.4 : n <= 5 ? 0.6 : 0.05) * (hold >= 0.8 ? 1.5 : hold >= 0.5 ? 0.7 : 0.08);
    case 'spell':
      return n <= 3 ? 1.3 : n <= 5 ? 0.8 : 0.15;
    case 'natlus':
      return (n <= 1 ? 0.4 : n <= 6 ? 1.3 : n <= 8 ? 0.7 : 0.25) * (spw < 0.15 ? 0.5 : 1);
    case 'camera':
      // the camera needs time on each word to read as a move
      return (n <= 1 ? 0.15 : n <= 7 ? 1.2 : 0.6) * (spw < 0.18 ? 0.35 : spw >= 0.3 ? 1.2 : 1);
    case 'words':
      return n <= 2 ? 0.7 : n <= 9 ? 1.0 : 0.8;
    case 'walk':
      return (n < 3 ? 0.25 : n <= 8 ? 1.1 : 0.4) * (spw < 0.15 ? 0.5 : 1);
    case 'serif':
      return (n <= 2 ? 2.0 : n <= 4 ? 1.3 : n <= 6 ? 0.6 : 0.25) * slowish;
    case 'redOutline':
      return n === 2 ? 2.0 : n === 3 ? 1.5 : n === 1 ? 0.2 : n <= 5 ? 0.5 : 0;
    case 'left':
      return n < 2 ? 0 : n <= 6 ? 1.2 : 0.3;
    case 'redStutter':
      return (n <= 2 ? 1.6 : n <= 3 ? 0.6 : 0) * (hold >= 0.8 ? 1.5 : hold >= 0.5 ? 0.8 : 0.1);
    default:
      return 0.5;
  }
}

/**
 * Energy (0..1) of every part: how fast it is sung (ranked within the song), how short and
 * punchy it is, chorus repeats, emphatic words (!, ALL CAPS, long words) and, with beats, how many words land on a beat.
 */
export function vibeyEnergies(parts: VibeyPartInfo[], beats?: number[] | null): number[] {
  const n = parts.length;
  if (!n) return [];
  const wps = parts.map((p) => p.n / Math.max(0.35, p.end - p.start));
  const order = wps.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const rank = new Array<number>(n).fill(0.5);
  order.forEach(([, i], r) => (rank[i] = n > 1 ? r / (n - 1) : 0.5));
  const counts = new Map<string, number>();
  for (const p of parts) counts.set(p.key, (counts.get(p.key) ?? 0) + 1);
  const bs = Array.isArray(beats) && beats.length > 4 ? beats : null;
  const onBeat = (t: number) => {
    if (!bs) return false;
    let lo = 0;
    let hi = bs.length - 1;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (bs[m] < t) lo = m + 1;
      else hi = m;
    }
    return Math.abs(bs[lo] - t) <= 0.07 || (lo > 0 && Math.abs(bs[lo - 1] - t) <= 0.07);
  };
  const raw = parts.map((p, i) => {
    const chorus = (counts.get(p.key) ?? 0) > 1 && p.key.length > 2 ? 1 : 0;
    const emph = p.words.some((w) => /!/.test(w) || (/\p{Lu}{3,}/u.test(w) && w === w.toUpperCase()) || w.replace(/[^\p{L}]/gu, '').length >= 8) ? 1 : 0;
    const beat = bs ? p.starts.filter(onBeat).length / Math.max(1, p.starts.length) : 0.5;
    // short lines with held words are punches (ALL NIGHT), fast dense lines are energetic too
    const punch = p.n <= 2 ? 1 : p.n <= 3 ? 0.75 : p.n <= 5 ? 0.35 : 0;
    const e = 0.3 * rank[i] + 0.3 * punch + 0.15 * chorus + 0.1 * emph + 0.15 * beat;
    return Math.max(0, Math.min(1, e));
  });
  // spread over the song: every video gets its calm parts and its hits
  const ro = raw.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const rr = new Array<number>(n).fill(0.5);
  ro.forEach(([, i], r) => (rr[i] = n > 1 ? r / (n - 1) : 0.5));
  return raw.map((v, i) => 0.45 * v + 0.55 * rr[i]);
}

/** The effects the director may use. */
export function vibeyEnabledEffects(weights: Record<string, number>): VibeyEffect[] {
  return VIBEY_EFFECT_INFO.filter((e) => (weights[e.id] ?? 0) > 0).map((e) => e.id);
}

/**
 * Decides the effect of every part. Deterministic for the same parts, settings and seed.
 */
export function vibeyDirect(parts: VibeyPartInfo[], o: VibeyDirectorInput): VibeyDirection[] {
  const energies = vibeyEnergies(parts, o.beats);
  if (o.only && o.only !== 'auto' && VIBEY_ALL_EFFECTS.includes(o.only as VibeyEffect)) {
    return parts.map((_, i) => ({ effect: o.only as VibeyEffect, reason: 'same effect on every line', energy: energies[i] }));
  }
  const enabled = vibeyEnabledEffects(o.weights);
  const pool: VibeyEffect[] = enabled.length ? enabled : ['type'];
  const info = new Map(VIBEY_EFFECT_INFO.map((e) => [e.id, e]));
  const r = Math.max(0, Math.min(1, o.refMix / 100));
  const hasOrig = pool.some((e) => info.get(e)!.family === 'orig');
  const hasRef = pool.some((e) => info.get(e)!.family !== 'orig');
  const order = (o.order ?? []).filter((e): e is VibeyEffect => pool.includes(e as VibeyEffect) && enabled.includes(e as VibeyEffect));
  const pinFor = (i: number, key: string): VibeyEffect | null => {
    const p = (o.pins ?? []).find((x) => x.i === i);
    if (!p) return null;
    if (p.t && p.t !== vibeyPinTag(key)) return null;
    return enabled.includes(p.fx as VibeyEffect) ? (p.fx as VibeyEffect) : null;
  };

  const out: VibeyDirection[] = [];
  const uses = new Map<VibeyEffect, number>();
  let refCount = 0;
  let total = 0;
  const firstLook = new Map<string, VibeyEffect>();
  let cycle = 0;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    const e = energies[i];
    const prev = out[i - 1]?.effect ?? null;
    let pick: VibeyEffect | null = null;
    let reason = '';
    let pinned = false;
    const pin = pinFor(i, p.key);
    if (pin) {
      pick = pin;
      reason = 'you picked it';
      pinned = true;
    } else if (o.mode === 'custom' && order.length) {
      pick = order[cycle % order.length];
      cycle++;
      reason = `your order, step ${((cycle - 1) % order.length) + 1}`;
    } else {
      const spw = Math.max(0.05, p.end - p.start) / Math.max(1, p.n);
      const sectionStart = i === 0 || p.gapBefore >= 1.8;
      const long = p.n >= 7;
      // target intensity 1..3 from the energy; long lines are kept calm so they stay readable
      let target = 1 + 2 * e;
      if (sectionStart && !long) target = Math.min(3, target + 0.4);
      if (long) target = Math.min(target, 1.5);
      // a repeated chorus line often keeps its first look (when it is not the line just before)
      const seen = firstLook.get(p.key);
      if (seen && seen !== prev && pool.includes(seen) && hash(o.seed, i, 991) < 0.55 && vibeyFit(seen, p.n, spw, p.lastHold) > 0.3) {
        pick = seen;
        reason = 'chorus repeat, same look as before';
      } else {
        const refShare = total ? refCount / total : r;
        let best = -1;
        for (let k = 0; k < pool.length; k++) {
          const fx = pool[k];
          const meta = info.get(fx)!;
          const fit = vibeyFit(fx, p.n, spw, p.lastHold);
          if (fit <= 0) continue;
          const match = Math.exp(-((meta.intensity - target) * (meta.intensity - target)) / 0.9);
          // keep the original / 2nd-video balance near the slider
          let fam = 1;
          if (hasOrig && hasRef) {
            const isRef = meta.family !== 'orig';
            const want = isRef ? r : 1 - r;
            const have = isRef ? refShare : 1 - refShare;
            fam = want <= 0 ? 0 : Math.max(0.05, want * (1 + 2.2 * (want - have)));
          }
          let novelty = 1;
          if (fx === prev) novelty = 0.001;
          else if (out[i - 2]?.effect === fx) novelty = 0.4;
          else if (out[i - 3]?.effect === fx) novelty = 0.7;
          // spread the song over many effects: each earlier use makes an effect a little less likely
          const used = uses.get(fx) ?? 0;
          novelty /= 1 + 0.45 * used;
          if (used > 1 && used / Math.max(1, total) > 2.4 / pool.length) novelty *= 0.55;
          if (sectionStart && (fx === 'band' || fx === 'slam' || fx === 'outline' || fx === 'redOutline')) novelty *= 1.3;
          // a held last word before a pause (or the end) is the stutter's moment
          if ((fx === 'stutter' || fx === 'redStutter') && p.lastHold >= 1 && p.gapAfter >= 1.2) novelty *= 1.8;
          // the user's own weights still lean the mix (50 = neutral)
          const uw = Math.max(0.2, (o.weights[fx] ?? 50) / 50);
          const score = fit * match * fam * novelty * uw * (0.55 + 0.9 * hash(o.seed, i, k + 1));
          if (score > best) {
            best = score;
            pick = fx;
          }
        }
        if (pick) {
          const why: string[] = [];
          if (sectionStart) why.push(i === 0 ? 'opening line' : 'new section after a pause');
          if (long) why.push('long line, kept calm and readable');
          else if (p.n <= 2) why.push('short punchy line');
          if (e >= 0.7) why.push('high energy');
          else if (e <= 0.3) why.push('laid-back part');
          if (pick === 'stutter' || pick === 'redStutter') why.push('held last word');
          reason = why.join(', ') || 'balanced mix';
        }
      }
    }
    const fx = pick ?? pool[0];
    out.push({ effect: fx, reason, pinned: pinned || undefined, energy: e });
    uses.set(fx, (uses.get(fx) ?? 0) + 1);
    total++;
    if (info.get(fx)!.family !== 'orig') refCount++;
    if (!firstLook.has(p.key)) firstLook.set(p.key, fx);
  }
  return out;
}
