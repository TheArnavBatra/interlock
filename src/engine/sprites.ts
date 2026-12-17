import type { Cut } from './cut';

/**
 * Pre-cut sprites (spec §4 render): each piece is the art clipped by its path, drawn once
 * to its own image with the resting shadow baked in (--shadow-piece: 0 2px 2px, 28%).
 * The 1px seam outline is drawn live in SVG so it can change colour.
 */
export interface Sprite {
  url: string;
  /** Sprite placement relative to the cell top-left, in table units. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Average colour, for the colour filters. */
  hue: number;
  sat: number;
  light: number;
}

/** Extra room for the baked shadow, in table units. */
const SHADOW_ROOM = 5;

export async function makeSprites(img: CanvasImageSource, imgW: number, cut: Cut): Promise<Sprite[]> {
  const { cw, ch, pad, boardW, boardH } = cut;
  const room = pad + SHADOW_ROOM;
  // Resolution follows the art, capped so 500 pieces stay light.
  const q = Math.min(3, Math.max(1.5, (imgW / boardW) * 1.1));
  const w = cw + 2 * room, h = ch + 2 * room;
  const pw = Math.ceil(w * q), ph = Math.ceil(h * q);

  const piece = document.createElement('canvas');
  piece.width = pw;
  piece.height = ph;
  const pctx = piece.getContext('2d', { willReadFrequently: true })!;

  const pending: Promise<Sprite>[] = [];
  for (const shape of cut.pieces) {
    // 1. Art clipped to the outline.
    pctx.setTransform(1, 0, 0, 1, 0, 0);
    pctx.clearRect(0, 0, pw, ph);
    pctx.setTransform(q, 0, 0, q, room * q, room * q);
    pctx.save();
    pctx.clip(new Path2D(shape.d));
    pctx.drawImage(img, -shape.col * cw, -shape.row * ch, boardW, boardH);
    pctx.restore();
    const color = averageColor(pctx, pw, ph);

    // 2. Same image with the resting shadow underneath.
    const sprite = document.createElement('canvas');
    sprite.width = pw;
    sprite.height = ph;
    const sctx = sprite.getContext('2d')!;
    sctx.shadowColor = 'rgba(60,40,20,0.28)';
    sctx.shadowBlur = 2 * q;
    sctx.shadowOffsetY = 2 * q;
    sctx.drawImage(piece, 0, 0);

    // Encoding runs off the main thread, so start them all and wait once.
    pending.push(new Promise<Sprite>((res) => sprite.toBlob((b) => {
      res({ url: URL.createObjectURL(b!), x: -room, y: -room, w, h, ...color });
    }, 'image/png')));
  }
  return Promise.all(pending);
}

export function releaseSprites(sprites: Sprite[]) {
  for (const s of sprites) URL.revokeObjectURL(s.url);
}

function averageColor(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const data = ctx.getImageData(0, 0, w, h).data;
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < data.length; i += 16) {
    if (data[i + 3] < 200) continue;
    r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
  }
  if (!n) return { hue: 0, sat: 0, light: 0 };
  r /= n * 255; g /= n * 255; b /= n * 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const light = (max + min) / 2;
  const sat = d === 0 ? 0 : d / (1 - Math.abs(2 * light - 1));
  let hue = 0;
  if (d) {
    if (max === r) hue = ((g - b) / d) % 6;
    else if (max === g) hue = (b - r) / d + 2;
    else hue = (r - g) / d + 4;
    hue = (hue * 60 + 360) % 360;
  }
  return { hue, sat, light };
}
