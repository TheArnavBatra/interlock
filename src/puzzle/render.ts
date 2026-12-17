import type { Cut } from './cut';
import type { PuzzleState } from './state';

export interface PieceArt {
  canvas: HTMLCanvasElement;
  /** Average hue 0–360 (grey ≈ 0), used by sort-to-tray. */
  hue: number;
}

export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

/** Render every piece once to its own small canvas: image clipped to the outline, plus a bevel. */
export function makePieceArt(img: CanvasImageSource, imgW: number, cut: Cut): PieceArt[] {
  const { cw, ch, pad, width, height } = cut;
  // Bitmap resolution follows the source image, capped to keep memory sane at 200 pieces.
  const q = Math.min(2.5, Math.max(1, imgW / width));
  const bw = Math.ceil((cw + 2 * pad) * q);
  const bh = Math.ceil((ch + 2 * pad) * q);

  return cut.pieces.map((piece) => {
    const canvas = document.createElement('canvas');
    canvas.width = bw;
    canvas.height = bh;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.scale(q, q);
    ctx.translate(pad - piece.col * cw, pad - piece.row * ch);

    ctx.save();
    ctx.clip(piece.path);
    ctx.drawImage(img, 0, 0, width, height);
    // Bevel: light top-left, dark bottom-right, clipped to the inside of the piece.
    ctx.lineWidth = 2.2;
    ctx.translate(0.8, 0.8);
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.stroke(piece.path);
    ctx.translate(-1.6, -1.6);
    ctx.strokeStyle = 'rgba(0,0,0,0.4)';
    ctx.stroke(piece.path);
    ctx.restore();

    ctx.lineWidth = 0.6;
    ctx.strokeStyle = 'rgba(0,0,0,0.35)';
    ctx.stroke(piece.path);

    return { canvas, hue: averageHue(ctx, bw, bh) };
  });
}

function averageHue(ctx: CanvasRenderingContext2D, w: number, h: number): number {
  const data = ctx.getImageData(0, 0, w, h).data;
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < data.length; i += 16) {
    if (data[i + 3] < 200) continue;
    r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
  }
  if (!n) return 0;
  r /= n * 255; g /= n * 255; b /= n * 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d < 0.06) return 0; // greys together at the front of the colours
  let hue: number;
  if (max === r) hue = ((g - b) / d) % 6;
  else if (max === g) hue = (b - r) / d + 2;
  else hue = (r - g) / d + 4;
  return ((hue * 60 + 360) % 360) + 1;
}

const FELT = '#1f4a40';
let felt: HTMLCanvasElement | null = null;

/** Small tile of speckled fibres, drawn once. */
function feltTexture(): HTMLCanvasElement {
  if (felt) return felt;
  felt = document.createElement('canvas');
  felt.width = felt.height = 160;
  const ctx = felt.getContext('2d')!;
  for (let i = 0; i < 2200; i++) {
    const light = Math.random() < 0.5;
    ctx.fillStyle = light ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.06)';
    const x = Math.random() * 160, y = Math.random() * 160, a = Math.random() * Math.PI;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    ctx.fillRect(0, 0, 2 + Math.random() * 3, 0.8);
    ctx.restore();
  }
  return felt;
}

export interface DrawOptions {
  ghost: boolean;
  /** Chunk being dragged locally: drawn lifted with a shadow. */
  lifted: number | null;
}

