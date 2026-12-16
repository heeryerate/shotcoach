/**
 * The scenario rides inside exported pictures, so importing a ShotCoach PNG or
 * GIF restores the exact layout and shot: a PNG `tEXt` chunk (keyword
 * "ShotCoach") and a GIF comment extension ("ShotCoach:" + JSON). Pure, on bytes.
 * Apps that re-encode pictures (some chat apps) drop it; import then falls back
 * to reading the picture.
 */
const KEY = 'ShotCoach';
const enc = new TextEncoder();
const dec = new TextDecoder();

// ---------------- PNG ----------------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10];
const isPng = (b: Uint8Array) => b.length > 8 && PNG_SIG.every((v, i) => b[i] === v);
const u32 = (b: Uint8Array, o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;

/** The PNG with a tEXt chunk (keyword "ShotCoach") inserted before IEND. */
export function pngWithText(png: Uint8Array, text: string): Uint8Array {
  if (!isPng(png)) return png;
  const body = new Uint8Array([...enc.encode(KEY), 0, ...enc.encode(text)]);
  const typeAndData = new Uint8Array([...enc.encode('tEXt'), ...body]);
  const chunk = new Uint8Array(12 + body.length);
  const dv = new DataView(chunk.buffer);
  dv.setUint32(0, body.length);
  chunk.set(typeAndData, 4);
  dv.setUint32(8 + body.length, crc32(typeAndData));
  // IEND is the last 12 bytes
  const cut = png.length - 12;
  const out = new Uint8Array(png.length + chunk.length);
  out.set(png.subarray(0, cut), 0);
  out.set(chunk, cut);
  out.set(png.subarray(cut), cut + chunk.length);
  return out;
}

export function readPngText(png: Uint8Array): string | null {
  if (!isPng(png)) return null;
  let o = 8;
  while (o + 12 <= png.length) {
    const len = u32(png, o);
    const type = dec.decode(png.subarray(o + 4, o + 8));
    if (type === 'tEXt') {
      const data = png.subarray(o + 8, o + 8 + len);
      const z = data.indexOf(0);
      if (z > 0 && dec.decode(data.subarray(0, z)) === KEY) return dec.decode(data.subarray(z + 1));
    }
    if (type === 'IEND') break;
    o += 12 + len;
  }
  return null;
}

// ---------------- GIF ----------------
const isGif = (b: Uint8Array) => b.length > 13 && dec.decode(b.subarray(0, 3)) === 'GIF';

/** The GIF with a comment extension ("ShotCoach:" + text) before the trailer. */
export function gifWithComment(gif: Uint8Array, text: string): Uint8Array {
  if (!isGif(gif) || gif[gif.length - 1] !== 0x3b) return gif;
  const data = enc.encode(`${KEY}:${text}`);
  const blocks: number[] = [0x21, 0xfe];
  for (let i = 0; i < data.length; i += 255) {
    const part = data.subarray(i, i + 255);
    blocks.push(part.length, ...part);
  }
  blocks.push(0);
  const out = new Uint8Array(gif.length + blocks.length);
  out.set(gif.subarray(0, gif.length - 1), 0);
  out.set(blocks, gif.length - 1);
  out[out.length - 1] = 0x3b;
  return out;
}

export function readGifComment(gif: Uint8Array): string | null {
  if (!isGif(gif)) return null;
  const subBlocks = (o: number): [Uint8Array, number] => {
    const parts: number[] = [];
    while (o < gif.length && gif[o] !== 0) {
      const n = gif[o];
      for (let k = 1; k <= n; k++) parts.push(gif[o + k]);
      o += n + 1;
    }
    return [new Uint8Array(parts), o + 1];
  };
  let o = 13;
  const flags = gif[10];
  if (flags & 0x80) o += 3 * (1 << ((flags & 7) + 1)); // global colour table
  while (o < gif.length) {
    const b = gif[o];
    if (b === 0x3b) break;
    if (b === 0x21) {
      const label = gif[o + 1];
      const [data, next] = subBlocks(o + 2);
      if (label === 0xfe) {
        const s = dec.decode(data);
        if (s.startsWith(`${KEY}:`)) return s.slice(KEY.length + 1);
      }
      o = next;
    } else if (b === 0x2c) {
      const f = gif[o + 9];
      o += 10;
      if (f & 0x80) o += 3 * (1 << ((f & 7) + 1)); // local colour table
      o += 1; // LZW minimum code size
      o = subBlocks(o)[1];
    } else break;
  }
  return null;
}

/** The embedded scenario text of a ShotCoach PNG or GIF, if any. */
export function readEmbedded(bytes: Uint8Array): string | null {
  return readPngText(bytes) ?? readGifComment(bytes);
}
