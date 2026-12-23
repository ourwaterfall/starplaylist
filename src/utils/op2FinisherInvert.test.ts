/**
 * Every reveal step inverts the colours (2026-12-23, the user: with a word finisher on, the
 * finisher's syllable steps "per-" -> "perfect-" -> "perfection" and the finisher completion changed
 * the text without swapping the background / text / symbol / watermark colours).
 *
 * Checked on whole frames at 24, 30 and 60 fps (what the export and the preview sample): every frame
 * whose text differs from the frame before also has the other background. ourplaylist v2 (all three
 * finisher modes, word and syllable reveal, normal and big lines) and riri v3 (typing finisher).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { OP2_MIN_REVEAL_GAP, OP2_VERSION, buildOp2Plan, op2Colors, op2LineAt, op2ToneAt, op2Visible, ourplaylist2Settings, type Op2Finisher } from './ourplaylist2Style';
import { renderOurplaylist2Frame } from './ourplaylist2Renderer';
import { presetDefaults } from './styleSettings';
import { RIRI3_MIN_REVEAL_GAP, buildRiri3Plan, riri3BgLight, riri3PhraseAt, riri3Settings } from './riri3Style';
import { typingFinisherFor, typingSchedule } from './wordFinisher';

const mk = (id: string, text: string, t0: number, step: number): LyricLine => {
  const ws = text.split(' ');
  return { id, text, start: t0, end: t0 + ws.length * step, words: ws.map((w, k) => ({ text: w, start: t0 + k * step, end: t0 + (k + 1) * step - 0.02 })) } as LyricLine;
};
// long words sung fast (finisher steps under 1/6 s), words almost together, a line right after a line
const SONG: LyricLine[] = [
  mk('a', 'perfection everybody wonderful', 0.5, 0.35),
  mk('b', 'beautiful extraordinary nothing', 2.0, 0.22),
  mk('c', 'incredible unbelievable', 3.5, 0.14),
  mk('d', 'remember tomorrow', 4.5, 0.5),
  mk('e', 'a b c d', 5.6, 0.03),
  mk('f', 'cannibal criminal', 5.9, 0.2),
];
const DUR = 8;
const FIN: Record<string, Op2Finisher> = {
  none: { mode: 'none', sym: '', keepMark: false },
  typing: { mode: 'typing', sym: '-', keepMark: false },
  'typing+keep': { mode: 'typing', sym: '~', keepMark: true },
  'line-end': { mode: 'line-end', sym: '-', keepMark: false },
};

function op2Misses(o: Record<string, unknown>, fin: Op2Finisher, fps: number): { changes: number; misses: string[] } {
  const s = ourplaylist2Settings({ ourplaylist2: { v: OP2_VERSION, flipOnWords: true, ...o } } as never);
  const plan = buildOp2Plan(SONG, s, DUR, fin);
  let prevKey = '';
  let prevTone = '';
  let changes = 0;
  const misses: string[] = [];
  for (let f = 0; f < DUR * fps; f++) {
    const t = f / fps;
    const line = op2LineAt(plan, t);
    const key = line ? `${line.index}:${op2Visible(line, t).text}` : '';
    const tone = op2ToneAt(plan, t, s.startDark);
    if (prevKey && key && key !== prevKey) {
      changes++;
      if (tone === prevTone) misses.push(`${t.toFixed(3)} "${key}"`);
    }
    prevKey = key;
    prevTone = tone;
  }
  return { changes, misses };
}

test('ourplaylist v2: every reveal step (finisher syllables, finisher completion, words, big words) swaps the colours', () => {
  for (const [name, fin] of Object.entries(FIN)) {
    for (const reveal of ['word', 'syllable']) {
      for (const bigRule of ['alternate', 'none', 'all']) {
        for (const fps of [24, 30, 60]) {
          const r = op2Misses({ reveal, bigRule }, fin, fps);
          assert.ok(r.changes >= 10, `${name}/${reveal}/${bigRule}@${fps}: ${r.changes} text changes`);
          assert.deepEqual(r.misses, [], `${name}/${reveal}/${bigRule}@${fps}: text changed with no swap`);
        }
      }
    }
  }
});

test('ourplaylist v2: the typing finisher steps are all in the plan, each one a swap, spaced to show 2+ frames', () => {
  const s = ourplaylist2Settings({ ourplaylist2: { v: OP2_VERSION, flipOnWords: true, reveal: 'word', bigRule: 'none' } } as never);
  const plan = buildOp2Plan(SONG, s, DUR, FIN.typing);
  const parts = plan.lines[0].steps.map((x) => x.part);
  assert.deepEqual(parts.slice(0, 3), ['per-', 'perfect-', 'perfection']);
  const steps = plan.lines.flatMap((l) => l.steps.map((x) => x.t));
  assert.deepEqual(plan.flips, steps, 'one swap per step, no beat swaps (off)');
  for (let i = 1; i < steps.length; i++) assert.ok(steps[i] - steps[i - 1] >= OP2_MIN_REVEAL_GAP - 1e-9);
  // a step that needs no spacing keeps its sung time
  assert.equal(plan.lines[0].steps[0].t, 0.5);
});

test('ourplaylist v2: swapping once per screen (Per screen, the v11-v14 default) is unchanged by a finisher', () => {
  const s = ourplaylist2Settings({ ourplaylist2: { v: OP2_VERSION, invertMode: 'screen', flipOnWords: false } } as never);
  for (const fin of Object.values(FIN)) {
    const plan = buildOp2Plan(SONG, s, DUR, fin);
    assert.deepEqual(plan.flips, plan.lines.map((l) => l.start));
  }
});

/** Background + the colours everything else (text, star, watermark) is painted in, for one frame. */
function frameColors(style: LyricStyleConfig, t: number): { bg: string; ink: Set<string> } {
  let bg = '';
  const ink = new Set<string>();
  const props: Record<string | symbol, unknown> = { fillStyle: '#000', strokeStyle: '#000', font: '10px sans-serif', globalAlpha: 1 };
  const note = (k: 'fillStyle' | 'strokeStyle') => {
    const c = props[k];
    if (typeof c === 'string' && (props.globalAlpha as number) > 0) ink.add(c.toUpperCase());
  };
  const api: Record<string, unknown> = {
    fillRect: () => {
      if (!bg) bg = String(props.fillStyle).toUpperCase();
      else note('fillStyle');
    },
    fill: () => note('fillStyle'),
    stroke: () => note('strokeStyle'),
    fillText: () => note('fillStyle'),
    strokeText: () => note('strokeStyle'),
    measureText: (s: string) => ({ width: s.length * 5, actualBoundingBoxAscent: 7, actualBoundingBoxDescent: 2, actualBoundingBoxLeft: 0, actualBoundingBoxRight: s.length * 5 }),
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    createPattern: () => ({ setTransform: () => undefined }),
    createLinearGradient: () => ({ addColorStop: () => undefined }),
    createRadialGradient: () => ({ addColorStop: () => undefined }),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(Math.max(1, w * h * 4)), width: w, height: h }),
  };
  const ctx = new Proxy({}, { get: (_t, k) => (k in api ? api[k as string] : k in props ? props[k] : () => undefined), set: (_t, k, v) => ((props[k] = v), true), has: () => true });
  renderOurplaylist2Frame({ ctx: ctx as never, width: 360, height: 640, timeSec: t, lyrics: SONG, style, durationSec: DUR } as never);
  return { bg, ink };
}

