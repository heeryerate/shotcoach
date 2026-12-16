/**
 * Table and ball detection in a picture of a pool table. Pure (no DOM): it
 * works on any `{ width, height, data }` RGBA buffer.
 *
 * 1. Pockets are the most reliable landmarks: dark holes around the table.
 *    Every 4 + 2 combination of dark regions is scored by how well the two side
 *    pockets fall on the long rails once the four corners are mapped onto our
 *    table, which also tells the long axis.
 * 2. The four corner pockets give the cloth-plane perspective map. The camera's
 *    focal length follows from it (principal point at the image centre), so
 *    balls are mapped at their centre height R, not at cloth level.
 * 3. Balls are compact regions that differ from the cloth colour, sized like a
 *    ball at that spot. Only the cue ball and the 8 are numbered: other colours
 *    depend on the ball set, so they are left for the user ("?").
 */
import type { Table } from '../physics/table';
import { applyH, invertH, solveHomography, type Homography, type Pt } from './homography';

export interface RGBAImage {
  width: number;
  height: number;
  data: Uint8ClampedArray | Uint8Array;
}

/** The four corner pockets that anchor the map, in this order. */
export const CORNER_IDS = ['BL', 'BR', 'TR', 'TL'] as const;
export type CornerId = (typeof CORNER_IDS)[number];

export interface ImgBall {
  /** image position of the ball centre */
  x: number;
  y: number;
  /** image radius */
  r: number;
  /** finer radius from the area (rows of the ball only, so a contact shadow below is left out); for sizing the table */
  rArea?: number;
  /** 0 = cue, 1..15, or null = not known yet */
  id: number | null;
  /** likely numbers by colour, best first */
  guesses: number[];
  /** fractions of white, of (non-cloth) colour, and of dark on the ball */
  white?: number;
  colour?: number;
  dark?: number;
}

export interface Detection {
  /** image positions of the corner pockets BL, BR, TR, TL (null: not found, a default is used) */
  corners: Pt[];
  found: boolean;
  balls: ImgBall[];
}

// ---------------- colour helpers ----------------
const lumAt = (d: RGBAImage['data'], i: number) => 0.299 * d[4 * i] + 0.587 * d[4 * i + 1] + 0.114 * d[4 * i + 2];
const chromaAt = (d: RGBAImage['data'], i: number) => {
  const r = d[4 * i];
  const g = d[4 * i + 1];
  const b = d[4 * i + 2];
  return Math.max(r, g, b) - Math.min(r, g, b);
};
function hueAt(d: RGBAImage['data'], i: number): number {
  return hueOf(d[4 * i], d[4 * i + 1], d[4 * i + 2]);
}
function hueOf(r8: number, g8: number, b8: number): number {
  const r = r8 / 255;
  const g = g8 / 255;
  const b = b8 / 255;
  const mx = Math.max(r, g, b);
  const c = mx - Math.min(r, g, b);
  if (c === 0) return 0;
  const h = mx === r ? ((g - b) / c) % 6 : mx === g ? (b - r) / c + 2 : (r - g) / c + 4;
  return (h * 60 + 360) % 360;
}

// ---------------- connected components ----------------
interface Comp {
  n: number;
  cx: number;
  cy: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  pixels: number[];
}

function components(mask: Uint8Array, W: number, H: number, keepPixels: boolean, minN = 1): Comp[] {
  const seen = new Uint8Array(W * H);
  const out: Comp[] = [];
  const stack: number[] = [];
  for (let s = 0; s < W * H; s++) {
    if (!mask[s] || seen[s]) continue;
    seen[s] = 1;
    stack.push(s);
    const c: Comp = { n: 0, cx: 0, cy: 0, x0: W, y0: H, x1: -1, y1: -1, pixels: [] };
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % W;
      const y = (p - x) / W;
      c.n++;
      c.cx += x;
      c.cy += y;
      if (x < c.x0) c.x0 = x;
      if (x > c.x1) c.x1 = x;
      if (y < c.y0) c.y0 = y;
      if (y > c.y1) c.y1 = y;
      if (keepPixels) c.pixels.push(p);
      if (x > 0 && mask[p - 1] && !seen[p - 1]) (seen[p - 1] = 1), stack.push(p - 1);
      if (x < W - 1 && mask[p + 1] && !seen[p + 1]) (seen[p + 1] = 1), stack.push(p + 1);
      if (y > 0 && mask[p - W] && !seen[p - W]) (seen[p - W] = 1), stack.push(p - W);
      if (y < H - 1 && mask[p + W] && !seen[p + W]) (seen[p + W] = 1), stack.push(p + W);
    }
    if (c.n < minN) continue;
    c.cx /= c.n;
    c.cy /= c.n;
    out.push(c);
  }
  return out;
}

// ---------------- camera / mapping ----------------
const pocketCenter = (table: Table, id: string): Pt => {
  const p = table.pockets.find((q) => q.id === id)!;
  return [p.center.x, p.center.y];
};

export interface TableMapping {
  /** image point → table point (balls: at their centre height) */
  toTable: (p: Pt) => Pt;
  /** table point (ball centre height) → image point */
  toImage: (p: Pt) => Pt;
  /** image radius of a ball at a table point */
  ballRadius: (p: Pt) => number;
  /** the cloth plane (z = 0) map, table → image, for outlines */
  cloth: Homography;
}

/**
 * The map defined by the four corner pockets (BL, BR, TR, TL image points).
 * With a usable focal-length estimate, balls are mapped on the plane z = R.
 */
