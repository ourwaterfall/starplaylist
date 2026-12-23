/**
 * Symbols invert in sync with word finishers (2026-12-23, the user, "for the last time": "the symbols
 * still won't invert on word finishers with the -/~ etc ... when a word is doing word finishers it
 * should be inverting ... rather than waiting for a full word to be typed").
 *
 * Every check here runs on frames IN THE MIDDLE of a word finisher ("per-", "perfect~", the word only
 * partly typed), for every finisher mark (- ~ … — and a custom one) and checks that on the very frame
 * the finisher changes the word, the background, the text (with its mark) and every symbol invert
 * together, and that every symbol is in the inverted colour (the text colour) on every frame.
 *
 * Root cause (the two places that still waited for a whole word):
 *  - the app's own styles (kinetic flip, boxed, karaoke, editorial, ...: bottom symbol + "Auto invert
 *    by word"): the invert counted the steps of the word findActiveLyric called active. That keeps the
 *    PREVIOUS word while its time still reaches the next word's start, so on the frame where the next
 *    word's finisher shows ("per-") the background, text colour and symbol had not inverted yet; they
 *    caught up a frame later. Now the count is the finisher state at t itself (the step times
 *    applyWordFinisher draws by, carried on the display word as `finisherSteps`).
 *  - kenn v1 ("flip on every word") and evxlyrics v1 ("Invert by: Word") flipped only on a word's
 *    start: the finisher's steps changed the word with no inversion until the next whole word. Each
 *    step now flips too, timed by the same schedule the renderer draws the step with.
 * ourplaylist v2 (star, corner symbols, watermark) and riri v3 already invert on every step (#141,
 * #144); they are locked in here for every mark and invert mode too.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { renderLyricFrame } from './canvasRenderer';
import { findActiveLyric } from './lyrics';
import { applyWordFinisher, typingFinisherFor, typingSchedule, finisherDrawText, finisherSymbol } from './wordFinisher';
import { heldDisplayLyrics } from './displayHold';
import { splitDisplayLyrics } from './displayLines';
import { presetDefaults } from './styleSettings';
import { OP2_VERSION, op2Colors, ourplaylist2Settings } from './ourplaylist2Style';
import { renderOurplaylist2Frame } from './ourplaylist2Renderer';
import { kennBgLight, kennSettings } from './kennStyle';
import { kennPlan } from './kennRenderer';
import { evxBgLight, evxSettings } from './evxStyle';
import { evxPlan } from './evxRenderer';

const W = 360;
const H = 640;
const DUR = 7;

const line = (id: string, words: Array<[string, number, number]>): LyricLine =>
  ({ id, text: words.map((w) => w[0]).join(' '), start: words[0][1], end: words[words.length - 1][2], words: words.map(([text, start, end]) => ({ text, start, end })) }) as unknown as LyricLine;
// word starts on exact frame times at 24 / 30 / 60 fps (where the one-frame lag showed), long words
// that type in by syllables, a word sung over the next word's start
const SONG: LyricLine[] = [
  line('a', [['you', 0.5, 1.0], ['are', 1.0, 1.5], ['perfection', 1.5, 3.0]]),
  line('b', [['glamorous', 3.0, 4.25], ['everything', 4.25, 5.5]]),
];

/** Every finisher mark: - ~ … — and a custom one. */
const MARKS: Array<{ symbol: string; custom: string; sym: string }> = [
  { symbol: '-', custom: '', sym: '-' },
  { symbol: '~', custom: '', sym: '~' },
  { symbol: '…', custom: '', sym: '…' },
  { symbol: '—', custom: '', sym: '—' },
  { symbol: 'custom', custom: '>>', sym: '>>' },
];
const finisher = (m: (typeof MARKS)[number], keepMark = false) => ({ mode: 'typing', symbol: m.symbol, custom: m.custom, keepMark });

