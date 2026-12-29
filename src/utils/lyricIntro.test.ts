/**
 * Lyric intros (Primo v1 / v2, shared): settings, timing, determinism, the hand-over to the lyrics and
 * the reference timings measured on the user's five clips (work/primo-intros/MEASUREMENTS.md).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  introBorderInside,
  introSymbolFor,
  lyricIntroClock,
  lyricIntroDef,
  lyricIntroFrame,
  lyricIntroPickFor,
  lyricIntroPlan,
  lyricIntroSettings,
  LYRIC_INTRO_DEFAULTS,
  LYRIC_INTROS,
  type IntroItem,
  type LyricIntroFrame,
  type LyricIntroSettings,
  type LyricIntroSong,
} from './lyricIntro';
import { classicIntroFrame } from './lyricIntroClassic';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { presetDefaults } from './styleSettings';

const SONG: LyricIntroSong = { title: 'Lovegame', artist: 'Lady Gaga', firstLyricSec: 5.2, firstLine: 'a lovegame a lovegame' };
const S = (p: Partial<LyricIntroSettings> = {}) => lyricIntroSettings({ ...LYRIC_INTRO_DEFAULTS, ...p });
const SIZES: Array<[number, number]> = [
  [360, 640],
  [640, 360],
  [480, 480],
  [480, 360],
];

/** The frame is plainly the style background: a solid bg fill (or bg base) with nothing visible over it, no exposure change. */
function isBackground(f: LyricIntroFrame, W: number, H: number): boolean {
  if (Math.abs(f.exposure - 1) > 1e-3) return false;
  const visible = (it: IntroItem) => {
    if (it.k === 'blot' || it.k === 'streaks') return it.alpha > 0.01;
    if (it.k === 'fill') return it.alpha > 0.01;
    if (it.k === 'text') return it.alpha > 0.01 && (!it.letters || it.letters.some((l) => l.alpha > 0.01 && Math.abs(it.y + l.dy) < H * 1.2));
    return it.alpha > 0.01;
  };
  let i = 0;
  let bg = f.base === 'bg';
  for (; i < f.items.length; i++) {
    const it = f.items[i];
    if (it.k === 'fill' && it.shape.t === 'full' && it.alpha >= 1) bg = it.role === 'bg';
    else if (visible(it)) return false;
  }
  void W;
  return bg;
}

test('settings: defaults for old saves (no lyricIntro), clamps, unknown ids', () => {
  const d = lyricIntroSettings(undefined);
  assert.equal(d.enabled, true);
  assert.equal(d.pick, 'star-rise');
  assert.equal(d.durationMode, 'natural');
  const bad = lyricIntroSettings({ pick: 'nope', speed: 9999, intensity: -5, symbol: 'zzz', minSec: 3, maxSec: 1, customColor: 'red' } as never);
  assert.equal(bad.pick, 'star-rise');
  assert.equal(bad.speed, 300);
  assert.equal(bad.intensity, 0);
  assert.equal(bad.symbol, 'auto');
  assert.ok(bad.maxSec >= bad.minSec);
  assert.equal(bad.customColor, '#000000');
  assert.equal(lyricIntroSettings({ pick: 'random' }).pick, 'random');
});

test('catalogue: 5 reference recreations + 12 designs + the 20 vibey symbol intros, unique ids', () => {
  assert.equal(LYRIC_INTROS.filter((d) => d.group === 'reference').length, 5);
  assert.ok(LYRIC_INTROS.filter((d) => d.group === 'design').length >= 12);
  assert.equal(LYRIC_INTROS.filter((d) => d.group === 'symbol').length, 20);
  assert.equal(new Set(LYRIC_INTROS.map((d) => d.id)).size, LYRIC_INTROS.length);
});

test('plan: off, no lyrics, or too little room -> no intro; never runs into the first lyric', () => {
  assert.equal(lyricIntroPlan(S({ enabled: false }), SONG), null);
  assert.equal(lyricIntroPlan(S(), { ...SONG, firstLyricSec: undefined }), null);
  assert.equal(lyricIntroPlan(S(), { ...SONG, firstLyricSec: 0.5 }), null, 'shorter than the 0.8 s minimum');
  for (const first of [1.2, 2, 3.5, 9, 30]) {
    for (const mode of ['natural', 'fit', 'fixed'] as const) {
      const p = lyricIntroPlan(S({ durationMode: mode, seconds: 5 }), { ...SONG, firstLyricSec: first });
      assert.ok(p, `${mode} ${first}`);
      assert.ok(p.dur < first, `${mode} ${first}: ends before the first lyric (${p.dur})`);
      assert.ok(p.dur <= S().maxSec + 1e-9);
    }
  }
  const nat = lyricIntroPlan(S(), { ...SONG, firstLyricSec: 20 })!;
  assert.ok(Math.abs(nat.dur - lyricIntroDef('star-rise').natural) < 1e-9, 'natural length');
  const fast = lyricIntroPlan(S({ speed: 200 }), { ...SONG, firstLyricSec: 20 })!;
  assert.ok(Math.abs(fast.dur - lyricIntroDef('star-rise').natural / 2) < 1e-9, 'speed halves it');
  const fit = lyricIntroPlan(S({ durationMode: 'fit' }), { ...SONG, firstLyricSec: 4.5 })!;
  assert.ok(Math.abs(fit.dur - (4.5 - 1 / 30)) < 1e-9, 'fill the gap');
  const fixed = lyricIntroPlan(S({ durationMode: 'fixed', seconds: 2 }), { ...SONG, firstLyricSec: 10 })!;
  assert.equal(fixed.dur, 2);
});

