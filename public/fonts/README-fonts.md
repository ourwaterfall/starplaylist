# Bundled fonts

## Inter 4.001 (ourplaylist v4)
- File: `Inter-Regular.woff2` — the upstream Inter 4.001 variable font (rsms/inter) instanced to
  weight 400, optical size 14 (fontTools `varLib.instancer wght=400 opsz=14`) and subset to the
  Latin set; glyphs and names otherwise unchanged (family "Inter", weight 400).
- Licence: SIL Open Font License 1.1 (see `Inter-OFL.txt`).
- Source: https://github.com/rsms/inter
## Liberation Sans Narrow 1.07.6 (fallback for Arial Narrow)

- Files: `LiberationSansNarrow-Regular.ttf`, `LiberationSansNarrow-Bold.ttf` (unmodified)
- Metric-compatible with Arial Narrow; used when the device has no Arial Narrow (e.g. Android).
- Licence: GNU GPL v2 **with the Liberation font exception** (see `LiberationSansNarrow-License.txt`
  and `LiberationSansNarrow-COPYING-GPL2.txt`). Note: unlike Liberation 2.x, the Narrow family is
  *not* under the SIL OFL. The font exception means videos/documents that embed or use the font are
  not themselves covered by the GPL.
- Source: https://github.com/liberationfonts/liberation-sans-narrow (release 1.07.6)
- "LIBERATION" is a trademark of Red Hat, Inc.

Arial Narrow itself is a commercial Monotype font and is not bundled. Users can upload their own
licensed copy in the Style tab ("Upload font"); it is stored only in their browser.

## Liberation Sans 2.1 (fallback for regular Arial, ilham v1 default)

- Files: `LiberationSans-Regular.woff2`, `LiberationSans-Bold.woff2` (the upstream TTFs, only
  re-wrapped as WOFF2; no glyph changes).
- Metric-identical to Arial: same advance widths, so text sets exactly like Arial. Loaded through
  the `Cadence Arial` @font-face, which prefers the device's real Arial (Windows / macOS / iOS)
  and falls back to this file (Android, ChromeOS, Linux).
- Licence: SIL Open Font License 1.1 (see `LiberationSans-OFL.txt`).
- Source: https://github.com/liberationfonts/liberation-fonts

## Playfair Display (ilham v1 glow)

- File: `PlayfairDisplay-VF.woff2` — the upstream variable font `PlayfairDisplay[wght].ttf` from
  google/fonts, only re-wrapped as WOFF2 (no glyph or name changes). Weights 400–900.
- Licence: SIL Open Font License 1.1 (see `PlayfairDisplay-OFL.txt`).
- Source: https://github.com/google/fonts/tree/main/ofl/playfairdisplay

## Bodoni Moda, 11 pt optical size (sir.erok v1, Vogue stand-in)

- File: `BodoniModa-VogueCut-VF.woff2` — the upstream variable font `BodoniModa[opsz,wght].ttf`
  from google/fonts with the optical-size axis pinned at 11 (fontTools `varLib.instancer opsz=11`)
  and re-wrapped as WOFF2; the weight axis (400–900) is kept, glyphs and names otherwise unchanged.
  Canvas text can't pick an optical size, and at display sizes the auto optical size draws hairlines
  that vanish; the 11 pt cut has the stem / hairline contrast of the Vogue face in the sir.erok
  reference (stem ~0.17 of the cap height, hairline ~0.03, flat unbracketed serifs). Vogue is ~10 %
  narrower at the same cap height, so while it stands in for Vogue the renderer draws it at 0.9x width
  and 50 heavier (sirErokV1Renderer.ts, SIR_STANDIN_*); picked as "Bodoni Moda" it draws as is.
- Licence: SIL Open Font License 1.1, no Reserved Font Name (see `BodoniModa-OFL.txt`).
- Source: https://github.com/google/fonts/tree/main/ofl/bodonimoda (upstream:
  https://github.com/indestructible-type/Bodoni)

