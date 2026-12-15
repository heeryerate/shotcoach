/**
 * Table geometry. Origin at the bottom-left cushion-nose corner, x along the
 * length, y along the width. All cushion lines are the *nose* lines, i.e. a
 * ball touches a cushion when its centre is R away from the line.
 */
export interface Vec2 {
  x: number;
  y: number;
}

export interface CushionSegment {
  p0: Vec2;
  p1: Vec2;
  /** unit normal pointing from the cushion into the playing area */
  n: Vec2;
}

export interface Pocket {
  id: PocketId;
  /** capture circle: a ball whose centre enters it drops */
  center: Vec2;
  radius: number;
  /** jaw tips (cushion points) forming the mouth */
  mouth: [Vec2, Vec2];
  /** jaw ends (back of the jaw faces), used for drawing */
  jawEnds: [Vec2, Vec2];
}

export type PocketId = 'BL' | 'BS' | 'BR' | 'TL' | 'TS' | 'TR';

export interface TableSpec {
  name: string;
  length: number;
  width: number;
  /** distance between the corner jaw tips (m) */
  cornerMouth: number;
  sideMouth: number;
  /** angle between cushion face and jaw face, degrees */
  cornerJawAngle: number;
  sideJawAngle: number;
  jawDepth: number;
}

export interface Table {
  spec: TableSpec;
  L: number;
  W: number;
  segments: CushionSegment[];
  /** jaw tips act as point cushions */
  tips: Vec2[];
  pockets: Pocket[];
}

const IN = 0.0254;

export const TABLE_SPECS: Record<string, TableSpec> = {
  '9ft': {
    name: '9 ft tournament (100" × 50")',
    length: 100 * IN,
    width: 50 * IN,
    cornerMouth: 4.5 * IN,
    sideMouth: 5.0 * IN,
    cornerJawAngle: 142,
    sideJawAngle: 104,
    jawDepth: 0.05,
  },
  '8ft': {
    name: '8 ft (88" × 44")',
    length: 88 * IN,
    width: 44 * IN,
    cornerMouth: 4.625 * IN,
    sideMouth: 5.125 * IN,
    cornerJawAngle: 142,
    sideJawAngle: 104,
    jawDepth: 0.05,
  },
  '7ft': {
    name: '7 ft bar box (78" × 39")',
    length: 78 * IN,
    width: 39 * IN,
    cornerMouth: 4.75 * IN,
    sideMouth: 5.25 * IN,
    cornerJawAngle: 142,
    sideJawAngle: 104,
    jawDepth: 0.05,
  },
};

const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });
const dot = (a: Vec2, b: Vec2) => a.x * b.x + a.y * b.y;
const norm = (a: Vec2): Vec2 => {
  const l = Math.hypot(a.x, a.y);
  return { x: a.x / l, y: a.y / l };
};
const rot = (a: Vec2, deg: number): Vec2 => {
  const t = (deg * Math.PI) / 180;
  const c = Math.cos(t);
  const s = Math.sin(t);
  return { x: a.x * c - a.y * s, y: a.x * s + a.y * c };
};

function segment(p0: Vec2, p1: Vec2, towards: Vec2): CushionSegment {
  const d = norm(sub(p1, p0));
  let n = { x: -d.y, y: d.x };
  const mid = mul(add(p0, p1), 0.5);
  if (dot(n, sub(towards, mid)) < 0) n = mul(n, -1);
  return { p0, p1, n };
}

/**
 * A jaw face starts at the tip and runs into the rail. `away` is the direction
 * along the cushion pointing away from the pocket; `outward` points off the table.
 */
function jawEnd(tip: Vec2, away: Vec2, outward: Vec2, angleDeg: number, depth: number): Vec2 {
  let d = rot(away, angleDeg);
  if (dot(d, outward) < 0) d = rot(away, -angleDeg);
  return add(tip, mul(d, depth));
}

export function makeTable(spec: TableSpec = TABLE_SPECS['9ft']): Table {
  const L = spec.length;
  const W = spec.width;
  const dc = spec.cornerMouth / Math.SQRT2; // jaw tip distance from the corner along each rail
  const hs = spec.sideMouth / 2;
  const segments: CushionSegment[] = [];
  const tips: Vec2[] = [];
  const pockets: Pocket[] = [];
  const centre: Vec2 = { x: L / 2, y: W / 2 };

  // Main cushions
  const rails: [Vec2, Vec2][] = [
    [{ x: dc, y: 0 }, { x: L / 2 - hs, y: 0 }],
    [{ x: L / 2 + hs, y: 0 }, { x: L - dc, y: 0 }],
    [{ x: dc, y: W }, { x: L / 2 - hs, y: W }],
    [{ x: L / 2 + hs, y: W }, { x: L - dc, y: W }],
    [{ x: 0, y: dc }, { x: 0, y: W - dc }],
    [{ x: L, y: dc }, { x: L, y: W - dc }],
  ];
  for (const [a, b] of rails) segments.push(segment(a, b, centre));

  const addPocket = (
    id: PocketId,
    tipA: Vec2,
    awayA: Vec2,
    outA: Vec2,
    tipB: Vec2,
    awayB: Vec2,
    outB: Vec2,
    angle: number,
    center: Vec2,
    radius: number,
  ) => {
    const endA = jawEnd(tipA, awayA, outA, angle, spec.jawDepth);
    const endB = jawEnd(tipB, awayB, outB, angle, spec.jawDepth);
    const mouthMid = mul(add(tipA, tipB), 0.5);
    segments.push(segment(tipA, endA, mouthMid));
    segments.push(segment(tipB, endB, mouthMid));
    tips.push(tipA, tipB);
    pockets.push({ id, center, radius, mouth: [tipA, tipB], jawEnds: [endA, endB] });
  };

  const co = 0.012; // corner capture circle offset behind the corner (per axis)
  const cr = 0.065;
  const so = 0.03; // side capture circle offset behind the nose line
  const sr = 0.045;
  const X = { x: 1, y: 0 };
  const Y = { x: 0, y: 1 };
  const nX = { x: -1, y: 0 };
  const nY = { x: 0, y: -1 };

  addPocket('BL', { x: dc, y: 0 }, X, nY, { x: 0, y: dc }, Y, nX, spec.cornerJawAngle, { x: -co, y: -co }, cr);
  addPocket('BR', { x: L - dc, y: 0 }, nX, nY, { x: L, y: dc }, Y, X, spec.cornerJawAngle, { x: L + co, y: -co }, cr);
  addPocket('TL', { x: dc, y: W }, X, Y, { x: 0, y: W - dc }, nY, nX, spec.cornerJawAngle, { x: -co, y: W + co }, cr);
  addPocket('TR', { x: L - dc, y: W }, nX, Y, { x: L, y: W - dc }, nY, X, spec.cornerJawAngle, { x: L + co, y: W + co }, cr);
  addPocket('BS', { x: L / 2 - hs, y: 0 }, nX, nY, { x: L / 2 + hs, y: 0 }, X, nY, spec.sideJawAngle, { x: L / 2, y: -so }, sr);
  addPocket('TS', { x: L / 2 - hs, y: W }, nX, Y, { x: L / 2 + hs, y: W }, X, Y, spec.sideJawAngle, { x: L / 2, y: W + so }, sr);

  return { spec, L, W, segments, tips, pockets };
}

export const POCKET_NAMES: Record<PocketId, string> = {
  BL: 'bottom-left corner',
  BS: 'bottom side',
  BR: 'bottom-right corner',
  TL: 'top-left corner',
  TS: 'top side',
  TR: 'top-right corner',
};
