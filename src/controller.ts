/**
 * App controller: simulation, table canvas, pointer interaction and the
 * actions UI widgets call. UI modules subscribe to state topics via `on`.
 */
import { ghostBallAim, pocketTarget, pottablePockets, solveAim } from './physics/analysis';
import { makeBall, type Ball } from './physics/ball';
import type { Shot } from './physics/collisions';
import { buildTrack, omegaAt, orientationAt, type OrientationTrack, type Quat } from './physics/orientation';
import { BLOCKER_ID, simulate, type SimResult } from './physics/simulate';
import { makeTable, POCKET_NAMES, tableSpec, type PocketId } from './physics/table';
import { clampElev, clampTip } from './tip';
import { GEN_MODES, GEN_SETS, generate, type BallCount, type GenMode, type GenSet } from './generator';
import { DEFAULT_CUE_ORIENT, drawScene, OBJ_ORIENT, View, type Overlay } from './render';
import { DEFAULT_SHOT, headSpot, toHash, toJSON, type BallPlacement, type Scenario } from './scenario';
import * as H from './history';
import { CUE_CHECK_MIN_ELEV, cueObstruction } from './physics/cue';
import { DEFAULT_BREAK_SPEED, DEFAULT_SPEED, SPEED_MAX_BREAK, SPEED_MAX_SHOT } from './power';
import { diffFromDefault } from './physicsPresets';
import { emit, KEYS, saveJSON, st } from './state';
import { callPocket, judgeShot, lowestLegal, type GameState, newGame, ruleSetFor, spotBalls, statusLine, type Verdict } from './rules';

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
  const stage = el.closest<HTMLElement>('.stage');
  if (stage) new ResizeObserver(fitStage).observe(stage);
  window.addEventListener('resize', onWindowResize);
  fitPage();
  bindPointer();
}

function onWindowResize() {
  fitPage();
  fitStage();
  if (canvas) resize();
  emit('viewport'); // a scale change moves canvases without resizing them: the panel refits on this
}

/**
 * Laptop and desktop windows (fine pointer). A window taller than 1.2 × its width
 * gets the portrait page (upright table, wrapped top bar). Below the mode's design
 * floor the whole page is laid out at the floor size and scaled down to fit, so
 * the app works down to about 1/8 of a full-size window.
 */
const PORTRAIT_C = 1.2;
const FLOOR_LAND: [number, number] = [980, 590];
const FLOOR_PORT: [number, number] = [560, 820];
const S_MIN = 0.3;
function fitPage() {
  const html = document.documentElement;
  const body = document.body;
  const clear = () => {
    html.classList.remove('scaled');
    body.classList.remove('scaled');
    for (const v of ['--s', '--page-w', '--page-h']) body.style.removeProperty(v);
  };
  if (matchMedia('(pointer: coarse)').matches) {
    body.classList.remove('portrait');
    return clear();
  }
  const W = window.innerWidth;
  const H = window.innerHeight;
  const portrait = H > PORTRAIT_C * W;
  body.classList.toggle('portrait', portrait);
  const [fw, fh] = portrait ? FLOOR_PORT : FLOOR_LAND;
  const s = Math.max(S_MIN, Math.min(1, W / fw, H / fh));
  if (s >= 1) return clear();
  html.classList.add('scaled');
  body.classList.add('scaled');
  body.style.setProperty('--s', s.toFixed(4));
  body.style.setProperty('--page-w', `${Math.max(W / s, fw)}px`);
  body.style.setProperty('--page-h', `${Math.max(H / s, fh)}px`);
}

/**
 * Size the table column to the table itself, so the stage can centre the table
 * and the panel together as one block. Observes the stage (not the canvas), so
 * changing the column never feeds back into this measurement.
 */
/**
 * Size the table and the stroke panel together. The panel is a fixed design
 * (flat table: 99 × 600 px; upright: 74 × 520 on a phone, 99 × 700 otherwise)
 * scaled by k so its height equals the table's on-screen height: the short edge
 * on a laptop, the long edge on a phone. CSS reads --fit-w, --fit-h, --panel-w, --k.
 */
