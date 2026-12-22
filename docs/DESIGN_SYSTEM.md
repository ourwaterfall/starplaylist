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
