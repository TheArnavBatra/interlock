/** Part of a photo to keep, as fractions (0–1) of its width and height. */
export interface CropRect { x: number; y: number; w: number; h: number }

/**
 * Crop a photo, then shrink it so its long side is at most `max` px, as a JPEG
 * (spec: uploads ≤ 2400px).
 */
export async function downscale(file: File, max: number, quality = 0.88, crop?: CropRect): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions);
  const r = crop ?? { x: 0, y: 0, w: 1, h: 1 };
  const sx = r.x * bitmap.width, sy = r.y * bitmap.height;
  const sw = r.w * bitmap.width, sh = r.h * bitmap.height;
  const k = Math.min(1, max / Math.max(sw, sh));
  const c = document.createElement('canvas');
  c.width = Math.round(sw * k);
  c.height = Math.round(sh * k);
  c.getContext('2d')!.drawImage(bitmap, sx, sy, sw, sh, 0, 0, c.width, c.height);
  bitmap.close();
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('encode_failed'))), 'image/jpeg', quality));
}