Vogue itself is a commercial font and is not bundled; users upload their licensed copy in the
sir.erok v1 panel ("Upload Vogue font"), stored only in their browser.

## Berkshire Swash (ilham v2)

- File: `BerkshireSwash-Regular.woff2` — the upstream `BerkshireSwash-Regular.ttf` from
  google/fonts, only re-wrapped as WOFF2 (no glyph or name changes).
- Licence: SIL Open Font License 1.1 (see `BerkshireSwash-OFL.txt`).
- Source: https://github.com/google/fonts/tree/main/ofl/berkshireswash

## Onest (kenn v1 small lines + "@Ken lyrics" watermark)

- File: `Onest-VF.woff2` — the upstream variable font `Onest[wght].ttf` from google/fonts, only
  re-wrapped as WOFF2 (no glyph or name changes). Weights 100–900; kenn v1 draws 800 (lines),
  700 (karaoke caps, watermark) and 400 (thin lines).
- Chosen after rendering 25 open grotesks against the reference frames: it is the one with the
  reference's u-shaped "y", single-storey "g" and double-storey "a"; at 800 with -0.07 em tracking
  it sets "you're my mr i'm your ms" / "sugar honey sexy" within 0.5 % of the reference widths.
- Licence: SIL Open Font License 1.1 (see `Onest-OFL.txt`).
- Source: https://github.com/google/fonts/tree/main/ofl/onest

## League Gothic (kenn v1 giant words)

- File: `LeagueGothic-Regular.woff2` — the default (normal width) instance of the upstream variable
  font `LeagueGothic[wdth].ttf` from google/fonts, re-wrapped as WOFF2 (no glyph or name changes).
- The renderer squeezes it to 54 % horizontally: at the reference cap height (77 % of the frame)
  "SENSITIVE" and "GOLD" come out at the reference widths (1141 / ~570 px at 720 p) with 44–47 px
  stems like the reference.
- Licence: SIL Open Font License 1.1 (see `LeagueGothic-OFL.txt`).
- Source: https://github.com/google/fonts/tree/main/ofl/leaguegothic

natlusmd v1 uses the Arial Narrow stack above (Liberation Sans Narrow fallback).

## Allison (kenn v1 red script overlay)

- File: `Allison-Regular.woff2` — the upstream `Allison-Regular.ttf` from google/fonts, only
  re-wrapped as WOFF2 (no glyph or name changes). Monoline signature script, closest free match to
  the red handwritten word in the kenn reference ("Scared" over SCARED).
- Licence: SIL Open Font License 1.1 (see `Allison-OFL.txt`).
- Source: https://github.com/google/fonts/tree/main/ofl/allison


## Cedarville Cursive (primo v1 CD watermark)

- File: `CedarvilleCursive-Regular.ttf` (upstream google/fonts `ofl/cedarvillecursive`, unmodified).
- Closest free match to the reference's handwritten "@handle" under the CD case. Loaded as `Primo Hand`.
- Licence: SIL Open Font License 1.1 (see `CedarvilleCursive-OFL.txt`). Copyright (c) 2010 Kimberly Geswein.

## ourplaylist v2 faces

