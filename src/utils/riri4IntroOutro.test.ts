import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LYRIC_INTROS,
  LYRIC_INTRO_DEFAULTS,
  RIRI4_DESIGNS,
  RIRI4_INTROS,
  RIRI4_IDS,
  RIRI4_OUTRO_DEFAULT,
  RIRI4_OUTRO_MAX,
  RIRI4_OUTRO_MIN,
  RIRI4_INTRO_PICK_OPTIONS,
  RIRI4_OUTRO_OPTIONS,
  INTRO_TO_OUTRO,
  lyricIntroSettings,
  lyricIntroPlan,
  lyricIntroFrame,
  lyricIntroPickFor,
  riri4OutroDef,
  riri4OutroForIntro,
  riri4OutroPlan,
  riri4OutroFrame,
  type LyricIntroFrame,
  type LyricIntroSettings,
  type LyricIntroSong,
  type IntroItem,
} from './lyricIntro';
import { classicIntroFrame, classicOutroFrame, classicOutroPlan, riri4OutroHoldEnd } from './lyricIntroClassic';
import { presetDefaults } from './styleSettings';
import type { LyricLine, LyricStyleConfig } from '../types/studio';

const S = (p: Partial<LyricIntroSettings> = {}) => lyricIntroSettings({ ...LYRIC_INTRO_DEFAULTS, ...p });
const SONG: LyricIntroSong = { title: 'Lovegame', artist: 'Lady Gaga', firstLyricSec: 6.0, firstLine: 'a lovegame a lovegame' };
const OUT_SONG: LyricIntroSong = { ...SONG, lastLyricEndSec: 11.0 };
const SIZES: Array<[number, number]> = [
  [480, 360],
  [360, 640],
];

/** The frame is plainly the style background: a full background fill with nothing visible over it. */
function isBackground(f: LyricIntroFrame): boolean {
  if (Math.abs(f.exposure - 1) > 1e-3) return false;
  const visible = (it: IntroItem) => {
    if (it.k === 'blot' || it.k === 'streaks' || it.k === 'fill' || it.k === 'text') return it.alpha > 0.01;
    return it.alpha > 0.01;
  };
  let bg = false;
  for (const it of f.items) {
    if (it.k === 'fill' && it.shape.t === 'full' && it.alpha >= 1) bg = it.role === 'bg';
    else if (visible(it)) return false;
  }
  return bg;
}
const anyVisible = (f: LyricIntroFrame) => f.items.some((it) => it.alpha > 0.01);

test('riri v4 designs: 12+ new designs, each an intro and an outro, unique ids, listed in the pickers', () => {
  assert.ok(RIRI4_DESIGNS.length >= 12, `${RIRI4_DESIGNS.length} designs`);
  assert.equal(RIRI4_DESIGNS.length, 14);
  assert.equal(RIRI4_INTROS.length, RIRI4_DESIGNS.length);
  assert.equal(new Set(RIRI4_IDS).size, RIRI4_IDS.length, 'unique ids');
  assert.equal(new Set(RIRI4_DESIGNS.map((d) => d.label)).size, RIRI4_DESIGNS.length, 'unique labels');
  for (const d of RIRI4_DESIGNS) {
    assert.ok(d.label.length > 2 && d.hint.length > 10, d.id);
    assert.ok(d.nIn > 2 && d.nIn < 4, `${d.id} intro ${d.nIn}`);
    assert.ok(d.nOut > 2 && d.nOut < 4, `${d.id} outro ${d.nOut}`);
    const def = LYRIC_INTROS.find((x) => x.id === d.id);
    assert.ok(def, `${d.id} in LYRIC_INTROS`);
    assert.equal(def!.group, 'riri4');
    assert.equal(def!.symbol, 'bottom', 'draws the style bottom symbol by default');
    assert.equal(def!.natural, d.nIn);
  }
  // the riri v4 intro picker: Random first, then the 14 riri4 designs
  assert.deepEqual(RIRI4_INTRO_PICK_OPTIONS[0], ['random', 'Random (per video)']);
  assert.deepEqual(RIRI4_INTRO_PICK_OPTIONS.slice(1, 1 + RIRI4_IDS.length).map((o) => o[0]), [...RIRI4_IDS], 'its own designs first');
  assert.equal(RIRI4_INTRO_PICK_OPTIONS.length, LYRIC_INTROS.length + 1, 'then every other intro');
  assert.equal(new Set(RIRI4_INTRO_PICK_OPTIONS.map((o) => o[0])).size, RIRI4_INTRO_PICK_OPTIONS.length, 'no duplicates');
  // the outro picker lists the same 14 designs
  assert.deepEqual(RIRI4_OUTRO_OPTIONS.map((o) => o[0]), [...RIRI4_IDS]);
  assert.ok(RIRI4_IDS.includes(RIRI4_OUTRO_DEFAULT));
});

