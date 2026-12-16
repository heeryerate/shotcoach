/**
 * How big is the photographed table? Pure.
 *
 * Standard tables are 2:1, so specs differ in size, not shape, and the size
 * shows in how big the balls look next to the table. A sphere's image radius is
 * about f·R/Z, the cloth's sideways scale at that depth is f/Z, so the ratio of
 * detected to expected ball radius (expected = on the table we mapped onto) is
 * the ratio of our table to the photographed one. The aspect is measured from
 * the perspective only when both vanishing points are finite (a stable focal
 * length); otherwise 2:1 is assumed.
 */
import type { Table, TableSpec } from '../physics/table';
import { TABLE_SPECS } from '../physics/table';
import { tableMapping, type ImgBall } from './detect';
import { solveHomography, type Pt } from './homography';

const IN = 0.0254;

export interface SizeEstimate {
  /** playing surface, nose to nose (m) */
  widthM: number;
  lengthM: number;
  /** detected / expected ball radius on the current table (> 1: the balls look bigger, the table is smaller) */
  ratio: number;
  /** the aspect came from the picture (else 2:1 was assumed) */
  aspectMeasured: boolean;
  /** balls used */
  n: number;
}

const pocketOffset = (table: Table) => -table.pockets.find((p) => p.id === 'BL')!.center.x;

/** Length / width of the corner-pocket rectangle in the picture, or null when the perspective cannot tell. */
export function pocketAspect(corners: Pt[], imgW: number, imgH: number): number | null {
  const unit: Pt[] = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ];
  const H = solveHomography(unit, corners);
  if (!H) return null;
  const cx = imgW / 2;
  const cy = imgH / 2;
  const col = (j: number) => [H[j] - cx * H[6 + j], H[3 + j] - cy * H[6 + j], H[6 + j]];
  const a1 = col(0);
  const a2 = col(1);
  const size = Math.max(imgW, imgH);
  // vanishing points far away (parallel image edges): the focal length is not determined
  for (const a of [a1, a2]) if (Math.abs(a[2]) < 1e-12 || Math.hypot(a[0], a[1]) / Math.abs(a[2]) > 8 * size) return null;
  const f2 = -(a1[0] * a2[0] + a1[1] * a2[1]) / (a1[2] * a2[2]);
  if (!(f2 > 0)) return null;
  const f = Math.sqrt(f2);
  if (f < 0.3 * size || f > 6 * size) return null;
  const n = (a: number[]) => Math.hypot(a[0] / f, a[1] / f, a[2]);
  return n(a1) / n(a2);
}

export function estimateSize(balls: ImgBall[], corners: Pt[], table: Table, R: number, imgW: number, imgH: number): SizeEstimate | null {
  const map = tableMapping(corners, table, R, imgW, imgH);
  if (!map) return null;
  const ks = balls
    .map((b) => (b.rArea ?? b.r) / map.ballRadius(map.toTable([b.x, b.y])))
    .filter((k) => Number.isFinite(k) && k > 0.3 && k < 3)
    .sort((a, b) => a - b);
  if (!ks.length) return null;
  const k = ks.length % 2 ? ks[ks.length >> 1] : (ks[ks.length / 2 - 1] + ks[ks.length / 2]) / 2;
  // the mapping runs between pocket centres, which sit d outside each nose corner
  const d = pocketOffset(table);
  const widthM = (table.W + 2 * d) / k - 2 * d;
  const a = pocketAspect(corners, imgW, imgH);
  const lengthM = a != null ? a * (widthM + 2 * d) - 2 * d : 2 * widthM;
  return { widthM, lengthM, ratio: k, aspectMeasured: a != null, n: ks.length };
}

export interface TableSuggestion {
  /** a TABLE_SPECS key, or null for a custom size */
  key: string | null;
  /** custom size (m), when key is null */
  lengthM: number;
  widthM: number;
  /** relative width error of the matched spec */
  err: number;
}

/** Closest standard table within 6% (and roughly 2:1), else a custom size. */
export function suggestTable(est: SizeEstimate, specs: Record<string, TableSpec> = TABLE_SPECS): TableSuggestion {
  const ranked = Object.entries(specs)
    .map(([key, s]) => ({ key, err: Math.abs(est.widthM - s.width) / s.width }))
    .sort((a, b) => a.err - b.err);
  const twoToOne = Math.abs(est.lengthM / est.widthM - 2) / 2 < 0.06;
  const best = ranked[0];
  if (best && best.err < 0.06 && twoToOne) return { key: best.key, lengthM: specs[best.key].length, widthM: specs[best.key].width, err: best.err };
  const half = (m: number) => (Math.round((m / IN) * 2) / 2) * IN;
  return { key: null, lengthM: half(est.lengthM), widthM: half(est.widthM), err: best?.err ?? 1 };
}
