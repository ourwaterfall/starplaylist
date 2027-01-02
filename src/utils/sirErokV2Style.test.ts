import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import {
  EROK2_CD_STYLES,
  EROK2_CD_STYLE_IDS,
  EROK2_MOVE_PERIOD,
  EROK2_V5_RETUNED,
  erok2Kick,
  erok2KickStartScale,
  erok2Stretch,
  erok2StretchSpan,
  EROK2_KICK_MAX_OVER,
  EROK2_MOVE_KEYS,
  EROK2_CASE,
  EROK2_FONTS,
  EROK2_LAND,
  EROK2_PORT,
  SIR_EROK_V2_DEFAULTS,
  SIR_EROK_V2_VERSION,
  SIR_EROK_V2_SPEC,
  erok2BarHeights,
  erok2BlockCenter,
  erok2Box,
  erok2Move,
  erok2MatchReferenceMove,
  erok2IsReferenceMove,
  erok2LightAt,
  erok2Curly,
  erok2Geo,
  erok2LastStep,
  erok2Project,
  erok2Syllables,
  erok2Tilt,
  erok2Visible,
  erok2WordSteps,
  erok2IsLight,
  erok2Layout,
  erok2BalancedRows,
  erok2Pages,
  erok2PageAt,
  EROK2_ROW_WORDS,
  erok2ChooseRows,
  erok2TextMove,
  erok2FrameCam,
  erok2FrameCamV2,
  erok2FrameCamFor,
  erok2FrameCamV2Velocity,
  erok2CamV2GlowEnvelope,
  erok2CamV2Phase,
  erok2MoveGlowAmount,
  sampleErok2CamV2,
  EROK2_SWING,
  EROK2_PERSP_Q,
  EROK2_V5_DROPPED,
  erok2Overlay,
  erok2ResetToReference,
  erok2SegAt,
  erok2Spin,
  erok2View,
  mixHex,
  planErok2,
  sirErokV2FontLoads,
  sirErokV2Settings,
  type Erok2Measure,
  type SirErokV2Settings,
} from './sirErokV2Style';
import { EROK2_CAM_V2_DX, EROK2_CAM_V2_DY, EROK2_CAM_V2_PERIOD_SEC, EROK2_CAM_V2_ROT_DEG, EROK2_CAM_V2_SCALE, EROK2_CAM_V2_T0 } from '../data/erok2CameraV2';
import { EROK2_WOBBLE_V2_DX, EROK2_WOBBLE_V2_DY, EROK2_WOBBLE_V2_EASE_SEC, EROK2_WOBBLE_V2_ROT_DEG, EROK2_WOBBLE_V2_SCALE } from '../data/erok2WobbleV2';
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
      tracking: 50,
      fontWeight: 450,
      bg: 'red',
      bgFlip: 'nope',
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
  assert.equal(s.textCase, 'asis');
  assert.equal(s.font, 'custom:My Narrow');
  assert.equal(s.handleText.length, 64);
  assert.equal(s.seed, 99999);
  // what comes out goes back in unchanged (a save round-trip never drifts)
  assert.deepEqual(sirErokV2Settings({ sirErokV2: s }), s);
  assert.equal(sirErokV2Settings({ sirErokV2: { font: 'nope' } as never }).font, SIR_EROK_V2_DEFAULTS.font);
  assert.equal(sirErokV2Settings({ sirErokV2: { font: other.id } as never }).font, other.id);
  // a save from settings v1 (tuned to the first clip) takes the reference look but keeps the person's choices
  const old = sirErokV2Settings({ sirErokV2: { v: 1, font: 'narrow', spin: 83, maxEm1: 39, handleText: '@me', camAmount: 50, accentMode: 'random', dust: 40 } as never });
  assert.equal(old.font, SIR_EROK_V2_DEFAULTS.font);
  assert.equal(old.spin, SIR_EROK_V2_DEFAULTS.spin);
  assert.equal(old.maxEm1, SIR_EROK_V2_DEFAULTS.maxEm1);
  assert.equal(old.handleText, '@me');
  assert.equal(old.camAmount, 100); // v4: every old save takes the measured movement
  assert.equal(old.v, 15);
  // v5: the extra lyric effects are gone from every old save (it lands on the one type-on animation)
  for (const k of EROK2_V5_DROPPED) assert.ok(!(k in old), k);
  const v2 = sirErokV2Settings({ sirErokV2: { v: 2, tilt: 3, wobble: 80, jitter: 1.5, camAmount: 100, camSpeed: 1, spin: 130, tiltSway: 0 } as never });
  assert.deepEqual([v2.camAmount, v2.camSpeed, v2.spin, v2.tiltSway], [100, 1, 170, 0]);
  const v2own = sirErokV2Settings({ sirErokV2: { v: 2, tilt: 5, camAmount: 60, spin: 200 } as never });
  assert.deepEqual([v2own.camAmount, v2own.spin], [100, 200]);
  // v3 (the old 2.99 s camera at 180 % / 1.3x, sway 2.5): the movement becomes the measured one, the rest stays
  const v3 = sirErokV2Settings({ sirErokV2: { v: 3, camAmount: 180, camSpeed: 1.3, tiltSway: 2.5, spin: 222, camOn: false, dust: 12 } as never });
  assert.deepEqual([v3.camAmount, v3.camSpeed, v3.tiltSway, v3.spin, v3.camOn, v3.v], [100, 1, 0, 222, false, 15]);
  assert.ok(erok2IsReferenceMove(sirErokV2Settings({ sirErokV2: { v: 3, camAmount: 140, camSpeed: 2 } as never })));
  // a v4 save keeps every movement setting, drops the red line / syllables / extras and takes the v5
  // text block (the old greedy wrap's box could give five tall rows)
  const v4 = sirErokV2Settings({
    sirErokV2: { v: 4, camAmount: 140, camSpeed: 2, moveSlack: 30, shakeZ: 20, moveSeed: 7, accentMode: 'line', syllables: 'long', glitch: 50, morphSec: 0.1, boxWidth: 30, maxEm: 30, handleText: '@k', bgFlip: 'line' } as never,
  });
  assert.deepEqual([v4.camAmount, v4.camSpeed, v4.moveSlack, v4.shakeZ, v4.moveSeed], [140, 2, 30, 20, 7]);
  assert.deepEqual([v4.boxWidth, v4.maxEm, v4.handleText, v4.bgFlip, v4.v], [SIR_EROK_V2_DEFAULTS.boxWidth, SIR_EROK_V2_DEFAULTS.maxEm, '@k', 'line', 15]);
  for (const k of EROK2_V5_DROPPED) assert.ok(!(k in v4), k);
  // a v5 save keeps its motion settings but takes the v6 text block (rows from the line, size from the
  // words on screen, up to 5 short rows); the camera glow comes on, the word kick stays off (v7)
  const v5 = sirErokV2Settings({ sirErokV2: { v: 5, boxWidth: 30, swing: 40, frameCam: false, frameCamStrength: 150, maxRows: 2, maxEm: 27, handleText: '@z' } as never });
  assert.deepEqual([v5.swing, v5.frameCam, v5.frameCamStrength, v5.handleText, v5.v], [40, false, 150, '@z', 15]);
  for (const k of EROK2_V5_RETUNED) assert.equal(v5[k], SIR_EROK_V2_DEFAULTS[k], k);
  assert.deepEqual([v5.maxRows, v5.maxWords, v5.wordKick, v5.moveGlow, v5.moveGlowStrength], [3, 5, 0, true, 50]);
  // a v6 save keeps everything except its word kick (the v6 default 100 drew the white word glitch): words pop in clean
  const v6 = sirErokV2Settings({ sirErokV2: { v: 6, boxWidth: 30, maxRows: 2, rowLen: 6, wordKick: 100, moveGlow: false, moveGlowStrength: 80 } as never });
  assert.deepEqual([v6.boxWidth, v6.maxRows, v6.rowLen, v6.wordKick, v6.moveGlow, v6.moveGlowStrength, v6.v], [30, 3, 6, 0, false, 80, 15]);
  // a v7 save keeps a word blur the user turned on; its "Most rows per line" (which squeezed a long line
  // into that many long rows) takes the v8 default 3, its row length stays (v8)
  const v7 = sirErokV2Settings({ sirErokV2: { v: 7, wordKick: 60, maxRows: 5, rowLen: 5 } as never });
  assert.deepEqual([v7.wordKick, v7.maxRows, v7.maxWords, v7.rowLen, v7.v], [60, 3, 5, 5, 15]);
  // a v8 save keeps its rows and words
  const v8 = sirErokV2Settings({ sirErokV2: { v: 8, maxRows: 2, maxWords: 3.6 } as never });
  assert.deepEqual([v8.maxRows, v8.maxWords], [2, 4]);
  assert.equal(sirErokV2Settings({ sirErokV2: { v: 8, maxWords: 99 } as never }).maxWords, 10);
  // a v8 save (only riri v1's camera existed) takes the measured camera v2, keeping its camera on / off,
  // strength and speed; a v9 save keeps a chosen v1
  const v8cam = sirErokV2Settings({ sirErokV2: { v: 8, frameCam: true, frameCamStrength: 150, frameCamSpeed: 75 } as never });
  assert.deepEqual([v8cam.frameCamVersion, v8cam.frameCamStrength, v8cam.frameCamSpeed], ['v2', 150, 75]);
  assert.equal(sirErokV2Settings({ sirErokV2: { v: 8, frameCamVersion: 'v1' } as never }).frameCamVersion, 'v2');
  assert.equal(sirErokV2Settings({ sirErokV2: { v: 9, frameCamVersion: 'v1' } as never }).frameCamVersion, 'v1');
  assert.equal(sirErokV2Settings({ sirErokV2: { v: 9, frameCamVersion: 'nope' } as never }).frameCamVersion, 'v2');
  assert.equal(SIR_EROK_V2_DEFAULTS.frameCamVersion, 'v2');
  // v10: "Black until the first lyric" is off by default (it left the preview all black after the intro
  // when the first lyric came later). Every v1-v9 save stored it, so it is dropped and takes the new
  // default; a v10 save keeps the choice.
  assert.equal(SIR_EROK_V2_DEFAULTS.waitFirst, false);
  assert.equal(sirErokV2Settings({ sirErokV2: { v: 9, waitFirst: true } as never }).waitFirst, false);
  assert.equal(sirErokV2Settings({ sirErokV2: { v: 3, waitFirst: true } as never }).waitFirst, false);
  assert.equal(sirErokV2Settings({ sirErokV2: { v: 10, waitFirst: true } as never }).waitFirst, true);
  // auto text stretch: on, 50 % (1.5x height, the clip's measured peak), 100 % speed, whole block
  const st = sirErokV2Settings({ sirErokV2: { v: 9 } as never });
  assert.deepEqual([st.stretch, st.stretchIntensity, st.stretchSpeed, st.stretchScope], [true, 50, 100, 'block']);
  // v15: the old sideways-pulse intensity (a width at the peak) means nothing for the vertical growth, so
  // an older save drops it and takes the reference default; the on/off, speed and scope are kept
  const st2 = sirErokV2Settings({ sirErokV2: { v: 10, stretch: false, stretchIntensity: 80, stretchSpeed: 200, stretchScope: 'word' } as never });
  assert.deepEqual([st2.stretch, st2.stretchIntensity, st2.stretchSpeed, st2.stretchScope], [false, 50, 200, 'word']);
  const st2b = sirErokV2Settings({ sirErokV2: { v: 14, stretchIntensity: 80, stretchSpeed: 200 } as never });
  assert.deepEqual([st2b.stretchIntensity, st2b.stretchSpeed], [50, 200]);
  const st2c = sirErokV2Settings({ sirErokV2: { v: 15, stretchIntensity: 80, stretchSpeed: 200 } as never });
  assert.deepEqual([st2c.stretchIntensity, st2c.stretchSpeed], [80, 200]);
  const st3 = sirErokV2Settings({ sirErokV2: { v: 15, stretchIntensity: 999, stretchSpeed: 1, stretchScope: 'nope' } as never });
  assert.deepEqual([st3.stretchIntensity, st3.stretchSpeed, st3.stretchScope], [100, 25, 'block']);
  assert.equal(SIR_EROK_V2_DEFAULTS.wordKick, 0);
  // v11 CD style: new in every save (classic = the look so far), a chosen style survives, junk falls back
  assert.equal(SIR_EROK_V2_DEFAULTS.cdStyle, 'classic');
  assert.equal(sirErokV2Settings({ sirErokV2: { v: 10, cdStyle: 'xray' } as never }).cdStyle, 'classic');
  // v12: the 15 recoloured disc variants became different media objects; classic / xray / vinyl keep
  // their id, every removed colour style (holo, gold, ...) falls back to classic
  assert.equal(sirErokV2Settings({ sirErokV2: { v: 11, cdStyle: 'xray' } as never }).cdStyle, 'xray');
  assert.equal(sirErokV2Settings({ sirErokV2: { v: 11, cdStyle: 'classic' } as never }).cdStyle, 'classic');
  for (const gone of ['holo', 'chrome', 'gold', 'neon', 'frosted', 'cdr', 'obsidian', 'blueprint', 'pearl', 'aurora', 'carbon', 'crystal', 'pastel', 'nope']) {
    assert.equal(sirErokV2Settings({ sirErokV2: { v: 11, cdStyle: gone } as never }).cdStyle, 'classic', gone);
  }
  // v13: the 14 media objects were removed and replaced by 18 painted jewel cases; classic and xray
  // keep their id, every removed media object (and the v12 vinyl) falls back to classic so old
  // projects keep the original look, and a v13 save keeps any style in the new list
  for (const gone of ['cassette', 'minidisc', 'minicd', 'vinyl', 'single7', 'picturedisc', 'digipak', 'slimcase', 'envelope', 'spindle', 'wallet', 'floppy', 'reel', 'eighttrack']) {
    assert.equal(sirErokV2Settings({ sirErokV2: { v: 11, cdStyle: gone } as never }).cdStyle, 'classic', `v11 ${gone}`);
    assert.equal(sirErokV2Settings({ sirErokV2: { v: 12, cdStyle: gone } as never }).cdStyle, 'classic', `v12 ${gone}`);
  }
  assert.equal(sirErokV2Settings({ sirErokV2: { v: 12, cdStyle: 'xray' } as never }).cdStyle, 'xray');
  assert.equal(sirErokV2Settings({ sirErokV2: { v: 12, cdStyle: 'classic' } as never }).cdStyle, 'classic');
  assert.equal(sirErokV2Settings({ sirErokV2: { v: 12, cdStyle: 'nope' } as never }).cdStyle, 'classic');
  // v14: the four duplicate-looking new cases (crimson lacquer, holo chrome, emerald baroque,
  // gothic noir) were removed; the 16 remaining styles keep their id and the removed ones fall back
  // to classic, while a v14 save keeps any of the 16
  for (const kept of ['gold', 'amethyst', 'frost', 'outline', 'chrome', 'smoke', 'rosegold', 'obsidian', 'glacier', 'kawaii', 'serpent', 'cyber', 'marble', 'magma']) {
    assert.equal(sirErokV2Settings({ sirErokV2: { v: 13, cdStyle: kept } as never }).cdStyle, kept, kept);
    assert.equal(sirErokV2Settings({ sirErokV2: { v: 14, cdStyle: kept } as never }).cdStyle, kept, `v14 ${kept}`);
  }
  for (const gone of ['crimson', 'holo', 'emerald', 'gothic']) {
    assert.equal(sirErokV2Settings({ sirErokV2: { v: 13, cdStyle: gone } as never }).cdStyle, 'classic', `v13 ${gone}`);
    assert.equal(sirErokV2Settings({ sirErokV2: { v: 14, cdStyle: gone } as never }).cdStyle, 'classic', `v14 ${gone}`);
  }
  assert.equal(sirErokV2Settings({ sirErokV2: { v: 13 } as never }).v, 15);
  assert.equal(sirErokV2Settings({ sirErokV2: { v: 14 } as never }).v, 15);
  assert.equal(SIR_EROK_V2_VERSION, 15);
  assert.equal(new Set(EROK2_CD_STYLES.map((c) => c.id)).size, 16);
  // black and white CD: off by default, survives a round trip, junk falls back to false
  assert.equal(SIR_EROK_V2_DEFAULTS.cdMono, false);
  assert.equal(SIR_EROK_V2_DEFAULTS.discMono, false);
  assert.equal(sirErokV2Settings({ sirErokV2: { cdMono: true } as never }).cdMono, true);
  assert.equal(sirErokV2Settings({ sirErokV2: { cdMono: 'yes' } as never }).cdMono, false);
  assert.equal(sirErokV2Settings({ sirErokV2: { v: 13, cdMono: true, cdStyle: 'gold' } as never }).cdMono, true);
  assert.deepEqual(EROK2_CD_STYLES.map((c) => c.id), [...EROK2_CD_STYLE_IDS]);
  assert.equal(EROK2_CD_STYLES[0].id, 'classic');
  assert.equal(EROK2_CD_STYLES[1].id, 'xray');
  assert.ok(EROK2_CD_STYLES.every((c) => c.label.length > 0 && c.hint.length > 0));
  // the CD image id survives a round trip (the panel saves the whole settings object)
  assert.equal(sirErokV2Settings({ sirErokV2: { cdImageId: 'photo_9' } as never }).cdImageId, 'photo_9');
});