type Seg = 'text' | 'symbol' | 'other';
/** One frame through a recording context: the background (first full fill), text colours and symbol colours. */
function recordFrame(draw: (ctx: CanvasRenderingContext2D) => void, isSymbol: (e: number, f: number, a: number) => Seg | null) {
  const out = { bg: '', text: new Set<string>(), symbol: new Set<string>(), texts: [] as string[] };
  const props: Record<string | symbol, unknown> = { fillStyle: '#000', strokeStyle: '#000', font: '10px sans-serif', globalAlpha: 1 };
  const stack: Seg[] = [];
  let seg: Seg = 'other';
  const color = (k: 'fillStyle' | 'strokeStyle') => (typeof props[k] === 'string' ? (props[k] as string).toUpperCase() : '');
  const note = (k: 'fillStyle' | 'strokeStyle', where: Seg) => {
    const c = color(k);
    if (!c || (props.globalAlpha as number) <= 0.003) return;
    if (where === 'symbol') out.symbol.add(c);
    else if (where === 'text') out.text.add(c);
  };
  const api: Record<string, unknown> = {
    save: () => stack.push(seg),
    restore: () => {
      seg = stack.pop() ?? 'other';
    },
    translate: (x: number, y: number) => {
      const s = isSymbol(x, y, 1);
      if (s) seg = s;
    },
    setTransform: (...m: number[]) => {
      if (m.length !== 6) return;
      const s = isSymbol(m[4], m[5], m[0]);
      if (s) seg = s;
    },
    fillRect: (x: number, y: number, w: number, h: number) => {
      if (!out.bg && w >= W && h >= H) out.bg = color('fillStyle');
    },
    fill: () => note('fillStyle', seg === 'symbol' ? 'symbol' : 'other'),
    stroke: () => note('strokeStyle', seg === 'symbol' ? 'symbol' : 'other'),
    fillText: (s: string) => {
      out.texts.push(String(s));
      note('fillStyle', 'text');
    },
    strokeText: () => undefined,
    measureText: (s: string) => ({ width: String(s).length * 9, actualBoundingBoxAscent: 14, actualBoundingBoxDescent: 4, actualBoundingBoxLeft: 0, actualBoundingBoxRight: String(s).length * 9, fontBoundingBoxAscent: 16, fontBoundingBoxDescent: 5 }),
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    createPattern: () => ({ setTransform: () => undefined }),
    createLinearGradient: () => ({ addColorStop: () => undefined }),
    createRadialGradient: () => ({ addColorStop: () => undefined }),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(Math.max(1, w * h * 4)), width: w, height: h }),
    canvas: { width: W, height: H },
  };
  const ctx = new Proxy({}, { get: (_t, k) => (k in api ? api[k as string] : k in props ? props[k] : () => undefined), set: (_t, k, v) => ((props[k] = v), true), has: () => true });
  draw(ctx as never);
  return out;
}

/** The line on screen at t as the word finisher shows it ("you are per-"), on the display lyrics the app styles draw. */
function shownAt(lyrics: LyricLine[], t: number, style: LyricStyleConfig): string {
  const shown = applyWordFinisher(splitDisplayLyrics(heldDisplayLyrics(lyrics, DUR)), t, style);
  const active = findActiveLyric(shown, t, 0);
  return active.line ? `${active.lineIndex}: ${active.line.text}` : '';
}

// ---- the app's own styles: bottom symbol + Auto invert by word ------------------------------------

const APP_STYLES = ['kinetic-flip', 'boxed-narrow', 'karaoke', 'editorial', 'typewriter', 'subtitle', 'spotlight', 'fade'] as const;
const APP_SYMBOLS = ['star', 'sparkle', 'heart', 'diamond', 'music-note', 'flower', 'bolt', 'moon', 'vinyl', 'cross', 'crown', 'sun', 'butterfly', 'flame', 'infinity'] as const;

function appFrame(style: LyricStyleConfig, t: number) {
  // the bottom symbol is drawn translated to (W / 2, 0.91 H)
  return recordFrame(
    (ctx) => renderLyricFrame({ ctx, width: W, height: H, currentTimeSec: t, durationSec: DUR, title: '', artist: '', lyrics: SONG, style, timingOffsetMs: 0, renderQuality: 'export' } as never),
    (x, y) => (Math.abs(x - W / 2) < 1 && Math.abs(y - H * 0.91) < 1 ? 'symbol' : null)
  );
}

