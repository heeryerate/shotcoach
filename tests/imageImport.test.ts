import { DETECT_SIDE, shrink } from '../src/imageImport/scale';
import { describe, expect, it } from 'vitest';
import { applyH, invertH, solveHomography, type Pt } from '../src/imageImport/homography';
import { CORNER_IDS, detect, tableMapping } from '../src/imageImport/detect';
import { DEFAULT_PARAMS as P } from '../src/physics/params';
import { makeTable, TABLE_SPECS, tableSpec, customTableKey } from '../src/physics/table';
import { estimateSize, suggestTable } from '../src/imageImport/size';
import { placeBalls, provisionalIds } from '../src/imageImport/place';

const T = makeTable();
const TBL = T;
const R = P.R;

describe('homography', () => {
  const from: Pt[] = [
    [120, 430],
    [690, 440],
    [600, 110],
    [160, 120],
  ];
  const to: Pt[] = [
    [0, 0],
    [2.54, 0],
    [2.54, 1.27],
    [0, 1.27],
  ];
  it('maps the four points exactly and inverts', () => {
    const H = solveHomography(from, to)!;
    from.forEach((p, i) => {
      const q = applyH(H, p);
      expect(q[0]).toBeCloseTo(to[i][0], 9);
      expect(q[1]).toBeCloseTo(to[i][1], 9);
    });
    const Hi = invertH(H);
    for (const p of [[300, 300], [500, 200], [133, 401]] as Pt[]) {
      const back = applyH(Hi, applyH(H, p));
      expect(back[0]).toBeCloseTo(p[0], 6);
      expect(back[1]).toBeCloseTo(p[1], 6);
    }
  });
  it('returns null for a degenerate quad', () => {
    expect(solveHomography([[0, 0], [1, 1], [2, 2], [3, 3]], to)).toBeNull();
  });
});

// ---- a synthetic broadcast-style picture: camera behind the head end, looking down the table ----
type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => {
  const l = Math.hypot(...a);
  return [a[0] / l, a[1] / l, a[2] / l];
};

function camera(W: number, H: number, T = TBL, skew = 0) {
  const C: V3 = [-1.7 + skew * 0.3, T.W / 2 + 0.1 + skew, 2.3];
  const fwd = norm(sub([T.L * 0.45, T.W / 2, 0], C));
  const right = norm(cross(fwd, [0, 0, 1]));
  const down = cross(fwd, right);
  const f = 640 * (W / 800); // the same view at any picture size
  const project = (p: V3): [number, number, number] => {
    const d = sub(p, C);
    const z = dot(d, fwd);
    return [(f * dot(d, right)) / z + W / 2, (f * dot(d, down)) / z + H / 2, z];
  };
  return { project, f };
}

