/**
 * App controller: simulation, table canvas, pointer interaction and the
 * actions UI widgets call. UI modules subscribe to state topics via `on`.
 */
import { contactSummary, ghostBallAim, pocketTarget, solveAim } from './physics/analysis';
import { makeBall, type Ball } from './physics/ball';
import type { Shot } from './physics/collisions';
import { buildTrack, omegaAt, orientationAt } from './physics/orientation';
import { simulate } from './physics/simulate';
import { makeTable, POCKET_NAMES, TABLE_SPECS, type PocketId } from './physics/table';
import { generate, type GenMode, type GenSet } from './generator';
import { DEFAULT_CUE_ORIENT, drawScene, View, type Overlay } from './render';
import { DEFAULT_SHOT, toHash, toJSON, type BallPlacement, type Scenario } from './scenario';
import { diffFromDefault } from './physicsPresets';
import { emit, KEYS, saveJSON, st } from './state';

const R = () => st.params.R;
export const toBalls = (list: BallPlacement[]): Ball[] => list.map((b) => makeBall(b.id, b.x, b.y));

// ---------------- canvas ----------------
let canvas: HTMLCanvasElement;
let ctx: CanvasRenderingContext2D;
let view: View;
let dpr = 1;

export function attachCanvas(el: HTMLCanvasElement) {
  canvas = el;
  ctx = el.getContext('2d')!;
  view = new View(st.table, 800, 400);
  new ResizeObserver(resize).observe(el);
  bindPointer();
}

function resize() {
  const r = canvas.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return;
  dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(r.width * dpr);
  canvas.height = Math.round(r.height * dpr);
  view = new View(st.table, r.width, r.height);
  draw();
}

let drawQueued = false;
export function requestDraw() {
  if (drawQueued || !canvas) return;
  drawQueued = true;
  requestAnimationFrame(() => {
    drawQueued = false;
    draw();
  });
}

/** Cue-ball decorations for a moment of the shot (null = set-up). */
export function look(t: number | null): Partial<Overlay> {
  const s = st.settings;
  const o: Partial<Overlay> = { grid: s.grid, cueStyle: s.cueStyle, cueOrient: DEFAULT_CUE_ORIENT };
  const p = st.prediction;
  if (t != null && p && s.rotatingMarks) {
    if (!st.cueTrack) st.cueTrack = buildTrack(p, 0, R(), DEFAULT_CUE_ORIENT);
    o.cueOrient = orientationAt(st.cueTrack, t);
  }
  if (s.spinArrows && p) {
    if (t == null) {
      const a = (st.shot.aimDeg * Math.PI) / 180;
      o.spin = { w: [p.strike.spin.x, p.strike.spin.y, p.strike.spin.z], dir: [Math.cos(a), Math.sin(a)] };
    } else {
      const w = omegaAt(p, 0, t, R());
      o.spin = { w, dir: cueDirAt(t) };
    }
  }
  if (t == null && s.tipDot) o.tipBadge = { tipX: st.shot.tipX, tipY: st.shot.tipY };
  return o;
}

let lastDir: [number, number] = [1, 0];
function cueDirAt(t: number): [number, number] {
  const segs = st.prediction?.paths.get(0) ?? [];
  for (const s of segs)
    if (t >= s.t0 && t < s.t1) {
      const dt = t - s.t0;
      const vx = s.vx0 + s.ax * dt;
      const vy = s.vy0 + s.ay * dt;
      if (Math.hypot(vx, vy) > 1e-3) lastDir = [vx, vy];
      return lastDir;
    }
  return lastDir;
}

function draw() {
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (st.phase === 'setup') {
    const tgt = st.target != null && st.mode === 'aim' ? potTarget() : null;
    drawScene(ctx, view, st.balls, R(), {
      ...look(null),
      prediction: st.prediction,
      showCue: st.mode === 'aim' ? st.shot : null,
      selected: st.mode === 'edit' ? st.selected : null,
      aimTarget: tgt,
    });
  } else {
    drawScene(ctx, view, st.balls, R(), { ...look(st.animT), prediction: st.prediction, animT: st.animT });
  }
}

// ---------------- simulation ----------------
let simQueued = false;
export function requestSim() {
  if (simQueued) return;
  simQueued = true;
  requestAnimationFrame(() => {
    simQueued = false;
    runSim();
  });
}

function runSim() {
  if (st.phase !== 'setup') return;
  st.cueTrack = null;
  st.prediction = st.balls.some((b) => b.id === 0) ? simulate(st.table, toBalls(st.balls), 0, st.shot, st.params) : null;
  emit('sim');
  persist();
  requestDraw();
}