export function drawScene(
  ctx: CanvasRenderingContext2D,
  viewW: number,
  viewH: number,
  dpr: number,
  cam: Camera,
  state: PuzzleState,
  art: PieceArt[],
  img: CanvasImageSource,
  opts: DrawOptions,
) {
  const { cut } = state;
  // Felt mat, textured in screen space so the weave doesn't zoom.
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = FELT;
  ctx.fillRect(0, 0, viewW, viewH);
  ctx.fillStyle = ctx.createPattern(feltTexture(), 'repeat')!;
  ctx.fillRect(0, 0, viewW, viewH);
  ctx.setTransform(dpr * cam.zoom, 0, 0, dpr * cam.zoom, dpr * cam.x, dpr * cam.y);

  // Frame: a slightly darker inset where the picture goes.
  ctx.fillStyle = 'rgba(8, 28, 24, 0.35)';
  ctx.fillRect(0, 0, cut.width, cut.height);
  if (opts.ghost) {
    ctx.globalAlpha = 0.22;
    ctx.drawImage(img, 0, 0, cut.width, cut.height);
    ctx.globalAlpha = 1;
  }
  ctx.strokeStyle = 'rgba(238, 242, 234, 0.3)';
  ctx.lineWidth = 1.5 / cam.zoom;
  ctx.setLineDash([6 / cam.zoom, 5 / cam.zoom]);
  ctx.strokeRect(0, 0, cut.width, cut.height);
  ctx.setLineDash([]);

  // Tray label
  ctx.fillStyle = 'rgba(238, 242, 234, 0.35)';
  ctx.font = `600 ${Math.round(cut.ch * 0.3)}px 'Figtree Variable', system-ui, sans-serif`;
  ctx.fillText('Tray', state.tray.x, state.tray.y - cut.ch * 0.6);

  // Pieces, chunk by chunk
  const byGroup = new Map<number, number[]>();
  for (const p of state.pieces) {
    const list = byGroup.get(p.group);
    if (list) list.push(p.id); else byGroup.set(p.group, [p.id]);
  }
  const bw = cut.cw + 2 * cut.pad, bh = cut.ch + 2 * cut.pad;
  for (const g of state.drawOrder()) {
    const ids = byGroup.get(g);
    if (!ids) continue;
    const lifted = g === opts.lifted;
    if (lifted) {
      ctx.shadowColor = 'rgba(0,0,0,0.5)';
      ctx.shadowBlur = 14 * cam.zoom;
      ctx.shadowOffsetY = 6 * cam.zoom;
    }
    for (const id of ids) {
      const p = state.pieces[id];
      ctx.drawImage(art[id].canvas, p.x - cut.pad, p.y - cut.pad, bw, bh);
    }
    if (lifted) {
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
    }
  }
}

/** Top-most loose-or-placed chunk under a world point, or null. */
export function hitTest(
  hitCtx: CanvasRenderingContext2D,
  state: PuzzleState,
  wx: number,
  wy: number,
): number | null {
  const { cut } = state;
  const order = state.drawOrder();
  for (let i = order.length - 1; i >= 0; i--) {
    const g = order[i];
    for (const p of state.pieces) {
      if (p.group !== g) continue;
      if (wx < p.x - cut.pad || wx > p.x + cut.cw + cut.pad) continue;
      if (wy < p.y - cut.pad || wy > p.y + cut.ch + cut.pad) continue;
      const shape = cut.pieces[p.id];
      const lx = wx - p.x + shape.col * cut.cw;
      const ly = wy - p.y + shape.row * cut.ch;
      if (hitCtx.isPointInPath(shape.path, lx, ly)) return g;
    }
  }
  return null;
}

/** Camera that fits every piece in view. */
export function fitCamera(state: PuzzleState, viewW: number, viewH: number): Camera {
  const { cut } = state;
  let minX = 0, minY = 0, maxX = cut.width, maxY = cut.height;
  for (const p of state.pieces) {
    minX = Math.min(minX, p.x - cut.pad);
    minY = Math.min(minY, p.y - cut.pad);
    maxX = Math.max(maxX, p.x + cut.cw + cut.pad);
    maxY = Math.max(maxY, p.y + cut.ch + cut.pad);
  }
  const margin = 24;
  const zoom = Math.min((viewW - 2 * margin) / (maxX - minX), (viewH - 2 * margin) / (maxY - minY));
  return {
    zoom,
    x: (viewW - (maxX - minX) * zoom) / 2 - minX * zoom,
    y: (viewH - (maxY - minY) * zoom) / 2 - minY * zoom,
  };
}
