/**
 * Symbols MIRROR on every word-finisher step (2026-12-23, the user: "symbols still won't invert on
 * word finishers with the -/~ etc ... show proof it works on word finishers rather than waiting for a
 * full word to be typed" - "Like I mean symbol mirror invert").
 *
 * Every check runs on whole frames drawn by the renderer the preview and the export both call
 * (renderLyricFrame), through a canvas that tracks the full transform, IN THE MIDDLE of a word
 * finisher ("per-" -> "perfect~" -> "perfection"): on the frame the finisher changes a word, the
 * symbol's x-scale sign flips (it is drawn mirrored / un-mirrored about its own centre), and a
 * symmetric symbol (star, sparkle, cross, ...) also turns by half a point so the flip always shows.
 *
 * Root cause: only ourplaylist v2 mirrored its symbols per step ('Mirror symbols on each step', #144).
 * The app's own styles (kinetic flip, boxed narrow, karaoke, editorial, typewriter, subtitle,
 * spotlight, fade: the bottom symbol), ourplaylist v1 (corner symbols) and riri v3 (the planet) drew
 * their symbol with its spin only: it never mirrored on a step, whole word or not. They now mirror
 * on the same step clock the finisher draws by (finisherStepTimes / the riri v3 plan's reveal events).
 * kenn v1 and evxlyrics v1 draw no symbol at all (nothing to mirror; their colours flip per step, #150).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { renderLyricFrame } from './canvasRenderer';
import { findActiveLyric } from './lyrics';
import { applyWordFinisher, finisherStepTimes, invertBeatIndex, finisherText, typingSchedule, wordFinisherSettings } from './wordFinisher';
import { heldDisplayLyrics } from './displayHold';
import { splitDisplayLyrics } from './displayLines';
import { presetDefaults } from './styleSettings';
import { bottomSymbolFlipShape } from './canvasSymbols';
import { flipCountAt } from './opSymbolFlip';
import { OP2_VERSION, buildOp2Plan, ourplaylist2Settings, op2SymbolFlipTimes, migrateOp2 } from './ourplaylist2Style';
import { ourDisplayLines, ourplaylistSettings } from './ourplaylistStyle';
import { buildRiri3Plan, riri3Settings } from './riri3Style';

const W = 360;
const H = 640;
const DUR = 7;

const line = (id: string, words: Array<[string, number, number]>): LyricLine =>
  ({ id, text: words.map((w) => w[0]).join(' '), start: words[0][1], end: words[words.length - 1][2], words: words.map(([text, start, end]) => ({ text, start, end })) }) as unknown as LyricLine;
const SONG: LyricLine[] = [
  line('a', [['you', 0.5, 1.0], ['are', 1.0, 1.5], ['perfection', 1.5, 3.0]]),
  line('b', [['glamorous', 3.0, 4.25], ['everything', 4.25, 5.5]]),
];
const MARKS = [
  { symbol: '-', custom: '', sym: '-' },
  { symbol: '~', custom: '', sym: '~' },
  { symbol: '…', custom: '', sym: '…' },
  { symbol: '—', custom: '', sym: '—' },
  { symbol: 'custom', custom: '>>', sym: '>>' },
] as const;
const finisher = (m: (typeof MARKS)[number], keepMark = false) => ({ mode: 'typing', symbol: m.symbol, custom: m.custom, keepMark });

type M = [number, number, number, number, number, number];
const mul = (m: M, n: M): M => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];

interface Paint { m: M; kind: 'path' | 'text'; text?: string }
/** One frame through a canvas that tracks the transform: every path paint (fill / stroke) with its matrix, and the text drawn. */
function record(draw: (ctx: CanvasRenderingContext2D) => void) {
  const paints: Paint[] = [];
  const texts: string[] = [];
  let m: M = [1, 0, 0, 1, 0, 0];
  const stack: Array<[M, Record<string | symbol, unknown>]> = [];
  const props: Record<string | symbol, unknown> = { fillStyle: '#000', strokeStyle: '#000', font: '10px sans-serif', globalAlpha: 1, lineWidth: 1 };
  const api: Record<string, unknown> = {
    save: () => stack.push([m, { ...props }]),
    restore: () => {
      const top = stack.pop();
      if (!top) return;
      m = top[0];
      for (const k of Object.keys(props)) delete props[k];
      Object.assign(props, top[1]);
    },
    translate: (x: number, y: number) => (m = mul(m, [1, 0, 0, 1, x, y])),
    scale: (x: number, y: number) => (m = mul(m, [x, 0, 0, y, 0, 0])),
    rotate: (a: number) => (m = mul(m, [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0])),
    transform: (a: number, b: number, c: number, d: number, e: number, f: number) => (m = mul(m, [a, b, c, d, e, f])),
    setTransform: (...a: unknown[]) => {
      if (a.length === 6) m = a as M;
      else if (a.length === 0) m = [1, 0, 0, 1, 0, 0];
      else {
        const o = a[0] as { a: number; b: number; c: number; d: number; e: number; f: number };
        m = [o.a, o.b, o.c, o.d, o.e, o.f];
      }
    },
    resetTransform: () => (m = [1, 0, 0, 1, 0, 0]),
    getTransform: () => ({ a: m[0], b: m[1], c: m[2], d: m[3], e: m[4], f: m[5] }),
    fill: () => (props.globalAlpha as number) > 0.003 && paints.push({ m, kind: 'path' }),
    stroke: () => (props.globalAlpha as number) > 0.003 && paints.push({ m, kind: 'path' }),
    fillRect: () => undefined,
    strokeRect: () => undefined,
    fillText: (s: string) => texts.push(String(s)),
    strokeText: () => undefined,
    measureText: (s: string) => ({ width: String(s).length * 9, actualBoundingBoxAscent: 14, actualBoundingBoxDescent: 4, actualBoundingBoxLeft: 0, actualBoundingBoxRight: String(s).length * 9, fontBoundingBoxAscent: 16, fontBoundingBoxDescent: 5 }),
    createPattern: () => ({ setTransform: () => undefined }),
    createLinearGradient: () => ({ addColorStop: () => undefined }),
    createRadialGradient: () => ({ addColorStop: () => undefined }),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(Math.max(1, w * h * 4)), width: w, height: h }),
    canvas: { width: W, height: H },
  };
  const ctx = new Proxy({}, { get: (_t, k) => (k in api ? api[k as string] : k in props ? props[k] : () => undefined), set: (_t, k, v) => ((props[k] = v), true), has: () => true });
  draw(ctx as never);
  return { paints, texts };
}

