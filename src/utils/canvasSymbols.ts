import { vibeySymbol, VIBEY_SYMBOL_IDS } from './vibeySymbols';
import type { BottomSymbolId } from '../types/studio';

const TAU = Math.PI * 2;

/**
 * How a bottom symbol mirrors on each step (flipPoseWith): a shape with a left and a right (note,
 * bolt, moon, flame) flips left-right; a symmetric one turns by half its rotational period (the star
 * by half a point, the cross by 45 deg, a heart / crown / butterfly turns over) so every step shows.
 */
export function bottomSymbolFlipShape(id: BottomSymbolId | string): { directional: boolean; period: number } {
  switch (resolveBottomSymbolId(id)) {
    case 'music-note':
    case 'note':
    case 'bolt':
    case 'moon':
    case 'flame':
    case 'shootingstar':
    case 'rocket':
    case 'key':
    case 'cupid':
    case 'sailboat':
    case 'swan':
    case 'lighthouse':
    case 'feather':
    case 'leaf':
    case 'arrow':
    case 'mic':
    case 'pick':
    case 'palm':
      return { directional: true, period: TAU };
    case 'star':
    case 'starfish':
    case 'blossom':
      return { directional: false, period: TAU / 5 };
    case 'sparkle':
    case 'cross':
      return { directional: false, period: TAU / 4 };
    case 'flower':
    case 'daisy':
    case 'star6':
    case 'hexagram':
    case 'asterisk':
      return { directional: false, period: TAU / 6 };
    case 'helm':
    case 'star8':
    case 'starburst':
      return { directional: false, period: TAU / 8 };
    case 'sun':
    case 'rays':
      return { directional: false, period: TAU / 10 };
    case 'diamond':
    case 'infinity':
    case 'vinyl':
    case 'ring':
    case 'eclipse':
    case 'lock':
    case 'cassette':
    case 'hourglass':
    case 'balloon':
    case 'brokenheart':
    case 'gift':
      return { directional: false, period: Math.PI };
    default:
      return { directional: false, period: TAU }; // heart, crown, butterfly, and the other one-off shapes
  }
}

function drawRoundedStarPath(ctx: CanvasRenderingContext2D, points: number, outerR: number, innerR: number) {
  ctx.beginPath();
  const step = Math.PI / points;
  const total = points * 2;
  const verts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < total; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = i * step - Math.PI / 2;
    verts.push({ x: Math.cos(angle) * r, y: Math.sin(angle) * r });
  }
  const roundness = 0.24;
  for (let i = 0; i < total; i++) {
    const prev = verts[(i - 1 + total) % total];
    const curr = verts[i];
    const next = verts[(i + 1) % total];
    const startX = curr.x + (prev.x - curr.x) * roundness;
    const startY = curr.y + (prev.y - curr.y) * roundness;
    const endX = curr.x + (next.x - curr.x) * roundness;
    const endY = curr.y + (next.y - curr.y) * roundness;
    if (i === 0) ctx.moveTo(startX, startY);
    else ctx.lineTo(startX, startY);
    ctx.quadraticCurveTo(curr.x, curr.y, endX, endY);
  }
  ctx.closePath();
}

/**
 * Bottom symbols drawn from the shared shapes (their ids are the shapes' ids). 2026-12-29: the old
 * 13 shared ids that showed a broken glyph are gone; the picker now offers complete new drawings.
 */
