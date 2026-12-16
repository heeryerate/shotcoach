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
  /** 'WPA' tournament spec, or a common home size */
  standard: 'WPA' | 'home';
  /** playing surface, nose to nose (m) */
  length: number;
  width: number;
  /** distance between the corner jaw tips (m) */
  cornerMouth: number;
  sideMouth: number;
  /** angle between cushion face and jaw face, degrees */
  cornerJawAngle: number;
  sideJawAngle: number;
  /** cushion width (nose to back) and full rail width including it (m) */
  cushionWidth: number;
  railWidth: number;
  /** sight (diamond) centre distance from the cushion nose (m) */
  sightOffset: number;
  /** shelf: mouth line (corner: its midpoint, along 45°) to the edge of the drop hole (m) */
  cornerShelf: number;
  sideShelf: number;
  /** drop hole radius (m): a ball whose centre passes over it falls */
  cornerDrop: number;
  sideDrop: number;
}

/** One cushion: nose edge (from the jaw tip at one end to the other) and its back edge. */
export interface CushionShape {
  nose: [Vec2, Vec2];
  back: [Vec2, Vec2];
}

export interface Table {
  spec: TableSpec;
  L: number;
  W: number;
  segments: CushionSegment[];
  /** jaw tips act as point cushions */
  tips: Vec2[];
  pockets: Pocket[];
  /** cushion outlines for drawing */
  cushions: CushionShape[];
}

const IN = 0.0254;

/**
 * Tables from references/pool-table-reference (WPA equipment specs): balls and
 * pockets are the same on every table; only the playing surface changes.
 */
const common = {
  cornerMouth: 4.5 * IN,
  sideMouth: 5.0 * IN,
  cornerJawAngle: 142,
  sideJawAngle: 104,
  cushionWidth: 2 * IN,
  railWidth: 6 * IN,
  sightOffset: 3.6875 * IN,
  cornerShelf: 1.5 * IN,
  sideShelf: 0.1875 * IN,
  cornerDrop: 2.4 * IN,
  sideDrop: 2.25 * IN,
};

export const TABLE_SPECS: Record<string, TableSpec> = {
  '9ft': { name: '9 ft tournament: 100″ × 50″ (WPA)', standard: 'WPA', length: 100 * IN, width: 50 * IN, ...common },
  '8ft': { name: '8 ft: 92″ × 46″ (WPA)', standard: 'WPA', length: 92 * IN, width: 46 * IN, ...common },
  '8ft-home': { name: '8 ft home: 88″ × 44″', standard: 'home', length: 88 * IN, width: 44 * IN, ...common },
  '7ft': { name: '7 ft bar box: 78″ × 39″', standard: 'home', length: 78 * IN, width: 39 * IN, ...common },
};

const fmtIn = (v: number) => String(Math.round(v * 2) / 2);
/** Key of a temporary table of any size (inches), e.g. `custom:81x40.5`. */
export const customTableKey = (lengthM: number, widthM: number) => `custom:${fmtIn(lengthM / IN)}x${fmtIn(widthM / IN)}`;

/** A table spec by key: a built-in one, or a temporary `custom:<L>x<W>` (inches). */
export function tableSpec(key: string): TableSpec | undefined {
  if (TABLE_SPECS[key]) return TABLE_SPECS[key];
  const m = /^custom:(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)$/.exec(key);
  if (!m) return undefined;
  const L = +m[1];
  const W = +m[2];
  if (!(L >= 40 && L <= 160 && W >= 20 && W <= 80 && L > W)) return undefined;
  return { name: `Custom ${L}″ × ${W}″ (from picture)`, standard: 'home', length: L * IN, width: W * IN, ...common };
}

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
    // jaw face runs from the nose tip to the back of the cushion
    const depth = spec.cushionWidth / Math.sin(((180 - angle) * Math.PI) / 180);
    const endA = jawEnd(tipA, awayA, outA, angle, depth);
    const endB = jawEnd(tipB, awayB, outB, angle, depth);
    const mouthMid = mul(add(tipA, tipB), 0.5);
    segments.push(segment(tipA, endA, mouthMid));
    segments.push(segment(tipB, endB, mouthMid));
    tips.push(tipA, tipB);
    pockets.push({ id, center, radius, mouth: [tipA, tipB], jawEnds: [endA, endB] });
  };

  // drop holes: the edge is one shelf behind the mouth line
  // the mouth midpoint is mouth/2 from the corner along 45°; the hole edge is a shelf further in toward the corner
  const co = (spec.cornerDrop - (spec.cornerMouth / 2 - spec.cornerShelf)) / Math.SQRT2; // per axis, behind the corner
  const cr = spec.cornerDrop;
  const so = spec.sideShelf + spec.sideDrop; // behind the nose line
  const sr = spec.sideDrop;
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

  // cushion outlines: nose between jaw tips, back between the jaw ends
  const key = (q: Vec2) => `${q.x.toFixed(6)},${q.y.toFixed(6)}`;
  const endOf = new Map<string, Vec2>();
  for (const p of pockets) {
    endOf.set(key(p.mouth[0]), p.jawEnds[0]);
    endOf.set(key(p.mouth[1]), p.jawEnds[1]);
  }
  const cushions: CushionShape[] = rails.map(([a, b]) => ({ nose: [a, b], back: [endOf.get(key(a))!, endOf.get(key(b))!] }));

  return { spec, L, W, segments, tips, pockets, cushions };
}

export const POCKET_NAMES: Record<PocketId, string> = {
  BL: 'bottom-left corner',
  BS: 'bottom side',
  BR: 'bottom-right corner',
  TL: 'top-left corner',
  TS: 'top side',
  TR: 'top-right corner',
};
