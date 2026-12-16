import type { Shot } from './physics/collisions';
import { TIP_PRESETS, TIP_RINGS, TIP_VIEW } from './tip';
import { qaxis, qrot, type Quat } from './physics/orientation';
import type { GridStyle } from './state';
import { BLOCKER_ID, positionAt, type PathSegment, type SimResult } from './physics/simulate';
import type { Table } from './physics/table';
import type { BallPlacement } from './scenario';

export const BALL_COLORS: Record<number, string> = {
  0: '#f8f6ee',
  1: '#f2c21b',
  2: '#1f4fb8',
  3: '#d4281f',
  4: '#5b2a86',
  5: '#ef7a14',
  6: '#127a3e',
  7: '#7c1c1c',
  8: '#141414',
};
/** id 16 is the generator's grey "B" blocker ball. */
export const BLOCKER = BLOCKER_ID;
export const ballColor = (id: number) => (id === BLOCKER ? '#9e9e9e' : BALL_COLORS[id > 8 ? id - 8 : id]);
const isStripe = (id: number) => id > 8 && id < BLOCKER;
const label = (id: number) => (id === BLOCKER ? 'B' : String(id));

/** Border (rail + wood) around the nose rectangle, in metres. */

/** World (metres, y up) <-> screen (pixels, y down). Rotated = portrait. */
export class View {
  scale = 1;
  ox = 0;
  oy = 0;
  rotated = false;
  constructor(
    public table: Table,
    public width: number,
    public height: number,
    /** 'end': spare width goes to the left (the table sits against the panel) and spare height below */
    public align: 'center' | 'end' = 'center',
  ) {
    this.fit(width, height);
  }

  fit(width: number, height: number, allowRotate = true) {
    this.width = width;
    this.height = height;
    const F = this.table.spec.railWidth;
    const L = this.table.L + 2 * F;
    const W = this.table.W + 2 * F;
    this.rotated = allowRotate && height > width * 1.15;
    const [sw, sh] = this.rotated ? [W, L] : [L, W];
    this.scale = Math.min(width / sw, height / sh);
    const spare = width - sw * this.scale;
    this.ox = (this.align === 'end' && !this.rotated ? spare : spare / 2) + F * this.scale;
    const spareH = height - sh * this.scale;
    // 'end' also sits the table at the top, right under the header
    this.oy = (this.align === 'end' ? 0 : spareH / 2) + F * this.scale;
  }

  toScreen(x: number, y: number): [number, number] {
    const { L, W } = this.table;
    if (this.rotated) return [this.ox + (W - y) * this.scale, this.oy + (L - x) * this.scale];
    return [this.ox + x * this.scale, this.oy + (W - y) * this.scale];
  }

  toWorld(sx: number, sy: number): [number, number] {
    const { L, W } = this.table;
    if (this.rotated) return [L - (sy - this.oy) / this.scale, W - (sx - this.ox) / this.scale];
    return [(sx - this.ox) / this.scale, W - (sy - this.oy) / this.scale];
  }

  /** screen-space angle (radians, canvas convention) of a world direction */
  angleToScreen(worldRad: number): number {
    // y is flipped; rotation adds +90 deg in world space before the flip
    return this.rotated ? -(worldRad + Math.PI / 2) : -worldRad;
  }
}

export type CueStyle = 'white' | 'dots' | 'half';

export interface Overlay {
  /** full prediction to draw as lines */
  prediction?: SimResult | null;
  /** when animating: time into `prediction` */
  animT?: number | null;
  showCue?: Shot | null;
  /** the stick would hit a ball: draw it red */
  cueBlocked?: boolean;
  selected?: number | null;
  /** target ball ring, pockets it can go in, and the chosen pot line */
  target?: { x: number; y: number } | null;
  pocketMarks?: { x: number; y: number; color: string; chosen: boolean }[];
  potLine?: { x0: number; y0: number; x1: number; y1: number } | null;
  /** orientation of object balls (rotating number / stripe) */
  orientOf?: ((id: number) => Quat | undefined) | null;
  caption?: string;
  grid?: GridStyle;
  cloth?: 'green' | 'blue';
  /** preview only the cue ball's path up to its first contact */
  firstContactOnly?: boolean;
  cueStyle?: CueStyle;
  /** cue-ball orientation (body -> world) for its markings */
  cueOrient?: Quat;
  /** cue-ball spin arrows: angular velocity (world) and travel direction */
  spin?: { w: [number, number, number]; dir: [number, number] } | null;
}

function pathPoints(segs: PathSegment[]): [number, number][] {
  const pts: [number, number][] = [];
  for (const s of segs) {
    const n = s.state === 'sliding' ? 16 : 1;
    const T = s.t1 - s.t0;
    for (let k = 0; k <= n; k++) {
      const t = (T * k) / n;
      pts.push([s.x0 + s.vx0 * t + 0.5 * s.ax * t * t, s.y0 + s.vy0 * t + 0.5 * s.ay * t * t]);
    }
  }
  return pts;
}

/** Stroke a path; stretches in the air are dotted, landings get a small mark. */
/** the part of a path up to time tEnd */
const clipSegs = (segs: PathSegment[], tEnd: number) => segs.filter((s) => s.t0 <= tEnd).map((s) => (s.t1 > tEnd ? { ...s, t1: tEnd } : s));

