import { describe, expect, it } from 'vitest';
import { makeBall } from '../src/physics/ball';
import { contactSummary, solveAim, pocketTarget } from '../src/physics/analysis';
import { DEFAULT_PARAMS as P } from '../src/physics/params';
import { evalPoly, rootsInInterval } from '../src/physics/poly';
import { simulate } from '../src/physics/simulate';
import { makeTable } from '../src/physics/table';

const T = makeTable();
const R = P.R;
const deg = (r: number) => (r * 180) / Math.PI;

/** cue at (x0,y0); object ball 2R*k ahead placed for a given cut angle */
function cutSetup(cutDeg: number, dist = 0.5) {
  const cue = makeBall(0, 0.6, T.W / 2);
  const c = (cutDeg * Math.PI) / 180;
  // aim straight along +x; place OB so the line of centres makes `cut` with +x
  const ob = makeBall(1, cue.x + dist + 2 * R * Math.cos(c), cue.y - 2 * R * Math.sin(c));
  return [cue, ob];
}

describe('polynomial roots', () => {
  it('finds all roots of a quartic', () => {
    // (t-0.1)(t-0.2)(t-0.7)(t-1.5)
    const r = [0.1, 0.2, 0.7, 1.5];
    let c = [1];
    for (const x of r) {
      const n = new Array(c.length + 1).fill(0);
      c.forEach((v, i) => {
        n[i + 1] += v;
        n[i] -= v * x;
      });
      c = n;
    }
    const got = rootsInInterval(c, 0, 2);
    expect(got.length).toBe(4);
    got.forEach((g, i) => expect(g).toBeCloseTo(r[i], 10));
    expect(evalPoly(c, 0.7)).toBeCloseTo(0, 12);
  });
});

describe('cloth motion', () => {
  it('a rolling ball travels v^2 / (2 mu_r g)', () => {
    const cue = makeBall(0, 0.3, T.W / 2);
    // follow at 2/5 R height gives natural roll immediately
    const res = simulate(T, [cue], 0, { aimDeg: 0, speed: 0.4, tipX: 0, tipY: 0.4, elevDeg: 0 }, P);
    const v = res.strike.ballSpeed;
    const d = res.final[0].x - 0.3;
    expect(d).toBeCloseTo((v * v) / (2 * P.muRoll * P.g), 3);
    expect(res.events.length).toBe(0);
  });

  it('a stun ball slides, then rolls at 5/7 of its speed', () => {
    const cue = makeBall(0, 0.3, T.W / 2);
    const res = simulate(T, [cue], 0, { aimDeg: 0, speed: 0.6, tipX: 0, tipY: 0, elevDeg: 0 }, P);
    const segs = res.paths.get(0)!;
    expect(segs[0].state).toBe('sliding');
    expect(segs[1].state).toBe('rolling');
    const v0 = Math.hypot(segs[0].vx0, segs[0].vy0);
    const v1 = Math.hypot(segs[1].vx0, segs[1].vy0);
    expect(v1 / v0).toBeCloseTo(5 / 7, 6);
  });
});

