import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { OP_DECO_PEEK_SHOW_IN,
  OP_BIG_FONTS,
  OP_DECO_DEFAULTS,
  opBigFontLoads,
  opDecoCentre,
  opDecoBleedCentre,
  opDecoBleedPlace,
  opDecoPeekCentre,
  opDecoPeekPlace,
  OP_DECO_PEEK_R,
  OP_DECO_PEEK_INSET_DEFAULT,
  opDecoPlaceFor,
  opDecoRadius,
  OP_DECO_BLEED_R,
  OP_DECO_BLEED_MAX_REACH,
  OP_DECO_REACH,
  opDecoPlace,
  opDecoCorners,
  opDecoPolygon,
  opFillAt,
  opFillSpan,
  OP_FILL_STYLES,
  ourplaylistFontLoads,
  sanitizeBigFont,
  sanitizeDeco,
  OP_DECO_SHAPES,
  opDecoSpin,
  opDecoNudge,
} from './ourplaylistShared';
import { OP_SYMBOLS, OP_SYMBOL_ALIASES, SPIKE_BURST_LENGTHS, SPIKE_BURST_RAYS, opSymbolPen, sanitizeSymbol, traceOpSymbol } from './opSymbols';
import { wordChunks } from './wordChunks';
import { OP2_DEFAULTS, OP2_VERSION, OP2_LINE_MAX_W, OP2_STAR_R, buildOp2Plan, op2StarRadius, op2Unit, op2WordGap, migrateOp2, op2DecoIndex, op2StepCount, op2WordCount, ourplaylist2Settings, OP2_PALETTES } from './ourplaylist2Style';
import { OURPLAYLIST_DEFAULTS, OURPLAYLIST_VERSION, OUR_COLOUR_PRESETS, ourDecoIndex, ourplaylistSettings } from './ourplaylistStyle';
import type { LyricLine } from '../types/studio';

const root = new URL('../../', import.meta.url);

test('17 big-word fonts: 12 SIL OFL + 5 personal-use library faces, each bundled with its licence, registered in index.css and the frame harness', () => {
  assert.equal(OP_BIG_FONTS.length, 17);
  assert.equal(new Set(OP_BIG_FONTS.map((f) => f.id)).size, 17);
  assert.equal(OP_BIG_FONTS[0].id, 'anton', 'the reference face stays first');
  const personal = new Set(['victory-striker', 'might', 'breaking', 'marathon', 'biscora']);
  const ofl = OP_BIG_FONTS.filter((f) => !personal.has(f.id));
  const lib = OP_BIG_FONTS.filter((f) => personal.has(f.id));
  assert.equal(ofl.length, 12, 'the 12 SIL OFL faces');
  assert.equal(lib.length, 5, 'the 5 personal-use library faces');
  assert.deepEqual(OP_BIG_FONTS.slice(0, 12).map((f) => f.id), ofl.map((f) => f.id), 'OFL faces keep their order, library faces come after');
  const css = readFileSync(new URL('src/index.css', root), 'utf8');
  const harness = readFileSync(new URL('scripts/style-frames/render.ts', root), 'utf8');
  for (const f of OP_BIG_FONTS) {
    assert.ok(existsSync(new URL(`public/fonts/${f.file}`, root)), `${f.file} missing`);
    const lic = personal.has(f.id)
      ? f.file.replace(/(-Regular)?\.woff2?$/, '-License.txt')
      : f.file.replace(/-[A-Za-z]+\.woff2?$/, '-OFL.txt');
    assert.ok(existsSync(new URL(`public/fonts/${lic}`, root)), `${lic} missing`);
    if (personal.has(f.id)) assert.ok(f.label.includes('personal use'), `${f.label} must say it is personal use only`);
    assert.ok(css.includes(`font-family: '${f.family}'`), `${f.family} has no @font-face`);
    assert.ok(harness.includes(`'${f.family}'`), `${f.family} not registered in the frame harness`);
    assert.ok(f.squeeze > 0.3 && f.squeeze <= 1 && f.capEm > 0.5 && f.capEm < 1);
  }
});

test('big-font choice: list ids and uploaded fonts survive, junk falls back', () => {
  assert.equal(sanitizeBigFont('bebas', 'anton'), 'bebas-neue'); // 2026-12-31 'bebas' is the shared Bebas Neue
  assert.equal(sanitizeBigFont('user:My Font (ab12)', 'anton'), 'user:My Font (ab12)');
  assert.equal(sanitizeBigFont('user:', 'anton'), 'anton');
  assert.equal(sanitizeBigFont('comic-sans', 'anton'), 'anton');
  assert.equal(sanitizeBigFont(42, 'anton'), 'anton');
  assert.equal(sanitizeBigFont('arial-narrow', 'anton', ['arial-narrow']), 'arial-narrow');
  // 2026-12-31 'oswald' is the shared list's Oswald (600); the style's own OPB Oswald Bold is reached by its other faces
  assert.deepEqual(opBigFontLoads('oswald'), ['600 48px "Oswald"']);
  assert.deepEqual(opBigFontLoads('teko'), ['700 96px "OPB Teko"']);
  assert.deepEqual(opBigFontLoads('user:Mine'), ['400 96px "Mine"']);
  // 2026-12-31 Arial Narrow is a shared face too, so the reference big face loads it explicitly
  assert.deepEqual(opBigFontLoads('arial-narrow'), ['400 48px "Arial Narrow"']);
});

test('export / preview font loads cover the chosen big font, only for the ourplaylist styles', () => {
  assert.deepEqual(ourplaylistFontLoads({ animationStyle: 'kenn-v1' }), []);
  const v2 = ourplaylistFontLoads({ animationStyle: 'ourplaylist-v2', ourplaylist2: { bigFont: 'six-caps' } });
  assert.ok(v2.includes('400 96px "OPB Six Caps"'));
  assert.ok(v2.some((f) => f.includes('Onest')));
  assert.ok(ourplaylistFontLoads({ animationStyle: 'ourplaylist-v2' }).includes('400 48px "OPB Bebas Neue"'), 'default Bebas Neue (the shared face descriptor)');
  assert.ok(ourplaylistFontLoads({ animationStyle: 'ourplaylist-v2', ourplaylist2: { v: 6, bigFont: 'anton' } }).includes('400 48px "OPB Bebas Neue"'), 'an old save on the old default loads Bebas Neue');
  assert.ok(ourplaylistFontLoads({ animationStyle: 'ourplaylist-v2', ourplaylist2: { v: 7, bigFont: 'anton' } }).includes('400 96px "Op2 Big"'), 'Anton picked now');
  assert.ok(ourplaylistFontLoads({ animationStyle: 'ourplaylist-v1', ourplaylist: { bigFont: 'teko' } }).includes('700 96px "OPB Teko"'));
});

