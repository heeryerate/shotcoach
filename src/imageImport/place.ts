/** Turning picture positions into a legal layout on our table. Pure. */
import type { BallPlacement } from '../scenario';

export interface RawBall {
  /** table position (m) */
  x: number;
  y: number;
  /** 0 = cue, 1..15, null = not marked */
  id: number | null;
  /** likely numbers, best first */
  guesses?: number[];
}

/**
 * Numbers for the unmarked balls: the first free number among each ball's
 * guesses, else the lowest free one. Returns the ids in input order.
 */
export function provisionalIds(balls: RawBall[]): number[] {
  const used = new Set(balls.map((b) => b.id).filter((id): id is number => id != null));
  return balls.map((b) => {
    if (b.id != null) return b.id;
    const pick = [...(b.guesses ?? []), ...Array.from({ length: 15 }, (_, i) => i + 1)].find((n) => n >= 1 && n <= 15 && !used.has(n));
    const id = pick ?? 16;
    used.add(id);
    return id;
  });
}

/**
 * Balls on the cloth: off-table ones (more than `slack` outside) are dropped,
 * the rest clamped inside the cushions, and any overlapping pair pushed apart
 * to exactly 2R + 1e-4 (frozen balls make degenerate contacts).
 */
export function placeBalls(balls: { id: number; x: number; y: number }[], L: number, W: number, R: number, slack = 0.08): BallPlacement[] {
  const gap = 2 * R + 1e-4;
  const out = balls
    .filter((b) => b.x > -slack && b.x < L + slack && b.y > -slack && b.y < W + slack)
    .map((b) => ({ id: b.id, x: b.x, y: b.y }));
  const clamp = (b: BallPlacement) => {
    b.x = Math.min(L - R, Math.max(R, b.x));
    b.y = Math.min(W - R, Math.max(R, b.y));
  };
  out.forEach(clamp);
  for (let iter = 0; iter < 60; iter++) {
    let moved = false;
    for (let i = 0; i < out.length; i++)
      for (let j = i + 1; j < out.length; j++) {
        const a = out[i];
        const b = out[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let d = Math.hypot(dx, dy);
        if (d >= gap - 1e-9) continue;
        if (d < 1e-9) {
          dx = 1;
          dy = 0;
          d = 1e-9;
        }
        const push = (gap - d) / 2 + 1e-7;
        a.x -= (dx / d) * push;
        a.y -= (dy / d) * push;
        b.x += (dx / d) * push;
        b.y += (dy / d) * push;
        clamp(a);
        clamp(b);
        moved = true;
      }
    if (!moved) break;
  }
  return out;
}