export const SHARED_SHAPE_SYMBOLS = [
  'planet',
  'rose', 'tulip', 'lotus', 'blossom', 'leaf', 'palm', 'cactus', 'mushroom', 'sprout', 'shell', 'starfish', 'wave',
  'moonphases', 'eclipse', 'galaxy', 'shootingstar', 'constellation', 'rocket', 'ufo', 'atom', 'cupid', 'bow', 'key', 'lock',
  'tiara', 'diamondring', 'hourglass', 'watch', 'compass', 'anchor', 'helm', 'sailboat', 'lighthouse',
  'balloon', 'gift', 'champagne', 'cocktail', 'teacup', 'icecream', 'lollipop', 'strawberry', 'peach', 'lemon', 'macaron', 'cupcake',
  'headphones', 'mic', 'cassette', 'pick', 'speaker', 'signal', 'wand', 'potion', 'crystalball', 'candle', 'lantern', 'bulb',
  'sparkles', 'brokenheart', 'rainbow', 'feather', 'swan',
  'note', 'drop', 'gem', 'twinkle', 'wing', 'ankh', 'horus', 'daisy', 'arrow', 'ring', 'star6', 'star8', 'rays', 'hexagram', 'starburst', 'asterisk',
] as const;
const SHARED_SHAPE_IDS = new Set<string>(SHARED_SHAPE_SYMBOLS.filter((id) => VIBEY_SYMBOL_IDS.includes(id)));

/** Old bottom-symbol ids that were removed on 2026-12-29: a saved project still loads, on the closest symbol. */
export const LEGACY_BOTTOM_SYMBOLS: Record<string, BottomSymbolId> = {
  moonstar: 'moon',
  star4: 'sparkle',
  clover: 'flower',
  cherry: 'strawberry',
  cloud: 'moon',
  snowflake: 'twinkle',
  lips: 'heart',
  eye: 'horus',
  smiley: 'sun',
  spiral: 'galaxy',
  peace: 'rainbow',
  comet: 'shootingstar',
  yinyang: 'eclipse',
};
/** The bottom symbol to draw for an id, mapping removed legacy ids to their closest remaining symbol. */
export function resolveBottomSymbolId(id: BottomSymbolId | string | null | undefined): BottomSymbolId | 'none' {
  if (!id) return 'none';
  return (LEGACY_BOTTOM_SYMBOLS[id] ?? id) as BottomSymbolId;
}

