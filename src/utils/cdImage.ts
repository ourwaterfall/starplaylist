/**
 * The picture printed on the spinning disc of the CD styles (primo v1 CD, thunderclouds v1, riri v1,
 * sir.erok v2).
 *
 * Order, first one that exists:
 *  1. the style's own "CD image" (`cdImageId` in its nested settings: a photo stored on the device);
 *  2. the style's first background photo (`backgroundPhotoIds[0]`; for thunderclouds v1 also its
 *     uploaded background photo);
 *  3. the song's cover art (the app keeps none today: there is no cover field on a project);
 *  4. a built-in default print: a night skyline (drawn in code, the same on every device and in
 *     the export).
 *
 * The App loads (1)/(2) as the disc photo (`backdropPhotos[0]`), the same list the preview, the
 * export and the library thumbnails pass to the renderers; the renderers fall back to (4).
 */
import type { LyricAnimationStyle, LyricStyleConfig } from '../types/studio';
import { newCanvas, type ScratchCanvas } from './scratchCanvas';

export const CD_IMAGE_STYLES: readonly LyricAnimationStyle[] = ['primo-v1', 'thunderclouds-v1', 'riri-v1', 'sir-erok-v2'];

export function isCdImageStyle(id: string | undefined | null): boolean {
  return (CD_IMAGE_STYLES as readonly string[]).includes(String(id));
}

type CdField = 'primo' | 'thunder1' | 'riri' | 'sirErokV2';
function fieldOf(id: string | undefined | null): CdField | null {
  if (id === 'primo-v1') return 'primo';
  if (id === 'thunderclouds-v1') return 'thunder1';
  if (id === 'riri-v1') return 'riri';
  if (id === 'sir-erok-v2') return 'sirErokV2';
  return null;
}

/** The style's dedicated CD image asset id ('' when none). */
export function cdImageIdOf(style: Partial<LyricStyleConfig> | null | undefined): string {
  const f = fieldOf(style?.animationStyle);
  if (!f) return '';
  const nested = (style as Record<string, unknown>)[f] as { cdImageId?: unknown } | undefined;
  return typeof nested?.cdImageId === 'string' ? nested.cdImageId : '';
}

/** Every CD image id a style map holds (any CD style's nested settings), for "is this photo still used". */
export function cdImageIdsIn(style: Partial<LyricStyleConfig> | null | undefined): string[] {
  const out: string[] = [];
  for (const f of ['primo', 'thunder1', 'riri', 'sirErokV2'] as const) {
    const nested = (style as Record<string, unknown> | null | undefined)?.[f] as { cdImageId?: unknown } | undefined;
    if (typeof nested?.cdImageId === 'string' && nested.cdImageId) out.push(nested.cdImageId);
  }
  return out;
}

/** Photo ids to load for the disc: the CD image, else the first background photo. */
export function discPhotoIds(style: Partial<LyricStyleConfig> | null | undefined): string[] {
  const own = cdImageIdOf(style);
  if (own) return [own];
  return (style?.backgroundPhotoIds ?? []).slice(0, 1);
}

/** Style patch that sets (or clears, with '') the active CD style's CD image. */
export function cdImagePatch(style: LyricStyleConfig, id: string): Partial<LyricStyleConfig> {
  const f = fieldOf(style.animationStyle);
  if (!f) return {};
  const cur = ((style as unknown as Record<string, unknown>)[f] ?? {}) as Record<string, unknown>;
  return { [f]: { ...cur, cdImageId: id } } as Partial<LyricStyleConfig>;
}

// ---- Built-in default print ---------------------------------------------------------------------

