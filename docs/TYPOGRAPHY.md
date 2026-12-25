# typography v1-v5: contributor guide

Five 3D kinetic-type styles, family `typography` in the Style library. Each style is matched to one
reference clip (the reference table, with what each clip looks like, is in the header comment of
each `src/utils/typography/typographyVN.ts`). Every style renders **only** from its own module, so
five builders can work at the same time without merge conflicts.

| Style | Module | Panel | Reference (size, fps) | Font |
|---|---|---|---|---|
| typography-v1 | `src/utils/typography/typographyV1.ts` | `src/components/typography/TypographyV1Panel.tsx` | 1000033635 (720x720, 30) | Roboto Black/Bold (`Typo Roboto` 900/700), Archivo Black as an alternative |
| typography-v2 | `typographyV2.ts` | `TypographyV2Panel.tsx` | 1000033636 (1280x720, 30) | Old Standard TT (`Typo Old Standard` 400, 400 italic, 700) |
| typography-v3 | `typographyV3.ts` | `TypographyV3Panel.tsx` | 1000033637 (1280x720, 24) | Oswald Bold (`OPB Oswald` 700) |
| typography-v4 | `typographyV4.ts` | `TypographyV4Panel.tsx` | 1000033638 (1024x576, 24) | Bebas Neue (`OPB Bebas Neue`) |
| typography-v5 | `typographyV5.ts` | `TypographyV5Panel.tsx` | 1000033639 (1024x576, 30) | Playfair Display 700 (`Playfair Display`) |

Reference videos live in the project's `files/uploads/` (outside the repo). The render script finds
them through `$TYPO_REF_DIR` (default `<repo>/../../files/uploads`) or `--ref`.

## Which files a builder of style N may touch

Only these, so the five branches merge cleanly:

1. `src/utils/typography/typographyVN.ts` — the whole style (settings, palette, fonts, effects, draw).
2. `src/components/typography/TypographyVNPanel.tsx` — its settings panel (already wired).
3. `src/utils/typography/typographyVN.test.ts` — its tests.
4. `scripts/typography/lyrics/typography-vN.json` — its reference transcript (placeholder now).
5. `public/style-thumbs/typography-vN.webp` — regenerate its thumbnail when the look changes.

Optional, still conflict-free: a new file `src/utils/typography/typographyVN*.ts` (e.g.
`typographyV3Letters.ts`) imported only by your module. Need a new shared helper? Put it in your own
module first; propose moving it to `shared.ts` in a separate PR after the five land. Need a new font?
Add it under `public/fonts/` with its licence, a README-fonts.md section, an `@font-face` in
`src/index.css` and a `GlobalFonts.registerFromPath` line in `scripts/style-frames/render.ts` — those
four files are shared, so keep each addition to one appended block and mention it in the PR.

Never edit: `shared.ts`, `typographyStyle.ts`, `typographyRenderer.ts`, `TypographyPanel.tsx`,
`TypographyBasicControls.tsx`, `canvasRenderer.ts`, presets, styleLibrary, settingsCoverage, or the
other four styles' files.

## The module contract (`typographyVN.ts`)

Each module exports a settings interface, defaults, a normaliser, fonts and ONE draw function, and
bundles them as `TYPOGRAPHY_VN` — the only thing the shared wiring reads:

```ts
export interface TypographyVNSettings {   // nested in style.typographyVN (one Firestore field)
  v: number;          // settings version (internal)
  combo: string;      // colour combo id (TYPOGRAPHY_VN_COMBOS)
  intensity: number;  // 0-200 %, overall motion / effect amount
  seed: number;       // random choices (internal; the panel's Reroll writes it)
  glow: number;       // 0-100 %  } placeholder knobs, each with an Effects switch and a slider
  extrude: number;    // 0-100 %  } in the panel: keep, repurpose or delete them (and their
  camera: number;     // 0-100 %  } effects / panel sliders) as the style needs
  // + this style's own keys
}
export const TYPOGRAPHY_VN_COMBOS: TypoCombo[];            // { id, label, bg, text, accent }
export const TYPOGRAPHY_VN_DEFAULTS: TypographyVNSettings;  // a default for EVERY key
export function typographyVNSettings(style): TypographyVNSettings; // normaliseSettings(...)
export const TYPOGRAPHY_VN_FONT: TypoFont;                 // { family, weight, italic? }
export const TYPOGRAPHY_VN_FONT_LOADS: readonly string[];  // e.g. ['700 64px "OPB Oswald"']

/** Paint ONE whole frame (background included). Pure function of `f`. */
export function drawTypographyVN(f: TypographyFrame<TypographyVNSettings>): void;

export const TYPOGRAPHY_VN: TypographyStyleModule<TypographyVNSettings> = {
  id: 'typography-vN', field: 'typographyVN', label: 'typography vN',
  defaults, combos, settings: typographyVNSettings, fontLoads,
  effects: [...],          // Style-tab effect switches (styleEffects.ts StyleEffect shape)
  effectSettings: {...},   // controls under each switch (effectSettings.ts EffectSetting shape)
  draw: drawTypographyVN,
};
```