export function tableMapping(corners: Pt[], table: Table, R: number, imgW: number, imgH: number): TableMapping | null {
  const world = CORNER_IDS.map((id) => pocketCenter(table, id));
  const H0 = solveHomography(world, corners);
  if (!H0) return null;
  let HR = H0;
  // focal length from r1 ⟂ r2 (square pixels, principal point at the image centre)
  const cx = imgW / 2;
  const cy = imgH / 2;
  const col = (j: number) => [H0[j] - cx * H0[6 + j], H0[3 + j] - cy * H0[6 + j], H0[6 + j]];
  const a1 = col(0);
  const a2 = col(1);
  const a3 = col(2);
  const f2 = -(a1[0] * a2[0] + a1[1] * a2[1]) / (a1[2] * a2[2]);
  if (Number.isFinite(f2) && f2 > 1e-6) {
    const f = Math.sqrt(f2);
    const k = (v: number[]) => [v[0] / f, v[1] / f, v[2]];
    const r1 = k(a1);
    const r2 = k(a2);
    let t = k(a3);
    let lam = 2 / (Math.hypot(...r1) + Math.hypot(...r2));
    if (t[2] * lam < 0) lam = -lam; // the table is in front of the camera
    const R1 = r1.map((v) => v * lam);
    const R2 = r2.map((v) => v * lam);
    t = t.map((v) => v * lam);
    const r3 = [R1[1] * R2[2] - R1[2] * R2[1], R1[2] * R2[0] - R1[0] * R2[2], R1[0] * R2[1] - R1[1] * R2[0]];
    const c3 = [0, 1, 2].map((i) => R * r3[i] + t[i]);
    // back to pixels: K [r1 r2 c3]
    const Kc = (v: number[]) => [f * v[0] + cx * v[2], f * v[1] + cy * v[2], v[2]];
    const k1 = Kc(R1);
    const k2 = Kc(R2);
    const k3 = Kc(c3);
    const m = [k1[0], k2[0], k3[0], k1[1], k2[1], k3[1], k1[2], k2[2], k3[2]];
    if (Math.abs(m[8]) > 1e-12) HR = m.map((v) => v / m[8]);
  }
  const inv = invertH(HR);
  const toImage = (p: Pt) => applyH(HR, p);
  return {
    toTable: (p) => applyH(inv, p),
    toImage,
    ballRadius: (p) => {
      const c = toImage(p);
      const a = toImage([p[0] + R, p[1]]);
      const b = toImage([p[0], p[1] + R]);
      return Math.max(Math.hypot(a[0] - c[0], a[1] - c[1]), Math.hypot(b[0] - c[0], b[1] - c[1]));
    },
    cloth: H0,
  };
}

// ---------------- pockets → corners ----------------
const shoelace = (q: Pt[]) => q.reduce((s, p, i) => s + p[0] * q[(i + 1) % q.length][1] - q[(i + 1) % q.length][0] * p[1], 0) / 2;

function isConvex(q: Pt[]): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = q[i];
    const [bx, by] = q[(i + 1) % 4];
    const [cx, cy] = q[(i + 2) % 4];
    const z = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
    if (Math.abs(z) < 1e-9) return false;
    if (sign === 0) sign = Math.sign(z);
    else if (Math.sign(z) !== sign) return false;
  }
  return true;
}

/** Dark, pocket-sized regions that do not touch the picture edge (and pass `keep`, e.g. near the cloth's edge). */
function pocketCandidates(img: RGBAImage, keep: (p: Pt) => boolean = () => true): Pt[] {
  const { width: W, height: H, data } = img;
  const mask = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) if (lumAt(data, i) < 45) mask[i] = 1;
  const minN = Math.max(20, (W * H) / 20000);
  const maxN = (W * H) / 150;
  return components(mask, W, H, false, minN)
    .filter((c) => c.n <= maxN && c.x0 > 0 && c.y0 > 0 && c.x1 < W - 1 && c.y1 < H - 1)
    .filter((c) => {
      const w = c.x1 - c.x0 + 1;
      const h = c.y1 - c.y0 + 1;
      return w / h < 6 && h / w < 3 && c.n / (w * h) > 0.3 && keep([c.cx, c.cy]);
    })
    .sort((a, b) => b.n - a.n)
    .slice(0, 16)
    .map((c) => [c.cx, c.cy] as Pt);
}

/**
 * The corner pockets (BL, BR, TR, TL) among the candidates: the convex four
 * whose map puts two other candidates on the side pockets. The head end (BL,
 * TL) is the end nearer the camera (lower in the picture).
 */
export function findCorners(cands: Pt[], table: Table): Pt[] | null {
  const n = cands.length;
  if (n < 4) return null;
  const world = CORNER_IDS.map((id) => pocketCenter(table, id));
  const sides = [pocketCenter(table, 'BS'), pocketCenter(table, 'TS')];
  const tol = table.W * 0.12;
  let best: { err: number; q: Pt[] } | null = null;
  for (let a = 0; a < n; a++)
    for (let b = a + 1; b < n; b++)
      for (let c = b + 1; c < n; c++)
        for (let d = c + 1; d < n; d++) {
          let q = [cands[a], cands[b], cands[c], cands[d]];
          const mx = q.reduce((s, p) => s + p[0], 0) / 4;
          const my = q.reduce((s, p) => s + p[1], 0) / 4;
          q.sort((p, r) => Math.atan2(p[1] - my, p[0] - mx) - Math.atan2(r[1] - my, r[0] - mx));
          if (!isConvex(q)) continue;
          // seen from above, the table's counter-clockwise order is clockwise in y-down pixels
          if (shoelace(q) > 0) q = [q[0], q[3], q[2], q[1]];
          const rest = cands.filter((p) => !q.includes(p));
          for (let rot = 0; rot < 4; rot++) {
            const qq = [0, 1, 2, 3].map((i) => q[(i + rot) % 4]);
            const H = solveHomography(qq, world);
            if (!H) continue;
            let err = 0;
            for (const s of sides) {
              let m = Infinity;
              for (const p of rest) {
                const w = applyH(H, p);
                m = Math.min(m, Math.hypot(w[0] - s[0], w[1] - s[1]));
              }
              err += m;
            }
            if (err < 2 * tol && (!best || err < best.err)) best = { err, q: qq };
          }
        }
  if (!best) return null;
  const q = best.q;
  // head end nearer the camera: if BL/TL sit above BR/TR in the picture, turn 180°
  if (q[0][1] + q[3][1] < q[1][1] + q[2][1]) return [q[2], q[3], q[0], q[1]];
  return q;
}

