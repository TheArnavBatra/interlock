/** Shrink a photo so its long side is at most `max` px, as a JPEG (spec: uploads ≤ 2400px). */
export async function downscale(file: File, max: number, quality = 0.88): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions);
  const k = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bitmap.width * k);
  c.height = Math.round(bitmap.height * k);
  c.getContext('2d')!.drawImage(bitmap, 0, 0, c.width, c.height);
  bitmap.close();
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('encode_failed'))), 'image/jpeg', quality));
}

/** Photos this device uploaded, newest first, for "Your photos". */
const KEY = 'interlock:uploads';
export function myUploads(): string[] {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; }
}
export function rememberUpload(puzzleId: string) {
  localStorage.setItem(KEY, JSON.stringify([puzzleId, ...myUploads().filter((p) => p !== puzzleId)].slice(0, 24)));
}
