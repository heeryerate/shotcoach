import type { Shot } from './physics/collisions';
import type { PhysicsParams } from './physics/params';
import type { Table } from './physics/table';
import type { BallCount, GenMode, GenSet } from './generator';

export interface BallPlacement {
  id: number;
  x: number;
  y: number;
  /** kept in place by the generator */
  locked?: boolean;
}

/** Everything needed to reproduce a shot exactly. Serialised for sharing. */
export interface Scenario {
  version: 1;
  table: string;
  name?: string;
  balls: BallPlacement[];
  shot: Shot;
  params?: Partial<PhysicsParams>;
  /** the generator layout and option it came from; brk: the opening break is still to be played */
  layout?: ScenarioLayout;
}

export interface ScenarioLayout {
  set: GenSet;
  mode?: GenMode;
  count?: BallCount;
  brk?: boolean;
  /** 'image': read from a picture */
  from?: 'image';
}

export const DEFAULT_SHOT: Shot = { aimDeg: 0, speed: 2.0, tipX: 0, tipY: 0, elevDeg: 0 };

/** Deterministic PRNG so a random layout can be shared by its seed. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(arr: T[], rnd: () => number): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function rackPositions(table: Table, R: number, rows: number[]): { x: number; y: number }[] {
  const gap = 1e-4; // tiny gap: perfectly frozen racks are numerically degenerate
  const d = 2 * R + gap;
  const footX = table.L * 0.75;
  const out: { x: number; y: number }[] = [];
  rows.forEach((n, i) => {
    for (let k = 0; k < n; k++) out.push({ x: footX + i * d * (Math.sqrt(3) / 2), y: table.W / 2 + (k - (n - 1) / 2) * d });
  });
  return out;
}

export const headSpot = (t: Table) => ({ x: t.L * 0.25, y: t.W / 2 });

export type NineRack = 'traditional' | 'wpa2025';

/**
 * 9-ball diamond. Traditional / APA: the 1 on the foot spot, the 9 in the centre.
 * WPA 2025: the same diamond two rows toward the head, so the 9 is on the foot spot.
 */
export function nineBallRack(table: Table, R: number, seed = Date.now(), style: NineRack = 'traditional'): BallPlacement[] {
  const shift = style === 'wpa2025' ? 2 * (2 * R + 1e-4) * (Math.sqrt(3) / 2) : 0;
  const pos = rackPositions(table, R, [1, 2, 3, 2, 1]).map((p) => ({ x: p.x - shift, y: p.y }));
  const rnd = mulberry32(seed);
  const others = shuffle([2, 3, 4, 5, 6, 7, 8], rnd);
  const ids = [1, others[0], others[1], others[2], 9, others[3], others[4], others[5], others[6]];
  // rows: 0 | 1 2 | 3 4 5 | 6 7 | 8  -> centre of row 3 (index 4) is the 9
  return [{ id: 0, ...headSpot(table) }, ...pos.map((p, i) => ({ id: ids[i], ...p }))];
}

export function eightBallRack(table: Table, R: number, seed = Date.now()): BallPlacement[] {
  const pos = rackPositions(table, R, [1, 2, 3, 4, 5]);
  const rnd = mulberry32(seed);
  const solids = shuffle([1, 2, 3, 4, 5, 6, 7], rnd);
  const stripes = shuffle([9, 10, 11, 12, 13, 14, 15], rnd);
  const ids = new Array(15).fill(0);
  ids[4] = 8; // centre of the third row
  ids[10] = solids.pop()!; // back corners: one of each
  ids[14] = stripes.pop()!;
  const rest = shuffle([...solids, ...stripes], rnd);
  for (let i = 0; i < 15; i++) if (ids[i] === 0) ids[i] = rest.pop()!;
  return [{ id: 0, ...headSpot(table) }, ...pos.map((p, i) => ({ id: ids[i], ...p }))];
}

/**
 * Random layout: cue ball plus `count` object balls, never overlapping and
 * kept off the pocket mouths. Deterministic for a given seed.
 */