const K_MIN_FINE = 0.75; // below this the panel text gets too small: the page floor in style.css matches it
const K_MIN_COARSE = 0.6;
const K_MAX = 1.6;
function fitStage() {
  const stage = canvas?.closest<HTMLElement>('.stage');
  const head = stage?.querySelector<HTMLElement>('.table-head');
  if (!stage || !head) return;
  // phones on their side keep their own two-column panel
  if (matchMedia('(max-height: 520px) and (min-width: 600px) and (pointer: coarse)').matches) {
    for (const v of ['--fit-h', '--k']) stage.style.removeProperty(v);
    stage.style.removeProperty('--panel-w');
    const cs = getComputedStyle(stage);
    const pw = parseFloat(cs.getPropertyValue('--panel-w')) || 196;
    const availW = (stage.parentElement?.clientWidth ?? stage.clientWidth) - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - (parseFloat(cs.columnGap) || 0) - pw;
    const availH = stage.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - head.offsetHeight - (parseFloat(cs.rowGap) || 0);
    const F = st.table.spec.railWidth;
    const aspect = (st.table.L + 2 * F) / (st.table.W + 2 * F);
    stage.style.setProperty('--fit-w', `${Math.floor(Math.min(availW, availH * aspect))}px`);
    return;
  }
  const cs = getComputedStyle(stage);
  const colGap = parseFloat(cs.columnGap) || 0;
  const rowGap = parseFloat(cs.rowGap) || 0;
  // the width the page gives the stage, not its content's (a fixed --fit-w would keep it from ever shrinking)
  const given = stage.parentElement?.clientWidth ?? stage.clientWidth;
  const availW = given - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - colGap;
  const availH = stage.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - head.offsetHeight - rowGap;
  if (availW < 2 || availH < 2) return;
  const coarse = matchMedia('(pointer: coarse)').matches;
  const F = st.table.spec.railWidth;
  const flatA = (st.table.L + 2 * F) / (st.table.W + 2 * F);
  // a laptop follows the page mode (fitPage); a touch screen the space left for the table
  const upright = coarse ? availH > availW * 1.15 : document.body.classList.contains('portrait');
  const a = upright ? 1 / flatA : flatA; // on-screen width / height
  const phone = upright && coarse && given <= 520;
  const W0 = phone ? 74 : 99;
  const H0 = upright ? (phone ? 520 : 700) : 600;
  const kMin = coarse ? K_MIN_COARSE : K_MIN_FINE;
  let th = Math.min(availH, availW / (a + W0 / H0));
  let k = th / H0;
  if (k > K_MAX) {
    k = K_MAX;
    th = Math.min(availH, (availW - W0 * k) / a);
  } else if (k < kMin) {
    k = kMin;
    th = k * H0;
  }
  stage.style.setProperty('--fit-w', `${Math.floor(a * th)}px`);
  stage.style.setProperty('--fit-h', `${Math.floor(th)}px`);
  stage.style.setProperty('--panel-w', `${Math.floor(W0 * k)}px`);
  stage.style.setProperty('--k', k.toFixed(4));
}

