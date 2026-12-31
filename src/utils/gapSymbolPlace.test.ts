/**
 * Where each style puts its instrumental gap symbol (beatInvert.ts classicGapSymbolPlace, sir erok v2
 * erok2GapSymbolPlace, ilham v5 ilhamV5GapSymbolPlace, ezret v1 ezretV1GapSymbolPlace): the style's
 * own text anchor in frame px and a size unit taken from its own lyric text.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricStyleConfig } from '../types/studio';
import { INSTR_SYMBOL_SIZE_BASE, classicGapSymbolPlace, gapSymbolEmUnit } from './beatInvert';
import { EROK2_CASE, EROK2_LAND, EROK2_PORT, SIR_EROK_V2_DEFAULTS, erok2BlockCenter, erok2GapSymbolPlace, erok2View } from './sirErokV2Style';
import { ILHAM_V5_DEFAULTS, ILHAM_V5_GEOM, ilhamV5GapSymbolPlace, ilhamV5Unit } from './ilhamV5Style';
import { EZRET_GEOM, EZRET_V1_DEFAULTS, ezretV1GapSymbolPlace } from './ezretV1Style';

const near = (a: number, b: number, eps = 0.51) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);
/** The symbol's box height at size 130 % (the default slider value) and its ink (~0.71 of the box). */
const px130 = (unit: number) => unit * INSTR_SYMBOL_SIZE_BASE * 1.3;
const ink130 = (unit: number) => px130(unit) * 0.71;
const classic = (verticalPosition: number, normalTextSize = 110): Pick<LyricStyleConfig, 'verticalPosition' | 'normalTextSize' | 'fontSize'> =>
  ({ verticalPosition, normalTextSize, fontSize: normalTextSize }) as Pick<LyricStyleConfig, 'verticalPosition' | 'normalTextSize' | 'fontSize'>;

test('gapSymbolEmUnit: size 100 % is one lyric em, the unit never collapses', () => {
  for (const em of [18, 54, 69, 182, 286]) {
    near(gapSymbolEmUnit(em) * INSTR_SYMBOL_SIZE_BASE, em, 1e-9);
    near(px130(gapSymbolEmUnit(em)), em * 1.3, 1e-9);
  }
  assert.ok(gapSymbolEmUnit(0) > 0 && Number.isFinite(gapSymbolEmUnit(0)));
  assert.ok(gapSymbolEmUnit(-40) > 0 && Number.isFinite(gapSymbolEmUnit(-40)));
});

test('classic styles: on the text block middle line at verticalPosition, centred across', () => {
  const a = classicGapSymbolPlace('editorial', classic(50), 1280, 720);
  near(a.cx, 640);
  near(a.cy, 360);
  const moved = classicGapSymbolPlace('editorial', classic(30), 1280, 720);
  near(moved.cx, 640);
  near(moved.cy, 216);
  // the slider is clamped to the text engine's 22..78 %
  near(classicGapSymbolPlace('editorial', classic(5), 1280, 720).cy, 720 * 0.22);
  near(classicGapSymbolPlace('editorial', classic(99), 1280, 720).cy, 720 * 0.78);
  // a non-finite value falls back to the middle
  near(classicGapSymbolPlace('editorial', classic(Number.NaN), 1280, 720).cy, 360);
});

test('editorial and riri v4: sized against their own line font (normalTextSize)', () => {
  // editorial line em = (normalSize / 66) * min(H * 0.152, W * 0.114) = 182 px at 1280x720 / 110 %
  const ed = classicGapSymbolPlace('editorial', classic(50, 110), 1280, 720);
  near(ed.unit * INSTR_SYMBOL_SIZE_BASE, 182, 1);
  near(ink130(ed.unit), 0.71 * 182 * 1.3, 1);
  // riri v4 runs the same text engine
  const riri = classicGapSymbolPlace('riri-v4', classic(50, 110), 1280, 720);
  near(riri.unit, ed.unit, 1e-9);
  near(riri.cy, 360);
  // the text size slider scales the symbol with the text
  const big = classicGapSymbolPlace('editorial', classic(50, 165), 1280, 720);
  near(big.unit * INSTR_SYMBOL_SIZE_BASE, 182 * 1.5, 1.5);
  // 4:3: the width and height terms meet at 960x720 (109.44 px each), so the same line em
  const narrow = classicGapSymbolPlace('editorial', classic(50, 110), 960, 720);
  near(narrow.cx, 480);
  near(narrow.unit * INSTR_SYMBOL_SIZE_BASE, 182, 1);
  // portrait frames are limited by the width term (0.114 W)
  near(classicGapSymbolPlace('editorial', classic(50, 110), 720, 1280).unit * INSTR_SYMBOL_SIZE_BASE, (110 / 66) * 720 * 0.114, 1.5);
  // never smaller than a legible floor even at the smallest text size
  assert.ok(classicGapSymbolPlace('editorial', classic(50, 10), 1280, 720).unit * INSTR_SYMBOL_SIZE_BASE >= 22);
});