/** A sensible starting quad when no pockets are found: an inset rectangle. */
export function defaultCorners(W: number, H: number): Pt[] {
  return [
    [W * 0.15, H * 0.85],
    [W * 0.85, H * 0.85],
    [W * 0.85, H * 0.15],
    [W * 0.15, H * 0.15],
  ];
}

// ---------------- balls ----------------
/** Usual colours (hue°, or null for black / white), by number. Solids 1..7; stripes share 9..15. */
const BALL_HUES: Record<number, number> = { 1: 50, 2: 225, 3: 2, 4: 275, 5: 25, 6: 150, 7: 10 };

/** Numbers ordered by how close their usual colour is (for the marking menu). */
export function colourGuesses(hue: number | null, striped: boolean, dark: boolean): number[] {
  const solids = [1, 2, 3, 4, 5, 6, 7];
  const dh = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
  const order = hue == null ? solids : [...solids].sort((a, b) => dh(hue, BALL_HUES[a]) - dh(hue, BALL_HUES[b]));
  const withStripes = order.flatMap((s) => (striped ? [s + 8, s] : [s, s + 8]));
  return dark ? [8, ...withStripes] : [...withStripes, 8];
}

export function findBalls(img: RGBAImage, map: TableMapping, table: Table, R: number): ImgBall[] {
  const { width: W, height: H, data } = img;
  // the cloth colour: median over the playing area
  const inset = R * 1.2;
  const area: Pt[] = [
    [inset, inset],
    [table.L - inset, inset],
    [table.L - inset, table.W - inset],
    [inset, table.W - inset],
  ].map((p) => map.toImage(p as Pt));
  const inside = (x: number, y: number) => {
    let s = 0;
    for (let i = 0; i < 4; i++) {
      const [ax, ay] = area[i];
      const [bx, by] = area[(i + 1) % 4];
      const z = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
      if (z !== 0) {
        if (s === 0) s = Math.sign(z);
        else if (Math.sign(z) !== s) return false;
      }
    }
    return true;
  };
  const x0 = Math.max(0, Math.floor(Math.min(...area.map((p) => p[0]))));
  const x1 = Math.min(W - 1, Math.ceil(Math.max(...area.map((p) => p[0]))));
  const y0 = Math.max(0, Math.floor(Math.min(...area.map((p) => p[1]))));
  const y1 = Math.min(H - 1, Math.ceil(Math.max(...area.map((p) => p[1]))));
  if (x1 <= x0 || y1 <= y0) return [];
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  const stepS = Math.max(1, Math.floor(Math.sqrt(((x1 - x0) * (y1 - y0)) / 4000)));
  for (let y = y0; y <= y1; y += stepS)
    for (let x = x0; x <= x1; x += stepS) {
      if (!inside(x, y)) continue;
      const i = y * W + x;
      rs.push(data[4 * i]);
      gs.push(data[4 * i + 1]);
      bs.push(data[4 * i + 2]);
    }
  if (!rs.length) return [];
  const med = (a: number[]) => a.sort((p, q) => p - q)[a.length >> 1];
  const cloth = [med(rs), med(gs), med(bs)];
  const clothLum = 0.299 * cloth[0] + 0.587 * cloth[1] + 0.114 * cloth[2];

  // pixels that are clearly not cloth. A shadow is the cloth colour, darker (same RGB direction): it stays cloth,
  // so a ball's contact shadow does not make it taller, and touching balls do not join through their shadows.
  const clothN = Math.hypot(cloth[0], cloth[1], cloth[2]) || 1;
  // only a coloured cloth tells a shadow apart: on grey cloth every grey (a white ball's shaded side) looks alike
  const clothCh = Math.max(...cloth) - Math.min(...cloth);
  const shadowsKnown = clothCh > 40;
  const clothHue = shadowsKnown ? hueOf(cloth[0], cloth[1], cloth[2]) : null;
  const mask = new Uint8Array(W * H);
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      if (!inside(x, y)) continue;
      const i = y * W + x;
      const dr = data[4 * i] - cloth[0];
      const dg = data[4 * i + 1] - cloth[1];
      const db = data[4 * i + 2] - cloth[2];
      const dl = lumAt(data, i) - clothLum;
      const tint = Math.hypot(dr - dl, dg - dl, db - dl); // colour change beyond brightness
      if (!(tint > 28 || dl > 16 || dl < -22)) continue;
      const r = data[4 * i];
      const g = data[4 * i + 1];
      const b = data[4 * i + 2];
      const cos = (r * cloth[0] + g * cloth[1] + b * cloth[2]) / ((Math.hypot(r, g, b) || 1) * clothN);
      const ratio = lumAt(data, i) / (clothLum || 1);
      if (shadowsKnown && cos > 0.985 && ratio > 0.25 && ratio < 0.9) continue; // shadow
      mask[i] = 1;
    }
  // close small gaps so a ball's lit top, body and number join into one region
  const closed = erode(dilate(mask, W, H), W, H);
  const out: ImgBall[] = [];
  for (const region of mergeParts(components(closed, W, H, true, 6), map)) {
    // touching balls make one region: split it at its distance-transform peaks
    const rw = region.x1 - region.x0 + 1;
    const rh = region.y1 - region.y0 + 1;
    const r0 = map.ballRadius(map.toTable([(region.x0 + region.x1) / 2, region.y0 + Math.min(rw, rh) / 2]));
    if (!(r0 > 1)) continue;
    const cluster = rw > 2.6 * r0 || rh > 2.6 * r0 || region.n > 1.6 * Math.PI * r0 * r0;
    let parts: { c: Comp; peak: Pt | null }[] = cluster ? splitCluster(region, r0, W) : [{ c: region, peak: null }];
    // one ball partly hidden behind another (a low camera): a tall region whose top and bottom differ in colour
    let byColour = false; // cut straight across: the far (upper) piece is only a cap, so the crescent test skips it
    if (parts.length === 1 && rh > 1.3 * rw) {
      const cut = splitByColour(region, data, W);
      if (cut) {
        parts = cut;
        byColour = true;
      }
    }
    for (const [pi, { c, peak }] of parts.entries()) {
      const capOnly = byColour && pi === 0;
      const w = c.x1 - c.x0 + 1;
      const h = c.y1 - c.y0 + 1;
      const rImg = peak ? Math.max(w / 2, Math.sqrt(c.n / Math.PI)) : w / 2;
      const cx = peak ? peak[0] : (c.x0 + c.x1) / 2;
      const cy = peak ? peak[1] : c.y0 + rImg; // from the top edge: what is left of a contact shadow sits below
      const t = map.toTable([cx, cy]);
      const expect = map.ballRadius(t);
      if (!(expect > 1)) continue;
      if (rImg < expect * 0.6 || rImg > expect * 1.6) continue;
      if (h < w * 0.6 || h > w * 1.8) continue; // lines, diamonds
      if (c.n < Math.PI * rImg * rImg * 0.35) continue; // thin rings, text
      // A deep contact shadow, darker than the shadow test above lets through. Judged on the core (within
      // 0.7 r of the centre): a shadow split off a ball keeps a sliver of that ball's bright rim at its edge.
      //  - mostly cloth-coloured and darker, with no highlight above the cloth: a shadow (every ball, even
      //    the black 8, has a highlight);
      //  - a piece split off another ball whose core is mostly empty: a crescent of shadow, not a ball. (The
      //    far piece of a colour cut is only the cap of a ball partly hidden behind; it is not tested.)
      if (shadowsKnown) {
        let top = 0;
        let clothDark = 0;
        let core = 0;
        const rc = 0.7 * rImg;
        for (const p of c.pixels) {
          if (((p % W) - cx) ** 2 + (Math.floor(p / W) - cy) ** 2 > rc * rc) continue;
          core++;
          const l = lumAt(data, p);
          top = Math.max(top, l);
          const r = data[4 * p];
          const g = data[4 * p + 1];
          const b = data[4 * p + 2];
          const cos = (r * cloth[0] + g * cloth[1] + b * cloth[2]) / ((Math.hypot(r, g, b) || 1) * clothN);
          if (cos > 0.9 && l < 0.6 * clothLum) clothDark++; // very dark pixels have a noisy hue
        }
        if (core && top < clothLum + 15 && clothDark > 0.5 * core) continue;
        if (peak && !capOnly && core < 0.6 * Math.PI * rc * rc) continue;
      }
      const yMax = cy + rImg;
      const inBall = c.pixels.filter((i) => Math.floor(i / W) < yMax).length;
      out.push({ x: cx, y: cy, r: rImg, rArea: Math.sqrt(inBall / Math.PI), ...classify(data, c, clothHue, clothLum) });
    }
  }
  // Two balls can't be closer than 2R. Two found within 1.2 R are one ball found twice (its shadow split
  // off as a second piece): keep the one with the stronger colour or highlight, the shadow has neither.
  const score = (b: ImgBall) => Math.max(b.white ?? 0, b.colour ?? 0, b.dark ?? 0) - 0.5 * (b.dark ?? 0) * (1 - (b.dark ?? 0));
  for (let i = 0; i < out.length; i++)
    for (let j = i + 1; j < out.length; j++) {
      const a = map.toTable([out[i].x, out[i].y]);
      const b = map.toTable([out[j].x, out[j].y]);
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) >= 1.2 * R) continue;
      out.splice(score(out[i]) >= score(out[j]) ? j : i, 1);
      i = -1; // start over: the list changed
      break;
    }
  // no clear cue ball (a coloured cloth reflects on its shaded side): the clearly whitest plain ball
  if (!out.some((b) => b.id === 0)) {
    const byWhite = out.filter((b) => b.id == null).sort((a, b) => (b.white ?? 0) - (a.white ?? 0));
    const [top, next] = byWhite;
    if (top && (top.white ?? 0) >= 0.3 && (top.colour ?? 1) < 0.35 && (top.white ?? 0) - (next?.white ?? 0) > 0.1) {
      top.id = 0;
      top.guesses = [0, ...top.guesses.filter((g) => g !== 0)];
    }
  }
  // one of each number: the most confident claim keeps it
  for (const id of [0, 8]) {
    // the cue: the whitest claim; the 8: the darkest
    const claims = out.filter((b) => b.id === id).sort((a, b) => (id === 0 ? (b.white ?? 0) - (a.white ?? 0) : (b.dark ?? 0) - (a.dark ?? 0)));
    claims.slice(1).forEach((b) => (b.id = null));
  }
  return out;
}

