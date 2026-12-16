/**
 * Practice-layout generator. Pure (no DOM): deterministic for a given seed,
 * respects locked balls, and grades layouts by simulating candidate shots.
 */
import { ghostBallAim, pocketTarget, solveAim } from './physics/analysis';
import { makeBall, type Ball } from './physics/ball';
import type { Shot } from './physics/collisions';
import type { PhysicsParams } from './physics/params';
import { BLOCKER_ID, simulate } from './physics/simulate';
import { CUE_CHECK_MIN_ELEV, stickHits } from './physics/cue';
import type { PocketId, Table } from './physics/table';
import { eightBallRack, mulberry32, nineBallRack, randomLayout, type BallPlacement, type NineRack } from './scenario';

export type GenSet = 'two' | 'three' | 'eightBreak' | 'eightRandom' | 'nineBreak' | 'nineRandom';
export type GenMode = 'all' | 'snooker' | 'safety' | 'position' | 'backSnooker';
export type BallCount = number | 'random';

/** `modes`: difficulty modes apply; `maxBalls`: object-ball count is configurable (1..maxBalls). */
export const GEN_SETS: { key: GenSet; name: string; modes: boolean; maxBalls?: number }[] = [
  { key: 'two', name: '2-ball', modes: true },
  { key: 'three', name: '3-ball', modes: true },
  { key: 'eightBreak', name: '8-ball break', modes: false },
  { key: 'eightRandom', name: '8-ball random', modes: false, maxBalls: 15 },
  { key: 'nineBreak', name: '9-ball break', modes: false },
  { key: 'nineRandom', name: '9-ball random', modes: false, maxBalls: 9 },
];

export const GEN_MODES: { key: GenMode; name: string }[] = [
  { key: 'all', name: 'All' },
  { key: 'snooker', name: 'Snooker' },
  { key: 'safety', name: 'Safety' },
  { key: 'position', name: 'Shot & position' },
  { key: 'backSnooker', name: 'Back snooker' },
];

export { BLOCKER_ID };

const SET_IDS: Record<GenSet, number[]> = {
  two: [0, 1, 8],
  three: [0, 1, 2, 9],
  eightBreak: [0, ...range(1, 15)],
  eightRandom: [0, ...range(1, 15)],
  nineBreak: [0, ...range(1, 9)],
  nineRandom: [0, ...range(1, 9)],
};

function range(a: number, b: number) {
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
}

export const isEightBall = (set: GenSet) => set === 'eightBreak' || set === 'eightRandom';

/** Balls that may legally be played next. */
export function legalTargets(set: GenSet, balls: BallPlacement[]): number[] {
  const ids = balls.map((b) => b.id).filter((id) => id !== 0 && id !== BLOCKER_ID);
  if (ids.length === 0) return [];
  if (isEightBall(set)) {
    const others = ids.filter((id) => id !== 8).sort((a, b) => a - b);
    return others.length ? others : [8];
  }
  return [Math.min(...ids)];
}

export interface ShotOption {
  target: number;
  pocket: PocketId;
  aimDeg: number;
  cutDeg: number;
  /** confirmed by full simulation */
  confirmed: boolean;
  /** the stroke that confirmed it */
  stroke?: Omit<Shot, 'aimDeg'>;
}

export interface GenResult {
  balls: BallPlacement[];
  /** suggested aim (straight at the head ball for breaks, a makeable shot otherwise) */
  aimDeg?: number;
  speed?: number;
  /** the stroke that makes the suggested shot work (tip, speed) */
  stroke?: Omit<Shot, 'aimDeg'>;
  target?: number;
  pocket?: PocketId;
  note: string;
  /** true when the requested mode was satisfied */
  satisfied: boolean;
}

// ---------- geometry ----------

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const ex = bx - ax;
  const ey = by - ay;
  const l2 = ex * ex + ey * ey;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * ex + (py - ay) * ey) / l2)) : 0;
  return Math.hypot(px - (ax + t * ex), py - (ay + t * ey));
}

function corridorClear(balls: BallPlacement[], skip: Set<number>, ax: number, ay: number, bx: number, by: number, R: number) {
  return balls.every((b) => skip.has(b.id) || segDist(b.x, b.y, ax, ay, bx, by) >= 2 * R);
}