describe('ball-ball', () => {
  it('stop shot: straight-in stun leaves the cue ball (nearly) dead', () => {
    const [cue, ob] = cutSetup(0, 0.15);
    const res = simulate(T, [cue, ob], 0, { aimDeg: 0, speed: 1.5, tipX: 0, tipY: -0.12, elevDeg: 0 }, P);
    const e = res.events.find((x) => x.type === 'ball')!;
    if (e.type !== 'ball') throw new Error();
    const vin = Math.hypot(...e.vaIn);
    expect(Math.hypot(...e.vaOut)).toBeLessThan(0.05 * vin);
    expect(Math.hypot(...e.vbOut)).toBeGreaterThan(0.95 * vin);
  });

  /** direction of the cue ball once it settles into rolling after first contact */
  function cueRollAfterContact(tipY: number) {
    const [cue, ob] = cutSetup(0, 0.4);
    const res = simulate(T, [cue, ob], 0, { aimDeg: 0, speed: 2.5, tipX: 0, tipY, elevDeg: 0 }, P);
    const e = res.events.find((x) => x.type === 'ball')!;
    const roll = res.paths.get(0)!.find((s) => s.t0 >= e.t && s.state === 'rolling')!;
    return roll.vx0;
  }

  it('draw comes back, follow goes forward', () => {
    expect(cueRollAfterContact(-0.5)).toBeLessThan(-0.2);
    expect(cueRollAfterContact(0.5)).toBeGreaterThan(0.2);
  });

  it('stun cut: cue ball leaves ~90 deg from the object ball (tangent line)', () => {
    const [cue, ob] = cutSetup(30, 0.05);
    const res = simulate(T, [cue, ob], 0, { aimDeg: 0, speed: 2, tipX: 0, tipY: -0.25, elevDeg: 0 }, P);
    const e = res.events.find((x) => x.type === 'ball')!;
    if (e.type !== 'ball') throw new Error();
    const a = Math.atan2(e.vaOut[1], e.vaOut[0]);
    const b = Math.atan2(e.vbOut[1], e.vbOut[0]);
    const sep = Math.abs(deg(Math.atan2(Math.sin(a - b), Math.cos(a - b))));
    expect(sep).toBeGreaterThan(85);
    expect(sep).toBeLessThan(95);
  });

  it('30-degree rule: rolling half-ball hit deflects the cue ball ~30 deg', () => {
    const [cue, ob] = cutSetup(30, 0.8);
    const res = simulate(T, [cue, ob], 0, { aimDeg: 0, speed: 1.6, tipX: 0, tipY: 0.4, elevDeg: 0 }, P);
    // final cue ball direction: from contact point to where it is ~0.5 m later
    const e = res.events.find((x) => x.type === 'ball')!;
    if (e.type !== 'ball') throw new Error();
    const segs = res.paths.get(0)!.filter((s) => s.t0 >= e.t && s.state === 'rolling');
    const s = segs[0];
    const dir = Math.abs(deg(Math.atan2(s.vy0, s.vx0)));
    expect(dir).toBeGreaterThan(26);
    expect(dir).toBeLessThan(36);
  });

  it('cut-induced throw at half-ball, slow stun: a few degrees', () => {
    const [cue, ob] = cutSetup(30, 0.05);
    const res = simulate(T, [cue, ob], 0, { aimDeg: 0, speed: 0.5, tipX: 0, tipY: -0.1, elevDeg: 0 }, P);
    const s = contactSummary(res, 0)!;
    expect(Math.abs(s.throwDeg)).toBeGreaterThan(1.5);
    expect(Math.abs(s.throwDeg)).toBeLessThan(6);
    // throw is in the direction of the cue ball's motion (reduces the cut)
    const fast = simulate(T, [cue, ob], 0, { aimDeg: 0, speed: 5, tipX: 0, tipY: -0.1, elevDeg: 0 }, P);
    expect(Math.abs(contactSummary(fast, 0)!.throwDeg)).toBeLessThan(Math.abs(s.throwDeg));
  });

  it('outside english reduces throw, inside english increases it', () => {
    // squirt off, so every shot has the same 30-degree cut and only spin differs
    const Q = { ...P, endMass: 1e-12 };
    const [cue, ob] = cutSetup(30, 0.3);
    const thr = (tipX: number) =>
      contactSummary(simulate(T, [cue, ob], 0, { aimDeg: 0, speed: 1, tipX, tipY: 0, elevDeg: 0 }, Q), 0)!;
    const plain = thr(0);
    expect(plain.cutDeg).toBeCloseTo(30, 1);
    // OB is cut to the right of the aim line, so outside english = left (negative)
    expect(Math.abs(thr(-0.2).throwDeg)).toBeLessThan(0.5 * Math.abs(plain.throwDeg));
    expect(Math.abs(thr(0.2).throwDeg)).toBeGreaterThan(Math.abs(plain.throwDeg));
  });
});

describe('cushions and pockets', () => {
  it('perpendicular rail rebound keeps ~0.6-0.8 of the speed', () => {
    const cue = makeBall(0, T.L / 2 + 0.3, 0.3);
    const res = simulate(T, [cue], 0, { aimDeg: -90, speed: 1.2, tipX: 0, tipY: 0.4, elevDeg: 0 }, P);
    const e = res.events.find((x) => x.type === 'cushion');
    expect(e).toBeDefined();
    const segs = res.paths.get(0)!;
    const before = segs.filter((s) => s.t1 <= e!.t + 1e-12).at(-1)!;
    const after = segs.find((s) => s.t0 >= e!.t - 1e-12)!;
    const dt = before.t1 - before.t0;
    const vin = Math.hypot(before.vx0 + before.ax * dt, before.vy0 + before.ay * dt);
    const vout = Math.hypot(after.vx0, after.vy0);
    expect(after.vy0).toBeGreaterThan(0);
    expect(vout / vin).toBeGreaterThan(0.6);
    expect(vout / vin).toBeLessThan(0.85);
  });

  it('a ball rolled down the diagonal drops in the corner', () => {
    const cue = makeBall(0, 0.5, 0.5);
    const res = simulate(T, [cue], 0, { aimDeg: -135, speed: 1.5, tipX: 0, tipY: 0, elevDeg: 0 }, P);
    expect(res.final[0].state).toBe('pocketed');
    expect(res.final[0].pocket).toBe('BL');
  });

  it('a ball rolling along the rail passes the side pocket', () => {
    const cue = makeBall(0, 0.5, R + 0.0005);
    const res = simulate(T, [cue], 0, { aimDeg: 0, speed: 0.45, tipX: 0, tipY: 0.4, elevDeg: 0 }, P);
    expect(res.final[0].state).not.toBe('pocketed');
    expect(res.final[0].x).toBeGreaterThan(T.L / 2 + 0.1);
  });

  it('solveAim pots a cut shot including throw', () => {
    const cue = makeBall(0, 1.0, 0.45);
    const ob = makeBall(1, 1.9, 0.35);
    const tr = T.pockets.find((p) => p.id === 'BR')!;
    const target = pocketTarget(T, tr);
    const shot = { aimDeg: 0, speed: 1.5, tipX: 0.2, tipY: 0, elevDeg: 0 };
    const sol = solveAim(T, [cue, ob], 0, 1, target, shot, P);
    expect(sol.ok).toBe(true);
    const res = simulate(T, [cue, ob], 0, { ...shot, aimDeg: sol.aimDeg }, P);
    const f = res.final.find((b) => b.id === 1)!;
    expect(f.state).toBe('pocketed');
    expect(f.pocket).toBe('BR');
  });
});
