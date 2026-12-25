# Style library: adding a style, and keeping it fast

The Style tab picker and the full-screen Style library read ONE registry,
`src/data/styleLibrary.ts`. Library cards are **pre-rendered thumbnails**
(`public/style-thumbs/<style id>.webp`, ~2-10 KB each), not live canvases, so browsing the library
never runs a renderer. "Full example" plays one style with the real renderer; the "Live" toggle
(off by default) plays only the card in the middle of the screen once scrolling stops.

## Adding a new style (e.g. primo v1, thunderclouds v1/v2, ourplaylist v2, riri v3, kenn v1, natlusmd v1)

1. Preset in `ANIMATION_STYLES` (`src/data/presets.ts`) and renderer as usual.
2. One entry in its family's `styles` in `src/data/styleLibrary.ts` (or a new family).
3. Thumbnail:
   ```
   npx vite build --mode harness --outDir dist-harness
   python3 -m http.server 5411 --directory dist-harness   # any static server
   node scripts/style-thumbs/generate.mjs http://127.0.0.1:5411 <style id>
   ```
   (needs `playwright`). It draws the card's example frame with the real renderer and fonts and
   writes `public/style-thumbs/<style id>.webp`. Commit it.

The typography family (v1-v5, 3D kinetic type) has its own module contract and frame-render script:
see `docs/TYPOGRAPHY.md`.

`src/data/styleLibrary.test.ts` fails until the entry exists and `src/data/styleThumbs.test.ts`
fails until the thumbnail exists. A card whose thumbnail is missing shows the style's swatch colours.
After regenerating every thumbnail, bump `STYLE_THUMB_VERSION` in `src/data/styleThumbs.ts`.

## What else keeps it fast

- Picker taps mark the row at once and switch the editor's style in a React transition
  (`startTransition`), so the heavy editor/preview update never blocks the tap; rapid taps coalesce.
- "Use this style" closes the library first, then switches in a transition.
- The editor's live preview pauses while the library covers it (`src/utils/previewSuspend.ts`).
- Preview resolution governor (`src/utils/previewGovernor.ts`): after a style switch the first
  frames are drawn at 0.6x size; slow frames step the size down (min 0.5x), cheap frames step back
  to 1x; the settled size per style is remembered. Fast devices stay at 1x; the export is unaffected.
- Off-screen library families use `content-visibility: auto`; cards and rows are memoised;
  the first 3 thumbnails load eagerly and the first 4 are prefetched while the Style tab is idle.

## Measuring

`scripts/style-library-perf/measure.mjs` (Playwright, 360x740 @2x, touch, CPU throttled 6x,
software GPU) against `/?harness=library-perf` (preview + Style tab without sign-in).
