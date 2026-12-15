import { describe, expect, it } from 'vitest';
import { cueObstruction, stickHits } from '../src/physics/cue';
import { DEFAULT_PARAMS as P } from '../src/physics/params';

const R = P.R;
const level = { aimDeg: 0, speed: 2, tipX: 0, tipY: 0, elevDeg: 10 };
const cue = { id: 0, x: 1.2, y: 0.6 };

describe('cue stick obstruction', () => {
  it('below 10° the stick is not checked', () => {
    const balls = [cue, { id: 16, x: cue.x - 2 * R - 0.01, y: 0.6 }];
    expect(cueObstruction(balls, 0, { ...level, elevDeg: 0 }, P).blockedBy).toBeNull();
    expect(cueObstruction(balls, 0, { ...level, elevDeg: 9 }, P).blockedBy).toBeNull();
    expect(stickHits(balls, 0, { ...level, elevDeg: 0 }, P)).toBe(16);
  });

  it('an open table never blocks', () => {
    expect(cueObstruction([cue, { id: 1, x: 2, y: 0.6 }], 0, level, P).blockedBy).toBeNull();
  });

  it('a ball right behind blocks a level cue; the suggested elevation clears it', () => {
    const balls = [cue, { id: 16, x: cue.x - 2 * R - 0.01, y: 0.6 }];
    const b = cueObstruction(balls, 0, level, P);
    expect(b.blockedBy).toBe(16);
    expect(b.minElevDeg).not.toBeNull();
    expect(stickHits(balls, 0, { ...level, elevDeg: b.minElevDeg! }, P)).toBeNull();
    expect(stickHits(balls, 0, { ...level, elevDeg: b.minElevDeg! - 1 }, P)).toBe(16);
  });

  it('a ball further back needs less elevation', () => {
    const near = cueObstruction([cue, { id: 16, x: cue.x - 2 * R - 0.005, y: 0.6 }], 0, level, P).minElevDeg!;
    const far = cueObstruction([cue, { id: 16, x: cue.x - 6 * R, y: 0.6 }], 0, level, P).minElevDeg!;
    expect(far).toBeLessThan(near);
  });

  it('a ball beside the stick line does not block; follow lets the stick clear sooner', () => {
    expect(stickHits([cue, { id: 3, x: cue.x - 0.3, y: 0.6 + 2 * R + 0.01 }], 0, level, P)).toBeNull();
    const balls = [cue, { id: 16, x: cue.x - 4 * R, y: 0.6 }];
    const centre = cueObstruction(balls, 0, level, P).minElevDeg!;
    const follow = cueObstruction(balls, 0, { ...level, tipY: 0.5 }, P).minElevDeg!;
    expect(follow).toBeLessThanOrEqual(centre);
  });
});