// ---------------- outcome text ----------------
const rps = (w: number) => (w / (2 * Math.PI)).toFixed(1);
export function outcomeHTML(): string {
  const p = st.prediction;
  if (!p) return st.balls.some((b) => b.id === 0) ? '' : 'Add a cue ball to start.';
  const a = (st.shot.aimDeg * Math.PI) / 180;
  const w = p.strike.spin;
  const top = -w.x * Math.sin(a) + w.y * Math.cos(a);
  const lines: string[] = [];
  lines.push(
    `Cue ball <b>${p.strike.ballSpeed.toFixed(2)} m/s</b> (${(p.strike.ballSpeed * 2.237).toFixed(1)} mph) · ${top >= 0 ? 'top' : 'back'}spin ${rps(Math.abs(top))} rps · side ${rps(Math.abs(w.z))} rps` +
      (Math.abs(p.strike.squirtDeg) > 0.005 ? ` · squirt ${Math.abs(p.strike.squirtDeg).toFixed(2)}°` : ''),
  );
  const c = contactSummary(p, 0);
  lines.push(
    c
      ? `Hits <b>${c.objectBall}</b> · cut ${c.cutDeg.toFixed(1)}° · throw <b>${Math.abs(c.throwDeg).toFixed(2)}°</b> · object ball ${c.objectSpeedOut.toFixed(2)} m/s`
      : 'No ball contacted',
  );
  const pots = p.events
    .map((e) =>
      e.type !== 'pocket'
        ? ''
        : e.ball === 0
          ? `<span class="bad">SCRATCH (${POCKET_NAMES[e.pocket]})</span>`
          : `<span class="good">${e.ball} → ${POCKET_NAMES[e.pocket]}</span>`,
    )
    .filter(Boolean)
    .join(', ');
  const rails = p.events.filter((e) => e.type === 'cushion' && e.ball === 0).length;
  lines.push(`${pots || 'nothing pocketed'} · cue ball rails ${rails} · ${p.duration.toFixed(1)} s${p.truncated ? ' · (truncated)' : ''}`);
  return lines.join('<br>');
}

// ---------------- shot ----------------
const normAim = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

export function setShot(patch: Partial<Shot>) {
  Object.assign(st.shot, patch);
  st.shot.aimDeg = normAim(st.shot.aimDeg);
  if (st.phase !== 'setup') backToSetup();
  emit('shot');
  requestSim();
}

export function aimAt(x: number, y: number) {
  const cue = st.balls.find((b) => b.id === 0);
  if (!cue || Math.hypot(x - cue.x, y - cue.y) < R()) return;
  setShot({ aimDeg: (Math.atan2(y - cue.y, x - cue.x) * 180) / Math.PI });
}

// ---------------- animation ----------------
let raf = 0;
export function shoot() {
  if (st.phase !== 'setup') backToSetup();
  if (!st.prediction) runSim();
  if (!st.prediction) return;
  st.phase = 'animating';
  st.animT = 0;
  emit('phase');
  let last = performance.now();
  const step = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    st.animT += dt * st.settings.playback;
    if (st.animT >= st.prediction!.duration) {
      st.animT = st.prediction!.duration;
      st.phase = 'done';
      emit('phase');
      draw();
      return;
    }
    draw();
    raf = requestAnimationFrame(step);
  };
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(step);
}

export function backToSetup() {
  cancelAnimationFrame(raf);
  if (st.phase !== 'setup') {
    st.phase = 'setup';
    emit('phase');
  }
  requestSim();
}

// ---------------- layout ----------------
export function setLayout(balls: BallPlacement[]) {
  st.balls = balls.map((b) => ({ ...b }));
  st.selected = null;
  if (st.target == null || !st.balls.some((b) => b.id === st.target)) st.target = st.balls.filter((b) => b.id !== 0).sort((a, b) => a.id - b.id)[0]?.id ?? null;
  emit('layout');
  backToSetup();
}

/** keep a ball on the cloth and off its neighbours */
export function settle(b: BallPlacement) {
  const r = R();
  const t = st.table;
  for (let it = 0; it < 20; it++) {
    b.x = Math.min(t.L - r, Math.max(r, b.x));
    b.y = Math.min(t.W - r, Math.max(r, b.y));
    let moved = false;
    for (const o of st.balls) {
      if (o === b) continue;
      const dx = b.x - o.x;
      const dy = b.y - o.y;
      const d = Math.hypot(dx, dy);
      if (d < 2 * r + 1e-4) {
        const push = 2 * r + 1e-4 - d;
        const ux = d > 1e-9 ? dx / d : 1;
        const uy = d > 1e-9 ? dy / d : 0;
        b.x += ux * push;
        b.y += uy * push;
        moved = true;
      }
    }
    if (!moved) break;
  }
}