test('riri v4 intros: every design plays, is deterministic, ends on the background with the bottom symbol in', () => {
  for (const def of RIRI4_INTROS) {
    const s = S({ pick: def.id, colour: 'inverted' });
    for (const [W, H] of SIZES) {
      const song = { ...SONG, firstLyricSec: def.natural + 1.5 };
      const plan = lyricIntroPlan(s, song)!;
      assert.ok(plan, `${def.id} plan`);
      let shown = false;
      for (let t = 0; t < plan.dur; t += 0.1) {
        const a = lyricIntroFrame(plan, s, song, t, W, H, 'planet');
        const b = lyricIntroFrame(plan, s, song, t, W, H, 'planet');
        assert.deepEqual(a, b, `${def.id} t=${t}: deterministic`);
        if (a && anyVisible(a)) shown = true;
      }
      assert.ok(shown, `${def.id} ${W}x${H}: something on screen`);
      const last = lyricIntroFrame(plan, s, song, plan.dur - 1e-4, W, H, 'planet')!;
      assert.ok(isBackground(last), `${def.id} ${W}x${H}: last frame is the background`);
      assert.ok(last.bottomSymbol && last.bottomSymbol.alpha > 0.5, `${def.id}: bottom symbol in by the hand-over`);
      assert.equal(lyricIntroFrame(plan, s, song, plan.dur, W, H, 'planet'), null, 'gone at the first lyric');
    }
  }
});

test('outro settings: off by default for old saves, clamps, unknown ids', () => {
  const d = lyricIntroSettings(undefined);
  assert.equal(d.outro, 'off');
  assert.equal(d.outroPick, RIRI4_OUTRO_DEFAULT);
  assert.equal(d.outroSec, 2.4);
  assert.equal(lyricIntroSettings({ outro: 'same' }).outro, 'same');
  assert.equal(lyricIntroSettings({ outro: 'own' }).outro, 'own');
  assert.equal(lyricIntroSettings({ outro: 'nope' }).outro, 'off');
  assert.equal(lyricIntroSettings({ outroPick: 'nope' }).outroPick, RIRI4_OUTRO_DEFAULT);
  assert.equal(lyricIntroSettings({ outroPick: 'star-rise' }).outroPick, RIRI4_OUTRO_DEFAULT, 'only riri4 designs');
  assert.equal(lyricIntroSettings({ outroPick: 'riri4-comet' }).outroPick, 'riri4-comet');
  assert.equal(lyricIntroSettings({ outroSec: 0.1 }).outroSec, RIRI4_OUTRO_MIN);
  assert.equal(lyricIntroSettings({ outroSec: 99 }).outroSec, RIRI4_OUTRO_MAX);
  assert.equal(lyricIntroSettings({ outroSec: 'x' }).outroSec, 2.4);
  assert.equal(lyricIntroSettings({ outroSec: 3.3 }).outroSec, 3.3);
});

