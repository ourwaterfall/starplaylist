/**
 * Primo v2 (kinetic-flip) shows exactly ONE lyric row on screen at a time: the current line only,
 * never wrapped onto 2 or 3 stacked rows and never with the previous/next line. When a line is too
 * wide for the frame at the chosen text size, the size shrinks just enough for the whole line to
 * fit on one row. The size is worked out from the FULL line (not the words revealed so far) so the
 * text never jumps in size while it builds word by word.
 */
export function fitSingleRowFontPx(
  measureAtPx: (text: string, px: number) => number,
  fullText: string,
  basePx: number,
  maxWidth: number,
  minPx = 14
): number {
  const text = String(fullText || '').trim();
  const base = Math.max(minPx, Math.round(basePx));
  if (!text || !(maxWidth > 0)) return base;
  const w = measureAtPx(text, base);
  if (!(w > maxWidth)) return base;
  // Text width scales linearly with font size; one proportional step, then a safety loop for
  // rounding and kerning.
  let px = Math.max(minPx, Math.floor((base * maxWidth) / w));
  let guard = 0;
  while (px > minPx && measureAtPx(text, px) > maxWidth && guard < 40) {
    px -= 1;
    guard += 1;
  }
  return px;
}

/** The single row Primo v2 draws: the words of the current line revealed so far, joined on one row. */
export function primoV2VisibleRow(
  parts: string[],
  wordStarts: Array<number | undefined>,
  timeSec: number
): string {
  if (parts.length === 0) return '';
  const built: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const s = wordStarts[i];
    if (i === 0 || s === undefined || timeSec >= s) built.push(parts[i]);
    else break;
  }
  return built.join(' ') || parts[0];
}
