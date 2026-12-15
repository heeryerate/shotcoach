import type { Ball } from './ball';
import type { Shot } from './collisions';
import type { PhysicsParams } from './params';
import { simulate, type SimEvent, type SimResult } from './simulate';
import type { Pocket, PocketId, Table } from './table';

const deg = (r: number) => (r * 180) / Math.PI;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export interface ContactSummary {
  objectBall: number;
  /** angle between the cue ball's incoming path and the line of centres */
  cutDeg: number;
  /** angle between the object ball's actual departure and the line of centres (+ = CCW) */
  throwDeg: number;
  /** cue-ball departure angle relative to its incoming path */
  cueDeflectDeg: number;
  cueSpeedIn: number;
  objectSpeedOut: number;
}

export function firstCueContact(res: SimResult, cueId: number): Extract<SimEvent, { type: 'ball' }> | undefined {
  return res.events.find((e): e is Extract<SimEvent, { type: 'ball' }> => e.type === 'ball' && (e.a === cueId || e.b === cueId));
}

export function contactSummary(res: SimResult, cueId: number): ContactSummary | null {
  const e = firstCueContact(res, cueId);
  if (!e) return null;
  const cueIsA = e.a === cueId;
  const cx = cueIsA ? e.ax : e.bx;
  const cy = cueIsA ? e.ay : e.by;
  const ox = cueIsA ? e.bx : e.ax;
  const oy = cueIsA ? e.by : e.ay;
  const vIn = cueIsA ? e.vaIn : e.vbIn;
  const vCueOut = cueIsA ? e.vaOut : e.vbOut;
  const vObj = cueIsA ? e.vbOut : e.vaOut;
  const loc = Math.atan2(oy - cy, ox - cx);
  const inAng = Math.atan2(vIn[1], vIn[0]);
  const objAng = Math.atan2(vObj[1], vObj[0]);
  const cueOutAng = Math.atan2(vCueOut[1], vCueOut[0]);
  return {
    objectBall: cueIsA ? e.b : e.a,
    cutDeg: Math.abs(deg(wrap(loc - inAng))),
    throwDeg: deg(wrap(objAng - loc)),
    cueDeflectDeg: Math.hypot(vCueOut[0], vCueOut[1]) < 1e-4 ? 0 : deg(wrap(cueOutAng - inAng)),
    cueSpeedIn: Math.hypot(vIn[0], vIn[1]),
    objectSpeedOut: Math.hypot(vObj[0], vObj[1]),
  };
}

/** Point the object ball should travel toward to drop in a pocket. */
export function pocketTarget(_table: Table, p: Pocket): { x: number; y: number } {
  const [a, b] = p.mouth;
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  // a little past the mouth, towards the capture circle
  return { x: mx + (p.center.x - mx) * 0.5, y: my + (p.center.y - my) * 0.5 };
}

/** Classic ghost-ball aim (no throw, no squirt): aim angle in degrees. */
export function ghostBallAim(cue: Ball, obj: Ball, target: { x: number; y: number }, R: number): number {
  const dx = target.x - obj.x;
  const dy = target.y - obj.y;
  const l = Math.hypot(dx, dy);
  const gx = obj.x - (dx / l) * 2 * R;
  const gy = obj.y - (dy / l) * 2 * R;
  return deg(Math.atan2(gy - cue.y, gx - cue.x));
}

/**
 * Find the cue aim that sends the object ball exactly at the target, with all
 * effects included (squirt, swerve, throw). Secant iteration on the departure
 * angle error, starting from the ghost-ball solution.
 */
export function solveAim(
  table: Table,
  balls: Ball[],
  cueId: number,
  objId: number,
  target: { x: number; y: number },
  shot: Shot,
  P: PhysicsParams,
): { aimDeg: number; errorDeg: number; ok: boolean } {
  const cue = balls.find((b) => b.id === cueId)!;
  const obj = balls.find((b) => b.id === objId)!;
  const err = (aim: number): number | null => {
    const res = simulate(table, balls, cueId, { ...shot, aimDeg: aim }, P, { maxTime: 15 });
    const e = firstCueContact(res, cueId);
    if (!e) return null;
    const other = e.a === cueId ? e.b : e.a;
    if (other !== objId) return null;
    const v = e.a === cueId ? e.vbOut : e.vaOut;
    const ox = e.a === cueId ? e.bx : e.ax;
    const oy = e.a === cueId ? e.by : e.ay;
    const want = Math.atan2(target.y - oy, target.x - ox);
    return deg(wrap(Math.atan2(v[1], v[0]) - want));
  };
  let x0 = ghostBallAim(cue, obj, target, P.R);
  let f0 = err(x0);
  if (f0 === null) return { aimDeg: x0, errorDeg: NaN, ok: false };
  let x1 = x0 + (f0 > 0 ? -0.3 : 0.3);
  let f1 = err(x1);
  for (let i = 0; i < 30 && f1 !== null; i++) {
    if (Math.abs(f1) < 1e-4) break;
    const slope = (f1 - f0!) / (x1 - x0);
    if (!Number.isFinite(slope) || slope === 0) break;
    let x2 = x1 - f1 / slope;
    if (Math.abs(x2 - x1) > 3) x2 = x1 + Math.sign(x2 - x1) * 3;
    x0 = x1;
    f0 = f1;
    x1 = x2;
    f1 = err(x1);
  }
  if (f1 === null) return { aimDeg: x0, errorDeg: f0 ?? NaN, ok: false };
  return { aimDeg: x1, errorDeg: f1, ok: Math.abs(f1) < 0.01 };
}

export interface PotOption {
  pocket: PocketId;
  aimDeg: number;
  /** the cue ball also drops (or leaves the table) */
  scratch: boolean;
}

/**
 * Pockets the object ball can be sent into with this stroke (tip, speed,
 * elevation). The geometry only drops impossible cuts; every option is a
 * solved aim confirmed by a full simulation, so jumps and massé count too.
 */
export function pottablePockets(table: Table, balls: Ball[], cueId: number, objId: number, shot: Shot, P: PhysicsParams, maxCutDeg = 82): PotOption[] {
  const cue = balls.find((b) => b.id === cueId);
  const obj = balls.find((b) => b.id === objId);
  if (!cue || !obj) return [];
  const out: PotOption[] = [];
  for (const p of table.pockets) {
    const t = pocketTarget(table, p);
    const ghost = ghostBallAim(cue, obj, t, P.R);
    const toPocket = Math.atan2(t.y - obj.y, t.x - obj.x);
    if (Math.abs(deg(wrap(toPocket - (ghost * Math.PI) / 180))) > maxCutDeg) continue;
    const sol = solveAim(table, balls, cueId, objId, t, shot, P);
    if (!sol.ok) continue;
    const res = simulate(table, balls, cueId, { ...shot, aimDeg: sol.aimDeg }, P, { maxTime: 20 });
    const potted = res.events.some((e) => e.type === 'pocket' && e.ball === objId && e.pocket === p.id);
    if (!potted) continue;
    const scratch = res.events.some((e) => (e.type === 'pocket' || e.type === 'offTable') && e.ball === cueId);
    out.push({ pocket: p.id, aimDeg: sol.aimDeg, scratch });
  }
  return out;
}
