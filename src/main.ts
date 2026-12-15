import { contactSummary, ghostBallAim, pocketTarget, solveAim } from './physics/analysis';
import { makeBall, type Ball } from './physics/ball';
import type { Shot } from './physics/collisions';
import { DEFAULT_PARAMS, type PhysicsParams } from './physics/params';
import { simulate, type SimResult } from './physics/simulate';
import { makeTable, POCKET_NAMES, TABLE_SPECS, type PocketId, type Table } from './physics/table';
import { drawScene, drawTipPicker, View } from './render';
import { download, exportGIF, exportPNG, stamp } from './export';
import {
  DEFAULT_SHOT,
  fromHash,
  fromJSON,
  PRESETS,
  randomLayout,
  toHash,
  toJSON,
  type BallPlacement,
  type Scenario,
} from './scenario';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const STORE_KEY = 'shotcoach.v1';

// ---------------- state ----------------
interface State {
  tableKey: string;
  table: Table;
  params: PhysicsParams;
  balls: BallPlacement[];
  shot: Shot;
  mode: 'aim' | 'edit';
  selected: number | null;
  target: number | null;
  prediction: SimResult | null;
  variations: { result: SimResult; color: string; label: string }[];
  phase: 'setup' | 'animating' | 'done';
  animT: number;
}

const st: State = {
  tableKey: '9ft',
  table: makeTable(TABLE_SPECS['9ft']),
  params: { ...DEFAULT_PARAMS },
  balls: [],
  shot: { ...DEFAULT_SHOT },
  mode: 'aim',
  selected: null,
  target: null,
  prediction: null,
  variations: [],
  phase: 'setup',
  animT: 0,
};
const R = () => st.params.R;

// ---------------- canvas ----------------
const canvas = $<HTMLCanvasElement>('table');
const ctx = canvas.getContext('2d')!;
let view = new View(st.table, 800, 400);
let dpr = 1;

function resize() {
  const r = canvas.getBoundingClientRect();
  dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(r.width * dpr);
  canvas.height = Math.round(r.height * dpr);
  view = new View(st.table, r.width, r.height);
  requestDraw();
}
new ResizeObserver(resize).observe(canvas);

let drawQueued = false;
function requestDraw() {
  if (drawQueued) return;
  drawQueued = true;
  requestAnimationFrame(() => {
    drawQueued = false;
    draw();
  });
}

function draw() {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const tgt = st.target != null ? potTarget() : null;
  if (st.phase === 'setup') {
    drawScene(ctx, view, st.balls, R(), {
      prediction: st.prediction,
      variations: st.variations,
      showCue: st.mode === 'aim' ? st.shot : null,
      selected: st.mode === 'edit' ? st.selected : st.target,
      aimTarget: tgt,
    });
  } else {
    drawScene(ctx, view, st.balls, R(), { prediction: st.prediction, animT: st.animT });
  }
}

// ---------------- simulation ----------------
function toBalls(list: BallPlacement[]): Ball[] {
  return list.map((b) => makeBall(b.id, b.x, b.y));
}

let simQueued = false;
function requestSim() {
  if (simQueued) return;
  simQueued = true;
  requestAnimationFrame(() => {
    simQueued = false;
    runSim();
  });
}

function runSim() {
  if (st.phase !== 'setup') return;
  if (!st.balls.some((b) => b.id === 0)) {
    st.prediction = null;
    st.variations = [];
    renderOutcome();
    requestDraw();
    return;
  }
  st.prediction = simulate(st.table, toBalls(st.balls), 0, st.shot, st.params);
  runVariations();
  renderOutcome();
  syncHash();
  save();
  requestDraw();
}