test('reset to reference keeps the typed handle, the seed and an uploaded face', () => {
  const s = S({ handleText: '@me', seed: 42, camAmount: 10, font: 'custom:X', swing: 0, frameCam: false });
  const r = erok2ResetToReference(s);
  assert.equal(r.handleText, '@me');
  assert.equal(r.seed, 42);
  assert.equal(r.font, 'custom:X');
  assert.equal(r.camAmount, SIR_EROK_V2_DEFAULTS.camAmount);
  assert.equal(r.swing, 100);
  assert.equal(r.frameCam, true);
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
  const changed = { ...D, camAmount: 40, shakeZ: 30, tiltSway: 4, spin: 99, swing: 20 };
  const m = erok2MatchReferenceMove(changed);
  assert.ok(erok2IsReferenceMove(m));
  assert.equal(m.spin, 99);
  assert.equal(m.swing, 20);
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

/** Roboto's advances (em, measured from the bundled face) at the style's 92 % letter width: a faithful stand-in for the canvas measurer. */
const RW: Record<string, number> = { ' ': 0.248, a: 0.544, b: 0.562, c: 0.523, d: 0.564, e: 0.53, f: 0.348, g: 0.562, h: 0.551, i: 0.243, j: 0.239, k: 0.507, l: 0.243, m: 0.877, n: 0.552, o: 0.57, p: 0.562, q: 0.568, r: 0.339, s: 0.516, t: 0.327, u: 0.551, v: 0.484, w: 0.751, x: 0.496, y: 0.473, z: 0.496 };
const RWU: Record<string, number> = { A: 0.652, C: 0.651, I: 0.272, L: 0.539, O: 0.688, S: 0.594, T: 0.597, Y: 0.601, "'": 0.175, ',': 0.197, '.': 0.264, '!': 0.258, '\u2019': 0.2 };
const roboto: Erok2Measure = (text, px) => Array.from(text).reduce((a, ch) => a + (RW[ch] ?? RWU[ch] ?? 0.6), 0) * px * 0.92;
const rowsOf = (lay: { rows: { letters: { ch: string; word: number }[] }[] }) =>
  lay.rows.map((r) => r.letters.map((l, i) => (i > 0 && r.letters[i - 1].word !== l.word ? ' ' : '') + l.ch).join(''));

test('balanced rows: the widest row near the narrowest possible, fuller first rows', () => {
  const words = ["Ain't", 'nobody', 'taking', 'you', 'away', 'from', 'me,'];
  const w = (i: number, j: number) => roboto(words.slice(i, j + 1).join(' '), 1);
  const r3 = erok2BalancedRows(words.length, 3, w);
  assert.equal(r3.length, 3);
  assert.deepEqual(r3.flat(), [0, 1, 2, 3, 4, 5, 6]);
  const r2 = erok2BalancedRows(words.length, 2, w).map((r) => r.map((k) => words[k]).join(' '));
  assert.equal(r2.length, 2);
  assert.ok(Math.abs(roboto(r2[0], 1) - roboto(r2[1], 1)) < 2.5, `uneven ${r2}`);
  // fuller first rows within EROK2_TOP_HEAVY: "The lean / got me / like", not "The / lean got / me like"
  const lean = ['The', 'lean', 'got', 'me', 'like'];
  const lw = (i: number, j: number) => roboto(lean.slice(i, j + 1).join(' '), 1);
  assert.deepEqual(erok2BalancedRows(5, 3, lw), [[0, 1], [2, 3], [4]]);
  // more rows than words: one word a row
  assert.deepEqual(erok2BalancedRows(2, 5, w), [[0], [1]]);
  assert.deepEqual(erok2BalancedRows(0, 3, w), []);
});

test('layout: short rows of one or two words like the reference, 1-5 rows (never 3 long rows)', () => {
  const D = SIR_EROK_V2_DEFAULTS;
  const box = erok2Box(D, EROK2_LAND);
  // the reference clip's lines (files/uploads/1000039641) split as it splits them
  const ref: Array<[string, string[]]> = [
    ['I like hanging with', ['I like', 'hanging', 'with']],
    ['Crazy fans', ['Crazy', 'fans']],
    ['Screaming', ['Screaming']],
    ['Screamin\u2019 they like', ['Screamin\u2019', 'they like']],
    ['Off their pants', ['Off their', 'pants']],
    ['The lean got me like', ['The lean', 'got me', 'like']],
    ['They singin\u2019 my song', ['They', 'singin\u2019', 'my song']],
    ['Like, ooh', ['Like, ooh']],
    ['I said', ['I said']],
    ['I can\u2019t let go', ['I can\u2019t', 'let go']],
    ['You really got me', ['You really', 'got me']],
  ];
  for (const [line, want] of ref) assert.deepEqual(rowsOf(erok2Layout(line.split(' '), S(), EROK2_LAND, roboto)), want, line);
  // the user's screenshot line (was 3 long rows "Nobody is coming / here to save ya, I / did enough"): short rows, at most 5
  const shot = 'Nobody is coming here to save ya, I did enough'.split(' ');
  const lay = erok2Layout(shot, S({ maxRows: 5 }), EROK2_LAND, roboto);
  assert.ok(lay.rows.length >= 4 && lay.rows.length <= 5, rowsOf(lay).join(' / '));
  // (laid out whole, without pages, 5 rows must hold 10 words: two a row, never three; the renderer
  // splits such a line into phrase pages first, see the erok2Pages tests)
  for (const r of rowsOf(lay)) assert.ok(r.split(' ').length <= 2 && roboto(r, 1) <= D.rowLen * 1.5 + 1e-9, r);
  assert.ok(lay.w <= box.w + 1e-6 && lay.h <= box.h + 1e-6, `${lay.w} x ${lay.h}`);
  // a long line never takes more than maxRows rows (max 5): it gets smaller instead
  const long = 'I keep on running back to you every single night until the morning comes'.split(' ');
  for (const maxRows of [1, 2, 3, 4, 5]) {
    const l = erok2Layout(long, S({ maxRows }), EROK2_LAND, roboto);
    assert.equal(l.rows.length, maxRows);
    assert.ok(l.w <= box.w + 1e-6 && l.h <= box.h + 1e-6);
  }
  assert.equal(sirErokV2Settings({ sirErokV2: { v: 8, maxRows: 9 } as never }).maxRows, 5);
  // a longer row length keeps more words a row
  assert.ok(rowsOf(erok2Layout(shot, S({ rowLen: 9 }), EROK2_LAND, roboto)).length <= 3);
  // rows are left-aligned and pitch * em apart (flat), and the layout is deterministic (preview == export)
  assert.ok(Math.abs(lay.rows[1].y - lay.rows[0].y - D.pitch * lay.em) < 1e-6);
  assert.deepEqual(erok2Layout(shot, S({ maxRows: 5 }), EROK2_LAND, roboto), lay);
  assert.ok(lay.rows.map((r) => r.letters[0]).every((l) => l.x < 0));
  // the portrait stage keeps the same rows
  assert.deepEqual(rowsOf(erok2Layout(shot, S({ maxRows: 5 }), EROK2_PORT, roboto)), rowsOf(lay));
  assert.deepEqual(erok2ChooseRows(['a'], S(), box, 100, 50, roboto).rows, [[0]]);
});

test('layout: the first word shows big and the block re-fits smaller as words arrive (rows never change)', () => {
  const D = SIR_EROK_V2_DEFAULTS;
  const words = 'I like hanging with'.split(' ');
  const steps = words.map((_, i) => erok2Layout(words, S(), EROK2_LAND, roboto, 1, i + 1));
  // only the words on screen are laid out, each on its row of the whole line
  assert.deepEqual(steps.map((l) => rowsOf(l)), [['I'], ['I like'], ['I like', 'hanging'], ['I like', 'hanging', 'with']]);
  // one word: up to maxEm1 (~0.3 H letters); then smaller as words come (measured: 29 / 19 / 18 / 17 % H band)
  assert.ok(Math.abs(steps[0].em - (D.maxEm1 / 100) * EROK2_LAND.sh) < 1e-6, `em ${steps[0].em}`);
  assert.ok(steps[1].em <= (D.maxEm / 100) * EROK2_LAND.sh + 1e-6);
  for (let i = 1; i < steps.length; i++) assert.ok(steps[i].em <= steps[i - 1].em + 1e-6, `step ${i}`);
  assert.ok(steps[0].em > steps[3].em * 1.8);
  // a word that fills the box width alone is not capped (Screaming)
  const scr = erok2Layout(['Screaming'], S(), EROK2_LAND, roboto);
  assert.ok(scr.em < (D.maxEm1 / 100) * EROK2_LAND.sh);
  // nothing visible -> an empty layout
  assert.equal(erok2Layout(words, S(), EROK2_LAND, roboto, 1, 0).rows.length, 0);
});

test('word kick: a hard cut with a one-frame smear and a quick re-fit; 0 = plain cut', () => {
  assert.deepEqual(erok2Kick(-0.01, 1), { smear: 0, fit: 1 });
  const k0 = erok2Kick(0, 1);
  assert.equal(k0.smear, 1);
  assert.equal(k0.fit, 0);
  assert.ok(erok2Kick(0.02, 1).smear > 0 && erok2Kick(0.02, 1).fit > 0.5);
  assert.deepEqual(erok2Kick(0.07, 1), { smear: 0, fit: 1 });
  assert.deepEqual(erok2Kick(0, 0), { smear: 0, fit: 1 });
  // the default (0) is a clean cut on every frame of a word's arrival
  for (const dt of [0, 1 / 60, 1 / 30, 0.05]) assert.deepEqual(erok2Kick(dt, SIR_EROK_V2_DEFAULTS.wordKick / 100), { smear: 0, fit: 1 });
  // the ease starts at most a few % larger than the new block (v6 started at the old size, up to ~1.4x: an oversized frame)
  assert.equal(erok2KickStartScale(1.4, 0), 1);
  assert.ok(Math.abs(erok2KickStartScale(1.4, 1) - (1 + EROK2_KICK_MAX_OVER)) < 1e-9);
  assert.ok(erok2KickStartScale(1.4, 2) <= 1 + 2 * EROK2_KICK_MAX_OVER + 1e-9);
  assert.ok(Math.abs(erok2KickStartScale(1.02, 1) - 1.02) < 1e-9);
  assert.equal(erok2KickStartScale(0.9, 1), 1);
});

test('auto text stretch: grows taller steadily while the word stays on screen, resets at the next landing', () => {
  // measured on the clip (letter height / camera zoom): the stretch is vertical only, linear in time
  // through each word, and peaks at 1.42-1.52x the height it had when that word landed
  //   "I'm" 0.50 s 1.42x | "I'm the" 0.47 s 1.43x | "Cut" 1.20 s 1.52x | "I'm the/prize" 1.90 s 1.51x
  const k = 0.5;
  assert.ok(Math.abs(erok2Stretch(0, 1.2, k) - 1) < 1e-12);
  assert.ok(Math.abs(erok2Stretch(0.6, 1.2, k) - 1.25) < 1e-12);
  assert.ok(Math.abs(erok2Stretch(1.2, 1.2, k) - 1.5) < 1e-12);
  // linear all the way: equal time steps give equal height steps (the clip: no ease-out, no snap-back pulse)
  const step = (dt: number) => erok2Stretch(dt, 1.2, k) - 1;
  assert.ok(Math.abs(step(0.3) - step(0.6) / 2) < 1e-12);
  assert.ok(Math.abs(step(0.9) - step(0.3) * 3) < 1e-12);
  // never past the peak, never below 1, never before the landing
  assert.ok(Math.abs(erok2Stretch(1.2, 1.2, k) - 1.5) < 1e-12);
  assert.ok(Math.abs(erok2Stretch(1.5, 1.2, k) - 1.5) < 1e-12);
  assert.equal(erok2Stretch(-0.01, 1.2, k), 1);
  assert.equal(erok2Stretch(0.3, 1.2, 0), 1);
  // intensity scales the peak linearly (0.5 = 1.5x, the clip; 1 = 2x)
  assert.ok(Math.abs(erok2Stretch(1.2, 1.2, 1) - 2) < 1e-12);
  assert.ok(Math.abs(erok2Stretch(1.2, 1.2, 0.2) - 1.2) < 1e-12);
  // speed: 200 % reaches the peak in half the word, 50 % in twice the word
  assert.ok(Math.abs(erok2Stretch(0.3, 1.2, k, 2) - 1.25) < 1e-12);
  assert.ok(Math.abs(erok2Stretch(0.6, 1.2, k, 2) - 1.5) < 1e-12);
  assert.ok(Math.abs(erok2Stretch(1.2, 1.2, k, 0.5) - 1.25) < 1e-12);
  // a word with no next landing (the last word of the clip) is at its peak
  assert.ok(Math.abs(erok2Stretch(0.4, 0, k) - 1.5) < 1e-12);
  // defaults: 50 % intensity, 100 % speed = the clip's measured peak
  const D = SIR_EROK_V2_DEFAULTS;
  assert.equal(D.stretchIntensity, 50);
  assert.equal(D.stretchSpeed, 100);
  assert.ok(Math.abs(erok2Stretch(1, 1, D.stretchIntensity / 100, D.stretchSpeed / 100) - 1.5) < 1e-12);
  // the stretch spans one word: from its landing to the next word's landing (or the next line's)
  const plan = planErok2([L([["I'm", 1.2], ['the', 1.567]], 1.9), L([['prize', 1.933]], 2.4)], 4, 0.4);
  assert.equal(plan.length, 2);
  assert.ok(Math.abs(erok2StretchSpan(plan[0], plan, 0) - (1.567 - 1.2)) < 1e-9);
  // the line's last word keeps growing through the gap until the next line replaces it
  assert.ok(Math.abs(erok2StretchSpan(plan[0], plan, 1) - (1.933 - 1.567)) < 1e-9);
  assert.ok(erok2StretchSpan(plan[1], plan, 0) > 0);
  // a stretch that resets: at the next landing the span starts over at 1 and grows again
  const s1 = erok2Stretch(0.366, 0.366, 0.5);
  assert.ok(Math.abs(s1 - 1.5) < 1e-9);
  assert.equal(erok2Stretch(0, 0.4, 0.5), 1);
});

test('layout: the text plane is turned in 3D, left side toward you, as measured (letters ~0.8x across 0.38 W)', () => {
  const lay = erok2Layout(['Crazy', 'fans'], S(), EROK2_LAND, measure);
  const row = lay.rows[0].letters;
  // letters shrink left to right, tops slope down and bottoms up (the centre line stays level)
  for (let i = 1; i < row.length; i++) assert.ok(row[i].em < row[i - 1].em);
  // the measured ratio: a letter 0.38 W right of another is 0.78x as tall
  const q = (EROK2_PERSP_Q / EROK2_LAND.sw);
  const k = (x: number) => 1 / (1 + q * x);
  const ratio = k(0.19 * EROK2_LAND.sw) / k(-0.19 * EROK2_LAND.sw);
  assert.ok(ratio > 0.76 && ratio < 0.86, `ratio ${ratio}`);
  // rows above the centre come down toward it on the right (perspective), rows below go up
  const top = lay.rows[0].letters;
  const bot = lay.rows[1].letters;
  assert.ok(top[top.length - 1].y > top[0].y && bot[bot.length - 1].y < bot[0].y);
  // 0 % = flat
  const flat = erok2Layout(['Crazy', 'fans'], S({ persp: 0 }), EROK2_LAND, measure);
  for (const r of flat.rows) for (const l of r.letters) assert.ok(Math.abs(l.em - flat.em) < 1e-9 && l.sx === 1);
});

test('text motion: the measured rotate-swing (±2.74° every 1.305 s) and sway, pure and scalable', () => {
  const D = SIR_EROK_V2_DEFAULTS;
  let lo = Infinity;
  let hi = -Infinity;
  for (let t = 0; t < EROK2_SWING.period; t += 0.005) {
    const m = erok2TextMove(t, D, EROK2_LAND.sw);
    lo = Math.min(lo, m.rot);
    hi = Math.max(hi, m.rot);
  }
  assert.ok(Math.abs(hi - 2.7405) < 0.01 && Math.abs(lo + 2.7405) < 0.01, `${lo} ${hi}`);
  // the swing repeats every period, the sway every 1.42 s; 0 % = still; speed 2 = twice as fast
  assert.ok(Math.abs(erok2TextMove(0.3, D, 1440).rot - erok2TextMove(0.3 + EROK2_SWING.period, D, 1440).rot) < 1e-9);
  assert.deepEqual(erok2TextMove(0.77, { ...D, swing: 0, sway: 0 }, 1440), { rot: 0, dx: 0 });
  assert.ok(Math.abs(erok2TextMove(0.3, { ...D, swingSpeed: 2 }, 1440).rot - erok2TextMove(0.6, D, 1440).rot) < 1e-9);
  assert.ok(Math.abs(erok2TextMove(0.3, { ...D, swing: 200 }, 1440).rot - 2 * erok2TextMove(0.3, D, 1440).rot) < 1e-9);
  assert.equal(erok2TextMove(0.5, { ...D, swing: 0, sway: 0, textRoll: 3 }, 1440).rot, 3);
  let maxDx = 0;
  for (let t = 0; t < 1.42; t += 0.005) maxDx = Math.max(maxDx, Math.abs(erok2TextMove(t, D, 1440).dx));
  assert.ok(Math.abs(maxDx / 1440 - Math.hypot(3.06, 18.6) / 960) < 0.0005, `${maxDx}`);
});

test('whole-frame camera: riri v1 measured curve about rest, strength / speed / off', () => {
  const D = SIR_EROK_V2_DEFAULTS;
  assert.deepEqual(erok2FrameCam(3, { ...D, frameCam: false }, EROK2_LAND), { s: 1, rot: 0, dx: 0, dy: 0 });
  assert.deepEqual(erok2FrameCam(3, { ...D, frameCamStrength: 0 }, EROK2_LAND), { s: 1, rot: 0, dx: 0, dy: 0 });
  let sMin = Infinity;
  let sMax = -Infinity;
  let rMax = 0;
  let sumS = 0;
  let n = 0;
  for (let t = 0.6; t < 12; t += 0.02) {
    const c = erok2FrameCam(t, D, EROK2_LAND);
    sMin = Math.min(sMin, c.s);
    sMax = Math.max(sMax, c.s);
    rMax = Math.max(rMax, Math.abs(c.rot));
    sumS += c.s;
    n++;
  }
  // it really moves (zoom a few %, roll ~2°) and zooms about 1 on average
  assert.ok(sMax - sMin > 0.03 && sMax - sMin < 0.2, `${sMin}..${sMax}`);
  assert.ok(rMax > 1 && rMax < 4, `rot ${rMax}`);
  assert.ok(Math.abs(sumS / n - 1) < 0.01);
  // strength scales every term toward rest; it is a pure function of time
  const a = erok2FrameCam(4.2, D, EROK2_LAND);
  const h = erok2FrameCam(4.2, { ...D, frameCamStrength: 50 }, EROK2_LAND);
  assert.ok(Math.abs(h.rot - a.rot / 2) < 1e-9 && Math.abs(h.dx - a.dx / 2) < 1e-9 && Math.abs(h.s - 1 - (a.s - 1) / 2) < 1e-9);
  assert.deepEqual(erok2FrameCam(4.2, D, EROK2_LAND), a);
  assert.ok(D.frameCam && D.frameCamStrength === 100);
});

test('wobble movement v2: the clip\'s 3 s loop tamed about the frame centre, strength / speed / off, rest before', () => {
  const D = SIR_EROK_V2_DEFAULTS;
  assert.equal(D.frameCamVersion, 'v2');
  assert.equal(EROK2_CAM_V2_PERIOD_SEC, 3);
  assert.equal(EROK2_WOBBLE_V2_SCALE.length, 180);
  assert.deepEqual([EROK2_WOBBLE_V2_SCALE.length, EROK2_WOBBLE_V2_ROT_DEG.length, EROK2_WOBBLE_V2_DX.length, EROK2_WOBBLE_V2_DY.length], [180, 180, 180, 180]);
  // the wobble tables are the measured loop tamed: no big zoom-out, no big roll, no big swing, mean at rest
  const mean = (a: readonly number[]) => a.reduce((p, c) => p + c, 0) / a.length;
  assert.ok(Math.min(...EROK2_WOBBLE_V2_SCALE) > 0.953 && Math.min(...EROK2_WOBBLE_V2_SCALE) < 0.955, 'zoom-out floor');
  assert.ok(Math.max(...EROK2_WOBBLE_V2_SCALE) > 1.041 && Math.max(...EROK2_WOBBLE_V2_SCALE) < 1.043, 'zoom-in ceiling');
  assert.ok(Math.abs(mean(EROK2_WOBBLE_V2_SCALE) - 1) < 1e-3);
  assert.ok(Math.min(...EROK2_WOBBLE_V2_ROT_DEG) > -2.17 && Math.min(...EROK2_WOBBLE_V2_ROT_DEG) < -2.15);
  assert.ok(Math.max(...EROK2_WOBBLE_V2_ROT_DEG) > 2.29 && Math.max(...EROK2_WOBBLE_V2_ROT_DEG) < 2.31);
  assert.ok(Math.min(...EROK2_WOBBLE_V2_DX) > -55.2 && Math.max(...EROK2_WOBBLE_V2_DX) > 63.9 && Math.max(...EROK2_WOBBLE_V2_DX) < 64.3);
  assert.ok(Math.min(...EROK2_WOBBLE_V2_DY) > -64.9 && Math.min(...EROK2_WOBBLE_V2_DY) < -64.7 && Math.max(...EROK2_WOBBLE_V2_DY) > 26.5 && Math.max(...EROK2_WOBBLE_V2_DY) < 26.7);
  assert.ok(Math.abs(mean(EROK2_WOBBLE_V2_DX)) < 0.05 && Math.abs(mean(EROK2_WOBBLE_V2_DY)) < 0.05, 'mean offset 0: the layout stays in place');
  // the measured source is untouched (the full swing it was derived from)
  assert.deepEqual([EROK2_CAM_V2_SCALE.length, EROK2_CAM_V2_ROT_DEG.length, EROK2_CAM_V2_DX.length, EROK2_CAM_V2_DY.length], [180, 180, 180, 180]);
  // off / strength 0 / before the loop's first frame (t <= 91/60 s): rest
  assert.deepEqual(erok2FrameCamV2(3, { ...D, frameCam: false }, EROK2_LAND), { s: 1, rot: 0, dx: 0, dy: 0 });
  assert.deepEqual(erok2FrameCamV2(3, { ...D, frameCamStrength: 0 }, EROK2_LAND), { s: 1, rot: 0, dx: 0, dy: 0 });
  assert.deepEqual(erok2FrameCamV2(0, D, EROK2_LAND), { s: 1, rot: 0, dx: 0, dy: 0 });
  assert.deepEqual(erok2FrameCamV2(EROK2_CAM_V2_T0, D, EROK2_LAND), { s: 1, rot: 0, dx: 0, dy: 0 });
  assert.deepEqual(erok2FrameCamV2(EROK2_CAM_V2_T0 - 0.5, D, EROK2_LAND), { s: 1, rot: 0, dx: 0, dy: 0 });
  // it eases in from the layout (first frame after the start is a tiny move, no jump), then moves fully
  const first = erok2FrameCamV2(EROK2_CAM_V2_T0 + 1 / 60, D, EROK2_LAND);
  assert.ok(Math.abs(first.rot) < 0.01 && Math.abs(first.dx) + Math.abs(first.dy) < 0.1, 'no jump at the start');
  assert.ok(Math.abs(first.rot) > 0 || Math.abs(first.dx) + Math.abs(first.dy) > 0, 'already moving');
  const eased = erok2FrameCamV2(EROK2_CAM_V2_T0 + EROK2_WOBBLE_V2_EASE_SEC + 0.05, D, EROK2_LAND);
  assert.ok(Math.abs(eased.rot) > 0.1 || Math.abs(eased.dx) + Math.abs(eased.dy) > 5, 'eased in');
  // after the ease-in it repeats exactly every 3 s
  for (const t of [2.4, 3.7, 7.9, 15.4]) {
    const a = erok2FrameCamV2(t, D, EROK2_LAND);
    const b = erok2FrameCamV2(t + 3, D, EROK2_LAND);
    const c = erok2FrameCamV2(t + 9, D, EROK2_LAND);
    assert.ok(Math.abs(a.s - b.s) < 1e-9 && Math.abs(a.rot - b.rot) < 1e-9 && Math.abs(a.dx - b.dx) < 1e-9 && Math.abs(a.dy - b.dy) < 1e-9, `loop at ${t}`);
    assert.ok(Math.abs(b.s - c.s) < 1e-9 && Math.abs(b.rot - c.rot) < 1e-9 && Math.abs(b.dx - c.dx) < 1e-9 && Math.abs(b.dy - c.dy) < 1e-9, `loop x3 at ${t}`);
  }
  // ranges over one loop at strength 100 on the 1440x1080 landscape stage (px factor 1): the frame-centre offsets
  let sMin = Infinity, sMax = -Infinity, rMin = 0, rMax = 0, dxMin = Infinity, dxMax = -Infinity, dyMin = Infinity, dyMax = -Infinity;
  for (let j = 0; j < 180; j++) {
    const c = erok2FrameCamV2(EROK2_CAM_V2_T0 + 3 + (j + 0.5) / 60 + 0.0001, D, EROK2_LAND);
    sMin = Math.min(sMin, c.s); sMax = Math.max(sMax, c.s);
    rMin = Math.min(rMin, c.rot); rMax = Math.max(rMax, c.rot);
    dxMin = Math.min(dxMin, c.dx); dxMax = Math.max(dxMax, c.dx);
    dyMin = Math.min(dyMin, c.dy); dyMax = Math.max(dyMax, c.dy);
  }
  assert.ok(sMin > 0.953 && sMin < 0.955 && sMax > 1.041 && sMax < 1.043, `scale ${sMin}..${sMax}`);
  assert.ok(rMin < -2.15 && rMin > -2.17 && rMax > 2.29 && rMax < 2.31, `rot ${rMin}..${rMax}`);
  assert.ok(dxMin > -55.2 && dxMin < -54.9 && dxMax > 63.9 && dxMax < 64.3, `dx ${dxMin}..${dxMax}`);
  assert.ok(dyMin > -64.9 && dyMin < -64.7 && dyMax > 26.5 && dyMax < 26.7, `dy ${dyMin}..${dyMax}`);
  // strength scales every term toward rest; speed plays the same curve twice as fast; it is pure
  const t = 3.3;
  const a = erok2FrameCamV2(t, D, EROK2_LAND);
  const h = erok2FrameCamV2(t, { ...D, frameCamStrength: 50 }, EROK2_LAND);
  assert.ok(Math.abs(h.rot - a.rot / 2) < 1e-9 && Math.abs(h.dx - a.dx / 2) < 1e-9 && Math.abs(h.dy - a.dy / 2) < 1e-9 && Math.abs(h.s - 1 - (a.s - 1) / 2) < 1e-9);
  const fast = erok2FrameCamV2(t, { ...D, frameCamSpeed: 200 }, EROK2_LAND);
  const direct = erok2FrameCamV2(EROK2_CAM_V2_T0 + (t - EROK2_CAM_V2_T0) * 2, D, EROK2_LAND);
  assert.ok(Math.abs(fast.rot - direct.rot) < 1e-9 && Math.abs(fast.dx - direct.dx) < 1e-9 && Math.abs(fast.dy - direct.dy) < 1e-9 && Math.abs(fast.s - direct.s) < 1e-12);
  assert.deepEqual(erok2FrameCamV2(t, D, EROK2_LAND), a);
  // a taller stage scales the offsets by min(sw, sh) / 1080
  const big = { ...EROK2_LAND, sw: 2880, sh: 2160 };
  const b2 = erok2FrameCamV2(t, D, big);
  assert.ok(Math.abs(b2.dx - a.dx * 2) < 1e-9 && Math.abs(b2.dy - a.dy * 2) < 1e-9 && Math.abs(b2.rot - a.rot) < 1e-12 && Math.abs(b2.s - a.s) < 1e-12);
  // sampling: linear between frames, wraps at the seam
  assert.equal(sampleErok2CamV2([1, 2, 3, 4], 1.25), 2.25);
  assert.equal(sampleErok2CamV2([1, 2, 3, 4], 3.5), 2.5); // wraps: halfway from the last sample back to the first
  assert.equal(sampleErok2CamV2([1, 2, 3, 4], -0.5), 2.5);
  assert.equal(sampleErok2CamV2(EROK2_WOBBLE_V2_SCALE, 0), EROK2_WOBBLE_V2_SCALE[0]);
  assert.ok(Math.abs(erok2CamV2Phase(EROK2_CAM_V2_T0, 1)) < 1e-9);
  assert.ok(Math.abs(erok2CamV2Phase(EROK2_CAM_V2_T0 + 0.5, 1) - 30) < 1e-9);
  assert.ok(Math.abs(erok2CamV2Phase(EROK2_CAM_V2_T0 + 3.5, 1) - 30) < 1e-9);
  assert.ok(Math.abs(erok2CamV2Phase(EROK2_CAM_V2_T0 + 1.5, 2) - 0) < 1e-9);
  // the chosen version dispatches: v1 is the old riri camera unchanged, v2 the wobble loop
  assert.deepEqual(erok2FrameCamFor(4.2, { ...D, frameCamVersion: 'v1' }, EROK2_LAND), erok2FrameCam(4.2, D, EROK2_LAND));
  assert.deepEqual(erok2FrameCamFor(4.2, { ...D, frameCamVersion: 'v2' }, EROK2_LAND), erok2FrameCamV2(4.2, D, EROK2_LAND));
  assert.deepEqual(erok2FrameCamFor(4.2, D, EROK2_LAND), erok2FrameCamV2(4.2, D, EROK2_LAND));
  // velocity: slow in the wobble's quiet stretch, fastest on the quick sway
  const slowV = erok2FrameCamV2Velocity(EROK2_CAM_V2_T0 + 3 + 164.5 / 60, D, EROK2_LAND);
  let maxV = 0, maxAt = 0;
  for (let j = 0; j < 180; j++) {
    const v = erok2FrameCamV2Velocity(EROK2_CAM_V2_T0 + 3 + (j + 0.5) / 60, D, EROK2_LAND);
    if (v > maxV) { maxV = v; maxAt = j; }
  }
  assert.ok(slowV < 20, `slow ${slowV}`);
  assert.ok(maxV > 440 && maxV < 520, `max ${maxV} at ${maxAt}`);
  // glow envelope for v2: 0 while the wobble is slow, > 0.5 on the fast sway; off when the glow, camera or strength is off
  const slowT = EROK2_CAM_V2_T0 + 3 + 164.5 / 60;
  const fastT = EROK2_CAM_V2_T0 + 3 + (maxAt + 0.5) / 60;
  assert.equal(erok2CamV2GlowEnvelope(slowT, D, EROK2_LAND), 0);
  assert.ok(erok2CamV2GlowEnvelope(fastT, D, EROK2_LAND) > 0.5);
  assert.equal(erok2MoveGlowAmount(slowT, D, EROK2_LAND), 0);
  const amt = erok2MoveGlowAmount(fastT, D, EROK2_LAND);
  assert.ok(amt > 0.5 && amt <= 2, `amt ${amt}`);
  assert.equal(erok2MoveGlowAmount(fastT, { ...D, moveGlow: false }, EROK2_LAND), 0);
  assert.equal(erok2MoveGlowAmount(fastT, { ...D, frameCam: false }, EROK2_LAND), 0);
  assert.equal(erok2MoveGlowAmount(fastT, { ...D, frameCamStrength: 0 }, EROK2_LAND), 0);
  assert.equal(erok2MoveGlowAmount(fastT, { ...D, moveGlowStrength: 0 }, EROK2_LAND), 0);
  // glow slider 50 = reference (1x), 100 = 2x
  assert.ok(Math.abs(erok2MoveGlowAmount(fastT, { ...D, moveGlowStrength: 100 }, EROK2_LAND) - 2 * amt) < 1e-9);
  // v1 keeps its own riri envelope (fires at its own times, not v2's quiet stretch)
  const v1 = { ...D, frameCamVersion: 'v1' as const };
  assert.ok(erok2MoveGlowAmount(2.0, v1, EROK2_LAND) >= 0);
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

test('background flip: off, per line or on the beat', () => {
  assert.equal(erok2IsLight(0, 0, 'off'), false);
  assert.equal(erok2IsLight(1, 0, 'off'), false);
  assert.equal(erok2IsLight(0, 0, 'line'), false);
  assert.equal(erok2IsLight(1, 0, 'line'), true);
  assert.equal(erok2IsLight(2, 0, 'line'), false);
  assert.equal(erok2IsLight(0, 1, 'beat'), true);
  assert.equal(erok2IsLight(0, 2, 'beat'), false);
});

test('font loads: the Roboto lyric face and the slab handle for this style only', () => {
  const f = sirErokV2FontLoads({ animationStyle: 'sir-erok-v2', sirErokV2: { v: 2 } });
  assert.ok(f.includes('600 64px "Erok2 Slab"'));
  assert.ok(f.includes('400 64px "TypoEdit Roboto"'));
  assert.ok(f.includes('400 48px "Liberation Sans Narrow"'));
  assert.deepEqual(sirErokV2FontLoads({ animationStyle: 'sir-erok-v1' }), []);
  assert.deepEqual(sirErokV2FontLoads(null), []);
  const custom = sirErokV2FontLoads({ animationStyle: 'sir-erok-v2', sirErokV2: { v: 1, font: 'custom:My Face', fontWeight: 600 } });
  assert.ok(custom.includes('600 64px "My Face"'));
});

// ---- phrase pages (v8): a long line shows a short phrase at a time ----------------------------------------

const pageTexts = (line: string, p: Partial<SirErokV2Settings> = {}, starts?: number[]) => {
  const w = line.split(' ');
  return erok2Pages(w, S(p), roboto, starts).map((pg) => pg.map((k) => w[k]).join(' '));
};
/** Every state a page shows (first k words of the page) laid out: words on screen and words per row. */
const pageStates = (line: string, p: Partial<SirErokV2Settings> = {}, stage = EROK2_LAND) => {
  const w = line.split(' ');
  const out: { words: number; rows: string[] }[] = [];
  for (const pg of erok2Pages(w, S(p), roboto)) {
    const pw = pg.map((k) => w[k]);
    for (let k = 1; k <= pw.length; k++) out.push({ words: k, rows: rowsOf(erok2Layout(pw, S(p), stage, roboto, 1, k)) });
  }
  return out;
};

test('pages: the two long lines from the user\'s screenshots split into short phrases at natural breaks', () => {
  // was: the whole 12-word line on screen (5 rows of 2-3 words / 3 rows of 3-4 words)
  assert.deepEqual(pageTexts('Ain\u2019t nobody in here that could say that I did you wrong'), ['Ain\u2019t nobody in here', 'that could say', 'that I did you wrong']);
  assert.deepEqual(pageTexts('Don\u2019t nobody gonna put up with your s- the way I done'), ['Don\u2019t nobody', 'gonna put up', 'with your s-', 'the way I done']);
  // with "Most rows" at 3 (the setting that gave the 3 long rows) and at 5: still short phrases
  for (const maxRows of [1, 2, 3, 4, 5])
    for (const line of ['Ain\u2019t nobody in here that could say that I did you wrong', 'Don\u2019t nobody gonna put up with your s- the way I done']) {
      for (const st of pageStates(line, { maxRows })) {
        assert.ok(st.words <= SIR_EROK_V2_DEFAULTS.maxWords, `${line}: ${st.rows.join(' / ')}`);
        assert.ok(st.rows.length <= maxRows, `${maxRows}: ${st.rows.join(' / ')}`);
        for (const r of st.rows) assert.ok(r.split(' ').length <= EROK2_ROW_WORDS, `${maxRows}: row "${r}"`);
      }
    }
});

test('pages: the reference clip\'s lines stay whole (one page each) and keep their rows', () => {
  const ref = ['I like hanging with', 'Crazy fans', 'Screaming', 'Screamin\u2019 they like', 'Off their pants', 'The lean got me like', 'They singin\u2019 my song', 'Like, ooh', 'I said', 'Stop!', 'I can\u2019t let go', 'You really got me'];
  for (const line of ref) assert.deepEqual(pageTexts(line), [line], line);
  // its one 6-word line splits in half at the default 5 words (and stays whole at 6)
  assert.deepEqual(pageTexts('You really got my soul untold'), ['You really got', 'my soul untold']);
  assert.ok(pageTexts('You really got my soul untold', { maxWords: 6, rowLen: 4.6 }).length === 1);
});

test('pages: max words, max rows, no lone short word, breaks at punctuation and pauses', () => {
  const lines = [
    'Nobody is coming here to save ya, I did enough',
    'Ain\u2019t nobody taking you away from me,',
    'I keep on running back to you every single night until the morning comes',
    'Baby I just wanna hold you close tonight and never let you go away from here',
  ];
  for (const line of lines)
    for (const maxWords of [2, 3, 4, 5, 6])
      for (const maxRows of [1, 2, 3]) {
        const pages = pageTexts(line, { maxWords, maxRows });
        assert.equal(pages.join(' '), line, 'every word once, in order');
        for (const pg of pages) assert.ok(pg.split(' ').length <= maxWords, `${maxWords}: ${pg}`);
        for (const st of pageStates(line, { maxWords, maxRows })) {
          assert.ok(st.rows.length <= maxRows, `${maxRows}: ${st.rows.join(' / ')}`);
          for (const r of st.rows) assert.ok(r.split(' ').length <= 2, `row "${r}"`);
        }
        // no page of a single short word when the line could avoid it (one row of 4.1 em can't always hold two)
        if (maxWords >= 3 && maxRows >= 2) for (const pg of pages) assert.ok(pg.split(' ').length > 1 || pg.replace(/[^\p{L}]/gu, '').length >= 6, `${maxWords}/${maxRows}: lone "${pg}" in ${pages.join(' // ')}`);
      }
  // a comma ends a page: "... save ya, / I did enough"
  assert.ok(pageTexts(lines[0]).some((p) => p.endsWith('ya,')), pageTexts(lines[0]).join(' // '));
  // a pause in the singing moves the break there
  const w = 'one two three four five six seven eight'.split(' ');
  const even = w.map((_, i) => i * 0.3);
  const pause = even.map((t, i) => (i >= 3 ? t + 0.8 : t));
  assert.equal(pageTexts(w.join(' '), {}, pause)[0], 'one two three');
  assert.notDeepEqual(pageTexts(w.join(' '), {}, pause), pageTexts(w.join(' '), {}, even));
  // short lines and edge cases
  assert.deepEqual(erok2Pages([], S(), roboto), []);
  assert.deepEqual(erok2Pages(['Stop!'], S(), roboto), [[0]]);
  // one word a page at max words 1
  assert.deepEqual(pageTexts('I can\u2019t let go', { maxWords: 1 }), ['I', 'can\u2019t', 'let', 'go']);
  // pages and rows depend only on the words and the face (em), not the stage: 4:3 == 9:16 == any canvas size
  const line = 'Don\u2019t nobody gonna put up with your s- the way I done';
  assert.deepEqual(pageStates(line, {}, EROK2_PORT).map((x) => x.rows), pageStates(line).map((x) => x.rows));
});

test('pages: each page shows from its first word until the next page starts, and starts big again', () => {
  const words = 'Ain\u2019t nobody in here that could say that I did you wrong'.split(' ');
  const line: LyricLine = { id: 'l', text: words.join(' '), start: 1, end: 4.6, words: words.map((t, i) => ({ text: t, start: 1 + i * 0.3, end: 1.3 + i * 0.3 })) } as LyricLine;
  const seg = planErok2([line], 10)[0];
  const pages = erok2Pages(words, S(), roboto, seg.words.map((x) => x.start));
  assert.equal(erok2PageAt(seg, pages, 0.5), -1);
  assert.equal(erok2PageAt(seg, pages, 1), 0);
  assert.equal(erok2PageAt(seg, pages, 1 + 0.3 * pages[1][0] - 0.01), 0);
  assert.equal(erok2PageAt(seg, pages, 1 + 0.3 * pages[1][0]), 1);
  assert.equal(erok2PageAt(seg, pages, 9), pages.length - 1);
  // the first word of a new page is as big as the line's first word (the size restarts per page)
  const em1 = (pg: number[]) => erok2Layout(pg.map((k) => words[k]), S(), EROK2_LAND, roboto, 1, 1).em;
  const emAll = (pg: number[]) => erok2Layout(pg.map((k) => words[k]), S(), EROK2_LAND, roboto).em;
  for (const pg of pages) assert.ok(em1(pg) > emAll(pg) * 1.2, 'starts big then shrinks');
});

test('erok2LightAt: light pages follow bgFlip line / beat, off is never light', () => {
  const mk = (n: number): LyricLine[] =>
    Array.from({ length: n }, (_, i) => ({ id: 'l' + i, text: 'word', start: 1 + i, end: 1.8 + i, words: [{ text: 'word', start: 1 + i, end: 1.8 + i }] })) as LyricLine[];
  const lyrics = mk(4);
  const style = (bgFlip: 'off' | 'line' | 'beat') => ({ animationStyle: 'sir-erok-v2', sirErokV2: { bgFlip } }) as never;
  // off: never light
  for (const t of [0.5, 1.5, 2.5, 3.5, 4.5]) assert.equal(erok2LightAt(style('off'), lyrics, 10, t, null), false);
  // line: even segments dark, odd light
  assert.equal(erok2LightAt(style('line'), lyrics, 10, 1.5, null), false);
  assert.equal(erok2LightAt(style('line'), lyrics, 10, 2.5, null), true);
  assert.equal(erok2LightAt(style('line'), lyrics, 10, 3.5, null), false);
  assert.equal(erok2LightAt(style('line'), lyrics, 10, 4.5, null), true);
  // beat: odd beat indices light, with the same fallback 120 bpm clock as the renderer when no beats
  assert.equal(erok2LightAt(style('beat'), lyrics, 10, 0.2, null), false);
  assert.equal(erok2LightAt(style('beat'), lyrics, 10, 0.7, null), true);
  assert.equal(erok2LightAt(style('beat'), lyrics, 10, 1.2, null), false);
  // with beat times the flips follow them (the 1 s intro is an instrumental gap at the 0.45 s default
  // shortest gap, so its beats 0.1 and 0.45 flip the page)
  const beats = [0.1, 0.45, 0.8, 1.2, 1.6];
  assert.equal(erok2LightAt(style('beat'), lyrics, 10, 0.2, beats), true);
  assert.equal(erok2LightAt(style('beat'), lyrics, 10, 0.5, beats), false);
  assert.equal(erok2LightAt(style('beat'), lyrics, 10, 1.3, beats), true);
  assert.equal(erok2LightAt(style('beat'), lyrics, 10, 1.7, beats), false);
});
