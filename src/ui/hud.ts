/** Right-side control panel: tip position, cue elevation, power, fine aim. */
import * as C from '../controller';
import { drawElevation, drawTipPicker } from '../render';
import { on, st } from '../state';
import { clampElev, clampTip, snapTip, TIP_VIEW } from '../tip';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

import { speedLabel, toFrac, toSpeed } from '../power';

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
  // the picker is zoomed: its edge is the miscue limit, so the presets are spread out
  const tipRad = () => tip.getBoundingClientRect().width * 0.46;
  const tipPoint = (e: PointerEvent): [number, number] => {
    const r = tip.getBoundingClientRect();
    const c = r.width / 2;
    const k = TIP_VIEW / tipRad();
    return [(e.clientX - r.left - c) * k, -(e.clientY - r.top - c) * k];
  };
  /** a tap within ~12 px of a preset snaps to it */
  const snapR = () => (12 * TIP_VIEW) / tipRad();
  const setTip = ([x, y]: [number, number]) => {
    const round = (v: number) => Math.round(v * 100) / 100;
    C.setShot({ tipX: round(x), tipY: round(y) });
  };
  tip.addEventListener('pointerdown', (e) => {
    C.capture(tip, e);
    tipDragged = false;
    setTip(snapTip(...tipPoint(e), st.shot.elevDeg, snapR()));
  });
  tip.addEventListener('pointermove', (e) => {
    if (!e.buttons) return;
    tipDragged = true;
    setTip(clampTip(...tipPoint(e), st.shot.elevDeg));
  });
  tip.addEventListener('pointerup', (e) => {
    if (tipDragged) setTip(snapTip(...tipPoint(e), st.shot.elevDeg, snapR()));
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
    const d = window.devicePixelRatio || 1;
    const { r, px, py, len } = pivot();
    ectx.clearRect(0, 0, elev.width, elev.height);
    drawElevation(ectx, { x: 0, y: 0, w: elev.width, h: elev.height }, st.shot.elevDeg, (px - r.left) * d, (py - r.top) * d, len * d, d);
  }

  // ---- power (vertical) ----
  const power = $('power');
  const fill = power.querySelector<HTMLElement>('.fill')!;
  const lbl = power.querySelector<HTMLElement>('.lbl')!;
  const setFromEvent = (e: PointerEvent) => {
    const r = power.getBoundingClientRect();
    C.setShot({ speed: Math.round(toSpeed((r.bottom - e.clientY) / r.height, C.speedMax()) * 100) / 100 });
  };
  power.addEventListener('pointerdown', (e) => {
    C.capture(power, e);
    power.classList.add('dragging');
    setFromEvent(e);
  });
  const endPower = () => power.classList.remove('dragging');
  power.addEventListener('pointerup', endPower);
  power.addEventListener('pointercancel', endPower);
  power.addEventListener('pointermove', (e) => {
    if (e.buttons) setFromEvent(e);
  });

  // ---- fine aim jog: a strip dragged sideways, or a bar dragged up and down on a phone (style.css decides) ----
  const jog = $('jog');
  let jogAt: number | null = null;
  let jogUpright = false;
  const jogPos = (e: PointerEvent) => (jogUpright ? e.clientY : e.clientX);
  jog.addEventListener('pointerdown', (e) => {
    C.capture(jog, e);
    const r = jog.getBoundingClientRect();
    jogUpright = r.height > r.width;
    jogAt = jogPos(e);
  });
  jog.addEventListener('pointermove', (e) => {
    if (jogAt == null || !e.buttons) return;
    const d = jogPos(e) - jogAt;
    jogAt = jogPos(e);
    // right or down = clockwise
    if (d) C.aimManually(st.shot.aimDeg - d * 0.01);
  });
  const endJog = () => (jogAt = null);
  jog.addEventListener('pointerup', endJog);
  jog.addEventListener('pointercancel', endJog);

  // the tip dot eases to a new spot (drawing only; the shot already has the new value)
  const shown = { x: st.shot.tipX, y: st.shot.tipY };
  let tipRaf = 0;
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  function drawTip() {
    const s = st.shot;
    cancelAnimationFrame(tipRaf);
    const from = { ...shown };
    const dist = Math.hypot(s.tipX - from.x, s.tipY - from.y);
    if (reduceMotion?.matches || dist < 1e-3 || dist > 0.9) {
      shown.x = s.tipX;
      shown.y = s.tipY;
      drawTipPicker(tctx, tip.width, shown.x, shown.y, s.elevDeg);
      return;
    }
    const t0 = performance.now();
    const step = (now: number) => {
      const f = Math.min(1, (now - t0) / 120);
      const e = 1 - (1 - f) ** 3;
      shown.x = from.x + (st.shot.tipX - from.x) * e;
      shown.y = from.y + (st.shot.tipY - from.y) * e;
      drawTipPicker(tctx, tip.width, shown.x, shown.y, st.shot.elevDeg);
      if (f < 1) tipRaf = requestAnimationFrame(step);
    };
    tipRaf = requestAnimationFrame(step);
  }

  const tipVal = $('tipVal');
  const elevVal = $('elevVal');
  const powVal = $('powVal');
  // tip offsets are fractions of R: no leading zero (+.45 −.30), so the value fits beside its label
  const signed = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(2).replace(/^0/, '');
  const unit = document.createElement('small');
  unit.className = 'unit';
  unit.textContent = 'm/s';
  /**
   * Keep a card's value on its label's line, always at one size: the font is fitted to the
   * widest value the card can show (`widest`), not the current one, so the header never
   * changes height and the picker below it never moves as the value changes.
   */
  function fitValue(o: HTMLElement, widest: (string | Node)[][]) {
    const now = [...o.childNodes];
    o.style.fontSize = '';
    const h = o.parentElement!;
    const label = h.querySelector('b');
    const cs = getComputedStyle(h);
    const avail = h.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - (label?.offsetWidth ?? 0) - (parseFloat(cs.columnGap) || 0);
    let need = 0;
    for (const w of widest) {
      o.replaceChildren(...w.map((n) => (typeof n === 'string' ? n : n.cloneNode(true))));
      need = Math.max(need, o.scrollWidth);
    }
    o.replaceChildren(...now);
    if (need > avail && avail > 0) o.style.fontSize = `${parseFloat(getComputedStyle(o).fontSize) * ((avail * 0.97) / need)}px`;
  }
  function sync() {
    const s = st.shot;
    const f = toFrac(s.speed, C.speedMax());
    fill.style.height = `${f * 100}%`;
    power.style.setProperty('--f', String(f));
    power.title = `Power: drag (0.2–${C.speedMax()} m/s)`;
    lbl.textContent = `${s.speed.toFixed(1)} m/s · ${speedLabel(s.speed)}`;
    tipVal.textContent = s.tipX === 0 && s.tipY === 0 ? 'centre' : `${signed(s.tipX)} ${signed(s.tipY)}`;
    elevVal.textContent = `${s.elevDeg}°`;
    powVal.replaceChildren(`${s.speed.toFixed(1)} `, unit);
    fitValue(tipVal, [['centre'], ['−.88 −.88']]);
    fitValue(elevVal, [['90°']]);
    fitValue(powVal, [[`${C.speedMax().toFixed(1)} `, unit]]);
    powVal.title = speedLabel(s.speed);
    drawTip();
    drawElev();
  }
  on((t) => {
    // the bar's range changes between a break and ordinary shots
    if (t === 'shot' || t === 'game' || t === 'history') sync();
    if (t === 'viewport') {
      fit(tip);
      fit(elev);
      sync();
    }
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