function strokeSegs(ctx: CanvasRenderingContext2D, v: View, segs: PathSegment[], dash: number[] = []) {
  let i = 0;
  while (i < segs.length) {
    const air = segs[i].state === 'airborne';
    let j = i;
    while (j < segs.length && (segs[j].state === 'airborne') === air) j++;
    const run = segs.slice(i, j);
    ctx.save();
    if (air) {
      ctx.setLineDash([2, 5]);
      ctx.lineCap = 'round';
    } else ctx.setLineDash(dash);
    strokePath(ctx, v, pathPoints(run));
    ctx.restore();
    if (air) {
      const last = run[run.length - 1];
      const t = last.t1 - last.t0;
      const [lx, ly] = v.toScreen(last.x0 + last.vx0 * t, last.y0 + last.vy0 * t);
      ctx.save();
      ctx.setLineDash([]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(lx, ly, 3.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    i = j;
  }
}

function strokePath(ctx: CanvasRenderingContext2D, v: View, pts: [number, number][], tMax?: number) {
  if (pts.length < 2) return;
  ctx.beginPath();
  const n = tMax === undefined ? pts.length : Math.min(pts.length, tMax);
  for (let i = 0; i < n; i++) {
    const [sx, sy] = v.toScreen(pts[i][0], pts[i][1]);
    if (i === 0) ctx.moveTo(sx, sy);
    else ctx.lineTo(sx, sy);
  }
  ctx.stroke();
}

/** Colours after the reference images: "game" (green cloth) and "real" (blue cloth). */
const TABLE_COLORS = {
  green: { rim: '#b86d3c', wood: '#8b4a23', clothIn: '#25a86c', clothOut: '#1c8f5a', cushion: '#147a4a', nose: '#5ccf95' },
  blue: { rim: '#8a5a35', wood: '#5c3a22', clothIn: '#2b8fc6', clothOut: '#1f74ad', cushion: '#1d6ea4', nose: '#7cc8f0' },
} as const;
const GOLD = '#d9b05a';

/**
 * The table as in references/pool-table-reference/images: rounded two-tone
 * rail, gold-rimmed drop holes, cloth, cushions cut at the pocket angles with a
 * light nose line, diamond sights, head string / long string and spots.
 */
export function drawTable(ctx: CanvasRenderingContext2D, v: View, grid: GridStyle = 'off', cloth: 'green' | 'blue' = 'green') {
  const t = v.table;
  const s = v.scale;
  const sp = t.spec;
  const C = TABLE_COLORS[cloth];
  const IN = 0.0254;
  ctx.save();
  // transparent around the table: the page shows through (exports paint their own background)
  ctx.clearRect(0, 0, v.width, v.height);

  const rect = (x0: number, y0: number, x1: number, y1: number, fill: string | CanvasGradient, r = 0) => {
    const [ax, ay] = v.toScreen(x0, y0);
    const [bx, by] = v.toScreen(x1, y1);
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.roundRect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay), r);
    ctx.fill();
  };
  const poly = (pts: { x: number; y: number }[], fill: string) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    pts.forEach((q, i) => {
      const [x, y] = v.toScreen(q.x, q.y);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.fill();
  };

  // rail: outer rim and inner wood, 6" from the nose on every table
  const rw = sp.railWidth;
  // the frame casts a soft shadow, so the table sits on the page
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = Math.max(6, 1.6 * IN * s);
  ctx.shadowOffsetY = Math.max(2, 0.5 * IN * s);
  rect(-rw, -rw, t.L + rw, t.W + rw, C.rim, 1.4 * IN * s);
  ctx.restore();
  rect(-rw + 0.45 * IN, -rw + 0.45 * IN, t.L + rw - 0.45 * IN, t.W + rw - 0.45 * IN, C.wood, 1.0 * IN * s);

  // pockets, in the reference's layer order: gold rim, cloth (with the shelf between the jaws), then the drop hole
  for (const p of t.pockets) {
    const [hx, hy] = v.toScreen(p.center.x, p.center.y);
    ctx.fillStyle = GOLD;
    ctx.beginPath();
    ctx.arc(hx, hy, (p.radius + 0.45 * IN) * s, 0, Math.PI * 2);
    ctx.fill();
  }
  const [fx0, fy0] = v.toScreen(0, 0);
  const [fx1, fy1] = v.toScreen(t.L, t.W);
  const grd = ctx.createRadialGradient((fx0 + fx1) / 2, (fy0 + fy1) / 2, 10, (fx0 + fx1) / 2, (fy0 + fy1) / 2, Math.max(Math.abs(fx1 - fx0), Math.abs(fy1 - fy0)) * 0.7);
  grd.addColorStop(0, C.clothIn);
  grd.addColorStop(1, C.clothOut);
  rect(0, 0, t.L, t.W, grd);
  for (const p of t.pockets) poly([p.mouth[0], p.jawEnds[0], p.jawEnds[1], p.mouth[1]], C.clothOut);
  for (const p of t.pockets) {
    const [hx, hy] = v.toScreen(p.center.x, p.center.y);
    ctx.fillStyle = '#0a0d0b';
    ctx.beginPath();
    ctx.arc(hx, hy, p.radius * s, 0, Math.PI * 2);
    ctx.fill();
  }

  // cushions (cut at the jaw angles) and their nose line
  for (const c of t.cushions) poly([c.nose[0], c.nose[1], c.back[1], c.back[0]], C.cushion);
  ctx.strokeStyle = C.nose;
  ctx.lineWidth = Math.max(1, 0.18 * IN * s);
  ctx.beginPath();
  for (const c of t.cushions) {
    ctx.moveTo(...v.toScreen(c.nose[0].x, c.nose[0].y));
    ctx.lineTo(...v.toScreen(c.nose[1].x, c.nose[1].y));
  }
  ctx.stroke();

  // sights: diamonds, long axis across the rail, 3 11/16" from the nose
  const so = sp.sightOffset;
  const sight = (x: number, y: number, acrossX: boolean) => {
    const a = 0.55 * IN; // half length across the rail
    const b = 0.2 * IN; // half width along it
    const [ax, ay] = acrossX ? [a, b] : [b, a];
    poly(
      [
        { x: x - ax, y },
        { x, y: y + ay },
        { x: x + ax, y },
        { x, y: y - ay },
      ],
      '#f4efe2',
    );
  };
  for (let i = 1; i < 8; i++) {
    if (i === 4) continue;
    sight((t.L * i) / 8, -so, false);
    sight((t.L * i) / 8, t.W + so, false);
  }
  for (let j = 1; j < 4; j++) {
    sight(-so, (t.W * j) / 4, true);
    sight(t.L + so, (t.W * j) / 4, true);
  }

  if (grid === 'diagonal' || grid === 'both') {
    // lines through the diamond points at the diamond-grid diagonal (45° on a 2:1 table):
    // in diamond units (u = x/dx, w = y/dy) the families u - w = k and u + w = k
    const dx = t.L / 8;
    const dy = t.W / 4;
    ctx.strokeStyle = 'rgba(255,255,255,0.09)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let k = -4; k <= 8; k++) {
      if (k > -4 && k < 8) {
        const w0 = Math.max(0, -k);
        const w1 = Math.min(4, 8 - k);
        ctx.moveTo(...v.toScreen((k + w0) * dx, w0 * dy));
        ctx.lineTo(...v.toScreen((k + w1) * dx, w1 * dy));
      }
      const c = k + 4; // u + w = c, c in 1..11
      if (c > 0 && c < 12) {
        const w0 = Math.max(0, c - 8);
        const w1 = Math.min(4, c);
        ctx.moveTo(...v.toScreen((c - w0) * dx, w0 * dy));
        ctx.lineTo(...v.toScreen((c - w1) * dx, w1 * dy));
      }
    }
    ctx.stroke();
  }
  if (grid === 'diamond' || grid === 'both') {
    ctx.strokeStyle = 'rgba(255,255,255,0.13)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 1; i < 8; i++) {
      ctx.moveTo(...v.toScreen((t.L * i) / 8, 0));
      ctx.lineTo(...v.toScreen((t.L * i) / 8, t.W));
    }
    for (let j = 1; j < 4; j++) {
      ctx.moveTo(...v.toScreen(0, (t.W * j) / 4));
      ctx.lineTo(...v.toScreen(t.L, (t.W * j) / 4));
    }
    ctx.stroke();
  }
  // head string, long string, head and foot spots
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(...v.toScreen(t.L / 4, 0));
  ctx.lineTo(...v.toScreen(t.L / 4, t.W));
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.07)';
  ctx.beginPath();
  ctx.moveTo(...v.toScreen(0, t.W / 2));
  ctx.lineTo(...v.toScreen(t.L, t.W / 2));
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  dot(ctx, v, t.L / 4, t.W / 2, Math.max(1.5, 0.18 * IN * s));
  dot(ctx, v, (t.L * 3) / 4, t.W / 2, Math.max(1.5, 0.18 * IN * s));
  ctx.restore();
}