const det = (m: M) => m[0] * m[3] - m[1] * m[2];
/** Screen angle of a pose R(phi) . diag(+-1, 1) (opApplyPose / drawBottomSymbol): atan2(-c, d). */
const phiOf = (m: M) => Math.atan2(-m[2], m[3]);
const modP = (x: number, p: number) => ((x % p) + p) % p;

function render(style: LyricStyleConfig, t: number, quality: 'export' | 'preview') {
  return record((ctx) =>
    renderLyricFrame({ ctx, width: W, height: H, currentTimeSec: t, durationSec: DUR, title: '', artist: '', lyrics: SONG, style, timingOffsetMs: 0, ...(quality === 'export' ? { renderQuality: 'export' } : { previewScale: 1, isPlaying: true }) } as never)
  );
}

/** The line on screen at t as the word finisher shows it ("you are per-"), and how many steps are on screen (the auto invert's count). */
function shownAt(t: number, style: LyricStyleConfig): string {
  return stateAt(t, style).text;
}
function stateAt(t: number, style: LyricStyleConfig): { text: string; beats: number } {
  const shown = applyWordFinisher(splitDisplayLyrics(heldDisplayLyrics(SONG, DUR)), t, style);
  const active = findActiveLyric(shown, t, 0);
  if (!active.line) return { text: '', beats: -1 };
  return { text: `${active.lineIndex}: ${active.line.text}`, beats: invertBeatIndex(shown, active.lineIndex, Math.max(0, active.wordIndex), t, style) + 1 };
}
const midWord = (text: string, sym: string) => text.split(/\s+/).some((w) => w.endsWith(sym) && w.length > sym.length);

// ---- the app's own styles: the bottom symbol ------------------------------------------------------