test('clock: squeezed evenly when short; with more room it plays at speed, holds, and plays its tail just before the end', () => {
  const def = lyricIntroDef('star-rise');
  const short = { def, dur: def.natural / 2, natural: def.natural, speed: 1 };
  assert.ok(Math.abs(lyricIntroClock(short, short.dur / 2) - def.natural / 2) < 1e-9);
  const long = { def, dur: 6, natural: def.natural, speed: 1 };
  assert.ok(Math.abs(lyricIntroClock(long, 1) - 1) < 1e-9, 'real speed at first');
  assert.equal(lyricIntroClock(long, 3.5), def.hold, 'holds');
  assert.ok(Math.abs(lyricIntroClock(long, 6 - 1e-9) - def.natural) < 1e-6, 'tail ends at the end');
});

test('every intro: deterministic (same inputs = same frame), shows something, and hands over on the plain background', () => {
  for (const def of LYRIC_INTROS) {
    for (const [W, H] of SIZES) {
      for (const mode of ['natural', 'fit'] as const) {
        const s = S({ pick: def.id, durationMode: mode });
        for (const song of [SONG, { ...SONG, title: '', artist: '' }]) {
          const plan = lyricIntroPlan(s, song)!;
          assert.ok(plan, def.id);
          let shown = false;
          for (let t = 0; t < plan.dur; t += 1 / 15) {
            const a = lyricIntroFrame(plan, s, song, t, W, H, 'star');
            const b = lyricIntroFrame(plan, s, song, t, W, H, 'star');
            assert.deepEqual(a, b, `${def.id} t=${t}: deterministic`);
            if (a && a.items.length) shown = true;
          }
          assert.ok(shown, `${def.id} ${W}x${H}: something on screen`);
          const last = lyricIntroFrame(plan, s, song, plan.dur - 1e-4, W, H, 'star')!;
          assert.ok(isBackground(last, W, H), `${def.id} ${W}x${H} ${mode} title=${!!song.title}: last frame is the background (${JSON.stringify(last).slice(0, 300)})`);
          assert.equal(lyricIntroFrame(plan, s, song, plan.dur, W, H, 'star'), null, 'gone at the first lyric');
          // the bottom symbol has entered (or is entering) by the hand-over
          assert.ok(last.bottomSymbol && last.bottomSymbol.alpha > 0.5, `${def.id}: bottom symbol in by the hand-over`);
        }
      }
    }
  }
});

test('reference timings (4:3, as measured): first full frame for star rise 2.37 s, sparkle bloom ~3.0 s, sparkle flicker 2.2 s, star bounce 3.77 s', () => {
  const W = 480;
  const H = 360;
  const want: Record<string, [number, number]> = { 'star-rise': [2.37, 0.05], 'sparkle-bloom': [2.95, 0.12], 'sparkle-flicker': [2.17, 0.07], 'star-bounce': [3.77, 0.05] };
  for (const [id, [at, tol]] of Object.entries(want)) {
    const s = S({ pick: id });
    const song = { ...SONG, firstLyricSec: 8 };
    const plan = lyricIntroPlan(s, song)!;
    let full: number | null = null;
    for (let i = 0; i < 300 && full === null; i++) {
      const t = i / 60;
      const f = lyricIntroFrame(plan, s, song, t, W, H, 'star');
      if (!f) break;
      const it = f.items[0];
      if (it && it.k === 'fill' && it.shape.t === 'full' && it.role === 'bg') full = t;
      else if (it && it.k === 'sym' && introBorderInside(it.sym, W, H, it.x, it.y, it.scale, it.rot)) full = t;
    }
    assert.ok(full !== null && Math.abs(full - at) <= tol, `${id}: full at ${full}, measured ${at}`);
  }
});