/** Pseudo random 0..1 from an integer (deterministic). */
function rnd(i: number): number {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

let defaultArt: ScratchCanvas | null = null;
export const CD_DEFAULT_ART_ID = 'cd-default-print';
const ART = 640;

/**
 * The default disc print: a night skyline under a dusk sky (stars, a soft moon, lit windows), so the
 * spin reads at a glance and it still looks like a picture in black and white. Drawn once in code,
 * cached; deterministic, so the preview, the export and the thumbnails match.
 */
export function getCdDefaultArt(): ScratchCanvas | null {
  if (defaultArt) return defaultArt;
  const c = newCanvas(ART, ART);
  const ctx = c?.getContext('2d') as CanvasRenderingContext2D | null;
  if (!c || !ctx) return null;
  const S = ART;
  const horizon = S * 0.7;
  // sky
  const sky = ctx.createLinearGradient(0, 0, 0, horizon);
  sky.addColorStop(0, '#070B22');
  sky.addColorStop(0.45, '#2A1B55');
  sky.addColorStop(0.8, '#8C3F78');
  sky.addColorStop(1, '#E58A6E');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, S, S);
  // stars
  for (let i = 0; i < 160; i++) {
    const x = rnd(i * 2 + 1) * S;
    const y = rnd(i * 2 + 2) * horizon * 0.85;
    const r = 0.6 + 1.6 * rnd(i + 500) ** 3;
    ctx.fillStyle = `rgba(255,255,255,${(0.35 + 0.6 * rnd(i + 900)).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // moon with a soft glow
  const mx = S * 0.7;
  const my = S * 0.27;
  const mr = S * 0.075;
  const glow = ctx.createRadialGradient(mx, my, mr * 0.8, mx, my, mr * 4);
  glow.addColorStop(0, 'rgba(255,236,214,0.45)');
  glow.addColorStop(1, 'rgba(255,236,214,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(mx - mr * 4, my - mr * 4, mr * 8, mr * 8);
  const moon = ctx.createRadialGradient(mx - mr * 0.3, my - mr * 0.3, mr * 0.1, mx, my, mr);
  moon.addColorStop(0, '#FFF8EC');
  moon.addColorStop(1, '#F1D2B4');
  ctx.fillStyle = moon;
  ctx.beginPath();
  ctx.arc(mx, my, mr, 0, Math.PI * 2);
  ctx.fill();
  // haze over the horizon
  const haze = ctx.createLinearGradient(0, horizon - S * 0.12, 0, horizon + S * 0.04);
  haze.addColorStop(0, 'rgba(255,170,150,0)');
  haze.addColorStop(1, 'rgba(255,170,150,0.35)');
  ctx.fillStyle = haze;
  ctx.fillRect(0, horizon - S * 0.12, S, S * 0.16);
  // skyline: two rows of towers, lit windows on the front row
  const row = (front: boolean, seed: number) => {
    let x = -S * 0.02;
    let i = 0;
    while (x < S) {
      const w = S * (front ? 0.06 + 0.07 * rnd(seed + i * 3) : 0.05 + 0.05 * rnd(seed + i * 3));
      const h = S * (front ? 0.1 + 0.26 * rnd(seed + i * 3 + 1) : 0.16 + 0.2 * rnd(seed + i * 3 + 1));
      const top = horizon + S * (front ? 0.14 : 0.02) - h;
      ctx.fillStyle = front ? '#06060D' : '#1A1430';
      ctx.fillRect(x, top, w, S - top);
      if (front) {
        const cols = Math.max(2, Math.floor(w / (S * 0.016)));
        const rows = Math.floor((S - top) / (S * 0.024));
        for (let r = 1; r < rows; r++) {
          for (let k = 0; k < cols; k++) {
            if (rnd(seed + i * 131 + r * 17 + k * 7) < 0.62) continue;
            ctx.fillStyle = rnd(seed + i * 71 + r * 5 + k) < 0.5 ? 'rgba(255,214,140,0.9)' : 'rgba(255,240,205,0.75)';
            ctx.fillRect(x + (k + 0.3) * (w / cols), top + r * S * 0.024, (w / cols) * 0.4, S * 0.011);
          }
        }
      }
      x += w + S * (front ? 0.006 : 0.002);
      i++;
    }
  };
  row(false, 7000);
  row(true, 3000);
  defaultArt = c;
  return c;
}

/** The default print as a disc source ({ id, image }), or null when no canvas can be made. */
export function cdDefaultSource(): { id: string; image: CanvasImageSource & { width: number; height: number } } | null {
  const art = getCdDefaultArt();
  return art ? { id: CD_DEFAULT_ART_ID, image: art as unknown as CanvasImageSource & { width: number; height: number } } : null;
}
