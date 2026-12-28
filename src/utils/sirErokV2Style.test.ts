import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import {
  EROK2_MOVE_PERIOD,
  EROK2_MOVE_KEYS,
  EROK2_CASE,
  EROK2_FONTS,
  EROK2_LAND,
  EROK2_PORT,
  SIR_EROK_V2_DEFAULTS,
  SIR_EROK_V2_SPEC,
  erok2BarHeights,
  erok2BlockCenter,
  erok2Box,
  erok2Move,
  erok2MatchReferenceMove,
  erok2IsReferenceMove,
  erok2Curly,
  erok2Geo,
  erok2IsRedLine,
  erok2LastStep,
  erok2Project,
  erok2Syllables,
  erok2Tilt,
  erok2UnderAlpha,
  erok2Visible,
  erok2WordSteps,
  erok2IsLight,
  erok2Layout,
  erok2LineFx,
  erok2Overlay,
  erok2ResetToReference,
  erok2SegAt,
  erok2Spin,
  erok2StretchWord,
  erok2View,
  mixHex,
  planErok2,
  sirErokV2FontLoads,
  sirErokV2Settings,
  type Erok2Measure,
  type SirErokV2Settings,
} from './sirErokV2Style';
import { ANIMATION_STYLES } from '../data/presets';
import { familyCreator, familyOf } from '../data/styleLibrary';
import { presetDefaults } from './styleSettings';

const L = (ws: Array<[string, number]>, end: number): LyricLine => {
  const words = ws.map(([text, start], i) => ({ text, start, end: ws[i + 1]?.[1] ?? end }));
  return { id: `l${ws[0][1]}`, text: words.map((w) => w.text).join(' '), start: words[0].start, end, words } as unknown as LyricLine;
};
const S = (p: Partial<SirErokV2Settings> = {}): SirErokV2Settings => ({ ...SIR_EROK_V2_DEFAULTS, ...p });
const other = EROK2_FONTS.find((f) => f.id !== SIR_EROK_V2_DEFAULTS.font)!;
/** A stand-in for the canvas text measurer: every glyph is 0.45 em wide. */
const measure: Erok2Measure = (text, px) => Array.from(text).length * 0.45 * px;
const REF: LyricLine[] = [
  L([['Too', 0.6], ['high', 0.86]], 1.3),
  L([['Do', 1.3], ['you', 1.5]], 2.0),
  L([['feel', 2.0], ['me', 2.2], ['now?', 2.5]], 3.2),
  L([["Can't", 3.2], ['come', 3.4], ['down', 3.6]], 4.4),
  L([['Losing', 4.4], ['my', 4.6], ['head', 4.8], ['spinnin', 5.0]], 6.0),
];

