# Raindrops v1 / v2 / v3 (every style)

Rain on a window in front of the video, available on every style (Style tab > Effects >
**Raindrops**, and the **Raindrops** switch in the Effects list). Off by default, so no style's
reference look changes. Pick the version under the switch:

| Version | Look | Based on |
| --- | --- | --- |
| **Raindrops v1** | Shader rain on a misted window: drops slide and stick, condensation, fog, lightning, auto wiper. Laid over the whole frame, lyrics included, exactly as before versions existed. | Independent implementation of the techniques of BigWings' "Heartfelt" and jeantimex/raindrop |
| **Raindrops v2** | Big round drops that act as little lenses (the scene shows through them upside down), stick then run down leaving a trail of small drops, over a fine drizzle the drops wipe away; blurred, slightly cool background. | The look of KiraKiraAyu/RainEffect (itself inspired by codrops/RainEffect). **Original code** |
| **Raindrops v3** | raindrop-fx: small drops that merge, slide with trails, and wipe the misted glass clean; tiny droplets; blurred background. | Port of SardineFish/raindrop-fx (MIT) |

Every save made before versions existed has no `version` and opens as **Raindrops v1**, looking
exactly as it did.

## Settings

All in one nested key, `style.raindrops` (`RaindropSettings` in `src/types/studio.ts`):

- shared: `enabled`, `version` (`'v1' | 'v2' | 'v3'`, default `'v1'`), `lyricsSharp`
  (`'auto' | 'on' | 'off'`; auto = off for v1, on for v2 / v3), `seed`, `quality`
  (`'half'` = drop textures at half the 1080 x 1920-area frame, for phones; `'full'`).
- v1: `amount`, `speed`, `stick`, `size`, `refraction`, `rim`, `specular`, `blurMin`, `blurMax`,
  `trailClarity`, `condensation`, `fog`, `tint`, `lightning`, `lightningRate`, `autoWipe`,
  `wipeEvery`, `wipeFade`.
- v2: `v2Amount`, `v2Size`, `v2Speed`, `v2Blur`, `v2Refraction`, `v2Drizzle`, `v2Mood` (rainy grade).
- v3: `v3Amount`, `v3Size`, `v3Speed`, `v3Blur` (60 = raindrop-fx's 3 blur steps), `v3Refraction`,
  `v3Mist`, `v3Droplets`.

## Keep lyrics sharp

With **Keep lyrics sharp** on (default for v2 and v3), the frame is drawn a second time with all
text left out (`src/utils/rain/textIsolation.ts` watches the canvas 2D API: `fillText` /
`strokeText` draw nothing in that pass, and cached text sprites are skipped). The rain runs over
that lyric-free frame, and wherever the two frames differ (the lyrics with their outline, shadow,
glow and anti-aliased edges) the original pixels are put back on top. So the lyrics are never
blurred, bent or covered, and their fonts, colours and glow are exactly what the style drew. The
style's other parts (background, symbols) are rained on like the background. Costs one extra draw
of the style per frame.

## How it works

- Hook: `renderLyricFrame` in `src/utils/canvasRenderer.ts` draws the style, then `applyRain`
  (`src/utils/rain/applyRain.ts`). Preview, export queue, video export, style library and the
  harnesses all go through it.
- v1: `src/utils/raindrops.ts` (settings, maths, CPU renderer) + `src/utils/raindropsGl.ts` (WebGL2),
  unchanged.
- v2 / v3 simulations: `src/utils/rain/rainV2Sim.ts` (original), `src/vendor/raindrop-fx/simulator.ts`
  (port). Shared: `src/utils/rain/rainCore.ts`.
- v2 / v3 drawing: `src/utils/rain/rainGl.ts`, one WebGL2 context for the app (reused every frame;
  textures re-made only when a size changes; the instance buffer only grows). v3 shaders are the
  ported raindrop-fx shaders in `src/vendor/raindrop-fx/shaders.ts`.
- UI: `src/components/RaindropsSection.tsx`; effect list settings in `src/utils/effectSettings.ts`.

### Deterministic (preview == export)

v2 and v3 are physics simulations (drops stick, slide, merge, leave trails). They are made a pure
function of the video time:

- fixed steps of 1/30 s of rain time (video time x speed, plus a pre-roll of 12 s (v2) / 24 s (v3)
  so the glass is already wet on the first frame), drops interpolated between steps;
- every random number from a seeded generator whose state is part of the simulation;
- positions in a virtual frame of 1080 x 1920 area for the aspect ratio, never canvas pixels;
- a checkpoint every 2 s of rain time, so seeking back restores a checkpoint and replays at most
  60 steps (a cold seek to 3 minutes replays once, ~1 s, then it is cached);
- the tiny droplets / drizzle are a seeded stream, and the mist and which droplets are gone come
  from a "wipe grid" (where drops ran, and when) that is part of the simulation.

So 24, 30 or 60 fps, frames in any order, the preview and the export all show the same rain at
the same time.

### Fallback

v2 / v3 need WebGL2. Without it (or if the GPU fails on a frame) they draw Raindrops v1 instead
(WebGL2 or its CPU renderer), so a video never comes out broken.

## Credits and licences

- **Raindrops v3** is a port of **raindrop-fx** by SardineFish, https://github.com/SardineFish/raindrop-fx
  (commit bae4081), **MIT License**, Copyright (c) 2021 SardineFish. The licence is kept in
  `src/vendor/raindrop-fx/LICENSE`; the ported simulation, shaders and the raindrop sprite
  (assets/img/raindrop.png, downsampled to 64 x 64 and inlined) are in `src/vendor/raindrop-fx/`,
  with the changes listed at the top of each file.
- **Raindrops v2** reproduces the look of **KiraKiraAyu/RainEffect**
  (https://github.com/KiraKiraAyu/RainEffect, a WebGPU demo inspired by codrops/RainEffect). That
  repository has **no licence**, so **none of its code, shaders or textures are used**; v2 is an
  original WebGL2 implementation (simulation and shaders written for Cadence). codrops/RainEffect
  (https://github.com/codrops/RainEffect) is licensed under the Codrops licence (not MIT), so it
  was only looked at for the general idea, not copied.
- **Raindrops v1**: the look and techniques follow BigWings' "Heartfelt" Shadertoy
  (https://www.shadertoy.com/view/ltffzl, CC BY-NC-SA 3.0) and jeantimex/raindrop
  (https://github.com/jeantimex/raindrop). Independent implementation; no code is copied.
  Hashes: "hash without sine" by Dave Hoskins (MIT).
