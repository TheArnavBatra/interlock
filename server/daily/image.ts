import jpeg from 'jpeg-js';
import { createHash } from 'node:crypto';

/**
 * Checking and preparing a generated picture before it can become a Daily:
 * decode, crop to 3:2 (the window with the most detail, which trims empty sky),
 * reject blank pictures and ones with flat areas a jigsaw piece would be lost in,
 * and fingerprint it so near-duplicates are caught.
 */
export interface Pixels { width: number; height: number; data: Uint8Array }

export class ImageRejected extends Error {
  constructor(public reason: 'not_jpeg' | 'unreadable' | 'too_small' | 'blank' | 'flat_areas' | 'duplicate', message?: string) {
    super(message ?? reason);
    this.name = 'ImageRejected';
  }
}

export const LIMITS = {
  minWidth: 720,
  minHeight: 480,
  /** Below this spread of brightness the picture is blank or nearly so. */
  minContrast: 18,
  /** A piece area whose average change between neighbouring pixels is below this is flat. */
  minPieceDetail: 1.6,
  /** At most this many of the 24 piece areas may be flat. */
  maxFlatPieces: 3,
  /** Pictures within this many bits (of 64) of a recent one are duplicates. */
  duplicateBits: 8,
  quality: 88,
};

export const GRID = { cols: 6, rows: 4 };

export function decode(bytes: Uint8Array, maxMegapixels = 40): Pixels {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw new ImageRejected('not_jpeg', 'Not a JPEG');
  try {
    const img = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: maxMegapixels, maxMemoryUsageInMB: 512 });
    return { width: img.width, height: img.height, data: img.data };
  } catch (e) {
    throw new ImageRejected('unreadable', `Could not read the JPEG: ${(e as Error).message}`);
  }
}

export function encode(px: Pixels, quality = LIMITS.quality): Uint8Array {
  return new Uint8Array(jpeg.encode({ width: px.width, height: px.height, data: px.data }, quality).data);
}

/** Brightness of every pixel, 0–255. */
function luma(px: Pixels): Float32Array {
  const out = new Float32Array(px.width * px.height);
  for (let i = 0, j = 0; i < out.length; i++, j += 4) out[i] = 0.299 * px.data[j] + 0.587 * px.data[j + 1] + 0.114 * px.data[j + 2];
  return out;
}

/** Average change between neighbouring pixels in a rectangle (sampled every other pixel). */
function detail(l: Float32Array, width: number, x0: number, y0: number, w: number, h: number): number {
  let sum = 0, n = 0;
  for (let y = y0; y < y0 + h - 1; y += 2) {
    for (let x = x0; x < x0 + w - 1; x += 2) {
      const i = y * width + x;
      sum += Math.abs(l[i] - l[i + 1]) + Math.abs(l[i] - l[i + width]);
      n += 2;
    }
  }
  return n ? sum / n : 0;
}

export function crop(px: Pixels, x0: number, y0: number, w: number, h: number): Pixels {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) data.set(px.data.subarray(((y0 + y) * px.width + x0) * 4, ((y0 + y) * px.width + x0 + w) * 4), y * w * 4);
  return { width: w, height: h, data };
}

/** The 3:2 window with the most detail, from five positions along the long side. */
export function cropTo3x2(px: Pixels): Pixels {
  const wide = px.width / px.height > 1.5;
  const w = wide ? Math.round(px.height * 1.5) : px.width;
  const h = wide ? px.height : Math.round(px.width / 1.5);
  if (w === px.width && h === px.height) return px;
  const l = luma(px);
  const room = wide ? px.width - w : px.height - h;
  let best = { score: -1, at: Math.round(room / 2) };
  for (let k = 0; k <= 4; k++) {
    const at = Math.round((room * k) / 4);
    const score = wide ? detail(l, px.width, at, 0, w, h) : detail(l, px.width, 0, at, w, h);
    // Ties (and near ties) go to the middle.
    if (score > best.score * 1.03 || (k === 2 && score >= best.score * 0.97)) best = { score, at };
  }
  return wide ? crop(px, best.at, 0, w, h) : crop(px, 0, best.at, w, h);
}