test('corner decorations: stay keeps the corners, switch swaps to the opposite diagonal each step', () => {
  assert.deepEqual(opDecoCorners('stay', 'tlbr', 0), ['tl', 'br']);
  assert.deepEqual(opDecoCorners('stay', 'tlbr', 5), ['tl', 'br']);
  assert.deepEqual(opDecoCorners('stay', 'trbl', 1), ['tr', 'bl']);
  assert.deepEqual(opDecoCorners('switch', 'tlbr', 0), ['tl', 'br']);
  assert.deepEqual(opDecoCorners('switch', 'tlbr', 1), ['tr', 'bl']);
  assert.deepEqual(opDecoCorners('switch', 'tlbr', 2), ['tl', 'br']);
  assert.deepEqual(opDecoCorners('switch', 'trbl', 1), ['tl', 'br']);
  assert.equal(opDecoCorners('switch', 'all', 1).length, 4);
  const [x, y] = opDecoCentre('br', 1280, 720, 720, 10);
  assert.equal(x, 1280 - 72);
  assert.equal(y, 720 - 72);
  assert.deepEqual(opDecoCentre('tl', 1280, 720, 720, 10), [72, 72]);
});

test('decoration shapes: filled ones give a closed outline inside their radius', () => {
  for (const [shape] of OP_DECO_SHAPES) {
    const poly = opDecoPolygon(shape, 10, 0.3);
    if (shape === 'ring' || shape === 'cross' || shape === 'asterisk') {
      assert.equal(poly, null);
      continue;
    }
    assert.ok(poly && poly.length >= 4, shape);
    for (const [px, py] of poly) assert.ok(Math.hypot(px, py) <= 10.5, `${shape} leaves its radius`);
  }
  const d = sanitizeDeco({ decoShape: 'blob', decoSize: 9999, decoMode: 'switch', decoColor: '#ff0000' });
  assert.equal(d.decoShape, OP_DECO_DEFAULTS.decoShape);
  assert.equal(d.decoSize, 800, 'sizes go up to 800 %');
  assert.equal(d.decoColor, '#FF0000');
});

test('fill-in: "SHADOW" fills "SHA" first, then the whole word; smooth sweeps over the word', () => {
  const w = { text: 'SHADOW', start: 10, end: 11 };
  const ch = wordChunks('SHADOW');
  assert.equal(opFillAt(w, 10.1, 'syllable', ch).prefix, 'SHA');
  assert.equal(opFillAt(w, 10.6, 'syllable', ch).prefix, 'SHADOW');
  assert.equal(opFillAt(w, 11.5, 'syllable', ch).frac, 1);
  assert.equal(opFillAt({ text: 'SEE', start: 1, end: 2 }, 1.2, 'syllable', wordChunks('SEE')).frac, 1, 'one syllable fills at once');
  assert.ok(Math.abs(opFillAt(w, 10.25, 'smooth', ch).frac - 0.25) < 1e-9);
  assert.equal(opFillAt(w, 9, 'smooth', ch).frac, 0);
});

test('fill style v2: only the syllable being sung is filled ("SHA" then "DOW", sung parts go back to unfilled)', () => {
  const w = { text: 'SHADOW', start: 10, end: 11 };
  const ch = wordChunks('SHADOW');
  assert.deepEqual(ch.map((c) => c.text), ['SHA', 'SHADOW']);
  const at = (t: number) => opFillSpan(w, t, 'syllable', ch, 'v2');
  assert.deepEqual(at(9.9), { from: null, to: null, fromFrac: 0, toFrac: 0 }, 'nothing before it is sung');
  assert.deepEqual([at(10.1).from, at(10.1).to], ['', 'SHA'], 'first syllable');
  assert.deepEqual([at(10.7).from, at(10.7).to], ['SHA', 'SHADOW'], 'second syllable only: SHA is unfilled again');
  assert.equal(at(11).toFrac - at(11).fromFrac, 0, 'all unfilled once the word is sung');
  assert.equal(at(12).toFrac, 0);
  // smooth sweep has no syllables: v2 still steps by syllable
  assert.deepEqual([opFillSpan(w, 10.7, 'smooth', ch, 'v2').from, opFillSpan(w, 10.7, 'smooth', ch, 'v2').to], ['SHA', 'SHADOW']);
  // one-syllable word: filled while sung, unfilled after
  const see = { text: 'SEE', start: 1, end: 2 };
  assert.equal(opFillSpan(see, 1.5, 'syllable', wordChunks('SEE'), 'v2').toFrac, 1);
  assert.equal(opFillSpan(see, 2.5, 'syllable', wordChunks('SEE'), 'v2').toFrac, 0);
  // a long word: exactly one syllable span at a time, moving along the word with no gaps
  const ex = { text: 'EXTRAORDINARY', start: 0, end: 2.5 };
  const exCh = wordChunks('EXTRAORDINARY');
  assert.ok(exCh.length >= 4);
  const spans: string[] = [];
  for (let t = 0; t < 2.5; t += 0.01) {
    const sp = opFillSpan(ex, t, 'syllable', exCh, 'v2');
    const key = `${sp.from}|${sp.to}`;
    if (spans[spans.length - 1] !== key) spans.push(key);
  }
  assert.equal(spans.length, exCh.length, spans.join(' / '));
  spans.forEach((k, i) => assert.equal(k, `${i ? exCh[i - 1].text : ''}|${exCh[i].text}`));
  // v1 (default) is unchanged: cumulative from the start of the word
  const v1 = opFillSpan(w, 10.7, 'syllable', ch);
  assert.deepEqual([v1.from, v1.to], ['', 'SHADOW']);
  assert.deepEqual([opFillSpan(w, 10.25, 'smooth', ch, 'v1').from, opFillSpan(w, 10.25, 'smooth', ch, 'v1').toFrac], [null, 0.25]);
  assert.deepEqual(OP_FILL_STYLES, ['v1', 'v2']);
});