/**
 * A tall region whose upper and lower parts are clearly different colours is
 * two balls, the lower one (nearer the camera) in front. Split at the row where
 * the colour changes; the far ball's centre is a radius below the top, the near
 * one's a radius above the bottom.
 */
function splitByColour(c: Comp, data: RGBAImage['data'], W: number): { c: Comp; peak: Pt }[] | null {
  const h = c.y1 - c.y0 + 1;
  const w = c.x1 - c.x0 + 1;
  const rows: number[][] = Array.from({ length: h }, () => [0, 0, 0, 0]);
  for (const p of c.pixels) {
    const row = rows[Math.floor(p / W) - c.y0];
    row[0] += data[4 * p];
    row[1] += data[4 * p + 1];
    row[2] += data[4 * p + 2];
    row[3]++;
  }
  const mean = (a: number, b: number) => {
    const s = [0, 0, 0, 0];
    for (let y = a; y < b; y++) for (let k = 0; k < 4; k++) s[k] += rows[y][k];
    return s[3] ? [s[0] / s[3], s[1] / s[3], s[2] / s[3]] : null;
  };
  const third = Math.max(1, Math.floor(h / 3));
  const top = mean(0, third);
  const bot = mean(h - third, h);
  if (!top || !bot || Math.hypot(top[0] - bot[0], top[1] - bot[1], top[2] - bot[2]) < 70) return null;
  // the split row: where a row's colour turns closer to the bottom than to the top
  let cut = Math.floor(h / 2);
  for (let y = third; y < h - third; y++) {
    const m = mean(y, y + 1);
    if (m && Math.hypot(m[0] - bot[0], m[1] - bot[1], m[2] - bot[2]) < Math.hypot(m[0] - top[0], m[1] - top[1], m[2] - top[2])) {
      cut = y;
      break;
    }
  }
  const part = (keep: (y: number) => boolean): Comp => {
    const px = c.pixels.filter((p) => keep(Math.floor(p / W) - c.y0));
    const ys = px.map((p) => Math.floor(p / W));
    const xs = px.map((p) => p % W);
    return { n: px.length, cx: c.cx, cy: c.cy, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys), pixels: px };
  };
  const xm = (c.x0 + c.x1) / 2;
  const far = part((y) => y < cut);
  const near = part((y) => y >= cut);
  if (far.n < 6 || near.n < 6) return null;
  // the far ball keeps the full width for its shape checks; its visible part is only a cap
  return [
    { c: { ...far, x0: c.x0, x1: c.x1, y1: Math.max(far.y1, c.y0 + w - 1) }, peak: [xm, c.y0 + w / 2] },
    { c: near, peak: [xm, c.y1 - w / 2] },
  ];
}

