import {
  acceleration,
  classify,
  cloneBall,
  evolve,
  isMoving,
  isTranslating,
  transitionTime,
  type Ball,
  type MotionState,
} from './ball';
import { resolveBallBall, resolveCushion, strike, type Shot, type StrikeInfo } from './collisions';
import type { PhysicsParams } from './params';
import { firstClosing } from './poly';
import type { PocketId, Table } from './table';

/** One piece of a ball's path: r(t) = r0 + v0 (t - t0) + 0.5 a (t - t0)^2 */
export interface PathSegment {
  t0: number;
  t1: number;
  x0: number;
  y0: number;
  vx0: number;
  vy0: number;
  ax: number;
  ay: number;
  state: MotionState;
  /** angular velocity at t0 */
  wx0: number;
  wy0: number;
  wz0: number;
  /** angular acceleration of wx, wy while sliding (rolling: w follows v) */
  awx: number;
  awy: number;
  /** |dwz/dt| (wz decays linearly to zero) */
  wzDecel: number;
  /** height of the ball bottom and vertical speed at t0 (airborne: z'' = -g) */
  z0: number;
  vz0: number;
}

export type SimEvent =
  | {
      type: 'ball';
      t: number;
      a: number;
      b: number;
      /** positions at contact */
      ax: number;
      ay: number;
      bx: number;
      by: number;
      /** velocities just before / after */
      vaIn: [number, number];
      vbIn: [number, number];
      vaOut: [number, number];
      vbOut: [number, number];
      mu: number;
    }
  | { type: 'cushion'; t: number; ball: number; x: number; y: number }
  | { type: 'pocket'; t: number; ball: number; pocket: PocketId; x: number; y: number }
  /** a jumping ball cleared the rail */
  | { type: 'offTable'; t: number; ball: number; x: number; y: number };

export interface SimResult {
  duration: number;
  paths: Map<number, PathSegment[]>;
  events: SimEvent[];
  start: Ball[];
  final: Ball[];
  strike: StrikeInfo;
  truncated: boolean;
}

export interface SimOptions {
  maxTime?: number;
  maxEvents?: number;
  /** balls that bounce off the fake blocker (default: the lowest-numbered object ball) */
  blockerHits?: number[];
}

/**
 * The fake "B" blocker: a fixed post, not a ball. Only the target ball (by
 * default the lowest-numbered object ball) bounces off it; every other ball
 * passes through, and it never moves.
 */
export const BLOCKER_ID = 16;

export function defaultBlockerHits(balls: { id: number }[]): number[] {
  const ids = balls.map((b) => b.id).filter((id) => id !== 0 && id !== BLOCKER_ID);
  return ids.length ? [Math.min(...ids)] : [];
}

type Next =
  | { kind: 'transition'; t: number }
  | { kind: 'ball'; t: number; i: number; j: number }
  | { kind: 'cushion'; t: number; i: number; nx: number; ny: number }
  | { kind: 'pocket'; t: number; i: number; pocket: PocketId };

function reach(b: Ball, P: PhysicsParams, t: number): number {
  if (!isTranslating(b)) return 0;
  const [ax, ay] = acceleration(b, P);
  return Math.hypot(b.vx, b.vy) * t + 0.5 * Math.hypot(ax, ay) * t * t;
}

/** |rel(t)|^2 - D^2 for rel(t) = C + B t + A t^2 (z terms optional) */
function quartic(Cx: number, Cy: number, Bx: number, By: number, Ax: number, Ay: number, D: number, Cz = 0, Bz = 0, Az = 0) {
  return [
    Cx * Cx + Cy * Cy + Cz * Cz - D * D,
    2 * (Bx * Cx + By * Cy + Bz * Cz),
    Bx * Bx + By * By + Bz * Bz + 2 * (Ax * Cx + Ay * Cy + Az * Cz),
    2 * (Ax * Bx + Ay * By + Az * Bz),
    Ax * Ax + Ay * Ay + Az * Az,
  ];
}

/** Height above the slate a ball bottom must clear to fly over the rail. */
const railTop = (P: PhysicsParams) => P.cushionHeight + 0.004;