function render(
  balls: { id: number; x: number; y: number; rgb: V3 }[],
  T = TBL,
  skew = 0,
  opts: { cloth?: V3; shadows?: boolean; shadowDark?: number; softShadows?: boolean; shadowShift?: number; noise?: number; cushions?: boolean; decoys?: boolean; scale?: number } = {},
) {
  const sc = opts.scale ?? 1; // picture size: 800 × 600 times this
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const W = Math.round(800 * sc);
  const H = Math.round(600 * sc);
  const cam = camera(W, H, T, skew);
  const data = new Uint8ClampedArray(W * H * 4);
  // cloth plane z = 0: map world → image, then each pixel back to the cloth
  const quad: Pt[] = [
    [0, 0],
    [T.L, 0],
    [T.L, T.W],
    [0, T.W],
  ];
  const img = quad.map((p) => cam.project([p[0], p[1], 0]).slice(0, 2) as Pt);
  const toWorld = invertH(solveHomography(quad, img)!);
  const rim = 0.16;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const [X, Y] = applyH(toWorld, [x, y]);
      let c: V3 = [70, 110, 60]; // floor / background
      const cw = T.spec.cushionWidth;
      const onCushion = X > -cw && X < T.L + cw && Y > -cw && Y < T.W + cw;
      if (X > -rim && X < T.L + rim && Y > -rim && Y < T.W + rim) {
        const cloth = opts.cloth ?? [165, 165, 168];
        // with cushions: the cloth runs to the cushion backs, then a dark rail
        c = opts.cushions && !onCushion ? [55, 58, 66] : cloth;
        // contact shadow: the cloth colour, darker, under and just behind each ball
        if (opts.shadows)
          for (const b of balls) {
            // the shadow's centre: behind the ball by default, or shifted toward the camera (head end) by shadowShift·R
            const q = Math.hypot(X - b.x - (opts.shadowShift != null ? -opts.shadowShift : 0.3) * R, Y - b.y) / (1.15 * R);
            if (q >= 1) continue;
            // flat, or soft: darkest under the ball, fading out to the cloth at the edge
            const k = opts.softShadows ? (opts.shadowDark ?? 0.5) + (1 - (opts.shadowDark ?? 0.5)) * q * q : (opts.shadowDark ?? 0.5);
            c = cloth.map((v) => v * k) as V3;
          }
      }
      for (const p of T.pockets) if (Math.hypot(X - p.center.x, Y - p.center.y) < 0.055) c = [10, 10, 12];
      data.set([...c, 255], 4 * (y * W + x));
      if (opts.noise) for (let j = 0; j < 3; j++) data[4 * (y * W + x) + j] += (rnd() - 0.5) * 2 * opts.noise;
    }
  for (const b of balls) {
    const [u, v, z] = cam.project([b.x, b.y, R]);
    const r = (cam.f * R) / z;
    for (let y = Math.floor(v - r - 1); y <= v + r + 1; y++)
      for (let x = Math.floor(u - r - 1); x <= u + r + 1; x++)
        if (Math.hypot(x - u, y - v) <= r) data.set([...b.rgb, 255], 4 * (y * W + x));
  }
  if (opts.decoys) {
    const put = (x0: number, y0: number, w: number, h: number, rgb: V3) => {
      for (let y = Math.max(0, Math.round(y0)); y < Math.min(H, y0 + h); y++)
        for (let x = Math.max(0, Math.round(x0)); x < Math.min(W, x0 + w); x++) data.set([...rgb, 255], 4 * (y * W + x));
    };
    // subtitle-like text below the table: dark glyph outlines on a light band
    const nearY = Math.max(...T.pockets.map((p) => cam.project([p.center.x, p.center.y, 0])[1]));
    put(40 * sc, nearY + 22 * sc, W - 80 * sc, 30 * sc, [225, 225, 225]);
    for (let k = 0; k < 14; k++) put((60 + k * 48) * sc, nearY + 27 * sc, 16 * sc, 20 * sc, [12, 12, 12]);
  }
  const pockets = CORNER_IDS.map((id) => {
    const p = T.pockets.find((q) => q.id === id)!;
    return cam.project([p.center.x, p.center.y, 0]).slice(0, 2) as Pt;
  });
  return { img: { width: W, height: H, data }, pockets };
}

describe('detect', () => {
  const truth = [
    { id: 0, x: 0.6, y: 0.9, rgb: [235, 235, 230] as V3 },
    { id: 8, x: 1.9, y: 0.3, rgb: [15, 15, 18] as V3 },
    { id: 3, x: 1.2, y: 0.55, rgb: [200, 30, 30] as V3 },
    { id: 6, x: 0.9, y: 0.25, rgb: [30, 140, 90] as V3 },
  ];
  const { img, pockets } = render(truth);
  const d = detect(img, T, R);

  it('finds the corner pockets in table order (head end nearer the camera)', () => {
    expect(d.found).toBe(true);
    d.corners.forEach((p, i) => {
      expect(Math.hypot(p[0] - pockets[i][0], p[1] - pockets[i][1])).toBeLessThan(3);
    });
  });

  it('finds every ball, numbers only the cue ball and the 8, and maps them within 1.5 cm', () => {
    const map = tableMapping(d.corners, T, R, img.width, img.height)!;
    expect(d.balls.length).toBe(truth.length);
    for (const t of truth) {
      const hit = d.balls
        .map((b) => ({ b, w: map.toTable([b.x, b.y]) }))
        .sort((p, q) => Math.hypot(p.w[0] - t.x, p.w[1] - t.y) - Math.hypot(q.w[0] - t.x, q.w[1] - t.y))[0];
      expect(Math.hypot(hit.w[0] - t.x, hit.w[1] - t.y)).toBeLessThan(0.015);
      expect(hit.b.id).toBe(t.id === 0 || t.id === 8 ? t.id : null);
      if (t.id === 3) expect(hit.b.guesses.slice(0, 4)).toContain(3);
    }
  });
});


describe('placing imported balls', () => {
  it('separates an overlapping pair to 2R + 1e-4 and keeps balls on the cloth', () => {
    const out = placeBalls(
      [
        { id: 0, x: 1, y: 0.6 },
        { id: 1, x: 1.03, y: 0.6 },
        { id: 2, x: -0.02, y: 0.5 },
        { id: 3, x: 3.5, y: 0.5 },
      ],
      T.L,
      T.W,
      R,
    );
    expect(out.map((b) => b.id)).toEqual([0, 1, 2]); // the 3 was far off the table
    const [a, b, c] = out;
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(2 * R + 1e-4 - 1e-9);
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(2 * R + 2e-4);
    expect(c.x).toBeCloseTo(R, 9);
  });
  it('numbers unmarked balls from their guesses, never twice', () => {
    expect(
      provisionalIds([
        { x: 0, y: 0, id: 0 },
        { x: 0, y: 0, id: null, guesses: [6, 14] },
        { x: 0, y: 0, id: 6 },
        { x: 0, y: 0, id: null, guesses: [8, 1] },
        { x: 0, y: 0, id: 8 },
      ]),
    ).toEqual([0, 14, 6, 1, 8]);
  });
});