const VAR_COLORS = ['#4fc3f7', '#81c784', '#fff176', '#ffb74d', '#e57373'];
function runVariations() {
  const kind = $<HTMLSelectElement>('varSel').value;
  st.variations = [];
  const legend = $('varLegend');
  if (!kind) {
    legend.innerHTML = '';
    return;
  }
  const s = st.shot;
  let shots: { shot: Shot; label: string }[] = [];
  if (kind === 'tipY') shots = [-0.5, -0.25, 0, 0.25, 0.5].map((v) => ({ shot: { ...s, tipY: v }, label: v < 0 ? `draw ${-v}R` : v > 0 ? `follow ${v}R` : 'center' }));
  if (kind === 'tipX') shots = [-0.4, -0.2, 0, 0.2, 0.4].map((v) => ({ shot: { ...s, tipX: v }, label: v < 0 ? `left ${-v}R` : v > 0 ? `right ${v}R` : 'none' }));
  if (kind === 'speed') shots = [0.5, 0.75, 1, 1.5, 2].map((k) => ({ shot: { ...s, speed: Math.min(10, s.speed * k) }, label: `×${k}` }));
  if (kind === 'aim') shots = [-0.5, -0.25, 0, 0.25, 0.5].map((d) => ({ shot: { ...s, aimDeg: s.aimDeg + d }, label: `${d > 0 ? '+' : ''}${d}°` }));
  st.variations = shots.map((x, i) => ({
    result: simulate(st.table, toBalls(st.balls), 0, x.shot, st.params, { maxTime: 20 }),
    color: VAR_COLORS[i],
    label: x.label,
  }));
  legend.innerHTML = st.variations
    .map((v) => {
      const pk = v.result.final.filter((b) => b.state === 'pocketed' && b.id !== 0).map((b) => b.id);
      const scratch = v.result.final.find((b) => b.id === 0)?.state === 'pocketed';
      return `<span><i style="background:${v.color}"></i>${v.label}${pk.length ? ` ✓${pk.join(',')}` : ''}${scratch ? ' ✗scratch' : ''}</span>`;
    })
    .join('');
}

// ---------------- outcome readout ----------------
const rps = (w: number) => (w / (2 * Math.PI)).toFixed(1);
function renderOutcome() {
  const el = $('outcome');
  const p = st.prediction;
  if (!p) {
    el.innerHTML = st.balls.some((b) => b.id === 0) ? '' : 'Add a cue ball to start.';
    return;
  }
  const a = (st.shot.aimDeg * Math.PI) / 180;
  const w = p.strike.spin;
  // spin about the travel direction: topspin component = w · (−sin a, cos a)… projected
  const top = -w.x * Math.sin(a) + w.y * Math.cos(a);
  const parts: string[] = [];
  parts.push(
    `CB <b>${p.strike.ballSpeed.toFixed(2)} m/s</b> (${(p.strike.ballSpeed * 2.237).toFixed(1)} mph)` +
      ` · ${top >= 0 ? 'top' : 'back'}spin ${rps(Math.abs(top))} rps · side ${rps(Math.abs(w.z))} rps` +
      (Math.abs(p.strike.squirtDeg) > 0.005 ? ` · squirt ${Math.abs(p.strike.squirtDeg).toFixed(2)}°` : ''),
  );
  const c = contactSummary(p, 0);
  if (c)
    parts.push(
      `Hits <b>${c.objectBall}</b> · cut ${c.cutDeg.toFixed(1)}° · throw <b>${Math.abs(c.throwDeg).toFixed(2)}°</b> · OB ${c.objectSpeedOut.toFixed(2)} m/s`,
    );
  else parts.push('No ball contacted');
  const pots = p.events.filter((e) => e.type === 'pocket');
  const potStr = pots
    .map((e) => (e.type === 'pocket' ? (e.ball === 0 ? `<span class="bad">SCRATCH (${POCKET_NAMES[e.pocket]})</span>` : `<span class="good">${e.ball} → ${POCKET_NAMES[e.pocket]}</span>`) : ''))
    .join(', ');
  const rails = p.events.filter((e) => e.type === 'cushion' && e.ball === 0).length;
  parts.push(`${potStr || 'nothing pocketed'} · CB rails ${rails} · ${p.duration.toFixed(1)} s${p.truncated ? ' · (truncated)' : ''}`);
  el.innerHTML = parts.join('<br>');
}

// ---------------- shot controls ----------------
const aimInput = $<HTMLInputElement>('aimInput');
const tipCanvas = $<HTMLCanvasElement>('tipPicker');
const tipCtx = tipCanvas.getContext('2d')!;
const elev = $<HTMLInputElement>('elev');
const power = $<HTMLInputElement>('power');

function normAim(d: number) {
  return ((((d + 180) % 360) + 360) % 360) - 180;
}