const LINES: LyricLine[] = [
  { id: 'a', start: 0, end: 1, text: 'one two', words: [{ text: 'one', start: 0, end: 0.4 }, { text: 'two', start: 0.5, end: 1 }] },
  { id: 'b', start: 2, end: 3, text: 'shadow', words: [{ text: 'shadow', start: 2, end: 3 }] },
  { id: 'c', start: 4, end: 5, text: 'see you', words: [{ text: 'see', start: 4, end: 4.4 }, { text: 'you', start: 4.5, end: 5 }] },
] as LyricLine[];

test('v2 decoration swap count: lines so far, or words so far across the song', () => {
  const s = ourplaylist2Settings({ ourplaylist2: {} });
  const plan = buildOp2Plan(LINES, s, 6);
  assert.equal(plan.lines[1].wordTimes[0].end, 3);
  assert.equal(op2WordCount(plan, 0.6), 2);
  assert.equal(op2WordCount(plan, 4.6), 5);
  assert.equal(op2DecoIndex(plan, 1.5, 'line'), 0, 'stays put in the gap');
  assert.equal(op2DecoIndex(plan, 2.1, 'line'), 1);
  assert.equal(ourDecoIndex(LINES, 2.1, 'line'), 1);
  assert.equal(ourDecoIndex(LINES, 4.6, 'word'), 4);
  assert.equal(ourDecoIndex(LINES, -1, 'word'), 0);
});
test('v2 corner swap (every step): swaps on every syllable and word-finisher step too', () => {
  // 2026-12-30: "when lyrics are doing syllables or word finishers the our playlist v2 symbols
  // should auto invert on those words like per- perfect it should invert my corner symbols"
  const s = ourplaylist2Settings({ ourplaylist2: {} });
  const fin = { mode: 'typing' as const, sym: '-', keepMark: true };
  const line = { id: 'p', start: 0, end: 2, text: 'so perfect', words: [{ text: 'so', start: 0, end: 0.4 }, { text: 'perfect', start: 0.5, end: 2 }] };
  const plan = buildOp2Plan([line] as LyricLine[], s, 3, fin);
  const parts = plan.lines[0].steps.map((x) => x.part);
  assert.deepEqual(parts, ['so-', 'per-', 'perfect-']);
  const [tSo, tPer, tPerfect] = plan.lines[0].steps.map((x) => x.t);
  // the corners flip on every step: so -> per- -> perfect-
  assert.equal(op2DecoIndex(plan, tSo + 0.001, 'word'), 0);
  assert.equal(op2DecoIndex(plan, tPer + 0.001, 'word'), 1);
  assert.equal(op2DecoIndex(plan, tPerfect + 0.001, 'word'), 2);
  const cornersAt = (t: number) => opDecoCorners(s.decoMode, s.decoPair, op2DecoIndex(plan, t, 'word'));
  assert.deepEqual(cornersAt(tSo + 0.001), ['tr', 'bl']);
  assert.deepEqual(cornersAt(tPer + 0.001), ['tl', 'br']);
  assert.deepEqual(cornersAt(tPerfect + 0.001), ['tr', 'bl']);
  // without the finisher "perfect" still comes in two syllable steps (per- -> perfect): both swap
  const plan2 = buildOp2Plan([line] as LyricLine[], s, 3);
  const st2 = plan2.lines[0].steps;
  assert.deepEqual(st2.map((x) => x.part), ['so', 'per', 'perfect']);
  assert.equal(op2StepCount(plan2, st2[1].t + 0.001), 2);
  assert.equal(op2DecoIndex(plan2, st2[1].t + 0.001, 'word'), 1);
  assert.equal(op2DecoIndex(plan2, st2[2].t + 0.001, 'word'), 2);
  // the swap count carries across lines (steps of earlier lines + steps so far on this one)
  const multi = buildOp2Plan(LINES, s, 6);
  assert.equal(op2StepCount(multi, 0.6), 2);
  assert.equal(op2StepCount(multi, 4.6), 6);
  assert.equal(op2DecoIndex(multi, 4.6, 'word'), 5);
  assert.equal(op2DecoIndex(multi, 2.1, 'line'), 1, 'every line mode is unchanged');
  assert.equal(op2WordCount(multi, 4.6), 5, 'word count is unchanged');
});

test('v2 defaults: clean letters, lower-case Coolvetica lines, Bebas Neue, fill-in, slow mirrored side symbols, gentle strobe off', () => {
  assert.equal(OP2_VERSION, 22);
  assert.equal(OP2_DEFAULTS.invertMode, 'smart', 'v15: every step inverts while sung, beats in the gaps');
  assert.equal(OP2_DEFAULTS.grunge, 0);
  assert.equal(OP2_DEFAULTS.lineCase, 'lower');
  assert.ok(OP2_DEFAULTS.symbolSpin <= 30 && OP2_DEFAULTS.decoSpin <= 10, 'slow spins by default');
  assert.equal(OP2_DEFAULTS.decoMirror, true);
  assert.equal(OP2_DEFAULTS.blackOn, false, 'v11: strobe off by default');
  assert.equal(OP2_DEFAULTS.blackRate, 2, 'strobe speed, flashes per second (max 3)');
  assert.equal(OP2_DEFAULTS.lineFont, 'coolvetica');
  assert.equal(OP2_DEFAULTS.bigFont, 'bebas-neue'); // 2026-12-31 the shared list's Bebas Neue id
  assert.equal(OP2_DEFAULTS.blackIntensity, 30);
  assert.equal(OP2_DEFAULTS.fillOn, true);
  assert.equal(OP2_DEFAULTS.decoOn, true);
  assert.ok(OP2_PALETTES.length >= 36);
  assert.ok(OP2_PALETTES.some((p) => p.id === 'ink-parchment'), 'the ink navy / parchment reference look is kept');
  assert.equal(new Set(OP2_PALETTES.map((p) => p.id)).size, OP2_PALETTES.length);
});

