# Cadence design system — "Black Ice"

Interface only. Nothing here is read by the lyric-video renderer: no colour, glow or font of a
rendered video comes from these tokens (`src/theme/tokens.test.ts` checks the renderers never
import them).

## Where things live

| What | Where |
| --- | --- |
| Tokens (TypeScript) | `src/theme/tokens.ts` |
| Tokens (CSS custom properties) + every shared class | `src/index.css` (top half; video `@font-face`s follow) |
| Primitives: `BrandMark`, `PillNav` (sliding puck), `Segmented` (sliding puck), `AmbientField` | `src/components/ui/` |
| 3D background maths | `src/utils/ambientField.ts` |
| Card tilt (one delegated listener) | `src/utils/tilt.ts`, installed in `src/main.tsx` |
| Slider ice fill (`--fill`) | `src/utils/sliderFill.ts`, installed in `src/main.tsx` |
| 3D ice star (raw WebGL 1, no library) | `src/utils/crystal3d.ts` (maths + drawing), `src/components/ui/CrystalScene.tsx` (frame loop, fallback `StarGlyph`) |
| Pointer / phone-tilt parallax for the 3D scenes | `src/utils/parallax.ts` |
| Screen-change 3D swing (View Transitions) | `src/utils/viewTransition.ts`, CSS in `src/styles/motion3d.css` |
| Springs, grain, tab / nav / toast / card motion | `src/styles/motion3d.css` (imported in `src/main.tsx`), `springs` in `src/theme/tokens.ts` |
| Waveform timeline (mirrored bars, played part in ice) | `src/components/WaveformTimeline.tsx` (`resamplePeaks`) |
| Generated cover art (stable per song) | `src/components/ui/CoverArt.tsx` |
| Batch progress rings | `src/components/ui/ProgressRing.tsx` (used in `BatchUploadView`) |
| Celebration burst | `src/utils/celebrate.ts`, `src/components/ui/CelebrationHost.tsx` (mounted once at the root) |
| Flagship polish: glass switches, brand mark rim + sheen, button depth, pucks, cards, slider thumbs, play dome, entrance stagger | `src/styles/flagship.css` (loaded last) |
| Interface fonts (self-hosted, OFL) | `public/fonts/ui/` (see `public/fonts/README-fonts.md`) |

## Colour

Black Ice is the default theme (id `obsidian`, kept so saved preferences and the Firestore rules
still accept it). Deep Sea (`midnight`), Amber Vinyl (`amber`) and Daylight (`paper`) share the same
structure.

- Surfaces, darkest to most raised: `#000` canvas · `#05070B` base · `#0A0E15` surface ·
  `#121925` raised · `#06090E` inputs.
- Hairlines: pale blue at 8.5 % / 16 % (`--border-subtle` / `--border-strong`).
- Text: `#F2F7FC` / `#A9B7C8` / `#7F8C9D` — all WCAG AA (≥ 4.5:1) on every surface.
- Accent family: ice `#BFE6FF` (`--accent-hover`), sky `#7CC8FF` (`--accent`), electric
  `#4DB3FF` (`--accent-strong`), deep `#1E7FD0`; dark ink `#02111C` on light-blue fills.
- Glow is for chrome only (play, primary buttons, the active choice, the playhead) and is soft.

## Type

- Display: Instrument Serif (`'Cadence UI Display'`) — page titles, sign-in hero, dialog titles;
  an italic word in light blue (`<em>`) is the signature accent.
- UI: Geist (`'Cadence UI Sans'`). Numbers / timecodes / eyebrows: Geist Mono (`'Cadence UI Mono'`).
- Fluid scale with `clamp()`: `--fs-caption … --fs-display`.
- The families have their own names, so a video style can never pick one up by accident.

## Shape, depth, motion

- Radii: `--radius-sm 0.5rem … --radius-3xl 1.75rem` (Tailwind `rounded-*` read these).
- Elevation: `--hl` (1px top light) + `--shadow-sm/md/lg`; glass (`.ui-glass`, top bar, transport,
  toasts, sheets) uses one blur layer per screen.
- Motion: `--ease-out`, `--ease-spring`, `--dur-fast/base/slow/sheet`. `prefers-reduced-motion`
  removes animation, transitions and tilt.
- 3D: the ambient field (a rolling wave of points in perspective) behind every screen; the preview
  sits on a plinth (perspective floor grid + light pool + glass rim); `[data-tilt]` cards lean up to
  5° toward a mouse (touch gets a press-in); dialogs tip in.

- Springs: `--spring-snappy` (presses, toggles, the nav puck) and `--spring-soft` (panels, cards)
  are CSS `linear()` approximations of a damped spring; the same curves are in `springs`
  (`src/theme/tokens.ts`).
- Screen changes swing in 3D (forward / back by nav order) with the browser's View Transitions
  (Chrome / Android Chrome); elsewhere, with reduced motion, or while one is running, the change is
  instant. Inspector tabs slide in from the side they come from.
