// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';

// Canvas isn't drawn in tests: count draws instead.
const draws = vi.hoisted(() => [] as string[]);
vi.mock('../puzzle/gallery', async (orig) => {
  const real = await orig<typeof import('../puzzle/gallery')>();
  const fake = (id: string) => { if (!real.findGallery(id)) throw new Error('art_gone'); draws.push(id); return `data:${id}`; };
  return {
    ...real,
    galleryUrl: fake,
    galleryThumbUrl: fake,
    galleryImage: (id: string) => { fake(id); return Object.assign(document.createElement('canvas'), { width: 1800, height: 1200 }); },
  };
});
import { artUrl, artUrlAsync, isArtGone, isKnownArt, loadArt } from './art';

describe('pictures by id', () => {
  it('knows library pictures and uploads', () => {
    expect(isKnownArt('harbour-dusk')).toBe(true);
    expect(isKnownArt('upload:local:abc')).toBe(true);
    expect(isKnownArt('not-a-picture')).toBe(false);
  });

  it('an unknown id rejects as gone instead of drawing another picture', async () => {
    draws.length = 0;
    expect(artUrl('not-a-picture')).toBe('');
    await expect(artUrlAsync('not-a-picture')).rejects.toSatisfy(isArtGone);
    await expect(loadArt('not-a-picture')).rejects.toSatisfy(isArtGone);
    expect(draws).toEqual([]);
  });

  it('a known id still loads', async () => {
    const art = await loadArt('lemon-grove');
    expect(art.url).toBe('data:lemon-grove');
  });
});
