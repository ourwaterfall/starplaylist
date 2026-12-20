import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, RiriOrnament, RiriPlayerStyle, RiriSettings } from '../types/studio';
import { ANIMATION_STYLES } from '../data/presets';
import {
  RIRI_CASE_DESIGNS,
  RIRI_DEFAULTS,
  RIRI_DISC,
  RIRI_PLAYER_IDS,
  RIRI_TEXT,
  RIRI_TEXT_GAP,
  isRiriCaseDesign,
  ririArtBounds,
  ririCaseAccent,
  ririFitBlock,
  ririPlayerWatermarkAnchor,
  ririSettings,
  ririTextZone,
} from './ririStyle';
import { renderRiriFrame } from './ririRenderer';

const ORNAMENTS: RiriOrnament[] = ['ornate', 'sleigh', 'crown', 'none'];

test('case designs: 6-10 distinct designs, each around the shared disc and inside the frame', () => {
  assert.ok(RIRI_CASE_DESIGNS.length >= 6 && RIRI_CASE_DESIGNS.length <= 10);
  assert.equal(new Set(RIRI_CASE_DESIGNS.map((d) => d.id)).size, RIRI_CASE_DESIGNS.length);
  assert.equal(new Set(RIRI_CASE_DESIGNS.map((d) => d.label)).size, RIRI_CASE_DESIGNS.length);
  for (const d of RIRI_CASE_DESIGNS) {
    const b = d.bounds;
    assert.match(d.accent, /^#[0-9A-F]{6}$/);
    // the disc sits inside every case, and the case stays inside the 1920x1080 design frame
    assert.ok(b.x <= RIRI_DISC.cx - RIRI_DISC.r && b.x + b.w >= RIRI_DISC.cx + RIRI_DISC.r, d.id);
    assert.ok(b.y <= RIRI_DISC.cy - RIRI_DISC.r && b.y + b.h >= RIRI_DISC.cy + RIRI_DISC.r, d.id);
    assert.ok(b.x > RIRI_TEXT.left + 500 && b.x + b.w < 1920 && b.y > 0 && b.y + b.h < 1080, d.id);
  }
});

test('settings: every case design is a valid player; case colour is a #RRGGBB or the design default', () => {
  for (const id of RIRI_PLAYER_IDS) assert.equal(ririSettings({ riri: { player: id } }).player, id);
  assert.equal(ririSettings({ riri: { player: 'nope' as never } }).player, RIRI_DEFAULTS.player);
  assert.equal(RIRI_DEFAULTS.caseColor, '');
  assert.equal(ririSettings({ riri: { caseColor: '#3fa9ff' } }).caseColor, '#3FA9FF');
  assert.equal(ririSettings({ riri: { caseColor: 'blue' } }).caseColor, '');
  assert.equal(ririSettings({ riri: {} }).caseColor, '');
  // older saves (no caseColor, discman / jewel) keep working
  assert.equal(ririSettings({ riri: { player: 'jewel' } }).player, 'jewel');
  assert.ok(!isRiriCaseDesign('jewel') && !isRiriCaseDesign('discman') && isRiriCaseDesign('holo'));
  assert.equal(ririCaseAccent({ player: 'hud', caseColor: '' }), '#3FA9FF');
  assert.equal(ririCaseAccent({ player: 'hud', caseColor: '#ff0000' }), '#FF0000');
});

const settingsFor = (player: RiriPlayerStyle, ornament: RiriOrnament, extra: Partial<RiriSettings> = {}) =>
  ririSettings({ riri: { player, ornament, ...extra } });

const overlaps = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }, gap = 0) =>
  a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