test('outro plan: off, disabled, no lyrics, no room, length clamps, starts after the last lyric and ends on the end', () => {
  const s = S({ outro: 'same' });
  assert.equal(riri4OutroPlan(S({ outro: 'off' }), OUT_SONG, 14), null, 'off');
  assert.equal(riri4OutroPlan(S({ outro: 'same', enabled: false }), OUT_SONG, 14), null, 'intro & outro switch off');
  assert.equal(riri4OutroPlan(s, SONG, 14), null, 'no last lyric end');
  assert.equal(riri4OutroPlan(s, OUT_SONG, 0), null);
  assert.equal(riri4OutroPlan(s, { ...OUT_SONG, lastLyricEndSec: 13.6 }, 14), null, '0.37 s left < 0.6 s');
  assert.equal(riri4OutroPlan(s, { ...OUT_SONG, lastLyricEndSec: 13.5 }, 14), null, '0.467 s left < 0.6 s');
  assert.equal(riri4OutroPlan(s, { ...OUT_SONG, lastLyricEndSec: 13.4 }, 14), null, '0.567 s left < 0.6 s');

  const p = riri4OutroPlan(s, OUT_SONG, 14)!;
  assert.equal(p.dur, 2.4);
  assert.equal(p.end, 14);
  assert.equal(p.start, 14 - 2.4);
  assert.ok(p.start >= 11.0 + 1 / 30, 'at least a frame after the last lyric');
  assert.equal(p.natural, RIRI4_DESIGNS.find((d) => d.id === p.def.id)!.nOut, 'the outro own natural length');
  assert.equal(p.def.id, 'riri4-rise-fill', 'same as the default star-rise intro');

  // the outro length setting, clamped to 0.6 .. 8 s
  assert.equal(riri4OutroPlan(S({ outro: 'same', outroSec: 0.1 }), OUT_SONG, 20)!.dur, 0.6);
  assert.equal(riri4OutroPlan(S({ outro: 'same', outroSec: 20 }), OUT_SONG, 20)!.dur, 8);
  assert.equal(riri4OutroPlan(S({ outro: 'same', outroSec: 3.2 }), OUT_SONG, 16)!.dur, 3.2);
  // only the room after the last lyric
  const tight = riri4OutroPlan(S({ outro: 'same', outroSec: 5 }), { ...OUT_SONG, lastLyricEndSec: 12.5 }, 14)!;
  assert.ok(Math.abs(tight.dur - (14 - (12.5 + 1 / 30))) < 1e-9);
  assert.ok(Math.abs(tight.start - (12.5 + 1 / 30)) < 1e-9);
  assert.equal(tight.end, 14);
  // the same room as a 0.6 s outro still works
  const min = riri4OutroPlan(S({ outro: 'same', outroSec: 2.4 }), { ...OUT_SONG, lastLyricEndSec: 13.35 }, 14);
  assert.ok(min && Math.abs(min.dur - 0.6167) < 0.001, JSON.stringify(min));
});

test('outro pick: same as the intro (riri4 -> itself, old intros mapped), its own design, random', () => {
  // every riri4 intro used as the intro plays itself as the outro
  for (const id of RIRI4_IDS) {
    const p = riri4OutroPlan(S({ pick: id, outro: 'same' }), OUT_SONG, 14)!;
    assert.equal(p.def.id, id, id);
    assert.equal(riri4OutroForIntro(id), id);
  }
  // the older intros map to the closest riri4 design
  assert.equal(riri4OutroForIntro('star-rise'), 'riri4-rise-fill');
  assert.equal(riri4OutroForIntro('sparkle-bloom'), 'riri4-sparkle-burst');
  assert.equal(riri4OutroForIntro('sparkle-flicker'), 'riri4-sparkle-burst');
  assert.equal(riri4OutroForIntro('star-bounce'), 'riri4-drop-bounce');
  assert.equal(riri4OutroForIntro('spin-in'), 'riri4-spin-trail');
  assert.equal(riri4OutroForIntro('pop-glow'), 'riri4-glow-pulse');
  assert.equal(riri4OutroForIntro('light-sweep'), 'riri4-glow-pulse');
  assert.equal(riri4OutroForIntro('iris'), 'riri4-ring-pulse');
  assert.equal(riri4OutroForIntro('ink-spread'), 'riri4-portal');
  assert.equal(riri4OutroForIntro('focus-pull'), 'riri4-portal');
  assert.equal(riri4OutroForIntro('split-reveal'), 'riri4-bloom-petals');
  assert.equal(riri4OutroForIntro('title-card'), RIRI4_OUTRO_DEFAULT);
  for (const [from, to] of Object.entries(INTRO_TO_OUTRO)) assert.ok(RIRI4_IDS.includes(to), `${from} -> ${to}`);
  // "Same as the intro" with an old intro plays the mapped design
  assert.equal(riri4OutroPlan(S({ pick: 'spin-in', outro: 'same' }), OUT_SONG, 14)!.def.id, 'riri4-spin-trail');
  // random intro: the outro is whatever the intro picked for this video
  for (const seed of [0, 1, 2, 7, 42]) {
    const s = S({ pick: 'random', seed, outro: 'same' });
    const intro = lyricIntroPickFor(OUT_SONG, s).id;
    assert.equal(riri4OutroPlan(s, OUT_SONG, 14)!.def.id, riri4OutroForIntro(intro));
  }
  // its own design
  const own = riri4OutroPlan(S({ pick: 'star-rise', outro: 'own', outroPick: 'riri4-comet' }), OUT_SONG, 14)!;
  assert.equal(own.def.id, 'riri4-comet');
  assert.equal(riri4OutroDef('nope').id, RIRI4_OUTRO_DEFAULT);
});