test('ourplaylist v2 renderer (preview + export): on each finisher step the background, text, star and watermark all invert', () => {
  const o = { v: OP2_VERSION, flipOnWords: true, reveal: 'word', bigRule: 'none', wmText: '@handle', wmEvery: 1, symbol: true };
  const style = { ...presetDefaults('ourplaylist-v2'), ourplaylist2: o, finisher: { mode: 'typing', symbol: '-', custom: '', keepMark: false } } as LyricStyleConfig;
  const col = op2Colors(ourplaylist2Settings(style));
  const s = ourplaylist2Settings(style);
  const plan = buildOp2Plan(SONG, s, DUR, FIN.typing);
  const steps = plan.lines[0].steps; // per- / perfect- / perfection / every- ...
  let prev = '';
  for (const st of steps) {
    const f = frameColors(style, st.t + 0.02);
    assert.ok(f.bg === col.bgDark || f.bg === col.bgLight, `bg ${f.bg}`);
    const other = f.bg === col.bgDark ? col.bgLight : col.bgDark;
    assert.deepEqual([...f.ink], [other.toUpperCase()], `"${st.part}": text / star / watermark all in the other colour`);
    assert.notEqual(f.bg, prev, `"${st.part}" swapped`);
    prev = f.bg;
  }
});

test('riri v3: every word and typing finisher step swaps on its own frame (no two swaps cancelling on one frame)', () => {
  const style = { finisher: { mode: 'typing', symbol: '-', custom: '', keepMark: false } } as LyricStyleConfig;
  const s = riri3Settings({ riri3: { videoMode: 'never' } } as never);
  assert.equal(s.flipOnWords, true);
  const fin = typingFinisherFor(style)!;
  const sched = (text: string, start: number, end: number) => typingSchedule(text, start, end, '-', false)?.times.slice(1) ?? [];
  const plan = buildRiri3Plan(SONG, s, DUR, sched);
  // what the renderer draws: the plan's spaced steps, else the finisher's own schedule
  const shown = (w: (typeof plan.phrases)[number]['words'][number], t: number) => {
    if (!w.steps) return fin(w.text, w.start, w.end ?? Number.NaN, t) ?? w.text;
    const sc = typingSchedule(w.text, w.start, w.end ?? Number.NaN, '-', false)!;
    let i = 0;
    w.steps.forEach((x, k) => (t >= x ? (i = k) : 0));
    return sc.texts[i];
  };
  for (const fps of [24, 30, 60]) {
    let prevKey = '';
    let prevLight: boolean | null = null;
    let changes = 0;
    const misses: string[] = [];
    for (let f = 0; f < DUR * fps; f++) {
      const t = f / fps;
      const i = riri3PhraseAt(plan, t);
      const p = plan.phrases[i];
      const key = p ? `${i}:${p.words.filter((w) => w.start <= t).map((w) => shown(w, t)).join(' ')}` : '';
      const light = riri3BgLight(plan, s, t);
      if (prevKey && key && key !== prevKey) {
        changes++;
        if (light === prevLight) misses.push(`${t.toFixed(3)} ${key}`);
      }
      prevKey = key;
      prevLight = light;
    }
    assert.ok(changes >= 20, `${fps} fps: ${changes}`);
    assert.deepEqual(misses, [], `${fps} fps`);
  }
  const ev = plan.flips;
  for (let i = 1; i < ev.length; i++) assert.ok(ev[i] - ev[i - 1] >= RIRI3_MIN_REVEAL_GAP - 1e-9, `swaps ${ev[i - 1]} ${ev[i]}`);
});
