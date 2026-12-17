import { galleryImage, galleryUrl } from '../puzzle/gallery';

/** The picture a room is cut from: a built-in gallery id, or "upload:<url>" for a player's photo. */
export interface Art {
  source: HTMLCanvasElement | HTMLImageElement;
  width: number;
  height: number;
  url: string;
}

export const isUpload = (puzzleId: string) => puzzleId.startsWith('upload:');
export const LOCAL_UPLOAD = 'interlock:local:upload:';

export function artUrl(puzzleId: string): string {
  if (!isUpload(puzzleId)) return galleryUrl(puzzleId);
  const rest = puzzleId.slice('upload:'.length);
  return rest.startsWith('local:') ? localStorage.getItem(LOCAL_UPLOAD + rest.slice(6)) ?? '' : rest;
}

const cache = new Map<string, Promise<Art>>();

export function loadArt(puzzleId: string): Promise<Art> {
  let p = cache.get(puzzleId);
  if (!p) {
    p = isUpload(puzzleId)
      ? new Promise<Art>((resolve, reject) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => resolve({ source: img, width: img.naturalWidth, height: img.naturalHeight, url: img.src });
          img.onerror = () => { cache.delete(puzzleId); reject(new Error('art_failed')); };
          img.src = artUrl(puzzleId);
        })
      : Promise.resolve().then(() => {
          const c = galleryImage(puzzleId);
          return { source: c, width: c.width, height: c.height, url: galleryUrl(puzzleId) };
        });
    cache.set(puzzleId, p);
  }
  return p;
}

/** Average colour of every cell, from the picture shrunk to one pixel per piece. */
export function cellColors(art: Art, cols: number, rows: number) {
  const c = document.createElement('canvas');
  c.width = cols;
  c.height = rows;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(art.source, 0, 0, cols, rows);
  const d = ctx.getImageData(0, 0, cols, rows).data;
  return Array.from({ length: cols * rows }, (_, i) => hsl(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]));
}

export function hsl(r: number, g: number, b: number) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const light = (max + min) / 2;
  const d = max - min;
  if (!d) return { hue: 0, sat: 0, light };
  const sat = d / (1 - Math.abs(2 * light - 1));
  let hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  hue = (hue * 60 + 360) % 360;
  return { hue, sat, light };
}