test('outro frames: every design plays on the background, is deterministic, and ends on the background', () => {
  for (const id of RIRI4_IDS) {
    const s = S({ pick: id, outro: 'own', outroPick: id, outroSec: 2.4 });
    for (const [W, H] of SIZES) {
      const plan = riri4OutroPlan(s, OUT_SONG, 14)!;
      assert.equal(riri4OutroFrame(plan, s, OUT_SONG, plan.start - 0.01, W, H, 'planet'), null, `${id}: nothing before the outro`);
      assert.equal(riri4OutroFrame(plan, s, OUT_SONG, plan.end, W, H, 'planet'), null, `${id}: gone at the end`);
      assert.equal(riri4OutroFrame(plan, s, OUT_SONG, plan.end + 1, W, H, 'planet'), null);
      assert.equal(riri4OutroFrame(null, s, OUT_SONG, 12, W, H, 'planet'), null);
      const first = riri4OutroFrame(plan, s, OUT_SONG, plan.start, W, H, 'planet')!;
      assert.ok(first, `${id}: a frame at the start`);
      assert.equal(first.base, 'bg', `${id}: on the background`);
      assert.ok(first.bottomSymbol && Math.abs(first.bottomSymbol.alpha - 1) < 1e-6, `${id}: the gap frame's bottom symbol`);
      assert.ok(!anyVisible(first), `${id}: nothing drawn yet at T=0`);
      let shown = false;
      for (let t = plan.start; t < plan.end; t += 0.05) {
        const a = riri4OutroFrame(plan, s, OUT_SONG, t, W, H, 'planet');
        const b = riri4OutroFrame(plan, s, OUT_SONG, t, W, H, 'planet');
        assert.deepEqual(a, b, `${id} t=${t}: deterministic`);
        if (a && anyVisible(a)) shown = true;
      }
      assert.ok(shown, `${id} ${W}x${H}: something on screen`);
      const last = riri4OutroFrame(plan, s, OUT_SONG, plan.end - 1e-4, W, H, 'planet')!;
      assert.ok(isBackground(last), `${id} ${W}x${H}: last frame is the background`);
      assert.ok(last.bottomSymbol && last.bottomSymbol.alpha > 0.5, `${id}: bottom symbol back at the end`);
    }
  }
});

test('outro frames: the bottom symbol fades out in the first 0.22 s, the motif starts small and the clock fills the length', () => {
  const s = S({ pick: 'riri4-rise-fill', outro: 'own', outroPick: 'riri4-rise-fill', outroSec: 2.4 });
  const plan = riri4OutroPlan(s, OUT_SONG, 14)!;
  const a = riri4OutroFrame(plan, s, OUT_SONG, plan.start + 0.11, 480, 360, 'planet')!;
  assert.ok(a.bottomSymbol && Math.abs(a.bottomSymbol.alpha - 0.5) < 0.02, `half faded: ${a.bottomSymbol?.alpha}`);
  const b = riri4OutroFrame(plan, s, OUT_SONG, plan.start + 0.3, 480, 360, 'planet')!;
  assert.equal(b.bottomSymbol, null, 'gone after the fade');
  // a shorter outro runs the same design faster, a longer one slower: the covered frame is at the same share of the length
  const coverShare = (sec: number, dur: number) => {
    const ss = S({ pick: 'riri4-rise-fill', outro: 'own', outroPick: 'riri4-rise-fill', outroSec: sec });
    const p = riri4OutroPlan(ss, OUT_SONG, dur)!;
    let lo = 0;
    let hi = p.dur;
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2;
      const f = riri4OutroFrame(p, ss, OUT_SONG, p.start + mid, 480, 360, 'planet')!;
      if (isBackground(f)) hi = mid;
      else lo = mid;
    }
    return hi / p.dur;
  };
  const share = coverShare(2.4, 14);
  assert.ok(Math.abs(share - coverShare(1.2, 14)) < 0.01, 'same share of a shorter outro');
  assert.ok(Math.abs(share - coverShare(4, 14)) < 0.01, 'same share of a longer outro');
  assert.ok(share > 0.75 && share < 0.95, `covered near the end: ${share}`);
});

