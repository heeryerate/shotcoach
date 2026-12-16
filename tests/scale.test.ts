import { describe, expect, it } from 'vitest';
import { shrink } from '../src/imageImport/scale';

const flat = (w: number, h: number, rgb: [number, number, number]) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([...rgb, 255], 4 * i);
  return { width: w, height: h, data };
};

describe('shrink', () => {
  it('brings the longest side down to the limit and keeps the aspect', () => {
    const s = shrink(flat(2556, 1179, [10, 20, 30]), 900);
    expect(s.width).toBe(900);
    expect(s.height).toBe(Math.round((1179 * 900) / 2556));
  });

  it('keeps a flat colour', () => {
    const s = shrink(flat(1000, 500, [40, 170, 50]), 300);
    for (const i of [0, 1234, s.width * s.height - 1]) expect([...s.data.slice(4 * i, 4 * i + 4)]).toEqual([40, 170, 50, 255]);
  });

  it('averages the pixels it merges', () => {
    // a 1-pixel black/white checkerboard halved: mid grey
    const w = 400;
    const img = flat(w, w, [0, 0, 0]);
    for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) if ((x + y) % 2) img.data.set([255, 255, 255, 255], 4 * (y * w + x));
    const s = shrink(img, 200);
    expect(s.data[0]).toBeGreaterThan(125);
    expect(s.data[0]).toBeLessThan(130);
  });

  it('returns a picture already small enough as it is', () => {
    const img = flat(800, 600, [1, 2, 3]);
    expect(shrink(img, 900)).toBe(img);
  });
});