function setShot(patch: Partial<Shot>) {
  Object.assign(st.shot, patch);
  st.shot.aimDeg = normAim(st.shot.aimDeg);
  syncShotUI();
  if (st.phase !== 'setup') backToSetup();
  requestSim();
}

function syncShotUI() {
  const s = st.shot;
  if (document.activeElement !== aimInput) aimInput.value = s.aimDeg.toFixed(2);
  const px = tipCanvas.width;
  drawTipPicker(tipCtx, px, s.tipX, s.tipY);
  const side = s.tipX === 0 ? '' : `${Math.abs(s.tipX).toFixed(2)}R ${s.tipX > 0 ? 'right' : 'left'}`;
  const vert = s.tipY === 0 ? '' : `${Math.abs(s.tipY).toFixed(2)}R ${s.tipY > 0 ? 'follow' : 'draw'}`;
  $('tipLabel').textContent = [vert, side].filter(Boolean).join(' · ') || 'center ball';
  elev.value = String(s.elevDeg);
  $('elevVal').textContent = `${s.elevDeg}°`;
  power.value = String(s.speed);
  const label = s.speed < 1 ? 'soft' : s.speed < 2.5 ? 'medium' : s.speed < 5 ? 'firm' : s.speed < 7 ? 'hard' : 'break';
  $('powerVal').textContent = `cue ${s.speed.toFixed(2)} m/s · ${label}`;
}

aimInput.addEventListener('change', () => {
  const v = parseFloat(aimInput.value);
  if (Number.isFinite(v)) setShot({ aimDeg: v });
});
document.querySelectorAll<HTMLButtonElement>('[data-aim]').forEach((b) =>
  b.addEventListener('click', () => setShot({ aimDeg: st.shot.aimDeg + parseFloat(b.dataset.aim!) })),
);
elev.addEventListener('input', () => setShot({ elevDeg: parseFloat(elev.value) }));
power.addEventListener('input', () => setShot({ speed: parseFloat(power.value) }));
$('tipReset').addEventListener('click', () => setShot({ tipX: 0, tipY: 0 }));

function capture(el: HTMLElement, e: PointerEvent) {
  try {
    el.setPointerCapture(e.pointerId);
  } catch {
    /* synthetic or already-released pointer */
  }
}

function tipFromEvent(e: PointerEvent) {
  const r = tipCanvas.getBoundingClientRect();
  const c = r.width / 2;
  const rad = r.width * 0.42;
  let x = (e.clientX - r.left - c) / rad;
  let y = -(e.clientY - r.top - c) / rad;
  const m = Math.hypot(x, y);
  const lim = 0.6;
  if (m > lim) {
    x *= lim / m;
    y *= lim / m;
  }
  const snap = (v: number) => (Math.abs(v) < 0.03 ? 0 : Math.round(v * 100) / 100);
  setShot({ tipX: snap(x), tipY: snap(y) });
}
tipCanvas.addEventListener('pointerdown', (e) => {
  capture(tipCanvas, e);
  tipFromEvent(e);
});
tipCanvas.addEventListener('pointermove', (e) => {
  if (e.buttons) tipFromEvent(e);
});

// ---------------- table interaction ----------------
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

function aimAt(x: number, y: number) {
  const cue = st.balls.find((b) => b.id === 0);
  if (!cue) return;
  if (Math.hypot(x - cue.x, y - cue.y) < R()) return;
  setShot({ aimDeg: (Math.atan2(y - cue.y, x - cue.x) * 180) / Math.PI });
}

