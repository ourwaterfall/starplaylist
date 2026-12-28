# ourplaylist v2 edge effects (2026-12-27)

Effect rows in the Style tab that draw round / on the elements picked in **Apply to**: the lyrics
(Text), the Watermark, the Bottom symbol and the Corner symbols (both corners). Each element is
painted again into a mask and traced (`src/utils/edgeShape.ts`: distance field, outlines), so the
effects follow the letters / symbols themselves. Everything is a function of the song time, so the
preview and the export draw the same frames. Settings are saved per style in `style.ourplaylist2`.

| Row | Key | Source | Drawn with |
| --- | --- | --- | --- |
| Star border | `starBorder` | React Bits StarBorder | Canvas 2D |
| Electric | `electric` | React Bits ElectricLogo | WebGL2, 2D fallback |
| Fire | `fire` | Wensity SVG Fire (rebuilt) | WebGL2, 2D fallback |
| Electric border | `electricBorder` | React Bits ElectricBorder | Canvas 2D (strands walked along the outline) |
| Fluid glass | `fluidGlass` | React Bits FluidGlass | WebGL2 (shared context), 2D fallback |
| Lightning | `lightning` | React Bits Lightning | Canvas 2D (bolts walked from the outline) |
| Metallic paint | `metallic` | React Bits MetallicPaint | WebGL2 (shared context), 2D fallback |

The pasted React Bits sources are kept, unchanged, in `src/vendor/reactbits-pasted/` (reference only,
never imported). React Bits by David Haz, https://reactbits.dev, MIT + Commons Clause: licence in
`src/vendor/reactbits-pasted/LICENSE.md` (the same as `src/vendor/reactbits-galaxy/LICENSE.md`).

## Speed-ups & bursts

Every effect that reacts to the song has one switch near the top of its settings, **Speed-ups &
bursts**, **off by default**. Off = steady, constant motion only: no Star border fast lap, brighten,
reveal, pulse sparks or ring flash; no Electric hot spot, ripple, surge or arc burst; no Electric
border surges (the source's SURGE_SPEED 560 px / s) or hot spot; no Lightning strikes or hot spot; no
Fluid glass shape morph / wobble; no Metallic paint tilt swing. On = the source's pointer / click
reactions, on the trigger picked under it (each new line, every word step, or a timer).

Old saves: the switch reads off unless the save had picked a trigger look other than the old default
(Star border Brighten / Reveal, or a trigger other than New line; Electric Roaming, or a trigger other
than New line). The detailed trigger settings are kept and come back when it is switched on.

## Star border: steady speed (fix)

- The star's place was a share of a lap of each outline (`t / Lap time x perimeter`). Every letter has
  its own perimeter, so stars raced round big letters and crawled round small ones, and their speed
  changed as words came in. On the lyric text the stars now run at one constant speed (3.2 letter
  heights per Lap time, about one lap of a letter), counted from the start of the line on screen, so
  a re-trace a fraction of a px longer or shorter does not move them.
- Each outline started at the point "straight up from its centre": on a W, Y, M or a turning symbol
  that point flipped between two tops from one frame to the next, so the star teleported (40 - 90 px
  jumps at 30 fps). Letters now start at their top-left point; a turning symbol starts at the point
  its own "up" points to (read from the transform it is drawn with), so the start turns with it.
- A traced piece kept at most 8 outlines, so on a lyric line longer than ~8 letters the rest had no
  border, and an i's dot / a full stop was dropped as too small. Now up to 64 outlines, dots kept.

## Budgets

The WebGL effects share the export budget (4 MP: full frame on a 1080 x 1920 export) and, in the
editor preview, the per-Quality budget (Fluid glass and Metallic paint split it when both are on).
While the live player is falling behind (fast sampling), they all render at the Low budget, as
Galaxy does. Electric border and Lightning are Canvas 2D strokes; their Quality sets the sample
spacing along the outline (the export draws like High).

## Moving line (2026-12-28)

`src/utils/movingLineFx.ts` (settings, passes, paths, motion, Canvas 2D stand-in) + `src/utils/movingLineGl.ts` (WebGL2 ribbon shader on the shared `op2FxGl` context). Saved in `style.ourplaylist2.movingLine`, off by default.

- One smooth line on screen at a time. Timer mode: a pass every N s (pass length 2.6 s / speed, clipped so it ends before the next). Lyric-line mode: a pass on each new line that starts while no pass is running.
- Each pass: pattern (sweep, diagonal, S-curve, wave, arc, smooth zigzag, spiral, loop; Random = each once per 8 passes), direction (golden-angle walk from a per-video start), entry (slide in from outside / draw on / fade in) and exit (slide off / fade / dissolve into particles / shrink / retract), all from `mlVideoSeed(title|artist or first lyric lines, Shuffle)`. A frame is a pure function of song time, so preview == export and seeking is safe.
- Paths are dense polylines resampled at an equal arc-length step; ends are extended along their tangent until outside the frame. Head motion = linear blended with sine ease-in-out (Smoothness), continuous velocity.
- Materials: Plain, Glow (hot core + bloom), Forcefield (rims + shimmering bands + noise), Fluid (shaded tube, flowing highlights, gentle width wobble). Colour mode as the edge effects (Match invert colours default). Layer behind (default) or over the lyrics.
- GPU: triangle strip, MAX blending, shared pixel budget (`fxGlScale`, Low budget while the player falls behind). 2D fallback: tapered chunked strokes, at most 28 chunks.