test('v2 saves from v1: the old worn print goes off, squeezes move to the relative scale, picks stay', () => {
  const m = migrateOp2({ v: 1, grunge: 100, lineSqueeze: 87, bigSqueeze: 52 });
  assert.equal(m.grunge, 0);
  assert.equal(m.lineSqueeze, 100);
  assert.equal(m.bigSqueeze, 100);
  assert.equal(migrateOp2({ v: 1, grunge: 150 }).grunge, 150, 'a raised texture is kept');
  const s = ourplaylist2Settings({ ourplaylist2: { v: 1, grunge: 100, bigSqueeze: 104 } as never });
  assert.equal(s.grunge, 0);
  assert.equal(s.bigSqueeze, 200);
  const cur = ourplaylist2Settings({ ourplaylist2: { v: 3, grunge: 100, bigSqueeze: 52, fillMode: 'smooth', decoMode: 'stay' } as never });
  assert.equal(cur.grunge, 100, 'v3 saves are not migrated again');
  assert.equal(cur.bigSqueeze, 52);
  assert.equal(cur.fillMode, 'smooth');
  assert.equal(cur.decoMode, 'stay');
});

test('v1: Coolvetica capitals, the reference big word, decorations and colour presets; v3 saves keep their picks', () => {
  assert.equal(OURPLAYLIST_DEFAULTS.textCase, 'upper');
  assert.equal(OURPLAYLIST_DEFAULTS.flashFollowsCase, false);
  assert.equal(OURPLAYLIST_DEFAULTS.lineFont, 'coolvetica');
  assert.equal(OURPLAYLIST_DEFAULTS.bigFont, 'arial-narrow');
  assert.equal(OURPLAYLIST_DEFAULTS.decoOn, true);
  assert.ok(OUR_COLOUR_PRESETS.length >= 8 && OUR_COLOUR_PRESETS[0].textColor === '#FFFFFF');
  const s = ourplaylistSettings({ ourplaylist: { v: 3, invert: 100, letterWidth: 71, bigFont: 'bebas', smallCaps: false } as never });
  assert.equal(s.invert, 100, 'a v3 save is not run through the v2 -> v3 default swap again');
  assert.equal(s.letterWidth, 71);
  assert.equal(s.bigFont, 'bebas-neue');
  assert.equal(s.textCase, 'lower', 'v3 with CAPITALS off kept the (missing) shared case -> lower');
  assert.equal(s.flashFollowsCase, true);
  assert.equal(s.v, OURPLAYLIST_VERSION);
});

test('v2 saves -> v3: lower case lines, untouched fast spins slowed, mirrored side symbols; own picks kept', () => {
  const m = ourplaylist2Settings({ ourplaylist2: { v: 2, smallCaps: true, symbolSpin: 73, decoSpin: 30, grunge: 100 } as never });
  assert.equal(m.lineCase, 'lower');
  assert.equal(m.symbolSpin, OP2_DEFAULTS.symbolSpin);
  assert.equal(m.decoSpin, OP2_DEFAULTS.decoSpin);
  assert.equal(m.decoMirror, true);
  assert.equal(m.grunge, 100, 'v2 picks are not run through the v1 -> v2 step again');
  const own = ourplaylist2Settings({ ourplaylist2: { v: 2, symbolSpin: -40, decoSpin: 5 } as never });
  assert.equal(own.symbolSpin, -40);
  assert.equal(own.decoSpin, 5);
  assert.ok(!('smallCaps' in migrateOp2({ v: 2, smallCaps: false })));
});

test('side symbols: sides / top / bottom pairs; mirror pair turns left one right and right one left', () => {
  assert.deepEqual(opDecoCorners('switch', 'sides', 1), ['ml', 'mr']);
  assert.deepEqual(opDecoCorners('stay', 'top', 3), ['tl', 'tr']);
  assert.deepEqual(opDecoCorners('switch', 'top', 1), ['bl', 'br']);
  assert.deepEqual(opDecoCentre('ml', 1280, 720, 720, 10), [72, 360]);
  // 800 %: the symbol is pushed in so it stays fully inside the frame, never past the middle
  const r = 0.055 * 720 * 8;
  const [x, y] = opDecoCentre('tl', 1280, 720, 720, 9, r);
  assert.ok(x - r >= 0 && y - r >= 0 && x <= 640 && y <= 360);
  const L = opDecoSpin('tl', 1, 10, true);
  const R = opDecoSpin('br', 1, 10, true);
  assert.ok(L.screenAngle > 0 && R.screenAngle < 0, 'left turns right (clockwise), right turns left');
  assert.equal(L.flipX, false);
  assert.equal(R.flipX, true, 'the right one is the mirror image');
  assert.equal(opDecoSpin('tl', 5, 0, true).screenAngle, 0, '0 = stopped');
  assert.equal(opDecoSpin('tr', 1, 10, false).screenAngle, -opDecoSpin('tl', 1, 10, false).screenAngle);
});