/** keep a ball on the cloth and off its neighbours */
function settle(b: BallPlacement) {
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

let dragging: BallPlacement | null = null;
let dragOff: [number, number] = [0, 0];
canvas.addEventListener('pointerdown', (e) => {
  capture(canvas, e);
  const [x, y] = eventWorld(e);
  if (st.phase !== 'setup') backToSetup();
  if (st.mode === 'edit') {
    const b = ballAt(x, y);
    st.selected = b ? b.id : null;
    if (b) {
      dragging = b;
      dragOff = [b.x - x, b.y - y];
    }
    requestDraw();
  } else aimAt(x, y);
});
canvas.addEventListener('pointermove', (e) => {
  if (!e.buttons) return;
  const [x, y] = eventWorld(e);
  if (st.mode === 'edit' && dragging) {
    dragging.x = x + dragOff[0];
    dragging.y = y + dragOff[1];
    settle(dragging);
    requestSim();
  } else if (st.mode === 'aim') aimAt(x, y);
});
canvas.addEventListener('pointerup', () => {
  dragging = null;
});
canvas.addEventListener('dblclick', (e) => {
  const [x, y] = eventWorld(e);
  const b = ballAt(x, y);
  if (b && b.id !== 0) {
    st.target = b.id;
    $<HTMLSelectElement>('potBall').value = String(b.id);
    requestDraw();
  }
});

function setMode(m: 'aim' | 'edit') {
  st.mode = m;
  $('modeAim').classList.toggle('on', m === 'aim');
  $('modeEdit').classList.toggle('on', m === 'edit');
  canvas.style.cursor = m === 'aim' ? 'crosshair' : 'grab';
  requestDraw();
}
$('modeAim').addEventListener('click', () => setMode('aim'));
$('modeEdit').addEventListener('click', () => setMode('edit'));

// ---------------- animation ----------------
let raf = 0;
function shoot() {
  if (!st.prediction) runSim();
  if (!st.prediction) return;
  st.phase = 'animating';
  st.animT = 0;
  let last = performance.now();
  const step = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    st.animT += dt * ($<HTMLInputElement>('slowmo').checked ? 0.25 : 1);
    if (st.animT >= st.prediction!.duration) {
      st.animT = st.prediction!.duration;
      st.phase = 'done';
      draw();
      return;
    }
    draw();
    raf = requestAnimationFrame(step);
  };
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(step);
}
function backToSetup() {
  cancelAnimationFrame(raf);
  st.phase = 'setup';
  requestSim();
}
function playOn() {
  const p = st.prediction;
  if (!p) return;
  st.balls = p.final.filter((b) => b.state !== 'pocketed').map((b) => ({ id: b.id, x: b.x, y: b.y }));
  // a scratched cue ball comes back on the head spot (ball in hand)
  if (!st.balls.some((b) => b.id === 0)) {
    const cb = { id: 0, x: st.table.L / 4, y: st.table.W / 2 };
    st.balls.push(cb);
    settle(cb);
  }
  if (st.target != null && !st.balls.some((b) => b.id === st.target)) st.target = null;
  refreshBallSelects();
  backToSetup();
}
$('shootBtn').addEventListener('click', shoot);
$('resetBtn').addEventListener('click', backToSetup);
$('acceptBtn').addEventListener('click', playOn);

// ---------------- layout controls ----------------
const presetSel = $<HTMLSelectElement>('presetSel');
presetSel.innerHTML = PRESETS.map((p) => `<option value="${p.key}">${p.name}</option>`).join('');
$('presetBtn').addEventListener('click', () => {
  const p = PRESETS.find((x) => x.key === presetSel.value)!;
  const r = p.make(st.table, R());
  loadLayout(r.balls);
  setShot({ speed: DEFAULT_SHOT.speed, tipX: 0, tipY: 0, elevDeg: 0, ...r.shot });
  if (p.key === 'nine' || p.key === 'eight') {
    // break: straight at the head ball
    const cue = st.balls.find((b) => b.id === 0)!;
    const head = st.balls.reduce((a, b) => (b.id !== 0 && (a.id === 0 || b.x < a.x) ? b : a));
    setShot({ aimDeg: (Math.atan2(head.y - cue.y, head.x - cue.x) * 180) / Math.PI });
  } else autoAimFirst();
});

function loadLayout(balls: BallPlacement[]) {
  st.balls = balls.map((b) => ({ ...b }));
  st.selected = null;
  st.target = st.balls.find((b) => b.id !== 0)?.id ?? null;
  refreshBallSelects();
  backToSetup();
}

function autoAimFirst() {
  // aim the cue ball at the lowest ball (or the selected target) by ghost ball into its best pocket
  const cue = st.balls.find((b) => b.id === 0);
  const tgt = st.balls.find((b) => b.id === st.target);
  if (!cue || !tgt) return;
  const pk = bestPocket(cue, tgt);
  $<HTMLSelectElement>('potPocket').value = pk;
  ghostAim();
}