test('settings: defaults fill a blank save, ranges clamp, broken values fall back', () => {
  assert.deepEqual(sirErokV2Settings({}), SIR_EROK_V2_DEFAULTS);
  assert.deepEqual(sirErokV2Settings(undefined), SIR_EROK_V2_DEFAULTS);
  assert.deepEqual(sirErokV2Settings(null), SIR_EROK_V2_DEFAULTS);
  const s = sirErokV2Settings({
    sirErokV2: {
      maxEm1: 900,
      maxEm: -5,
      pitch: 99,
      boxWidth: 1,
      boxHeight: 1000,
      camAmount: 999,
      camSpeed: 0,
      spin: -20,
      gradient: 80,
      tracking: 50,
      fontWeight: 450,
      bg: 'red',
      bgFlip: 'nope',
      accentMode: 'sometimes',
      textCase: 'UPPER',
      font: 'custom:My Narrow',
      handleText: 'x'.repeat(200),
      seed: 1e9,
    } as never,
  });
  for (const k of Object.keys(SIR_EROK_V2_SPEC) as Array<keyof typeof SIR_EROK_V2_SPEC>) {
    const sp = SIR_EROK_V2_SPEC[k];
    const v = s[k] as number;
    assert.ok(Number.isFinite(v) && v >= sp.min && v <= sp.max, `${k}=${v}`);
  }
  assert.equal(s.maxEm1, 60);
  assert.equal(s.maxEm, 8);
  assert.equal(s.pitch, 1.8);
  assert.equal(s.camAmount, 300);
  assert.equal(s.camSpeed, 0.25);
  assert.equal(s.spin, 0);
  assert.equal(s.fontWeight, 500); // rounded to the 100 steps the font has
  assert.equal(s.bg, SIR_EROK_V2_DEFAULTS.bg);
  assert.equal(s.bgFlip, 'off');
  assert.equal(s.accentMode, SIR_EROK_V2_DEFAULTS.accentMode);
  assert.equal(s.textCase, 'asis');
  assert.equal(s.font, 'custom:My Narrow');
  assert.equal(s.handleText.length, 64);
  assert.equal(s.seed, 99999);
  // what comes out goes back in unchanged (a save round-trip never drifts)
  assert.deepEqual(sirErokV2Settings({ sirErokV2: s }), s);
  assert.equal(sirErokV2Settings({ sirErokV2: { font: 'nope' } as never }).font, SIR_EROK_V2_DEFAULTS.font);
  assert.equal(sirErokV2Settings({ sirErokV2: { font: other.id } as never }).font, other.id);
  // a save from settings v1 (tuned to the first clip) takes the v2 look but keeps the person's choices
  const old = sirErokV2Settings({ sirErokV2: { v: 1, font: 'narrow', spin: 83, maxEm1: 39, handleText: '@me', camAmount: 50, accentMode: 'random', dust: 40 } as never });
  assert.equal(old.font, SIR_EROK_V2_DEFAULTS.font);
  assert.equal(old.spin, SIR_EROK_V2_DEFAULTS.spin);
  assert.equal(old.maxEm1, SIR_EROK_V2_DEFAULTS.maxEm1);
  assert.equal(old.handleText, '@me');
  assert.equal(old.camAmount, 100); // v4: every old save takes the measured movement
  assert.equal(old.accentMode, 'random');
  assert.equal(old.dust, 40);
  assert.equal(old.v, 4);
  // a v2 save that holds the old defaults takes the v3 text (still) and the v4 movement; text values
  // the person changed are kept
  const v2 = sirErokV2Settings({ sirErokV2: { v: 2, tilt: 3, wobble: 80, jitter: 1.5, camAmount: 100, camSpeed: 1, spin: 130, tiltSway: 0 } as never });
  assert.deepEqual([v2.tilt, v2.wobble, v2.jitter, v2.camAmount, v2.camSpeed, v2.spin, v2.tiltSway], [0, 0, 0, 100, 1, 170, 0]);
  const v2own = sirErokV2Settings({ sirErokV2: { v: 2, tilt: 5, camAmount: 60, spin: 200 } as never });
  assert.deepEqual([v2own.tilt, v2own.camAmount, v2own.spin], [5, 100, 200]);
  // v3 (the old 2.99 s camera at 180 % / 1.3x, sway 2.5): the movement becomes the measured one, the rest stays
  const v3 = sirErokV2Settings({ sirErokV2: { v: 3, camAmount: 180, camSpeed: 1.3, tiltSway: 2.5, spin: 222, camOn: false, dust: 12 } as never });
  assert.deepEqual([v3.camAmount, v3.camSpeed, v3.tiltSway, v3.spin, v3.camOn, v3.dust, v3.v], [100, 1, 0, 222, false, 12, 4]);
  assert.ok(erok2IsReferenceMove(sirErokV2Settings({ sirErokV2: { v: 3, camAmount: 140, camSpeed: 2 } as never })));
  // a v4 save keeps every movement setting
  const v4 = sirErokV2Settings({ sirErokV2: { v: 4, camAmount: 140, camSpeed: 2, moveSlack: 30, shakeZ: 20, moveSeed: 7 } as never });
  assert.deepEqual([v4.camAmount, v4.camSpeed, v4.moveSlack, v4.shakeZ, v4.moveSeed], [140, 2, 30, 20, 7]);
  assert.equal(sirErokV2Settings({ sirErokV2: { v: 1, accentMode: 'off' } as never }).accentMode, SIR_EROK_V2_DEFAULTS.accentMode);
  // the CD image id survives a round trip (the panel saves the whole settings object)
  assert.equal(sirErokV2Settings({ sirErokV2: { cdImageId: 'photo_9' } as never }).cdImageId, 'photo_9');
});

test('reset to reference keeps the typed handle, the seed and an uploaded face', () => {
  const s = S({ handleText: '@me', seed: 42, camAmount: 10, font: 'custom:X', accentMode: 'random' });
  const r = erok2ResetToReference(s);
  assert.equal(r.handleText, '@me');
  assert.equal(r.seed, 42);
  assert.equal(r.font, 'custom:X');
  assert.equal(r.camAmount, SIR_EROK_V2_DEFAULTS.camAmount);
  assert.equal(r.accentMode, 'line');
  assert.equal(erok2ResetToReference(S({ font: other.id })).font, SIR_EROK_V2_DEFAULTS.font);
  // the CD image and the disc picture choice are the person's, not part of the look
  const c = erok2ResetToReference(S({ cdImageId: 'photo_1', discSource: 'print', caseYaw: -30 }));
  assert.equal(c.cdImageId, 'photo_1');
  assert.equal(c.discSource, 'print');
  assert.equal(c.caseYaw, SIR_EROK_V2_DEFAULTS.caseYaw);
  assert.equal(mixHex('#000000', '#FFFFFF', 0.5), '#808080');
  assert.equal(mixHex('#EE1B2E', '#000000', 0), '#EE1B2E');
});

test('the style is in the library, the preset opens on the reference look and saves to the cloud', () => {
  const preset = ANIMATION_STYLES.find((x) => x.id === 'sir-erok-v2');
  assert.ok(preset, 'preset');
  assert.equal(preset?.patch?.animationStyle, 'sir-erok-v2');
  assert.equal(familyOf('sir-erok-v2')?.id, 'sirerok');
  assert.equal(familyCreator('sir-erok-v2'), '@sir.erok');
  const p = presetDefaults('sir-erok-v2');
  assert.equal(p.animationStyle, 'sir-erok-v2');
  assert.deepEqual(sirErokV2Settings(p), SIR_EROK_V2_DEFAULTS);
  // the 4:3 frame of the reference clip
  assert.equal(p.aspectRatio, '4:3');
});