test('star rise: rises from the bottom (97 %) to the centre by 1.4 s, ~142 deg/s', () => {
  const s = S({ pick: 'star-rise' });
  const song = { ...SONG, firstLyricSec: 8 };
  const plan = lyricIntroPlan(s, song)!;
  const at = (t: number) => lyricIntroFrame(plan, s, song, t, 480, 360, 'star')!.items[0] as Extract<IntroItem, { k: 'sym' }>;
  assert.equal(lyricIntroFrame(plan, s, song, 0.2, 480, 360)!.items.length, 0, 'black lead-in');
  assert.ok(Math.abs(at(0.367).y / 360 - 0.974) < 0.01);
  assert.ok(Math.abs(at(1.4).y / 360 - 0.5) < 0.01);
  const turn = (at(1.0).rot - at(0.5).rot) / 0.5 / (Math.PI / 180);
  assert.ok(Math.abs(turn - 142) < 2, `${turn} deg/s`);
});

test('sparkle flicker: 15 Hz steps between full and 84 % brightness, fading out for the hand-over', () => {
  const s = S({ pick: 'sparkle-flicker' });
  const plan = lyricIntroPlan(s, SONG)!;
  const ex = [1.0, 1.0 + 1 / 15, 1.0 + 2 / 15].map((t) => lyricIntroFrame(plan, s, SONG, t, 480, 360)!.exposure);
  assert.ok(Math.abs(Math.min(...ex) - 0.84) < 0.005 && Math.max(...ex) === 1, JSON.stringify(ex));
  assert.equal(lyricIntroFrame(plan, s, SONG, plan.dur - 1e-3, 480, 360)!.exposure, 1);
});

test('random: a seeded pick per video (same song = same intro), the variation slider and other songs change it', () => {
  const s = S({ pick: 'random' });
  const a = lyricIntroPickFor(SONG, s).id;
  assert.equal(lyricIntroPickFor(SONG, s).id, a);
  const picks = new Set<string>();
  for (let seed = 0; seed < 30; seed++) picks.add(lyricIntroPickFor(SONG, S({ pick: 'random', seed })).id);
  for (const t of ['A', 'B', 'C', 'D', 'E', 'F']) picks.add(lyricIntroPickFor({ ...SONG, title: t }, s).id);
  assert.ok(picks.size >= 8, `variety: ${[...picks].join(', ')}`);
  for (const id of picks) assert.notEqual(lyricIntroDef(id).group, 'symbol');
});

test('symbol: the intro\'s own, the bottom symbol, or a chosen one', () => {
  assert.equal(introSymbolFor(lyricIntroDef('star-rise'), S(), 'heart'), 'star5');
  assert.equal(introSymbolFor(lyricIntroDef('pop-glow'), S(), 'heart'), 'heart');
  assert.equal(introSymbolFor(lyricIntroDef('pop-glow'), S(), 'music-note'), 'note');
  assert.equal(introSymbolFor(lyricIntroDef('star-rise'), S({ symbol: 'bottom' }), 'moon'), 'moon');
  assert.equal(introSymbolFor(lyricIntroDef('star-rise'), S({ symbol: 'crown' }), 'moon'), 'crown');
});

const LINES: LyricLine[] = [{ id: 'a', text: 'a lovegame a lovegame', start: 3.13, end: 5, words: [] }] as unknown as LyricLine[];
const inp = (t: number, show = true) => ({ lyrics: LINES, timingOffsetMs: 0, timeSec: t, title: 'Lovegame', artist: 'Lady Gaga', beats: null, width: 360, height: 640, show, bg: '#531112', fg: '#F5C27F' });

test('Primo v1 / v2: on by default (Star rise), only in the export / while playing, off switch, other styles never', () => {
  for (const anim of ['kinetic-flip', 'editorial'] as const) {
    const style = { ...presetDefaults(anim), animationStyle: anim } as LyricStyleConfig;
    const f = classicIntroFrame(style, anim, inp(1.0));
    assert.ok(f, anim);
    assert.equal(f.plan.def.id, 'star-rise');
    assert.equal(f.palette.base, '#000000');
    assert.equal(f.palette.bg, '#531112', 'symbol / hand-over colour = the style background');
    assert.equal(classicIntroFrame(style, anim, inp(1.0, false)), null, 'paused preview: no intro');
    assert.equal(classicIntroFrame(style, anim, inp(3.2)), null, 'after the first lyric');
    assert.equal(classicIntroFrame({ ...style, lyricIntro: { enabled: false } }, anim, inp(1.0)), null);
    // the timing offset moves the first lyric (and so the intro) with it
    const early = classicIntroFrame(style, anim, { ...inp(1.0), timingOffsetMs: -2000 });
    assert.ok(early && early.plan.dur < 1.13, 'squeezed before the earlier first lyric');
    assert.equal(classicIntroFrame(style, anim, { ...inp(1.2), timingOffsetMs: -2000 }), null);
  }
  const other = { ...presetDefaults('primo-v1'), animationStyle: 'primo-v1' } as LyricStyleConfig;
  assert.equal(classicIntroFrame(other, 'primo-v1', inp(1.0)), null);
});