function bestPocket(cue: BallPlacement, ob: BallPlacement): PocketId {
  // smallest cut angle among pockets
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

const randSeed = $<HTMLInputElement>('randSeed');
function doRandom(newSeed: boolean) {
  if (newSeed) randSeed.value = String(Math.floor(Math.random() * 1e6));
  const n = Math.max(1, Math.min(15, parseInt($<HTMLInputElement>('randCount').value) || 3));
  loadLayout(randomLayout(st.table, R(), n, parseInt(randSeed.value) || 1));
  autoAimFirst();
}
$('randBtn').addEventListener('click', () => doRandom(true));
$('randSameBtn').addEventListener('click', () => doRandom(false));

const addSel = $<HTMLSelectElement>('addSel');
function refreshBallSelects() {
  const present = new Set(st.balls.map((b) => b.id));
  addSel.innerHTML = Array.from({ length: 16 }, (_, i) => i)
    .filter((i) => !present.has(i))
    .map((i) => `<option value="${i}">${i === 0 ? 'cue ball' : `${i}-ball`}</option>`)
    .join('');
  const pb = $<HTMLSelectElement>('potBall');
  pb.innerHTML = st.balls
    .filter((b) => b.id !== 0)
    .sort((a, b) => a.id - b.id)
    .map((b) => `<option value="${b.id}">${b.id}-ball</option>`)
    .join('');
  if (st.target != null) pb.value = String(st.target);
}
$('addBtn').addEventListener('click', () => {
  if (!addSel.value) return;
  const b = { id: parseInt(addSel.value), x: st.table.L / 2, y: st.table.W / 2 };
  st.balls.push(b);
  settle(b);
  st.selected = b.id;
  setMode('edit');
  refreshBallSelects();
  backToSetup();
});
function removeSelected() {
  if (st.selected == null) return;
  st.balls = st.balls.filter((b) => b.id !== st.selected);
  if (st.target === st.selected) st.target = null;
  st.selected = null;
  refreshBallSelects();
  backToSetup();
}
$('removeBtn').addEventListener('click', removeSelected);
$('clearBtn').addEventListener('click', () => {
  const cue = st.balls.find((b) => b.id === 0) ?? { id: 0, x: st.table.L / 4, y: st.table.W / 2 };
  loadLayout([cue]);
});

// ---------------- pot helper ----------------
const potPocket = $<HTMLSelectElement>('potPocket');
potPocket.innerHTML = (Object.keys(POCKET_NAMES) as PocketId[]).map((k) => `<option value="${k}">${POCKET_NAMES[k]}</option>`).join('');
$<HTMLSelectElement>('potBall').addEventListener('change', (e) => {
  st.target = parseInt((e.target as HTMLSelectElement).value);
  requestDraw();
});
potPocket.addEventListener('change', () => requestDraw());

function potTarget() {
  const p = st.table.pockets.find((q) => q.id === potPocket.value);
  return p ? pocketTarget(st.table, p) : null;
}
function ghostAim() {
  const cue = st.balls.find((b) => b.id === 0);
  const ob = st.balls.find((b) => b.id === st.target);
  const t = potTarget();
  if (!cue || !ob || !t) return;
  setShot({ aimDeg: ghostBallAim(makeBall(0, cue.x, cue.y), makeBall(ob.id, ob.x, ob.y), t, R()) });
  $('solveInfo').textContent = 'Ghost-ball aim: geometry only (no throw, squirt or swerve).';
}
$('ghostBtn').addEventListener('click', ghostAim);
$('solveBtn').addEventListener('click', () => {
  const t = potTarget();
  if (st.target == null || !t) return;
  const before = st.shot.aimDeg;
  const ghost = (() => {
    const cue = st.balls.find((b) => b.id === 0)!;
    const ob = st.balls.find((b) => b.id === st.target)!;
    return ghostBallAim(makeBall(0, cue.x, cue.y), makeBall(ob.id, ob.x, ob.y), t, R());
  })();
  const sol = solveAim(st.table, toBalls(st.balls), 0, st.target, t, st.shot, st.params);
  if (!sol.ok) {
    $('solveInfo').textContent = `Could not find a clean hit on the ${st.target}-ball (blocked or too thin?).`;
    setShot({ aimDeg: before });
    return;
  }
  setShot({ aimDeg: sol.aimDeg });
  const diff = sol.aimDeg - ghost;
  $('solveInfo').textContent = `Exact aim ${sol.aimDeg.toFixed(2)}° — ${Math.abs(diff).toFixed(2)}° ${diff > 0 ? 'CCW' : 'CW'} of the ghost-ball line, compensating throw + squirt for this spin and speed.`;
});

// ---------------- variations ----------------
$('varSel').addEventListener('change', () => backToSetup());

// ---------------- export / share ----------------
function scenario(): Scenario {
  return { version: 1, table: st.tableKey, balls: st.balls, shot: { ...st.shot }, params: diffParams() };
}
function diffParams(): Partial<PhysicsParams> | undefined {
  const d: Partial<PhysicsParams> = {};
  for (const k of Object.keys(DEFAULT_PARAMS) as (keyof PhysicsParams)[]) if (st.params[k] !== DEFAULT_PARAMS[k]) d[k] = st.params[k];
  return Object.keys(d).length ? d : undefined;
}
function caption() {
  const s = st.shot;
  return `ShotCoach · aim ${s.aimDeg.toFixed(1)}° · tip ${s.tipX.toFixed(2)},${s.tipY.toFixed(2)} · cue ${s.speed.toFixed(1)} m/s${s.elevDeg ? ` · elev ${s.elevDeg}°` : ''}`;
}
const info = $('exportInfo');
$('pngBtn').addEventListener('click', async () => {
  const blob = await exportPNG(st.table, st.balls, R(), st.prediction, st.shot, caption());
  download(blob, `shotcoach-${stamp()}.png`);
});
$('gifBtn').addEventListener('click', async () => {
  if (!st.prediction) return;
  const btn = $<HTMLButtonElement>('gifBtn');
  btn.disabled = true;
  try {
    const blob = await exportGIF(st.table, st.balls, R(), st.prediction, st.shot, caption(), (f) => (info.textContent = `Encoding GIF… ${Math.round(f * 100)}%`));
    download(blob, `shotcoach-${stamp()}.gif`);
    info.textContent = `GIF ready (${(blob.size / 1024).toFixed(0)} KB).`;
  } catch (err) {
    info.textContent = `GIF failed: ${(err as Error).message}`;
  } finally {
    btn.disabled = false;
  }
});
$('jsonBtn').addEventListener('click', () => {
  download(new Blob([toJSON(scenario())], { type: 'application/json' }), `shotcoach-${stamp()}.json`);
});
const fileInput = $<HTMLInputElement>('fileInput');
$('loadBtn').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', async () => {
  const f = fileInput.files?.[0];
  if (!f) return;
  try {
    applyScenario(fromJSON(await f.text()));
    info.textContent = `Loaded ${f.name}.`;
  } catch (err) {
    info.textContent = `Could not load: ${(err as Error).message}`;
  }
  fileInput.value = '';
});
$('linkBtn').addEventListener('click', async () => {
  const url = `${location.origin}${location.pathname}#${toHash(scenario())}`;
  try {
    await navigator.clipboard.writeText(url);
    info.textContent = 'Link copied — it reproduces this exact layout and shot.';
  } catch {
    info.textContent = url;
  }
});