/**
 * Rejects a picture that won't make a good 6 × 4 jigsaw. The detail threshold is
 * set from test pictures: check it against the first real ones with
 * `npm run daily:admin -- check photo.jpg` and adjust LIMITS if needed.
 */
export function check(px: Pixels): void {
  if (px.width < LIMITS.minWidth || px.height < LIMITS.minHeight) throw new ImageRejected('too_small', `${px.width}×${px.height} is too small`);
  const l = luma(px);
  let mean = 0;
  for (const v of l) mean += v;
  mean /= l.length;
  let varSum = 0;
  for (const v of l) varSum += (v - mean) ** 2;
  if (Math.sqrt(varSum / l.length) < LIMITS.minContrast) throw new ImageRejected('blank', 'Nearly blank');
  const cw = Math.floor(px.width / GRID.cols), ch = Math.floor(px.height / GRID.rows);
  let flat = 0;
  for (let r = 0; r < GRID.rows; r++) for (let c = 0; c < GRID.cols; c++) {
    if (detail(l, px.width, c * cw, r * ch, cw, ch) < LIMITS.minPieceDetail) flat++;
  }
  if (flat > LIMITS.maxFlatPieces) throw new ImageRejected('flat_areas', `${flat} of 24 pieces would be plain`);
}

/** The numbers the checks look at, for `daily:admin check` (tuning LIMITS). */
export function measure(px: Pixels) {
  const l = luma(px);
  let mean = 0;
  for (const v of l) mean += v;
  mean /= l.length;
  let varSum = 0;
  for (const v of l) varSum += (v - mean) ** 2;
  const cw = Math.floor(px.width / GRID.cols), ch = Math.floor(px.height / GRID.rows);
  const pieces: number[] = [];
  for (let r = 0; r < GRID.rows; r++) for (let c = 0; c < GRID.cols; c++) pieces.push(+detail(l, px.width, c * cw, r * ch, cw, ch).toFixed(2));
  return { width: px.width, height: px.height, contrast: +Math.sqrt(varSum / l.length).toFixed(1), pieces, flat: pieces.filter((d) => d < LIMITS.minPieceDetail).length };
}

/** 64-bit difference hash (hex): near-identical pictures get near-identical hashes. */
export function dHash(px: Pixels): string {
  const l = luma(px);
  const W = 9, H = 8;
  const cells = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const x0 = Math.floor((x * px.width) / W), x1 = Math.floor(((x + 1) * px.width) / W);
    const y0 = Math.floor((y * px.height) / H), y1 = Math.floor(((y + 1) * px.height) / H);
    let s = 0, n = 0;
    for (let yy = y0; yy < y1; yy += 2) for (let xx = x0; xx < x1; xx += 2) { s += l[yy * px.width + xx]; n++; }
    cells[y * W + x] = s / Math.max(1, n);
  }
  let bits = 0n;
  for (let y = 0; y < H; y++) for (let x = 0; x < 8; x++) bits = (bits << 1n) | (cells[y * W + x] > cells[y * W + x + 1] ? 1n : 0n);
  return bits.toString(16).padStart(16, '0');
}

export function hammingHex(a: string, b: string): number {
  let x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let n = 0;
  while (x) { n += Number(x & 1n); x >>= 1n; }
  return n;
}

export interface Prepared { jpeg: Uint8Array; hash: string; sha: string; width: number; height: number }

/** Decode, crop to 3:2, check, and re-encode. Throws ImageRejected. */
export function prepare(bytes: Uint8Array, recentHashes: string[] = [], o: { maxMegapixels?: number } = {}): Prepared {
  const px = cropTo3x2(decode(bytes, o.maxMegapixels));
  check(px);
  const hash = dHash(px);
  const near = recentHashes.find((h) => h && hammingHex(h, hash) <= LIMITS.duplicateBits);
  if (near) throw new ImageRejected('duplicate', `Too close to a recent picture (${near})`);
  const out = encode(px);
  return { jpeg: out, hash, sha: createHash('sha256').update(out).digest('hex').slice(0, 16), width: px.width, height: px.height };
}