test('Narrow Box: where its "..." began (box left edge, middle line), sized against the box face', () => {
  const s = classicGapSymbolPlace('boxed-narrow', classic(50, 24), 1280, 720);
  // box = 0.34 * 720 = 245 px at the smallest text size: boxLeft = 640 - 122.5 = 518 (the old dots' x)
  const boxLeft = 518;
  near(s.cx - 0.61 * px130(s.unit), boxLeft, 0.5); // the symbol's ink starts on the box's left edge
  near(s.cy, 360);
  // box = 0.34 * 720 = 245 px at the smallest text size, Narrow face 0.22 of it = 54 px em
  near(s.unit * INSTR_SYMBOL_SIZE_BASE, 54, 1);
  assert.ok(ink130(s.unit) < 60 && ink130(s.unit) > 30, `ink ${ink130(s.unit)}`);
  // a bigger size grows rightwards from that edge, never back out of the box
  const huge = classicGapSymbolPlace('boxed-narrow', classic(50, 24), 1280, 720, 260);
  near(huge.cx - 0.61 * px130(huge.unit) * 2, boxLeft, 0.5);
  assert.ok(huge.cx + 0.61 * px130(huge.unit) * 2 <= boxLeft + 245);
  // the biggest text size grows the box to 0.56 of the short side and the face with it
  const big = classicGapSymbolPlace('boxed-narrow', classic(50, 110), 1280, 720);
  near(big.unit * INSTR_SYMBOL_SIZE_BASE, 0.22 * Math.round(720 * 0.56), 1.5);
  // the symbol stays well inside the box
  assert.ok(px130(big.unit) < 0.56 * 720 * 0.6);
  // moved text line, 4:3 frame
  const moved = classicGapSymbolPlace('boxed-narrow', classic(30, 24), 960, 720);
  near(moved.cy, 216);
  near(moved.cx - 0.61 * px130(moved.unit), Math.round(480 - 122.5), 0.5);
});

test('kinetic-flip (Primo v2): giant punch-word screens, symbol keeps the frame unit on the text line', () => {
  const k = classicGapSymbolPlace('kinetic-flip', classic(50), 1280, 720);
  near(k.cx, 640);
  near(k.cy, 360);
  near(k.unit, 720);
  near(classicGapSymbolPlace('kinetic-flip', classic(30), 960, 720).cy, 216);
  near(classicGapSymbolPlace('kinetic-flip', classic(50), 960, 720).unit, 720);
});

test('other classic styles: frame unit scaled by the text size, never the old fixed 0.338 H', () => {
  // plain classic styles use the old frame formula (normalSize / 1080) * min(W * 0.85, H * 1.32)
  const p = classicGapSymbolPlace('primo', classic(50, 110), 1280, 720);
  near(p.unit * INSTR_SYMBOL_SIZE_BASE, Math.round((110 / 1080) * Math.min(1280 * 0.85, 720 * 1.32)), 1);
  near(p.cy, 360);
});