export function randomLayout(
  table: Table,
  R: number,
  count: number,
  seed: number,
  ids?: number[],
  fixed: BallPlacement[] = [],
): BallPlacement[] {
  const rnd = mulberry32(seed);
  const fixedIds = new Set(fixed.map((b) => b.id));
  const want = (ids ?? [0, ...Array.from({ length: count }, (_, i) => i + 1)]).filter((id) => !fixedIds.has(id));
  const out: BallPlacement[] = fixed.map((b) => ({ ...b }));
  const margin = R * 1.05;
  for (const id of want) {
    for (let tries = 0; tries < 500; tries++) {
      const x = margin + rnd() * (table.L - 2 * margin);
      const y = margin + rnd() * (table.W - 2 * margin);
      if (out.some((b) => Math.hypot(b.x - x, b.y - y) < 2.2 * R)) continue;
      if (table.pockets.some((p) => Math.hypot(p.center.x - x, p.center.y - y) < p.radius + 2 * R)) continue;
      out.push({ id, x, y });
      break;
    }
  }
  return out;
}

// ---- serialisation (JSON file + compact share link) ----

const round = (v: number, d = 5) => Math.round(v * 10 ** d) / 10 ** d;

export function toJSON(s: Scenario): string {
  return JSON.stringify(
    {
      ...s,
      balls: s.balls.map((b) => ({ id: b.id, x: round(b.x), y: round(b.y), ...(b.locked ? { locked: true } : {}) })),
      shot: Object.fromEntries(Object.entries(s.shot).map(([k, v]) => [k, round(v as number, 4)])),
    },
    null,
    2,
  );
}

export function fromJSON(text: string): Scenario {
  const o = JSON.parse(text);
  if (o.version !== 1 || !Array.isArray(o.balls) || !o.shot) throw new Error('Not a ShotCoach scenario file');
  for (const b of o.balls) if (typeof b.id !== 'number' || typeof b.x !== 'number' || typeof b.y !== 'number') throw new Error('Bad ball entry');
  const balls: BallPlacement[] = o.balls.map((b: BallPlacement) => ({ id: b.id, x: b.x, y: b.y, ...(b.locked ? { locked: true } : {}) }));
  const layout = o.layout && typeof o.layout.set === 'string' ? (o.layout as ScenarioLayout) : undefined;
  return { version: 1, table: o.table ?? '9ft', name: o.name, balls, shot: { ...DEFAULT_SHOT, ...o.shot }, params: o.params, layout };
}

export function toHash(s: Scenario): string {
  const compact = [
    s.table,
    s.balls.map((b) => `${b.id}:${Math.round(b.x * 1e4)}:${Math.round(b.y * 1e4)}${b.locked ? ':L' : ''}`).join(','),
    [s.shot.aimDeg, s.shot.speed, s.shot.tipX, s.shot.tipY, s.shot.elevDeg].map((v) => round(v, 4)).join(','),
    ...(s.layout ? [[s.layout.set, s.layout.mode ?? '', s.layout.count ?? '', s.layout.brk ? 1 : 0, ...(s.layout.from ? [s.layout.from] : [])].join(',')] : []),
  ].join('|');
  return 's=' + encodeURIComponent(compact);
}

export function fromHash(hash: string): Scenario | null {
  const m = /s=([^&]+)/.exec(hash);
  if (!m) return null;
  try {
    const [table, ballsS, shotS, layoutS] = decodeURIComponent(m[1]).split('|');
    const balls = ballsS.split(',').map((t) => {
      const [idS, xS, yS, flag] = t.split(':');
      const b: BallPlacement = { id: Number(idS), x: Number(xS) / 1e4, y: Number(yS) / 1e4 };
      if (flag === 'L') b.locked = true;
      return b;
    });
    if (balls.some((b) => !Number.isFinite(b.x + b.y + b.id))) return null;
    const [aimDeg, speed, tipX, tipY, elevDeg] = shotS.split(',').map(Number);
    if ([aimDeg, speed, tipX, tipY, elevDeg].some((v) => !Number.isFinite(v))) return null;
    let layout: ScenarioLayout | undefined;
    if (layoutS) {
      const [set, mode, count, brk, from] = layoutS.split(',');
      layout = { set: set as GenSet, brk: brk === '1' };
      if (from === 'image') layout.from = 'image';
      if (mode) layout.mode = mode as GenMode;
      if (count) layout.count = count === 'random' ? 'random' : Number(count);
    }
    return { version: 1, table, balls, shot: { aimDeg, speed, tipX, tipY, elevDeg }, layout };
  } catch {
    return null;
  }
}