- `Archivo-ExtraCondensedExtraBold.woff` (family `Op2 Lines`, 800): a static instance of the Archivo variable font (wght 800, wdth 62) from google/fonts, Latin subset, for the normal lines (drawn at 87 % width to match the reference's heavy condensed grotesk). SIL OFL 1.1 (`Archivo-OFL.txt`). Source: https://github.com/google/fonts/tree/main/ofl/archivo
- `Anton-Regular.woff` (family `Op2 Big`): Anton from google/fonts, Latin subset, for the huge one-word lines (drawn at 52 % width). SIL OFL 1.1 (`Anton-OFL.txt`). Source: https://github.com/google/fonts/tree/main/ofl/anton

## thunderclouds v2 faces

- `Italianno-Regular.woff2` (family `Thunder Script`): Italianno by TypeSETit from google/fonts, Latin subset, re-wrapped as WOFF2 (no glyph changes). Closest free match to the reference's elegant script line (normalised correlation 0.80 against the reference line; the next best of ~55 script faces tested scored 0.45). Drawn at ~97 % width. SIL OFL 1.1 (`Italianno-OFL.txt`). Source: https://github.com/google/fonts/tree/main/ofl/italianno
- `CormorantGaramond-Bold.woff2` (family `Thunder Serif`, 700): a static wght 700 instance of Cormorant Garamond, Latin subset, for the small watermark handle. SIL OFL 1.1 (`CormorantGaramond-OFL.txt`). Source: https://github.com/google/fonts/tree/main/ofl/cormorantgaramond

## thunderclouds v1 (lyrics + handle)

Lyrics: Arial Narrow (Monotype, commercial: never bundled) from the device when installed, else the
bundled Liberation Sans Narrow above (metric-compatible). The references' italic slant is drawn as a
shear over the upright face. The handle:
- `Sacramento-Regular.ttf` (family `Thunder1 Hand`): Sacramento from google/fonts, unmodified. Closest free match to the thin handwritten "@handle" under the case. SIL OFL 1.1 (`Sacramento-OFL.txt`).

## ourplaylist v1 / v2 big-word font choices (10 faces, plus the bundled Anton and League Gothic)

- Files: `BebasNeue-Regular.woff2`, `Oswald-Bold.woff2` (wght 700 instance), `BigShouldersDisplay-Black.woff2`
  (wght 900 instance), `SixCaps-Regular.woff2`, `Teko-Bold.woff2` (wght 700 instance),
  `ArchivoBlack-Regular.woff2`, `BowlbyOne-Regular.woff2`, `AlfaSlabOne-Regular.woff2`,
  `DelaGothicOne-Regular.woff2`, `RubikMonoOne-Regular.woff2`: the Latin subsets Google Fonts serves
  for each family (no glyph or name changes), registered as `OPB <name>` in `src/index.css`.
- Licence: SIL Open Font License 1.1 for every face (each `<Name>-OFL.txt` next to its file).
- Source: https://github.com/google/fonts/tree/main/ofl (bebasneue, oswald, bigshouldersdisplay,
  sixcaps, teko, archivoblack, bowlbyone, alfaslabone, delagothicone, rubikmonoone).
- Coolvetica Rg (the ourplaylist line font) is **not** bundled (its licence does not allow it): it is
  used when the device has it or the user uploads their copy, with the bundled Onest as the fallback.

## App interface fonts (UI only, never used inside rendered videos)

Files in `ui/`, Latin subsets as served by Google Fonts, unmodified. Registered under their own
family names (`Cadence UI Sans`, `Cadence UI Mono`, `Cadence UI Display`) so they can never
replace a font a video style asks for.

- `Geist-VF-latin.woff2` — Geist (variable 100–900), the interface sans. SIL Open Font License 1.1.
  Source: https://github.com/vercel/geist-font
- `GeistMono-VF-latin.woff2` — Geist Mono (variable 100–900), timecodes and numbers. SIL OFL 1.1.
  Source: https://github.com/vercel/geist-font
- `InstrumentSerif-Regular-latin.woff2`, `InstrumentSerif-Italic-latin.woff2` — Instrument Serif,
  the display face for page titles. SIL OFL 1.1. Source: https://github.com/Instrument/instrument-serif

## Fraunces Soft Bold (vibey v1 fading rows)

- File: `FrauncesSoft-Bold.woff2` — a static instance of the upstream variable font
  `Fraunces[SOFT,WONK,opsz,wght].ttf` from google/fonts at wght 700, opsz 72, SOFT 100, WONK 0,
  subset to Latin and re-wrapped as WOFF2 (fontTools instancer + pyftsubset; no glyph edits).