test('stage: the 4:3 reference stage, wider frames centre it, portrait gets its own stage', () => {
  const a = erok2View(1440, 1080); // the reference clip
  assert.equal(a.k, 1);
  assert.equal(a.ox, 0);
  assert.equal(a.stage, EROK2_LAND);
  const b = erok2View(1920, 1080); // 16:9: the 4:3 stage in the middle
  assert.equal(b.k, 1);
  assert.equal(b.ox, 240);
  const c = erok2View(1080, 1920);
  assert.equal(c.stage, EROK2_PORT);
  assert.ok(c.stage.portrait);
  // measured on the reference: disc centre (1146.5, 541.4), R = 0.2207 H
  assert.ok(Math.abs(EROK2_LAND.R / EROK2_LAND.sh - 0.2207) < 0.001);
  // the text block: the settings' percentages in landscape, the stage's own centre in portrait
  const land = erok2BlockCenter(S(), EROK2_LAND);
  assert.ok(Math.abs(land.x - (SIR_EROK_V2_DEFAULTS.boxCenterX / 100) * 1440) < 1e-9 && Math.abs(land.y - (SIR_EROK_V2_DEFAULTS.boxCenterY / 100) * 1080) < 1e-9);
  const port = erok2BlockCenter(S(), EROK2_PORT);
  assert.equal(port.x, 540);
  assert.equal(port.y, EROK2_PORT.boxCY);
  const moved = erok2BlockCenter(S({ boxCenterY: SIR_EROK_V2_DEFAULTS.boxCenterY + 10, boxCenterX: SIR_EROK_V2_DEFAULTS.boxCenterX + 10 }), EROK2_LAND);
  assert.ok(Math.abs(moved.y - land.y - 0.1 * 1080) < 1e-9 && Math.abs(moved.x - land.x - 0.1 * 1440) < 1e-9);
  for (const st of [EROK2_LAND, EROK2_PORT]) {
    const g = erok2Geo(st);
    // the whole case (in 3D) and the bars stay inside the stage
    for (const [x, y] of [
      [EROK2_CASE.left, EROK2_CASE.top],
      [EROK2_CASE.right, -EROK2_CASE.spineH],
      [EROK2_CASE.right, EROK2_CASE.spineH],
      [EROK2_CASE.left, EROK2_CASE.bottom],
    ] as const) {
      const q = erok2Project(x, y, SIR_EROK_V2_DEFAULTS.caseYaw, 0);
      const X = g.discX + q.x * g.R;
      const Y = g.discY + q.y * g.R;
      assert.ok(X > 0 && X < st.sw && Y > 0 && Y < st.sh, `case corner in stage ${st.sw}: ${X},${Y}`);
    }
    assert.ok(g.waveX0 > 0 && g.waveX1 < st.sw && g.waveY < st.sh, 'bars in stage');
    assert.ok(g.handleY > 0 && g.handleX > 0, 'handle in stage');
    const box = erok2Box(S(), st);
    const bc = erok2BlockCenter(S(), st);
    assert.ok(bc.x - box.w / 2 >= 0 && bc.x + box.w / 2 <= st.sw, 'text box in stage');
  }
  // the text box ends left of the case (landscape)
  const box = erok2Box(S(), EROK2_LAND);
  const left = erok2Project(EROK2_CASE.left, 0, SIR_EROK_V2_DEFAULTS.caseYaw, 0);
  assert.ok(land.x + box.w / 2 < EROK2_LAND.discX + left.x * EROK2_LAND.R + 40);
  // portrait: the text sits below the case
  const gp = erok2Geo(EROK2_PORT);
  assert.ok(port.y - erok2Box(S(), EROK2_PORT).h / 2 > gp.discY + 1.05 * gp.R, 'text below the case');
});

test('3D case: yaw 15 deg makes the right side 1.19x taller, the disc an ellipse of ~0.97 (measured)', () => {
  const y = SIR_EROK_V2_DEFAULTS.caseYaw;
  assert.equal(y, 15);
  const hL = erok2Project(EROK2_CASE.left, EROK2_CASE.bottom, y, 0).y - erok2Project(EROK2_CASE.left, EROK2_CASE.top, y, 0).y;
  const hR = erok2Project(EROK2_CASE.right, EROK2_CASE.bottom, y, 0).y - erok2Project(EROK2_CASE.right, EROK2_CASE.top, y, 0).y;
  assert.ok(Math.abs(hR / hL - 1.19) < 0.03, `ratio ${hR / hL}`);
  const w = erok2Project(1, 0, y, 0).x - erok2Project(-1, 0, y, 0).x;
  const h = erok2Project(0, 1, y, 0).y - erok2Project(0, -1, y, 0).y;
  assert.ok(Math.abs(w / h - 0.97) < 0.02, `ellipse ${w / h}`);
  // flat case at 0 / 0; no sway by default (the motion clip's case never turns), the slider adds one
  const flat = erok2Project(0.5, -0.5, 0, 0);
  assert.ok(Math.abs(flat.x - 0.5) < 1e-12 && Math.abs(flat.y + 0.5) < 1e-12 && Math.abs(flat.k - 1) < 1e-12);
  assert.deepEqual(erok2Tilt(3.3, S({ tiltSway: 0 })), { yaw: 15, pitch: 0 });
  assert.deepEqual(erok2Tilt(1.5, S()), { yaw: 15, pitch: 0 });
  const sw = erok2Tilt(1.5, S({ tiltSway: 10 }));
  assert.ok(Math.abs(sw.yaw - 15) > 1, 'sway moves the tilt');
});

