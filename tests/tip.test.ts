import { describe, expect, it } from 'vitest';
import { clampElev, clampTip, snapTip, TIP_MAX, TIP_PRESETS } from '../src/tip';

describe('tip presets', () => {
  it('has centre plus 3 rings x 8 directions', () => {
    expect(TIP_PRESETS.length).toBe(25);
    expect(TIP_PRESETS).toContainEqual([0, 0.3]);
    expect(TIP_PRESETS).toContainEqual([-0.45, 0]);
  });

  it('snaps a tap near a preset and passes others through', () => {
    expect(snapTip(0.02, 0.29)).toEqual([0, 0.3]);
    expect(snapTip(0.01, -0.02)).toEqual([0, 0]);
    expect(snapTip(0.22, 0.05)).toEqual([0.22, 0.05]);
  });

  it('a wider snap radius (the zoomed picker) reaches a preset from further away', () => {
    expect(snapTip(0.22, 0.05)).toEqual([0.22, 0.05]);
    expect(snapTip(0.26, 0.04, 0, 0.09)).toEqual([0.3, 0]);
  });

  it('never snaps to a draw preset with an elevated cue', () => {
    const [, y] = snapTip(0, -0.3, 20);
    expect(y).toBeGreaterThanOrEqual(0);
  });
});

describe('tip limits', () => {
  it('clamps to the miscue limit', () => {
    const [x, y] = clampTip(0.9, 0, 0);
    expect(Math.hypot(x, y)).toBeCloseTo(TIP_MAX, 12);
  });

  it('forces tipY >= 0 only when elevated', () => {
    expect(clampTip(0.2, -0.3, 0)).toEqual([0.2, -0.3]);
    expect(clampTip(0.2, -0.3, 5)).toEqual([0.2, 0]);
  });

  it('elevation is whole degrees in 0..90', () => {
    expect(clampElev(-4)).toBe(0);
    expect(clampElev(37.6)).toBe(38);
    expect(clampElev(120)).toBe(90);
  });
});