test('symbol set: a curated 20+ set incl. the original 8, all drawable at every weight, valid ids only', () => {
  assert.ok(OP_SYMBOLS.length >= 20, `${OP_SYMBOLS.length} symbols`);
  assert.equal(new Set(OP_SYMBOLS.map((x) => x.id)).size, OP_SYMBOLS.length);
  for (const [id] of OP_DECO_SHAPES) assert.ok(OP_SYMBOLS.some((x) => x.id === id), id);
  // trace every symbol with a recording fake context: each paints something and stays near its radius
  for (const sym of OP_SYMBOLS) for (const wt of [0, 0.35, 1]) {
    const pts: Array<[number, number]> = [];
    let painted = 0;
    // current transform [a, b, c, d, e, f] with a save / restore stack
    let m = [1, 0, 0, 1, 0, 0];
    const stack: number[][] = [];
    const rec = (x: number, y: number) => pts.push([m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
    const fake = new Proxy({} as Record<string, unknown>, {
      get(_t, k) {
        if (k === 'save') return () => stack.push([...m]);
        if (k === 'restore') return () => (m = stack.pop() ?? m);
        if (k === 'translate') return (x: number, y: number) => (m = [m[0], m[1], m[2], m[3], m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
        if (k === 'rotate')
          return (a: number) => {
            const c = Math.cos(a);
            const sn = Math.sin(a);
            m = [m[0] * c + m[2] * sn, m[1] * c + m[3] * sn, -m[0] * sn + m[2] * c, -m[1] * sn + m[3] * c, m[4], m[5]];
          };
        if (k === 'moveTo' || k === 'lineTo') return rec;
        if (k === 'quadraticCurveTo') return (_a: number, _b: number, x: number, y: number) => rec(x, y);
        if (k === 'bezierCurveTo') return (_a: number, _b: number, _c: number, _d: number, x: number, y: number) => rec(x, y);
        if (k === 'arc')
          return (x: number, y: number, rr: number, a0: number, a1: number, ccw?: boolean) => {
            // sample the swept arc itself (a partial arc only reaches where it is drawn)
            let sweep = a1 - a0;
            if (!ccw && sweep < 0) sweep += Math.PI * 2;
            if (ccw && sweep > 0) sweep -= Math.PI * 2;
            for (let i = 0; i <= 24; i++) rec(x + Math.cos(a0 + (sweep * i) / 24) * rr, y + Math.sin(a0 + (sweep * i) / 24) * rr);
          };
        if (k === 'ellipse') return (x: number, y: number, rx: number) => (rec(x + rx, y), rec(x - rx, y));
        if (k === 'rect') return (x: number, y: number, w: number, h: number) => (rec(x, y), rec(x + w, y + h));
        return () => undefined;
      },
    });
    const paint = { area: () => painted++, line: () => painted++ };
    assert.equal(traceOpSymbol(fake as never, sym.id, 10, paint, 7, wt), true, sym.id);
    assert.ok(painted > 0, `${sym.id} paints`);
    for (const [px, py] of pts) assert.ok(Math.hypot(px, py) <= 13, `${sym.id} stays near its radius (${px.toFixed(1)}, ${py.toFixed(1)})`);
  }
  assert.equal(sanitizeSymbol('nope', 'star-n'), 'star-n');
  assert.equal(sanitizeSymbol('moon', 'star-n'), 'moon');
  assert.equal(sanitizeDeco({ decoShape: 'butterfly' }).decoShape, 'flower', 'removed symbol -> closest kept one');
});

test('v2 word gaps: natural spacing (the font space kept to 0.2 - 0.3 em), never spread like justified text', () => {
  assert.equal(OP2_DEFAULTS.wordSpace, 100);
  const px = 100;
  assert.equal(op2WordGap(25, px, 100), 25, 'a normal space is used as is');
  assert.equal(op2WordGap(90, px, 100), 30, 'a near-em space (odd face / fallback) is clamped');
  assert.equal(op2WordGap(5, px, 100), 20, 'a hairline space is widened');
  assert.equal(op2WordGap(NaN, px, 100), 25);
  assert.equal(op2WordGap(25, px, 200), 50, 'the Word spacing slider still scales it');
  assert.ok(OP2_LINE_MAX_W < 0.9, 'normal lines keep a margin each side');
  // untouched old default migrates, a changed one stays
  assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 3, wordSpace: 130 } as never }).wordSpace, 100);
  assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 3, wordSpace: 180 } as never }).wordSpace, 180);
  assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 4, wordSpace: 130 } as never }).wordSpace, 130);
});

test('v2 bottom symbol: visible at 100 % in every aspect ratio, 800 % still fits the frame', () => {
  for (const [W, H] of [[1280, 720], [960, 720], [720, 1280], [1080, 1080]]) {
    const u = op2Unit(W, H);
    const r = op2StarRadius(W, H, 100);
    assert.ok(r >= 0.04 * u, `${W}x${H}: base radius ${r} is clearly visible`);
    assert.ok(r / Math.min(W, H) >= 0.035, `${W}x${H}: not a speck`);
    const big = op2StarRadius(W, H, 800);
    assert.ok(big > r * 5, `${W}x${H}: the slider scales it`);
    assert.ok(big <= Math.min(W, H) * 0.45 + 1e-9, `${W}x${H}: 800 % fits`);
  }
  assert.ok(OP2_STAR_R >= 0.04);
});

test('corner symbols 2026-12-22: anchored in their corners on every aspect, never on the lyric text', () => {
  const frames: Array<[number, number]> = [[1920, 1080], [1440, 1080], [1080, 1920], [1080, 1080]];
  for (const [W, H] of frames) {
    const u = Math.max(1, Math.min(H, W * 0.75));
    // a wide big word in the middle of the frame (the reported case: huge symbols over "just find a vice")
    const text = { x0: W * 0.2, x1: W * 0.8, y0: H * 0.42, y1: H * 0.56 };
    for (const corner of ['tl', 'tr', 'bl', 'br'] as const) {
      const at = opDecoPlace(corner, W, H, u, 9, 0.055 * u * 8, text);
      const reach = at.r * 1.12;
      // fully inside the frame and inside its own quarter
      assert.ok(at.x - reach >= 0 && at.x + reach <= W && at.y - reach >= 0 && at.y + reach <= H, `${W}x${H} ${corner} inside`);
      assert.ok(corner.endsWith('l') ? at.x + reach <= W / 2 + 1e-6 : at.x - reach >= W / 2 - 1e-6, `${W}x${H} ${corner} own half (x)`);
      assert.ok(corner.startsWith('t') ? at.y + reach <= H / 2 + 1e-6 : at.y - reach >= H / 2 - 1e-6, `${W}x${H} ${corner} own half (y)`);
      // clear of the text box
      const nx = Math.max(text.x0, Math.min(at.x, text.x1));
      const ny = Math.max(text.y0, Math.min(at.y, text.y1));
      assert.ok(Math.hypot(at.x - nx, at.y - ny) >= reach, `${W}x${H} ${corner} clear of the text`);
      // still a real symbol, and in the corner region (not sliding to the middle)
      assert.ok(at.r > 0.012 * Math.min(W, H) - 1e-6);
      assert.ok(corner.endsWith('l') ? at.x < W / 4 : at.x > (3 * W) / 4, `${W}x${H} ${corner} near its corner`);
    }
  }
  // small sizes keep the old spot exactly; big ones with room keep their size
  const small = opDecoPlace('tl', 1280, 720, 720, 9, 0.055 * 720, { x0: 400, x1: 880, y0: 320, y1: 400 });
  assert.deepEqual([small.x, small.y, small.r], [...opDecoCentre('tl', 1280, 720, 720, 9), 0.055 * 720]);
  const roomy = opDecoPlace('br', 1280, 720, 720, 9, 0.055 * 720 * 2, { x0: 600, x1: 680, y0: 340, y1: 380 });
  assert.equal(roomy.r, 0.055 * 720 * 2);
});