// measured on the motion clip (work/sir-erok-cd/analysis/trans.npy): [time s, dx, dy] in case heights about the loop mean
const REF_SAMPLES: Array<[number, number, number]> = [
  [2.0, -0.0034, -0.0175],
  [3.49167, -0.0613, -0.0256],
  [5.0, -0.0132, 0.0083],
  [8.255, -0.0034, -0.0175],
  [12.59333, 0.0176, 0.0133],
  [16.89833, -0.0134, 0.0066],
];

test('CD movement: the measured 1.25 s loop by default (translation only), exact at the clip frames', () => {
  const D = SIR_EROK_V2_DEFAULTS;
  assert.equal(EROK2_MOVE_PERIOD, 1.25);
  assert.ok(erok2IsReferenceMove(D));
  for (const [t, x, y] of REF_SAMPLES) {
    const m = erok2Move(t, D);
    // 0.4 % of the case height = 2.4 px at the clip's 1080p (frame-time jitter of the recording)
    assert.ok(Math.abs(m.dx - x) < 0.004 && Math.abs(m.dy - y) < 0.004, `t ${t}: ${m.dx}, ${m.dy} vs ${x}, ${y}`);
    assert.equal(m.s, 1);
    assert.equal(m.rot, 0);
  }
  // closed loop, zero mean, the measured extents
  let lx = Infinity, hx = -Infinity, ly = Infinity, hy = -Infinity, mx = 0, my = 0;
  const N = 400;
  for (let i = 0; i < N; i++) {
    const m = erok2Move((i / N) * EROK2_MOVE_PERIOD, D);
    lx = Math.min(lx, m.dx); hx = Math.max(hx, m.dx); ly = Math.min(ly, m.dy); hy = Math.max(hy, m.dy);
    mx += m.dx / N; my += m.dy / N;
  }
  assert.ok(Math.abs(mx) < 1e-9 && Math.abs(my) < 1e-9);
  assert.ok(Math.abs(lx + 0.072) < 0.002 && Math.abs(hx - 0.065) < 0.002, `x ${lx}..${hx}`);
  assert.ok(Math.abs(ly + 0.034) < 0.002 && Math.abs(hy - 0.0265) < 0.002, `y ${ly}..${hy}`);
  const a = erok2Move(0.3, D);
  const b = erok2Move(0.3 + EROK2_MOVE_PERIOD * 7, D);
  assert.ok(Math.abs(a.dx - b.dx) < 1e-9 && Math.abs(a.dy - b.dy) < 1e-9);
  // the disc in the clip does not spin; the spin stays a separate (picture) setting
  assert.equal(D.spin, 170);
  assert.ok(Math.abs(erok2Spin(1, 130) - (130 * Math.PI) / 180) < 1e-12);
});