/**
 * Split a region of touching balls. A chamfer distance transform puts a peak
 * near each ball's centre; peaks at least 1.2 r apart become the balls (only
 * regions too big for one ball get here, so overlapping pairs are split), and
 * every pixel goes to its nearest peak (so each ball is classified on its own
 * colours). Fewer than two peaks: the region is returned whole.
 */
function splitCluster(c: Comp, r: number, W: number): { c: Comp; peak: Pt | null }[] {
  const bw = c.x1 - c.x0 + 3;
  const bh = c.y1 - c.y0 + 3;
  const BIG = 1e9;
  const dt = new Float32Array(bw * bh);
  for (const p of c.pixels) dt[(Math.floor(p / W) - c.y0 + 1) * bw + ((p % W) - c.x0 + 1)] = BIG;
  // two passes, 3-4 chamfer (units of 1/3 pixel)
  for (let y = 1; y < bh - 1; y++)
    for (let x = 1; x < bw - 1; x++) {
      const i = y * bw + x;
      if (dt[i]) dt[i] = Math.min(dt[i], dt[i - 1] + 3, dt[i - bw] + 3, dt[i - bw - 1] + 4, dt[i - bw + 1] + 4);
    }
  for (let y = bh - 2; y >= 1; y--)
    for (let x = bw - 2; x >= 1; x--) {
      const i = y * bw + x;
      if (dt[i]) dt[i] = Math.min(dt[i], dt[i + 1] + 3, dt[i + bw] + 3, dt[i + bw + 1] + 4, dt[i + bw - 1] + 4);
    }
  const cands: { x: number; y: number; d: number }[] = [];
  for (let y = 1; y < bh - 1; y++)
    for (let x = 1; x < bw - 1; x++) {
      const i = y * bw + x;
      const d = dt[i] / 3;
      if (d < 0.55 * r) continue;
      let peak = true;
      for (let dy = -1; dy <= 1 && peak; dy++) for (let dx = -1; dx <= 1; dx++) if (dt[i + dy * bw + dx] > dt[i]) peak = false;
      if (peak) cands.push({ x: x - 1 + c.x0, y: y - 1 + c.y0, d });
    }
  cands.sort((a, b) => b.d - a.d);
  const maxK = Math.round(c.n / (Math.PI * r * r)) + 1;
  const picked: Pt[] = [];
  for (const q of cands) {
    if (picked.length >= maxK) break;
    if (picked.every((p) => Math.hypot(p[0] - q.x, p[1] - q.y) >= 1.2 * r)) picked.push([q.x, q.y]);
  }
  if (picked.length < 2) return [{ c, peak: null }];
  const parts: Comp[] = picked.map(() => ({ n: 0, cx: 0, cy: 0, x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity, pixels: [] }));
  for (const p of c.pixels) {
    const x = p % W;
    const y = Math.floor(p / W);
    let k = 0;
    let best = Infinity;
    picked.forEach((q, j) => {
      const d = (q[0] - x) ** 2 + (q[1] - y) ** 2;
      if (d < best) [best, k] = [d, j];
    });
    const g = parts[k];
    g.pixels.push(p);
    g.cx += x;
    g.cy += y;
    g.n++;
    g.x0 = Math.min(g.x0, x);
    g.y0 = Math.min(g.y0, y);
    g.x1 = Math.max(g.x1, x);
    g.y1 = Math.max(g.y1, y);
  }
  return parts.map((g, j) => ({ c: { ...g, cx: g.cx / Math.max(1, g.n), cy: g.cy / Math.max(1, g.n) }, peak: picked[j] }));
}

/**
 * A ball can come out in pieces (lit top, shaded body, number): join regions
 * that overlap sideways and sit within a ball radius of each other vertically.
 */
function mergeParts(comps: Comp[], map: TableMapping): Comp[] {
  const parent = comps.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < comps.length; i++)
    for (let j = i + 1; j < comps.length; j++) {
      const a = comps[i];
      const b = comps[j];
      const r = map.ballRadius(map.toTable([(a.cx + b.cx) / 2, (a.cy + b.cy) / 2]));
      if (!(r > 1)) continue;
      const overlapX = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
      const gapY = Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1);
      const union = { w: Math.max(a.x1, b.x1) - Math.min(a.x0, b.x0) + 1, h: Math.max(a.y1, b.y1) - Math.min(a.y0, b.y0) + 1 };
      // only pieces that still fit one ball: two balls are never glued together here
      if (overlapX > 0.5 * Math.min(a.x1 - a.x0 + 1, b.x1 - b.x0 + 1) && gapY <= r * 0.6 && union.w <= r * 2.4 && union.h <= r * 2.4)
        parent[find(j)] = find(i);
    }
  const groups = new Map<number, Comp>();
  comps.forEach((c, i) => {
    const k = find(i);
    const g = groups.get(k);
    if (!g) {
      groups.set(k, { ...c, pixels: [...c.pixels] });
      return;
    }
    g.cx = (g.cx * g.n + c.cx * c.n) / (g.n + c.n);
    g.cy = (g.cy * g.n + c.cy * c.n) / (g.n + c.n);
    g.n += c.n;
    g.x0 = Math.min(g.x0, c.x0);
    g.y0 = Math.min(g.y0, c.y0);
    g.x1 = Math.max(g.x1, c.x1);
    g.y1 = Math.max(g.y1, c.y1);
    g.pixels.push(...c.pixels);
  });
  return [...groups.values()];
}

