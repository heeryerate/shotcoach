/**
 * Cue-tip contact presets and limits (pure). Offsets are fractions of R,
 * +x = right english, +y = follow.
 */

/** Preset rings: about 1, 2 and 3 tip-widths from centre. */
export const TIP_RINGS = [0.15, 0.3, 0.45];
/** Drag limit: beyond this the tip would miscue. */
export const TIP_MAX = 0.6;
/** Tap within this distance of a preset to snap to it (tip units; the picker passes a pixel-based one). */
export const SNAP_RADIUS = 0.06;
/** The picker shows the playable zone, not the whole face: its edge is this tip offset (the miscue limit). */
export const TIP_VIEW = TIP_MAX;
export const ELEV_MAX = 90;

/** Centre plus 3 rings x 8 directions (E, NE, N, ... SE). */
export const TIP_PRESETS: [number, number][] = [[0, 0]];
for (const r of TIP_RINGS)
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4;
    const round = (v: number) => (Math.abs(v) < 1e-12 ? 0 : Math.round(v * 1e4) / 1e4);
    TIP_PRESETS.push([round(r * Math.cos(a)), round(r * Math.sin(a))]);
  }

/** With an elevated cue only the upper half (and the sides) may be struck. */
export function clampTip(x: number, y: number, elevDeg: number): [number, number] {
  if (elevDeg > 0 && y < 0) y = 0;
  const m = Math.hypot(x, y);
  if (m > TIP_MAX) {
    x *= TIP_MAX / m;
    y *= TIP_MAX / m;
  }
  return [x, y];
}

/** Nearest allowed preset within SNAP_RADIUS, else the point itself. */
export function snapTip(x: number, y: number, elevDeg = 0, radius = SNAP_RADIUS): [number, number] {
  let best: [number, number] | null = null;
  let bd = radius;
  for (const p of TIP_PRESETS) {
    if (elevDeg > 0 && p[1] < 0) continue;
    const d = Math.hypot(p[0] - x, p[1] - y);
    if (d <= bd) {
      bd = d;
      best = p;
    }
  }
  return best ? [best[0], best[1]] : clampTip(x, y, elevDeg);
}

export function clampElev(e: number): number {
  return Math.min(ELEV_MAX, Math.max(0, Math.round(e)));
}
