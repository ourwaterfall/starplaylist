# kenn v1 (draft) fonts

Loaded at runtime by `src/utils/kennHarkFonts.ts` (FontFace API), bundled by Vite through
`new URL(..., import.meta.url)`. Latin subset (Basic Latin, Latin-1, common punctuation).

| File | Family name in the app | Source | Licence |
| --- | --- | --- | --- |
| `KennSans-ExtraBold.woff2` | `Kenn Hark Sans` | Inter 4.001 ExtraBold (google/fonts `ofl/inter`), **modified**: `t` redrawn as the reference's rounded open-notch t, `y` redrawn as the reference's u-shaped y (u + dotless-j descender), renamed to "Kenn Sans", subset | SIL OFL 1.1 (`KennSans-OFL.txt`; Inter has no Reserved Font Name) |
| `BigShouldersDisplay-ExtraBold.woff2` | `Kenn Hark Condensed` | Big Shoulders Display 2.002 ExtraBold (google/fonts `ofl/bigshouldersdisplay`), subset only; the renderer squeezes it to 49.5 % width (measured on the reference) | SIL OFL 1.1 (`BigShouldersDisplay-OFL.txt`, no Reserved Font Name) |
| `Sacramento-Regular.woff2` | `Kenn Hark Script` | Sacramento 1.000 (google/fonts `ofl/sacramento`), unmodified, only re-wrapped as WOFF2 | SIL OFL 1.1 (`Sacramento-OFL.txt`, Reserved Font Name "Sacramento", so it is not modified) |

The glyph edits to Inter are reproducible with `work/review15/kenn/fontbuild/buildsans.py`
(fontTools + skia-pathops), run as `python3 buildsans.py 380,860 150 1384`.
