import { describe, expect, it } from 'vitest';
import { GIFEncoder } from 'gifenc';
import { gifWithComment, pngWithText, readEmbedded, readGifComment, readPngText } from '../src/embed';

// smallest valid PNG (1×1, grey)
const PNG = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg=='),
  (c) => c.charCodeAt(0),
);
const TEXT = JSON.stringify({ version: 1, table: '9ft', balls: [{ id: 0, x: 1, y: 0.5 }], shot: { aimDeg: 3 } }).repeat(4); // > 255 bytes

describe('scenario embedded in pictures', () => {
  it('PNG: round trip, the picture stays valid (IEND last)', () => {
    const out = pngWithText(PNG, TEXT);
    expect(readPngText(out)).toBe(TEXT);
    expect(new TextDecoder().decode(out.subarray(out.length - 8, out.length - 4))).toBe('IEND');
    expect(readPngText(PNG)).toBeNull();
  });
  it('GIF: round trip through a real two-frame gifenc file', () => {
    const g = GIFEncoder();
    const px = new Uint8Array(16).fill(1);
    g.writeFrame(px, 4, 4, { palette: [[0, 0, 0], [255, 255, 255]], delay: 50 });
    g.writeFrame(px, 4, 4, { delay: 50 });
    g.finish();
    const gif = g.bytes();
    const out = gifWithComment(gif, TEXT);
    expect(readGifComment(out)).toBe(TEXT);
    expect(out[out.length - 1]).toBe(0x3b);
    expect(readGifComment(gif)).toBeNull();
    expect(readEmbedded(out)).toBe(TEXT);
  });
});
