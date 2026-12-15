/** Right-side control panel: tip position, cue elevation, power, fine aim. */
import * as C from '../controller';
import { drawTipPicker } from '../render';
import { on, st } from '../state';
import { clampElev, clampTip, snapTip } from '../tip';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const SPEED_MIN = 0.2;
const SPEED_MAX = 9;
const GAMMA = 1.6; // more resolution at the soft end
const toFrac = (s: number) => Math.pow((s - SPEED_MIN) / (SPEED_MAX - SPEED_MIN), 1 / GAMMA);
const toSpeed = (f: number) => SPEED_MIN + (SPEED_MAX - SPEED_MIN) * Math.pow(Math.min(1, Math.max(0, f)), GAMMA);
const speedLabel = (s: number) => (s < 1 ? 'soft' : s < 2.5 ? 'medium' : s < 5 ? 'firm' : s < 7 ? 'hard' : 'break');

/** Fit a canvas's backing store to its CSS size. */
function fit(cv: HTMLCanvasElement) {
  const d = window.devicePixelRatio || 1;
  const r = cv.getBoundingClientRect();
  cv.width = Math.max(1, Math.round(r.width * d));
  cv.height = Math.max(1, Math.round(r.height * d));
}

/** Two taps within 300 ms (dblclick is unreliable on touch screens). */
function onDoubleTap(el: HTMLElement, fn: () => void) {
  let last = 0;
  el.addEventListener('pointerdown', () => {
    const now = performance.now();
    if (now - last < 300) {
      last = 0;
      fn();
    } else last = now;
  });
}