test('CD movement settings: amplitude, speed, angle, strength, slack, shakes, lean, zoom, beat', () => {
  const D = SIR_EROK_V2_DEFAULTS;
  const at = (t: number, p: Partial<typeof D> = {}, beat = 0) => erok2Move(t, { ...D, ...p }, beat);
  const base = at(0.4);
  // amplitude and strength scale the path; 0 stops it
  const big = at(0.4, { camAmount: 200 });
  assert.ok(Math.abs(big.dx - 2 * base.dx) < 1e-12 && Math.abs(big.dy - 2 * base.dy) < 1e-12);
  const half = at(0.4, { camStrength: 50 });
  assert.ok(Math.abs(half.dx - base.dx / 2) < 1e-12);
  const off = at(0.4, { camAmount: 0 });
  assert.ok(Math.abs(off.dx) < 1e-12 && Math.abs(off.dy) < 1e-12 && off.s === 1);
  // speed 2 = the same loop at twice the time
  const fast = at(0.4, { camSpeed: 2 });
  const slow = at(0.8);
  assert.ok(Math.abs(fast.dx - slow.dx) < 1e-12 && Math.abs(fast.dy - slow.dy) < 1e-12);
  // the angle turns the path (90 deg: x -> y)
  const turned = at(0.4, { moveAngle: 90 });
  assert.ok(Math.abs(turned.dx + base.dy) < 1e-9 && Math.abs(turned.dy - base.dx) < 1e-9);
  // slack lags the path (still a closed loop, still zero mean) and changes it more as it grows
  const err = (p: Partial<typeof D>) => {
    let e = 0;
    for (let i = 0; i < 100; i++) {
      const t = (i / 100) * 1.25;
      const r = at(t);
      const m = at(t, p);
      e += Math.hypot(m.dx - r.dx, m.dy - r.dy);
    }
    return e / 100;
  };
  assert.ok(err({ moveSlack: 10 }) > 1e-4 && err({ moveSlack: 100 }) > err({ moveSlack: 10 }));
  const sa = at(0.2, { moveSlack: 70 });
  const sb = at(0.2 + 1.25 * 3, { moveSlack: 70 });
  assert.ok(Math.abs(sa.dx - sb.dx) < 1e-9);
  // shakes: seeded, deterministic, add sideways / size motion
  const sh = at(0.4, { shakeXY: 100, moveSeed: 5 });
  assert.deepEqual(sh, at(0.4, { shakeXY: 100, moveSeed: 5 }));
  assert.ok(Math.hypot(sh.dx - base.dx, sh.dy - base.dy) > 0.002);
  assert.notDeepEqual(sh, at(0.4, { shakeXY: 100, moveSeed: 6 }));
  const z = at(0.4, { shakeZ: 100 });
  assert.ok(Math.abs(z.s - 1) > 1e-4 && Math.abs(z.s - 1) <= 0.03 * 3 + 1e-9);
  // lean rolls with the sideways speed; zoom pulse breathes once a loop; the beat kicks
  assert.ok(Math.abs(at(0.3, { lean: 8 }).rot) > 0.5);
  assert.ok(at(0.625, { zoomPulse: 100 }).s > 1.05);
  assert.ok(Math.abs(at(0, { zoomPulse: 100 }).s - 1) < 1e-12);
  const kick = at(0.4, { beatReact: 100 }, 1);
  assert.ok(kick.s > 1.05 && kick.dy > base.dy);
  assert.equal(at(0.4, {}, 1).s, 1);
  // Match reference movement puts back only the movement
  const changed = { ...D, camAmount: 40, shakeZ: 30, tiltSway: 4, spin: 99, dust: 20 };
  const m = erok2MatchReferenceMove(changed);
  assert.ok(erok2IsReferenceMove(m));
  assert.equal(m.spin, 99);
  assert.equal(m.dust, 20);
  for (const k of EROK2_MOVE_KEYS) assert.equal(m[k], D[k]);
});

test('syllables: long words reveal syllable by syllable ("te", "tele", "telephone")', () => {
  assert.deepEqual(erok2Syllables('telephone'), ['te', 'le', 'phone']);
  assert.deepEqual(erok2Syllables('bubbly'), ['bub', 'bly']);
  assert.deepEqual(erok2Syllables('gonna'), ['gon', 'na']);
  assert.deepEqual(erok2Syllables('home'), ['home']);
  assert.deepEqual(erok2Syllables("you're"), ["you're"]);
  assert.deepEqual(erok2Syllables("sippin'"), ['sip', "pin'"]);
  assert.deepEqual(erok2Syllables('the'), ['the']);
  // reference: "telephone" 4.933 -> te, 5.133 tele, 5.467 telephone; steps at most 0.22 s apart
  const st = erok2WordSteps('telephone', 4.933, 6.033, 'long');
  assert.deepEqual(st.map((x) => x.text), ['te', 'tele', 'telephone']);
  assert.ok(Math.abs(st[1].start - 5.153) < 1e-9 && Math.abs(st[2].start - 5.373) < 1e-9);
  // 'long' leaves two-syllable words whole, 'all' splits them, 'off' never
  assert.equal(erok2WordSteps('gonna', 1, 1.4, 'long').length, 1);
  assert.equal(erok2WordSteps('gonna', 1, 1.4, 'all').length, 2);
  assert.equal(erok2WordSteps('telephone', 1, 2, 'off').length, 1);
  const seg = planErok2([L([['My', 4.733], ['telephone', 4.933]], 6.033)], 8, 0.4, 'long')[0];
  assert.deepEqual(erok2Visible(seg, 4.8), ['My']);
  assert.deepEqual(erok2Visible(seg, 4.95), ['My', 'te']);
  assert.deepEqual(erok2Visible(seg, 5.2), ['My', 'tele']);
  assert.deepEqual(erok2Visible(seg, 5.9), ['My', 'telephone']);
  assert.ok(Math.abs(erok2LastStep(seg, 5.2) - 5.153) < 1e-9);
  assert.equal(erok2Curly("you're"), 'you\u2019re');
});