test('app styles (Auto invert by word): on the frame a finisher step shows, background, text + mark and the bottom symbol invert together - every mark, every symbol, 24/30/60 fps', () => {
  let midChecked = 0;
  let markDrawn = 0;
  let symbolMid = 0;
  const mid0 = (x: string, sym: string) => x.split(' ').some((w) => w.endsWith(sym) && w.length > sym.length);
  for (const anim of APP_STYLES) {
    for (const m of MARKS) {
      const sym = APP_SYMBOLS[(MARKS.indexOf(m) + APP_STYLES.indexOf(anim)) % APP_SYMBOLS.length];
      const style = { ...presetDefaults(anim), animationStyle: anim, autoInvertEnabled: true, invertMode: 'word', bottomSymbol: sym, blackFlashEnabled: false, finisher: finisher(m) } as unknown as LyricStyleConfig;
      const A = (style.solidColor ?? '').toUpperCase();
      const B = (style.activeColor ?? '').toUpperCase();
      for (const fps of [24, 30, 60]) {
        let prevShown = '';
        let prevBg = '';
        for (let f = Math.round(0.45 * fps); f <= Math.round(5.4 * fps); f++) {
          const t = f / fps;
          const fr = appFrame(style, t);
          const shown = shownAt(SONG, t, style);
          const where = `${anim}/${sym} mark ${m.sym} @${fps} t=${t.toFixed(3)} "${shown}"`;
          assert.ok(fr.bg === A || fr.bg === B, `${where}: background ${fr.bg} is one of the two colours`);
          const ink = fr.bg === A ? B : A;
          // the symbol is in the inverted colour (the text colour) on every frame, never the background's
          for (const c of fr.symbol) assert.equal(c, ink, `${where}: bottom symbol in the inverted colour`);
          if (fr.symbol.size && mid0(shown, m.sym)) symbolMid++;
          for (const c of fr.text) assert.equal(c, ink, `${where}: text / mark colour`);
          const mid = shown.split(' ').some((w) => w.endsWith(m.sym) && w.length > m.sym.length);
          if (mid) {
            midChecked++;
            // the mark itself drawn this frame (in the inverted colour: checked above)
            if (fr.texts.join('').includes(m.sym[0])) markDrawn++;
          }
          // the finisher changed the word on this frame: the inversion lands on the SAME frame
          if (prevShown && shown !== prevShown) assert.notEqual(fr.bg, prevBg, `${where}: inverts on the frame the finisher step shows (was "${prevShown}")`);
          prevShown = shown;
          prevBg = fr.bg;
        }
      }
    }
  }
  assert.ok(midChecked > 200, `frames checked in the middle of a finisher: ${midChecked}`);
  assert.ok(markDrawn > 200, `frames with the mark drawn in the inverted colour: ${markDrawn}`);
  assert.ok(symbolMid > 200, `frames with the bottom symbol drawn mid-finisher: ${symbolMid}`);
});

// ---- ourplaylist v2: star + corner symbols + watermark ------------------------------------------

function op2Frame(style: LyricStyleConfig, t: number, fps?: number, beats: number[] | null = null) {
  return recordFrame(
    (ctx) => renderOurplaylist2Frame({ ctx, width: W, height: H, timeSec: t, lyrics: SONG, style, durationSec: DUR, beats, fps } as never),
    (e, f) => {
      if (e === 0 && f === 0) return null;
      // star near the bottom middle, corner symbols near a corner, else text / watermark
      if (Math.abs(e - W / 2) < W * 0.05 && f > H * 0.55) return 'symbol';
      if ((e < W * 0.25 || e > W * 0.75) && (f < H * 0.2 || f > H * 0.8)) return 'symbol';
      return 'text';
    }
  );
}

test('ourplaylist v2: star and corner symbols invert on every finisher step (Smart / Every step, strict alternation, two-colour pairs, swap strobe) - preview and export', () => {
  let midChecked = 0;
  const variants: Array<Record<string, unknown>> = [
    { invertMode: 'smart' },
    { invertMode: 'step' },
    { invertMode: 'smart', bigRule: 'alternate' },
    { invertMode: 'step', palette: 'custom', bgDark: '#14213D', bgLight: '#FCA311' },
    { invertMode: 'smart', blackOn: true, blackMode: 'swap' },
    { invertMode: 'step', fillOn: false, decoFill: 'both', symbolFill: 'outline' },
  ];
  for (const v of variants) {
    for (const m of MARKS) {
      for (const keep of [false, true]) {
        const style = { ...presetDefaults('ourplaylist-v2'), ourplaylist2: { v: OP2_VERSION, symbol: true, decoOn: true, ...v }, finisher: finisher(m, keep) } as unknown as LyricStyleConfig;
        const col = op2Colors(ourplaylist2Settings(style));
        const pair = [col.bgDark.toUpperCase(), col.bgLight.toUpperCase()];
        // preview (no fps, beats not decoded yet) and export (its fps, the song's beats)
        for (const [fps, beats] of [[undefined, null], [30, Array.from({ length: 14 }, (_, i) => i * 0.5)]] as const) {
          let prevShown = '';
          let prevBg = '';
          for (let f = Math.round(0.45 * 30); f <= Math.round(5.4 * 30); f++) {
            const t = f / 30;
            const fr = op2Frame(style, t, fps, beats as number[] | null);
            const where = `op2 ${JSON.stringify(v)} mark ${m.sym}${keep ? ' keep' : ''} ${fps ? 'export' : 'preview'} t=${t.toFixed(3)}`;
            assert.ok(pair.includes(fr.bg), `${where}: bg ${fr.bg}`);
            const ink = fr.bg === pair[0] ? pair[1] : pair[0];
            const sym = [...fr.symbol].filter((c) => c !== fr.bg);
            assert.deepEqual(sym, [ink], `${where}: star + corner symbols in the inverted colour`);
            const shownText = fr.texts.join(' ');
            const mid = fr.texts.some((x) => x.endsWith(m.sym) && x.length > m.sym.length);
            if (mid) midChecked++;
            if (prevShown && shownText !== prevShown && mid) assert.notEqual(fr.bg, prevBg, `${where}: inverts on the finisher step "${shownText}"`);
            prevShown = shownText;
            prevBg = fr.bg;
          }
        }
      }
    }
  }
  assert.ok(midChecked > 200, `op2 frames in the middle of a finisher: ${midChecked}`);
});

