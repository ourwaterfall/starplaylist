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
