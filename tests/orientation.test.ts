import { describe, expect, it } from 'vitest';
import { makeBall } from '../src/physics/ball';
import { buildTrack, orientationAt, qrot } from '../src/physics/orientation';
import { DEFAULT_PARAMS as P } from '../src/physics/params';
import { simulate } from '../src/physics/simulate';
import { makeTable } from '../src/physics/table';

const T = makeTable();
const R = P.R;

describe('ball orientation', () => {
  it('a rolling ball turns by distance / R about the axis across its path', () => {
    const cue = makeBall(0, 0.5, T.W / 2);
    const res = simulate(T, [cue], 0, { aimDeg: 0, speed: 0.12, tipX: 0, tipY: 0.4, elevDeg: 0 }, P);
    const tr = buildTrack(res, 0, R, undefined, 0.0005);
    const d = res.final[0].x - 0.5;
    expect(d / R).toBeLessThan(Math.PI); // stays in an unambiguous range
    const top = qrot(orientationAt(tr, res.duration), [0, 0, 1]);
    // rolling toward +x tips the top point forward: (sin θ, 0, cos θ)
    expect(top[0]).toBeCloseTo(Math.sin(d / R), 2);
    expect(top[2]).toBeCloseTo(Math.cos(d / R), 2);
    expect(Math.abs(top[1])).toBeLessThan(1e-6);
  });

  it('draw spins backwards first', () => {
    const cue = makeBall(0, 0.5, T.W / 2);
    const res = simulate(T, [cue], 0, { aimDeg: 0, speed: 1.0, tipX: 0, tipY: -0.5, elevDeg: 0 }, P);
    const tr = buildTrack(res, 0, R);
    const top = qrot(orientationAt(tr, 0.01), [0, 0, 1]);
    expect(top[0]).toBeLessThan(0);
  });

  it('pure side spin rotates only about the vertical', () => {
    // sticky cloth + slow spin decay so the ball ends up spinning in place
    const Q = { ...P, muRoll: 0.15, muSpin: 0.002 };
    const cue = makeBall(0, 0.5, T.W / 2);
    const res = simulate(T, [cue], 0, { aimDeg: 0, speed: 0.6, tipX: 0.5, tipY: 0, elevDeg: 0 }, Q);
    const segs = res.paths.get(0)!;
    expect(segs.some((s) => s.state === 'spinning')).toBe(true);
    // compare the orientation change across the final spin-in-place segment
    const spin = segs.find((s) => s.state === 'spinning')!;
    const tr = buildTrack(res, 0, R, undefined, 0.0005);
    const a = orientationAt(tr, spin.t0 + 0.001);
    const b = orientationAt(tr, spin.t1 - 0.001);
    // rotation about world z keeps every body vector's height, but turns it in x/y
    for (const v of [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as [number, number, number][]) {
      expect(qrot(b, v)[2]).toBeCloseTo(qrot(a, v)[2], 6);
    }
    const xa = qrot(a, [1, 0, 0]);
    const xb = qrot(b, [1, 0, 0]);
    expect(Math.hypot(xa[0] - xb[0], xa[1] - xb[1])).toBeGreaterThan(0.01);
  });
});