- Chosen after rendering Fraunces (600 / 650 / 700 / 800 at opsz 72 and 144), Young Serif and
  Gloock against the reference's rounded serif ("all this / a - up in / my jeans"): soft ball
  terminals, double-storey "a", curved "t" top; at 700 / opsz 72 "all" sets within 1.5 % of the
  reference width at the same ascender height (the renderer adds 0.035 em tracking).
- Licence: SIL Open Font License 1.1, no Reserved Font Name (see `Fraunces-OFL.txt`).
- Source: https://github.com/google/fonts/tree/main/ofl/fraunces

## vibey v1 also uses

- Bebas Neue (`BebasNeue-Regular.woff2`, already bundled) for the giant words, squeezed to 50 %
  width by default (the reference letters measure ~47 %; Big word width setting).
- Italianno (`Italianno-Regular.woff2`, already bundled) as the default script face.
- League Gothic (88 % width) for stacks and single words, Onest 700 for typed lines and Liberation
  Sans Bold (slanted) for italic lines, all already bundled.

## Mickten (ilham v2 font option)

- File: `Mickten.woff2`, the owner's own copy of Mickten (Sronstudio, (c) 2024, all rights
  reserved), re-wrapped from the supplied OTF as WOFF2 (no glyph changes). Added at the owner's
  request for the (since removed) ilham v4 flower edit; ilham v2's Mickten option uses it. Commercial font:
  keep it only if your licence covers web embedding.

## Roboto, Oswald, Old Standard TT (typography edit v1-v5)

- `Roboto-Typo-VF.woff2`: the upstream variable font `Roboto[wdth,wght].ttf` from google/fonts with
  the width axis pinned at 100 and the weight axis cut to 400-900 (fontTools `varLib.instancer`),
  re-wrapped as WOFF2; glyphs and names otherwise unchanged. typography edit v1 draws Roboto Black.
  Licence: SIL Open Font License 1.1 (`Roboto-OFL.txt`). Source: https://github.com/google/fonts/tree/main/ofl/roboto
- `Oswald-VF.woff2`: the upstream variable font `Oswald[wght].ttf` (200-700), only re-wrapped as
  WOFF2. typography edit v3. Licence: SIL OFL 1.1 (`Oswald-OFL.txt`). Source: https://github.com/google/fonts/tree/main/ofl/oswald