test('sir erok v2: inside the lyric text block on the left (landscape) and below the case (portrait)', () => {
  const s = { ...SIR_EROK_V2_DEFAULTS, sway: 0, swing: 0, textRoll: 0 };
  for (const [W, H] of [[1280, 720], [960, 720], [1440, 1080]]) {
    const v = erok2View(W, H);
    const bc = erok2BlockCenter(s, v.stage);
    const g = erok2GapSymbolPlace(s, W, H, 3.2);
    near(g.cx, v.ox + v.k * bc.x);
    near(g.cy, v.oy + v.k * bc.y);
    // the lyric column: left of the frame centre, and clear of the jewel case's left edge
    assert.ok(g.cx < W * 0.45, `${W}x${H} cx ${g.cx}`);
    const caseLeft = v.ox + v.k * (v.stage.discX + EROK2_CASE.left * v.stage.R);
    const halfW = 0.62 * px130(g.unit); // widest symbol ink is ~1.24 x its height
    assert.ok(g.cx + halfW < caseLeft, `${W}x${H} symbol right ${g.cx + halfW} vs case left ${caseLeft}`);
    assert.ok(g.cy - 0.5 * ink130(g.unit) > 0 && g.cy + 0.5 * ink130(g.unit) < H);
  }
  // the default symbol is about 1.3 lyric ems tall (em = maxEm % of the 1080 stage)
  const g = erok2GapSymbolPlace(s, 1280, 720, 0);
  const em = (SIR_EROK_V2_DEFAULTS.maxEm / 100) * (720 / EROK2_LAND.sh) * EROK2_LAND.sh;
  near(px130(g.unit), em * 1.3, 0.5);
  // portrait: under the case, centred across the stage
  const gp = erok2GapSymbolPlace(s, 1080, 1920, 0);
  const vp = erok2View(1080, 1920);
  assert.ok(vp.stage.portrait && vp.stage === EROK2_PORT);
  near(gp.cx, 540);
  near(gp.cy, 1440);
  assert.ok(gp.cy > EROK2_PORT.discY + EROK2_PORT.R * 1.045);
  // boxCenterX / boxCenterY move the symbol with the text block
  const left = erok2GapSymbolPlace({ ...s, boxCenterX: SIR_EROK_V2_DEFAULTS.boxCenterX - 10 }, 1280, 720, 0);
  assert.ok(left.cx < g.cx - 50);
  const up = erok2GapSymbolPlace({ ...s, boxCenterY: SIR_EROK_V2_DEFAULTS.boxCenterY - 8 }, 1280, 720, 0);
  assert.ok(up.cy < g.cy - 40);
  // the block's own sway carries the symbol, bounded by the sway amount
  const swung = erok2GapSymbolPlace(SIR_EROK_V2_DEFAULTS, 1280, 720, 1.7);
  const base = erok2GapSymbolPlace(SIR_EROK_V2_DEFAULTS, 1280, 720, 0);
  const maxDx = (SIR_EROK_V2_DEFAULTS.sway / 100) * 1440 * 0.667;
  assert.ok(Math.abs(swung.cx - base.cx) <= maxDx + 0.5, `sway dx ${swung.cx - base.cx} vs ${maxDx}`);
  // the text size slider (maxEm) scales the symbol
  const small = erok2GapSymbolPlace({ ...s, maxEm: SIR_EROK_V2_DEFAULTS.maxEm / 2 }, 1280, 720, 0);
  near(small.unit, g.unit / 2, 1e-6);
});

test('ilham v5: on the text block centre (textX / textY), sized against its lyric em and textSize', () => {
  const d = ILHAM_V5_DEFAULTS;
  const g = ilhamV5GapSymbolPlace(d, 1280, 720);
  near(g.cx, 640);
  near(g.cy, 360);
  near(g.unit * INSTR_SYMBOL_SIZE_BASE, ILHAM_V5_GEOM.em * ilhamV5Unit(1280, 720), 1e-6);
  assert.ok(ink130(g.unit) > 50 && ink130(g.unit) < 80, `ilham ink ${ink130(g.unit)}`); // ~64 px: its lyric cap is ~50
  const moved = ilhamV5GapSymbolPlace({ ...d, textX: 30, textY: 40 }, 1280, 720);
  near(moved.cx, 384);
  near(moved.cy, 288);
  near(moved.unit, g.unit);
  const big = ilhamV5GapSymbolPlace({ ...d, textSize: 150 }, 1280, 720);
  near(big.unit, g.unit * 1.5, 1e-6);
  near(ilhamV5GapSymbolPlace(d, 960, 720).unit, g.unit, 1e-6); // unit is the min of the two axes
});

test('ezret v1: on the giant word centre (bigCy of the height, moved by textY), sized against the short side', () => {
  const d = EZRET_V1_DEFAULTS;
  const g = ezretV1GapSymbolPlace(d, 1280, 720);
  near(g.cx, 640);
  near(g.cy, EZRET_GEOM.bigCy * 720, 0.01);
  near(g.unit, 720);
  near(g.cy, 367.9, 0.2);
  near(ezretV1GapSymbolPlace({ textY: 60 }, 1280, 720).cy, EZRET_GEOM.bigCy * 720 * 0.6, 0.01);
  near(ezretV1GapSymbolPlace(d, 960, 720).cx, 480);
  // portrait: the giant word is fitted to the width there, so the symbol is sized by the short side too
  near(ezretV1GapSymbolPlace(d, 1080, 1920).unit, 1080);
  near(ezretV1GapSymbolPlace(d, 1080, 1920).cy, EZRET_GEOM.bigCy * 1920, 0.01);
});