export function initHud() {
  // ---- tip: tap snaps to a preset, drag gives any point ----
  const tip = $<HTMLCanvasElement>('tipPicker');
  const tctx = tip.getContext('2d')!;
  let tipDragged = false;
  const tipPoint = (e: PointerEvent): [number, number] => {
    const r = tip.getBoundingClientRect();
    const c = r.width / 2;
    const rad = r.width * 0.42;
    return [(e.clientX - r.left - c) / rad, -(e.clientY - r.top - c) / rad];
  };
  const setTip = ([x, y]: [number, number]) => {
    const round = (v: number) => Math.round(v * 100) / 100;
    C.setShot({ tipX: round(x), tipY: round(y) });
  };
  tip.addEventListener('pointerdown', (e) => {
    C.capture(tip, e);
    tipDragged = false;
    setTip(snapTip(...tipPoint(e), st.shot.elevDeg));
  });
  tip.addEventListener('pointermove', (e) => {
    if (!e.buttons) return;
    tipDragged = true;
    setTip(clampTip(...tipPoint(e), st.shot.elevDeg));
  });
  tip.addEventListener('pointerup', (e) => {
    if (tipDragged) setTip(snapTip(...tipPoint(e), st.shot.elevDeg));
  });
  onDoubleTap(tip, () => C.setShot({ tipX: 0, tipY: 0 }));

  // ---- elevation: quarter arc, cue pivoting on the ball ----
  const elev = $<HTMLCanvasElement>('elevGauge');
  const ectx = elev.getContext('2d')!;
  const pivot = () => {
    const r = elev.getBoundingClientRect();
    return { r, px: r.left + r.width * 0.86, py: r.top + r.height * 0.84, len: Math.min(r.width * 0.74, r.height * 0.72) };
  };
  const elevFromEvent = (e: PointerEvent) => {
    const { px, py } = pivot();
    const a = (Math.atan2(py - e.clientY, px - e.clientX) * 180) / Math.PI;
    const v = clampElev(a < 2 ? 0 : a);
    if (v !== st.shot.elevDeg) C.setShot({ elevDeg: v });
  };
  elev.addEventListener('pointerdown', (e) => {
    C.capture(elev, e);
    elevFromEvent(e);
  });
  elev.addEventListener('pointermove', (e) => {
    if (e.buttons) elevFromEvent(e);
  });
  onDoubleTap(elev, () => C.setShot({ elevDeg: 0 }));

  function drawElev() {
    const w = elev.width;
    const h = elev.height;
    const d = window.devicePixelRatio || 1;
    const { r, px, py, len } = pivot();
    const ox = (px - r.left) * d;
    const oy = (py - r.top) * d;
    const L = len * d;
    const th = (st.shot.elevDeg * Math.PI) / 180;
    ectx.clearRect(0, 0, w, h);
    // arc and ticks
    ectx.strokeStyle = '#3a4350';
    ectx.lineWidth = 1 * d;
    ectx.beginPath();
    ectx.arc(ox, oy, L, Math.PI, Math.PI * 1.5);
    ectx.stroke();
    ectx.fillStyle = '#8b949e';
    ectx.font = `${9 * d}px system-ui, sans-serif`;
    ectx.textAlign = 'center';
    ectx.textBaseline = 'middle';
    for (const k of [0, 15, 30, 45, 60, 75, 90]) {
      const a = (k * Math.PI) / 180;
      const cx = ox - Math.cos(a) * L;
      const cy = oy - Math.sin(a) * L;
      ectx.beginPath();
      ectx.moveTo(cx, cy);
      ectx.lineTo(ox - Math.cos(a) * (L - 5 * d), oy - Math.sin(a) * (L - 5 * d));
      ectx.stroke();
      if (k % 30 === 0) ectx.fillText(String(k), ox - Math.cos(a) * (L + 8 * d), oy - Math.sin(a) * (L + 8 * d));
    }
    // cloth line and ball
    const br = 7 * d;
    ectx.strokeStyle = '#2e7d32';
    ectx.lineWidth = 2 * d;
    ectx.beginPath();
    ectx.moveTo(4 * d, oy + br);
    ectx.lineTo(w - 2 * d, oy + br);
    ectx.stroke();
    ectx.fillStyle = '#f8f6ee';
    ectx.beginPath();
    ectx.arc(ox, oy, br, 0, Math.PI * 2);
    ectx.fill();
    // cue stick
    const tx = ox - Math.cos(th) * (br + 2 * d);
    const ty = oy - Math.sin(th) * (br + 2 * d);
    ectx.strokeStyle = '#c8a26a';
    ectx.lineCap = 'round';
    ectx.lineWidth = 4 * d;
    ectx.beginPath();
    ectx.moveTo(tx, ty);
    ectx.lineTo(ox - Math.cos(th) * L * 0.95, oy - Math.sin(th) * L * 0.95);
    ectx.stroke();
    ectx.strokeStyle = '#5c9ded';
    ectx.lineWidth = 4 * d;
    ectx.beginPath();
    ectx.moveTo(tx, ty);
    ectx.lineTo(tx - Math.cos(th) * 3 * d, ty - Math.sin(th) * 3 * d);
    ectx.stroke();
    ectx.lineCap = 'butt';
    // readout
    ectx.fillStyle = '#e6edf3';
    ectx.font = `700 ${13 * d}px system-ui, sans-serif`;
    ectx.textAlign = 'right';
    ectx.textBaseline = 'top';
    ectx.fillText(`${st.shot.elevDeg}°`, w - 3 * d, 3 * d);
  }

  // ---- power (vertical) ----
  const power = $('power');
  const fill = power.querySelector<HTMLElement>('.fill')!;
  const lbl = power.querySelector<HTMLElement>('.lbl')!;
  const setFromEvent = (e: PointerEvent) => {
    const r = power.getBoundingClientRect();
    C.setShot({ speed: Math.round(toSpeed((r.bottom - e.clientY) / r.height) * 100) / 100 });
  };
  power.addEventListener('pointerdown', (e) => {
    C.capture(power, e);
    setFromEvent(e);
  });
  power.addEventListener('pointermove', (e) => {
    if (e.buttons) setFromEvent(e);
  });

  // ---- fine aim jog ----
  const jog = $('jog');
  let jogX: number | null = null;
  jog.addEventListener('pointerdown', (e) => {
    C.capture(jog, e);
    jogX = e.clientX;
  });
  jog.addEventListener('pointermove', (e) => {
    if (jogX == null || !e.buttons) return;
    const dx = e.clientX - jogX;
    jogX = e.clientX;
    if (dx) C.aimManually(st.shot.aimDeg - dx * 0.01);
  });
  const endJog = () => (jogX = null);
  jog.addEventListener('pointerup', endJog);
  jog.addEventListener('pointercancel', endJog);

  function sync() {
    const s = st.shot;
    fill.style.height = `${toFrac(s.speed) * 100}%`;
    lbl.textContent = `${s.speed.toFixed(1)} m/s · ${speedLabel(s.speed)}`;
    drawTipPicker(tctx, tip.width, s.tipX, s.tipY, s.elevDeg);
    drawElev();
  }
  on((t) => {
    if (t === 'shot') sync();
  });
  const ro = new ResizeObserver(() => {
    fit(tip);
    fit(elev);
    sync();
  });
  ro.observe(tip);
  ro.observe(elev);
  sync();
}
