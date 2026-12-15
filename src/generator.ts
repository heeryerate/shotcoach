/**
 * Practice-layout generator. Pure (no DOM): deterministic for a given seed,
 * respects locked balls, and grades layouts by simulating candidate shots.
 */
import { ghostBallAim, pocketTarget, solveAim } from './physics/analysis';
import { makeBall, type Ball } from './physics/ball';
import type { Shot } from './physics/collisions';
import type { PhysicsParams } from './physics/params';
import { simulate } from './physics/simulate';
import type { PocketId, Table } from './physics/table';
import { eightBallRack, mulberry32, nineBallRack, randomLayout, type BallPlacement } from './scenario';

export type GenSet = 'two' | 'three' | 'eightBreak' | 'eightRandom' | 'nineBreak' | 'nineRandom';
export type GenMode = 'any' | 'safety' | 'position' | 'best';

export const GEN_SETS: { key: GenSet; name: string; detail: string; random: boolean }[] = [
  { key: 'two', name: '2-ball', detail: 'cue, 1, 8', random: true },
  { key: 'three', name: '3-ball', detail: 'cue, 1, 2, 9', random: true },
  { key: 'eightBreak', name: '8-ball break', detail: 'full rack', random: false },
  { key: 'eightRandom', name: '8-ball random', detail: 'all 15 scattered', random: true },
  { key: 'nineBreak', name: '9-ball break', detail: 'diamond rack', random: false },
  { key: 'nineRandom', name: '9-ball random', detail: '1–9 scattered', random: true },
];

export const GEN_MODES: { key: GenMode; name: string; detail: string }[] = [
  { key: 'any', name: 'Snooker allowed', detail: 'anything goes' },
  { key: 'safety', name: 'Safety', detail: 'target hittable, nothing makeable' },
  { key: 'position', name: 'Shot & position', detail: 'pot it and get on the next ball' },
  { key: 'best', name: 'Best effort shot', detail: 'a makeable shot on the target' },
];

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
  const ids = balls.map((b) => b.id).filter((id) => id !== 0);
  if (ids.length === 0) return [];
  if (isEightBall(set)) {
    const others = ids.filter((id) => id !== 8);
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
}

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
    const balls = set === 'nineBreak' ? nineBallRack(table, R, seed) : eightBallRack(table, R, seed);
    const cue = balls[0];
    const head = balls.slice(1).reduce((a, b) => (b.x < a.x ? b : a));
    return { balls, aimDeg: deg(Math.atan2(head.y - cue.y, head.x - cue.x)), speed: 8, note: 'Break: aimed at the head ball.', satisfied: true };
  }

  const ids = SET_IDS[set];
  const fixed = locked.filter((b) => ids.includes(b.id)).map((b) => ({ ...b, locked: true }));
  const deadline = Date.now() + (opts.budgetMs ?? 400);
  const maxAttempts = opts.maxAttempts ?? 400;
  const rnd = mulberry32(seed);
  let fallback: GenResult | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const sub = Math.floor(rnd() * 2 ** 31);
    const balls = randomLayout(table, R, 0, sub, ids, fixed);
    if (balls.length < ids.length) continue; // locked balls left no room
    const targets = legalTargets(set, balls);
    const aimAtTarget = () => {
      const cue = balls.find((b) => b.id === 0)!;
      const t = balls.find((b) => b.id === targets[0])!;
      return deg(Math.atan2(t.y - cue.y, t.x - cue.x));
    };
    if (!fallback) fallback = { balls, aimDeg: aimAtTarget(), target: targets[0], note: '', satisfied: false };

    if (mode === 'any') return { balls, aimDeg: aimAtTarget(), target: targets[0], note: 'Random layout (snookers allowed).', satisfied: true };

    if (mode === 'safety') {
      if (!targets.some((t) => hittable(balls, t, R))) continue;
      if (makeableShots(table, P, balls, targets).length > 0) continue;
      return { balls, aimDeg: aimAtTarget(), target: targets[0], note: 'Safety: no makeable pot — play safe.', satisfied: true };
    }

    if (mode === 'best') {
      const shots = makeableShots(table, P, balls, targets);
      if (shots.length) {
        const s = shots[0];
        return {
          balls,
          aimDeg: s.aimDeg,
          stroke: s.stroke,
          target: s.target,
          pocket: s.pocket,
          note: `Makeable: ${s.target}-ball, ${s.cutDeg.toFixed(0)}° cut.`,
          satisfied: true,
        };
      }
    }

    if (mode === 'position') {
      const play = findPositionPlay(table, P, set, balls, deadline);
      if (play) {
        const { opt, stroke, aimDeg } = play;
        const spin = stroke.tipY === 0 ? 'center ball' : `${Math.abs(stroke.tipY)}R ${stroke.tipY > 0 ? 'follow' : 'draw'}`;
        return {
          balls,
          aimDeg,
          stroke,
          target: opt.target,
          pocket: opt.pocket,
          note: `Pot the ${opt.target} and get on the next ball (one way: ${spin}, cue ${stroke.speed} m/s).`,
          satisfied: true,
        };
      }
    }
    if (Date.now() > deadline) break;
  }
  const fb = fallback ?? { balls: randomLayout(table, R, 0, seed, ids, fixed), note: '', satisfied: false };
  return { ...fb, note: 'Could not satisfy the mode in time — closest random layout shown. Try Next.', satisfied: false };
}
