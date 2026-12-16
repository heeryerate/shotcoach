import { describe, expect, it } from 'vitest';
import { SPEED_MAX_BREAK, SPEED_MAX_SHOT, SPEED_MIN, toFrac, toSpeed } from '../src/power';

describe('power bar ranges', () => {
  it('maps the bar ends to min and the given max', () => {
    for (const max of [SPEED_MAX_SHOT, SPEED_MAX_BREAK]) {
      expect(toSpeed(0, max)).toBeCloseTo(SPEED_MIN, 9);
      expect(toSpeed(1, max)).toBeCloseTo(max, 9);
    }
    expect(SPEED_MAX_SHOT).toBe(5);
    expect(SPEED_MAX_BREAK).toBe(11);
  });
  it('toFrac inverts toSpeed and clamps above the range', () => {
    for (const max of [SPEED_MAX_SHOT, SPEED_MAX_BREAK])
      for (const f of [0, 0.25, 0.5, 0.9, 1]) expect(toFrac(toSpeed(f, max), max)).toBeCloseTo(f, 9);
    expect(toFrac(9, SPEED_MAX_SHOT)).toBe(1);
  });
});