function applyScenario(s: Scenario) {
  if (TABLE_SPECS[s.table]) setTable(s.table, false);
  st.params = { ...DEFAULT_PARAMS, ...(s.params ?? {}) };
  buildParamsUI();
  loadLayout(s.balls);
  setShot(s.shot);
  const cue = st.balls.find((b) => b.id === 0);
  const tgt = st.balls.find((b) => b.id === st.target);
  if (cue && tgt) potPocket.value = bestPocket(cue, tgt);
}

let hashTimer = 0;
function syncHash() {
  clearTimeout(hashTimer);
  hashTimer = window.setTimeout(() => history.replaceState(null, '', `#${toHash(scenario())}`), 300);
}
function save() {
  try {
    localStorage.setItem(STORE_KEY, toJSON(scenario()));
  } catch {
    /* storage full or disabled */
  }
}

// ---------------- table + physics params ----------------
const tableSel = $<HTMLSelectElement>('tableSel');
tableSel.innerHTML = Object.entries(TABLE_SPECS)
  .map(([k, v]) => `<option value="${k}">${v.name}</option>`)
  .join('');
tableSel.addEventListener('change', () => setTable(tableSel.value, true));
function setTable(key: string, rescale: boolean) {
  const old = st.table;
  st.tableKey = key;
  st.table = makeTable(TABLE_SPECS[key]);
  tableSel.value = key;
  if (rescale) for (const b of st.balls) {
    b.x *= st.table.L / old.L;
    b.y *= st.table.W / old.W;
  }
  resize();
  backToSetup();
}