export function simulate(
  table: Table,
  balls: Ball[],
  cueId: number,
  shot: Shot,
  P: PhysicsParams,
  opts: SimOptions = {},
): SimResult {
  const maxTime = opts.maxTime ?? 60;
  const maxEvents = opts.maxEvents ?? 4000;
  const bs = balls.map(cloneBall);
  const start = balls.map(cloneBall);
  const R = P.R;
  const cue = bs.find((b) => b.id === cueId);
  if (!cue) throw new Error('no cue ball');
  const strikeInfo = strike(cue, shot, P);
  const blockerHits = new Set(opts.blockerHits ?? defaultBlockerHits(bs));
  /** pairs with the blocker only interact if the other ball is one it stops */
  const interacts = (a: Ball, b: Ball) =>
    a.id === BLOCKER_ID ? blockerHits.has(b.id) : b.id === BLOCKER_ID ? blockerHits.has(a.id) : true;

  const paths = new Map<number, PathSegment[]>();
  for (const b of bs) paths.set(b.id, []);
  const events: SimEvent[] = [];
  let time = 0;
  let nEvents = 0;
  let truncated = false;

  while (true) {
    const moving = bs.filter(isMoving);
    if (moving.length === 0) break;
    if (time > maxTime || nEvents > maxEvents) {
      truncated = true;
      break;
    }
    nEvents++;

    let next: Next = { kind: 'transition', t: Infinity };
    for (const b of moving) {
      const t = transitionTime(b, P);
      if (t < next.t) next = { kind: 'transition', t };
    }

    const acc = new Map<number, [number, number]>();
    for (const b of bs) acc.set(b.id, acceleration(b, P));

    // ball-ball
    for (let i = 0; i < bs.length; i++) {
      const a = bs[i];
      if (a.state === 'pocketed') continue;
      for (let j = i + 1; j < bs.length; j++) {
        const b = bs[j];
        if (b.state === 'pocketed') continue;
        if (!isTranslating(a) && !isTranslating(b)) continue;
        if (!interacts(a, b)) continue;
        const gap = Math.hypot(a.x - b.x, a.y - b.y) - 2 * R;
        if (gap > reach(a, P, next.t) + reach(b, P, next.t) + 1e-9) continue;
        const aa = acc.get(a.id)!;
        const ab = acc.get(b.id)!;
        const gz = (q: Ball) => (q.state === 'airborne' ? -0.5 * P.g : 0);
        const c = quartic(
          a.x - b.x,
          a.y - b.y,
          a.vx - b.vx,
          a.vy - b.vy,
          0.5 * (aa[0] - ab[0]),
          0.5 * (aa[1] - ab[1]),
          2 * R,
          a.z - b.z,
          a.vz - b.vz,
          gz(a) - gz(b),
        );
        const t = firstClosing(c, next.t);
        if (t !== null && t < next.t) next = { kind: 'ball', t, i, j };
      }
    }

    for (let i = 0; i < bs.length; i++) {
      const b = bs[i];
      if (!isTranslating(b)) continue;
      const [ax, ay] = acc.get(b.id)!;
      const rch = reach(b, P, next.t);

      // straight cushions (incl. jaw faces)
      for (const s of table.segments) {
        const d0 = (b.x - s.p0.x) * s.n.x + (b.y - s.p0.y) * s.n.y - R;
        if (d0 > rch + 1e-9) continue;
        const c = [d0, b.vx * s.n.x + b.vy * s.n.y, 0.5 * (ax * s.n.x + ay * s.n.y)];
        const t = firstClosing(c, next.t);
        if (t === null || t >= next.t) continue;
        const px = b.x + b.vx * t + 0.5 * ax * t * t;
        const py = b.y + b.vy * t + 0.5 * ay * t * t;
        const ex = s.p1.x - s.p0.x;
        const ey = s.p1.y - s.p0.y;
        const len2 = ex * ex + ey * ey;
        const proj = ((px - s.p0.x) * ex + (py - s.p0.y) * ey) / len2;
        if (proj < 0 || proj > 1) continue;
        next = { kind: 'cushion', t, i, nx: -s.n.x, ny: -s.n.y };
      }

      // jaw tips (point cushions)
      for (const q of table.tips) {
        if (Math.hypot(b.x - q.x, b.y - q.y) - R > rch + 1e-9) continue;
        const c = quartic(b.x - q.x, b.y - q.y, b.vx, b.vy, 0.5 * ax, 0.5 * ay, R);
        const t = firstClosing(c, next.t);
        if (t === null || t >= next.t) continue;
        const px = b.x + b.vx * t + 0.5 * ax * t * t;
        const py = b.y + b.vy * t + 0.5 * ay * t * t;
        const dx = q.x - px;
        const dy = q.y - py;
        const l = Math.hypot(dx, dy);
        next = { kind: 'cushion', t, i, nx: dx / l, ny: dy / l };
      }

      // pockets (a ball in the air flies over; landings are checked below)
      if (b.state !== 'airborne')
      for (const p of table.pockets) {
        if (Math.hypot(b.x - p.center.x, b.y - p.center.y) - p.radius > rch + 1e-9) continue;
        const c = quartic(b.x - p.center.x, b.y - p.center.y, b.vx, b.vy, 0.5 * ax, 0.5 * ay, p.radius);
        const t = firstClosing(c, next.t);
        if (t !== null && t < next.t) next = { kind: 'pocket', t, i, pocket: p.id };
      }
    }

    if (!Number.isFinite(next.t)) break;
    const dt = next.t;

    // advance everything, recording the path pieces
    const kz = (2.5 * P.muSpin * P.g) / P.R;
    const flying = new Set(bs.filter((b) => b.state === 'airborne').map((b) => b.id));
    for (const b of bs) {
      if (!isMoving(b)) continue;
      if (dt > 0) {
        const [ax, ay] = acc.get(b.id)!;
        let awx = 0;
        let awy = 0;
        if (b.state === 'sliding') {
          // dw/dt = (5 mu_s g / 2R) (-u_y, u_x) / |u|
          const ux = b.vx - R * b.wy;
          const uy = b.vy + R * b.wx;
          const u = Math.hypot(ux, uy);
          const k = (5 * P.muSlide * P.g) / (2 * R);
          awx = (-k * uy) / u;
          awy = (k * ux) / u;
        }
        paths.get(b.id)!.push({
          t0: time,
          t1: time + dt,
          x0: b.x,
          y0: b.y,
          vx0: b.vx,
          vy0: b.vy,
          ax,
          ay,
          state: b.state,
          wx0: b.wx,
          wy0: b.wy,
          wz0: b.wz,
          awx,
          awy,
          wzDecel: b.state === 'airborne' ? 0 : kz,
          z0: b.z,
          vz0: b.vz,
        });
      }
      evolve(b, dt, P);
    }
    time += dt;

    if (next.kind === 'ball') {
      const a = bs[next.i];
      const b = bs[next.j];
      const vaIn: [number, number] = [a.vx, a.vy];
      const vbIn: [number, number] = [b.vx, b.vy];
      const info = b.id === BLOCKER_ID ? resolveBallBall(a, b, P, true) : a.id === BLOCKER_ID ? resolveBallBall(b, a, P, true) : resolveBallBall(a, b, P);
      if (info)
        events.push({
          type: 'ball',
          t: time,
          a: a.id,
          b: b.id,
          ax: a.x,
          ay: a.y,
          bx: b.x,
          by: b.y,
          vaIn,
          vbIn,
          vaOut: [a.vx, a.vy],
          vbOut: [b.vx, b.vy],
          mu: info.mu,
        });
    } else if (next.kind === 'cushion') {
      const b = bs[next.i];
      if (b.state === 'airborne' && b.z > railTop(P)) {
        b.vx = b.vy = b.vz = b.wx = b.wy = b.wz = 0;
        b.state = 'pocketed';
        events.push({ type: 'offTable', t: time, ball: b.id, x: b.x, y: b.y });
      } else if (resolveCushion(b, next.nx, next.ny, P)) events.push({ type: 'cushion', t: time, ball: b.id, x: b.x, y: b.y });
    } else if (next.kind === 'pocket') {
      const b = bs[next.i];
      b.vx = b.vy = b.wx = b.wy = b.wz = 0;
      b.state = 'pocketed';
      b.pocket = next.pocket;
      events.push({ type: 'pocket', t: time, ball: b.id, pocket: next.pocket, x: b.x, y: b.y });
    } else {
      for (const b of bs) classify(b, P);
    }

    // a ball that came down inside a pocket's capture circle drops
    for (const b of bs) {
      if (!flying.has(b.id) || b.state === 'airborne' || b.state === 'pocketed' || b.z > 0) continue;
      const p = table.pockets.find((q) => Math.hypot(b.x - q.center.x, b.y - q.center.y) < q.radius);
      if (!p) continue;
      b.vx = b.vy = b.vz = b.wx = b.wy = b.wz = 0;
      b.state = 'pocketed';
      b.pocket = p.id;
      events.push({ type: 'pocket', t: time, ball: b.id, pocket: p.id, x: b.x, y: b.y });
    }
  }

  return { duration: time, paths, events, start, final: bs, strike: strikeInfo, truncated };
}

