import { mulberry32 } from '../lib/rng';

/**
 * Built-in puzzle images, drawn in code so both players get identical pixels
 * from just the id. Swap in real photos later (e.g. files in /public/gallery).
 */
export interface GalleryItem {
  id: string;
  name: string;
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
}

const W = 1800, H = 1200;

function sunsetRidge(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const rng = mulberry32(11);
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#2d1b4e');
  sky.addColorStop(0.45, '#d9546b');
  sky.addColorStop(0.75, '#f7b267');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 120; i++) {
    ctx.fillStyle = `rgba(255,255,255,${0.3 + rng() * 0.6})`;
    ctx.fillRect(rng() * w, rng() * h * 0.35, 2.5, 2.5);
  }
  ctx.fillStyle = '#ffe29a';
  ctx.beginPath();
  ctx.arc(w * 0.62, h * 0.55, h * 0.13, 0, Math.PI * 2);
  ctx.fill();
  const layers = ['#9b3d63', '#6e2a5c', '#4a1f4f', '#2a1338', '#160a22'];
  layers.forEach((color, i) => {
    let y = h * (0.5 + i * 0.1);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let x = 0; x <= w; x += 20) {
      y += (rng() - 0.5) * 40;
      y = Math.min(h * 0.95, Math.max(h * (0.4 + i * 0.08), y));
      ctx.lineTo(x, y);
    }
    ctx.lineTo(w, h);
    ctx.fill();
  });
}

function stainedGlass(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const rng = mulberry32(22);
  const palette = ['#e63946', '#f4a261', '#e9c46a', '#2a9d8f', '#264653', '#8ab17d', '#6d597a', '#b56576', '#457b9d', '#f1faee'];
  const nx = 16, ny = 11;
  const pts: [number, number][][] = [];
  for (let j = 0; j <= ny; j++) {
    pts[j] = [];
    for (let i = 0; i <= nx; i++) {
      const edge = i === 0 || j === 0 || i === nx || j === ny;
      pts[j][i] = [
        (i / nx) * w + (edge ? 0 : (rng() - 0.5) * (w / nx) * 0.7),
        (j / ny) * h + (edge ? 0 : (rng() - 0.5) * (h / ny) * 0.7),
      ];
    }
  }
  ctx.lineWidth = 7;
  ctx.strokeStyle = '#1b1b1b';
  ctx.lineJoin = 'round';
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const a = pts[j][i], b = pts[j][i + 1], c = pts[j + 1][i + 1], d = pts[j + 1][i];
      const tris = rng() < 0.5 ? [[a, b, c], [a, c, d]] : [[a, b, d], [b, c, d]];
      for (const t of tris) {
        ctx.beginPath();
        ctx.moveTo(t[0][0], t[0][1]);
        ctx.lineTo(t[1][0], t[1][1]);
        ctx.lineTo(t[2][0], t[2][1]);
        ctx.closePath();
        const cx = (t[0][0] + t[1][0] + t[2][0]) / 3, cy = (t[0][1] + t[1][1] + t[2][1]) / 3;
        const grad = ctx.createLinearGradient(cx - 60, cy - 60, cx + 60, cy + 60);
        const col = palette[Math.floor(rng() * palette.length)];
        grad.addColorStop(0, col);
        grad.addColorStop(1, shade(col, -0.25));
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.stroke();
      }
    }
  }
}

function nightGarden(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const rng = mulberry32(33);
  const bg = ctx.createRadialGradient(w * 0.5, h * 0.4, 50, w * 0.5, h * 0.5, w * 0.8);
  bg.addColorStop(0, '#1d3557');
  bg.addColorStop(1, '#0b1320');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  const colors = ['#ff6b9d', '#ffd166', '#06d6a0', '#a78bfa', '#ff9f68', '#4cc9f0', '#f72585'];
  for (let i = 0; i < 70; i++) {
    const x = rng() * w, y = rng() * h, r = 30 + rng() * 80;
    const col = colors[Math.floor(rng() * colors.length)];
    const petals = 5 + Math.floor(rng() * 4);
    const rot = rng() * Math.PI;
    // stem leaves
    ctx.fillStyle = '#2d6a4f';
    ctx.beginPath();
    ctx.ellipse(x + r * 0.6, y + r * 0.9, r * 0.5, r * 0.18, 0.6, 0, Math.PI * 2);
    ctx.fill();
    for (let p = 0; p < petals; p++) {
      const a = rot + (p / petals) * Math.PI * 2;
      ctx.fillStyle = p % 2 ? col : shade(col, -0.15);
      ctx.beginPath();
      ctx.ellipse(x + Math.cos(a) * r * 0.5, y + Math.sin(a) * r * 0.5, r * 0.5, r * 0.25, a, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#fff3b0';
    ctx.beginPath();
    ctx.arc(x, y, r * 0.2, 0, Math.PI * 2);
    ctx.fill();
  }
}

function cityLights(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const rng = mulberry32(44);
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, '#0f0c29');
  sky.addColorStop(0.6, '#302b63');
  sky.addColorStop(1, '#24243e');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  const bokeh = ['255,180,80', '255,90,140', '120,200,255', '255,240,170'];
  for (let i = 0; i < 90; i++) {
    const r = 20 + rng() * 70;
    ctx.fillStyle = `rgba(${bokeh[Math.floor(rng() * bokeh.length)]},${0.08 + rng() * 0.2})`;
    ctx.beginPath();
    ctx.arc(rng() * w, rng() * h * 0.6, r, 0, Math.PI * 2);
    ctx.fill();
  }
  let x = 0;
  while (x < w) {
    const bw = 60 + rng() * 140, bh = h * (0.25 + rng() * 0.5);
    const tone = 20 + Math.floor(rng() * 30);
    ctx.fillStyle = `rgb(${tone},${tone},${tone + 20})`;
    ctx.fillRect(x, h - bh, bw, bh);
    for (let wy = h - bh + 14; wy < h - 10; wy += 22) {
      for (let wx = x + 10; wx < x + bw - 14; wx += 18) {
        if (rng() < 0.45) {
          ctx.fillStyle = rng() < 0.7 ? '#ffd27a' : '#9ad1ff';
          ctx.fillRect(wx, wy, 9, 12);
        }
      }
    }
    x += bw + 4;
  }
  ctx.fillStyle = '#f5f3ce';
  ctx.beginPath();
  ctx.arc(w * 0.82, h * 0.16, 60, 0, Math.PI * 2);
  ctx.fill();
}

function shade(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  const f = (c: number) => Math.max(0, Math.min(255, Math.round(c * (1 + amt))));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}

export const GALLERY: GalleryItem[] = [
  { id: 'sunset-ridge', name: 'Sunset ridge', draw: sunsetRidge },
  { id: 'stained-glass', name: 'Stained glass', draw: stainedGlass },
  { id: 'night-garden', name: 'Night garden', draw: nightGarden },
  { id: 'city-lights', name: 'City lights', draw: cityLights },
];

const cache = new Map<string, HTMLCanvasElement>();

export function galleryImage(id: string): HTMLCanvasElement {
  const hit = cache.get(id);
  if (hit) return hit;
  const item = GALLERY.find((g) => g.id === id) ?? GALLERY[0];
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  item.draw(canvas.getContext('2d')!, W, H);
  cache.set(id, canvas);
  return canvas;
}