// ---- kenn v1 (flip on every word) and evxlyrics v1 (Invert by: Word) ------------------------------

test('kenn v1: every finisher step flips the two colours on its own frame (not only a whole word) - every mark', () => {
  for (const m of MARKS) {
    for (const keep of [false, true]) {
      const style = { ...presetDefaults('kenn-v1'), finisher: finisher(m, keep) } as unknown as LyricStyleConfig;
      const s = kennSettings(style);
      assert.equal(s.flip, 'word');
      const plan = kennPlan(SONG, s, style);
      const fin = typingFinisherFor(style)!;
      const sym = finisherSymbol(style);
      let steps = 0;
      // scenes that flip on every word (giant / karaoke / thin scenes flip once per scene by design)
      for (const scene of plan.scenes.filter((x) => x.kind !== 'giant' && x.kind !== 'karaoke' && x.kind !== 'thin'))
        for (const w of scene.words) {
          const sc = typingSchedule(w.text, w.start, w.end, sym, keep);
          if (!sc) continue;
          for (let k = 1; k < sc.times.length; k++) {
            const before = sc.times[k] - 1 / 120;
            const at = sc.times[k] + 1 / 120;
            // in the middle of the word: the step before still shows its mark
            const partBefore = finisherDrawText(fin, w.text, w.start, w.end, before, (x) => x, sym);
            assert.ok(partBefore && partBefore.endsWith(sym), `kenn ${m.sym}: "${w.text}" mid-finisher before step ${k}: ${partBefore}`);
            assert.notEqual(kennBgLight(plan, at), kennBgLight(plan, before), `kenn ${m.sym}${keep ? ' keep' : ''}: "${w.text}" step ${k} ("${partBefore}" -> next) inverts`);
            steps++;
          }
        }
      assert.ok(steps >= 2, `finisher steps checked: ${steps}`);
    }
  }
});

test('evxlyrics v1 "Invert by: Word": every finisher step inverts on its own frame - every mark; by line stays per line', () => {
  for (const m of MARKS) {
    const style = { ...presetDefaults('evxlyrics-v1'), evx: { autoInvert: true, invertBy: 'word', fadeMs: 0 }, finisher: finisher(m) } as unknown as LyricStyleConfig;
    const s = evxSettings(style);
    const plan = evxPlan(SONG, s, DUR, style);
    const sym = finisherSymbol(style);
    let steps = 0;
    for (const l of SONG)
      for (const w of l.words) {
        const sc = typingSchedule(w.text, w.start, w.end, sym, false);
        if (!sc) continue;
        for (let k = 1; k < sc.times.length; k++) {
          assert.notEqual(evxBgLight(plan, sc.times[k] + 1 / 120), evxBgLight(plan, sc.times[k] - 1 / 120), `evx ${m.sym}: "${w.text}" step ${k} inverts`);
          steps++;
        }
      }
    assert.ok(steps >= 4);
    // 'Line' (and the reference 'Line + breaths') keep their own timing: the finisher adds nothing
    const byLine = { ...style, evx: { autoInvert: true, invertBy: 'line', fadeMs: 0 } } as unknown as LyricStyleConfig;
    const sl = evxSettings(byLine);
    assert.deepEqual(evxPlan(SONG, sl, DUR, byLine).flips, evxPlan(SONG, sl, DUR, null).flips);
  }
});