`TypographyFrame<S>` (from `shared.ts`) is everything one frame gets:

| field | meaning |
|---|---|
| `ctx` | the frame's `CanvasRenderingContext2D`, already cleared, identity transform (state is saved / restored around `draw`) |
| `width`, `height` | frame size in px (preview may be scaled down; export is full size) |
| `timeSec` | lyric clock in seconds, timing offset applied |
| `durationSec` | clip length |
| `lyrics` | display lines (`LyricLine[]`): whole lines as timed (not cut into 6-word chunks, no word finisher), each held until the next starts, curse words masked when Censor is on |
| `words` | the same words flattened (`TypoWord`: text, start, end, line, index, global) |
| `settings` | this style's normalised settings |
| `seed` | `settings.seed` |
| `colors` | the chosen combo `{ bg, text, accent }` |
| `style` | the whole style config (read-only) |
| `exporting` | true while exporting (never skip work) |
| `backdrop` | imported background video / photo, or null |

Rules:

- **Pure of time.** No state that depends on which frame was drawn before (the export can start
  anywhere, the preview seeks). Caches keyed by inputs are fine. Randomness only via `hash01(seed, …)`
  or `rnd(seed)`.
- **Paint everything.** Background, scene, overlays. Nothing is drawn after you.
- **Settings.** Add a key to the interface → give it a default in `TYPOGRAPHY_VN_DEFAULTS` and a
  range / choice list in `SPEC` → add a control that writes it in `TypographyVNPanel.tsx`
  (`src/data/settingsCoverage.test.ts` fails otherwise; only `v` and `seed` are internal).
- **Effects.** Every `effects[].parts[].path` must start with `typographyVN.`. The Style tab shows
  your switches plus Deep glow and Raindrops; `src/utils/styleEffects.test.ts` wants at least 5 in
  total (so at least 3 of yours), each with a short hint (< 80 chars) and an `on` value that differs
  from `off` when the default is off.
- **Fonts.** List every face you draw in `TYPOGRAPHY_VN_FONT_LOADS`; preview, export and the
  library previews load them before drawing.

## Shared helpers (`src/utils/typography/shared.ts`)

Read the file; this is the map.

**Math.** `Vec3 = [x, y, z]`, `v3.{add, sub, scale, dot, cross, len, norm, lerp}`;
`Mat4` (Float32Array, column-major like WebGL), `m4.{identity, mul, chain, translate, scale,
rotateX, rotateY, rotateZ, trs(pos, rot, scale), perspective, lookAt, apply}`.
`Camera { pos, target, up?, fov (deg), near?, far?, roll? }`, `DEFAULT_CAMERA` (z = 10 looking at
the origin, fov 40 → about 7.3 units visible height at z = 0), `cameraMatrices(cam, W, H)`,
`project(cm, p) → { x, y, depth, w, pxPerUnit, visible }`, `visibleHeightAt(fov, dist)`.

**Timing / easing / random.** `ease.{linear, in/out/inOut Quad, Cubic, outQuart, Expo, outSine,
inOutSine, outBack, outElastic}`, `spring(t, freq, damping)` (closed form, stateless), `progress(t,
start, dur)`, `clamp, clamp01, lerp, invLerp, remap, smoothstep, deg`; `hash01(seed, a, b, c)`,
`rnd(seed).{next, range, int, pick, sign}`, `noise1(seed, x)`; `flattenWords`, `lineIndexAt`,
`wordIndexAt`, `lineUntil`.

**Settings.** `normaliseSettings(raw, defaults, spec, combos)`, `comboColors(combos, id)`.

**Text in 3D (the scene).** Build `TextQuad[]` and call
`renderScene(ctx, quads, camera, W, H)`. A `TextQuad` is a run of text (word, letter, line) on a
plane placed by `model` (usually `m4.trs(pos, rot, scale)`), `size` = world height of the em, plus
`color`, `alpha`, `align`, `stretchX`, `blur` (0..1 depth blur), `outline` (stroke-only, fraction of
the em), `extrude { depth (em), layers, color, back }` (stacked-layer extrusion along local −z),
`glow { color, size (em), alpha }`, `layer` (integer draw-order override). Quads are sorted far to
near. Helpers: `letterQuads(base, text, place)` splits a word into per-letter quads laid out like the
word (each placed by your function: scatter / assemble / tumble), `layoutLetters`, `measureEm`,
`textWidth`, `quadCorners`, `depthFade(depth, near, far)`, `depthBlur(depth, focus, range)`,
`mixHex(a, b, t)`, `cssFont`.