function dilate(m: Uint8Array, W: number, H: number): Uint8Array {
  const o = new Uint8Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (m[i] || (x > 0 && m[i - 1]) || (x < W - 1 && m[i + 1]) || (y > 0 && m[i - W]) || (y < H - 1 && m[i + W])) o[i] = 1;
    }
  return o;
}
function erode(m: Uint8Array, W: number, H: number): Uint8Array {
  const o = new Uint8Array(W * H);
  for (let y = 1; y < H - 1; y++)
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      if (m[i] && m[i - 1] && m[i + 1] && m[i - W] && m[i + W]) o[i] = 1;
    }
  return o;
}

type Classified = { id: number | null; guesses: number[]; white: number; colour: number; dark: number };
function classify(data: RGBAImage['data'], c: Comp, clothHue: number | null = null, clothLum = 0): Classified {
  let white = 0;
  let dark = 0;
  let coloured = 0;
  let clothHued = 0; // coloured, but the cloth's hue (a dark reflection on the 8, or a stripe of that hue)
  let veryDark = 0;
  let hx = 0;
  let hy = 0;
  let n = 0;
  for (const p of c.pixels) {
    const l = lumAt(data, p);
    const ch = chromaAt(data, p);
    // the cloth reflected on the ball, or blended at its edge, is not the ball's colour: it is cloth-hued and at
    // least about as bright as the cloth (a ball's own colour of a similar hue, a blue stripe, is darker and deeper)
    if (clothHue != null && ch > 25 && l >= 0.85 * clothLum) {
      const dh = Math.abs(((hueAt(data, p) - clothHue + 540) % 360) - 180);
      if (dh < 30) continue;
    }
    n++;
    if (l < 35) veryDark++;
    if (l > 175 && ch < 40) white++;
    else if (l < 45) dark++;
    else if (ch > 45) {
      coloured++;
      if (clothHue != null && Math.abs(((hueAt(data, p) - clothHue + 540) % 360) - 180) < 30) clothHued++;
      const h = (hueAt(data, p) * Math.PI) / 180;
      hx += Math.cos(h);
      hy += Math.sin(h);
    }
  }
  if (!n) return { id: null, guesses: colourGuesses(null, false, false), white: 0, colour: 0, dark: 0 };
  const fw = white / n;
  const fd = dark / n;
  const fc = coloured / n;
  const hue = coloured ? ((Math.atan2(hy, hx) * 180) / Math.PI + 360) % 360 : null;
  const striped = fw > 0.25 && fc > 0.15;
  const f = { white: fw, colour: fc, dark: fd };
  if (fc < 0.08 && fd < 0.25 && fw > 0.2) return { id: 0, guesses: [0, ...colourGuesses(null, false, false)], ...f };
  // the 8: mostly black; on a coloured cloth its dark side reflects the cloth, so cloth-hued colour does not count
  // (a dark ball of the cloth's own colour has no near-black pixels; the 8 has plenty)
  if ((fd > 0.45 && fc < 0.12) || (fd > 0.5 && veryDark / n > 0.25 && (coloured - clothHued) / n < 0.12)) return { id: 8, guesses: colourGuesses(null, false, true), ...f };
  return { id: null, guesses: colourGuesses(hue, striped, fd > 0.3), ...f };
}

// ---------------- the cloth outline ----------------
/**
 * The table's cloth: the commonest colour in the middle of the picture, the
 * largest region of it (cushion tops are the same cloth, so it runs to the
 * cushion backs), and that region's convex hull.
 */
export interface ClothRegion {
  colour: [number, number, number];
  /** 1 = cloth-coloured pixel (before closing) */
  mask: Uint8Array;
  hull: Pt[];
  area: number;
}

export function clothRegion(img: RGBAImage): ClothRegion | null {
  const { width: W, height: H, data } = img;
  // commonest colour (16-level bins) over the middle half
  const bins = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let y = Math.floor(H / 4); y < (3 * H) / 4; y += 2)
    for (let x = Math.floor(W / 4); x < (3 * W) / 4; x += 2) {
      const i = 4 * (y * W + x);
      const k = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
      const e = bins.get(k) ?? { n: 0, r: 0, g: 0, b: 0 };
      e.n++;
      e.r += data[i];
      e.g += data[i + 1];
      e.b += data[i + 2];
      bins.set(k, e);
    }
  let top: { n: number; r: number; g: number; b: number } | null = null;
  for (const e of bins.values()) if (!top || e.n > top.n) top = e;
  if (!top) return null;
  const colour: [number, number, number] = [top.r / top.n, top.g / top.n, top.b / top.n];
  const cn = Math.hypot(...colour) || 1;
  const cl = 0.299 * colour[0] + 0.587 * colour[1] + 0.114 * colour[2];
  const tinted = Math.max(...colour) - Math.min(...colour) > 40;
  const mask = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const r = data[4 * i];
    const g = data[4 * i + 1];
    const b = data[4 * i + 2];
    if (tinted) {
      const cos = (r * colour[0] + g * colour[1] + b * colour[2]) / ((Math.hypot(r, g, b) || 1) * cn);
      const ratio = lumAt(data, i) / (cl || 1);
      if (cos > 0.97 && ratio > 0.55 && ratio < 1.5) mask[i] = 1;
    } else if (Math.hypot(r - colour[0], g - colour[1], b - colour[2]) < 40) mask[i] = 1;
  }
  const closed = erode(dilate(mask, W, H), W, H);
  const comps = components(closed, W, H, true);
  if (!comps.length) return null;
  const big = comps.reduce((a, b) => (b.n > a.n ? b : a));
  // row extremes are enough for the hull
  const ext = new Map<number, [number, number]>();
  for (const p of big.pixels) {
    const x = p % W;
    const y = (p - x) / W;
    const e = ext.get(y);
    if (!e) ext.set(y, [x, x]);
    else {
      if (x < e[0]) e[0] = x;
      if (x > e[1]) e[1] = x;
    }
  }
  const pts: Pt[] = [];
  for (const [y, [a, b]] of ext) pts.push([a, y], [b, y]);
  const hull = convexHull(pts);
  return { colour, mask, hull, area: Math.abs(shoelace(hull)) };
}

