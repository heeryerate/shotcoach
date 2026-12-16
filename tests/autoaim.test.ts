import { describe, expect, it } from 'vitest';
import { lowestLegal, newGame, type GameState } from '../src/rules';
import { cueObstruction } from '../src/physics/cue';
import { DEFAULT_PARAMS as P } from '../src/physics/params';
import { BLOCKER_ID } from '../src/physics/simulate';
import { legalTargets } from '../src/generator';

const balls = (...ids: number[]) => [0, ...ids].map((id, i) => ({ id, x: 0.3 + i * 0.1, y: 0.6 }));

describe('auto-aim target: the lowest legal ball', () => {
  it('9-ball: the lowest on the table, never the blocker', () => {
    const g = newGame('9', 1, false);
    expect(lowestLegal(g, balls(9, 4, 7, BLOCKER_ID))).toBe(4);
    expect(lowestLegal(g, balls(9))).toBe(9);
  });
  it('8-ball: open table, then the group, the 8 last', () => {
    const open = newGame('8', 1, false);
    expect(lowestLegal(open, balls(12, 8, 5, 9))).toBe(5);
    const stripes: GameState = { ...open, groups: { 1: 'stripes', 2: 'solids' } };
    expect(lowestLegal(stripes, balls(12, 8, 5, 11, 3))).toBe(11);
    expect(lowestLegal(stripes, balls(8, 5, 3))).toBe(8);
    expect(lowestLegal({ ...stripes, turn: 2 }, balls(12, 8, 5, 3))).toBe(3);
  });
  it('without rules: the lowest object ball', () => {
    expect(lowestLegal(null, balls(6, 2, BLOCKER_ID))).toBe(2);
    expect(lowestLegal(null, balls())).toBeNull();
  });
  it('the generator lists 8-ball targets lowest first', () => {
    expect(legalTargets('eightRandom', balls(12, 8, 5, 9).map((b) => ({ ...b })))[0]).toBe(5);
  });
});

describe('cue check', () => {
  // a ball right behind the cue ball, the cue aiming away from it (+x)
  const set = [
    { id: 0, x: 1, y: 0.6 },
    { id: BLOCKER_ID, x: 1 - 2 * P.R - 0.01, y: 0.6 },
    { id: 1, x: 1.8, y: 0.6 },
  ];
  const shot = { aimDeg: 0, speed: 2, tipX: 0, tipY: 0, elevDeg: 5 };
  it('a shallow cue is taken as clearing by default', () => {
    expect(cueObstruction(set, 0, shot, P).blockedBy).toBeNull();
  });
  it('back-snooker coaching (minElev 0) checks every elevation', () => {
    const b = cueObstruction(set, 0, shot, P, 0);
    expect(b.blockedBy).toBe(BLOCKER_ID);
    expect(b.minElevDeg).toBeGreaterThan(5);
  });
});
