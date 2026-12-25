/**
 * vibey v1 readability: draws real frames through the renderer into a recording 2D context and checks
 * that no lyric word, once it has landed, is drawn smaller than the readable minimum (vibeyMinTextPx),
 * for every effect, the Automatic director, sample lyrics (long lines included) and five aspect ratios.
 * Regression for the long fading line that came out at 13 % of its size ("i was never cut out for prom
 * queen" in a 960x720 export).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { renderVibeyV1Frame } from './vibeyV1Renderer';
import { VIBEY_EFFECTS, buildVibeyPlan, vibeyMinTextPx, vibeyV1Settings, type VibeyEffect } from './vibeyV1Style';

type M = [number, number, number, number, number, number];
const mul = (m: M, n: M): M => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];

interface Drawn {
  text: string;
  /** Ascender / cap height on screen, px. */
  inkH: number;
  alpha: number;
  font: string;
}

/** Glyph width per em and cap / ascender height per em of the faces vibey v1 uses (close to the real files). */
function face(font: string, text = ''): { w: number; asc: number } {
  if (font.includes('Bebas')) return { w: 0.4, asc: 0.7 };
  if (font.includes('League Gothic')) return { w: 0.36, asc: 0.735 };
  // Fraunces: ascender 0.75 em, capitals 0.7 em
  if (font.includes('VibeyV1 Fade')) return { w: 0.56, asc: /\p{Ll}/u.test(text) ? 0.75 : 0.7 };
  if (font.includes('Thunder Script') || font.includes('Allison')) return { w: 0.3, asc: 0.621 };
  if (font.includes('VibeyV1 Italic')) return { w: 0.55, asc: 0.725 };
  return { w: 0.56, asc: 0.708 };
}

class RecCtx {
  m: M = [1, 0, 0, 1, 0, 0];
  stack: Array<{ m: M; alpha: number; font: string; ls: string }> = [];
  globalAlpha = 1;
  font = '10px sans-serif';
  letterSpacing = '0px';
  filter = 'none';
  fillStyle: unknown = '#000';
  strokeStyle: unknown = '#000';
  lineWidth = 1;
  lineJoin = 'miter';
  lineCap = 'butt';
  textAlign = 'left';
  textBaseline = 'alphabetic';
  globalCompositeOperation = 'source-over';
  lineDashOffset = 0;
  drawn: Drawn[] = [];
  save() {
    this.stack.push({ m: [...this.m] as M, alpha: this.globalAlpha, font: this.font, ls: this.letterSpacing });
  }
  restore() {
    const s = this.stack.pop();
    if (s) {
      this.m = s.m;
      this.globalAlpha = s.alpha;
      this.font = s.font;
      this.letterSpacing = s.ls;
    }
  }
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number) {
    this.m = [a, b, c, d, e, f];
  }
  transform(a: number, b: number, c: number, d: number, e: number, f: number) {
    this.m = mul(this.m, [a, b, c, d, e, f]);
  }
  translate(x: number, y: number) {
    this.m = mul(this.m, [1, 0, 0, 1, x, y]);
  }
  scale(x: number, y: number) {
    this.m = mul(this.m, [x, 0, 0, y, 0, 0]);
  }
  rotate(r: number) {
    const c = Math.cos(r);
    const s = Math.sin(r);
    this.m = mul(this.m, [c, s, -s, c, 0, 0]);
  }
  px() {
    const m = /([\d.]+)px/.exec(this.font);
    return m ? Number(m[1]) : 10;
  }
  measureText(text: string) {
    const f = face(this.font);
    const ls = parseFloat(this.letterSpacing) || 0;
    const n = Array.from(text).length;
    return { width: n * f.w * this.px() + n * ls, actualBoundingBoxAscent: f.asc * this.px(), actualBoundingBoxDescent: 0.2 * this.px() };
  }
  record(text: string) {
    if (!text.trim()) return;
    const vs = Math.hypot(this.m[2], this.m[3]);
    this.drawn.push({ text, inkH: face(this.font, text).asc * this.px() * vs, alpha: this.globalAlpha, font: this.font });
  }
  fillText(text: string) {
    this.record(text);
  }
  strokeText(text: string) {
    this.record(text);
  }
  // paths and fills: nothing to record
  fillRect() {}
  clearRect() {}
  beginPath() {}
  closePath() {}
  moveTo() {}
  lineTo() {}
  bezierCurveTo() {}
  rect() {}
  clip() {}
  fill() {}
  stroke() {}
  setLineDash() {}
  drawImage() {}
  createLinearGradient() {
    return { addColorStop() {} };
  }
}