export function drawBottomSymbol(
  ctx: CanvasRenderingContext2D,
  rawSymbol: BottomSymbolId | string,
  cx: number,
  cy: number,
  size: number,
  color: string,
  angleRad: number,
  scale = 1,
  outlined = false,
  mirrored = false
) {
  const symbol = resolveBottomSymbolId(rawSymbol);
  if (!symbol || symbol === 'none') return;
  const r = Math.max(6, size * 0.5);

  ctx.save();
  ctx.translate(cx, cy);
  // 'Mirror symbols on each step': x-scale -1 about the symbol's own centre; scale(-1,1).rotate(-a)
  // == rotate(a).scale(-1,1), the mirrored shape at screen angle a (opSymbolFlip.ts)
  if (mirrored) ctx.scale(-1, 1);
  ctx.rotate(mirrored ? -angleRad : angleRad);
  ctx.scale(scale, scale);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.6, r * 0.17);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const paintPath = () => {
    if (outlined) ctx.stroke();
    else ctx.fill();
  };

  switch (symbol) {
    case 'star':
      drawRoundedStarPath(ctx, 5, r * 1.05, r * 0.48);
      paintPath();
      break;

    case 'sparkle':
      ctx.beginPath();
      ctx.moveTo(0, -r * 1.1);
      ctx.quadraticCurveTo(r * 0.14, -r * 0.14, r * 1.08, 0);
      ctx.quadraticCurveTo(r * 0.14, r * 0.14, 0, r * 1.1);
      ctx.quadraticCurveTo(-r * 0.14, r * 0.14, -r * 1.08, 0);
      ctx.quadraticCurveTo(-r * 0.14, -r * 0.14, 0, -r * 1.1);
      ctx.closePath();
      paintPath();
      break;

    case 'heart':
      ctx.beginPath();
      ctx.moveTo(0, r * 0.88);
      ctx.bezierCurveTo(-r * 1.15, r * 0.18, -r * 1.15, -r * 0.88, -r * 0.46, -r * 0.88);
      ctx.bezierCurveTo(-r * 0.14, -r * 0.88, 0, -r * 0.56, 0, -r * 0.42);
      ctx.bezierCurveTo(0, -r * 0.56, r * 0.14, -r * 0.88, r * 0.46, -r * 0.88);
      ctx.bezierCurveTo(r * 1.15, -r * 0.88, r * 1.15, r * 0.18, 0, r * 0.88);
      ctx.closePath();
      paintPath();
      break;

    case 'diamond':
      ctx.beginPath();
      ctx.moveTo(0, -r * 1.04);
      ctx.lineTo(r * 0.78, 0);
      ctx.lineTo(0, r * 1.04);
      ctx.lineTo(-r * 0.78, 0);
      ctx.closePath();
      paintPath();
      break;

    case 'music-note':
      ctx.beginPath();
      ctx.ellipse(-r * 0.25, r * 0.52, r * 0.36, r * 0.26, -0.35, 0, Math.PI * 2);
      paintPath();
      if (outlined) ctx.strokeRect(r * 0.02, -r * 0.85, Math.max(2, r * 0.2), r * 1.38);
      else ctx.fillRect(r * 0.02, -r * 0.85, Math.max(2, r * 0.2), r * 1.38);
      ctx.beginPath();
      ctx.moveTo(r * 0.12, -r * 0.85);
      ctx.quadraticCurveTo(r * 0.92, -r * 0.55, r * 0.68, -r * 0.02);
      ctx.quadraticCurveTo(r * 0.58, -r * 0.32, r * 0.12, -r * 0.48);
      ctx.closePath();
      paintPath();
      break;

    case 'flower':
      for (let i = 0; i < 6; i++) {
        ctx.save();
        ctx.rotate((i * Math.PI) / 3);
        ctx.beginPath();
        ctx.ellipse(0, -r * 0.54, r * 0.28, r * 0.42, 0, 0, Math.PI * 2);
        paintPath();
        ctx.restore();
      }
      if (!outlined) {
        ctx.globalCompositeOperation = 'destination-out';
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.22, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalCompositeOperation = 'source-over';
      }
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.18, 0, Math.PI * 2);
      paintPath();
      break;

    case 'bolt':
      ctx.beginPath();
      ctx.moveTo(r * 0.22, -r * 1.05);
      ctx.lineTo(-r * 0.62, r * 0.08);
      ctx.lineTo(-r * 0.04, r * 0.08);
      ctx.lineTo(-r * 0.28, r * 1.05);
      ctx.lineTo(r * 0.62, -r * 0.12);
      ctx.lineTo(r * 0.04, -r * 0.12);
      ctx.closePath();
      paintPath();
      break;

    case 'moon':
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.92, 0.45, Math.PI * 2 - 0.45, false);
      ctx.arc(r * 0.36, -r * 0.12, r * 0.72, Math.PI * 2 - 0.7, 0.7, true);
      ctx.closePath();
      paintPath();
      break;

    case 'vinyl':
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.96, 0, Math.PI * 2);
      if (outlined) {
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.28, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.arc(0, 0, r * 0.28, 0, Math.PI * 2, true);
        ctx.fill('evenodd');
      }
      ctx.save();
      ctx.lineWidth = Math.max(1, r * 0.09);
      ctx.globalAlpha = 0.45;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.66, -0.5, 0.85);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.66, Math.PI - 0.5, Math.PI + 0.85);
      ctx.stroke();
      ctx.restore();
      break;

    case 'cross':
      for (let i = 0; i < 4; i++) {
        ctx.save();
        ctx.rotate((i * Math.PI) / 2);
        ctx.beginPath();
        ctx.roundRect(-r * 0.22, -r * 0.98, r * 0.44, r * 0.98, r * 0.16);
        paintPath();
        ctx.restore();
      }
      break;

    case 'crown':
      ctx.beginPath();
      ctx.moveTo(-r * 0.92, r * 0.58);
      ctx.lineTo(-r * 0.92, -r * 0.36);
      ctx.lineTo(-r * 0.36, r * 0.12);
      ctx.lineTo(0, -r * 0.64);
      ctx.lineTo(r * 0.36, r * 0.12);
      ctx.lineTo(r * 0.92, -r * 0.36);
      ctx.lineTo(r * 0.92, r * 0.58);
      ctx.closePath();
      paintPath();
      if (outlined) ctx.strokeRect(-r * 0.88, r * 0.7, r * 1.76, r * 0.18);
      else ctx.fillRect(-r * 0.88, r * 0.7, r * 1.76, r * 0.18);
      break;

    case 'sun':
      drawRoundedStarPath(ctx, 10, r * 1.04, r * 0.68);
      paintPath();
      break;

    case 'butterfly':
      for (const dir of [-1, 1]) {
        ctx.save();
        ctx.scale(dir, 1);
        ctx.beginPath();
        ctx.ellipse(r * 0.48, -r * 0.26, r * 0.48, r * 0.38, -0.45, 0, Math.PI * 2);
        paintPath();
        ctx.beginPath();
        ctx.ellipse(r * 0.38, r * 0.36, r * 0.34, r * 0.26, 0.35, 0, Math.PI * 2);
        paintPath();
        ctx.restore();
      }
      ctx.beginPath();
      ctx.ellipse(0, 0, r * 0.14, r * 0.64, 0, 0, Math.PI * 2);
      paintPath();
      break;

    case 'flame':
      ctx.beginPath();
      ctx.moveTo(0, -r * 1.05);
      ctx.bezierCurveTo(r * 0.6, -r * 0.5, r * 0.96, r * 0.08, r * 0.68, r * 0.64);
      ctx.bezierCurveTo(r * 0.46, r * 1.04, -r * 0.46, r * 1.04, -r * 0.68, r * 0.64);
      ctx.bezierCurveTo(-r * 0.96, r * 0.08, -r * 0.45, -r * 0.35, -r * 0.22, -r * 0.56);
      ctx.bezierCurveTo(-r * 0.15, -r * 0.34, 0, -r * 0.35, 0, -r * 1.05);
      ctx.closePath();
      paintPath();
      break;

    case 'infinity':
      ctx.lineWidth = Math.max(2.5, r * 0.26);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(r * 0.42, -r * 0.72, r * 1.15, -r * 0.6, r * 1.04, 0);
      ctx.bezierCurveTo(r * 0.94, r * 0.6, r * 0.35, r * 0.72, 0, 0);
      ctx.bezierCurveTo(-r * 0.35, -r * 0.72, -r * 0.94, -r * 0.6, -r * 1.04, 0);
      ctx.bezierCurveTo(-r * 1.15, r * 0.6, -r * 0.42, r * 0.72, 0, 0);
      ctx.stroke();
      break;

    default: {
      // 2026-12-29: the newer bottom symbols are the shared symbol shapes (vibeySymbols.ts, unit box)
      if (!SHARED_SHAPE_IDS.has(symbol)) break;
      const def = vibeySymbol(symbol);
      ctx.beginPath();
      for (const c of def.cmds) {
        if (c[0] === 'M') ctx.moveTo(c[1] * r, c[2] * r);
        else if (c[0] === 'L') ctx.lineTo(c[1] * r, c[2] * r);
        else if (c[0] === 'C') ctx.bezierCurveTo(c[1] * r, c[2] * r, c[3] * r, c[4] * r, c[5] * r, c[6] * r);
        else ctx.closePath();
      }
      if (outlined) {
        ctx.lineWidth = Math.max(1.2, r * 0.11);
        ctx.stroke();
      } else ctx.fill(def.rule);
      break;
    }
  }

  ctx.restore();
}