export function addBall(id: number) {
  const b = { id, x: st.table.L / 2, y: st.table.W / 2 };
  st.balls.push(b);
  settle(b);
  st.selected = id;
  setMode('edit');
  emit('layout');
  backToSetup();
}

export function removeSelected() {
  if (st.selected == null) return;
  st.balls = st.balls.filter((b) => b.id !== st.selected);
  if (st.target === st.selected) st.target = null;
  st.selected = null;
  emit('layout');
  backToSetup();
}

export function toggleLock(id = st.selected) {
  const b = st.balls.find((x) => x.id === id);
  if (!b) return;
  if (b.locked) delete b.locked;
  else b.locked = true;
  emit('layout');
  persist();
  requestDraw();
}

export function setMode(m: 'aim' | 'edit') {
  st.mode = m;
  if (canvas) canvas.style.cursor = m === 'aim' ? 'crosshair' : 'grab';
  emit('mode');
  requestDraw();
}

// ---------------- generator ----------------
export function runGenerator(opts: { set?: GenSet; mode?: GenMode; seed?: number } = {}) {
  if (opts.set) st.gen.set = opts.set;
  if (opts.mode) st.gen.mode = opts.mode;
  st.gen.seed = opts.seed ?? Math.floor(Math.random() * 1e6);
  const locked = st.balls.filter((b) => b.locked);
  const g = generate(st.table, st.params, st.gen.set, st.gen.mode, st.gen.seed, locked);
  st.gen.note = g.note;
  saveJSON(KEYS.gen, { set: st.gen.set, mode: st.gen.mode });
  st.target = g.target ?? null;
  if (g.pocket) st.pocket = g.pocket;
  setLayout(g.balls);
  const isBreak = st.gen.set === 'eightBreak' || st.gen.set === 'nineBreak';
  const patch: Partial<Shot> = { aimDeg: g.aimDeg ?? st.shot.aimDeg };
  if (isBreak) Object.assign(patch, { speed: g.speed ?? 8, tipX: 0, tipY: 0, elevDeg: 0 });
  else if (g.stroke) Object.assign(patch, g.stroke); // the stroke the generator verified
  else if (st.shot.speed >= 7) patch.speed = DEFAULT_SHOT.speed;
  setShot(patch);
  emit('gen');
  toast(g.note);
}

/** Next = same generator, new seed. */
export function next() {
  runGenerator();
}

// ---------------- pot helper ----------------
export function potTarget() {
  const p = st.table.pockets.find((q) => q.id === st.pocket);
  return p ? pocketTarget(st.table, p) : null;
}

export function bestPocket(cue: BallPlacement, ob: BallPlacement): PocketId {
  let best: PocketId = 'TR';
  let bc = Infinity;
  for (const p of st.table.pockets) {
    const t = pocketTarget(st.table, p);
    const a1 = Math.atan2(t.y - ob.y, t.x - ob.x);
    const a2 = Math.atan2(ob.y - cue.y, ob.x - cue.x);
    const cut = Math.abs(Math.atan2(Math.sin(a1 - a2), Math.cos(a1 - a2)));
    if (cut < bc) {
      bc = cut;
      best = p.id;
    }
  }
  return best;
}

function ghostFor(): number | null {
  const cue = st.balls.find((b) => b.id === 0);
  const ob = st.balls.find((b) => b.id === st.target);
  const t = potTarget();
  if (!cue || !ob || !t) return null;
  return ghostBallAim(makeBall(0, cue.x, cue.y), makeBall(ob.id, ob.x, ob.y), t, R());
}

export function ghostAim() {
  const a = ghostFor();
  if (a == null) return;
  setShot({ aimDeg: a });
  st.solveInfo = 'Ghost-ball aim: geometry only (no throw, squirt or swerve).';
  emit('tools');
}

export function exactAim() {
  const t = potTarget();
  const ghost = ghostFor();
  if (st.target == null || !t || ghost == null) return;
  const sol = solveAim(st.table, toBalls(st.balls), 0, st.target, t, st.shot, st.params);
  if (!sol.ok) {
    st.solveInfo = `Could not find a clean hit on the ${st.target}-ball (blocked or too thin?).`;
    emit('tools');
    return;
  }
  setShot({ aimDeg: sol.aimDeg });
  const diff = sol.aimDeg - ghost;
  st.solveInfo = `Exact aim ${sol.aimDeg.toFixed(2)}° — ${Math.abs(diff).toFixed(2)}° ${diff > 0 ? 'CCW' : 'CW'} of the ghost-ball line (throw + squirt for this spin and speed).`;
  emit('tools');
}

