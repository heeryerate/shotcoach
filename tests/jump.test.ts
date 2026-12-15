import { describe, expect, it } from 'vitest';
import { makeBall } from '../src/physics/ball';
import { DEFAULT_PARAMS as P } from '../src/physics/params';
import { positionAt, simulate } from '../src/physics/simulate';
import { makeTable } from '../src/physics/table';

const T = makeTable();
const R = P.R;
const shot = (o: Partial<{ aimDeg: number; speed: number; tipX: number; tipY: number; elevDeg: number }>) => ({
  aimDeg: 0,
  speed: 3,
  tipX: 0,
  tipY: 0,
  elevDeg: 0,
  ...o,
});

function maxHeight(res: ReturnType<typeof simulate>, id: number) {
  let h = 0;
  for (const s of res.paths.get(id)!) if (s.state === 'airborne') h = Math.max(h, s.z0 + (s.vz0 * s.vz0) / (2 * P.g));
  return h;
}

describe('jump shots', () => {
  it('an elevated centre hit leaves the cloth, bounces, then rolls', () => {
    const cue = makeBall(0, 0.4, T.W / 2);
    const res = simulate(T, [cue], 0, shot({ speed: 5, elevDeg: 30 }), P);
    expect(res.strike.jumpSpeed).toBeGreaterThan(0.5);
    expect(maxHeight(res, 0)).toBeGreaterThan(2 * R);
    const states = res.paths.get(0)!.map((s) => s.state);
    expect(states[0]).toBe('airborne');
    expect(states.filter((s) => s === 'airborne').length).toBeGreaterThan(1); // it bounces
    expect(states).toContain('rolling');
    expect(res.final[0].z).toBe(0);
  });

  it('a level cue never leaves the cloth', () => {
    const cue = makeBall(0, 0.4, T.W / 2);
    const res = simulate(T, [cue], 0, shot({ speed: 5, tipY: -0.3 }), P);
    expect(res.strike.jumpSpeed).toBe(0);
    expect(res.paths.get(0)!.some((s) => s.state === 'airborne')).toBe(false);
  });

  it('jumps over a blocking ball that a level shot hits', () => {
    const mk = () => [makeBall(0, 0.4, T.W / 2), makeBall(1, 0.4 + 0.25, T.W / 2)];
    const level = simulate(T, mk(), 0, shot({ speed: 5 }), P);
    expect(level.events.find((e) => e.type === 'ball')).toBeDefined();
    const jump = simulate(T, mk(), 0, shot({ speed: 5, elevDeg: 30 }), P);
    const first = jump.events.find((e) => e.type === 'ball');
    // the cue ball passes the blocker before any contact
    const tPass = jump.paths.get(0)!.find((s) => s.x0 > 0.65 + 2 * R)?.t0 ?? Infinity;
    expect(first === undefined || first.t > tPass).toBe(true);
    expect(positionAt(jump, 1, tPass).x).toBeCloseTo(0.65, 6);
  });

  it('a hard jump into the rail flies off the table', () => {
    const cue = makeBall(0, T.L - 0.35, T.W / 2);
    const res = simulate(T, [cue], 0, shot({ speed: 7, elevDeg: 50 }), P);
    expect(res.events.some((e) => e.type === 'offTable' && e.ball === 0)).toBe(true);
  });
});

describe('massé', () => {
  /** sideways displacement of the cue ball's resting spot from the aim line */
  const lateral = (tipX: number, elevDeg: number) => {
    const cue = makeBall(0, 0.5, T.W / 2);
    const res = simulate(T, [cue], 0, shot({ speed: 0.6, tipX, tipY: 0.2, elevDeg }), P);
    expect(res.events.length).toBe(0); // stays clear of the rails
    return res.final[0].y - T.W / 2;
  };

  it('curves to opposite sides with left and right english', () => {
    const right = lateral(0.3, 60);
    const left = lateral(-0.3, 60);
    expect(Math.abs(right)).toBeGreaterThan(0.02);
    expect(Math.sign(right)).toBe(-Math.sign(left));
    expect(right).toBeCloseTo(-left, 6);
  });

  it('an elevated cue curves far more than a level one', () => {
    expect(Math.abs(lateral(0.3, 60))).toBeGreaterThan(3 * Math.abs(lateral(0.3, 0)));
  });

  it('curves on the cloth after landing: a long sliding phase, no sudden turn', () => {
    const cue = makeBall(0, 0.4, T.W / 2);
    const res = simulate(T, [cue], 0, shot({ speed: 3, tipX: 0.5, elevDeg: 45 }), P);
    const segs = res.paths.get(0)!;
    const slide = segs.filter((s) => s.state === 'sliding').reduce((a, s) => a + s.t1 - s.t0, 0);
    expect(slide).toBeGreaterThan(0.1);
    // once back on the cloth, the heading changes gradually, never by a kink
    const t0 = segs.find((s) => s.state === 'sliding')!.t0;
    const dir = (t: number) => {
      const a = positionAt(res, 0, t);
      const b = positionAt(res, 0, t + 0.005);
      return Math.atan2(b.y - a.y, b.x - a.x);
    };
    let total = 0;
    for (let t = t0; t < t0 + 0.2; t += 0.005) {
      const d = Math.abs(dir(t + 0.005) - dir(t));
      expect(d).toBeLessThan((2 * Math.PI) / 180);
      total += d;
    }
    expect(total).toBeGreaterThan((5 * Math.PI) / 180); // it really bends
  });

  it('escapes a snooker: a massé curves round the blocker (not over it) into the object ball', () => {
    const y = T.W / 2;
    const mk = () => [makeBall(0, 0.5, y), makeBall(16, 0.75, y), makeBall(1, 1.3, y)];
    const run = (s: ReturnType<typeof shot>) => {
      const res = simulate(T, mk(), 0, s, P);
      const ev = res.events.find((e) => e.type === 'ball' && (e.a === 0 || e.b === 0));
      return { first: ev && ev.type === 'ball' ? (ev.a === 0 ? ev.b : ev.a) : undefined, hop: maxHeight(res, 0) };
    };
    expect(run(shot({ speed: 2 })).first).toBe(16);
    const escapes = [];
    for (let aim = 10; aim <= 30; aim += 0.5) {
      const r = run(shot({ aimDeg: aim, speed: 2, tipX: 0.6, elevDeg: 45 }));
      if (r.first === 1) escapes.push(r);
    }
    expect(escapes.length).toBeGreaterThan(0);
    for (const r of escapes) expect(r.hop).toBeLessThan(R); // far too low to clear the blocker
  });
});