const deg = (r: number) => (r * 180) / Math.PI;

/** Geometric candidates (clear paths, sane cut and pocket approach), easiest first. */
export function geometricShots(table: Table, balls: BallPlacement[], targets: number[], R: number, maxCut = 70): ShotOption[] {
  const cue = balls.find((b) => b.id === 0);
  if (!cue) return [];
  const out: ShotOption[] = [];
  for (const tid of targets) {
    const ob = balls.find((b) => b.id === tid);
    if (!ob) continue;
    for (const p of table.pockets) {
      const pt = pocketTarget(table, p);
      const dx = pt.x - ob.x;
      const dy = pt.y - ob.y;
      const l = Math.hypot(dx, dy);
      const gx = ob.x - (dx / l) * 2 * R;
      const gy = ob.y - (dy / l) * 2 * R;
      const cx = gx - cue.x;
      const cy = gy - cue.y;
      const cl = Math.hypot(cx, cy);
      if (cl < 1e-6) continue;
      const cut = deg(Math.acos(Math.max(-1, Math.min(1, (cx * dx + cy * dy) / (cl * l)))));
      if (cut > maxCut) continue;
      // side pockets refuse shallow approaches
      if (p.id === 'BS' || p.id === 'TS') {
        const ny = p.id === 'BS' ? -1 : 1;
        const app = deg(Math.acos(Math.max(-1, Math.min(1, (dy / l) * ny))));
        if (app > 55) continue;
      }
      // the cue ball passes through the fake blocker; the object ball does not
      if (!corridorClear(balls, new Set([0, tid]), cue.x, cue.y, gx, gy, R)) continue;
      if (!corridorClear(balls, new Set([0, tid]), ob.x, ob.y, pt.x, pt.y, R)) continue;
      out.push({ target: tid, pocket: p.id, aimDeg: ghostBallAim(cue as Ball, ob as Ball, pt, R), cutDeg: cut, confirmed: false });
    }
  }
  return out.sort((a, b) => a.cutDeg - b.cutDeg);
}

const toBalls = (list: BallPlacement[]) => list.map((b) => makeBall(b.id, b.x, b.y));

/** Pot the target with a given stroke? Returns the result's surviving layout if so. */
function tryStroke(table: Table, P: PhysicsParams, balls: BallPlacement[], opt: ShotOption, stroke: Omit<Shot, 'aimDeg'>) {
  const p = table.pockets.find((q) => q.id === opt.pocket)!;
  const pt = pocketTarget(table, p);
  const sol = solveAim(table, toBalls(balls), 0, opt.target, pt, { ...stroke, aimDeg: opt.aimDeg }, P);
  if (!sol.ok) return null;
  const res = simulate(table, toBalls(balls), 0, { ...stroke, aimDeg: sol.aimDeg }, P, { maxTime: 20 });
  const tgt = res.final.find((b) => b.id === opt.target)!;
  const cue = res.final.find((b) => b.id === 0)!;
  if (tgt.state !== 'pocketed' || cue.state === 'pocketed') return null;
  // no other ball may drop by accident (keeps drills clean)
  if (res.final.some((b) => b.id !== 0 && b.id !== opt.target && b.state === 'pocketed')) return null;
  return {
    aimDeg: sol.aimDeg,
    after: res.final.filter((b) => b.state !== 'pocketed').map((b) => ({ id: b.id, x: b.x, y: b.y })),
  };
}

const CONFIRM_STROKES: Omit<Shot, 'aimDeg'>[] = [
  { speed: 2.0, tipX: 0, tipY: 0, elevDeg: 0 },
  { speed: 3.2, tipX: 0, tipY: 0, elevDeg: 0 },
];

/** Shots that geometry allows and the simulator confirms. */
export function makeableShots(table: Table, P: PhysicsParams, balls: BallPlacement[], targets: number[], limit = 1): ShotOption[] {
  const out: ShotOption[] = [];
  for (const c of geometricShots(table, balls, targets, P.R)) {
    for (const st of CONFIRM_STROKES) {
      const r = tryStroke(table, P, balls, c, st);
      if (r) {
        out.push({ ...c, aimDeg: r.aimDeg, confirmed: true, stroke: st });
        break;
      }
    }
    if (out.length >= limit) break;
  }
  return out;
}