test('lyrics zone: always clear of the CD art by the gap (landscape and stacked, every player + ornament)', () => {
  for (const player of RIRI_PLAYER_IDS) {
    for (const ornament of ORNAMENTS) {
      const s = settingsFor(player, ornament);
      const art = ririArtBounds(s);
      const land = ririTextZone(s, false, true);
      assert.ok(land.x + land.w <= art.x - RIRI_TEXT_GAP + 1e-6, `${player}/${ornament} landscape`);
      assert.ok(land.w >= 240);
      const port = ririTextZone(s, true, true);
      assert.ok(port.y >= art.y + art.h + RIRI_TEXT_GAP - 1e-6, `${player}/${ornament} stacked`);
      assert.ok(!overlaps(port, art, RIRI_TEXT_GAP - 1));
    }
  }
  // a vertical watermark between the lyrics and the CD takes its column out of the zone
  const s = settingsFor('jewel', 'none', { wmSide: 'left', wmOrient: 'vertical', wmPlace: 'player' });
  assert.ok(ririTextZone(s, false, true).w < ririTextZone(s, false, false).w);
});

test('lyrics fit: blocks too wide or too tall shrink, then shift, and always end inside the zone', () => {
  const zone = { x: 242, y: 70, w: 600, h: 940 };
  const em = 160;
  const pitch = 178;
  for (const widest of [200, 600, 900, 1800]) {
    for (const rows of [1, 2, 3]) {
      for (const emK of [0.6, 1, 1.6, 2.4]) {
        const f = ririFitBlock(zone, widest * emK, rows, em * emK, pitch * emK, 622);
        assert.ok(f.scale > 0 && f.scale <= 1);
        assert.ok(widest * emK * f.scale <= zone.w + 1e-6, `width ${widest} ${rows} ${emK}`);
        const half = ((rows - 1) * pitch * emK * f.scale) / 2;
        const top = 622 + f.dy - half - 0.76 * em * emK * f.scale;
        const bottom = 622 + f.dy + half + 0.26 * em * emK * f.scale;
        assert.ok(top >= zone.y - 1e-6 && bottom <= zone.y + zone.h + 1e-6, `height ${rows} ${emK}`);
      }
    }
  }
  // a block that already fits is left alone
  assert.deepEqual(ririFitBlock(zone, 400, 2, em, pitch, 622), { scale: 1, dy: 0 });
});

test('beside-the-player watermark moves out past wider case designs', () => {
  for (const d of RIRI_CASE_DESIGNS) {
    const a = ririPlayerWatermarkAnchor('right', 'vertical', d.bounds);
    assert.ok(a.x >= d.bounds.x + d.bounds.w + 40, d.id);
    const l = ririPlayerWatermarkAnchor('left', 'vertical', d.bounds);
    assert.ok(l.x <= d.bounds.x - 40, d.id);
  }
  // the reference spot is unchanged for the original player
  assert.equal(ririPlayerWatermarkAnchor('right', 'vertical', ririArtBounds(settingsFor('discman', 'none'))).x, 1695);
});

// ---- Renderer: no glow on the typed lyrics ------------------------------------------------------

