import { mulberry32 } from '../../src/lib/rng';
import { encode, type Pixels } from './image';

/**
 * Stand-in pictures for tests, so no test ever calls Cloudflare: a busy
 * illustration-like scene (overlapping shapes with texture), or pictures that
 * must be rejected. Drawn deterministically from a seed.
 */
export function scene(seed: number, width = 1024, height = 1024, opts: { flatTop?: number; solid?: [number, number, number] } = {}): Pixels {
  const rng = mulberry32(seed);
  const data = new Uint8Array(width * height * 4);
  const fill = (x0: number, y0: number, x1: number, y1: number, c: number[]) => {
    for (let y = Math.max(0, y0); y < Math.min(height, y1); y++) for (let x = Math.max(0, x0); x < Math.min(width, x1); x++) {
      const i = (y * width + x) * 4;
      data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255;
    }
  };
  fill(0, 0, width, height, opts.solid ?? [Math.floor(rng() * 255), Math.floor(rng() * 255), Math.floor(rng() * 255)]);
  if (!opts.solid) {
    for (let k = 0; k < 900; k++) {
      const w = 8 + Math.floor(rng() * 70), h = 8 + Math.floor(rng() * 70);
      const x = Math.floor(rng() * width), y = Math.floor(rng() * height);
      fill(x, y, x + w, y + h, [Math.floor(rng() * 255), Math.floor(rng() * 255), Math.floor(rng() * 255)]);
    }
    // Painterly texture everywhere.
    for (let i = 0; i < data.length; i += 4) {
      const n = Math.floor((rng() - 0.5) * 30);
      for (let c = 0; c < 3; c++) data[i + c] = Math.max(0, Math.min(255, data[i + c] + n));
    }
  }
  if (opts.flatTop) fill(0, 0, width, Math.round(height * opts.flatTop), [180, 200, 230]);
  return { width, height, data };
}

export const sceneJpeg = (seed: number, width?: number, height?: number, opts?: Parameters<typeof scene>[3]) =>
  encode(scene(seed, width, height, opts), 90);

/** A fake Cloudflare reply carrying a JPEG, the way the REST API wraps results. */
export const cloudflareReply = (bytes: Uint8Array, status = 200) =>
  new Response(JSON.stringify({ result: { image: Buffer.from(bytes).toString('base64') }, success: true, errors: [], messages: [] }), {
    status, headers: { 'Content-Type': 'application/json' },
  });
