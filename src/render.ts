import type { Shot } from './physics/collisions';
import { qrot, type Quat } from './physics/orientation';
import { positionAt, type PathSegment, type SimResult } from './physics/simulate';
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
export const ballColor = (id: number) => BALL_COLORS[id > 8 ? id - 8 : id];

/** Border (rail + wood) around the nose rectangle, in metres. */
export const FRAME = 0.13;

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
  ) {
    this.fit(width, height);
  }

  fit(width: number, height: number, allowRotate = true) {
    this.width = width;
    this.height = height;
    const L = this.table.L + 2 * FRAME;
    const W = this.table.W + 2 * FRAME;
    this.rotated = allowRotate && height > width * 1.15;
    const [sw, sh] = this.rotated ? [W, L] : [L, W];
    this.scale = Math.min(width / sw, height / sh);
    this.ox = (width - sw * this.scale) / 2 + FRAME * this.scale;
    this.oy = (height - sh * this.scale) / 2 + FRAME * this.scale;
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
  selected?: number | null;
  aimTarget?: { x: number; y: number } | null;
  caption?: string;
  grid?: boolean;
  cueStyle?: CueStyle;
  /** cue-ball orientation (body -> world) for its markings */
  cueOrient?: Quat;
  /** cue-ball spin arrows: angular velocity (world) and travel direction */
  spin?: { w: [number, number, number]; dir: [number, number] } | null;
  /** cue-ball-face badge showing the tip contact point */
  tipBadge?: { tipX: number; tipY: number } | null;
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

export function drawTable(ctx: CanvasRenderingContext2D, v: View, grid = false) {
  const t = v.table;
  const s = v.scale;
  ctx.save();
  ctx.fillStyle = '#0d1117';
  ctx.fillRect(0, 0, v.width, v.height);

  const rect = (x0: number, y0: number, x1: number, y1: number, fill: string, r = 0) => {
    const [ax, ay] = v.toScreen(x0, y0);
    const [bx, by] = v.toScreen(x1, y1);
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.roundRect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay), r);
    ctx.fill();
  };
  // wood
  rect(-FRAME, -FRAME, t.L + FRAME, t.W + FRAME, '#5a3518', 0.05 * s);
  rect(-FRAME + 0.015, -FRAME + 0.015, t.L + FRAME - 0.015, t.W + FRAME - 0.015, '#6e4321', 0.04 * s);
  // cushions
  rect(-0.05, -0.05, t.L + 0.05, t.W + 0.05, '#0f5e3c');
  // felt
  const [fx0, fy0] = v.toScreen(0, 0);
  const [fx1, fy1] = v.toScreen(t.L, t.W);
  const grd = ctx.createRadialGradient((fx0 + fx1) / 2, (fy0 + fy1) / 2, 10, (fx0 + fx1) / 2, (fy0 + fy1) / 2, Math.max(Math.abs(fx1 - fx0), Math.abs(fy1 - fy0)) * 0.7);
  grd.addColorStop(0, '#1a8a57');
  grd.addColorStop(1, '#137248');
  rect(0, 0, t.L, t.W, grd as unknown as string);

  // pockets: channel between jaws + hole
  for (const p of t.pockets) {
    ctx.fillStyle = '#060606';
    ctx.beginPath();
    const pts = [p.mouth[0], p.jawEnds[0], p.jawEnds[1], p.mouth[1]];
    pts.forEach((q, i) => {
      const [x, y] = v.toScreen(q.x, q.y);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.fill();
    const isCorner = p.id.endsWith('L') || p.id.endsWith('R');
    const off = isCorner ? 0.02 : 0.035;
    const cx = p.center.x + Math.sign(p.center.x - t.L / 2) * (isCorner ? off : 0);
    const cy = p.center.y + Math.sign(p.center.y - t.W / 2) * (isCorner ? off : off - 0.03);
    const [hx, hy] = v.toScreen(cx, cy);
    ctx.beginPath();
    ctx.arc(hx, hy, (isCorner ? 0.062 : 0.058) * s, 0, Math.PI * 2);
    ctx.fill();
  }
  // diamonds
  ctx.fillStyle = '#e9dcc0';
  const dm = FRAME * 0.55;
  for (let i = 1; i < 8; i++) {
    if (i === 4) continue;
    for (const y of [-dm, t.W + dm]) dot(ctx, v, (t.L * i) / 8, y, 0.008 * s);
  }
  for (let i = 1; i < 4; i++) for (const x of [-dm, t.L + dm]) dot(ctx, v, x, (t.W * i) / 4, 0.008 * s);
  if (grid) {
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
  // head string & foot spot (faint)
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(...v.toScreen(t.L / 4, 0));
  ctx.lineTo(...v.toScreen(t.L / 4, t.W));
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.25)';
  dot(ctx, v, (t.L * 3) / 4, t.W / 2, 0.004 * s);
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
}

export function drawBall(ctx: CanvasRenderingContext2D, v: View, id: number, x: number, y: number, R: number, alpha = 1, look: BallLook = {}) {
  const ring = look.ring;
  const [sx, sy] = v.toScreen(x, y);
  const r = R * v.scale;
  ctx.save();
  ctx.globalAlpha = alpha;
  if (alpha === 1) {
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath();
    ctx.arc(sx + r * 0.12, sy + r * 0.15, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const col = ballColor(id);
  ctx.beginPath();
  ctx.arc(sx, sy, r, 0, Math.PI * 2);
  if (id > 8) {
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
  if (id > 0 && r > 6) {
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(sx, sy, r * 0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#111';
    ctx.font = `bold ${Math.max(7, r * 0.62)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(id), sx, sy + r * 0.04);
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

/** Small cue-ball face next to the cue ball, showing where the tip strikes. */
function drawTipBadge(ctx: CanvasRenderingContext2D, v: View, x: number, y: number, R: number, tipX: number, tipY: number) {
  const [sx, sy] = v.toScreen(x, y);
  const r = Math.max(9, R * v.scale * 0.9);
  const cx = sx + R * v.scale + r + 4;
  const cy = sy - R * v.scale - r - 2;
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.beginPath();
  ctx.arc(cx, cy, r + 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f8f6ee';
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.25)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(cx - r, cy);
  ctx.lineTo(cx + r, cy);
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx, cy + r);
  ctx.stroke();
  ctx.fillStyle = '#1565c0';
  ctx.beginPath();
  ctx.arc(cx + tipX * r, cy - tipY * r, Math.max(2.5, r * 0.2), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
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

function drawCue(ctx: CanvasRenderingContext2D, v: View, x: number, y: number, shot: Shot, R: number) {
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
  ctx.strokeStyle = g;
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
  drawTable(ctx, v, o.grid);
  const pred = o.prediction;
  const cueLook = (extra: BallLook = {}): BallLook => ({ cueStyle: o.cueStyle, orient: o.cueOrient, ...extra });

  if (pred && o.animT == null) {
    for (const [id, segs] of pred.paths) {
      if (segs.length === 0) continue;
      ctx.save();
      ctx.lineWidth = id === 0 ? 2 : 2.5;
      ctx.strokeStyle = id === 0 ? 'rgba(255,255,255,0.9)' : ballColor(id);
      if (id === 8) ctx.strokeStyle = '#9aa0a6';
      if (id === 0) ctx.setLineDash([7, 4]);
      strokePath(ctx, v, pathPoints(segs));
      ctx.restore();
    }
    const first = pred.events.find((e) => e.type === 'ball');
    if (first && first.type === 'ball') {
      const [gx, gy] = first.a === 0 ? [first.ax, first.ay] : [first.bx, first.by];
      drawGhost(ctx, v, gx, gy, R, 'rgba(255,255,255,0.85)');
    }
    for (const f of pred.final) {
      const s0 = pred.start.find((b) => b.id === f.id)!;
      if (f.state === 'pocketed' || (Math.abs(f.x - s0.x) < 1e-6 && Math.abs(f.y - s0.y) < 1e-6)) continue;
      drawBall(ctx, v, f.id, f.x, f.y, R, 0.45, f.id === 0 ? { cueStyle: 'white' } : {});
    }
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    for (const e of pred.events) if (e.type === 'cushion') dot(ctx, v, e.x, e.y, 2.5);
  }

  if (pred && o.animT != null) {
    for (const [id, segs] of pred.paths) {
      if (segs.length === 0) continue;
      const pts = pathPoints(segs.filter((s) => s.t0 <= o.animT!).map((s) => (s.t1 > o.animT! ? { ...s, t1: o.animT! } : s)));
      ctx.save();
      ctx.globalAlpha = 0.5;
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = id === 0 ? '#fff' : ballColor(id);
      strokePath(ctx, v, pts);
      ctx.restore();
    }
    for (const b of pred.start) {
      const p = positionAt(pred, b.id, o.animT);
      if (p.pocketed) continue;
      drawBall(ctx, v, b.id, p.x, p.y, R, 1, b.id === 0 ? cueLook() : {});
      if (b.id === 0 && o.spin) drawSpin(ctx, v, p.x, p.y, R, o.spin.w, o.spin.dir);
    }
  } else {
    for (const b of balls)
      drawBall(ctx, v, b.id, b.x, b.y, R, 1, {
        ...(b.id === 0 ? cueLook() : {}),
        ring: o.selected === b.id ? '#ffd54a' : undefined,
        locked: b.locked,
      });
    const cue = balls.find((b) => b.id === 0);
    if (cue && o.showCue) drawCue(ctx, v, cue.x, cue.y, o.showCue, R);
    if (cue && o.spin) drawSpin(ctx, v, cue.x, cue.y, R, o.spin.w, o.spin.dir);
    if (cue && o.tipBadge) drawTipBadge(ctx, v, cue.x, cue.y, R, o.tipBadge.tipX, o.tipBadge.tipY);
  }

  if (o.aimTarget) {
    ctx.save();
    ctx.strokeStyle = '#ffd54a';
    ctx.lineWidth = 1.5;
    const [sx, sy] = v.toScreen(o.aimTarget.x, o.aimTarget.y);
    ctx.beginPath();
    ctx.moveTo(sx - 6, sy);
    ctx.lineTo(sx + 6, sy);
    ctx.moveTo(sx, sy - 6);
    ctx.lineTo(sx, sy + 6);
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

/** Cue-ball face diagram for choosing the tip contact point. */
export function drawTipPicker(ctx: CanvasRenderingContext2D, size: number, tipX: number, tipY: number) {
  const c = size / 2;
  const r = size * 0.42;
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = '#f8f6ee';
  ctx.beginPath();
  ctx.arc(c, c, r, 0, Math.PI * 2);
  ctx.fill();
  // miscue zone beyond 0.5 R
  ctx.fillStyle = 'rgba(220,60,60,0.18)';
  ctx.beginPath();
  ctx.arc(c, c, r, 0, Math.PI * 2);
  ctx.arc(c, c, r * 0.5, 0, Math.PI * 2, true);
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.25)';
  ctx.lineWidth = 1;
  for (const k of [0.25, 0.5]) {
    ctx.beginPath();
    ctx.arc(c, c, r * k, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(c - r, c);
  ctx.lineTo(c + r, c);
  ctx.moveTo(c, c - r);
  ctx.lineTo(c, c + r);
  ctx.stroke();
  ctx.fillStyle = '#1565c0';
  ctx.beginPath();
  ctx.arc(c + tipX * r, c - tipY * r, Math.max(5, r * 0.1), 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2;
  ctx.stroke();
}