/** Monotone-chain convex hull, counter-clockwise in y-down pixels. */
export function convexHull(pts: Pt[]): Pt[] {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: Pt, a: Pt, b: Pt) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: Pt[] = [];
  for (const q of p) {
    while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop();
    lo.push(q);
  }
  const hi: Pt[] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], q) <= 0) hi.pop();
    hi.push(q);
  }
  return [...lo.slice(0, -1), ...hi.slice(0, -1)];
}

/** Douglas-Peucker on a closed polygon. */
function simplify(poly: Pt[], tol: number): Pt[] {
  const dp = (a: number, b: number, out: Set<number>) => {
    let best = -1;
    let bd = tol;
    const [ax, ay] = poly[a % poly.length];
    const [bx, by] = poly[b % poly.length];
    const len = Math.hypot(bx - ax, by - ay) || 1;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = poly[i % poly.length];
      const d = Math.abs((bx - ax) * (ay - py) - (ax - px) * (by - ay)) / len;
      if (d > bd) [bd, best] = [d, i];
    }
    if (best < 0) return;
    out.add(best % poly.length);
    dp(a, best, out);
    dp(best, b, out);
  };
  // split at the two farthest-apart vertices
  let i0 = 0;
  let i1 = 0;
  let far = -1;
  for (let i = 0; i < poly.length; i++)
    for (let j = i + 1; j < poly.length; j++) {
      const d = Math.hypot(poly[i][0] - poly[j][0], poly[i][1] - poly[j][1]);
      if (d > far) [far, i0, i1] = [d, i, j];
    }
  const keep = new Set([i0, i1]);
  dp(i0, i1, keep);
  dp(i1, i0 + poly.length, keep);
  return [...keep].sort((a, b) => a - b).map((i) => poly[i]);
}

/**
 * The four sides of a table outline: the largest quad on the (simplified)
 * hull gives the rough corners; each side is then a line fitted through the
 * hull's boundary over the middle 70% of the side (pockets cut the corners),
 * and the corners are where neighbouring lines cross.
 */
export function quadFromHull(hull: Pt[]): Pt[] | null {
  if (hull.length < 4) return null;
  let diag = 0;
  for (const a of hull) for (const b of hull) diag = Math.max(diag, Math.hypot(a[0] - b[0], a[1] - b[1]));
  const v = simplify(hull, diag * 0.01);
  if (v.length < 4) return null;
  let best: number[] | null = null;
  let bestA = 0;
  const n = v.length;
  for (let a = 0; a < n; a++)
    for (let b = a + 1; b < n; b++)
      for (let c = b + 1; c < n; c++)
        for (let d = c + 1; d < n; d++) {
          const A = Math.abs(shoelace([v[a], v[b], v[c], v[d]]));
          if (A > bestA) [bestA, best] = [A, [a, b, c, d]];
        }
  if (!best) return null;
  // dense points along the simplified outline between neighbouring corners
  const lines: { p: Pt; d: Pt }[] = [];
  for (let k = 0; k < 4; k++) {
    const from = best[k];
    const to = best[(k + 1) % 4] + (k === 3 ? n : 0);
    const path: Pt[] = [];
    for (let i = from; i < to; i++) {
      const a = v[i % n];
      const b = v[(i + 1) % n];
      const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2));
      for (let s = 0; s < steps; s++) path.push([a[0] + ((b[0] - a[0]) * s) / steps, a[1] + ((b[1] - a[1]) * s) / steps]);
    }
    const mid = path.slice(Math.floor(path.length * 0.15), Math.ceil(path.length * 0.85));
    if (mid.length < 2) return null;
    // total least squares line
    const mx = mid.reduce((s, p) => s + p[0], 0) / mid.length;
    const my = mid.reduce((s, p) => s + p[1], 0) / mid.length;
    let sxx = 0;
    let sxy = 0;
    let syy = 0;
    for (const [x, y] of mid) {
      sxx += (x - mx) ** 2;
      sxy += (x - mx) * (y - my);
      syy += (y - my) ** 2;
    }
    const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    lines.push({ p: [mx, my], d: [Math.cos(th), Math.sin(th)] });
  }
  const meet = (l1: { p: Pt; d: Pt }, l2: { p: Pt; d: Pt }): Pt | null => {
    const den = l1.d[0] * l2.d[1] - l1.d[1] * l2.d[0];
    if (Math.abs(den) < 1e-9) return null;
    const t = ((l2.p[0] - l1.p[0]) * l2.d[1] - (l2.p[1] - l1.p[1]) * l2.d[0]) / den;
    return [l1.p[0] + l1.d[0] * t, l1.p[1] + l1.d[1] * t];
  };
  const q: Pt[] = [];
  for (let k = 0; k < 4; k++) {
    const c = meet(lines[(k + 3) % 4], lines[k]);
    if (!c) return null;
    q.push(c);
  }
  return q;
}

/** Point in a convex or simple polygon (even-odd rule). */
function insidePoly(p: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Distance from a point to a closed polygon's boundary. */
function distToPoly(p: Pt, poly: Pt[]): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy));
  }
  return best;
}

