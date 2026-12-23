# Raindrops on glass (every style)

A shared post effect laid over the finished frame of every video style (lyrics, background and
watermark included), like rain running down a window in front of the video. Off by default, so no
style's reference look changes.

- Code: `src/utils/raindrops.ts` (settings, shared maths, Canvas 2D renderer, entry point),
  `src/utils/raindropsGl.ts` (WebGL2 renderer), `src/components/RaindropsSection.tsx` (Style tab).
- Hook: `renderLyricFrame` in `src/utils/canvasRenderer.ts` draws the style (`renderStyleFrame`),
  then `applyRaindrops`. Preview, export queue, video export, style library and the node harness
  all go through it.
- Settings: one nested key, `style.raindrops` (see `RaindropSettings` in `src/types/studio.ts`).
- Deterministic: drops, lightning and the auto-wipe are functions of the media time and the seed
  (no `Math.random`), so the preview and the export match frame for frame.
- WebGL2 when available (field pass at full / half resolution, full-resolution composite with a
  mip-mapped blur); otherwise the Canvas 2D renderer with the same maths (also used by
  `scripts/style-frames/render.ts`, e.g. `STYLE_PATCH='{"raindrops":{"enabled":true}}'`).

Credit: the look and techniques follow BigWings' "Heartfelt" Shadertoy
(https://www.shadertoy.com/view/ltffzl, CC BY-NC-SA 3.0) and jeantimex/raindrop
(https://github.com/jeantimex/raindrop). This is an independent implementation; no code is copied
from either. Hashes: "hash without sine" by Dave Hoskins (MIT).
