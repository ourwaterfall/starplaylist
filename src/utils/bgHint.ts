/**
 * The live preview's hint for styles that have no built-in background (thunderclouds v1 / v2): a
 * small, quiet pill at the bottom of the frame. Drawn only when the caller passes `bgHint` (the
 * editor's live preview); never in exports, library cards or thumbnails.
 */
export const BG_HINT_TEXT = 'Upload your background in the Style panel';

export function drawBgHint(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const u = Math.min(width, height);
  const px = Math.max(9, Math.round(u * 0.03));
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.font = `500 ${px}px "Inter", "Helvetica Neue", Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const tw = ctx.measureText(BG_HINT_TEXT).width;
  const ph = px * 1.9;
  const pw = tw + px * 2.2;
  const x = width / 2 - pw / 2;
  const y = height - ph - u * 0.035;
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = Math.max(1, px * 0.06);
  ctx.beginPath();
  const r = ph / 2;
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + pw, y, x + pw, y + ph, r);
  ctx.arcTo(x + pw, y + ph, x, y + ph, r);
  ctx.arcTo(x, y + ph, x, y, r);
  ctx.arcTo(x, y, x + pw, y, r);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.62)';
  ctx.fillText(BG_HINT_TEXT, width / 2, y + ph / 2 + px * 0.04);
  ctx.restore();
}