function resize() {
  const r = canvas.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return;
  dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(r.width * dpr);
  canvas.height = Math.round(r.height * dpr);
  view = new View(st.table, r.width, r.height, 'top');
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

/** Orientation track of a ball through the current prediction (built on demand). */
function track(id: number) {
  let tr = st.tracks.get(id);
  if (!tr) {
    tr = buildTrack(st.prediction!, id, R(), id === 0 ? DEFAULT_CUE_ORIENT : OBJ_ORIENT);
    st.tracks.set(id, tr);
  }
  return tr;
}

/** Orientation of a ball at time t of the shot (null = set-up). */
export function orientAt(id: number, t: number | null): Quat {
  const rest = id === 0 ? DEFAULT_CUE_ORIENT : OBJ_ORIENT;
  if (t == null || !st.prediction || !st.prediction.paths.has(id)) return rest;
  return orientationAt(track(id), t);
}

/** Ball decorations for a moment of the shot (null = set-up). */
export function look(t: number | null): Partial<Overlay> {
  const s = st.settings;
  const o: Partial<Overlay> = { grid: s.grid, cloth: s.cloth, firstContactOnly: s.firstContactOnly, cueStyle: s.cueStyle, cueOrient: DEFAULT_CUE_ORIENT };
  const p = st.prediction;
  if (t != null && p && s.rotatingMarks) o.cueOrient = orientAt(0, t);
  if (s.rotateObjects) o.orientOf = (id) => orientAt(id, t);
  if (s.spinArrows && p) {
    if (t == null) {
      const a = (st.shot.aimDeg * Math.PI) / 180;
      o.spin = { w: [p.strike.spin.x, p.strike.spin.y, p.strike.spin.z], dir: [Math.cos(a), Math.sin(a)] };
    } else {
      const w = omegaAt(p, 0, t, R());
      o.spin = { w, dir: cueDirAt(t) };
    }
  }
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

const frameHooks: ((t: number | null) => void)[] = [];
/** Called after every table redraw with the shot time (null = set-up). */
export function onFrame(fn: (t: number | null) => void) {
  frameHooks.push(fn);
}
export const tableView = () => view;

function draw() {
  if (!ctx) return;
  try {
    paintTable();
  } finally {
    const t = st.replay ? st.replay.t : st.phase === 'setup' ? null : st.animT;
    for (const f of frameHooks) f(t);
  }
}

function paintTable() {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const rp = replaySource();
  if (st.replay && rp) {
    drawScene(ctx, view, rp.balls, R(), { ...rp.look(st.replay.t), prediction: rp.result, animT: st.replay.t });
  } else if (st.phase === 'setup') {
    drawScene(ctx, view, st.balls, R(), {
      ...look(null),
      ...targetOverlay(),
      prediction: st.prediction,
      showCue: st.mode === 'aim' ? st.shot : null,
      cueBlocked: st.cueBlock?.blockedBy != null,
      selected: st.mode === 'edit' ? st.selected : null,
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
  if (needResolve) {
    needResolve = false;
    resolvePotLine();
  }
  st.tracks = new Map();
  const wasBlocked = st.cueBlock?.blockedBy != null;
  st.cueBlock = st.balls.some((b) => b.id === 0) ? cueObstruction(st.balls, 0, st.shot, st.params, cueCheckMin()) : null;
  if (st.cueBlock?.blockedBy != null && !wasBlocked) toast(cueBlockedMsg(st.cueBlock.blockedBy, st.cueBlock.minElevDeg));
  st.prediction = st.balls.some((b) => b.id === 0) ? simulate(st.table, toBalls(st.balls), 0, st.shot, st.params) : null;
  st.previewFoul = previewFoul();
  emit('sim');
  persist();
  requestDraw();
}

// ---------------- rules ----------------
const judgeOpts = () => ({ jumpFoul: st.settings.jumpFoul, R: R() });
const isBreakSet = (set: GenSet | null) => set === 'eightBreak' || set === 'nineBreak';
const live = () => (st.game && !st.game.over ? st.game : null);

/** The game with the 8's called pocket: the one being shot at (see `callPocket`). */
function called(g: GameState): GameState {
  const ev = st.prediction?.events.find((e) => e.type === 'pocket' && e.ball === 8);
  return callPocket(g, st.balls, st.potLock, ev && ev.type === 'pocket' ? ev.pocket : null);
}

/** The opening break of an 8-/9-ball rack (its own power range). */
let layoutBreak = true;
export function isBreakNow(): boolean {
  if (!isBreakSet(st.layoutSet)) return false;
  return st.game ? st.game.breakShot : layoutBreak && !H.canUndo(hist);
}
/** Top of the power bar: 11 m/s for a break, 5 m/s otherwise. */
export const speedMax = () => (isBreakNow() ? SPEED_MAX_BREAK : SPEED_MAX_SHOT);
/** The stroke every new shot starts with: centre tip, level cue, default power (aim kept). */
const freshStroke = (brk = isBreakNow()): Partial<Shot> => ({ tipX: 0, tipY: 0, elevDeg: 0, speed: brk ? DEFAULT_BREAK_SPEED : DEFAULT_SPEED });

/** What the predicted shot would break, for the aim preview. */
function previewFoul(): string | null {
  const g0 = live();
  if (!g0 || !st.prediction) return null;
  const g = called(g0);
  const v = judgeShot(g, st.prediction, judgeOpts());
  // a few words; the notice after the shot has the full text
  if (v.illegalBreak) return v.brief ?? 'Illegal break';
  if (v.outcome === 'loss') return `Loses · ${v.brief ?? v.reason}`;
  return v.fouls[0] ? `Foul · ${v.fouls[0].short}` : null;
}

/** A new game for the current layout (or none when rules are off). */
function startGame(breakShot: boolean) {
  const rules = ruleSetFor(st.layoutSet, st.settings.rules, st.balls);
  st.game = rules ? newGame(rules, st.settings.players, breakShot) : null;
  endVerdict();
  emit('game');
}

/** Rules / players setting changed: start the game over on the current table. */
export function restartGame() {
  startGame(isBreakSet(st.layoutSet) && !H.canUndo(hist));
  H.touch(hist, snapshot());
  requestSim();
}

export const gameStatus = (compact = false) => (st.game ? statusLine(live() ? called(st.game) : st.game, st.balls, compact) : '');

/** Back-snooker coaching checks the stick at every elevation; elsewhere a shallow cue is taken as clearing. */
function cueCheckMin(): number {
  const info = GEN_SETS.find((s) => s.key === st.layoutSet);
  return info?.modes && st.gen.mode === 'backSnooker' && !st.layoutFrom ? 0 : CUE_CHECK_MIN_ELEV;
}

/** Short forms for the header above the table when the window is tight. */
const COMPACT: Record<string, string> = {
  '8-ball random': '8-ball rnd',
  '9-ball random': '9-ball rnd',
  'Shot & position': 'Position',
  'Back snooker': 'Back snk',
};

/**
 * What is being played: layout set, plus its mode (2-/3-ball) or ball count (8-/9-ball random).
 * `compact` is the short form for a tight header ("9-ball rnd · 7").
 */
export function layoutLabel(compact = false): string {
  const info = GEN_SETS.find((s) => s.key === st.layoutSet);
  if (!info) return compact ? 'Custom' : 'Custom layout';
  const short = (s: string) => (compact ? (COMPACT[s] ?? s) : s);
  const parts = [short(info.name)];
  if (st.layoutFrom === 'image') return `${short(info.name)} · ${compact ? 'img' : 'from image'}`;
  if (info.modes) parts.push(short(GEN_MODES.find((m) => m.key === st.gen.mode)?.name ?? ''));
  if (info.maxBalls)
    parts.push(
      st.gen.count === 'random'
        ? compact ? 'rnd' : 'random count'
        : compact ? String(st.gen.count) : `${st.gen.count} ball${st.gen.count === 1 ? '' : 's'}`,
    );
  return parts.filter(Boolean).join(' · ');
}

/**
 * A layout read from a picture: 9-ball random, or 8-ball random when any of
 * 10-15 is on the table. Play starts from there (no break), with a fresh stroke.
 */
export function importLayout(balls: BallPlacement[]) {
  const set: GenSet = balls.some((b) => b.id >= 10 && b.id <= 15) ? 'eightRandom' : 'nineRandom';
  st.gen.set = set;
  saveJSON(KEYS.gen, { set: st.gen.set, mode: st.gen.mode, count: st.gen.count });
  st.target = null;
  setLayout(balls, set, false);
  st.layoutFrom = 'image';
  setShot(freshStroke(false));
  autoAim();
  emit('gen');
  emit('layout');
}

// ---------------- auto-aim ----------------
/**
 * Aim at the lowest legal ball: a pot of it with the current stroke when one is
 * makeable (smallest cut, no scratch; the pot line is locked), else straight at it.
 */
export function autoAim() {
  if (!st.settings.autoAim || st.phase !== 'setup' || isBreakNow()) return;
  const cue = st.balls.find((b) => b.id === 0);
  const t = lowestLegal(st.game, st.balls);
  if (!cue || t == null) return;
  const ob = st.balls.find((b) => b.id === t)!;
  const toBall = (Math.atan2(ob.y - cue.y, ob.x - cue.x) * 180) / Math.PI;
  st.target = t;
  st.potOptions = null;
  st.potLock = null;
  const opts = pottablePockets(st.table, toBalls(st.balls), 0, t, st.shot, st.params).filter((o) => !o.scratch);
  const cut = (o: { pocket: PocketId }) => {
    const p = pocketPoint(o.pocket);
    return Math.abs(normAim((Math.atan2(p.y - ob.y, p.x - ob.x) * 180) / Math.PI - toBall));
  };
  const best = opts.sort((a, b) => cut(a) - cut(b))[0];
  if (best) {
    st.pocket = best.pocket;
    st.potLock = { target: t, pocket: best.pocket };
  }
  emit('target');
  setShot({ aimDeg: best ? best.aimDeg : toBall });
}

/** Short table name for the header, e.g. "9 ft tournament". */
/** The table in use: "9 ft tournament", or in `compact` form "9 ft" (a custom one: "70″×35″"). */
export function tableLabel(compact = false): string {
  const name = (tableSpec(st.settings.tableKey)?.name ?? '').split(':')[0].replace(' (from picture)', '');
  if (!compact) return name;
  const custom = name.match(/^Custom (\S+) × (\S+)$/);
  if (custom) return `${custom[1]}×${custom[2]}`;
  return name.replace(' tournament', '').replace(' bar box', '').replace(' home', ' H');
}

/** Close the notice about the last shot (foul, ball in hand, game over). */
export function dismissVerdict() {
  if (!st.verdict) return;
  st.verdict = null;
  emit('verdict');
}

/** The ball in hand is played, or taken back: close the notice, and leave the Move mode it switched to. */
function endVerdict() {
  const placing = st.verdict?.ballInHand && st.mode === 'edit';
  dismissVerdict();
  if (placing) setMode('aim');
}

// ---------------- shot ----------------
const normAim = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;
const STROKE_KEYS = ['tipX', 'tipY', 'speed', 'elevDeg'] as const;
let needResolve = false;

export function setShot(patch: Partial<Shot>) {
  stopReplay();
  Object.assign(st.shot, patch);
  const s = st.shot;
  s.aimDeg = normAim(s.aimDeg);
  s.elevDeg = clampElev(s.elevDeg);
  s.speed = Math.min(Math.max(s.speed, 0.2), speedMax());
  [s.tipX, s.tipY] = clampTip(s.tipX, s.tipY, s.elevDeg);
  const strokeChanged = STROKE_KEYS.some((k) => k in patch);
  if (strokeChanged && !('aimDeg' in patch)) {
    if (st.potLock && st.settings.keepPotLine) needResolve = true;
    // pocket choices depend on the stroke; recompute when next asked
    if (st.potOptions) st.potOptions = null;
  }
  if (st.phase !== 'setup') backToSetup();
  emit('shot');
  requestSim();
}

/** Aim chosen by hand (table drag, jog, keys): releases the pot lock. */
export function aimManually(deg: number) {
  if (st.potLock) {
    st.potLock = null;
    emit('target');
  }
  setShot({ aimDeg: deg });
}

export function aimAt(x: number, y: number) {
  const cue = st.balls.find((b) => b.id === 0);
  if (!cue || Math.hypot(x - cue.x, y - cue.y) < R()) return;
  aimManually((Math.atan2(y - cue.y, x - cue.x) * 180) / Math.PI);
}

// ---------------- target ball -> pocket ----------------
const pocketPoint = (id: PocketId) => pocketTarget(st.table, st.table.pockets.find((q) => q.id === id)!);
const GREEN = 'rgb(102,187,106)';
const AMBER = 'rgb(255,167,38)';
const GREY = 'rgb(170,178,190)';

/** Keep the object ball on its pot line for the current stroke. */
function resolvePotLine() {
  const L = st.potLock;
  if (!L) return;
  if (!st.balls.some((b) => b.id === 0) || !st.balls.some((b) => b.id === L.target)) {
    clearTarget();
    return;
  }
  const sol = solveAim(st.table, toBalls(st.balls), 0, L.target, pocketPoint(L.pocket), st.shot, st.params);
  if (sol.ok) {
    st.shot.aimDeg = normAim(sol.aimDeg);
    emit('shot');
  } else toast("Can't keep the pot line with this stroke");
}

function computeOptions() {
  if (st.target == null || !st.balls.some((b) => b.id === 0)) return;
  st.potOptions = pottablePockets(st.table, toBalls(st.balls), 0, st.target, st.shot, st.params);
  if (!st.potOptions.length) toast(`Tap a pocket for the ${st.target}-ball: none is makeable with this stroke yet`);
  else toast(`Tap a pocket for the ${st.target}-ball (green: makeable with this stroke)`);
}

export function clearTarget() {
  st.target = null;
  st.potOptions = null;
  st.potLock = null;
  emit('target');
  requestDraw();
}

/** Double-tap on an object ball: new target -> pocket choices; same target -> re-choose, then clear. */
export function tapTarget(id: number) {
  if (st.target === id && !st.potLock && st.potOptions) return clearTarget();
  st.target = id;
  st.potLock = null;
  computeOptions();
  emit('target');
  requestDraw();
}

/**
 * The pocket tapped after double-tapping a ball is that ball's pocket. A pot the
 * stroke can make takes its solved aim; any other pocket is still locked, aimed
 * on the ghost-ball line, and re-solved as the stroke changes (keepPotLine).
 */
export function choosePocket(pid: PocketId) {
  if (st.target == null || !st.potOptions) return;
  const opt = st.potOptions.find((o) => o.pocket === pid);
  const cue = st.balls.find((b) => b.id === 0);
  const ob = st.balls.find((b) => b.id === st.target);
  if (!cue || !ob) return;
  st.pocket = pid;
  st.potLock = { target: st.target, pocket: pid };
  st.potOptions = null;
  if (opt?.scratch) toast('Pots it, but the cue ball scratches');
  else if (!opt) toast(`No pot into the ${POCKET_NAMES[pid]} with this stroke: aimed on the ghost-ball line. Try power, spin, a jump or massé.`);
  emit('target');
  setShot({ aimDeg: opt ? opt.aimDeg : ghostBallAim(makeBall(0, cue.x, cue.y), makeBall(ob.id, ob.x, ob.y), pocketPoint(pid), R()) });
}

function targetOverlay(): Partial<Overlay> {
  if (st.mode !== 'aim' || st.target == null) return {};
  const ob = st.balls.find((b) => b.id === st.target);
  if (!ob) return {};
  const o: Partial<Overlay> = { target: { x: ob.x, y: ob.y } };
  // choosing: every pocket can be tapped; green ones the stroke makes, amber ones scratch, grey ones it doesn't make
  if (st.potOptions)
    o.pocketMarks = st.table.pockets.map((p) => {
      const op = st.potOptions!.find((q) => q.pocket === p.id);
      return { ...pocketPoint(p.id), color: op ? (op.scratch ? AMBER : GREEN) : GREY, chosen: false };
    });
  if (st.potLock) {
    const t = pocketPoint(st.potLock.pocket);
    o.potLine = { x0: ob.x, y0: ob.y, x1: t.x, y1: t.y };
    o.pocketMarks = [{ ...t, color: GREEN, chosen: true }];
  }
  return o;
}

function pocketOptionAt(x: number, y: number, px: number): PocketId | null {
  let best: PocketId | null = null;
  let bd = Math.max(0.1, px / view.scale);
  // while choosing, any pocket
  for (const p of st.table.pockets) {
    const t = pocketPoint(p.id);
    const d = Math.hypot(t.x - x, t.y - y);
    if (d < bd) {
      bd = d;
      best = p.id;
    }
  }
  return best;
}

// ---------------- animation ----------------
let raf = 0;
export function shoot() {
  if (stopReplay()) return;
  if (st.phase === 'animating') return finishShot(); // second press: skip to the end
  if (!st.prediction) runSim();
  if (!st.prediction) return;
  const blk = st.cueBlock;
  if (blk?.blockedBy != null) {
    toast(cueBlockedMsg(blk.blockedBy, blk.minElevDeg));
    return;
  }
  // the 8's call is the pocket being shot at (judged in finishShot)
  if (live()) st.game = called(st.game!);
  endVerdict();
  cancelNext();
  H.touch(hist, snapshot()); // keep edits made since the last shot
  st.lastShot = { tableKey: st.settings.tableKey, balls: st.balls.map((b) => ({ ...b })), shot: { ...st.shot }, result: st.prediction! };
  st.phase = 'animating';
  st.animT = 0;
  emit('phase');
  emit('history');
  let last = performance.now();
  const step = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    st.animT += dt * st.settings.playback;
    if (st.animT >= st.prediction!.duration) {
      st.animT = st.prediction!.duration;
      draw();
      finishShot();
      return;
    }
    draw();
    raf = requestAnimationFrame(step);
  };
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(step);
}

// ---------------- replay ----------------
let replayRaf = 0;
let replayHold = 0;
let replayLook: { res: SimResult; look: (t: number | null) => Partial<Overlay> } | null = null;

/** The latest shot, if it was played on this table. */
function replaySource() {
  const l = st.lastShot;
  if (!l || l.tableKey !== st.settings.tableKey) return null;
  if (replayLook?.res !== l.result) replayLook = { res: l.result, look: lookFor(l.result, l.shot) };
  return { balls: l.balls, result: l.result, look: replayLook.look };
}
export const canReplay = () => st.phase === 'setup' && replaySource() != null;

/** Play the latest shot again from its starting position: exactly what Export saves and shares. */
export function replay() {
  if (st.replay) return stopReplay();
  const src = replaySource();
  if (!src || st.phase !== 'setup') return;
  const pending = nextTimer !== 0;
  cancelNext();
  nextAfterReplay = pending; // the next layout waits for the replay
  st.replay = { t: 0 };
  emit('replay');
  let last = performance.now();
  const step = (now: number) => {
    if (!st.replay) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    st.replay.t = Math.min(src.result.duration, st.replay.t + dt * st.settings.playback);
    draw();
    if (st.replay.t >= src.result.duration) {
      // hold the final frame a moment, then back to the live table
      replayHold = window.setTimeout(stopReplay, 700);
      return;
    }
    replayRaf = requestAnimationFrame(step);
  };
  cancelAnimationFrame(replayRaf);
  replayRaf = requestAnimationFrame(step);
}

/** End a replay (no-op when none is playing). Returns true if one was stopped. */
export function stopReplay(): boolean {
  if (!st.replay) return false;
  cancelAnimationFrame(replayRaf);
  clearTimeout(replayHold);
  st.replay = null;
  if (nextAfterReplay) armNext();
  emit('replay');
  requestDraw();
  return true;
}

export function cueBlockedMsg(id: number, minElev: number | null) {
  const who = id === 0 ? 'cue ball' : id === BLOCKER_ID ? 'B' : `${id}-ball`;
  if (minElev == null) return `Cue hits the ${who}: no clear stroke from here`;
  return st.shot.elevDeg > 0 && st.shot.elevDeg >= minElev
    ? `Cue hits the ${who}: hit higher on the cue ball`
    : `Cue hits the ${who}: raise elevation to ≥ ${minElev}°`;
}

/** The shot is over: the balls stay where they stopped and play continues from there. */
function finishShot() {
  cancelAnimationFrame(raf);
  const p = st.prediction;
  if (!p || st.phase !== 'animating') return;
  const locked = new Set(st.balls.filter((b) => b.locked).map((b) => b.id));
  const balls: BallPlacement[] = [];
  for (const f of p.final) {
    if (f.state === 'pocketed') continue;
    balls.push(locked.has(f.id) ? { id: f.id, x: f.x, y: f.y, locked: true } : { id: f.id, x: f.x, y: f.y });
  }
  st.balls = balls;
  const scratch = !balls.some((b) => b.id === 0);
  const g = live();
  const v: Verdict | null = g ? judgeShot(g, p, judgeOpts()) : null;
  const clean = v && !v.illegalBreak && v.fouls.length === 0 && (v.outcome === 'continue' || v.outcome === 'turnOver');
  const over = !!v?.next.over;
  if (v) {
    // the table stays as it is: balls off the table (or a fouled 9) go back on the foot spot, and the game moves on.
    // All of it is one undo step with the shot.
    if (v.spot.length) {
      st.balls = spotBalls(st.balls, v.spot, st.table, R());
      if (clean) toast(`Back on the foot spot: ${v.spot.map((id) => (id === BLOCKER_ID ? 'B' : id)).join(', ')}`);
    }
    st.game = v.next;
  }
  if (scratch) {
    const cue: BallPlacement = { id: 0, ...headSpot(st.table) };
    st.balls.push(cue);
    settle(cue);
  }
  const inHand = v ? v.ballInHand : scratch;
  st.selected = inHand ? 0 : null;
  st.target = null;
  st.potOptions = null;
  st.potLock = null;
  st.phase = 'setup';
  // fresh stroke for the next shot: centre tip, level cue, default power (aim kept)
  st.shot = { ...st.shot, ...freshStroke(false) };
  if (!over) autoAim();
  H.commit(hist, snapshot());
  emit('shot');
  emit('phase');
  emit('layout');
  emit('target');
  emit('history');
  emit('game');
  if (v && !clean) {
    st.verdict = v; // shown in the header until it is closed or play goes on
    hideToast(); // an older message must not cover it
    emit('verdict');
    if (inHand) setMode('edit');
  } else if (scratch) {
    setMode('edit');
    toast('Scratch: ball in hand');
  } else if (v && st.game) {
    const turnMsg = st.game.players === 2 && v.outcome === 'turnOver' ? ` P${st.game.turn} to shoot.` : '';
    if (turnMsg || v.next.groups[1] !== g!.groups[1]) toast(`${gameStatus()}.${turnMsg}`);
  }
  if (armNext() && !st.verdict) toast('Table cleared: next layout…');
  requestSim();
}

/** Stop an animation without playing it out (the shot is not taken). */
export function backToSetup() {
  cancelAnimationFrame(raf);
  if (st.phase !== 'setup') {
    st.phase = 'setup';
    emit('phase');
    emit('history');
  }
  requestSim();
}

// ---------------- undo / redo ----------------
const hist: H.History = H.newHistory({ balls: [], shot: { ...DEFAULT_SHOT } });
const snapshot = (): H.Snapshot => ({ balls: st.balls, shot: st.shot, game: st.game });
export const canUndo = () => st.phase === 'animating' || H.canUndo(hist);
export const canReset = canUndo;
export const canRedo = () => st.phase === 'setup' && H.canRedo(hist);

function restore(s: H.Snapshot) {
  cancelNext();
  st.balls = s.balls;
  st.shot = s.shot;
  st.game = s.game ?? null;
  endVerdict();
  emit('game');
  st.selected = null;
  st.target = null;
  st.potOptions = null;
  st.potLock = null;
  emit('layout');
  emit('shot');
  emit('target');
  emit('history');
  requestSim();
}

/** Undo the last shot (or cancel the one playing). */
export function undo() {
  stopReplay();
  if (st.phase === 'animating') return backToSetup();
  H.touch(hist, snapshot());
  const s = H.undo(hist);
  if (s) restore(s);
}

/** Back to the layout as it was dealt (Redo can step forward again). */
export function resetToStart() {
  stopReplay();
  if (st.phase === 'animating') backToSetup();
  H.touch(hist, snapshot());
  const s = H.toStart(hist);
  if (s) restore(s);
  else emit('history');
}

export function redo() {
  stopReplay();
  if (st.phase !== 'setup') return;
  H.touch(hist, snapshot());
  const s = H.redo(hist);
  if (s) restore(s);
}

// ---------------- layout ----------------
/** `breakPending` false: a break layout restored mid-game (its break was already played). */
export function setLayout(balls: BallPlacement[], set: GenSet | null = null, breakPending = true) {
  stopReplay();
  cancelNext();
  st.balls = balls.map((b) => ({ ...b }));
  st.layoutSet = set;
  layoutBreak = breakPending;
  startGame(isBreakSet(set) && breakPending);
  st.selected = null;
  st.potOptions = null;
  st.potLock = null;
  if (st.target != null && !st.balls.some((b) => b.id === st.target)) st.target = null;
  if (st.phase === 'animating') backToSetup();
  H.reset(hist, snapshot());
  emit('layout');
  emit('history');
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

export function removeSelected(id = st.selected) {
  if (id == null) return;
  st.balls = st.balls.filter((b) => b.id !== id);
  if (st.target === id) {
    st.target = null;
    st.potLock = null;
    st.potOptions = null;
  }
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
  if (m === 'aim') dismissVerdict();
  if (canvas) canvas.style.cursor = m === 'aim' ? 'crosshair' : 'grab';
  emit('mode');
  requestDraw();
}

// ---------------- generator ----------------
export function runGenerator(opts: { set?: GenSet; mode?: GenMode; seed?: number; count?: BallCount } = {}) {
  if (opts.set) st.gen.set = opts.set;
  if (opts.mode) st.gen.mode = opts.mode;
  if (opts.count !== undefined) st.gen.count = opts.count;
  st.gen.seed = opts.seed ?? Math.floor(Math.random() * 1e6);
  st.layoutFrom = null;
  const locked = st.balls.filter((b) => b.locked);
  const g = generate(st.table, st.params, st.gen.set, st.gen.mode, st.gen.seed, locked, { count: st.gen.count, nineRack: st.settings.nineRack });
  st.gen.note = g.note;
  saveJSON(KEYS.gen, { set: st.gen.set, mode: st.gen.mode, count: st.gen.count });
  st.target = g.target ?? null;
  if (g.pocket) st.pocket = g.pocket;
  setLayout(g.balls, st.gen.set);
  const isBreak = isBreakSet(st.gen.set);
  // every new layout starts from the fresh stroke; with a locked pot the aim is re-solved for it
  setShot({ aimDeg: g.aimDeg ?? st.shot.aimDeg, ...freshStroke() });
  // a verified pot: show its line and keep it while the stroke is tuned
  const hidden = GEN_SETS.find((s) => s.key === st.gen.set)?.modes && ['snooker', 'safety', 'backSnooker'].includes(st.gen.mode);
  if (!isBreak && g.stroke && g.target != null && g.pocket) {
    st.potLock = { target: g.target, pocket: g.pocket };
    needResolve = st.settings.keepPotLine;
    emit('target');
  } else if (!isBreak && !hidden) autoAim();
  emit('gen');
  toast(g.note);
}

/** Next = same generator, new seed. */
export function next() {
  runGenerator();
}

/** Auto next: a moment after the last object ball is gone (time to see the result), deal the next layout. */
const AUTO_NEXT_MS = 2000;
let nextTimer = 0;
let nextAfterReplay = false;
/** only the generator's own layouts, and only with no object ball left (the B ball is never a target) */
const readyForNext = () =>
  st.settings.autoNext && st.layoutSet != null && !st.layoutFrom && st.phase === 'setup' && st.balls.every((b) => b.id === 0 || b.id === BLOCKER_ID);

export function armNext(): boolean {
  cancelNext();
  if (!readyForNext()) return false;
  nextTimer = window.setTimeout(() => {
    nextTimer = 0;
    if (!readyForNext()) return;
    setMode('aim'); // a scratch on the last ball switched to Move
    next();
  }, AUTO_NEXT_MS);
  return true;
}

function cancelNext() {
  clearTimeout(nextTimer);
  nextTimer = 0;
  nextAfterReplay = false;
}

// ---------------- table / params / scenario ----------------
export function setTable(key: string, rescale: boolean) {
  const spec = tableSpec(key);
  if (!spec) return;
  const old = st.table;
  st.settings.tableKey = key;
  st.table = makeTable(spec);
  if (rescale)
    for (const b of st.balls) {
      b.x *= st.table.L / old.L;
      b.y *= st.table.W / old.W;
    }
  saveJSON(KEYS.settings, st.settings);
  if (canvas) {
    fitStage();
    resize();
  }
  emit('settings');
  backToSetup();
}

export function paramsChanged() {
  emit('params');
  backToSetup();
}

export function scenario(balls: BallPlacement[] = st.balls, shot: Shot = st.shot): Scenario {
  const d = diffFromDefault(st.params);
  const set = st.layoutSet ?? st.gen.set;
  const layout = { set, mode: st.gen.mode, count: st.gen.count, brk: isBreakNow(), ...(st.layoutFrom ? { from: st.layoutFrom } : {}) };
  return { version: 1, table: st.settings.tableKey, balls, shot: { ...shot }, params: Object.keys(d).length ? d : undefined, layout };
}

/** Decorations for frames of a given shot (its own orientation tracks). */
function lookFor(res: SimResult | null, shot: Shot): (t: number | null) => Partial<Overlay> {
  const tracks = new Map<number, OrientationTrack>();
  const orient = (id: number, t: number | null): Quat => {
    const rest = id === 0 ? DEFAULT_CUE_ORIENT : OBJ_ORIENT;
    if (t == null || !res || !res.paths.has(id)) return rest;
    let tr = tracks.get(id);
    if (!tr) tracks.set(id, (tr = buildTrack(res, id, R(), rest)));
    return orientationAt(tr, t);
  };
  let dir: [number, number] = [1, 0];
  return (t) => {
    const s = st.settings;
    const o: Partial<Overlay> = { grid: s.grid, cloth: s.cloth, firstContactOnly: s.firstContactOnly, cueStyle: s.cueStyle, cueOrient: DEFAULT_CUE_ORIENT };
    if (t != null && res && s.rotatingMarks) o.cueOrient = orient(0, t);
    if (s.rotateObjects) o.orientOf = (id) => orient(id, t);
    if (s.spinArrows && res) {
      if (t == null) {
        const a = (shot.aimDeg * Math.PI) / 180;
        o.spin = { w: [res.strike.spin.x, res.strike.spin.y, res.strike.spin.z], dir: [Math.cos(a), Math.sin(a)] };
      } else {
        const seg = (res.paths.get(0) ?? []).find((g) => t >= g.t0 && t < g.t1);
        if (seg) {
          const dt = t - seg.t0;
          const vx = seg.vx0 + seg.ax * dt;
          const vy = seg.vy0 + seg.ay * dt;
          if (Math.hypot(vx, vy) > 1e-3) dir = [vx, vy];
        }
        o.spin = { w: omegaAt(res, 0, t, R()), dir };
      }
    }
    return o;
  };
}

/**
 * What PNG / GIF / JSON export: the latest shot played (the position just before
 * it, its stroke and its result), or, before any shot, the current set-up and
 * its predicted shot.
 */
export function exportSource() {
  const l = st.lastShot;
  if (l && l.tableKey === st.settings.tableKey) {
    const balls = l.balls.map((b) => ({ ...b }));
    return { balls, shot: { ...l.shot }, result: l.result, look: lookFor(l.result, l.shot), caption: captionFor(l.shot), scenario: scenario(balls, l.shot), latest: true };
  }
  return { balls: st.balls, shot: { ...st.shot }, result: st.prediction, look, caption: caption(), scenario: scenario(), latest: false };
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
  return captionFor(st.shot);
}
function captionFor(s: Shot) {
  // power and elevation are drawn beside it in the export strip
  return `ShotCoach · aim ${s.aimDeg.toFixed(1)}° · tip ${s.tipX.toFixed(2)}, ${s.tipY.toFixed(2)}`;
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
function hideToast() {
  clearTimeout(toastTimer);
  toastEl?.classList.remove('show');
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
  // aim mode: a tap on an object ball waits to see if it is a double-tap
  let ballTap: { id: number; x: number; y: number; moved: boolean } | null = null;
  let lastTap: { id: number; t: number } | null = null;
  let singleTimer = 0;

  canvas.addEventListener('pointerdown', (e) => {
    capture(canvas, e);
    const [x, y] = eventWorld(e);
    if (stopReplay()) return; // a tap ends the replay
    if (st.phase === 'animating') {
      // a tap during playback skips to where the balls stop
      finishShot();
      return;
    }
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
      return;
    }
    // aim mode
    const pk = st.potOptions ? pocketOptionAt(x, y, 26) : null;
    if (pk) {
      choosePocket(pk);
      return;
    }
    const b = ballAt(x, y);
    if (b && b.id !== 0) {
      ballTap = { id: b.id, x: e.clientX, y: e.clientY, moved: false };
      return;
    }
    aimAt(x, y);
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
      if (st.potLock && st.settings.keepPotLine) needResolve = true;
      st.potOptions = null;
      requestSim();
    } else if (st.mode === 'aim' && st.phase === 'setup') {
      if (ballTap && !ballTap.moved && Math.hypot(e.clientX - ballTap.x, e.clientY - ballTap.y) < 8) return;
      if (ballTap) ballTap.moved = true;
      aimAt(x, y);
    }
  });
  const up = () => {
    cancelPress();
    if (dragging) emit('layout');
    dragging = null;
    if (ballTap && !ballTap.moved) {
      const id = ballTap.id;
      const now = performance.now();
      if (lastTap && lastTap.id === id && now - lastTap.t < 320) {
        clearTimeout(singleTimer);
        lastTap = null;
        tapTarget(id);
      } else {
        lastTap = { id, t: now };
        // a single tap aims at the ball's centre
        const b = st.balls.find((q) => q.id === id);
        clearTimeout(singleTimer);
        singleTimer = window.setTimeout(() => b && aimAt(b.x, b.y), 320);
      }
    }
    ballTap = null;
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('dblclick', (e) => {
    if (st.mode !== 'edit') return;
    const [x, y] = eventWorld(e);
    const b = ballAt(x, y);
    if (b) toggleLock(b.id);
  });
}

export function playbackLabel() {
  return st.settings.playback === 1 ? '' : `${st.settings.playback}×`;
}

export { POCKET_NAMES, DEFAULT_SHOT };