const APP_STYLES = ['kinetic-flip', 'boxed-narrow', 'karaoke', 'editorial', 'typewriter', 'subtitle', 'spotlight', 'fade'] as const;
const APP_SYMBOLS = ['star', 'moon', 'sparkle', 'bolt', 'heart', 'music-note', 'cross', 'flame', 'diamond', 'flower', 'sun', 'crown', 'butterfly', 'infinity', 'vinyl'] as const;

test('app styles (bottom symbol): the symbol mirrors on the very frame every word-finisher step shows - every style, mark, symbol, 24/30/60 fps, preview + export, auto invert on or off', () => {
  let midToggles = 0;
  let symmetricJumps = 0;
  let skipped = 0;
  for (const anim of APP_STYLES) {
    for (const m of MARKS) {
      const sym = APP_SYMBOLS[(MARKS.indexOf(m) * 3 + APP_STYLES.indexOf(anim)) % APP_SYMBOLS.length];
      const shape = bottomSymbolFlipShape(sym);
      for (const autoInvert of [true, false]) {
        const style = { ...presetDefaults(anim), animationStyle: anim, autoInvertEnabled: autoInvert, invertMode: 'word', bottomSymbol: sym, blackFlashEnabled: false, fractalWarpEnabled: false, deepGlow: { enabled: false }, finisher: finisher(m), tiktokWm: { hideOld: false } } as unknown as LyricStyleConfig;
        assert.notEqual(style.symbolMirrorOnSteps, false, 'on by default');
        for (const fps of [24, 30, 60]) {
          const quality = fps === 30 ? 'preview' : 'export';
          const symAt = (t: number) => {
            const p = render(style, t, quality).paints.filter((x) => x.kind === 'path' && Math.abs(x.m[4] - W / 2) < 1 && Math.abs(x.m[5] - H * 0.91) < 1);
            assert.ok(p.length, `${anim}/${sym} t=${t}: bottom symbol drawn`);
            return { mirrored: det(p[p.length - 1].m) < 0, phi: phiOf(p[p.length - 1].m), all: p.map((x) => det(x.m) < 0) };
          };
          const t0 = Math.round(0.45 * fps) / fps;
          let prev = symAt(t0);
          let prevState = stateAt(t0, style);
          for (let f = Math.round(0.45 * fps) + 1; f <= Math.round(5.4 * fps); f++) {
            const t = f / fps;
            const cur = symAt(t);
            const state = stateAt(t, style);
            const shown = state.text;
            const prevShown = prevState.text;
            const where = `${anim}/${sym} mark ${m.sym} invert ${autoInvert} @${fps} ${quality} t=${t.toFixed(3)} "${prevShown}" -> "${shown}"`;
            // every part of the symbol flips together (a butterfly draws one wing mirrored by design)
            const flipped = cur.all.map((x, k) => x !== prev.all[k]);
            assert.ok(cur.all.length !== prev.all.length || flipped.every((x) => x === flipped[0]), `${where}: whole symbol mirrored together`);
            const steps = state.beats >= 0 && prevState.beats >= 0 ? state.beats - prevState.beats : null;
            if (shown !== prevShown && shown && (midWord(shown, m.sym) || midWord(prevShown, m.sym))) {
              // the finisher changed a word on this frame: the symbol flips NOW (one step this frame)
              assert.ok(steps === null || steps >= 1, `${where}: the finisher step is counted`);
              if (steps === 1) {
                assert.notEqual(cur.mirrored, prev.mirrored, `${where}: symbol mirrors on the finisher step`);
                if (midWord(shown, m.sym) && midWord(prevShown, m.sym)) midToggles++;
                if (!shape.directional) {
                  // a symmetric symbol also turns half a point, so the flip is visible whatever its angle
                  const spin = style.symbolSpin !== false;
                  const wob = ['heart', 'crown', 'music-note', 'flame', 'butterfly'].includes(sym);
                  const a = (x: number) => (spin ? (wob ? Math.sin(x * 2.1) * 0.24 : x * 1.15) : 0);
                  const jump = modP(cur.phi - prev.phi - (a(t) - a((f - 1) / fps)), shape.period);
                  assert.ok(Math.abs(jump - shape.period / 2) < 1e-6, `${where}: symmetric ${sym} turns half a point (${jump} of ${shape.period})`);
                  symmetricJumps++;
                }
              } else skipped++;
            }
            // every other step (a new word) flips too; nothing new on screen: no flip
            if (steps === 1) assert.notEqual(cur.mirrored, prev.mirrored, `${where}: symbol mirrors on the step`);
            if (steps === 0 || (shown === prevShown && steps === null)) assert.equal(cur.mirrored, prev.mirrored, `${where}: no step, no flip`);
            prev = cur;
            prevState = state;
          }
        }
      }
    }
  }
  assert.ok(skipped * 20 < midToggles, `frames with two steps at once (skipped): ${skipped}`);
  assert.ok(midToggles > 100, `mirror flips between two mid-finisher frames ("per-" -> "perfect~"): ${midToggles}`);
  assert.ok(symmetricJumps > 100, `symmetric half-point jumps: ${symmetricJumps}`);
});