test('red line: every 4th line is red over the previous white line, which holds then fades', () => {
  const segs = planErok2(REF.concat([L([['My', 6.0], ['telephone', 6.2]], 7)]), 8);
  assert.deepEqual(segs.map((sg) => erok2IsRedLine(sg, S())), [false, false, false, true, false, false]);
  assert.deepEqual(segs.map((sg) => erok2IsRedLine(sg, S({ accentEvery: 2 }))), [false, true, false, true, false, true]);
  assert.ok(segs.every((sg) => !erok2IsRedLine(sg, S({ accentMode: 'off' }))));
  // reference: bright until 0.4 s after the red line lands, gone 0.2 s later
  assert.equal(erok2UnderAlpha(0.1, 0.2, 0.4), 1);
  assert.equal(erok2UnderAlpha(0.39, 0.2, 0.4), 1);
  assert.ok(erok2UnderAlpha(0.5, 0.2, 0.4) > 0.2 && erok2UnderAlpha(0.5, 0.2, 0.4) < 0.8);
  assert.equal(erok2UnderAlpha(0.61, 0.2, 0.4), 0);
  assert.equal(erok2UnderAlpha(0.41, 0, 0.4), 0);
});

test('plan: every line stays until the next one starts, no gaps, lookup by time', () => {
  const segs = planErok2(REF, 6.4);
  assert.equal(segs.length, REF.length);
  for (let i = 0; i < segs.length; i++) {
    assert.equal(segs[i].index, i);
    assert.equal(segs[i].words[0].start, REF[i].words![0].start);
    assert.equal(segs[i].words[segs[i].words.length - 1].last, true);
    if (i + 1 < segs.length) assert.ok(Math.abs(segs[i].until - segs[i + 1].start) < 1e-9, `gap after ${i}`);
  }
  assert.equal(erok2SegAt(segs, 0.1), null);
  assert.equal(erok2SegAt(segs, 0.7)?.index, 0);
  assert.equal(erok2SegAt(segs, 3.3)?.index, 3);
  assert.equal(erok2SegAt(segs, 6.39)?.index, 4);
  assert.equal(erok2SegAt(segs, 6.41), null);
  // a line with no word timings still gets evenly spaced words
  const flat = planErok2([{ id: 'x', text: 'one two three', start: 1, end: 2.2 } as unknown as LyricLine], 5);
  assert.equal(flat[0].words.length, 3);
  assert.ok(Math.abs(flat[0].words[1].start - 1.4) < 1e-9);
});

test('layout: one word may be giant, a sentence wraps and fits the box, rows fan out', () => {
  const one = erok2Layout(['Too'], S(), EROK2_LAND, measure, 0.3, 1);
  assert.equal(one.rows.length, 1);
  assert.ok(Math.abs(one.em - (SIR_EROK_V2_DEFAULTS.maxEm1 / 100) * EROK2_LAND.sh) < 1e-6, `em ${one.em}`);
  const boxW = (SIR_EROK_V2_DEFAULTS.boxWidth / 100) * EROK2_LAND.sw;
  const boxH = (SIR_EROK_V2_DEFAULTS.boxHeight / 100) * EROK2_LAND.sh;
  assert.equal(one.text, 'Too');

  const two = erok2Layout(['Do', 'you'], S(), EROK2_LAND, measure, 0.3, 2);
  assert.equal(two.rows.length, 1);
  assert.ok(two.em <= (SIR_EROK_V2_DEFAULTS.maxEm / 100) * EROK2_LAND.sh + 1e-6);
  assert.ok(two.w <= boxW + 1e-6, 'fits the box width');

  const three = erok2Layout(['Losing', 'head', 'spinnin'], S(), EROK2_LAND, measure, 0.3, 3);
  assert.equal(three.rows.length, 3);
  assert.ok(three.h <= boxH + 1e-6, 'fits the box height');
  const em = three.em;
  assert.ok(em > 120 && em < 300, `em ${em}`);
  // rows are left-aligned (one left edge for every row)
  assert.ok(three.rows.every((r) => Math.abs(r.x0 - three.rows[0].x0) < 1e-9 && Math.abs(r.x0 + three.w / 2) < 1e-9));
  const centred = erok2Layout(['Losing', 'head', 'spinnin'], S({ align: 'center' }), EROK2_LAND, measure, 0.3, 3);
  assert.ok(centred.rows.every((r) => Math.abs(r.x0 + r.w / 2) < 1e-9));
  // rows are pitch * em apart; by default the text is completely still: no row tilt, no letter tilt,
  // and the layout does not change over time
  assert.ok(Math.abs(three.rows[1].y - three.rows[0].y - SIR_EROK_V2_DEFAULTS.pitch * em) < 1e-6);
  assert.ok(three.rows.every((r) => r.tilt === 0 && r.dx === 0 && r.letters.every((l) => l.rot === 0)));
  const later = erok2Layout(['Losing', 'head', 'spinnin'], S(), EROK2_LAND, measure, 2.7, 3);
  assert.equal(JSON.stringify(later.rows), JSON.stringify(three.rows));
  // with a row fan set, the top row tilts one way, the bottom the other
  const fanned = erok2Layout(['Losing', 'head', 'spinnin'], S({ tilt: 3 }), EROK2_LAND, measure, 0.3, 3);
  const tilt0 = fanned.rows[0].tilt;
  const tilt2 = fanned.rows[2].tilt;
  assert.ok(tilt0 * tilt2 < 0, `fan ${tilt0} ${tilt2}`);
  assert.equal(three.rows[0].letters.map((l) => l.ch).join(''), 'Losing');
  assert.equal(three.rows[2].letters.map((l) => l.ch).join(''), 'spinnin');

  // the left-to-right shrink: with gradient 22 % the first letter is the biggest, the last the smallest
  const g = S({ gradient: 22 });
  const lay = erok2Layout(['Do', 'you'], g, EROK2_LAND, measure, 0.3, 2);
  const ls = lay.rows[0].letters;
  assert.ok(ls[0].em > ls[ls.length - 1].em * 1.05, 'shrink');
  for (let i = 1; i < ls.length; i++) assert.ok(ls[i].em <= ls[i - 1].em + 1e-9, 'monotone');
  const flat = erok2Layout(['Do', 'you'], S({ gradient: 0 }), EROK2_LAND, measure, 0.3, 2);
  for (const l of flat.rows[0].letters) assert.ok(Math.abs(l.em - flat.em) < 1e-9);
  // deterministic: same inputs, same layout (preview == export)
  assert.deepEqual(erok2Layout(['Do', 'you'], g, EROK2_LAND, measure, 0.3, 2), lay);
  // a single word that cannot fit the box shrinks instead of overflowing
  const long = erok2Layout(['spinnin'], S({ maxEm1: 60 }), EROK2_LAND, measure, 0.3, 4);
  assert.ok(long.w <= boxW + 1e-6, `w ${long.w}`);
});

