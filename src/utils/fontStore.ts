/**
 * User-uploaded fonts (TTF / OTF / WOFF / WOFF2), registered with the FontFace API and kept in the
 * local asset store so they come back on the next visit. Lets the user load their own licensed
 * Arial Narrow file, which cannot be bundled.
 */
import { createAssetId, listAssets, saveAsset } from './assetStore';

export interface UserFont {
  id: string;
  /** CSS family name the font is registered under (used in canvas font strings). */
  family: string;
  /** Friendly label (file name without extension). */
  label: string;
}

const FONT_EXT = /\.(ttf|otf|woff2?|)$/i;
const registered = new Map<string, UserFont>();

export function isFontFile(file: File): boolean {
  return /\.(ttf|otf|woff2?)$/i.test(file.name) || /font|sfnt|opentype|truetype|woff/i.test(file.type);
}

function familyFor(label: string, id: string): string {
  const clean = label.replace(/[^A-Za-z0-9 _-]/g, '').trim().slice(0, 40) || 'Font';
  return `${clean} (${id.slice(-4)})`;
}

async function register(id: string, label: string, blob: Blob): Promise<UserFont | null> {
  if (typeof FontFace === 'undefined' || typeof document === 'undefined') return null;
  const family = familyFor(label, id);
  try {
    const face = new FontFace(family, await blob.arrayBuffer(), { weight: '100 900', style: 'normal' });
    await face.load();
    document.fonts.add(face);
    const f = { id, family, label };
    registered.set(id, f);
    return f;
  } catch {
    return null;
  }
}

/** Reads an uploaded file, checks it really is a font, registers it and stores it locally. */
export async function addUserFont(file: File): Promise<UserFont> {
  if (!isFontFile(file)) throw new Error('Choose a .ttf, .otf, .woff or .woff2 font file.');
  if (file.size > 15 * 1024 * 1024) throw new Error('That font file is over 15 MB.');
  const id = createAssetId('font');
  const label = file.name.replace(FONT_EXT, '') || 'Custom font';
  const font = await register(id, label, file);
  if (!font) throw new Error('This browser could not read that font file.');
  await saveAsset({ id, kind: 'font', blob: file, name: label, mimeType: file.type || 'font/ttf', savedAt: Date.now() });
  return font;
}

/** Re-registers every stored font (call once at start-up). */
export async function restoreUserFonts(): Promise<UserFont[]> {
  const stored = await listAssets('font');
  const out: UserFont[] = [];
  for (const a of stored) {
    const hit = registered.get(a.id);
    if (hit) {
      out.push(hit);
      continue;
    }
    const f = await register(a.id, a.name, a.blob);
    if (f) out.push(f);
  }
  return out;
}