function dot(ctx: CanvasRenderingContext2D, v: View, x: number, y: number, r: number) {
  const [sx, sy] = v.toScreen(x, y);
  ctx.beginPath();
  ctx.arc(sx, sy, r, 0, Math.PI * 2);
  ctx.fill();
}

export interface BallLook {
  ring?: string;
  locked?: boolean;
  cueStyle?: CueStyle;
  orient?: Quat;
  /** height of the ball bottom above the cloth (m): drawn bigger, shadow offset */
  lift?: number;
}

/** Object balls start with the number facing up (body +x -> world +z). */
export const OBJ_ORIENT: Quat = qaxis(0, 1, 0, -Math.PI / 2);

/** World (x, y) vector -> screen offset vector for this view. */
function screenVec(v: View, wx: number, wy: number): [number, number] {
  const a = v.angleToScreen(Math.atan2(wy, wx));
  const m = Math.hypot(wx, wy);
  return [Math.cos(a) * m, Math.sin(a) * m];
}

/**
 * Outline of the visible part of a spherical cap (axis `a` in world frame,
 * angular radius acos(cosA)) as seen from above, on a ball drawn at (sx, sy)
 * with radius r. Returns false if none of it is visible.
 */
function capPath(ctx: CanvasRenderingContext2D, v: View, sx: number, sy: number, r: number, a: [number, number, number], cosA: number): boolean {
  const sinA = Math.sqrt(1 - cosA * cosA);
  // orthonormal basis (u, w) perpendicular to a
  const t: [number, number, number] = Math.abs(a[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  let u: [number, number, number] = [a[1] * t[2] - a[2] * t[1], a[2] * t[0] - a[0] * t[2], a[0] * t[1] - a[1] * t[0]];
  const ul = Math.hypot(...u);
  u = [u[0] / ul, u[1] / ul, u[2] / ul];
  const w: [number, number, number] = [a[1] * u[2] - a[2] * u[1], a[2] * u[0] - a[0] * u[2], a[0] * u[1] - a[1] * u[0]];
  const N = 48;
  const pts: [number, number, number][] = [];
  for (let k = 0; k < N; k++) {
    const th = (2 * Math.PI * k) / N;
    const c = Math.cos(th) * sinA;
    const s2 = Math.sin(th) * sinA;
    pts.push([a[0] * cosA + u[0] * c + w[0] * s2, a[1] * cosA + u[1] * c + w[1] * s2, a[2] * cosA + u[2] * c + w[2] * s2]);
  }
  const vis = pts.map((p) => p[2] >= 0);
  const nVis = vis.filter(Boolean).length;
  if (nVis === 0) {
    // whole rim hidden: either the cap covers the top of the ball or none of it shows
    if (a[2] <= 0) return false;
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
    return true;
  }
  const P = (p: [number, number, number]) => {
    const [ox, oy] = screenVec(v, p[0] * r, p[1] * r);
    return [sx + ox, sy + oy] as const;
  };
  ctx.beginPath();
  if (nVis === N) {
    pts.forEach((p, i) => (i ? ctx.lineTo(...P(p)) : ctx.moveTo(...P(p))));
    ctx.closePath();
    return true;
  }
  // contiguous visible run, then back along the limb on the cap's side
  let start = 0;
  while (!(vis[start] && !vis[(start - 1 + N) % N])) start++;
  const run: [number, number, number][] = [];
  for (let k = 0; k < N && vis[(start + k) % N]; k++) run.push(pts[(start + k) % N]);
  run.forEach((p, i) => (i ? ctx.lineTo(...P(p)) : ctx.moveTo(...P(p))));
  const first = run[0];
  const last = run[run.length - 1];
  const sa = (p: [number, number, number]) => Math.atan2(screenVec(v, p[0], p[1])[1], screenVec(v, p[0], p[1])[0]);
  const a0 = sa(last);
  const a1 = sa(first);
  const mid = (Math.atan2(screenVec(v, a[0], a[1])[1], screenVec(v, a[0], a[1])[0]));
  // pick the limb direction whose midpoint lies toward the cap axis
  const ccwSpan = (((a1 - a0) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const ccwMid = a0 + ccwSpan / 2;
  const useCcw = Math.cos(ccwMid - mid) >= Math.cos(ccwMid + Math.PI - mid);
  ctx.arc(sx, sy, r, a0, a1, !useCcw);
  ctx.closePath();
  return true;
}

/** Number disk and stripe of an object ball for orientation q. */
function drawObjectMarks(ctx: CanvasRenderingContext2D, v: View, sx: number, sy: number, r: number, id: number, q: Quat) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(sx, sy, r, 0, Math.PI * 2);
  ctx.clip();
  if (isStripe(id)) {
    // stripe: white caps around body +-z
    ctx.fillStyle = '#f8f6ee';
    const az = qrot(q, [0, 0, 1]);
    for (const sgn of [1, -1]) if (capPath(ctx, v, sx, sy, r, [az[0] * sgn, az[1] * sgn, az[2] * sgn], 0.55)) ctx.fill();
  }
  // number disk around body +x
  const n = qrot(q, [1, 0, 0]);
  ctx.fillStyle = '#fff';
  if (capPath(ctx, v, sx, sy, r, n, Math.cos(Math.PI / 6))) ctx.fill();
  if (n[2] > 0.35 && r > 6) {
    const [ox, oy] = screenVec(v, n[0] * r * Math.sqrt(0.75), n[1] * r * Math.sqrt(0.75));
    const phi = Math.atan2(oy, ox);
    ctx.translate(sx + ox, sy + oy);
    ctx.rotate(phi);
    ctx.scale(n[2], 1);
    ctx.rotate(-phi);
    ctx.fillStyle = '#111';
    ctx.font = `bold ${Math.max(7, r * 0.62)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label(id), 0, r * 0.04);
  }
  ctx.restore();
}

export function drawBall(ctx: CanvasRenderingContext2D, v: View, id: number, x: number, y: number, R: number, alpha = 1, look: BallLook = {}) {
  const ring = look.ring;
  const [gx, gy] = v.toScreen(x, y);
  const lift = Math.max(0, look.lift ?? 0);
  // a ball in the air looks bigger and floats up-left of its shadow
  const r = R * v.scale * (1 + lift * 5);
  const sx = gx - lift * v.scale * 0.5;
  const sy = gy - lift * v.scale * 0.7;
  ctx.save();
  ctx.globalAlpha = alpha;
  if (alpha === 1) {
    ctx.fillStyle = `rgba(0,0,0,${lift > 0 ? 0.25 : 0.35})`;
    ctx.beginPath();
    ctx.arc(gx + R * v.scale * 0.12, gy + R * v.scale * 0.15, R * v.scale, 0, Math.PI * 2);
    ctx.fill();
  }
  const col = ballColor(id);
  ctx.beginPath();
  ctx.arc(sx, sy, r, 0, Math.PI * 2);
  if (id > 0 && look.orient) {
    ctx.fillStyle = col;
    ctx.fill();
    drawObjectMarks(ctx, v, sx, sy, r, id, look.orient);
  } else if (isStripe(id)) {
    ctx.fillStyle = '#f8f6ee';
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.fillStyle = col;
    ctx.fillRect(sx - r, sy - r * 0.55, 2 * r, r * 1.1);
    ctx.restore();
  } else {
    ctx.fillStyle = col;
    ctx.fill();
  }
  if (id > 0 && r > 6 && !look.orient) {
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(sx, sy, r * 0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#111';
    ctx.font = `bold ${Math.max(7, r * 0.62)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label(id), sx, sy + r * 0.04);
  }
  if (id === 0) drawCueMarks(ctx, v, sx, sy, r, look.cueStyle ?? 'dots', look.orient ?? DEFAULT_CUE_ORIENT);
  // highlight
  const hg = ctx.createRadialGradient(sx - r * 0.35, sy - r * 0.4, r * 0.05, sx - r * 0.2, sy - r * 0.2, r * 1.1);
  hg.addColorStop(0, 'rgba(255,255,255,0.55)');
  hg.addColorStop(0.35, 'rgba(255,255,255,0.0)');
  hg.addColorStop(1, 'rgba(0,0,0,0.25)');
  ctx.fillStyle = hg;
  ctx.beginPath();
  ctx.arc(sx, sy, r, 0, Math.PI * 2);
  ctx.fill();
  if (ring) {
    ctx.strokeStyle = ring;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(sx, sy, r + 3, 0, Math.PI * 2);
    ctx.stroke();
  }
  if (look.locked) {
    ctx.strokeStyle = '#ffb300';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.arc(sx, sy, r + (ring ? 6 : 3), 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    // tiny padlock
    const s2 = Math.max(4, r * 0.35);
    const lx = sx + r * 0.85;
    const ly = sy - r * 0.85;
    ctx.fillStyle = '#ffb300';
    ctx.fillRect(lx - s2 / 2, ly - s2 * 0.1, s2, s2 * 0.8);
    ctx.beginPath();
    ctx.arc(lx, ly - s2 * 0.1, s2 * 0.32, Math.PI, 0);
    ctx.stroke();
  }
  ctx.restore();
}

/** A tilted resting orientation, so the markings read as a sphere. */
export const DEFAULT_CUE_ORIENT: Quat = [0.9, 0.3, 0.3, 0.1].map((c, _, a) => c / Math.hypot(...a)) as Quat;
const RED = '#d32f2f';

/**
 * Body-fixed cue-ball markings, projected orthographically onto the table
 * (we look down the world z axis; only the upper hemisphere is visible).
 */
function drawCueMarks(ctx: CanvasRenderingContext2D, v: View, sx: number, sy: number, r: number, style: CueStyle, q: Quat) {
  if (style === 'white') return;
  // world (x, y) offsets -> screen offsets via the view's angle mapping
  const toScreenVec = (wx: number, wy: number): [number, number] => {
    const a = v.angleToScreen(Math.atan2(wy, wx));
    const m = Math.hypot(wx, wy);
    return [Math.cos(a) * m, Math.sin(a) * m];
  };
  ctx.save();
  ctx.beginPath();
  ctx.arc(sx, sy, r, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = RED;
  if (style === 'dots') {
    const axes: [number, number, number][] = [
      [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
    ];
    const dr = r * 0.2;
    for (const b of axes) {
      const p = qrot(q, b);
      if (p[2] <= -0.05) continue;
      const [ox, oy] = toScreenVec(p[0] * r, p[1] * r);
      const rad = Math.atan2(oy, ox);
      ctx.beginPath();
      ctx.ellipse(sx + ox, sy + oy, Math.max(0.5, dr * Math.max(0, p[2])), dr, rad, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // red hemisphere around body +z (pole n)
    const n = qrot(q, [0, 0, 1]);
    const nxy = Math.hypot(n[0], n[1]);
    if (nxy < 1e-6) {
      if (n[2] > 0) ctx.fillRect(sx - r, sy - r, 2 * r, 2 * r);
    } else {
      const [ox, oy] = toScreenVec(n[0], n[1]);
      const phi = Math.atan2(oy, ox);
      ctx.beginPath();
      ctx.arc(sx, sy, r, phi - Math.PI / 2, phi + Math.PI / 2);
      // back along the projected great circle (ellipse, minor axis along phi)
      const a = r * Math.abs(n[2]);
      if (n[2] >= 0) ctx.ellipse(sx, sy, Math.max(a, 0.01), r, phi, Math.PI / 2, (3 * Math.PI) / 2);
      else ctx.ellipse(sx, sy, Math.max(a, 0.01), r, phi, Math.PI / 2, -Math.PI / 2, true);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();
}

/** Spin arrows on the cue ball: straight = top/back spin, curved = side spin. */
function drawSpin(ctx: CanvasRenderingContext2D, v: View, x: number, y: number, R: number, w: [number, number, number], dir: [number, number]) {
  const [sx, sy] = v.toScreen(x, y);
  const r = R * v.scale;
  const dl = Math.hypot(dir[0], dir[1]) || 1;
  const dx = dir[0] / dl;
  const dy = dir[1] / dl;
  const top = (-w[0] * dy + w[1] * dx) * R; // surface speed of top/back spin (m/s)
  const side = w[2] * R;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(2, r * 0.18);
  if (Math.abs(top) > 0.02) {
    const len = Math.min(3.2, 0.9 + Math.abs(top) * 0.9) * r;
    const a = v.angleToScreen(Math.atan2(dy, dx)) + (top < 0 ? Math.PI : 0);
    const ex = sx + Math.cos(a) * (r + len);
    const ey = sy + Math.sin(a) * (r + len);
    ctx.strokeStyle = ctx.fillStyle = top > 0 ? '#66bb6a' : '#ffa726';
    ctx.beginPath();
    ctx.moveTo(sx + Math.cos(a) * r * 1.1, sy + Math.sin(a) * r * 1.1);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    arrowHead(ctx, ex, ey, a, r * 0.55);
  }
  if (Math.abs(side) > 0.02) {
    const sweep = Math.min(Math.PI * 1.4, 0.5 + Math.abs(side) * 1.2);
    const base = v.angleToScreen(Math.atan2(dy, dx)) + Math.PI; // start behind the ball
    const ccw = side > 0; // world CCW looks CCW on screen in this view
    const end = ccw ? base - sweep : base + sweep;
    const rr = r * 1.55;
    ctx.strokeStyle = ctx.fillStyle = '#4fc3f7';
    ctx.beginPath();
    ctx.arc(sx, sy, rr, base, end, ccw);
    ctx.stroke();
    const ex = sx + Math.cos(end) * rr;
    const ey = sy + Math.sin(end) * rr;
    arrowHead(ctx, ex, ey, end + (ccw ? -Math.PI / 2 : Math.PI / 2), r * 0.55);
  }
  ctx.restore();
}

function arrowHead(ctx: CanvasRenderingContext2D, x: number, y: number, a: number, s: number) {
  ctx.beginPath();
  ctx.moveTo(x + Math.cos(a) * s * 0.6, y + Math.sin(a) * s * 0.6);
  ctx.lineTo(x + Math.cos(a + 2.5) * s, y + Math.sin(a + 2.5) * s);
  ctx.lineTo(x + Math.cos(a - 2.5) * s, y + Math.sin(a - 2.5) * s);
  ctx.closePath();
  ctx.fill();
}

function drawGhost(ctx: CanvasRenderingContext2D, v: View, x: number, y: number, R: number, color: string) {
  const [sx, sy] = v.toScreen(x, y);
  ctx.save();
  ctx.setLineDash([4, 3]);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(sx, sy, R * v.scale, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawCue(ctx: CanvasRenderingContext2D, v: View, x: number, y: number, shot: Shot, R: number, blocked = false) {
  const a = (shot.aimDeg * Math.PI) / 180;
  const back = R + 0.02 + Math.min(0.12, shot.speed * 0.012);
  const len = 1.3;
  const p0 = v.toScreen(x - Math.cos(a) * back, y - Math.sin(a) * back);
  const p1 = v.toScreen(x - Math.cos(a) * (back + len), y - Math.sin(a) * (back + len));
  // offset sideways for english, visually
  const off = shot.tipX * R * v.scale;
  const sa = v.angleToScreen(a) + Math.PI / 2;
  const dx = Math.cos(sa) * off;
  const dy = Math.sin(sa) * off;
  ctx.save();
  ctx.lineCap = 'round';
  const g = ctx.createLinearGradient(p0[0], p0[1], p1[0], p1[1]);
  g.addColorStop(0, '#f1e4c8');
  g.addColorStop(0.02, '#4aa3df');
  g.addColorStop(0.03, '#f1e4c8');
  g.addColorStop(0.6, '#d8b98a');
  g.addColorStop(0.62, '#222');
  g.addColorStop(1, '#3b2414');
  ctx.strokeStyle = blocked ? 'rgba(229,57,53,0.9)' : g;
  ctx.lineWidth = Math.max(3, 0.013 * v.scale);
  ctx.beginPath();
  ctx.moveTo(p0[0] + dx, p0[1] + dy);
  ctx.lineTo(p1[0] + dx, p1[1] + dy);
  ctx.stroke();
  ctx.restore();
}

export function drawScene(
  ctx: CanvasRenderingContext2D,
  v: View,
  balls: BallPlacement[],
  R: number,
  o: Overlay,
) {
  drawTable(ctx, v, o.grid, o.cloth);
  const pred = o.prediction;
  const cueLook = (extra: BallLook = {}): BallLook => ({ cueStyle: o.cueStyle, orient: o.cueOrient, ...extra });

  if (pred && o.animT == null) {
    const first = pred.events.find((e) => e.type === 'ball' && (e.a === 0 || e.b === 0));
    const only = !!o.firstContactOnly;
    for (const [id, all] of pred.paths) {
      if (only && id !== 0) continue;
      const segs = only && first ? clipSegs(all, first.t) : all;
      if (segs.length === 0) continue;
      ctx.save();
      ctx.lineWidth = id === 0 ? 2 : 2.5;
      ctx.strokeStyle = id === 0 ? 'rgba(255,255,255,0.9)' : ballColor(id);
      if (id === 8) ctx.strokeStyle = '#9aa0a6';
      strokeSegs(ctx, v, segs, id === 0 ? [7, 4] : []);
      ctx.restore();
    }
    if (first && first.type === 'ball') {
      const [gx, gy] = first.a === 0 ? [first.ax, first.ay] : [first.bx, first.by];
      drawGhost(ctx, v, gx, gy, R, 'rgba(255,255,255,0.85)');
    }
    for (const f of only ? [] : pred.final) {
      const s0 = pred.start.find((b) => b.id === f.id)!;
      if (f.state === 'pocketed' || (Math.abs(f.x - s0.x) < 1e-6 && Math.abs(f.y - s0.y) < 1e-6)) continue;
      drawBall(ctx, v, f.id, f.x, f.y, R, 0.45, f.id === 0 ? { cueStyle: 'white' } : {});
    }
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    for (const e of pred.events) if (e.type === 'cushion' && (!only || !first || e.t < first.t)) dot(ctx, v, e.x, e.y, 2.5);
  }

  if (pred && o.animT != null) {
    for (const [id, segs] of pred.paths) {
      if (segs.length === 0) continue;
      const done = clipSegs(segs, o.animT);
      ctx.save();
      ctx.globalAlpha = 0.5;
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = id === 0 ? '#fff' : ballColor(id);
      strokeSegs(ctx, v, done);
      ctx.restore();
    }
    for (const b of pred.start) {
      const p = positionAt(pred, b.id, o.animT);
      if (p.pocketed) continue;
      drawBall(ctx, v, b.id, p.x, p.y, R, 1, { ...(b.id === 0 ? cueLook() : { orient: o.orientOf?.(b.id) }), lift: p.z });
      if (b.id === 0 && o.spin) drawSpin(ctx, v, p.x, p.y, R, o.spin.w, o.spin.dir);
    }
  } else {
    for (const b of balls)
      drawBall(ctx, v, b.id, b.x, b.y, R, 1, {
        ...(b.id === 0 ? cueLook() : { orient: o.orientOf?.(b.id) }),
        ring: o.selected === b.id ? '#ffd54a' : undefined,
        locked: b.locked,
      });
    const cue = balls.find((b) => b.id === 0);
    if (cue && o.showCue) drawCue(ctx, v, cue.x, cue.y, o.showCue, R, o.cueBlocked);
    if (cue && o.spin) drawSpin(ctx, v, cue.x, cue.y, R, o.spin.w, o.spin.dir);
  }

  if (o.potLine) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255,213,74,0.55)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([2, 4]);
    ctx.beginPath();
    ctx.moveTo(...v.toScreen(o.potLine.x0, o.potLine.y0));
    ctx.lineTo(...v.toScreen(o.potLine.x1, o.potLine.y1));
    ctx.stroke();
    ctx.restore();
  }
  if (o.target) {
    const [sx, sy] = v.toScreen(o.target.x, o.target.y);
    ctx.save();
    ctx.strokeStyle = '#ffd54a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(sx, sy, R * v.scale + 5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
  for (const m of o.pocketMarks ?? []) {
    const [sx, sy] = v.toScreen(m.x, m.y);
    const rr = Math.max(10, 0.06 * v.scale);
    ctx.save();
    ctx.strokeStyle = m.color;
    ctx.fillStyle = m.color.replace(/rgb\((.*)\)/, 'rgba($1,0.18)');
    ctx.lineWidth = m.chosen ? 3.5 : 2;
    ctx.beginPath();
    ctx.arc(sx, sy, rr, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  if (o.caption) {
    ctx.save();
    ctx.font = `600 ${Math.max(11, v.scale * 0.03)}px system-ui, sans-serif`;
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.textBaseline = 'top';
    ctx.fillText(o.caption, 10, 8);
    ctx.restore();
  }
}

/**
 * Cue-tip picker: the playable part of the cue-ball face, zoomed so its edge is
 * the miscue limit (TIP_VIEW). Rings mark the presets' 1/2/3-tip distances.
 */
/** Page background, shared by the table canvas and exports. */
export const APP_BG = '#0b0f14';
export const ACCENT = '#ffc940';

/** A shaded cue ball (2.5D): body, terminator, specular highlight. */
export function drawCueBall3D(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, shadow = true) {
  if (shadow) {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = r * 0.18;
    ctx.shadowOffsetY = r * 0.06;
    ctx.fillStyle = '#d8d3c4';
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  const g = ctx.createRadialGradient(cx - r * 0.38, cy - r * 0.42, r * 0.05, cx - r * 0.1, cy - r * 0.1, r * 1.25);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.35, '#f6f3ea');
  g.addColorStop(0.75, '#d9d3c3');
  g.addColorStop(1, '#a8a191');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  // bounce light on the lower rim
  const rim = ctx.createLinearGradient(cx, cy + r * 0.4, cx, cy + r);
  rim.addColorStop(0, 'rgba(255,255,255,0)');
  rim.addColorStop(1, 'rgba(255,255,255,0.18)');
  ctx.fillStyle = rim;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.98, 0, Math.PI * 2);
  ctx.fill();
  // specular highlight
  const h = ctx.createRadialGradient(cx - r * 0.4, cy - r * 0.45, 0, cx - r * 0.4, cy - r * 0.45, r * 0.32);
  h.addColorStop(0, 'rgba(255,255,255,0.95)');
  h.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = h;
  ctx.beginPath();
  ctx.arc(cx - r * 0.4, cy - r * 0.45, r * 0.32, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * Tip picker: the cue ball seen down the cue, with engraved rings, the miscue
 * rim, preset dimples and the chalked tip at the contact point. The ball radius
 * is size * 0.46 (pointer maths in the HUD depends on it).
 */
export function drawTipPicker(
  ctx: CanvasRenderingContext2D,
  size: number,
  tipX: number,
  tipY: number,
  elevDeg = 0,
  opts: { clear?: boolean; presets?: boolean } = {},
) {
  const c = size / 2;
  const r = size * 0.46;
  const k = r / TIP_VIEW; // pixels per unit of tip offset
  if (opts.clear !== false) ctx.clearRect(0, 0, size, size);
  drawCueBall3D(ctx, c, c, r);
  ctx.save();
  ctx.beginPath();
  ctx.arc(c, c, r, 0, Math.PI * 2);
  ctx.clip();
  // miscue rim 0.5 .. 0.6 R: a soft red glow toward the edge
  const m = ctx.createRadialGradient(c, c, 0.5 * k, c, c, r);
  m.addColorStop(0, 'rgba(239,68,68,0)');
  m.addColorStop(1, 'rgba(239,68,68,0.42)');
  ctx.fillStyle = m;
  ctx.fillRect(0, 0, size, size);
  // elevated cue: no draw, the lower half fades out
  if (elevDeg > 0) {
    const f = ctx.createLinearGradient(0, c, 0, c + r);
    f.addColorStop(0, 'rgba(20,24,30,0.25)');
    f.addColorStop(1, 'rgba(20,24,30,0.6)');
    ctx.fillStyle = f;
    ctx.fillRect(0, c, size, r);
  }
  // engraved rings and cross: a dark line with a light edge under it
  const lw = Math.max(1, size * 0.006);
  const groove = (draw: () => void) => {
    ctx.lineWidth = lw;
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.save();
    ctx.translate(0, lw);
    ctx.beginPath();
    draw();
    ctx.stroke();
    ctx.restore();
    ctx.strokeStyle = 'rgba(60,50,30,0.2)';
    ctx.beginPath();
    draw();
    ctx.stroke();
  };
  for (const ring of TIP_RINGS) groove(() => ctx.arc(c, c, ring * k, 0, Math.PI * 2));
  groove(() => {
    ctx.moveTo(c - r, c);
    ctx.lineTo(c + r, c);
    ctx.moveTo(c, c - r);
    ctx.lineTo(c, c + r);
  });
  // presets: small dimples
  if (opts.presets !== false) {
    const dr = Math.max(1.5, size * 0.02);
    for (const [px, py] of TIP_PRESETS) {
      if (elevDeg > 0 && py < 0) continue;
      const x = c + px * k;
      const y = c - py * k;
      ctx.fillStyle = 'rgba(70,60,40,0.28)';
      ctx.beginPath();
      ctx.arc(x, y, dr, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.7)';
      ctx.lineWidth = Math.max(0.75, dr * 0.35);
      ctx.beginPath();
      ctx.arc(x, y, dr, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.stroke();
    }
  }
  ctx.restore();
  // the chalked tip, seen head-on, with an accent glow
  const tx = c + tipX * k;
  const ty = c - tipY * k;
  const tr = Math.max(5, size * 0.065);
  const glow = ctx.createRadialGradient(tx, ty, tr * 0.8, tx, ty, tr * 2.1);
  glow.addColorStop(0, 'rgba(255,201,64,0.55)');
  glow.addColorStop(1, 'rgba(255,201,64,0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(tx, ty, tr * 2.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = tr * 0.6;
  ctx.shadowOffsetY = tr * 0.2;
  const tg = ctx.createRadialGradient(tx - tr * 0.3, ty - tr * 0.35, tr * 0.1, tx, ty, tr);
  tg.addColorStop(0, '#7cc0ff');
  tg.addColorStop(0.6, '#2f7fe0');
  tg.addColorStop(1, '#1550a8');
  ctx.fillStyle = tg;
  ctx.beginPath();
  ctx.arc(tx, ty, tr, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = Math.max(1.5, tr * 0.22);
  ctx.beginPath();
  ctx.arc(tx, ty, tr, 0, Math.PI * 2);
  ctx.stroke();
}

/**
 * Elevation gauge, side view: felt, the cue ball, a tapered cue pivoting on it
 * and a dial with the angle swept in the accent colour. (ox, oy) is the ball
 * centre and L the dial radius, in canvas pixels; u is one CSS pixel.
 */
export function drawElevation(
  ctx: CanvasRenderingContext2D,
  box: { x: number; y: number; w: number; h: number },
  elevDeg: number,
  ox: number,
  oy: number,
  L: number,
  u: number,
  labels = true,
) {
  const br = 7 * u;
  const th = (elevDeg * Math.PI) / 180;
  const floor = oy + br;
  // felt with a cushion-nose edge
  const felt = ctx.createLinearGradient(0, floor, 0, box.y + box.h);
  felt.addColorStop(0, '#22a06b');
  felt.addColorStop(1, '#13603f');
  ctx.fillStyle = felt;
  ctx.fillRect(box.x, floor, box.w, box.y + box.h - floor);
  ctx.fillStyle = 'rgba(140,240,190,0.55)';
  ctx.fillRect(box.x, floor, box.w, Math.max(1, u));
  // dial track, ticks and the accent sweep
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(255,255,255,0.09)';
  ctx.lineWidth = 4 * u;
  ctx.beginPath();
  ctx.arc(ox, oy, L, Math.PI, Math.PI * 1.5);
  ctx.stroke();
  if (elevDeg > 0) {
    ctx.strokeStyle = ACCENT;
    ctx.shadowColor = 'rgba(255,201,64,0.6)';
    ctx.shadowBlur = 6 * u;
    ctx.beginPath();
    ctx.arc(ox, oy, L, Math.PI, Math.PI + th);
    ctx.stroke();
    ctx.shadowBlur = 0;
  }
  ctx.lineCap = 'butt';
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.lineWidth = Math.max(1, u);
  ctx.fillStyle = 'rgba(230,237,243,0.5)';
  ctx.font = `600 ${8.5 * u}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let deg = 0; deg <= 90; deg += 15) {
    const a = (deg * Math.PI) / 180;
    const r0 = L - 7 * u;
    const r1 = L - (deg % 30 === 0 ? 11 * u : 9 * u);
    ctx.beginPath();
    ctx.moveTo(ox - Math.cos(a) * r0, oy - Math.sin(a) * r0);
    ctx.lineTo(ox - Math.cos(a) * r1, oy - Math.sin(a) * r1);
    ctx.stroke();
    if (labels && (deg === 30 || deg === 60)) ctx.fillText(String(deg), ox - Math.cos(a) * (L - 19 * u), oy - Math.sin(a) * (L - 19 * u));
  }
  // the cue's shadow on the felt
  const reach = L * 0.95;
  ctx.save();
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 3 * u;
  ctx.shadowColor = 'rgba(0,0,0,0.6)';
  ctx.shadowBlur = 4 * u;
  ctx.beginPath();
  ctx.moveTo(ox - br - 2 * u, floor + 1.5 * u);
  ctx.lineTo(ox - Math.cos(th) * reach - Math.sin(th) * 6 * u, floor + 1.5 * u);
  ctx.stroke();
  ctx.restore();
  drawCueBall3D(ctx, ox, oy, br);
  // tapered cue: chalked tip, white ferrule, maple shaft darkening to the butt
  const dx = -Math.cos(th);
  const dy = -Math.sin(th);
  const nx = -dy;
  const ny = dx;
  const p0 = br + 2 * u; // tip end
  const p1 = reach; // butt end
  const w0 = 1.7 * u;
  const w1 = 3.4 * u;
  const at = (d: number, w: number, side: number) => [ox + dx * d + nx * w * side, oy + dy * d + ny * w * side];
  const shaft = ctx.createLinearGradient(ox + dx * p0, oy + dy * p0, ox + dx * p1, oy + dy * p1);
  shaft.addColorStop(0, '#f1dfb6');
  shaft.addColorStop(0.55, '#d9b77a');
  shaft.addColorStop(0.62, '#3a2416');
  shaft.addColorStop(1, '#1f140c');
  ctx.fillStyle = shaft;
  ctx.beginPath();
  ctx.moveTo(...(at(p0, w0, 1) as [number, number]));
  ctx.lineTo(...(at(p1, w1, 1) as [number, number]));
  ctx.lineTo(...(at(p1, w1, -1) as [number, number]));
  ctx.lineTo(...(at(p0, w0, -1) as [number, number]));
  ctx.closePath();
  ctx.fill();
  // sheen along the upper edge
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = Math.max(0.75, 0.6 * u);
  ctx.beginPath();
  ctx.moveTo(...(at(p0 + 6 * u, w0 * 0.5, 1) as [number, number]));
  ctx.lineTo(...(at(p1 * 0.55, w1 * 0.45, 1) as [number, number]));
  ctx.stroke();
  const band = (d0: number, d1: number, color: string) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(...(at(d0, w0 * 1.02, 1) as [number, number]));
    ctx.lineTo(...(at(d1, w0 * 1.05, 1) as [number, number]));
    ctx.lineTo(...(at(d1, w0 * 1.05, -1) as [number, number]));
    ctx.lineTo(...(at(d0, w0 * 1.02, -1) as [number, number]));
    ctx.closePath();
    ctx.fill();
  };
  band(p0, p0 + 2.5 * u, '#3d8bfd');
  band(p0 + 2.5 * u, p0 + 7 * u, '#f4f1ea');
}