test('corner bleed 2026-12-22: the symbol centre is the frame corner (half cropped), on every aspect, never on the text', () => {
  const frames: Array<[number, number]> = [[1280, 720], [960, 720], [720, 1280], [720, 720]];
  for (const [W, H] of frames) {
    const short = Math.min(W, H);
    const text = { x0: W * 0.15, x1: W * 0.85, y0: H * 0.4, y1: H * 0.6 };
    const r = opDecoRadius({ decoPlacement: 'bleed', decoSize: 100 }, W, H, 720);
    assert.ok(Math.abs(r - OP_DECO_BLEED_R * short) < 1e-9, 'sized from the short side');
    for (const corner of ['tl', 'tr', 'bl', 'br'] as const) {
      const at = opDecoPlaceFor({ decoPlacement: 'bleed', decoInset: 9 }, corner, W, H, 720, r, text);
      assert.deepEqual([at.x, at.y], [corner.endsWith('l') ? 0 : W, corner.startsWith('t') ? 0 : H], `${W}x${H} ${corner} on the corner`);
      assert.ok(Math.abs(at.r - r) < 1e-9, `${W}x${H} ${corner} keeps its size when the text is clear`);
      const reach = at.r * OP_DECO_REACH;
      const nx = Math.max(text.x0, Math.min(at.x, text.x1));
      const ny = Math.max(text.y0, Math.min(at.y, text.y1));
      assert.ok(Math.hypot(at.x - nx, at.y - ny) >= reach, `${W}x${H} ${corner} clear of the text`);
    }
    // sides: centre on the left / right edge, half the symbol shows
    assert.deepEqual(opDecoBleedCentre('ml', W, H), [0, H / 2]);
    assert.deepEqual(opDecoBleedCentre('mr', W, H), [W, H / 2]);
  }
  // huge sizes stop well short of the middle
  const big = opDecoBleedPlace('br', 1280, 720, 10_000);
  assert.ok(big.r * OP_DECO_REACH <= OP_DECO_BLEED_MAX_REACH * 720 + 1e-6);
  // a text box reaching into the corner shrinks the symbol, and hides it rather than draw over the words
  const near = opDecoBleedPlace('tl', 1280, 720, 100, { x0: 60, y0: 60, x1: 600, y1: 300 });
  assert.ok(near.r < 100 && near.r > 0);
  const onTop = opDecoBleedPlace('tl', 1280, 720, 100, { x0: 0, y0: 0, x1: 600, y1: 300 });
  assert.equal(onTop.r, 0);
  // placement is saved and sanitized; v1 keeps the inset look (v2 defaults to peek since v6)
  assert.equal(sanitizeDeco({}).decoPlacement, 'inset');
  assert.equal(sanitizeDeco({ decoPlacement: 'bleed' }).decoPlacement, 'bleed');
  assert.equal(sanitizeDeco({ decoPlacement: 'nope' }).decoPlacement, 'inset');
  // inset mode is the old placement exactly
  const inset = opDecoPlaceFor({ decoPlacement: 'inset', decoInset: 9 }, 'tl', 1280, 720, 720, 40, null);
  assert.deepEqual(inset, opDecoPlace('tl', 1280, 720, 720, 9, 40, null));
});

