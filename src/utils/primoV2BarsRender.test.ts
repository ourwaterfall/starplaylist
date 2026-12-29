/**
 * 2026-12-29 Closing bars v4 on real Primo v2 frames (@napi-rs/canvas, CANVAS_MOD), the user: "the top
 * is faster than bottom they should be both matching and also never should touch the [text] and the
 * invert bars should dissapear also after it's done it a line".
 *
 * A real song (6 lines, cut into verse rows + big words, Text size alternator on both layers so the
 * words grow), 4:3 with Space 0 (the tightest) and 9:16 with the default Space, every 1/15 s:
 *  - the top bar's gap to the text ink = the bottom bar's (+-2 px for whole-pixel edges / anti-aliasing)
 *  - the bars never reach the text: no letter inside a bar, at least 2 px of background in between
 *  - no bar at all on the lines Bars every N lines skips; bars on every line it picks
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { LyricStyleConfig } from '../types/studio';
import { presetDefaults } from './styleSettings';
import { setScratchCanvasFactory } from './scratchCanvas';
import { parseLrc } from './songProviders';
import { lrcEntriesToRawLines } from './importPipeline';
import { normalizeLyricLines } from './lyrics';
import { heldDisplayLyrics } from './displayHold';
import { splitDisplayLyrics } from './displayLines';
import { primoV2BarsLines } from './primoV2WordFx';
import { barsActiveScreens, barsLineAt } from './wordFx';

const root = new URL('../../', import.meta.url).pathname;
type Canvas = { getContext: (k: '2d') => CanvasRenderingContext2D };
type Napi = { createCanvas: (w: number, h: number) => Canvas; GlobalFonts?: { registerFromPath: (p: string, f: string) => void }; Path2D?: unknown };

function loadNapi(t: { skip: (m: string) => void }): Napi | null {
  try {
    const napi = createRequire(import.meta.url)(process.env.CANVAS_MOD || '@napi-rs/canvas') as Napi;
    const F = root + 'public/fonts/';
    napi.GlobalFonts?.registerFromPath(F + 'LiberationSansNarrow-Bold.ttf', 'Arial Narrow');
    napi.GlobalFonts?.registerFromPath(F + 'Onest-VF.woff2', 'Coolvetica');
    (globalThis as { Path2D?: unknown }).Path2D ??= napi.Path2D;
    setScratchCanvasFactory((cw, ch) => napi.createCanvas(cw, ch) as unknown as HTMLCanvasElement);
    return napi;
  } catch {
    t.skip('@napi-rs/canvas not installed (set CANVAS_MOD to run)');
    return null;
  }
}

const LRC = `[00:06.31] When I'm throwin' up, watch it all fall down
[00:08.05] I can turn a smile into a frown
[00:09.68] Smoke it up! Roll it up, let's go!
[00:11.23] Life is way easier when I'm on a roll
[00:12.86] Talk to me, baby, I can't let go
[00:14.45] You done stole me, stole my soul`;
const DUR = 16.5;

for (const [W, H, space] of [
  [640, 480, 0],
  [360, 640, 14],
] as const) {
  test(`Closing bars v4, real Primo v2 song ${W}x${H} Space ${space}: top / bottom mirrored, never on the text, gone on the skipped lines`, async (t) => {
    const napi = loadNapi(t);
    if (!napi) return;
    const { renderLyricFrame } = await import('./canvasRenderer');
    const lyrics = normalizeLyricLines(lrcEntriesToRawLines(parseLrc(LRC), DUR), DUR);
    const base = { ...presetDefaults('kinetic-flip'), tiktokWm: { enabled: false }, lyricIntro: { enabled: false }, watermarkMode: 'off' } as unknown as LyricStyleConfig;
    const style = { ...base, sizeAlt: { on: true, target: 'both' }, wordFx: { v: 3, bars: { on: true, every: 2, space } } } as unknown as LyricStyleConfig;
    const segs = primoV2BarsLines(splitDisplayLyrics(heldDisplayLyrics(lyrics, DUR)));
    const act = barsActiveScreens(segs, 2);
    const seen = new Set<number>();
    let barsFrames = 0;
    for (let tt = 6.0; tt < 16.4; tt += 1 / 15) {
      const cv = napi.createCanvas(W, H);
      renderLyricFrame({ ctx: cv.getContext('2d'), width: W, height: H, currentTimeSec: tt, durationSec: DUR, title: '', artist: '', lyrics, style, timingOffsetMs: 0, renderQuality: 'export', fps: 30 } as never);
      const d = cv.getContext('2d').getImageData(0, 0, W, H).data;
      const px = (x: number, y: number) => [d[(y * W + x) * 4], d[(y * W + x) * 4 + 1], d[(y * W + x) * 4 + 2]];
      const diff = (a: number[], b: number[]) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
      const bg = px(0, Math.round(H / 2));
      let top = 0;
      while (top < H && diff(px(0, top), bg) > 60) top++;
      let bot = 0;
      while (bot < H && diff(px(0, H - 1 - bot), bg) > 60) bot++;
      const si = barsLineAt(segs, tt);
      const label = `t ${tt.toFixed(3)} screen ${si}`;
      if (si < 0 || !act[si]) {
        assert.equal(top + bot, 0, `${label}: bars on a line Bars every N lines skips (top ${top}, bottom ${bot})`);
        continue;
      }
      if (!top && !bot) continue;
      barsFrames++;
      seen.add(segs[si].group ?? si);
      // text ink between the bars
      let t0 = -1;
      let t1 = -1;
      for (let y = top; y < H - bot; y++) {
        let ink = false;
        for (let x = 0; x < W && !ink; x++) ink = diff(px(x, y), bg) > 100;
        if (ink) {
          if (t0 < 0) t0 = y;
          t1 = y;
        }
      }
      // nothing of the text inside a bar (inverted letters would show as other-coloured pixels there)
      for (const [y0, y1] of [
        [0, top],
        [H - bot, H],
      ]) {
        for (let y = y0; y < y1; y++) {
          const bc = px(0, y);
          for (let x = 0; x < W; x++) assert.ok(diff(px(x, y), bc) <= 100, `${label}: text inside a bar at ${x},${y}`);
        }
      }
      if (t0 < 0 || !top || !bot) continue; // one bar still out past the edge / no text yet
      const dTop = t0 - top;
      const dBot = H - bot - 1 - t1;
      assert.ok(Math.min(dTop, dBot) >= 2, `${label}: a bar reaches the text (gaps ${dTop} / ${dBot} px)`);
      assert.ok(Math.abs(dTop - dBot) <= 2, `${label}: top gap ${dTop} px vs bottom gap ${dBot} px`);
    }
    assert.ok(barsFrames > 40, `bars drawn on ${barsFrames} frames`);
    const picked = new Set(segs.filter((_, i) => act[i]).map((s, i) => s.group ?? i));
    assert.equal(seen.size, picked.size, `bars on every picked line (${[...seen]} of ${[...picked]})`);
  });
}