- Ice star: the brand star as a faceted glass solid (two passes, back then front faces, faked
  refraction with three IORs, Fresnel rim) with orbiting sparkles / shards and ice dust; follows the
  pointer or the phone's tilt (no permission prompt is ever shown).
- Waveform timeline: mirrored bars from the song's peaks, played part in the ice gradient with its
  glow drawn once into the canvas (moving the playhead never re-blurs).
- Cover art: a generated cover per song (FNV-1a hash of the title, so it never changes).
- Batch items show a progress ring over the thumbnail (spinning while the length is unknown, a tick
  when done, red when failed).
- Celebration: a one-second burst (≤ 64 particles, one short-lived canvas, gone after ~1.3 s) when a
  video export finishes or the last song of a batch finishes syncing.

## Performance rules for the 3D star and the celebration

- Star: pixel ratio ≤ 1.75 on phones / 1.5 on computers and ≤ 640,000 pixels per frame
  (`crystal` in `src/theme/tokens.ts`); drops itself to 30 fps if the device can't hold 60;
  moves only while on screen, the tab is visible, nothing is exporting, the 3D setting is on and
  motion is not reduced / data saver is off; otherwise one still frame. A lost WebGL context or no
  WebGL shows the flat `StarGlyph`.
- Celebration is skipped with reduced motion, data saver, a hidden tab, or while a video renders.
- None of it is ever drawn into a video: `src/theme/motion3d.test.tsx` checks the renderers never
  import the 3D / motion modules.

## Performance rules for the ambient field

- 2D canvas, ≤ 1,150 points, 30 fps cap, pixel ratio ≤ 1.5.
- Still (no animation) in the Studio, while the video plays, while any export renders, when the
  tab is hidden, with reduced motion or data saver. Off completely via Settings → 3D ambient
  background (kept on the device).

## Classes

Buttons `.ui-btn` + `-primary | -secondary | -ghost | -danger`, `-lg`, `-pill`; `.ui-icon-btn`;
`.ui-field`; `.ui-card` (+ `-interactive`, `.ui-edge-lit`); `.ui-chip`, `.ui-badge`; `.ui-seg`
(+ `.ui-seg-ind` + `.ui-seg-puck` with `--seg-n` / `--seg-i`); `.ui-toast`; `.ui-scrim`,
`.ui-dialog` (+ `.ui-dialog-sheet` = bottom sheet on phones), `.ui-sheet`, `.ui-drawer-right`,
`.ui-grabber`; `.ui-empty` / `.ui-empty-icon`; `.ui-skeleton`; `.ui-fade`, `.ui-pop`,
`.ui-stagger`; type `.ui-eyebrow`, `.ui-page-title`, `.ui-page-lead`, `.ui-section-title`,
`.ui-display`, `.font-display`, `.ice-text`. Checkboxes draw as switches; add `.ui-check` for a
selection tick box.

Touch targets are 44 px on coarse pointers (buttons, icon buttons, fields, switches, sliders).

## Flagship layer (Dec 2026)

- One light direction: every sheen (brand mark, wordmark, switch fill, primary buttons, the 3D
  star's sweep) runs the same "/" diagonal (`--sheen-angle`, ~22° off vertical).
- Switches (`.ui-switch` in `SwitchRow`, and native checkboxes): recessed glass track, ice fill that
  springs open with a sheen, domed knob that stretches while pressed.
- 3D star: a cut-gem solid (crown, polished side wall, pavilion), faces the viewer with a gentle
  sway and makes one smooth full turn every 9 s; a light sweep crosses it every 6 s and four-ray
  glints flare on its tips one after another (`buildGemStar`, `starPose`, `starTips`).
- Waveform: capsule bars at the full device pixel ratio (≤ 3), lightly smoothed, mirrored with a
  dim reflection, played part lit left → right in the ice gradient, a glowing playhead line.

## React Bits effects in ice blue (Dec 2026)

Sources in `src/components/reactbits/` (MIT, reactbits.dev; their CSS is imported once in
`src/main.tsx`), wrapped in `src/components/ui/IceEffects.tsx`, which feeds them the theme's
accent tokens and holds them still with reduced motion / data saver / a hidden tab. The WebGL
ones (ElectricLogo uses `ogl`, LineSpiral, TechText) load as their own chunks.

- `IceStarButton` (StarBorder): a star of ice light laps the border; solid = two stars + sparkle
  for primaries, quiet = one star. Continue with Google (sign-in + Settings), Upload audio,
  Export now, Sign out.
- `IceElectricStar` (ElectricLogo): the brand star traced in crackling electric blue
  (`BRAND_STAR_SVG`), masked round so its haze never shows a square. Sign-in card mark and the
  loading screen.
- `IceTechText` (TechText): "Cadence" in the display font with dashed blueprint guides that light
  up under a finger; assembles on arrival. Sign-in hero and loading screen.
- `IceTunnel` (LineSpiral): blue line tunnel behind the sign-in and loading screens; tap for a burst.
