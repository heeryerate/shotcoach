import type { PhysicsParams } from './params';
import type { PocketId } from './table';

export type MotionState = 'stationary' | 'spinning' | 'sliding' | 'rolling' | 'airborne' | 'pocketed';

/**
 * Ball kinematic state. Positions/velocities are in the table plane; angular
 * velocity is 3D (wx, wy = roll/draw/masse axes, wz = side spin, +z = up).
 */
export interface Ball {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  wx: number;
  wy: number;
  wz: number;
  /** height of the ball's bottom above the cloth (m) and its vertical speed; 0 unless airborne */
  z: number;
  vz: number;
  state: MotionState;
  pocket?: PocketId;
}

export const EPS_V = 1e-6; // m/s
export const EPS_W = 1e-4; // rad/s

export function makeBall(id: number, x: number, y: number): Ball {
  return { id, x, y, vx: 0, vy: 0, wx: 0, wy: 0, wz: 0, z: 0, vz: 0, state: 'stationary' };
}

export function cloneBall(b: Ball): Ball {
  return { ...b };
}

/** Velocity of the cloth contact point (slip). Zero when rolling. */
export function slip(b: Ball, R: number): [number, number] {
  return [b.vx - R * b.wy, b.vy + R * b.wx];
}

export function isMoving(b: Ball): boolean {
  return b.state === 'sliding' || b.state === 'rolling' || b.state === 'spinning' || b.state === 'airborne';
}

export function isTranslating(b: Ball): boolean {
  return b.state === 'sliding' || b.state === 'rolling' || b.state === 'airborne';
}

/** Below this rebound speed a bouncing ball is treated as back on the cloth. */
/** About a 3 mm hop: anything lower stays on the cloth (and keeps sliding / curving). */
export const VZ_MIN = 0.25; // m/s

/**
 * Ball hitting the slate from above at vertical speed b.vz (< 0). Restitution
 * on the normal, Coulomb friction (capped at the impulse that stops the slip)
 * on the contact point. Leaves the ball airborne or back on the cloth.
 */
export function slateBounce(b: Ball, P: PhysicsParams, mu = P.muSlate): void {
  const R = P.R;
  const m = P.m;
  const I = 0.4 * m * R * R;
  const vin = Math.max(0, -b.vz);
  const Pn = m * (1 + P.eSlate) * vin;
  const [ux, uy] = slip(b, R);
  const u = Math.hypot(ux, uy);
  if (u > 1e-12 && Pn > 0) {
    const F = Math.min(mu * Pn, (2 * m * u) / 7);
    const Fx = (-F * ux) / u;
    const Fy = (-F * uy) / u;
    b.vx += Fx / m;
    b.vy += Fy / m;
    // contact at (0,0,-R): dw = r x F / I
    b.wx += (R * Fy) / I;
    b.wy += (-R * Fx) / I;
  }
  b.z = 0;
  b.vz = P.eSlate * vin;
  if (b.vz > VZ_MIN) b.state = 'airborne';
  else {
    b.vz = 0;
    b.state = 'sliding';
    classify(b, P);
  }
}

/** Re-derive the motion state from kinematics (after an impulse). */
export function classify(b: Ball, P: PhysicsParams): void {
  if (b.state === 'pocketed' || b.state === 'airborne') return;
  const R = P.R;
  const [ux, uy] = slip(b, R);
  const speed = Math.hypot(b.vx, b.vy);
  const u = Math.hypot(ux, uy);
  if (speed < EPS_V && Math.hypot(b.wx, b.wy) * R < EPS_V) {
    b.vx = b.vy = b.wx = b.wy = 0;
    if (Math.abs(b.wz) > EPS_W) b.state = 'spinning';
    else {
      b.wz = 0;
      b.state = 'stationary';
    }
  } else if (u < EPS_V) {
    b.state = 'rolling';
    b.wx = -b.vy / R;
    b.wy = b.vx / R;
  } else b.state = 'sliding';
}

const spinDecel = (P: PhysicsParams) => (2.5 * P.muSpin * P.g) / P.R;