test('peek 2026-12-22 (the reference video): big bursts with the centre just inside the corner, mostly in view, on every aspect, never on the text', () => {
  const frames: Array<[number, number]> = [[1280, 720], [960, 720], [720, 1280], [720, 720]];
  for (const [W, H] of frames) {
    const short = Math.min(W, H);
    // the reference's small centred line
    const text = { x0: W * 0.38, x1: W * 0.62, y0: H * 0.45, y1: H * 0.55 };
    const r = opDecoRadius({ decoPlacement: 'peek', decoSize: 100 }, W, H, 720);
    assert.ok(Math.abs(r - OP_DECO_PEEK_R * short) < 1e-9, 'sized from the short side');
    assert.ok(r > 2 * OP_DECO_BLEED_R * short, 'much bigger than the bleed default');
    for (const corner of ['tl', 'tr', 'bl', 'br'] as const) {
      const at = opDecoPlaceFor({ decoPlacement: 'peek', decoInset: 9, decoPeek: OP_DECO_PEEK_INSET_DEFAULT }, corner, W, H, 720, r, text);
      const d = (OP_DECO_PEEK_INSET_DEFAULT / 100) * short;
      // in the very corner: the same distance in from both edges, a share of its reach (~50 % shows)
      const inset = Math.max(d, at.r * OP_DECO_REACH * OP_DECO_PEEK_SHOW_IN);
      assert.ok(Math.abs((corner.endsWith('l') ? at.x : W - at.x) - inset) < 1e-6, `${W}x${H} ${corner} x inset`);
      assert.ok(Math.abs((corner.startsWith('t') ? at.y : H - at.y) - inset) < 1e-6, `${W}x${H} ${corner} y inset`);
      assert.ok(d > 0 && d < 0.1 * short, 'just inside');
      assert.ok(at.r > 0.5 * r, `${W}x${H} ${corner} stays big when the text is clear`);
      // its spikes still run off the frame (top / bottom), never past the middle of the short side
      assert.ok(at.r > d * 3, 'spikes cross the edge');
      assert.ok(inset + at.r * OP_DECO_REACH <= short / 2 + 1e-6, 'never past the middle');
      // clear of the text
      const nx = Math.max(text.x0, Math.min(at.x, text.x1));
      const ny = Math.max(text.y0, Math.min(at.y, text.y1));
      assert.ok(Math.hypot(at.x - nx, at.y - ny) >= at.r * OP_DECO_REACH, `${W}x${H} ${corner} clear of the text`);
    }
    // a sampled share of the burst's disc inside the frame: far more than bleed's quarter
    const at = opDecoPeekPlace('tr', W, H, OP_DECO_PEEK_INSET_DEFAULT, r);
    let inside = 0;
    let all = 0;
    for (let i = -40; i <= 40; i++)
      for (let j = -40; j <= 40; j++) {
        const R = at.r * OP_DECO_REACH; // the shape's full reach
        const x = (i / 40) * R;
        const y = (j / 40) * R;
        if (x * x + y * y > R * R) continue;
        all++;
        if (at.x + x >= 0 && at.x + x <= W && at.y + y >= 0 && at.y + y <= H) inside++;
      }
    // the user: "make it 50 % showing" (in the very corner)
    assert.ok(inside / all > 0.46 && inside / all < 0.54, `${W}x${H} visible share ${(inside / all).toFixed(2)}`);
    // sides: just inside the left / right edge, at mid height
    assert.deepEqual(opDecoPeekCentre('ml', W, H, 5), [0.05 * short, H / 2]);
    assert.deepEqual(opDecoPeekCentre('mr', W, H, 5), [W - 0.05 * short, H / 2]);
  }
  // the inset is configurable (0 = on the corner like bleed)
  assert.deepEqual(opDecoPeekCentre('br', 1280, 720, 0), [1280, 720]);
  assert.deepEqual(opDecoPeekCentre('tl', 1280, 720, 10), [72, 72]);
  // a text box reaching towards the corner shrinks it; one over the corner hides it
  const near = opDecoPeekPlace('tl', 1280, 720, 4.5, 245, { x0: 150, y0: 120, x1: 1130, y1: 600 });
  assert.ok(near.r < 245 && near.r > 0, `shrinks (${near.r})`);
  assert.equal(opDecoPeekPlace('tl', 1280, 720, 4.5, 245, { x0: 0, y0: 0, x1: 600, y1: 300 }).r, 0);
  // huge sizes stop short of the middle
  const big = opDecoPeekPlace('br', 1280, 720, 4.5, 10_000);
  assert.ok(big.r * OP_DECO_REACH <= 360 - 0.045 * 720 + 1e-6);
  // sanitized: v1 keeps inset; peek and its inset are kept and clamped
  assert.equal(sanitizeDeco({ decoPlacement: 'peek' }).decoPlacement, 'peek');
  assert.equal(sanitizeDeco({}).decoPeek, OP_DECO_PEEK_INSET_DEFAULT);
  assert.equal(sanitizeDeco({ decoPeek: 99 }).decoPeek, 20);
  assert.equal(sanitizeDeco({ decoPeek: -3 }).decoPeek, 0);
  // bleed is unchanged
  const bleed = opDecoPlaceFor({ decoPlacement: 'bleed', decoInset: 9, decoPeek: 4.5 }, 'tl', 1280, 720, 720, 50, null);
  assert.deepEqual(bleed, opDecoBleedPlace('tl', 1280, 720, 50, null));
});

test('spiky burst: even rays alternating long / short, longest = r, the Thickness slider slims the rays', () => {
  assert.ok(OP_SYMBOLS.some((x) => x.id === 'spike-burst'));
  assert.equal(sanitizeSymbol('spike-burst', 'sparkle'), 'spike-burst');
  assert.equal(Math.max(...SPIKE_BURST_LENGTHS), 1);
  const trace = (wt: number) => {
    const pts: Array<[number, number]> = [];
    let areas = 0;
    const fake = new Proxy({} as Record<string, unknown>, {
      get(_t, k) {
        if (k === 'moveTo' || k === 'lineTo') return (x: number, y: number) => pts.push([x, y]);
        return () => undefined;
      },
    });
    assert.equal(traceOpSymbol(fake as never, 'spike-burst', 100, { area: () => areas++, line: () => undefined }, 7, wt), true);
    assert.equal(areas, 1, 'one closed contour');
    return pts.map(([x, y]) => Math.hypot(x, y));
  };
  const thin = trace(0);
  const thick = trace(1);
  assert.equal(thin.length, SPIKE_BURST_RAYS * 2);
  assert.ok(Math.abs(Math.max(...thin) - 100) < 1e-6);
  assert.ok(Math.max(...thin.filter((q) => q < 40)) < Math.min(...thick.filter((q) => q < 40)), 'thinner rays at 0 %');
});

test('symbol rebuild: removed symbols map to the closest kept one, keeping every other setting (v1 + v2, corners + bottom)', () => {
  const kept = new Set(OP_SYMBOLS.map((x) => x.id));
  for (const [old, a] of Object.entries(OP_SYMBOL_ALIASES)) {
    assert.ok(!kept.has(old), `${old} is removed`);
    assert.ok(kept.has(a.to), `${old} -> ${a.to} is kept`);
    assert.equal(sanitizeSymbol(old, 'star-n'), a.to);
  }
  for (const id of ['sparkle-dots', 'moon-star', 'note', 'notes', 'eye', 'atom', 'planet', 'yinyang', 'spiral', 'maltese', 'shuriken', 'pinwheel', 'gem', 'crown', 'flame', 'smiley', 'triangle-eye', 'daisy', 'clover', 'butterfly', 'hearts', 'peace']) {
    assert.ok(OP_SYMBOL_ALIASES[id], `${id} has a mapping`);
  }
  const d = sanitizeDeco({ decoShape: 'moon-star', decoSize: 240, decoSpin: -12, decoPair: 'all', decoColorMode: 'custom', decoColor: '#ff0000' });
  assert.equal(d.decoShape, 'moon');
  assert.equal(d.decoSize, 240);
  assert.equal(d.decoSpin, -12);
  assert.equal(d.decoPair, 'all');
  assert.equal(d.decoColor, '#FF0000');
  assert.equal(d.decoFill, 'fill');
  // the old outline shapes open as their kept shape in outline mode, unless a mode was saved
  assert.deepEqual([sanitizeDeco({ decoShape: 'star-outline' }).decoShape, sanitizeDeco({ decoShape: 'star-outline' }).decoFill], ['star-n', 'outline']);
  assert.equal(sanitizeDeco({ decoShape: 'heart-open', decoFill: 'both' }).decoFill, 'both');
  const s = ourplaylist2Settings({ ourplaylist2: { v: 8, symbolShape: 'heart-open', symbolSize: 180, symbolSpin: -40, decoShape: 'shuriken', decoSize: 150 } } as never);
  assert.equal(s.symbolShape, 'heart');
  assert.equal(s.symbolFill, 'outline');
  assert.equal(s.symbolSize, 180);
  assert.equal(s.symbolSpin, -40);
  assert.equal(s.decoShape, 'compass');
  assert.equal(s.decoSize, 150);
  assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 8, symbolShape: 'crown' } } as never).symbolShape, 'star');
  assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 8, symbolShape: 'nope' } } as never).symbolShape, 'star-n', 'unknown -> default');
});

