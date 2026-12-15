import { classify, slateBounce, VZ_MIN, type Ball } from './ball';
import type { PhysicsParams } from './params';

/**
 * A shot as the player describes it.
 *  aimDeg    direction of the cue stick in table coordinates (0 = +x, CCW)
 *  speed     cue stick speed at impact (m/s)
 *  tipX      horizontal tip offset as a fraction of R (+ = right english)
 *  tipY      vertical tip offset as a fraction of R (+ = follow, - = draw)
 *  elevDeg   cue elevation (0 = level)
 */
export interface Shot {
  aimDeg: number;
  speed: number;
  tipX: number;
  tipY: number;
  elevDeg: number;
}

export interface StrikeInfo {
  ballSpeed: number;
  squirtDeg: number;
  spin: { x: number; y: number; z: number };
  /** upward speed after the slate bounce (0 = the ball stays on the cloth) */
  jumpSpeed: number;
}

/** Squirt (cue-ball deflection) from the end-mass model, Alciatore TP A.31. */
export function squirtAngle(tipX: number, P: PhysicsParams): number {
  const b = Math.min(Math.abs(tipX), 0.99);
  const s = Math.sqrt(1 - b * b);
  const ang = Math.atan((2.5 * b * s) / (1 + P.m / P.endMass + 2.5 * (1 - b * b)));
  return Math.sign(tipX) * ang;
}

export type Vec3 = [number, number, number];

/**
 * The cue's geometry for a shot: j = cue axis (forward, tilted down by the
 * elevation), s = horizontal right-hand side, u = "up" perpendicular to j, and
 * the tip contact point relative to the ball centre.
 */
export function cueFrame(shot: Shot, R: number): { j: Vec3; s: Vec3; u: Vec3; contact: Vec3 } {
  const phi = (shot.aimDeg * Math.PI) / 180;
  const th = (shot.elevDeg * Math.PI) / 180;
  const a = shot.tipX;
  const b = shot.tipY;
  const c = Math.sqrt(Math.max(0, 1 - a * a - b * b));
  const dx = Math.cos(phi);
  const dy = Math.sin(phi);
  const j: Vec3 = [Math.cos(th) * dx, Math.cos(th) * dy, -Math.sin(th)];
  const s: Vec3 = [dy, -dx, 0];
  const u: Vec3 = [s[1] * j[2] - s[2] * j[1], s[2] * j[0] - s[0] * j[2], s[0] * j[1] - s[1] * j[0]];
  const contact = [0, 1, 2].map((k) => R * (-c * j[k] + a * s[k] + b * u[k])) as Vec3;
  return { j, s, u, contact };
}

/**
 * Instantaneous cue strike: an impulse along the cue axis applied at the tip
 * contact point. Effective-mass impulse with tip restitution. With an elevated
 * cue the downward part drives the ball into the slate, which bounces it back
 * up (jump) with cloth friction on the contact. Squirt is applied as a rotation
 * of the horizontal velocity away from the english side.
 */
export function strike(ball: Ball, shot: Shot, P: PhysicsParams): StrikeInfo {
  const R = P.R;
  const m = P.m;
  const I = 0.4 * m * R * R;
  const a = shot.tipX;
  const { j, contact: Pc } = cueFrame(shot, R);
  const PxJ = [
    Pc[1] * j[2] - Pc[2] * j[1],
    Pc[2] * j[0] - Pc[0] * j[2],
    Pc[0] * j[1] - Pc[1] * j[0],
  ];
  const lever2 = PxJ[0] ** 2 + PxJ[1] ** 2 + PxJ[2] ** 2;
  const invMeff = 1 / m + lever2 / I;
  const J = ((1 + P.eTip) * shot.speed) / (1 / P.cueMass + invMeff);

  let vx = (J * j[0]) / m;
  let vy = (J * j[1]) / m;
  const alpha = squirtAngle(a, P);
  const ca = Math.cos(alpha);
  const sa = Math.sin(alpha);
  [vx, vy] = [vx * ca - vy * sa, vx * sa + vy * ca];

  ball.vx = vx;
  ball.vy = vy;
  ball.wx = (J * PxJ[0]) / I;
  ball.wy = (J * PxJ[1]) / I;
  ball.wz = (J * PxJ[2]) / I;
  ball.z = 0;
  ball.vz = (J * j[2]) / m;
  ball.state = 'sliding';
  if (ball.vz < -1e-9) slateBounce(ball, P);
  else {
    ball.vz = 0;
    classify(ball, P);
  }
  return {
    ballSpeed: Math.hypot(ball.vx, ball.vy),
    squirtDeg: (alpha * 180) / Math.PI,
    spin: { x: ball.wx, y: ball.wy, z: ball.wz },
    jumpSpeed: ball.vz,
  };
}

export interface BallBallInfo {
  /** relative tangential slip speed at the contact (m/s) */
  slipSpeed: number;
  mu: number;
  /** true if friction gripped fully (gearing reached) */
  geared: boolean;
}

/**
 * Ball-ball collision with restitution and speed-dependent friction. Friction
 * acts on the full 3D contact slip, so cut-induced and spin-induced throw (and
 * the spin transfer to the object ball) come out of the same impulse.
 */