- `OldStandard-Regular.woff2`, `OldStandard-Bold.woff2`: the upstream `OldStandard-Regular.ttf` /
  `OldStandard-Bold.ttf`, only re-wrapped as WOFF2: the closest free face to the transitional serif
  of the v2 / v5 references (the originals' exact face is not identified; users can upload theirs).
  Licence: SIL OFL 1.1 (`OldStandard-OFL.txt`). Source: https://github.com/google/fonts/tree/main/ofl/oldstandardtt

## ourplaylist v2 "Random font" faces (big words)

- Files: `GreatVibes-Regular.woff2`, `Allura-Regular.woff2`, `Parisienne-Regular.woff2`,
  `PlayfairDisplay-MediumItalic.woff2` (Playfair Display Italic, weight 500),
  `CormorantGaramond-MediumItalic.woff2` (Cormorant Garamond Italic, weight 500) — the Latin
  subsets Google Fonts serves (unmodified woff2, ~23–43 KB each, ~140 KB together). Italianno is the
  existing `Italianno-Regular.woff2` ("Thunder Script").
- Each is registered as its own family (`Op2 Great Vibes`, `Op2 Allura`, `Op2 Parisienne`,
  `Op2 Playfair Italic`, `Op2 Cormorant Italic`, src/index.css) and only loaded when the effect uses it.
- Licence: SIL Open Font License 1.1 (see `GreatVibes-OFL.txt`, `Allura-OFL.txt`,
  `Parisienne-OFL.txt`, `PlayfairDisplay-OFL.txt`, `CormorantGaramond-OFL.txt`).
- Sources: https://github.com/google/fonts/tree/main/ofl/greatvibes, .../allura, .../parisienne,
  .../playfairdisplay, .../cormorantgaramond

## ourplaylist v2 Random font (v21, 2026-12-26): 50 faces

Listed in `src/utils/op2Fonts.ts` (id, file, licence). 44 added in v21, fetched as Latin woff2 subsets
from the Google Fonts CSS API by `scripts/fetch-op2-fonts.py` (not package dependencies). SIL OFL 1.1,
except Satisfy, Yellowtail and Homemade Apple (Apache 2.0, `*-LICENSE.txt`). Registered on demand
(FontFace) only when selected / shown, so none is downloaded until it is used.
## Zilla Slab SemiBold (sir.erok v2 handle "@sir.erok")
- File: `ZillaSlab-600.woff2` — the Zilla Slab SemiBold Latin subset Google Fonts serves (unmodified
  woff2, 26 KB). Registered as family `Erok2 Slab` (weight 600, src/index.css) and drawn in the handle
  above the jewel case; the lyric face stays Arial Narrow / Liberation Sans Narrow.
- Licence: SIL Open Font License 1.1 (see `ZillaSlab-OFL.txt`).
- Source: https://github.com/google/fonts/tree/main/ofl/zillaslab (upstream:
  https://github.com/Typotheque/Zilla-Slab)

## Lyric font library (Primo v2 + ourplaylist v2: Normal words font / Big words font, 2026-12-29)

Six display faces the user asked for, listed in `src/utils/lyricFontLibrary.ts`, selectable as the
Normal words font and / or the Big words font of Primo v2 (Style tab) and ourplaylist v2 (Text). All
are single-weight caps-only faces, drawn at weight 400. Each file is the download from
1001fonts.com, only re-wrapped as WOFF2 with fontTools (no glyph, metric or name changes).

| Face | Foundry | File | Licence | Source |
| --- | --- | --- | --- | --- |
| Bebas Neue | Dharma Type | `BebasNeue-Regular.woff2` (already bundled, same v2.000) | SIL OFL 1.1 (`BebasNeue-OFL.txt`) — free for commercial use | https://www.1001fonts.com/bebas-neue-font.html |
| Victory Striker Sans Demo | Ahweproject | `VictoryStrikerSansDemo.woff2` | **Free for personal use only** (`VictoryStrikerSansDemo-License.txt`); commercial licence: https://ahweproject.com/product/victory-striker/ | https://www.1001fonts.com/victory-striker-sans-demo-font.html |
| Might | Funtype Co. | `Might-Regular.woff2` | **Free for personal use only** (`Might-License.txt`); commercial licence: https://funtypefonts.com | https://www.1001fonts.com/might-font.html |
| Breaking | Funtype Co. | `Breaking-Regular.woff2` | **Free for personal use only** (`Breaking-License.txt`); commercial licence: https://funtypefonts.com | https://www.1001fonts.com/breaking-font.html |
| Marathon | Almairatype | `Marathon-Regular.woff2` | **Free for personal use only** (`Marathon-License.txt`); commercial licence: https://payhip.com/Almairatype | https://www.1001fonts.com/marathon-font.html |
| Biscora | Almairatype | `Biscora-Regular.woff2` | **Free for personal use only** (`Biscora-License.txt`); commercial licence: https://payhip.com/Almairatype | https://www.1001fonts.com/biscora-font.html |

The five personal-use faces must not be used in commercial videos (monetised channels, client or brand
work, paid promotion) without buying the foundry's commercial licence; the pickers label them
"personal use". They load through `@font-face` in `src/index.css` and every preview / export frame
waits for them (`fontsForAnimationStyle` in `src/utils/styleFontLoads.ts`).
