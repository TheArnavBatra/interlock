import { describe, expect, it } from 'vitest';
import { ImageRejected, cropTo3x2, decode, dHash, encode, hammingHex, prepare } from './image';
import { scene, sceneJpeg } from './fixtures';

const reason = (fn: () => unknown) => {
  try { fn(); } catch (e) { if (e instanceof ImageRejected) return e.reason; throw e; }
  return 'accepted';
};

describe('preparing a generated picture', () => {
  it('crops a square picture to 3:2 and keeps a good one', () => {
    const out = prepare(sceneJpeg(1));
    expect([out.width, out.height]).toEqual([1024, 683]);
    const back = decode(out.jpeg);
    expect([back.width, back.height]).toEqual([1024, 683]);
    expect(out.hash).toMatch(/^[0-9a-f]{16}$/);
    expect(out.sha).toMatch(/^[0-9a-f]{16}$/);
  });

  it('crops away an empty sky when it can', () => {
    // The top 30% is one flat colour: the crop slides down to the detailed part.
    const px = cropTo3x2(scene(2, 1024, 1024, { flatTop: 0.3 }));
    expect(px.height).toBe(683);
    const top = px.data.subarray(0, 1024 * 4 * 5);
    let flatSky = true;
    for (let i = 0; i < top.length; i += 4) if (top[i] !== 180) { flatSky = false; break; }
    expect(flatSky).toBe(false);
  });

  it('rejects what is not a JPEG, unreadable, too small or blank', () => {
    expect(reason(() => prepare(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])))).toBe('not_jpeg');
    expect(reason(() => prepare(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0])))).toBe('unreadable');
    expect(reason(() => prepare(new Uint8Array()))).toBe('not_jpeg');
    expect(reason(() => prepare(sceneJpeg(3, 512, 512)))).toBe('too_small');
    expect(reason(() => prepare(sceneJpeg(4, 1024, 1024, { solid: [200, 190, 170] })))).toBe('blank');
  });

  it('rejects a picture with big plain areas that would make blank pieces', () => {
    expect(reason(() => prepare(sceneJpeg(5, 1536, 1024, { flatTop: 0.5 })))).toBe('flat_areas');
  });

  it('catches near-duplicates (re-encoded, slightly changed) but not different pictures', () => {
    const a = prepare(sceneJpeg(6));
    const again = encode(decode(a.jpeg), 60); // same picture, saved again at lower quality
    expect(reason(() => prepare(again, [a.hash]))).toBe('duplicate');
    expect(reason(() => prepare(sceneJpeg(7), [a.hash]))).toBe('accepted');
    expect(hammingHex(a.hash, a.hash)).toBe(0);
    expect(hammingHex('0000000000000000', 'ffffffffffffffff')).toBe(64);
    expect(dHash(scene(6))).not.toBe(dHash(scene(8)));
  });
});