export function resolveBallBall(a: Ball, b: Ball, P: PhysicsParams, fixedB = false): BallBallInfo | null {
  const R = P.R;
  const m = P.m;
  const I = 0.4 * m * R * R;
  const air = a.state === 'airborne' || b.state === 'airborne';
  let nx = b.x - a.x;
  let ny = b.y - a.y;
  let nz = air ? b.z - a.z : 0;
  const d = Math.hypot(nx, ny, nz);
  nx /= d;
  ny /= d;
  nz /= d;
  const dvx = a.vx - b.vx;
  const dvy = a.vy - b.vy;
  const dvz = air ? a.vz - b.vz : 0;
  const vn = dvx * nx + dvy * ny + dvz * nz;
  if (vn <= 0) return null;

  // against a fixed post (the fake blocker) the reduced mass is m, not m/2
  const Jn = ((m * (1 + P.eBall)) / (fixedB ? 1 : 2)) * vn;

  // contact slip: (va - vb) + R (wa + wb) x n
  const Wx = a.wx + (fixedB ? 0 : b.wx);
  const Wy = a.wy + (fixedB ? 0 : b.wy);
  const Wz = a.wz + (fixedB ? 0 : b.wz);
  let rx = dvx + R * (Wy * nz - Wz * ny);
  let ry = dvy + R * (Wz * nx - Wx * nz);
  let rz = dvz + R * (Wx * ny - Wy * nx);
  const rn = rx * nx + ry * ny + rz * nz;
  rx -= rn * nx;
  ry -= rn * ny;
  rz -= rn * nz;
  const tmag = Math.hypot(rx, ry, rz);

  const kick = (Jx: number, Jy: number, Jz: number) => {
    a.vx -= Jx / m;
    a.vy -= Jy / m;
    if (air) a.vz -= Jz / m;
    if (fixedB) return;
    b.vx += Jx / m;
    b.vy += Jy / m;
    if (air) b.vz += Jz / m;
  };
  kick(Jn * nx, Jn * ny, Jn * nz);

  let info: BallBallInfo = { slipSpeed: tmag, mu: 0, geared: false };
  if (tmag > 1e-9) {
    const mu = P.ballFrictionA + P.ballFrictionB * Math.exp(-P.ballFrictionC * tmag);
    const Jstop = ((fixedB ? 2 : 1) * m * tmag) / 7;
    const Jt = Math.min(mu * Jn, Jstop);
    const tx = rx / tmag;
    const ty = ry / tmag;
    const tz = rz / tmag;
    kick(Jt * tx, Jt * ty, Jt * tz);
    // dw = -(R Jt / I) (n x t) for both balls
    const k = (R * Jt) / I;
    const cx = ny * tz - nz * ty;
    const cy = nz * tx - nx * tz;
    const cz = nx * ty - ny * tx;
    a.wx -= k * cx;
    a.wy -= k * cy;
    a.wz -= k * cz;
    if (!fixedB) {
      b.wx -= k * cx;
      b.wy -= k * cy;
      b.wz -= k * cz;
    }
    info = { slipSpeed: tmag, mu, geared: Jt >= Jstop };
  }
  for (const q of fixedB ? [a] : [a, b]) {
    if (q.state === 'airborne') continue;
    // a ball on the cloth: the slate takes any downward push; a big upward one lifts it
    if (q.vz > VZ_MIN) q.state = 'airborne';
    else {
      q.vz = 0;
      classify(q, P);
    }
  }
  return info;
}

/**
 * Ball-cushion impact, Han (2005) "Dynamics in carom and three cushion
 * billiards". (nx, ny) is the horizontal unit vector from the ball into the
 * cushion. The cushion contacts the ball above its equator (height h), so the
 * impulse has a downward component that creates the characteristic spin
 * changes off the rail. Friction uses Coulomb stick/slip on the contact slip.
 */
export function resolveCushion(b: Ball, nx: number, ny: number, P: PhysicsParams): boolean {
  const R = P.R;
  const m = P.m;
  const I = 0.4 * m * R * R;
  // rotate into cushion frame: x into the cushion, y along it
  let vx = b.vx * nx + b.vy * ny;
  let vy = -b.vx * ny + b.vy * nx;
  let wx = b.wx * nx + b.wy * ny;
  let wy = -b.wx * ny + b.wy * nx;
  let wz = b.wz;
  if (vx <= 0) return false;

  const th = Math.asin(Math.min(1, P.cushionHeight / R - 1));
  const sn = Math.sin(th);
  const cs = Math.cos(th);
  const e = P.eCushion;
  const A = 7 / (2 * m);

  const sx = vx * sn + R * wy;
  const sy = -vy - R * wz * cs + R * wx * sn;
  const c = vx * cs;
  const Pn = (1 + e) * c * m; // normal impulse along the contact normal
  const PzS = Math.hypot(sx, sy) / A; // impulse needed to kill the slip

  let fX: number;
  let fY: number;
  if (PzS <= P.muCushion * Pn) {
    fX = -sx / A;
    fY = sy / A;
  } else {
    const s = Math.hypot(sx, sy);
    fX = (-P.muCushion * Pn * sx) / s;
    fY = (P.muCushion * Pn * sy) / s;
  }
  const PX = fX * sn - Pn * cs;
  const PY = fY;
  const PZ = -fX * cs - Pn * sn;

  vx += PX / m;
  vy += PY / m;
  wx += (-R / I) * PY * sn;
  wy += (R / I) * (PX * sn - PZ * cs);
  wz += (R / I) * PY * cs;

  b.vx = vx * nx - vy * ny;
  b.vy = vx * ny + vy * nx;
  b.wx = wx * nx - wy * ny;
  b.wy = wx * ny + wy * nx;
  b.wz = wz;
  if (b.state !== 'airborne') {
    b.state = 'sliding';
    classify(b, P);
  }
  return true;
}