/** Can the cue ball reach some part of the target on a straight line? */
export function hittable(balls: BallPlacement[], target: number, R: number): boolean {
  const cue = balls.find((b) => b.id === 0);
  const ob = balls.find((b) => b.id === target);
  if (!cue || !ob) return false;
  const base = Math.atan2(cue.y - ob.y, cue.x - ob.x);
  for (let k = -8; k <= 8; k++) {
    const a = base + (k * Math.PI) / 18; // ±80°
    const gx = ob.x + Math.cos(a) * 2 * R;
    const gy = ob.y + Math.sin(a) * 2 * R;
    if (corridorClear(balls, new Set([0, target]), cue.x, cue.y, gx, gy, R)) return true;
  }
  return false;
}

const POSITION_STROKES: Omit<Shot, 'aimDeg'>[] = [];
for (const speed of [1.6, 2.4, 3.4, 4.6]) for (const tipY of [-0.4, -0.2, 0, 0.2, 0.4]) POSITION_STROKES.push({ speed, tipX: 0, tipY, elevDeg: 0 });

/** A stroke that pots a target and leaves a makeable shot on the next legal ball. */
export function findPositionPlay(table: Table, P: PhysicsParams, set: GenSet, balls: BallPlacement[], deadline: number) {
  const targets = legalTargets(set, balls);
  for (const c of geometricShots(table, balls, targets, P.R)) {
    for (const st of POSITION_STROKES) {
      if (Date.now() > deadline) return null;
      const r = tryStroke(table, P, balls, c, st);
      if (!r) continue;
      const next = legalTargets(set, r.after);
      if (next.length === 0) return { opt: c, stroke: st, aimDeg: r.aimDeg };
      if (geometricShots(table, r.after, next, P.R, 60).length > 0) return { opt: c, stroke: st, aimDeg: r.aimDeg };
    }
  }
  return null;
}

export interface GenOptions {
  /** ms of search before falling back */
  budgetMs?: number;
  maxAttempts?: number;
  /** object balls for 8/9-ball random (the 8/9 is always one of them) */
  count?: BallCount;
  /** 9-ball rack style */
  nineRack?: NineRack;
}

/** Ball ids for a set: 8/9-ball random keep the 8 (9) and a seeded pick of the rest. */
export function setIds(set: GenSet, seed: number, count: BallCount = 'random', locked: number[] = []): number[] {
  const all = SET_IDS[set];
  const info = GEN_SETS.find((g) => g.key === set)!;
  if (!info.maxBalls) return all;
  const key = set === 'eightRandom' ? 8 : 9;
  const rnd = mulberry32(seed ^ 0x5bd1e995);
  const max = info.maxBalls;
  const n = count === 'random' ? 1 + Math.floor(rnd() * max) : Math.max(1, Math.min(max, Math.round(count)));
  const must = new Set([0, key, ...locked.filter((id) => all.includes(id))]);
  const rest = all.filter((id) => !must.has(id));
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  const objects = must.size - 1; // excluding the cue ball
  return [...must, ...rest.slice(0, Math.max(0, n - objects))].sort((a, b) => a - b);
}

const overlaps = (balls: BallPlacement[], p: { x: number; y: number }, R: number, skip = -1) =>
  balls.some((b) => b.id !== skip && Math.hypot(b.x - p.x, b.y - p.y) < 2 * R + 1e-3);
const onCloth = (t: Table, p: { x: number; y: number }, R: number) => p.x >= R && p.x <= t.L - R && p.y >= R && p.y <= t.W - R;

