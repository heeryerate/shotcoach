/**
 * Can the cue stick reach the cue ball? The stick is a cylinder from the tip
 * contact point straight back along the cue axis; any other ball (or the fake
 * blocker) closer to it than R + shaft radius makes the stroke impossible.
 */
import { cueFrame, type Shot, type Vec3 } from './collisions';
import type { PhysicsParams } from './params';

export const SHAFT_RADIUS = 0.0065;
export const CUE_LENGTH = 1.45;
/** Below this elevation the stick is not checked (a shallow cue is taken as clearing). */
export const CUE_CHECK_MIN_ELEV = 10;

export interface CueBlock {
  /** id of the first ball the stick runs into, or null when the stroke is clear */
  blockedBy: number | null;
  /** smallest whole-degree elevation that clears it (tip clamped to the upper half), or null */
  minElevDeg: number | null;
}

interface Pt {
  id: number;
  x: number;
  y: number;
}

/** First ball the stick touches for this shot, or null. */
export function stickHits(balls: Pt[], cueId: number, shot: Shot, P: PhysicsParams): number | null {
  const cue = balls.find((b) => b.id === cueId);
  if (!cue) return null;
  const R = P.R;
  const { j, contact } = cueFrame(shot, R);
  // stick segment: from the contact point backwards along -j (ball centres are at height R)
  const p0: Vec3 = [cue.x + contact[0], cue.y + contact[1], R + contact[2]];
  const lim = R + SHAFT_RADIUS;
  let best: number | null = null;
  let bestT = Infinity;
  for (const b of balls) {
    if (b.id === cueId) continue;
    const w: Vec3 = [b.x - p0[0], b.y - p0[1], R - p0[2]];
    // distance along the stick (backwards = -j)
    const t = Math.min(CUE_LENGTH, Math.max(0, -(w[0] * j[0] + w[1] * j[1] + w[2] * j[2])));
    const q: Vec3 = [p0[0] - j[0] * t, p0[1] - j[1] * t, p0[2] - j[2] * t];
    const d = Math.hypot(b.x - q[0], b.y - q[1], R - q[2]);
    if (d < lim && t < bestT) {
      bestT = t;
      best = b.id;
    }
  }
  return best;
}

/** `minElev`: below it the stick is taken as clearing (0 checks every stroke: back-snooker coaching). */
export function cueObstruction(balls: Pt[], cueId: number, shot: Shot, P: PhysicsParams, minElev = CUE_CHECK_MIN_ELEV): CueBlock {
  if (shot.elevDeg < minElev) return { blockedBy: null, minElevDeg: null };
  const blockedBy = stickHits(balls, cueId, shot, P);
  if (blockedBy == null) return { blockedBy: null, minElevDeg: null };
  for (let e = Math.max(1, Math.ceil(shot.elevDeg)); e <= 89; e++) {
    const s = { ...shot, elevDeg: e, tipY: Math.max(0, shot.tipY) };
    if (stickHits(balls, cueId, s, P) == null) return { blockedBy, minElevDeg: e };
  }
  return { blockedBy, minElevDeg: null };
}