function timed(text: string, starts: number[], end: number): LyricLine {
  const parts = text.split(' ');
  const words = parts.map((w, i) => ({ text: w, start: starts[i], end: i + 1 < parts.length ? starts[i + 1] : end }));
  return { id: `l${starts[0]}`, text, start: starts[0], end, words } as unknown as LyricLine;
}
const even = (text: string, t0: number, per: number, hold = 0.8) => {
  const n = text.split(' ').length;
  return timed(text, Array.from({ length: n }, (_, i) => t0 + i * per), t0 + n * per + hold);
};

/** Sample lyrics: the export that came out tiny, plus long and short lines of every kind. */
const LYRICS: LyricLine[] = [
  timed('you should lower your expectations', [0.6, 1.167, 1.533, 1.7, 2.1], 3.4),
  timed("i'm no quick-curl barbie", [3.483, 3.767, 4.133, 4.883], 6.3),
  timed('i was never cut out for prom queen', [6.35, 6.6, 6.85, 7.1, 7.35, 7.6, 7.85, 8.2], 8.6),
  timed('if i get more pretty', [8.683, 8.867, 9.2, 9.467, 9.883], 11.0),
  timed('do you think he will like me?', [11.083, 11.167, 11.433, 11.75, 11.983, 12.45, 12.967], 13.7),
  even('dishes breaking', 14.2, 0.5),
  even("i ain't gon stop until", 16, 0.35),
  even('all night', 18.5, 0.5, 1.6),
  even('everybody somebody anybody wonderfully unbelievable extraordinary', 21, 0.4),
  even('so tell me why you keep on running from the love i gave you every night', 24, 0.28),
  even('internationally', 29, 0.5, 2),
];

const RATIOS: Array<[number, number]> = [
  [960, 720],
  [1920, 1080],
  [1080, 1920],
  [1080, 1080],
  [1080, 1350],
];

function style(patch: Record<string, unknown>): LyricStyleConfig {
  return { animationStyle: 'vibey-v1', vibeyV1: { intro: false, flicker: 0, wordIn: 'cut', ...patch } } as unknown as LyricStyleConfig;
}

/** Times at which every word of every segment has landed and settled (not the frames of its entry). */
function settledTimes(st: LyricStyleConfig): number[] {
  const plan = buildVibeyPlan(LYRICS, vibeyV1Settings(st), 34);
  const out: number[] = [];
  for (const seg of plan.segs) {
    seg.words.forEach((w, i) => {
      const next = i + 1 < seg.words.length ? seg.words[i + 1].start : seg.until;
      const room = next - w.start;
      if (room > 0.3) out.push(w.start + Math.min(0.45, room * 0.85));
    });
  }
  return out;
}

function check(label: string, st: LyricStyleConfig) {
  for (const [W, H] of RATIOS) {
    const min = vibeyMinTextPx(W, H);
    for (const t of settledTimes(st)) {
      const ctx = new RecCtx();
      renderVibeyV1Frame({ ctx: ctx as unknown as CanvasRenderingContext2D, width: W, height: H, timeSec: t, lyrics: LYRICS, style: st, durationSec: 34 });
      for (const d of ctx.drawn) {
        if (d.alpha < 0.95) continue; // a word still fading in / a see-through giant word
        assert.ok(d.inkH >= min * 0.99, `${label} ${W}x${H} t=${t.toFixed(2)} "${d.text}" ${d.inkH.toFixed(1)} px < ${min.toFixed(1)} px (${d.font})`);
      }
    }
  }
}

test('no landed lyric word is drawn below the readable minimum, for every effect and aspect ratio', () => {
  for (const fx of VIBEY_EFFECTS as VibeyEffect[]) check(fx, style({ director: 'custom', only: fx }));
});

test('the Automatic director never draws a word below the readable minimum (three different mixes)', () => {
  for (const seed of [11, 4242, 777]) check(`auto seed ${seed}`, style({ seed }));
});

test('the long line from the export is drawn at a readable size (was 13 % of its size)', () => {
  const st = style({ director: 'custom', only: 'fade' });
  const ctx = new RecCtx();
  renderVibeyV1Frame({ ctx: ctx as unknown as CanvasRenderingContext2D, width: 960, height: 720, timeSec: 8.5, lyrics: LYRICS, style: st, durationSec: 34 });
  const words = ctx.drawn.filter((d) => ['i', 'was', 'never', 'cut', 'out', 'for', 'prom', 'queen'].includes(d.text));
  assert.equal(words.length, 8);
  // at least 7 % of the frame height (the export drew it at ~1.5 %)
  for (const w of words) assert.ok(w.inkH >= 0.07 * 720, `${w.text}: ${w.inkH.toFixed(1)} px`);
});