/** Time until the ball's current motion law ends. */
export function transitionTime(b: Ball, P: PhysicsParams): number {
  switch (b.state) {
    case 'sliding': {
      const [ux, uy] = slip(b, P.R);
      return (2 * Math.hypot(ux, uy)) / (7 * P.muSlide * P.g);
    }
    case 'rolling':
      return Math.hypot(b.vx, b.vy) / (P.muRoll * P.g);
    case 'spinning':
      return Math.abs(b.wz) / spinDecel(P);
    case 'airborne':
      // time until the bottom of the ball is back at the cloth
      return (b.vz + Math.sqrt(b.vz * b.vz + 2 * P.g * Math.max(0, b.z))) / P.g;
    default:
      return Infinity;
  }
}

/** Constant planar acceleration of the current motion law. */
export function acceleration(b: Ball, P: PhysicsParams): [number, number] {
  if (b.state === 'sliding') {
    const [ux, uy] = slip(b, P.R);
    const u = Math.hypot(ux, uy);
    const k = (-P.muSlide * P.g) / u;
    return [k * ux, k * uy];
  }
  if (b.state === 'rolling') {
    const v = Math.hypot(b.vx, b.vy);
    const k = (-P.muRoll * P.g) / v;
    return [k * b.vx, k * b.vy];
  }
  return [0, 0];
}

/**
 * Advance a ball analytically by dt (dt must not exceed transitionTime).
 * If dt reaches the transition, the next state is snapped exactly.
 */
export function evolve(b: Ball, dt: number, P: PhysicsParams): void {
  if (dt < 0 || b.state === 'stationary' || b.state === 'pocketed') return;
  const tEnd = transitionTime(b, P);
  const atEnd = dt >= tEnd * (1 - 1e-9);
  if (atEnd) dt = tEnd;

  if (b.state === 'airborne') {
    // ballistic: no cloth friction, spin unchanged
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.z += b.vz * dt - 0.5 * P.g * dt * dt;
    b.vz -= P.g * dt;
    if (atEnd) slateBounce(b, P);
    return;
  }
  if (dt <= 0) return;

  // z-spin decays independently of the planar motion
  if (b.wz !== 0) {
    const m = Math.max(0, Math.abs(b.wz) - spinDecel(P) * dt);
    b.wz = Math.sign(b.wz) * m;
  }

  if (b.state === 'sliding') {
    const [ux, uy] = slip(b, P.R);
    const u = Math.hypot(ux, uy);
    const hx = ux / u;
    const hy = uy / u;
    const a = P.muSlide * P.g;
    b.x += b.vx * dt - 0.5 * a * dt * dt * hx;
    b.y += b.vy * dt - 0.5 * a * dt * dt * hy;
    b.vx -= a * dt * hx;
    b.vy -= a * dt * hy;
    const k = ((5 * a) / (2 * P.R)) * dt;
    b.wx += -k * hy;
    b.wy += k * hx;
    if (atEnd) {
      b.state = 'rolling';
      b.wx = -b.vy / P.R;
      b.wy = b.vx / P.R;
      if (Math.hypot(b.vx, b.vy) < EPS_V) classify(b, P);
    }
  } else if (b.state === 'rolling') {
    const v = Math.hypot(b.vx, b.vy);
    const hx = b.vx / v;
    const hy = b.vy / v;
    const a = P.muRoll * P.g;
    b.x += b.vx * dt - 0.5 * a * dt * dt * hx;
    b.y += b.vy * dt - 0.5 * a * dt * dt * hy;
    if (atEnd) {
      b.vx = b.vy = b.wx = b.wy = 0;
      b.state = Math.abs(b.wz) > EPS_W ? 'spinning' : 'stationary';
      if (b.state === 'stationary') b.wz = 0;
    } else {
      b.vx -= a * dt * hx;
      b.vy -= a * dt * hy;
      b.wx = -b.vy / P.R;
      b.wy = b.vx / P.R;
    }
  } else if (b.state === 'spinning') {
    if (atEnd) {
      b.wz = 0;
      b.state = 'stationary';
    }
  }
}
