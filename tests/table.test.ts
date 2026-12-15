import { describe, expect, it } from 'vitest';
import { makeTable, TABLE_SPECS, type Vec2 } from '../src/physics/table';

const IN = 0.0254;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const files = import.meta.glob('../references/pool-table-reference/geometry/*.json', { eager: true, import: 'default' }) as Record<string, any>;
const ref = (name: string) => files[`../references/pool-table-reference/geometry/table_${name}.json`];

/** reference: origin top-left, y down (inches); app: origin bottom-left, y up (metres). The table is symmetric, so map y -> W - y. */
const toApp = (W: number, [x, y]: [number, number]): Vec2 => ({ x: x * IN, y: W - y * IN });
const near = (a: Vec2, b: Vec2, tol = 1e-4) => Math.hypot(a.x - b.x, a.y - b.y) < tol;

describe('tables match references/pool-table-reference', () => {
  for (const [key, file] of [['9ft', '9ft'], ['8ft', '8ft'], ['8ft-home', '8ft-home']] as const) {
    it(`${key}: size, cushions and pockets`, () => {
      const g = ref(file);
      const t = makeTable(TABLE_SPECS[key]);
      expect(t.L).toBeCloseTo(g.playingSurface.length * IN, 6);
      expect(t.W).toBeCloseTo(g.playingSurface.width * IN, 6);
      expect(TABLE_SPECS[key].railWidth).toBeCloseTo(g.railWidth * IN, 6);

      // every reference cushion vertex (nose and back) is a vertex of one of ours
      const ours = t.cushions.flatMap((c) => [...c.nose, ...c.back]);
      for (const c of g.cushions)
        for (const v of c.vertices_nose1_nose2_back2_back1 as [number, number][]) expect(ours.some((o) => near(o, toApp(t.W, v)))).toBe(true);

      for (const p of g.pockets as { x: number; y: number; dropRadius: number }[]) {
        const c = toApp(t.W, [p.x, p.y]);
        const mine = t.pockets.find((q) => near(q.center, c, 2e-4));
        expect(mine, `pocket ${p.x},${p.y}`).toBeTruthy();
        expect(mine!.radius).toBeCloseTo(p.dropRadius * IN, 5);
      }
    });
  }
});

describe('9-ball racks', () => {
  it('traditional puts the 1 on the foot spot; WPA 2025 puts the 9 there with the 1 two rows toward the head', async () => {
    const { nineBallRack } = await import('../src/scenario');
    const { DEFAULT_PARAMS } = await import('../src/physics/params');
    const t = makeTable(TABLE_SPECS['9ft']);
    const R = DEFAULT_PARAMS.R;
    const foot = { x: t.L * 0.75, y: t.W / 2 };
    const at = (rack: { id: number; x: number; y: number }[], id: number) => rack.find((b) => b.id === id)!;
    const trad = nineBallRack(t, R, 1, 'traditional');
    expect(near(at(trad, 1), foot, 1e-9)).toBe(true);
    const wpa = nineBallRack(t, R, 1, 'wpa2025');
    expect(near(at(wpa, 9), foot, 1e-6)).toBe(true);
    expect(at(wpa, 1).x).toBeCloseTo(foot.x - 2 * (2 * R + 1e-4) * (Math.sqrt(3) / 2), 9);
  });
});
