# Motion blur (every style)

One section in the Style tab (Effects), saved in one nested field `style.motionBlur` (`src/utils/motionBlur.ts`).
Off by default; when off, `renderLyricFrame` checks `enabled` and draws the plain frame (nothing else runs).

| Version | What it does | Where |
|---|---|---|
| v1 Frame blend | Export renders `samples` sub-frames over the shutter and averages them (after f0e/blur); preview shows a light trail while playing. | `motionBlur.ts`, `canvasRenderer.ts` |
| v2 JFA | Per-pixel velocity, Jump Flood velocity dilation and the gather of sphynx-owner's JFA driven motion blur, on WebGL2. | `motionBlurGl.ts` |
| v3 CapCut | The same velocity; a directional blur along it with CapCut's Blur / Blend / Direction / Times and an optional time range. | `motionBlurGl.ts` |

Saves made before v2 / v3 have no `version` and stay v1, unchanged.

## Velocity (v2 and v3)

A 2D canvas has no velocity buffer, so velocity is measured between the frame at `t` and the frame
`1 / shutterFps` s earlier (default 30 fps, the demo's `target_constant_framerate`):

- the reference is a recently drawn frame 0.5x to 1.5x that interval back (its velocity is scaled to the
  interval), otherwise it is drawn on purpose first (so stateful renderers still move forward in time).
  Export at 30 fps always reuses the previous frame; a paused preview draws the reference, so a paused
  preview frame is pixel-identical to the export frame;
- both frames are uploaded and mip-mapped (the image pyramid); coarse-to-fine block matching with a
  zero-mean SAD over 5x5 patches (exhaustive ±4 texels at the top level, 5 seeds + ±1 refinement below),
  a confidence test (motion must match clearly better than standing still), a forward-backward
  consistency check and a 3x3 vector median;
- then the demo's pre-blur weighting: multiplier, lower / upper speed thresholds (in px of a 1080 px frame
  per shutter), clamp to one screen. A depth stand-in (moving = in front) fills the demo's depth.

## v2 port

Source: https://github.com/sphynx-owner/JFA_driven_motion_blur_demo, `addons/SphynxMotionBlurToolkit`
(MIT License, Copyright (c) 2024 sphynx-owner), the `SphynxSimpleJumpFloodMotionBlur` effect:
tile max (`jf_guertin_tile_max_x/y.glsl`, one pass here), JFA dilation (`jfp_simple.glsl`),
neighbour max (`jf_neighbor_max.glsl`), gather (`jump_flood_simple_new_blur.glsl`).
Changes: fragment passes instead of compute; JFA pass 0 starts from each tile's own position (the demo reads
the previous frame's buffer); the noise frame index comes from song time; colour and the 1 / velDetail
velocity map are read with linear filtering; no camera / z velocity (2D); velocity is always measured over
1 / shutterFps s, which equals the demo with frame-rate independence on and "uncapped" on, so the preview and
the export match at any frame rate.

## v3

Each pixel averages 16 colours along its velocity (the 3x3 tile-max neighbourhood's velocity when the pixel
itself is still, so the streak reaches past the edge; still pixels only take colours of moving content so the
background is not smeared). Direction: backward = trail behind the motion, forward = ahead, both = centred.
Times stacks 1 / 2 / 4 / 6 passes with interleaved sample phases. Blend mixes the sharp frame back
(100 = sharp; skipped entirely). Blur 50 = the motion over one shutter interval, 100 = twice that.

## No WebGL2

Without WebGL2 + `EXT_color_buffer_float`, v2 / v3 draw the plain frame and the section says so.