test('symbol look settings: thickness to a hairline, paint modes, opacity, rotation, nudges, glow; sanitised and saved per style', () => {
  assert.ok(opSymbolPen(0) < 0.01, 'hairline pen at 0 %');
  assert.ok(opSymbolPen(1) > 0.2 && opSymbolPen(0.5) > opSymbolPen(0.2));
  const d = sanitizeDeco({});
  assert.equal(d.decoWeight, 30);
  assert.equal(d.decoFill, 'fill');
  assert.equal(d.decoOpacity, 100);
  const c = sanitizeDeco({ decoWeight: -5, decoFill: 'bogus', decoOpacity: 0, decoRotate: 999, decoOffsetX: 99, decoOffsetY: -99, decoGlow: 300, decoPoints: 40 });
  assert.equal(c.decoWeight, 0);
  assert.equal(c.decoFill, 'fill');
  assert.equal(c.decoOpacity, 5);
  assert.equal(c.decoRotate, 180);
  assert.equal(c.decoOffsetX, 25);
  assert.equal(c.decoOffsetY, -25);
  assert.equal(c.decoGlow, 100);
  assert.equal(c.decoPoints, 12);
  // bottom symbol: noticeably thinner by default, own colour / opacity / rotation / sideways / glow
  assert.ok(OP2_DEFAULTS.symbolWeight <= 30);
  const s = ourplaylist2Settings({ ourplaylist2: { v: OP2_VERSION, symbolWeight: 0, symbolFill: 'outline', symbolColorMode: 'custom', symbolColor: '#00ff00', symbolOpacity: 50, symbolRotate: 45, symbolOffsetX: 10, symbolGlow: 20 } } as never);
  assert.deepEqual(
    [s.symbolWeight, s.symbolFill, s.symbolColorMode, s.symbolColor, s.symbolOpacity, s.symbolRotate, s.symbolOffsetX, s.symbolGlow],
    [0, 'outline', 'custom', '#00FF00', 50, 45, 10, 20]
  );
  // a nudge moves each corner toward the middle
  const [tlx, tly] = opDecoNudge('tl', 10, 10, 1000, 500);
  const [brx, bry] = opDecoNudge('br', 10, 10, 1000, 500);
  assert.deepEqual([tlx, tly, brx, bry], [50, 50, -50, -50]);
});

test('v2 v12 no glow: saves from before have the symbol / corner glow turned off, new ones keep what is picked', () => {
  assert.equal(OP2_DEFAULTS.symbolGlow, 0);
  assert.equal(OP2_DEFAULTS.decoGlow, 0);
  for (const v of [1, 5, 10, 11]) {
    const s = ourplaylist2Settings({ ourplaylist2: { v, decoGlow: 70, symbolGlow: 60, symbolOpacity: 50 } } as never);
    assert.deepEqual([s.decoGlow, s.symbolGlow, s.symbolOpacity], [0, 0, 50], `v${v}`);
    const m = migrateOp2({ v, decoGlow: 70, symbolGlow: 60 });
    assert.deepEqual([m.decoGlow, m.symbolGlow, m.v], [0, 0, OP2_VERSION]);
  }
  // after the migration (or a new save) a glow the user turns back up stays
  const kept = ourplaylist2Settings({ ourplaylist2: { v: OP2_VERSION, decoGlow: 40, symbolGlow: 30 } } as never);
  assert.deepEqual([kept.decoGlow, kept.symbolGlow], [40, 30]);
  // no save at all: off
  const fresh = ourplaylist2Settings({} as never);
  assert.deepEqual([fresh.decoGlow, fresh.symbolGlow], [0, 0]);
});

test('v2 v6 corners: defaults match the reference (peek, spiky burst, top-right + bottom-left), untouched saves move, picks stay', () => {
  assert.equal(OP2_DEFAULTS.decoPlacement, 'peek');
  assert.equal(OP2_DEFAULTS.decoShape, 'spike-burst');
  assert.equal(OP2_DEFAULTS.decoPair, 'trbl');
  assert.equal(OP2_DEFAULTS.decoPeek, OP_DECO_PEEK_INSET_DEFAULT);
  assert.ok(OP2_DEFAULTS.decoSpin > 0 && OP2_DEFAULTS.decoSpin <= 10, 'still spins slowly');
  // the first line shows top-right + bottom-left like the reference
  assert.deepEqual(opDecoCorners(OP2_DEFAULTS.decoMode, OP2_DEFAULTS.decoPair, 0), ['tr', 'bl']);
  // a v5 save with the old defaults takes the new look
  const old = ourplaylist2Settings({ ourplaylist2: { v: 5, decoPlacement: 'bleed', decoShape: 'sparkle', decoPair: 'tlbr' } } as never);
  assert.equal(old.decoPlacement, 'peek');
  assert.equal(old.decoShape, 'spike-burst');
  assert.equal(old.decoPair, 'trbl');
  const missing = ourplaylist2Settings({ ourplaylist2: { v: 5 } } as never);
  assert.equal(missing.decoPlacement, 'peek');
  // what the user picked is kept
  const picked = migrateOp2({ v: 5, decoPlacement: 'inset', decoShape: 'heart', decoPair: 'all' });
  assert.deepEqual([picked.decoPlacement, picked.decoShape, picked.decoPair], ['inset', 'heart', 'all']);
  // Corner bleed and Inside stay available
  assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 6, decoPlacement: 'bleed' } } as never).decoPlacement, 'bleed');
  assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 6, decoPlacement: 'inset' } } as never).decoPlacement, 'inset');
});
