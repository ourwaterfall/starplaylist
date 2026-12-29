/**
 * Primo v2 (kinetic-flip) Big word font (2026-12-29): the style font (default, unchanged look) or any
 * bundled big-word face / uploaded font, each name drawn in its own face. Writes style.bigWordFont,
 * the key the renderer reads (primoV2BigFont.ts).
 */
import React from 'react';
import type { LyricStyleConfig } from '../types/studio';
import type { UserFont } from '../utils/fontStore';
import { PRIMO_BIG_FONT_LINE, primoV2BigFontId } from '../utils/primoV2BigFont';
import { formatCanvasFontStack } from '../utils/fonts';
import { BigFontPicker } from './ourplaylistControls';

/** The style patch a pick sends through onUpdateStyle. */
export function primoBigFontPatch(v: string): Partial<LyricStyleConfig> {
  return { bigWordFont: v };
}

export function PrimoBigFontControl(p: { style: LyricStyleConfig; onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void; userFonts?: UserFont[]; onUploadFont?: (file: File) => void }) {
  const lineFam = p.style.fontFamily || 'Coolvetica';
  return (
    <BigFontPicker
      id="primo2-big-font"
      label="Big word font"
      value={primoV2BigFontId(p.style)}
      onChange={(v) => p.onUpdateStyle(primoBigFontPatch(v))}
      userFonts={p.userFonts}
      onUploadFont={p.onUploadFont}
      extra={[[PRIMO_BIG_FONT_LINE, `${lineFam} (style font)`, formatCanvasFontStack(lineFam, p.style.customFontFamily)]]}
    />
  );
}
