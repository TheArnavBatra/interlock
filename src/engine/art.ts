import { findGallery, galleryImage, galleryThumbUrl, galleryUrl } from '../puzzle/gallery';
import { editionOfId } from '../lib/daily';

/** The picture a room is cut from: a built-in gallery id, or "upload:<url>" for a player's photo. */
export interface Art {
  source: HTMLCanvasElement | HTMLImageElement;
  width: number;
  height: number;
  url: string;
}

export const isUpload = (puzzleId: string) => puzzleId.startsWith('upload:');
export const LOCAL_UPLOAD = 'interlock:local:upload:';

/** True for a picture this version of the app can draw or fetch. */
export const isKnownArt = (puzzleId: string) => isUpload(puzzleId) || !!findGallery(puzzleId);

/**
 * A Daily's picture is stored on the server (made ahead by the daily job) or, if
 * none was ready when its day began, drawn here from its number. The backend says
 * which: the resolver returns a loadable address, or null for "drawn". If it
 * can't be reached the picture fails to load rather than guessing, so partners
 * never see different pictures.
 */
let dailyResolver: ((edition: number) => Promise<string | null>) | null = null;
export function setDailyResolver(fn: (edition: number) => Promise<string | null>) { dailyResolver = fn; }
const dailyArt = new Map<number, Promise<string | null>>();
function resolveDaily(edition: number): Promise<string | null> {
  let p = dailyArt.get(edition);
  if (!p) {
    p = dailyResolver ? dailyResolver(edition) : Promise.resolve(null);
    p.catch(() => dailyArt.delete(edition));
    dailyArt.set(edition, p);
  }
  return p;
}

/** The address stored in the puzzle id: a gallery image, a local photo, or a photo's storage address ('' if unknown). */
function storedUrl(puzzleId: string): string {
  if (!isKnownArt(puzzleId)) return '';
  if (editionOfId(puzzleId)) return ''; // a Daily is resolved first (artUrlAsync)
  if (!isUpload(puzzleId)) return galleryThumbUrl(puzzleId);
  const rest = puzzleId.slice('upload:'.length);
  return rest.startsWith('local:') ? localStorage.getItem(LOCAL_UPLOAD + rest.slice(6)) ?? '' : rest;
}

/**
 * Uploaded photos are private: the backend fetches one as the signed-in player and
 * hands back a local address for it. Without a backend hook the stored address is used.
 */
let fetchUpload: ((storedUrl: string) => Promise<string>) | null = null;
export function setUploadFetcher(fn: (storedUrl: string) => Promise<string>) { fetchUpload = fn; }

const urls = new Map<string, Promise<string>>();
const readyUrls = new Map<string, string>();

/** True for the error a deleted photo or an unknown picture gives ('art_gone'), so screens can say so. */
export const isArtGone = (e: unknown) => e instanceof Error && e.message === 'art_gone';

/** A loadable address for the puzzle's picture. Rejects with 'art_gone' if the photo was deleted. */
export function artUrlAsync(puzzleId: string): Promise<string> {
  let p = urls.get(puzzleId);
  if (!p) {
    const stored = storedUrl(puzzleId);
    const remote = isUpload(puzzleId) && fetchUpload && /^https?:/.test(stored);
    const edition = editionOfId(puzzleId);
    p = (edition ? resolveDaily(edition).then((u) => u ?? galleryThumbUrl(puzzleId))
      : !stored && (isUpload(puzzleId) || !isKnownArt(puzzleId)) ? Promise.reject(new Error('art_gone'))
      : remote ? fetchUpload!(stored) : Promise.resolve(stored)).then((u) => { readyUrls.set(puzzleId, u); return u; });
    p.catch(() => urls.delete(puzzleId));
    urls.set(puzzleId, p);
  }
  return p;
}

/** The address if it's ready now ('' for a private photo still loading). */
export function artUrl(puzzleId: string): string {
  if (readyUrls.has(puzzleId)) return readyUrls.get(puzzleId)!;
  const stored = storedUrl(puzzleId);
  return (isUpload(puzzleId) && fetchUpload && /^https?:/.test(stored)) || editionOfId(puzzleId) ? '' : stored;
}

const cache = new Map<string, Promise<Art>>();

export function loadArt(puzzleId: string): Promise<Art> {
  let p = cache.get(puzzleId);
  if (!p) {
    const edition = editionOfId(puzzleId);
    const drawn = () => {
      const c = galleryImage(puzzleId);
      return { source: c, width: c.width, height: c.height, url: galleryUrl(puzzleId) };
    };
    p = !isKnownArt(puzzleId) ? Promise.reject(new Error('art_gone'))
      : edition ? resolveDaily(edition).then((src) => (src ? image(src) : drawn()))
      : isUpload(puzzleId) ? artUrlAsync(puzzleId).then(image)
      : Promise.resolve().then(drawn);
    p.catch(() => cache.delete(puzzleId));
    cache.set(puzzleId, p);
  }
  return p;
}

function image(src: string): Promise<Art> {
  return new Promise<Art>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve({ source: img, width: img.naturalWidth, height: img.naturalHeight, url: img.src });
    img.onerror = () => reject(new Error('art_failed'));
    img.src = src;
  });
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
