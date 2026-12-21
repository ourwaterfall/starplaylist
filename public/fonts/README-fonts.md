# Bundled fonts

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

## Anton (rainlyrics v1 giant words)

- File: `Anton-Regular.woff`, a Latin subset of the upstream `Anton-Regular.ttf` from google/fonts, re-wrapped as WOFF (glyphs unchanged). It's a heavy condensed display face, the closest free match to the giant caps in the rainlyrics references.
- Licence: SIL Open Font License 1.1 (see `Anton-OFL.txt`).
- Source: https://github.com/google/fonts/tree/main/ofl/anton

## Rubik (rainlyrics v1 small lines)

- File: `Rubik-VF.woff`, a Latin subset of the upstream variable `Rubik[wght].ttf` from google/fonts (weight axis 300–900 kept), re-wrapped as WOFF. Its soft, slightly rounded geometric sans is the closest match to the small lyric lines in the references.
- Licence: SIL Open Font License 1.1 (see `Rubik-OFL.txt`).
- Source: https://github.com/google/fonts/tree/main/ofl/rubik

## Poppins SemiBold (rainlyrics v1 small lines)

- Family name in the app: `Rain Poppins`. File: `Poppins-SemiBold.woff`, a Latin subset of upstream `Poppins-SemiBold.ttf` from google/fonts, re-wrapped as WOFF. Its geometric shapes (round o, curved t) are the match for the reference's small lines. Rubik stays as the fallback.
- Licence: SIL Open Font License 1.1 (see `Poppins-OFL.txt`).