/** Minimal 2D context that records text draws (Node has no canvas; the art layers are skipped). */
function recordingCtx() {
  const calls: Array<{ op: string; text: string; shadowBlur: number; matrix: number[] }> = [];
  let m = [1, 0, 0, 1, 0, 0];
  const stack: Array<{ m: number[]; shadowBlur: number }> = [];
  const state: Record<string, unknown> = { shadowBlur: 0, font: '10px sans-serif', globalAlpha: 1 };
  const mul = (a: number[], b: number[]) => [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
  const grad = { addColorStop() {} };
  const api: Record<string, unknown> = {
    save: () => stack.push({ m: [...m], shadowBlur: state.shadowBlur as number }),
    restore: () => {
      const s = stack.pop();
      if (s) {
        m = s.m;
        state.shadowBlur = s.shadowBlur;
      }
    },
    setTransform: (a: number, b: number, c: number, d: number, e: number, f: number) => (m = [a, b, c, d, e, f]),
    translate: (x: number, y: number) => (m = mul(m, [1, 0, 0, 1, x, y])),
    scale: (x: number, y: number) => (m = mul(m, [x, 0, 0, y, 0, 0])),
    rotate: (r: number) => (m = mul(m, [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0])),
    measureText: (t: string) => ({ width: t.length * (parseFloat(/(\d+(?:\.\d+)?)px/.exec(String(state.font))?.[1] ?? '10') * 0.45) }),
    fillText: (text: string) => calls.push({ op: 'fill', text, shadowBlur: state.shadowBlur as number, matrix: [...m] }),
    strokeText: (text: string) => calls.push({ op: 'stroke', text, shadowBlur: state.shadowBlur as number, matrix: [...m] }),
    createLinearGradient: () => grad,
    createRadialGradient: () => grad,
  };
  const ctx = new Proxy(api, {
    get: (t, k: string) => (k in t ? t[k] : k in state ? state[k] : () => undefined),
    set: (_t, k: string, v) => {
      state[k] = v;
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

const line = (id: string, text: string, start: number, step: number): LyricLine => {
  const ws = text.split(' ').map((w, i) => ({ text: w, start: start + i * step, end: start + (i + 1) * step }));
  return { id, text, start, end: ws[ws.length - 1].end, words: ws };
};

test('renderer: typed lyrics and the typed watermark are drawn with no glow and no bold flash', () => {
  const preset = ANIMATION_STYLES.find((p) => p.id === 'riri-v1')!;
  const lyrics = [line('a', 'i played your love on repeat all night long', 1, 0.2), line('b', 'burn it to a disc', 3, 0.2)];
  for (const player of ['discman', 'holo', 'hud'] as RiriPlayerStyle[]) {
    for (const wmPlace of ['player', 'lyrics'] as const) {
      const style = {
        ...preset.patch,
        watermarkText: '@juju',
        watermarkTyping: true,
        glowIntensity: 100,
        riri: { ...(preset.patch.riri as object), player, wmPlace, wmEvery: 1, cameraGlow: 100 },
      } as never;
      for (const t of [1.08, 1.3, 2.1, 2.9, 3.1]) {
        const { ctx, calls } = recordingCtx();
        renderRiriFrame({ ctx, width: 1920, height: 1080, timeSec: t, lyrics, style, quality: 'export' });
        const text = calls.filter((c) => c.text.trim().length > 0);
        assert.ok(text.length > 0, `${player} ${t}: lyrics drawn`);
        for (const c of text) {
          assert.equal(c.op, 'fill', `${player} ${t}: no stroked (bold) flash on "${c.text}"`);
          assert.equal(c.shadowBlur, 0, `${player} ${t}: no glow on "${c.text}"`);
        }
      }
    }
  }
});

test('renderer: lyric words stay left of the CD art with the gap, even at a big text size', () => {
  const preset = ANIMATION_STYLES.find((p) => p.id === 'riri-v1')!;
  const lyrics = [line('a', 'supercalifragilistic expialidocious burning disc', 0.6, 0.15), line('b', 'a b', 3, 0.1)];
  for (const player of RIRI_PLAYER_IDS) {
    for (const size of [70, 110, 160]) {
      const style = {
        ...preset.patch,
        normalTextSize: size,
        riri: { ...(preset.patch.riri as object), player, ornament: 'ornate', cameraMotion: 0, beatPulse: 0 },
      } as never;
      const { ctx, calls } = recordingCtx();
      renderRiriFrame({ ctx, width: 1920, height: 1080, timeSec: 1.3, lyrics, style, quality: 'export' });
      const art = ririArtBounds(ririSettings(style));
      const words = calls.filter((c) => c.text.trim().length > 1);
      assert.ok(words.length >= 3, `${player} ${size}`);
      for (const c of words) {
        const em = parseFloat(/(\d+(?:\.\d+)?)px/.exec('160px')![1]) * (size / 70);
        const right = c.matrix[4] + c.text.length * em * 0.45 * c.matrix[0];
        assert.ok(right <= art.x - RIRI_TEXT_GAP + 1, `${player} ${size}: "${c.text}" ends at ${right.toFixed(0)}, art at ${art.x}`);
      }
    }
  }
});