// ---------------- table / params / scenario ----------------
export function setTable(key: string, rescale: boolean) {
  const old = st.table;
  st.settings.tableKey = key;
  st.table = makeTable(TABLE_SPECS[key]);
  if (rescale)
    for (const b of st.balls) {
      b.x *= st.table.L / old.L;
      b.y *= st.table.W / old.W;
    }
  saveJSON(KEYS.settings, st.settings);
  if (canvas) resize();
  emit('settings');
  backToSetup();
}

export function paramsChanged() {
  emit('params');
  backToSetup();
}

export function scenario(): Scenario {
  const d = diffFromDefault(st.params);
  return { version: 1, table: st.settings.tableKey, balls: st.balls, shot: { ...st.shot }, params: Object.keys(d).length ? d : undefined };
}

let hashTimer = 0;
function persist() {
  clearTimeout(hashTimer);
  hashTimer = window.setTimeout(() => {
    history.replaceState(null, '', `#${toHash(scenario())}`);
    try {
      localStorage.setItem(KEYS.scenario, toJSON(scenario()));
    } catch {
      /* ignore */
    }
  }, 250);
}

export function caption() {
  const s = st.shot;
  return `ShotCoach · aim ${s.aimDeg.toFixed(1)}° · tip ${s.tipX.toFixed(2)},${s.tipY.toFixed(2)} · cue ${s.speed.toFixed(1)} m/s${s.elevDeg ? ` · elev ${s.elevDeg}°` : ''}`;
}

// ---------------- toast ----------------
let toastEl: HTMLElement | null = null;
let toastTimer = 0;
export function attachToast(el: HTMLElement) {
  toastEl = el;
}
export function toast(msg: string) {
  if (!toastEl || !msg) return;
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl!.classList.remove('show'), 3500);
}

// ---------------- pointer on the table ----------------
function eventWorld(e: PointerEvent | MouseEvent): [number, number] {
  const r = canvas.getBoundingClientRect();
  return view.toWorld(e.clientX - r.left, e.clientY - r.top);
}

function ballAt(x: number, y: number): BallPlacement | undefined {
  let best: BallPlacement | undefined;
  let bd = R() * 1.6;
  for (const b of st.balls) {
    const d = Math.hypot(b.x - x, b.y - y);
    if (d < bd) {
      bd = d;
      best = b;
    }
  }
  return best;
}

export function capture(el: HTMLElement, e: PointerEvent) {
  try {
    el.setPointerCapture(e.pointerId);
  } catch {
    /* synthetic or released pointer */
  }
}

function bindPointer() {
  let dragging: BallPlacement | null = null;
  let dragOff: [number, number] = [0, 0];
  let press: { x: number; y: number; timer: number } | null = null;
  const cancelPress = () => {
    if (press) clearTimeout(press.timer);
    press = null;
  };

  canvas.addEventListener('pointerdown', (e) => {
    capture(canvas, e);
    const [x, y] = eventWorld(e);
    if (st.phase !== 'setup') backToSetup();
    if (st.mode === 'edit') {
      const b = ballAt(x, y);
      st.selected = b ? b.id : null;
      emit('layout');
      if (b) {
        dragging = b;
        dragOff = [b.x - x, b.y - y];
        // long-press toggles the lock
        press = { x: e.clientX, y: e.clientY, timer: window.setTimeout(() => {
          toggleLock(b.id);
          toast(b.locked ? `${b.id === 0 ? 'Cue ball' : `${b.id}-ball`} locked` : 'Unlocked');
          dragging = null;
          press = null;
        }, 550) };
      }
      requestDraw();
    } else aimAt(x, y);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!e.buttons) return;
    if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 5) cancelPress();
    const [x, y] = eventWorld(e);
    if (st.mode === 'edit' && dragging) {
      if (dragging.locked) return;
      dragging.x = x + dragOff[0];
      dragging.y = y + dragOff[1];
      settle(dragging);
      requestSim();
    } else if (st.mode === 'aim') aimAt(x, y);
  });
  const up = () => {
    cancelPress();
    if (dragging) emit('layout');
    dragging = null;
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('dblclick', (e) => {
    const [x, y] = eventWorld(e);
    const b = ballAt(x, y);
    if (!b) return;
    if (st.mode === 'edit') toggleLock(b.id);
    else if (b.id !== 0) {
      st.target = b.id;
      const cue = st.balls.find((c) => c.id === 0);
      if (cue) st.pocket = bestPocket(cue, b);
      emit('tools');
      requestDraw();
    }
  });
}

export function playbackLabel() {
  return st.settings.playback === 1 ? '' : `${st.settings.playback}×`;
}

export { POCKET_NAMES, DEFAULT_SHOT };