/** Position of a ball at time t, from the recorded path (z = height of its bottom). */
export function positionAt(res: SimResult, id: number, t: number): { x: number; y: number; z: number; pocketed: boolean } {
  const segs = res.paths.get(id) ?? [];
  const startBall = res.start.find((b) => b.id === id)!;
  const finalBall = res.final.find((b) => b.id === id)!;
  const pocketEv = res.events.find((e) => (e.type === 'pocket' || e.type === 'offTable') && e.ball === id);
  const pocketed = !!pocketEv && t >= pocketEv.t;
  if (segs.length === 0) return { x: startBall.x, y: startBall.y, z: 0, pocketed };
  if (t <= segs[0].t0) return { x: startBall.x, y: startBall.y, z: 0, pocketed };
  let lo = 0;
  let hi = segs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (segs[mid].t0 <= t) lo = mid;
    else hi = mid - 1;
  }
  const s = segs[lo];
  if (t >= s.t1 && lo === segs.length - 1) return { x: finalBall.x, y: finalBall.y, z: 0, pocketed };
  const dt = Math.min(t, s.t1) - s.t0;
  return {
    x: s.x0 + s.vx0 * dt + 0.5 * s.ax * dt * dt,
    y: s.y0 + s.vy0 * dt + 0.5 * s.ay * dt * dt,
    z: s.state === 'airborne' ? Math.max(0, s.z0 + s.vz0 * dt - 0.5 * 9.81 * dt * dt) : 0,
    pocketed,
  };
}
