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

## dhan lyrics v1 faces

- `Elsie-Black.ttf` (family `Dhan Flare`): Elsie Black by Alejandro Inler, shipped unmodified (the font has a Reserved Font Name, so it is not subset or converted). Drawn squeezed to ~50 % width it matches the reference's condensed flared serif (NIGHT, POLICE, MAN). SIL OFL 1.1 (`Elsie-OFL.txt`). Source: https://github.com/google/fonts/tree/main/ofl/elsie
- `Chonburi-Regular.woff` (family `Dhan Flare Alt`): Latin subset of Chonburi, the alternative giant face. SIL OFL 1.1 (`Chonburi-OFL.txt`).
- `Fraunces-SoftBlack.woff` (family `Dhan Soft`): a static instance of Fraunces (wght 900, SOFT 100, WONK 0, opsz 72), Latin subset, for the top-left stack. SIL OFL 1.1 (`Fraunces-OFL.txt`).
- `SpaceGrotesk-500.woff2` / `-600` / `-700` (family `Dhan Sans`): static instances (wght 500 / 600 / 700) of Space Grotesk, Latin subset, for the small lines, "i see" and the turned side-panel word. SIL OFL 1.1 (`SpaceGrotesk-OFL.txt`). Source: https://github.com/google/fonts/tree/main/ofl/spacegrotesk
- `Inter-SemiBold.woff` / `Inter-Bold.woff` (family `Dhan Inter`, 600 / 700): static instances of Inter, Latin subset, the alternative line face. SIL OFL 1.1 (`Inter-OFL.txt`).
- dhan lyrics v1's reference fonts, Coolvetica Rg (lines; Typodermic's free licence forbids web embedding) and Veere (giant words; not openly licensed), are not bundled. The user uploads their copy once (it is aliased to `Coolvetica Rg` / `Veere`, see `src/utils/fontStore.ts`); until then Space Grotesk and Elsie Black (at 50 % width) stand in.

## vibey lyrics v1 faces

- `Outfit-300.woff2` / `Outfit-500.woff2` / `Outfit-700.woff2` (family `Vibey Sans`, 300 / 500 / 700): static instances of the Outfit variable font from google/fonts, Latin subset. SIL OFL 1.1 (`Outfit-OFL.txt`).
- `InstrumentSerif-Regular.woff2` / `InstrumentSerif-Italic.woff2` (family `Vibey Serif`, normal / italic): Instrument Serif from google/fonts, Latin subset. SIL OFL 1.1 (`InstrumentSerif-OFL.txt`).

## thunderclouds v2 faces

- `Italianno-Regular.woff2` (family `Thunder Script`): Italianno by TypeSETit from google/fonts, Latin subset, re-wrapped as WOFF2 (no glyph changes). Closest free match to the reference's elegant script line (normalised correlation 0.80 against the reference line; the next best of ~55 script faces tested scored 0.45). Drawn at ~97 % width. SIL OFL 1.1 (`Italianno-OFL.txt`). Source: https://github.com/google/fonts/tree/main/ofl/italianno
- `CormorantGaramond-SemiBold.woff2` (family `Thunder Serif`, 600): a static wght 600 instance of Cormorant Garamond, Latin subset, for the small watermark handle. SIL OFL 1.1 (`CormorantGaramond-OFL.txt`). Source: https://github.com/google/fonts/tree/main/ofl/cormorantgaramond