test('overlay: ring dot, iris with the band, sweep line, then nothing (intro)', () => {
  const D = 29.8;
  const I = 0.8;
  const ring = erok2Overlay(0.1, D, I);
  assert.equal(ring?.kind, 'ring');
  assert.ok(Math.abs((ring?.r ?? 0) - 0.009 * Math.exp(0.91)) < 1e-6);
  assert.equal(ring?.black, 1);
  assert.ok(erok2Overlay(0, D, I)!.r < 0.01);

  const a = erok2Overlay(0.38, D, I)!;
  assert.equal(a.kind, 'iris');
  assert.ok(a.r > 0.38 && a.r < 0.42, `r ${a.r}`);
  assert.ok(Math.abs(a.bandC - 0.5) < 1e-6);
  assert.ok(a.bandTh > 0.2 && a.bandTh < 0.22);

  const b = erok2Overlay(0.45, D, I)!;
  assert.equal(b.kind, 'iris');
  assert.ok(Math.abs(b.bandC - 0.591) < 1e-6);
  assert.ok(Math.abs(b.bandTh - 0.091) < 1e-6);
  assert.ok(b.r > 0.85 && b.r < 0.87);

  const c = erok2Overlay(0.47, D, I)!;
  assert.equal(c.kind, 'iris');
  assert.ok(Math.abs(c.bandC - 0.929) < 1e-6);
  assert.ok(Math.abs(c.bandTh - 0.019) < 1e-6);
  assert.ok(c.r > 1.0);

  assert.equal(erok2Overlay(0.55, D, I), null);

  const sw = erok2Overlay(0.633, D, I)!;
  assert.equal(sw.kind, 'sweep');
  assert.ok(Math.abs(sw.lineY - 0.686) < 1e-3, `lineY ${sw.lineY}`);
  assert.ok(sw.lineA > 0.5);
  const early = erok2Overlay(0.6, D, I)!;
  assert.ok(Math.abs(early.lineY - 0.895) < 1e-3);
  assert.equal(erok2Overlay(0.8, D, I), null);
  assert.equal(erok2Overlay(10, D, I), null);
  // no intro when the length is 0
  assert.equal(erok2Overlay(0.1, D, 0), null);
});

test('overlay: sweep, band, iris, ring shrink, black (outro, measured from the end)', () => {
  const D = 29.8;
  const I = 0.8;
  assert.equal(erok2Overlay(29.0, D, I), null);
  const sw = erok2Overlay(29.15, D, I)!;
  assert.equal(sw.kind, 'sweep');
  assert.ok(sw.lineY > 0.15 && sw.lineY < 0.35, `lineY ${sw.lineY}`);
  assert.equal(sw.black, 0);
  const band = erok2Overlay(29.333, D, I)!;
  assert.equal(band.kind, 'iris');
  assert.ok(band.r > 0.6 && band.r < 0.8, `r ${band.r}`);
  assert.ok(Math.abs(band.bandC - 0.408) < 1e-3);
  assert.ok(Math.abs(band.bandTh - 0.117) < 1e-3);
  const flash = erok2Overlay(29.383, D, I)!;
  assert.equal(flash.kind, 'iris');
  assert.ok(Math.abs(flash.bandC - 0.499) < 1e-3);
  assert.ok(Math.abs(flash.bandTh - 0.226) < 1e-3);
  assert.ok(flash.r > 0.5 && flash.r < 0.65, `r ${flash.r}`);
  const ring = erok2Overlay(29.6, D, I)!;
  assert.equal(ring.kind, 'ring');
  assert.ok(ring.r > 0.02 && ring.r < 0.06, `r ${ring.r}`);
  assert.equal(ring.black, 1);
  const black = erok2Overlay(29.75, D, I)!;
  assert.equal(black.kind, 'ring');
  assert.equal(black.r, 0);
  assert.equal(black.black, 1);
  assert.equal(erok2Overlay(29.79, D, I)!.r, 0);
  // shorter intro compresses the same timeline
  const half = erok2Overlay(29.7, D, 0.4)!; // half the length: 0.1 s from the end is the same place as 0.2 s with 0.8 s
  assert.equal(half.kind, erok2Overlay(29.6, D, I)!.kind);
  assert.ok(Math.abs(half.r - ring.r) < 1e-6);
});