export function generate(
  table: Table,
  P: PhysicsParams,
  set: GenSet,
  mode: GenMode,
  seed: number,
  locked: BallPlacement[] = [],
  opts: GenOptions = {},
): GenResult {
  const R = P.R;
  if (set === 'eightBreak' || set === 'nineBreak') {
    const balls = set === 'nineBreak' ? nineBallRack(table, R, seed, opts.nineRack) : eightBallRack(table, R, seed);
    const cue = balls[0];
    const head = balls.slice(1).reduce((a, b) => (b.x < a.x ? b : a));
    return { balls, aimDeg: deg(Math.atan2(head.y - cue.y, head.x - cue.x)), speed: 9, note: 'Break: aimed at the head ball.', satisfied: true };
  }

  const ids = setIds(set, seed, opts.count, locked.map((b) => b.id));
  const info = GEN_SETS.find((g) => g.key === set)!;
  const m: GenMode = info.modes ? mode : 'all';
  const fixedIds = m === 'safety' || m === 'backSnooker' ? [...ids, BLOCKER_ID] : ids;
  const fixed = locked.filter((b) => fixedIds.includes(b.id)).map((b) => ({ ...b, locked: true }));
  const deadline = Date.now() + (opts.budgetMs ?? 400);
  const maxAttempts = opts.maxAttempts ?? 400;
  const rnd = mulberry32(seed);
  let fallback: GenResult | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const sub = Math.floor(rnd() * 2 ** 31);
    const balls = randomLayout(table, R, 0, sub, ids, fixed.filter((b) => b.id !== BLOCKER_ID));
    if (balls.length < ids.length) continue; // locked balls left no room
    const targets = legalTargets(set, balls);
    const target = targets[0];
    const aimAt = (bs: BallPlacement[]) => {
      const cue = bs.find((b) => b.id === 0)!;
      const t = bs.find((b) => b.id === target)!;
      return deg(Math.atan2(t.y - cue.y, t.x - cue.x));
    };
    if (!fallback) fallback = { balls, aimDeg: aimAt(balls), target, note: '', satisfied: false };

    if (m === 'all') return { balls, aimDeg: aimAt(balls), target, note: 'Random layout.', satisfied: true };

    if (m === 'snooker') {
      const s2 = makeSnooker(table, balls, target, R, rnd);
      if (s2) return { balls: s2, aimDeg: aimAt(s2), target, note: `Snooker: the ${target}-ball is hidden.`, satisfied: true };
    }

    if (m === 'safety' && hittable(balls, target, R)) {
      const s2 = makeSafety(table, P, balls, target, R, rnd, fixed.find((b) => b.id === BLOCKER_ID));
      if (s2) return { balls: s2, aimDeg: aimAt(s2), target, note: `Safety: the ${target}-ball can be hit but not made.`, satisfied: true };
    }

    if (m === 'backSnooker' && hittable(balls, target, R)) {
      const b = makeBackSnooker(table, P, balls, target, R, rnd, fixed.find((q) => q.id === BLOCKER_ID));
      if (b) {
        const aim = aimAt(b.balls);
        return { balls: b.balls, aimDeg: aim, target, note: `Back snooker: elevate ≥ ${b.minElev}° to reach the cue ball.`, satisfied: true };
      }
    }

    if (m === 'position' && hittable(balls, target, R)) {
      const shots = makeableShots(table, P, balls, [target]);
      if (shots.length) {
        const s3 = shots[0];
        return {
          balls,
          aimDeg: s3.aimDeg,
          stroke: s3.stroke,
          target,
          pocket: s3.pocket,
          note: `Makeable: ${target}-ball, ${s3.cutDeg.toFixed(0)}° cut.`,
          satisfied: true,
        };
      }
    }
    if (Date.now() > deadline) break;
  }
  const fb = fallback ?? { balls: randomLayout(table, R, 0, seed, ids, fixed.filter((b) => b.id !== BLOCKER_ID)), note: '', satisfied: false };
  return { ...fb, note: 'Could not satisfy the mode in time — closest random layout shown. Try Next.', satisfied: false };
}

/**
 * Move another (unlocked) ball somewhere between the cue ball and the target,
 * not necessarily touching it and not necessarily dead in line, until no
 * straight route reaches the target.
 */
function makeSnooker(table: Table, balls: BallPlacement[], target: number, R: number, rnd: () => number): BallPlacement[] | null {
  const cue = balls.find((b) => b.id === 0)!;
  const ob = balls.find((b) => b.id === target)!;
  const movers = balls.filter((b) => b.id !== 0 && b.id !== target && b.id !== BLOCKER_ID && !b.locked);
  const d = Math.hypot(ob.x - cue.x, ob.y - cue.y);
  if (!movers.length || d < 8 * R) return null;
  const ux = (ob.x - cue.x) / d;
  const uy = (ob.y - cue.y) / d;
  for (let k = 0; k < 12; k++) {
    const f = 0.15 + rnd() * 0.75;
    const along = Math.min(d * f, d - 2 * R - 0.001);
    if (along < 2 * R + 0.001) continue;
    const side = (rnd() * 2 - 1) * 1.5 * R;
    const p = { x: cue.x + ux * along - uy * side, y: cue.y + uy * along + ux * side };
    const mover = movers[Math.floor(rnd() * movers.length)];
    if (!onCloth(table, p, R) || overlaps(balls, p, R, mover.id)) continue;
    const out = balls.map((b) => (b.id === mover.id ? { ...b, x: p.x, y: p.y } : b));
    if (!hittable(out, target, R)) return out;
  }
  return null;
}