test('app styles: "Mirror symbols on each step" off keeps the symbol unmirrored', () => {
  const style = { ...presetDefaults('kinetic-flip'), animationStyle: 'kinetic-flip', bottomSymbol: 'moon', symbolMirrorOnSteps: false, finisher: finisher(MARKS[0]) } as unknown as LyricStyleConfig;
  for (let f = 15; f < 160; f++) {
    const p = render(style, f / 30, 'export').paints.filter((x) => Math.abs(x.m[4] - W / 2) < 1 && Math.abs(x.m[5] - H * 0.91) < 1);
    for (const x of p) assert.ok(det(x.m) > 0);
  }
});

// ---- styles drawing their own symbols: frames where the drawn text changes mid-finisher ---------

/** Walks frames; on every frame where the drawn text changes mid-finisher, the symbol's mirror state must flip. */
function walk(name: string, style: LyricStyleConfig, sym: string, pick: (p: Paint) => boolean, times: readonly number[], fps: number, quality: 'export' | 'preview') {
  let toggles = 0;
  let prevM: boolean | null = null;
  let prevText = '';
  for (let f = Math.round(0.45 * fps); f <= Math.round(5.4 * fps); f++) {
    const t = f / fps;
    const fr = render(style, t, quality);
    const p = fr.paints.filter((x) => x.kind === 'path' && pick(x));
    if (!p.length) {
      prevM = null;
      continue;
    }
    const mir = det(p[0].m) < 0;
    const text = fr.texts.join('');
    const steps = flipCountAt(times, t) - flipCountAt(times, (f - 1) / fps);
    const where = `${name} mark ${sym} @${fps} ${quality} t=${t.toFixed(3)} "${prevText}" -> "${text}"`;
    if (prevM !== null && text !== prevText && (midWord(text.replace(/([^\s])(?=[A-Z])/g, '$1 '), sym) || text.includes(sym) || prevText.includes(sym))) {
      assert.ok(steps >= 1, `${where}: finisher step on the mirror clock`);
      if (steps === 1) {
        assert.notEqual(mir, prevM, `${where}: symbol mirrors on the finisher step`);
        if (text.includes(sym) && prevText.includes(sym)) toggles++;
      }
    }
    if (prevM !== null && steps === 0) assert.equal(mir, prevM, `${where}: no step, no flip`);
    prevM = mir;
    prevText = text;
  }
  return toggles;
}

test('riri v3: the planet mirrors on every word-finisher step, on the frame it shows - every mark, keep mark, per-word swaps on / off', () => {
  let toggles = 0;
  for (const m of MARKS) {
    for (const keep of [false, true]) {
      for (const flipOnWords of [true, false]) {
        const style = { ...presetDefaults('riri-v3'), riri3: { ...(presetDefaults('riri-v3').riri3 ?? {}), flipOnWords, symbolRise: false, glitch: 'off', ghostFrame: false }, finisher: finisher(m, keep) } as unknown as LyricStyleConfig;
        assert.equal(riri3Settings(style).mirrorOnSteps, true, 'on by default');
        // the plan's reveal events (read back from the renderer's plan via a frame's drawn text is
        // circular, so the clock is rebuilt the same way the renderer builds it)
        const plan = riri3PlanFor(style);
        for (const fps of [24, 30, 60]) toggles += walk(`riri3 flipOnWords=${flipOnWords}${keep ? ' keep' : ''}`, style, m.sym, (x) => Math.abs(x.m[4] - W / 2) < 1 && x.m[5] > H * 0.8, plan.mirrors, fps, fps === 30 ? 'preview' : 'export');
      }
    }
  }
  assert.ok(toggles > 40, `riri3 mid-finisher flips: ${toggles}`);
});