test('riri v4 style: the outro plays after the last lyric, only in riri v4, and holds the last line until it starts', () => {
  const lines = [
    { id: 'a', text: 'a lovegame', start: 6.0, end: 8.0, words: [] },
    { id: 'b', text: 'a lovegame a lovegame', start: 9.0, end: 11.0, words: [] },
  ] as unknown as LyricLine[];
  const style = { ...presetDefaults('riri-v4'), animationStyle: 'riri-v4' } as LyricStyleConfig;
  assert.equal(style.lyricIntro?.outro, 'same', 'riri v4 default: the outro is on, same as the intro');
  assert.equal(style.lyricIntro?.outroPick, RIRI4_OUTRO_DEFAULT);
  assert.equal(style.lyricIntro?.outroSec, 2.4);
  const base = { lyrics: lines, timingOffsetMs: 0, title: 'Lovegame', artist: 'Lady Gaga', width: 480, height: 360, show: true, bg: '#1A2B1E', fg: '#E8D9BC', durationSec: 14 };
  const got = classicOutroPlan(style, 'riri-v4', base);
  assert.ok(got, 'a plan for riri v4');
  assert.equal(got!.plan.start, 14 - 2.4);
  assert.equal(got!.plan.def.id, 'riri4-rise-fill');
  assert.equal(classicOutroPlan(style, 'editorial', base), null, 'not for other styles');
  assert.equal(classicOutroPlan(style, 'kinetic-flip', base), null);
  assert.equal(classicOutroPlan({ ...style, lyricIntro: { ...style.lyricIntro, outro: 'off' } }, 'riri-v4', base), null);
  // the frame: nothing before the outro, on the background, the style colours
  assert.equal(classicOutroFrame(style, 'riri-v4', { ...base, timeSec: 11.0 }), null, 'not during the lyrics');
  const f = classicOutroFrame(style, 'riri-v4', { ...base, timeSec: 12.0 });
  assert.ok(f, 'a frame at 12 s');
  assert.equal(f!.palette.base, '#1A2B1E', 'on the forest green');
  assert.equal(f!.palette.bg, '#1A2B1E');
  assert.equal(f!.palette.fg, '#E8D9BC', 'the symbol in the cream');
  assert.equal(classicOutroFrame(style, 'riri-v4', { ...base, timeSec: 12.0, show: false }), null, 'paused preview: no outro');
  assert.equal(classicOutroFrame({ ...style, lyricIntro: { ...style.lyricIntro, enabled: false } }, 'riri-v4', { ...base, timeSec: 12.0 }), null);
  assert.equal(classicOutroFrame(style, 'riri-v4', { ...base, timeSec: 14.0 }), null, 'gone at the end');
  assert.equal(classicOutroFrame(style, 'riri-v4', { ...base, lyrics: [] as unknown as LyricLine[], timeSec: 12.0 }), null, 'no lyrics: no outro');
  // the last lyric's hold ends when the outro starts
  assert.equal(riri4OutroHoldEnd(style, 'riri-v4', base), 14 - 2.4);
  assert.equal(riri4OutroHoldEnd(style, 'editorial', base), null);
  assert.equal(riri4OutroHoldEnd({ ...style, lyricIntro: { ...style.lyricIntro, outro: 'off' } }, 'riri-v4', base), null);
  // the intro is unchanged: still the reference star rise, and it never overlaps the outro
  const intro = classicIntroFrame(style, 'riri-v4', { ...base, timeSec: 1.0 });
  assert.ok(intro && intro.plan.def.id === 'star-rise');
  // timing offset moves the outro with the lyrics
  const shifted = classicOutroPlan(style, 'riri-v4', { ...base, timingOffsetMs: 2000 })!;
  assert.equal(shifted.plan.end, 14, 'the outro still ends on the end of the clip');
  assert.equal(shifted.plan.start, 14 - shifted.plan.dur);
  assert.ok(shifted.plan.dur < 2.4 && shifted.plan.dur > 0.9, `less room after the later last lyric: ${shifted.plan.dur}`);
  assert.ok(shifted.plan.start >= 13.0 + 1 / 30, 'still after the shifted last lyric');
  assert.equal(classicOutroPlan(style, 'riri-v4', { ...base, timingOffsetMs: 4000 }), null, 'the lyrics run to the end: no outro');
});

test('other styles are untouched: no outro, default intro unchanged', () => {
  for (const id of ['primo-v1', 'editorial', 'kinetic-flip'] as const) {
    const style = { ...presetDefaults(id), animationStyle: id } as LyricStyleConfig;
    assert.notEqual(lyricIntroSettings(style.lyricIntro).outro === 'same' && style.lyricIntro?.outroPick, 'riri4-comet', id);
    const lines = [{ id: 'a', text: 'a lovegame', start: 3.0, end: 5.0, words: [] }] as unknown as LyricLine[];
    assert.equal(
      classicOutroPlan(style, id, { lyrics: lines, timingOffsetMs: 0, title: 'Lovegame', artist: 'Lady Gaga', durationSec: 14 }),
      null,
      `${id}: no riri v4 outro`
    );
  }
  assert.equal(lyricIntroSettings(presetDefaults('primo-v1').lyricIntro).pick, 'star-rise');
  assert.equal(lyricIntroSettings(presetDefaults('primo-v1').lyricIntro).outro, 'off');
});
