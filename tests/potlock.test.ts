import { describe, expect, it } from 'vitest';
import { makeBall } from '../src/physics/ball';
import { contactSummary, firstCueContact, pocketTarget, pottablePockets, solveAim } from '../src/physics/analysis';
import { DEFAULT_PARAMS as P } from '../src/physics/params';
import { simulate } from '../src/physics/simulate';
import { makeTable } from '../src/physics/table';

const T = makeTable();
const layout = () => [makeBall(0, 1.2, 0.45), makeBall(1, 1.95, 0.85)];
const base = { aimDeg: 0, speed: 2.2, tipX: 0, tipY: 0, elevDeg: 0 };
const pocket = (id: string) => T.pockets.find((p) => p.id === id)!;

describe('target ball -> pocket', () => {
  it('finds the natural pocket, each option confirmed by simulation', () => {
    const opts = pottablePockets(T, layout(), 0, 1, base, P);
    expect(opts.map((o) => o.pocket)).toContain('TR');
    for (const o of opts) {
      const res = simulate(T, layout(), 0, { ...base, aimDeg: o.aimDeg }, P);
      expect(res.events.some((e) => e.type === 'pocket' && e.ball === 1 && e.pocket === o.pocket)).toBe(true);
    }
  });

  it('re-solving for a new tip keeps the object-ball line and moves the cue ball', () => {
    const tgt = pocketTarget(T, pocket('TR'));
    const finals: number[][] = [];
    for (const tipX of [-0.3, 0, 0.3]) {
      const shot = { ...base, tipX };
      const sol = solveAim(T, layout(), 0, 1, tgt, shot, P);
      expect(sol.ok).toBe(true);
      const res = simulate(T, layout(), 0, { ...shot, aimDeg: sol.aimDeg }, P);
      const e = firstCueContact(res, 0)!;
      const want = Math.atan2(tgt.y - e.by, tgt.x - e.bx);
      const got = Math.atan2(e.vbOut[1], e.vbOut[0]);
      expect(Math.abs(((got - want) * 180) / Math.PI)).toBeLessThan(0.01);
      expect(res.events.some((ev) => ev.type === 'pocket' && ev.ball === 1)).toBe(true);
      expect(contactSummary(res, 0)!.objectBall).toBe(1);
      const c = res.final.find((b) => b.id === 0)!;
      finals.push([c.x, c.y]);
    }
    // english changes where the cue ball ends up
    expect(Math.hypot(finals[0][0] - finals[2][0], finals[0][1] - finals[2][1])).toBeGreaterThan(0.05);
  });
});