How it draws: text is rasterised once per (font, text) into a 2048² atlas at 160 px/em
(`ATLAS_EM_PX`). **WebGL** (preferred, phones): all quads go into one buffer and one draw call,
perspective-correct texture mapping, depth blur from the atlas mip chain (`texture2D` bias); the GL
canvas is drawn onto `ctx`. **Canvas 2D** fallback (no WebGL, node): each quad is drawn from the
same atlas with 1-8 affine strips (more strips when the perspective is strong), blur from a
pre-blurred atlas copy. Same layout and colours either way; `typoRenderStats` says which backend ran,
`typoRenderOptions.forceCanvas2D` forces the fallback. Atlas rasters are dropped when web fonts
finish loading (`resetTextCache`).

**2D effects.** `fillBackground`, `radialBackground`, `vignette`, `bloom(ctx, W, H, strength,
radius, mode)` (downsample-chain bloom, no `ctx.filter`, cheap on phones), `drawBokeh(ctx, W, H, t,
opts)`, `drawParticles3D(ctx, cm, t, opts)` (depth-sized dust / snow / sparks), shape paths
`starPath`, `polygonPath`, `heartPath`, `snowflakePath`, `glowStroke(ctx, color, width, glow)`
(neon outline without shadowBlur), `flash(ctx, W, H, color, alpha)`.

**Placeholder.** `drawPlaceholderScene(f, { font, color?, size?, extrude?, glow?, upper? })` — what
every style draws now: the current line's words pop in one by one in 3D, centred layout, gentle
camera drift. Replace the call in your `drawTypographyVN`.

## Rendering test frames of one style (compare with the reference)

One command renders frames with the app's real renderer, fonts and WebGL in headless Chromium and
puts each next to the reference frame at the same time:

```bash
# once per machine
npm ci
npm i --no-save playwright && npx playwright install chromium   # Debian/Ubuntu: npx playwright install-deps chromium
# (ffmpeg on PATH for the reference frames)

node scripts/typography/render-frames.mjs v3 --times 0.5,1.2,3.4 --sheet          # reuses dist-harness/ if built
node scripts/typography/render-frames.mjs v3 --from 0 --to 8 --fps 2 --sheet --build   # rebuild the harness first
node scripts/typography/render-frames.mjs v5 --times 2 --backend canvas2d --bench
```

Output (default `/tmp/typo-frames/typography-vN/`): `typography-vN_t<time>.png` (ours),
`ref_t<time>.png`, `pair_t<time>.png` (ours | reference, labelled), and `sheet.png` with `--sheet`.
Options: `--size WxH` (default the reference size), `--lyrics FILE`, `--ref FILE|none`, `--mode
preview|export` (default export), `--backend webgl|canvas2d`, `--patch '{"typographyV3":{...}}'`,
`--warmup N`, `--out DIR`, `--bench` (median / p90 ms per frame; SwiftShader is software, so judge
phone cost relative to other styles, not by the absolute number). Rebuild (`--build`) after every
code change: the script renders the built harness (`npx vite build --mode harness --outDir
dist-harness`, ~5 s). It uses `window.styleFrames.render` from `src/harness/StyleFramesHarness.ts`,
which accepts inline `lines` and a `backend`.

The lyric file `scripts/typography/lyrics/typography-vN.json` holds the reference's size, fps,
duration and transcript: `{ "lines": [{ "text": "her love is", "starts": [3.0, 3.4, 3.9], "end": 4.6 }] }`
(each word ends where the next starts; full `{ text, start, end, words: [{ text, start, end }] }`
lines work too). **They are placeholders now** — first job of each builder: transcribe the
reference's words and word start times (step through it with `ffmpeg -ss <t> -i ref.mp4 -frames:v 1`
or the pair frames).

Node-only path (no browser, Canvas 2D backend only, fonts via @napi-rs/canvas):
`CANVAS_MOD=/path/to/@napi-rs/canvas npx tsx scripts/style-frames/render.ts typography-v3 out.png 0 6 2`.

## Tests and build

```bash
npm run lint                                            # tsc --noEmit
npx tsx --test src/utils/typography/*.test.ts src/data/styleLibrary.test.ts src/data/styleThumbs.test.ts src/data/settingsCoverage.test.ts
npx tsx --test $(find src -name '*.test.ts' -o -name '*.test.tsx')   # everything (~2 min)
npx vite build                                          # production build
```

Thumbnail after a look change (needs the harness build and playwright):

```bash
npx vite build --mode harness --outDir dist-harness
python3 -m http.server 5411 --directory dist-harness &
node scripts/style-thumbs/generate.mjs http://127.0.0.1:5411 typography-vN
```