describe('table size from the picture', () => {
  const balls = (t: { L: number; W: number }) => [
    { id: 0, x: t.L * 0.25, y: t.W * 0.7, rgb: [235, 235, 230] as V3 },
    { id: 8, x: t.L * 0.75, y: t.W * 0.25, rgb: [15, 15, 18] as V3 },
    { id: 3, x: t.L * 0.5, y: t.W * 0.45, rgb: [200, 30, 30] as V3 },
    { id: 6, x: t.L * 0.35, y: t.W * 0.2, rgb: [30, 140, 90] as V3 },
    { id: 2, x: t.L * 0.6, y: t.W * 0.8, rgb: [30, 60, 200] as V3 },
  ];
  // read every picture as if our table were the 9 ft
  const read = (tb: ReturnType<typeof makeTable>, skew = 0) => {
    const { img } = render(balls(tb), tb, skew);
    const d = detect(img, T, R);
    expect(d.found).toBe(true);
    return estimateSize(d.balls, d.corners, T, R, img.width, img.height)!;
  };
  for (const key of ['9ft', '8ft', '7ft']) {
    it(`a ${key} picture suggests ${key}`, () => {
      const tb = makeTable(TABLE_SPECS[key]);
      const est = read(tb);
      expect(Math.abs(est.widthM - tb.W) / tb.W).toBeLessThan(0.03);
      expect(suggestTable(est).key).toBe(key);
    });
  }
  it('an odd size (70″ × 35″) becomes a custom table close to it', () => {
    const tb = makeTable(tableSpec('custom:70x35')!);
    const s = suggestTable(read(tb));
    expect(s.key).toBeNull();
    expect(Math.abs(s.widthM - tb.W) / tb.W).toBeLessThan(0.06);
  });
  it('measures the aspect when the camera is off to the side', () => {
    const tb = makeTable(tableSpec('custom:100x60')!); // not 2:1
    const est = read(tb, 0.9);
    expect(est.aspectMeasured).toBe(true);
    expect(Math.abs(est.lengthM / est.widthM - 100 / 60)).toBeLessThan(0.12);
    expect(suggestTable(est).key).toBeNull();
  });
  it('custom table keys', () => {
    const s = tableSpec('custom:81x40.5')!;
    expect(s.length).toBeCloseTo(81 * 0.0254, 9);
    expect(s.width).toBeCloseTo(40.5 * 0.0254, 9);
    expect(makeTable(s).L).toBeCloseTo(s.length, 9);
    expect(customTableKey(81.2 * 0.0254, 40.6 * 0.0254)).toBe('custom:81x40.5');
    expect(tableSpec('custom:abc')).toBeUndefined();
    expect(tableSpec('9ft')).toBe(TABLE_SPECS['9ft']);
  });
});

describe('touching balls', () => {
  const BLUE: V3 = [10, 160, 225];
  const gap = 2 * R + 1e-4;
  const scenes: [string, number, number][] = [
    ['one behind the other', gap, 0],
    ['side by side', 0, gap],
    ['diagonal', gap / Math.SQRT2, gap / Math.SQRT2],
  ];
  for (const [name, dx, dy] of scenes)
    it(`${name}: two balls, on blue cloth with shadows`, () => {
      const truth = [
        { id: 0, x: 0.5, y: 0.9, rgb: [235, 235, 230] as V3 },
        { id: 9, x: 1.3, y: 0.55, rgb: [235, 190, 20] as V3 },
        { id: 8, x: 1.3 + dx, y: 0.55 + dy, rgb: [15, 15, 18] as V3 },
      ];
      const { img } = render(truth, T, 0, { cloth: BLUE, shadows: true });
      const d = detect(img, T, R);
      expect(d.found).toBe(true);
      const map = tableMapping(d.corners, T, R, img.width, img.height)!;
      expect(d.balls.length).toBe(3);
      for (const t of truth) {
        const hit = d.balls
          .map((b) => ({ b, w: map.toTable([b.x, b.y]) }))
          .sort((p, q) => Math.hypot(p.w[0] - t.x, p.w[1] - t.y) - Math.hypot(q.w[0] - t.x, q.w[1] - t.y))[0];
        expect(Math.hypot(hit.w[0] - t.x, hit.w[1] - t.y)).toBeLessThan(0.015);
        expect(hit.b.id).toBe(t.id === 9 ? null : t.id);
      }
    });
  it('a lone ball with its shadow on blue cloth is one ball, sized right', () => {
    const truth = [
      { id: 0, x: 0.8, y: 0.6, rgb: [235, 235, 230] as V3 },
      { id: 3, x: 1.6, y: 0.4, rgb: [200, 30, 30] as V3 },
    ];
    const { img } = render(truth, T, 0, { cloth: BLUE, shadows: true });
    const d = detect(img, T, R);
    expect(d.balls.length).toBe(2);
    const est = estimateSize(d.balls, d.corners, T, R, img.width, img.height)!;
    expect(suggestTable(est).key).toBe('9ft');
  });
});

