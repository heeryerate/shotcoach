import type { RGBAImage } from './detect';

/**
 * The longest side detection works at. Every threshold in detect.ts was tuned on
 * pictures 680–780 px wide, and some steps work in pixels (the closing, the
 * smallest region), so a large picture (a phone screenshot is 2500+ px) is shrunk
 * to this size first. The review screen still draws the sharp original.
 */
export const DETECT_SIDE = 900;

/**
 * Shrink a picture so its longest side is at most `maxSide`, averaging every
 * source pixel that falls in each output pixel (no canvas: the same in every
 * browser and in tests). A picture already small enough comes back as is.
 */
export function shrink(img: RGBAImage, maxSide = DETECT_SIDE): RGBAImage {
  const { width: W, height: H, data } = img;
  const k = maxSide / Math.max(W, H);
  if (k >= 1) return img;
  const w = Math.max(1, Math.round(W * k));
  const h = Math.max(1, Math.round(H * k));
  const out = new Uint8ClampedArray(w * h * 4);
  const fx = W / w;
  const fy = H / h;
  for (let y = 0; y < h; y++) {
    const sy0 = Math.floor(y * fy);
    const sy1 = Math.max(sy0 + 1, Math.min(H, Math.floor((y + 1) * fy)));
    for (let x = 0; x < w; x++) {
      const sx0 = Math.floor(x * fx);
      const sx1 = Math.max(sx0 + 1, Math.min(W, Math.floor((x + 1) * fx)));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = sy0; sy < sy1; sy++)
        for (let sx = sx0; sx < sx1; sx++) {
          const i = 4 * (sy * W + sx);
          r += data[i];
          g += data[i + 1];
          b += data[i + 2];
          a += data[i + 3];
        }
      const n = (sy1 - sy0) * (sx1 - sx0);
      const o = 4 * (y * w + x);
      out[o] = r / n;
      out[o + 1] = g / n;
      out[o + 2] = b / n;
      out[o + 3] = a / n;
    }
  }
  return { width: w, height: h, data: out };
}
