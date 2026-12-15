import { describe, expect, it } from 'vitest';
import { BLOCKER_ID, generate, hittable, legalTargets, makeableShots, setIds } from '../src/generator';
import { cueObstruction, stickHits } from '../src/physics/cue';
import { DEFAULT_PARAMS as P } from '../src/physics/params';
import { makeTable } from '../src/physics/table';
import { makeBall } from '../src/physics/ball';
import { simulate } from '../src/physics/simulate';

const T = makeTable();
const R = P.R;
const BIG = { budgetMs: 20000 };

describe('generator', () => {
  it('is deterministic per seed', () => {
    const a = generate(T, P, 'nineRandom', 'all', 123);
    const b = generate(T, P, 'nineRandom', 'all', 123);
    expect(a.balls).toEqual(b.balls);
    expect(generate(T, P, 'nineRandom', 'all', 124).balls).not.toEqual(a.balls);
  });

  it('places the right balls without overlap, on the cloth', () => {
    for (const [set, n] of [['two', 3], ['three', 4], ['nineRandom', 10], ['eightRandom', 16]] as const) {
      const g = generate(T, P, set, 'all', 7, [], { count: n - 1 });
      expect(g.balls.length).toBe(n);
      for (const b of g.balls) {
        expect(b.x).toBeGreaterThanOrEqual(R);
        expect(b.x).toBeLessThanOrEqual(T.L - R);
        expect(b.y).toBeGreaterThanOrEqual(R);
        expect(b.y).toBeLessThanOrEqual(T.W - R);
      }
      for (let i = 0; i < g.balls.length; i++)
        for (let j = i + 1; j < g.balls.length; j++)
          expect(Math.hypot(g.balls[i].x - g.balls[j].x, g.balls[i].y - g.balls[j].y)).toBeGreaterThan(2 * R);
    }
  });

  it('keeps locked balls exactly where they are', () => {
    const lock = [{ id: 8, x: 1.9, y: 0.6, locked: true }];
    for (const seed of [1, 2, 3]) {
      const g = generate(T, P, 'two', 'position', seed, lock, BIG);
      expect(g.balls.find((b) => b.id === 8)).toEqual({ id: 8, x: 1.9, y: 0.6, locked: true });
    }
    // a locked ball that is not part of the set is dropped
    const g = generate(T, P, 'two', 'all', 1, [{ id: 5, x: 1, y: 0.5, locked: true }]);
    expect(g.balls.some((b) => b.id === 5)).toBe(false);
  });

  it('legal targets: lowest ball, or any non-8 in 8-ball', () => {
    const balls = [0, 3, 5, 9].map((id) => ({ id, x: 0, y: 0 }));
    expect(legalTargets('nineRandom', balls)).toEqual([3]);
    expect(legalTargets('eightRandom', [0, 8, 12].map((id) => ({ id, x: 0, y: 0 })))).toEqual([12]);
    expect(legalTargets('eightRandom', [0, 8].map((id) => ({ id, x: 0, y: 0 })))).toEqual([8]);
  });

  it('snooker: the lowest ball cannot be hit directly', () => {
    for (const [set, seed] of [['two', 3], ['three', 4], ['three', 8]] as const) {
      const g = generate(T, P, set, 'snooker', seed, [], BIG);
      expect(g.satisfied).toBe(true);
      expect(hittable(g.balls, legalTargets(set, g.balls)[0], R)).toBe(false);
    }
  });

  it('safety: hittable, not makeable; a grey blocker is never the target', () => {
    let blockers = 0;
    for (const seed of [5, 6, 7, 8]) {
      const g = generate(T, P, 'two', 'safety', seed, [], BIG);
      expect(g.satisfied).toBe(true);
      const t = legalTargets('two', g.balls)[0];
      expect(t).toBe(1);
      expect(hittable(g.balls, t, R)).toBe(true);
      expect(makeableShots(T, P, g.balls, [t], 6).length).toBe(0);
      if (g.balls.some((b) => b.id === BLOCKER_ID)) blockers++;
    }
    expect(blockers).toBeGreaterThan(0);
  });

  it('shot & position: hittable and makeable, with the aim + stroke that pots it', () => {
    for (const seed of [11, 12, 13]) {
      const g = generate(T, P, 'three', 'position', seed, [], BIG);
      expect(g.satisfied).toBe(true);
      expect(hittable(g.balls, g.target!, R)).toBe(true);
      const res = simulate(T, g.balls.map((b) => makeBall(b.id, b.x, b.y)), 0, { ...g.stroke!, aimDeg: g.aimDeg! }, P);
      expect(res.final.find((b) => b.id === g.target)!.state).toBe('pocketed');
    }
  });

  it('modes only apply to 2- and 3-ball', () => {
    const g = generate(T, P, 'nineRandom', 'safety', 5, [], { count: 9 });
    expect(g.balls.some((b) => b.id === BLOCKER_ID)).toBe(false);
    expect(g.note).toBe('Random layout.');
  });

  it('ball counts for 8- and 9-ball random', () => {
    expect(setIds('eightRandom', 1, 1)).toEqual([0, 8]);
    const nine = setIds('nineRandom', 4, 5);
    expect(nine.length).toBe(6);
    expect(nine).toContain(0);
    expect(nine).toContain(9);
    expect(setIds('nineRandom', 4, 5)).toEqual(nine); // seeded
    for (let seed = 0; seed < 40; seed++) {
      const ids = setIds('eightRandom', seed, 'random');
      expect(ids).toContain(8);
      expect(ids.length - 1).toBeGreaterThanOrEqual(1);
      expect(ids.length - 1).toBeLessThanOrEqual(15);
    }
    expect(setIds('nineRandom', 2, 3, [4])).toContain(4); // locked balls stay in
    expect(generate(T, P, 'eightRandom', 'all', 3, [], { count: 1 }).balls.map((b) => b.id).sort()).toEqual([0, 8]);
  });

  it('snooker: the hiding ball need not touch the target', () => {
    let apart = 0;
    for (let seed = 30; seed < 50; seed++) {
      const g = generate(T, P, 'two', 'snooker', seed, [], BIG);
      expect(g.satisfied).toBe(true);
      expect(hittable(g.balls, 1, R)).toBe(false);
      const ob = g.balls.find((b) => b.id === 1)!;
      const hider = g.balls.find((b) => b.id === 8)!;
      if (Math.hypot(ob.x - hider.x, ob.y - hider.y) > 4 * R) apart++;
    }
    expect(apart).toBeGreaterThan(0);
  });

  it('back snooker: B sits within two ball widths behind the cue; it needs more than 10° to clear', () => {
    for (const seed of [1, 2, 3, 4]) {
      const g = generate(T, P, 'three', 'backSnooker', seed, [], BIG);
      expect(g.satisfied).toBe(true);
      const cue = g.balls.find((b) => b.id === 0)!;
      const blk = g.balls.find((b) => b.id === BLOCKER_ID)!;
      const gap = Math.hypot(cue.x - blk.x, cue.y - blk.y) - 2 * R;
      expect(gap).toBeGreaterThan(0);
      expect(gap).toBeLessThanOrEqual(4 * R + 1e-9);
      const shot = { aimDeg: g.aimDeg!, speed: 2, tipX: 0, tipY: 0, elevDeg: 10 };
      const o = cueObstruction(g.balls, 0, shot, P);
      expect(o.blockedBy).toBe(BLOCKER_ID);
      expect(o.minElevDeg!).toBeGreaterThan(10);
      expect(stickHits(g.balls, 0, { ...shot, elevDeg: o.minElevDeg! }, P)).toBeNull();
      expect(g.note).toContain(`${o.minElevDeg}°`);
      // a shallow cue is not checked
      expect(cueObstruction(g.balls, 0, { ...shot, elevDeg: 5 }, P).blockedBy).toBeNull();
    }
  });


  it('B is a real ball: the cue ball knocks it away', () => {
    const y = T.W / 2;
    const res = simulate(T, [makeBall(0, 1.0, y), makeBall(BLOCKER_ID, 1.4, y), makeBall(1, 0.5, 0.3)], 0, { aimDeg: 0, speed: 1, tipX: 0, tipY: 0, elevDeg: 0 }, P);
    expect(res.events.some((e) => e.type === 'ball' && e.a + e.b === BLOCKER_ID)).toBe(true);
    expect(res.final.find((b) => b.id === BLOCKER_ID)!.x).toBeGreaterThan(1.5);
  });

  it('breaks aim at the head ball', () => {
    const g = generate(T, P, 'nineBreak', 'all', 1);
    expect(g.balls.length).toBe(10);
    expect(Math.abs(g.aimDeg!)).toBeLessThan(0.01);
  });
});