test('ourplaylist v1: the corner symbols mirror on every word-finisher step - every mark', () => {
  let toggles = 0;
  for (const m of MARKS) {
    const style = { ...presetDefaults('ourplaylist-v1'), ourplaylist: { ...(presetDefaults('ourplaylist-v1').ourplaylist ?? {}), decoOn: true, decoMode: 'stay', flashOn: false, blackOn: false, decoShape: 'moon' }, finisher: finisher(m) } as unknown as LyricStyleConfig;
    assert.equal(ourplaylistSettings(style).mirrorOnSteps, true, 'on by default');
    const times = finisherStepTimes(ourDisplay(style), style);
    const corner = (x: Paint) => (x.m[4] < W * 0.3 || x.m[4] > W * 0.7) && (x.m[5] < H * 0.25 || x.m[5] > H * 0.75);
    for (const fps of [24, 30, 60]) toggles += walk('ourplaylist v1', style, m.sym, corner, times, fps, fps === 30 ? 'preview' : 'export');
  }
  assert.ok(toggles > 20, `ourplaylist v1 mid-finisher flips: ${toggles}`);
});

// ---- ourplaylist v2: already mirrored per step; on by default, old saves migrated on ----------------

test('ourplaylist v2: Mirror symbols on each step is on by default and for every older save (v17); finisher steps are on its flip clock in every invert mode', () => {
  assert.ok(OP2_VERSION >= 17);
  assert.equal(ourplaylist2Settings(null).mirrorOnSteps, true);
  for (const v of [1, 10, 14, 15, 16]) assert.equal(ourplaylist2Settings({ ourplaylist2: { v, mirrorOnSteps: false } } as never).mirrorOnSteps, true, `save v${v} with it off -> on`);
  assert.equal(migrateOp2({ v: 16, mirrorOnSteps: false }).mirrorOnSteps, true);
  // once saved at v17 it can be switched off again
  assert.equal(ourplaylist2Settings({ ourplaylist2: { v: OP2_VERSION, mirrorOnSteps: false } } as never).mirrorOnSteps, false);
  for (const invertMode of ['smart', 'step', 'screen']) {
    for (const m of MARKS) {
      for (const keep of [false, true]) {
        const s = ourplaylist2Settings({ ourplaylist2: { v: OP2_VERSION, invertMode } } as never);
        const plan = buildOp2Plan(SONG, s, DUR, { mode: 'typing', sym: m.sym, keepMark: keep }, invertMode === 'smart' ? Array.from({ length: 14 }, (_, i) => i * 0.5) : null);
        const flips = op2SymbolFlipTimes(plan, s.mirrorOnSteps) as number[];
        // every reveal step (each word finisher step "per-", "perfect~", "perfection") toggles the mirror once
        const steps = plan.lines.flatMap((l) => l.steps);
        assert.ok(steps.some((x) => x.part.endsWith(m.sym) && x.part.length > m.sym.length), 'mid-finisher steps exist');
        for (const st of steps) assert.equal(flipCountAt(flips, st.t + 1e-4) - flipCountAt(flips, st.t - 1e-4) >= 1, true, `${invertMode} ${m.sym}: step "${st.part}" @${st.t} flips the symbols`);
      }
    }
  }
});

// helpers reading the same display lyrics the renderers get

function riri3PlanFor(style: LyricStyleConfig) {
  const fin = wordFinisherSettings(style);
  const sym = fin.mode === 'typing' ? finisherText(fin) : '';
  const steps = sym ? (text: string, start: number, end: number) => typingSchedule(text, start, end, sym, fin.keepMark)?.times.slice(1) ?? [] : undefined;
  return buildRiri3Plan(splitDisplayLyrics(heldDisplayLyrics(SONG, DUR)), riri3Settings(style), DUR, steps);
}
function ourDisplay(style: LyricStyleConfig) {
  return ourDisplayLines(heldDisplayLyrics(SONG, DUR), ourplaylistSettings(style));
}
