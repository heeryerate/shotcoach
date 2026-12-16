import { describe, expect, it } from 'vitest';
import { fromHash, fromJSON, toHash, toJSON, type Scenario } from '../src/scenario';

const base: Scenario = {
  version: 1,
  table: '9ft',
  balls: [{ id: 0, x: 0.5, y: 0.6 }, { id: 1, x: 1.2, y: 0.3, locked: true }],
  shot: { aimDeg: 12.5, speed: 2.5, tipX: 0.2, tipY: -0.1, elevDeg: 0 },
};

describe('scenario layout info', () => {
  it('round-trips the generator layout through the link and the file', () => {
    const s: Scenario = { ...base, layout: { set: 'eightRandom', mode: 'all', count: 3, brk: false } };
    expect(fromHash(toHash(s))!.layout).toEqual(s.layout);
    expect(fromJSON(toJSON(s)).layout).toEqual(s.layout);
    const brk: Scenario = { ...base, layout: { set: 'nineBreak', mode: 'snooker', count: 'random', brk: true } };
    expect(fromHash(toHash(brk))!.layout).toEqual(brk.layout);
  });
  it('still reads old links and files without it', () => {
    const h = fromHash(toHash(base))!;
    expect(h.layout).toBeUndefined();
    expect(h.balls).toEqual(base.balls);
    expect(fromJSON(toJSON(base)).layout).toBeUndefined();
  });
});