const PARAM_UI: { key: keyof PhysicsParams; label: string; step: number; help?: string }[] = [
  { key: 'muRoll', label: 'Cloth rolling resistance', step: 0.001, help: 'lower = faster cloth (new Simonis ≈ 0.005–0.008)' },
  { key: 'muSlide', label: 'Cloth sliding friction', step: 0.01 },
  { key: 'muSpin', label: 'Spin (z) friction', step: 0.001 },
  { key: 'eBall', label: 'Ball-ball restitution', step: 0.01 },
  { key: 'ballFrictionB', label: 'Ball-ball friction (b)', step: 0.005, help: 'scales throw; higher for dirty balls' },
  { key: 'eCushion', label: 'Cushion restitution', step: 0.01 },
  { key: 'muCushion', label: 'Cushion friction', step: 0.01 },
  { key: 'endMass', label: 'Shaft end mass (kg)', step: 0.0005, help: 'squirt: ~0.008 standard, ~0.005 low-deflection' },
  { key: 'eTip', label: 'Tip restitution', step: 0.01 },
  { key: 'cueMass', label: 'Cue mass (kg)', step: 0.01 },
];
function buildParamsUI() {
  const box = $('paramsBox');
  box.innerHTML = '';
  for (const p of PARAM_UI) {
    const lab = document.createElement('label');
    lab.textContent = p.label;
    const inp = document.createElement('input');
    inp.type = 'number';
    inp.step = String(p.step);
    inp.value = String(st.params[p.key]);
    inp.addEventListener('change', () => {
      const v = parseFloat(inp.value);
      if (Number.isFinite(v) && v >= 0) {
        st.params[p.key] = v;
        backToSetup();
      }
    });
    box.append(lab, inp);
    if (p.help) {
      const s = document.createElement('small');
      s.textContent = p.help;
      box.append(s);
    }
  }
}
$('paramsReset').addEventListener('click', () => {
  st.params = { ...DEFAULT_PARAMS };
  buildParamsUI();
  backToSetup();
});

// ---------------- keyboard ----------------
window.addEventListener('keydown', (e) => {
  const tag = (e.target as HTMLElement).tagName;
  if (tag === 'INPUT' || tag === 'SELECT') return;
  const step = e.shiftKey ? 1 : e.altKey ? 0.01 : 0.1;
  if (e.key === 'ArrowLeft') setShot({ aimDeg: st.shot.aimDeg + step });
  else if (e.key === 'ArrowRight') setShot({ aimDeg: st.shot.aimDeg - step });
  else if (e.key === ' ') {
    e.preventDefault();
    st.phase === 'setup' ? shoot() : backToSetup();
  } else if (e.key === 'r' || e.key === 'R') backToSetup();
  else if (e.key === 'a' || e.key === 'A') setMode('aim');
  else if (e.key === 'm' || e.key === 'M') setMode('edit');
  else if (e.key === 'Delete' || e.key === 'Backspace') removeSelected();
  else return;
  e.preventDefault();
});

// ---------------- boot ----------------
buildParamsUI();
syncShotUI();
const fromLink = fromHash(location.hash);
let restored: Scenario | null = fromLink;
if (!restored) {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) restored = fromJSON(raw);
  } catch {
    restored = null;
  }
}
if (restored) applyScenario(restored);
else {
  const p = PRESETS.find((x) => x.key === 'cut30')!;
  presetSel.value = 'cut30';
  loadLayout(p.make(st.table, R()).balls);
  autoAimFirst();
}