/** Order four points as the table's corners BL, BR, TR, TL for one long-side choice (`shift` 0 or 1). */
function orderQuad(q: Pt[], shift: number): Pt[] {
  const mx = q.reduce((s, p) => s + p[0], 0) / 4;
  const my = q.reduce((s, p) => s + p[1], 0) / 4;
  let o = [...q].sort((p, r) => Math.atan2(p[1] - my, p[0] - mx) - Math.atan2(r[1] - my, r[0] - mx));
  if (shoelace(o) > 0) o = [o[0], o[3], o[2], o[1]];
  o = [0, 1, 2, 3].map((i) => o[(i + shift) % 4]);
  // head end nearer the camera
  if (o[0][1] + o[3][1] < o[1][1] + o[2][1]) o = [o[2], o[3], o[0], o[1]];
  return o;
}

/**
 * Corner pocket centres from the cloth outline. The outline is the cushion-back
 * rectangle; which pair of sides is long comes from the side pockets: a notch in
 * the cloth (or a dark hole) halfway along a long rail.
 */
function cornersFromCloth(region: ClothRegion, img: RGBAImage, table: Table, cands: Pt[]): Pt[] | null {
  const quad = quadFromHull(region.hull);
  if (!quad) return null;
  const cw = table.spec.cushionWidth;
  const back: Pt[] = [
    [-cw, -cw],
    [table.L + cw, -cw],
    [table.L + cw, table.W + cw],
    [-cw, table.W + cw],
  ];
  const W = img.width;
  let best: { score: number; H: number[]; q: Pt[] } | null = null;
  for (const shift of [0, 1]) {
    const q = orderQuad(quad, shift);
    const H = solveHomography(back, q);
    if (!H) continue;
    let score = 0;
    for (const id of ['BS', 'TS']) {
      const c = pocketCenter(table, id);
      // halfway along the rail, on the cushion top: a side pocket breaks the cloth there
      const spot = applyH(H, [c[0], c[1] < table.W / 2 ? -cw / 2 : table.W + cw / 2]);
      const edge = applyH(H, [c[0] + 0.05, c[1] < table.W / 2 ? -cw / 2 : table.W + cw / 2]);
      const rad = Math.max(2, Math.hypot(edge[0] - spot[0], edge[1] - spot[1]));
      let tot = 0;
      let off = 0;
      for (let y = Math.floor(spot[1] - rad); y <= spot[1] + rad; y++)
        for (let x = Math.floor(spot[0] - rad); x <= spot[0] + rad; x++) {
          if (Math.hypot(x - spot[0], y - spot[1]) > rad || x < 0 || y < 0 || x >= W || y >= img.height) continue;
          tot++;
          if (!region.mask[y * W + x]) off++;
        }
      score += tot ? off / tot : 0;
      const pc = applyH(H, c);
      if (cands.some((p) => Math.hypot(p[0] - pc[0], p[1] - pc[1]) < 2 * rad)) score += 0.5;
    }
    // no evidence either way: the near (bottom) edge is a short end, as in broadcast and most phone shots
    const bottomShort = Math.min(q[0][1], q[1][1]) > Math.max(q[2][1], q[3][1]) - 1e-9 ? 0.01 : 0;
    score += bottomShort;
    if (!best || score > best.score) best = { score, H, q };
  }
  if (!best) return null;
  return CORNER_IDS.map((id) => applyH(best!.H, pocketCenter(table, id)));
}

/**
 * How well a corner guess fits the cloth: the share of cloth inside its nose
 * rectangle (balls and lines aside). Below ~0.85 it is not the table.
 */
export function clothFit(corners: Pt[], region: ClothRegion, img: RGBAImage, table: Table): number {
  const world = CORNER_IDS.map((id) => pocketCenter(table, id));
  const H = solveHomography(world, corners);
  if (!H) return -1;
  const { width: W, height: Hh } = img;
  let tot = 0;
  let cloth = 0;
  for (let i = 1; i < 12; i++)
    for (let j = 1; j < 6; j++) {
      const [x, y] = applyH(H, [(table.L * i) / 12, (table.W * j) / 6]);
      const xi = Math.round(x);
      const yi = Math.round(y);
      tot++;
      if (xi < 0 || yi < 0 || xi >= W || yi >= Hh) continue;
      // a 3×3 neighbourhood: a ball or a line under one sample does not count against it
      let any = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (region.mask[Math.min(Hh - 1, Math.max(0, yi + dy)) * W + Math.min(W - 1, Math.max(0, xi + dx))]) any = 1;
      cloth += any;
    }
  return cloth / tot;
}

/** Full detection: corners from the cloth outline or the pockets (whichever fits the cloth better), then the balls. */
export function detect(img: RGBAImage, table: Table, R: number): Detection {
  const region = clothRegion(img);
  const useCloth = !!region && region.area > 0.08 * img.width * img.height;
  const diag = Math.hypot(img.width, img.height);
  // A pocket sits at the cloth's edge. Corner pockets are inside the cushion-back outline and side pockets just
  // outside it, so a blob deep inside (balls, shadows) or more than a little outside (text, background) is not one.
  const outline = useCloth ? (quadFromHull(region!.hull) ?? region!.hull) : null;
  const cands = pocketCandidates(
    img,
    outline ? (p) => (insidePoly(p, outline) ? distToPoly(p, outline) < 0.06 * diag : distToPoly(p, outline) < 0.02 * diag) : undefined,
  );
  // pockets are the sharper cue when they fit the cloth; else the cloth outline (pockets hidden, or decoys about)
  const byPockets = findCorners(cands, table);
  let corners: Pt[] | null = byPockets;
  if (useCloth) {
    const fitP = byPockets ? clothFit(byPockets, region!, img, table) : 0;
    if (fitP < 0.9) {
      const byCloth = cornersFromCloth(region!, img, table, cands);
      const fitC = byCloth ? clothFit(byCloth, region!, img, table) : 0;
      corners = fitC >= 0.85 && fitC > fitP ? byCloth : fitP >= 0.85 ? byPockets : null;
    }
  }
  const quad = corners ?? defaultCorners(img.width, img.height);
  const map = tableMapping(quad, table, R, img.width, img.height);
  const balls = corners && map ? findBalls(img, map, table, R) : [];
  return { corners: quad, found: !!corners, balls };
}
