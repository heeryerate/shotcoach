import type { PathSegment, SimResult } from './simulate';

/** Unit quaternion [w, x, y, z], body -> world. */
export type Quat = [number, number, number, number];

export const IDENTITY: Quat = [1, 0, 0, 0];

export function qmul(a: Quat, b: Quat): Quat {
  return [
    a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
    a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
    a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
    a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
  ];
}

export function qnorm(q: Quat): Quat {
  const l = Math.hypot(q[0], q[1], q[2], q[3]);
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
}

export function qaxis(ax: number, ay: number, az: number, angle: number): Quat {
  const l = Math.hypot(ax, ay, az) || 1;
  const s = Math.sin(angle / 2) / l;
  return [Math.cos(angle / 2), ax * s, ay * s, az * s];
}

/** Rotate a body-frame vector into the world frame. */
export function qrot(q: Quat, v: [number, number, number]): [number, number, number] {
  const [w, x, y, z] = q;
  const [vx, vy, vz] = v;
  // t = 2 * (q.xyz x v)
  const tx = 2 * (y * vz - z * vy);
  const ty = 2 * (z * vx - x * vz);
  const tz = 2 * (x * vy - y * vx);
  return [vx + w * tx + (y * tz - z * ty), vy + w * ty + (z * tx - x * tz), vz + w * tz + (x * ty - y * tx)];
}

/** Angular velocity (world frame) of a segment at time t (absolute). */
export function segmentOmega(s: PathSegment, t: number, R: number): [number, number, number] {
  const dt = Math.max(0, Math.min(t, s.t1) - s.t0);
  const wzm = Math.max(0, Math.abs(s.wz0) - s.wzDecel * dt);
  const wz = Math.sign(s.wz0) * wzm;
  if (s.state === 'airborne') return [s.wx0, s.wy0, s.wz0];
  if (s.state === 'sliding') return [s.wx0 + s.awx * dt, s.wy0 + s.awy * dt, wz];
  if (s.state === 'rolling') {
    const vx = s.vx0 + s.ax * dt;
    const vy = s.vy0 + s.ay * dt;
    return [-vy / R, vx / R, wz];
  }
  return [0, 0, wz];
}

export function omegaAt(res: SimResult, id: number, t: number, R: number): [number, number, number] {
  const segs = res.paths.get(id) ?? [];
  for (const s of segs) if (t >= s.t0 && t < s.t1) return segmentOmega(s, t, R);
  return [0, 0, 0];
}

export interface OrientationTrack {
  dt: number;
  /** packed quaternions, 4 per sample */
  q: Float64Array;
  n: number;
}

/**
 * Integrate a ball's orientation through a simulation. Midpoint rule on the
 * world-frame angular velocity: q <- exp(w dt / 2) * q.
 */
export function buildTrack(res: SimResult, id: number, R: number, q0: Quat = IDENTITY, dt = 0.002): OrientationTrack {
  const n = Math.max(1, Math.ceil(res.duration / dt) + 1);
  const out = new Float64Array(n * 4);
  const segs = res.paths.get(id) ?? [];
  let q: Quat = [...q0];
  let si = 0;
  out.set(q, 0);
  for (let i = 1; i < n; i++) {
    const tm = (i - 0.5) * dt;
    while (si < segs.length && segs[si].t1 <= tm) si++;
    const s = segs[si];
    if (s && tm >= s.t0) {
      const [wx, wy, wz] = segmentOmega(s, tm, R);
      const w = Math.hypot(wx, wy, wz);
      if (w > 1e-9) q = qnorm(qmul(qaxis(wx, wy, wz, w * dt), q));
    }
    out.set(q, i * 4);
  }
  return { dt, q: out, n };
}

export function orientationAt(tr: OrientationTrack, t: number): Quat {
  const f = Math.max(0, Math.min(tr.n - 1, t / tr.dt));
  const i = Math.min(tr.n - 1, Math.floor(f));
  const j = Math.min(tr.n - 1, i + 1);
  const a = f - i;
  const A = tr.q.subarray(i * 4, i * 4 + 4);
  const B = tr.q.subarray(j * 4, j * 4 + 4);
  const sgn = A[0] * B[0] + A[1] * B[1] + A[2] * B[2] + A[3] * B[3] < 0 ? -1 : 1;
  return qnorm([
    A[0] * (1 - a) + sgn * B[0] * a,
    A[1] * (1 - a) + sgn * B[1] * a,
    A[2] * (1 - a) + sgn * B[2] * a,
    A[3] * (1 - a) + sgn * B[3] * a,
  ]);
}
