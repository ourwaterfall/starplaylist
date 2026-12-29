# Galaxy particles (every style)

A layered starfield galaxy you fly through, available on every style (Style tab > Effects >
**Galaxy particles**: the switch, a live thumbnail you tap to play in the player, and a gear with the
essentials and a closed **Advanced** group). Also in each style's effect registry
(`styleEffects.ts` / `effectSettings.ts`) as the `galaxy` switch, right before Raindrops. Off by
default, so no style's reference look changes. "Reset all effects" switches it off.

It is a port of the React Bits **Galaxy** background (the pasted `Galaxy.jsx`); the GLSL is copied
unchanged into `src/vendor/reactbits-galaxy/shader.ts` (React Bits by David Haz,
https://reactbits.dev, MIT + Commons Clause, licence in that folder).

## Settings

One nested key, `style.galaxy` (`GalaxySettings` in `src/types/studio.ts`, defaults
`GALAXY_DEFAULTS` in `src/utils/galaxy.ts`). Each style keeps its own copy.

| Setting | Shader / source prop | Default |
| --- | --- | --- |
| Density | `uDensity` / density | 1 |
| Glow | glowIntensity (`uStarGlow`, `uFlareGain`) | 0.3 |
| Star size | starSize | 1 |
| Twinkle | `uTwinkleIntensity` | 0.3 |
| Speed | `uSpeed` / speed | 1 |
| Flight speed | starSpeed (gloss / depth) | 0.5 |
| Colours: Natural (Hue shift, Saturation) / Palette (1-4 colours) | `uHueShift`, `uSaturation` / `uColors`, `uColorCount` | Natural, 140°, 0 |
| Opacity | `uOpacity` | 100 % |
| Layer | (new) behind the lyrics / over everything | behind |
| Blend | (new) screen / normal / add / lighten | screen |
| Advanced: Direction | direction | forward |
| Animate | disableAnimation (inverted) | on |
| Flare | flareIntensity | 1 |
| Layers | `uLayers` (2-8) | 4 |
| Rotation speed | rotationSpeed (`uRotationAngle`) | 0.1 rad/s |
| Rotation | rotation vector (`uRotation`) | 0° |
| Focal point X / Y | `uFocal` | 50 % / 50 % |
| Repulsion: off / from centre / orbiting point | `uAutoCenterRepulsion` / mouse repulsion (`uMouse`, `uRepulsionStrength`) | off |
| Sway | mouse-follow parallax (`uMouse`, `uMouseActiveFactor`) | 0 |
| Warp bursts: off / every line / every N s | click warp (`uWarp`, `uSquash`) | off |
| Warp-in intro, length | intro (`uReveal`), 2.2 s | on, 2.2 s |
| Background: see-through / solid colour, Light mode | transparent, lightMode, backgroundColor (`uMode`, `uBackground`) | see-through, dark |
| Quality | dpr → pixel budget | medium |

## How it works

- Hook: `renderComposedFrame` in `src/utils/canvasRenderer.ts`, after the style and the TikTok stamp,
  before the raindrops (the rain's own lyric-free pass gets the galaxy too, so drops bend the stars).
  Preview, export, export queue, style library and harnesses all go through it.
- **Deterministic**: the source integrates time, gloss, depth, rotation, the intro reveal and the
  warp boost per animation frame from the wall clock. `galaxyFrame` solves the same equations for
  the video time (the intro on a fixed 1/120 s grid, then exact exponential segments between warp
  bursts), so 24 / 30 / 60 fps, frames in any order, preview and export show the same stars
  (tested against the source's own per-frame loop).
- **No mouse in a video**: the mouse interaction became time based: auto-centre repulsion, a repel
  point orbiting the focal point, the slow "sway" (mouse-follow parallax), and warp bursts on every
  lyric line or every N seconds (the click).
- **GPU**: `src/utils/galaxyGl.ts`, ONE WebGL2 context for the app, the original program variants
  (PALETTE / REPEL / WARP), compiled synchronously on first use (a frame never depends on compile
  speed). The shader runs at a pixel budget (low 0.15 MP, medium 0.35 MP, high 0.8 MP, full = frame)
  and is scaled into the 2D frame. While the live player is falling behind (fast sampling, never in an
  export) and in effect thumbnails it renders at the 'low' budget.
- **Behind the lyrics**: the frame is drawn again with all text left out (the raindrops' text
  isolation), the stars go over it, and every pixel where the lyrics and watermark were is put back
  from the original frame. A frame without text skips the extra draw.
- **Blend**: 'screen' by default: on a dark frame identical to the source's see-through look, and on
  a light frame the faint glow haze no longer greys the picture. A solid background and light mode
  always draw normally (they must cover / darken).
- **Fallback**: no WebGL2 → a CPU twin of the fragment shader (`galaxyFragmentCpu`) at a small pixel
  budget (16k px), scaled up.
