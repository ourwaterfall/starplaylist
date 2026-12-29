/**
 * Style tab picker cards: every style as one card, in one row, families kept together in library
 * order (data/styleLibrary.ts decides families and order). Pure, so it can be unit tested.
 */
import type { AspectRatio, LyricAnimationStyle } from '../types/studio';
import type { StylePreset } from './presets';
import type { StyleLibraryItem } from './styleLibrary';

export interface PickerCard {
  id: LyricAnimationStyle;
  /** Card title (the preset's own label, e.g. "kenn v1"). */
  label: string;
  /** Family the card sits under (chip + small caption). */
  groupId: string;
  groupName: string;
  /** One line shown under the row for the style in use. */
  blurb: string;
  aspectRatio: AspectRatio;
  swatchBg: string;
  swatchFg: string;
  /** Has a library example to watch (library styles only). */
  hasExample: boolean;
}

export function pickerCards(items: StyleLibraryItem[], other: StylePreset[]): PickerCard[] {
  const cards: PickerCard[] = items.map((item) => ({
    id: item.id,
    label: item.label,
    groupId: item.family.id,
    groupName: item.family.name,
    blurb: item.family.tagline,
    aspectRatio: item.aspectRatio,
    swatchBg: item.preset.swatchBg,
    swatchFg: item.preset.swatchFg,
    hasExample: true,
  }));
  for (const p of other) {
    cards.push({
      id: p.id,
      label: p.label,
      groupId: 'other',
      groupName: 'Other',
      blurb: p.summary,
      aspectRatio: (p.patch.aspectRatio as AspectRatio | undefined) ?? '16:9',
      swatchBg: p.swatchBg,
      swatchFg: p.swatchFg,
      hasExample: false,
    });
  }
  return cards;
}
