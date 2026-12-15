/** On-table controls: power bar, tip position, aim angle. */
import * as C from '../controller';
import { drawTipPicker } from '../render';
import { on, st } from '../state';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const SPEED_MIN = 0.2;
const SPEED_MAX = 9;
const GAMMA = 1.6; // more resolution at the soft end
const toFrac = (s: number) => Math.pow((s - SPEED_MIN) / (SPEED_MAX - SPEED_MIN), 1 / GAMMA);
const toSpeed = (f: number) => SPEED_MIN + (SPEED_MAX - SPEED_MIN) * Math.pow(Math.min(1, Math.max(0, f)), GAMMA);
const speedLabel = (s: number) => (s < 1 ? 'soft' : s < 2.5 ? 'medium' : s < 5 ? 'firm' : s < 7 ? 'hard' : 'break');

export function initHud() {
  // ---- power ----
  const power = $('power');
  const fill = power.querySelector<HTMLElement>('.fill')!;
  const lbl = power.querySelector<HTMLElement>('.lbl')!;
  const vertical = () => power.clientHeight > power.clientWidth;
  const setFromEvent = (e: PointerEvent) => {
    const r = power.getBoundingClientRect();
    const f = vertical() ? (r.bottom - e.clientY) / r.height : (e.clientX - r.left) / r.width;
    C.setShot({ speed: Math.round(toSpeed(f) * 100) / 100 });
  };
  power.addEventListener('pointerdown', (e) => {
    C.capture(power, e);
    setFromEvent(e);
  });
  power.addEventListener('pointermove', (e) => {
    if (e.buttons) setFromEvent(e);
  });

  // ---- tip ----
  const tip = $<HTMLCanvasElement>('tipPicker');
  const tctx = tip.getContext('2d')!;
  const sizeTip = () => {
    const d = window.devicePixelRatio || 1;
    const css = tip.getBoundingClientRect().width || 120;
    tip.width = tip.height = Math.round(css * d);
  };
  const tipFromEvent = (e: PointerEvent) => {
    const r = tip.getBoundingClientRect();
    const c = r.width / 2;
    const rad = r.width * 0.42;
    let x = (e.clientX - r.left - c) / rad;
    let y = -(e.clientY - r.top - c) / rad;
    const m = Math.hypot(x, y);
    if (m > 0.6) {
      x *= 0.6 / m;
      y *= 0.6 / m;
    }
    const snap = (v: number) => (Math.abs(v) < 0.03 ? 0 : Math.round(v * 100) / 100);
    C.setShot({ tipX: snap(x), tipY: snap(y) });
  };
  tip.addEventListener('pointerdown', (e) => {
    C.capture(tip, e);
    tipFromEvent(e);
  });
  tip.addEventListener('pointermove', (e) => {
    if (e.buttons) tipFromEvent(e);
  });
  tip.addEventListener('dblclick', () => C.setShot({ tipX: 0, tipY: 0 }));
  new ResizeObserver(() => {
    sizeTip();
    sync();
  }).observe(tip);

  // ---- angle ----
  const aim = $<HTMLInputElement>('aimInput');
  aim.addEventListener('change', () => {
    const v = parseFloat(aim.value);
    if (Number.isFinite(v)) C.setShot({ aimDeg: v });
  });
  document.querySelectorAll<HTMLButtonElement>('[data-aim]').forEach((b) =>
    b.addEventListener('click', () => C.setShot({ aimDeg: st.shot.aimDeg + parseFloat(b.dataset.aim!) })),
  );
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
    C.setShot({ aimDeg: st.shot.aimDeg - dx * 0.01 });
  });
  const endJog = () => (jogX = null);
  jog.addEventListener('pointerup', endJog);
  jog.addEventListener('pointercancel', endJog);

  function sync() {
    const s = st.shot;
    const f = toFrac(s.speed);
    if (vertical()) {
      fill.style.height = `${f * 100}%`;
      fill.style.width = '';
    } else {
      fill.style.width = `${f * 100}%`;
      fill.style.height = '';
    }
    lbl.textContent = `${s.speed.toFixed(1)} m/s · ${speedLabel(s.speed)}`;
    drawTipPicker(tctx, tip.width, s.tipX, s.tipY);
    if (document.activeElement !== aim) aim.value = s.aimDeg.toFixed(2);
  }
  on((t) => {
    if (t === 'shot') sync();
  });
  new ResizeObserver(sync).observe(power);
  sync();
}