describe('deep shadows and large pictures', () => {
  const truth = [
    { id: 0, x: 0.7, y: 0.5, rgb: [235, 235, 230] as V3 },
    { id: 8, x: 1.9, y: 1.0, rgb: [15, 15, 18] as V3 },
    { id: 3, x: 1.4, y: 0.3, rgb: [200, 30, 30] as V3 },
    { id: 5, x: 0.9, y: 1.05, rgb: [235, 120, 25] as V3 },
  ];
  const check = (img: { width: number; height: number; data: Uint8ClampedArray | Uint8Array }, pockets: Pt[], k = 1) => {
    const d = detect(img, T, R);
    expect(d.found).toBe(true);
    d.corners.forEach((p, i) => expect(Math.hypot(p[0] - pockets[i][0] * k, p[1] - pockets[i][1] * k)).toBeLessThan(6));
    const map = tableMapping(d.corners, T, R, img.width, img.height)!;
    expect(d.balls.length).toBe(truth.length);
    for (const t of truth) {
      const best = Math.min(...d.balls.map((b) => map.toTable([b.x, b.y])).map((w) => Math.hypot(w[0] - t.x, w[1] - t.y)));
      expect(best).toBeLessThan(0.02);
    }
    expect(d.balls.filter((b) => b.id === 8).length).toBeLessThanOrEqual(1);
  };

  it('a contact shadow far darker than the cloth is not a ball (and the black 8 still is)', () => {
    const { img, pockets } = render(truth, T, 0, { cloth: [40, 170, 50], shadows: true, shadowDark: 0.2, softShadows: true, shadowShift: 0.7, noise: 10, cushions: true });
    check(img, pockets);
  });

  it('a phone-sized picture (2000 px) shrunk to the detection size finds the same table and balls', () => {
    const { img, pockets } = render(truth, T, 0, { cloth: [40, 170, 50], shadows: true, shadowDark: 0.15, softShadows: true, noise: 10, cushions: true, decoys: true, scale: 2.5 });
    const small = shrink(img, DETECT_SIDE);
    expect(Math.max(small.width, small.height)).toBe(DETECT_SIDE);
    check(small, pockets, small.width / img.width);
  });
});

describe('finding the table from its cloth', () => {
  it('green cloth over the cushions, dark rails, dark text below the table: corners on the pockets, every ball found', () => {
    const truth = [
      { id: 0, x: 0.7, y: 0.5, rgb: [235, 235, 230] as V3 },
      { id: 8, x: 1.9, y: 1.0, rgb: [15, 15, 18] as V3 },
      { id: 3, x: 1.4, y: 0.3, rgb: [200, 30, 30] as V3 },
      { id: 2, x: 0.4, y: 1.0, rgb: [30, 60, 200] as V3 },
    ];
    const { img, pockets } = render(truth, T, 0, { cloth: [40, 170, 50], shadows: true, cushions: true, decoys: true });
    // a light caption box over the near-left corner pocket: no dark hole there, the cloth outline has to do
    const [hx, hy] = pockets[3];
    for (let y = Math.round(hy - 14); y < hy + 14; y++)
      for (let x = Math.round(hx - 30); x < hx + 14; x++) img.data.set([230, 230, 230, 255], 4 * (y * img.width + x));
    const d = detect(img, T, R);
    expect(d.found).toBe(true);
    d.corners.forEach((p, i) => expect(Math.hypot(p[0] - pockets[i][0], p[1] - pockets[i][1])).toBeLessThan(6));
    const map = tableMapping(d.corners, T, R, img.width, img.height)!;
    expect(d.balls.length).toBe(truth.length);
    for (const t of truth) {
      const best = Math.min(...d.balls.map((b) => map.toTable([b.x, b.y])).map((w) => Math.hypot(w[0] - t.x, w[1] - t.y)));
      expect(best).toBeLessThan(0.02);
    }
  });
});