/**
 * Put the fake blocker right behind the cue ball (0 to 2 ball widths of gap)
 * on the natural cue-to-target line: a level cue cannot reach the ball, an
 * elevated one (follow or centre) can.
 */
function makeBackSnooker(
  table: Table,
  P: PhysicsParams,
  balls: BallPlacement[],
  target: number,
  R: number,
  rnd: () => number,
  lockedBlocker?: BallPlacement,
): { balls: BallPlacement[]; minElev: number } | null {
  const cue = balls.find((b) => b.id === 0)!;
  const ob = balls.find((b) => b.id === target)!;
  const aim = deg(Math.atan2(ob.y - cue.y, ob.x - cue.x));
  /** smallest elevation that clears B; the layout must need more than the 10° the cue check ignores */
  const check = (out: BallPlacement[]) => {
    const at = (e: number) => stickHits(out, 0, { aimDeg: aim, speed: 2, tipX: 0, tipY: 0, elevDeg: e }, P);
    if (at(CUE_CHECK_MIN_ELEV) !== BLOCKER_ID) return null;
    for (let e = CUE_CHECK_MIN_ELEV + 1; e <= 75; e++) if (at(e) == null) return e;
    return null;
  };
  if (lockedBlocker) {
    const out = [...balls, lockedBlocker];
    const e = overlaps(balls, lockedBlocker, R) ? null : check(out);
    return e == null ? null : { balls: out, minElev: e };
  }
  const d = Math.hypot(ob.x - cue.x, ob.y - cue.y);
  const ux = (cue.x - ob.x) / d;
  const uy = (cue.y - ob.y) / d;
  for (let k = 0; k < 6; k++) {
    const dist = 2 * R + 0.001 + rnd() * 4 * R; // gap 0..2 ball widths
    const p = { x: cue.x + ux * dist, y: cue.y + uy * dist };
    if (!onCloth(table, p, R) || overlaps(balls, p, R)) continue;
    const out = [...balls, { id: BLOCKER_ID, ...p }];
    const e = check(out);
    if (e != null) return { balls: out, minElev: e };
  }
  return null;
}

/** Hittable but not makeable: add the grey blocker on the pot line if needed. */
function makeSafety(
  table: Table,
  P: PhysicsParams,
  balls: BallPlacement[],
  target: number,
  R: number,
  rnd: () => number,
  lockedBlocker?: BallPlacement,
): BallPlacement[] | null {
  if (lockedBlocker) {
    const out = [...balls, lockedBlocker];
    if (overlaps(balls, lockedBlocker, R)) return null;
    return hittable(out, target, R) && makeableShots(table, P, out, [target]).length === 0 ? out : null;
  }
  const shots = makeableShots(table, P, balls, [target], 6);
  if (shots.length === 0) return balls;
  // one blocker can only cover one pocket: only try layouts with a single way in
  const pockets = new Set(shots.map((s) => s.pocket));
  if (pockets.size > 1) return null;
  const ob = balls.find((b) => b.id === target)!;
  const p = table.pockets.find((q) => q.id === shots[0].pocket)!;
  const t = pocketTarget(table, p);
  const l = Math.hypot(t.x - ob.x, t.y - ob.y);
  for (let k = 0; k < 5; k++) {
    const dist = Math.min(l - R, 3 * R + rnd() * 0.3);
    if (dist < 3 * R) break;
    const q = { x: ob.x + ((t.x - ob.x) / l) * dist, y: ob.y + ((t.y - ob.y) / l) * dist };
    if (!onCloth(table, q, R) || overlaps(balls, q, R)) continue;
    const out = [...balls, { id: BLOCKER_ID, ...q }];
    if (hittable(out, target, R) && makeableShots(table, P, out, [target]).length === 0) return out;
  }
  return null;
}
