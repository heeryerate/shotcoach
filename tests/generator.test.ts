import { describe, expect, it } from 'vitest';
import { generate, hittable, legalTargets, makeableShots, findPositionPlay } from '../src/generator';
import { DEFAULT_PARAMS as P } from '../src/physics/params';
import { makeTable } from '../src/physics/table';
import { makeBall } from '../src/physics/ball';
import { simulate } from '../src/physics/simulate';

const T = makeTable();
const R = P.R;
const BIG = { budgetMs: 20000 };

describe('generator', () => {
  it('is deterministic per seed', () => {
    const a = generate(T, P, 'nineRandom', 'any', 123);
    const b = generate(T, P, 'nineRandom', 'any', 123);
    expect(a.balls).toEqual(b.balls);
    expect(generate(T, P, 'nineRandom', 'any', 124).balls).not.toEqual(a.balls);
  });

  it('places the right balls without overlap, on the cloth', () => {
    for (const [set, n] of [['two', 3], ['three', 4], ['nineRandom', 10], ['eightRandom', 16]] as const) {
      const g = generate(T, P, set, 'any', 7);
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
      const g = generate(T, P, 'two', 'best', seed, lock, BIG);
      expect(g.balls.find((b) => b.id === 8)).toEqual({ id: 8, x: 1.9, y: 0.6, locked: true });
    }
    // a locked ball that is not part of the set is dropped
    const g = generate(T, P, 'two', 'any', 1, [{ id: 5, x: 1, y: 0.5, locked: true }]);
    expect(g.balls.some((b) => b.id === 5)).toBe(false);
  });

  it('legal targets: lowest ball, or any non-8 in 8-ball', () => {
    const balls = [0, 3, 5, 9].map((id) => ({ id, x: 0, y: 0 }));
    expect(legalTargets('nineRandom', balls)).toEqual([3]);
    expect(legalTargets('eightRandom', [0, 8, 12].map((id) => ({ id, x: 0, y: 0 })))).toEqual([12]);
    expect(legalTargets('eightRandom', [0, 8].map((id) => ({ id, x: 0, y: 0 })))).toEqual([8]);
  });

  it('best effort: the suggested shot really pots the target', () => {
    for (const seed of [11, 12, 13]) {
      const g = generate(T, P, 'three', 'best', seed, [], BIG);
      expect(g.satisfied).toBe(true);
      expect(makeableShots(T, P, g.balls, [g.target!]).length).toBeGreaterThan(0);
      const res = simulate(T, g.balls.map((b) => makeBall(b.id, b.x, b.y)), 0, { ...g.stroke!, aimDeg: g.aimDeg! }, P);
      expect(res.final.find((b) => b.id === g.target)!.state).toBe('pocketed');
    }
  });

  it('safety: target hittable but nothing makeable', () => {
    const g = generate(T, P, 'nineRandom', 'safety', 5, [], BIG);
    expect(g.satisfied).toBe(true);
    const targets = legalTargets('nineRandom', g.balls);
    expect(targets.some((t) => hittable(g.balls, t, R))).toBe(true);
    expect(makeableShots(T, P, g.balls, targets).length).toBe(0);
  });

  it('shot & position: the suggested aim + stroke pots and leaves a shot on the next ball', () => {
    const g = generate(T, P, 'three', 'position', 21, [], BIG);
    expect(g.satisfied).toBe(true);
    const res = simulate(T, g.balls.map((b) => makeBall(b.id, b.x, b.y)), 0, { ...g.stroke!, aimDeg: g.aimDeg! }, P);
    expect(res.final.find((b) => b.id === g.target)!.state).toBe('pocketed');
    expect(res.final.find((b) => b.id === 0)!.state).not.toBe('pocketed');
    expect(findPositionPlay(T, P, 'three', g.balls, Date.now() + 20000)).not.toBeNull();
  });

  it('breaks aim at the head ball', () => {
    const g = generate(T, P, 'nineBreak', 'any', 1);
    expect(g.balls.length).toBe(10);
    expect(Math.abs(g.aimDeg!)).toBeLessThan(0.01);
  });
});