test('waveform bars pulse with the audio energy and stay in range', () => {
  for (let t = 0; t < 6; t += 0.13) {
    const h = erok2BarHeights(t, 0, 0);
    assert.equal(h.length, 5);
    for (const v of h) assert.ok(v >= 0.06 && v <= 1, `h ${v}`);
    const loud = erok2BarHeights(t, 1, 1);
    for (const v of loud) assert.ok(v >= 0.06 && v <= 1, `h ${v}`);
  }
  let quiet = 0;
  let loud = 0;
  for (let t = 0; t < 4; t += 0.07) {
    quiet += erok2BarHeights(t, 0, 0).reduce((a, b) => a + b, 0);
    loud += erok2BarHeights(t, 1, 0.5).reduce((a, b) => a + b, 0);
  }
  assert.ok(loud > quiet * 1.5, `${loud} vs ${quiet}`);
});

test('extras: accent / outline / echo / star / stretch are deterministic and switch off at 0', () => {
  const segs = planErok2(REF, 6.4);
  const off = S();
  for (const seg of segs) {
    const fx = erok2LineFx(seg, off, false, true);
    assert.equal(fx.accentWords.size, 0);
    assert.equal(fx.outlineWords.size, 0);
    assert.equal(fx.echo, false);
    assert.equal(fx.star, false);
    assert.equal(fx.stretch, false);
  }
  const all = S({ accentMode: 'random', accentPct: 100, outlinePct: 100, echoPct: 100, star: 100, stretchPct: 100 });
  for (const seg of segs) {
    const fx = erok2LineFx(seg, all, false, true);
    assert.equal(fx.accentWords.size, seg.words.length);
    assert.ok(fx.outlineWords.size >= 1);
    assert.equal(fx.echo, true);
    assert.equal(fx.stretch, true);
    assert.deepEqual(erok2LineFx(seg, all, false, true), fx);
    assert.equal(erok2LineFx(seg, all, false, false).echo, false);
  }
  const last = S({ accentMode: 'last', accentPct: 100 });
  for (const seg of segs) {
    const fx = erok2LineFx(seg, last, false, false);
    assert.deepEqual([...fx.accentWords], [seg.words.length - 1]);
  }
  assert.equal(erok2IsLight(0, 0, 'off'), false);
  assert.equal(erok2IsLight(1, 0, 'off'), false);
  assert.equal(erok2IsLight(0, 0, 'line'), false);
  assert.equal(erok2IsLight(1, 0, 'line'), true);
  assert.equal(erok2IsLight(2, 0, 'line'), false);
  assert.equal(erok2IsLight(0, 1, 'beat'), true);
  assert.equal(erok2IsLight(0, 2, 'beat'), false);
});

test('stretched syllables: the last vowel stretches as the line holds', () => {
  assert.equal(erok2StretchWord('Star', 0), null);
  assert.equal(erok2StretchWord('Star', 0.5), 'Sta-a-a-ar');
  assert.ok((erok2StretchWord('Star', 0.99) ?? '').length > 'Star'.length + 4);
  assert.equal(erok2StretchWord('Rhythm', 0.8), null); // nothing to stretch
  assert.equal(erok2StretchWord('me', 0.3)?.startsWith('me-e'), true);
  assert.equal(erok2StretchWord('', 0.5), null);
});

test('font loads: the Roboto lyric face, the narrow bold red line and the slab handle for this style only', () => {
  const f = sirErokV2FontLoads({ animationStyle: 'sir-erok-v2', sirErokV2: { v: 2 } });
  assert.ok(f.includes('600 64px "Erok2 Slab"'));
  assert.ok(f.includes('400 64px "TypoEdit Roboto"'));
  assert.ok(f.includes('700 64px "Liberation Sans Narrow"'));
  assert.ok(f.includes('400 48px "Liberation Sans Narrow"'));
  assert.deepEqual(sirErokV2FontLoads({ animationStyle: 'sir-erok-v1' }), []);
  assert.deepEqual(sirErokV2FontLoads(null), []);
  const custom = sirErokV2FontLoads({ animationStyle: 'sir-erok-v2', sirErokV2: { v: 1, font: 'custom:My Face', fontWeight: 600 } });
  assert.ok(custom.includes('600 64px "My Face"'));
});
