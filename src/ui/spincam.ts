/**
 * Spin cam: one ball magnified so its rotation (follow, draw, side, massé) is
 * easy to see. Set-up previews the cue ball's post-strike spin (slowed down);
 * playback follows the cue ball, or the ball last tapped.
 */
import * as C from '../controller';
import { omegaAt, qaxis, qmul, qnorm, type Quat } from '../physics/orientation';
import { positionAt } from '../physics/simulate';
import { DEFAULT_CUE_ORIENT, drawBallCam } from '../render';
import { on, st } from '../state';

const PREVIEW_SLOW = 0.04; // set-up preview turns at 4% of the real spin rate
const rps = (w: number) => (w / (2 * Math.PI)).toFixed(1);

export function initSpinCam() {
  const cv = document.getElementById('spinCam') as HTMLCanvasElement;
  const ctx = cv.getContext('2d')!;
  let previewQ: Quat = DEFAULT_CUE_ORIENT;
  let raf = 0;
  let last = 0;

  const visible = () => st.settings.spinCam && !!st.prediction && st.balls.some((b) => b.id === 0);

  function fit() {
    const d = window.devicePixelRatio || 1;
    const r = cv.getBoundingClientRect();
    const w = Math.round(r.width * d);
    const h = Math.round(r.height * d);
    if (cv.width !== w || cv.height !== h) {
      cv.width = w;
      cv.height = h;
    }
    return d;
  }

  /** velocity of a ball at time t from its path */
  function velocity(id: number, t: number): [number, number] {
    for (const s of st.prediction!.paths.get(id) ?? [])
      if (t >= s.t0 && t < s.t1) return [s.vx0 + s.ax * (t - s.t0), s.vy0 + s.ay * (t - s.t0)];
    return [0, 0];
  }

  function paint(t: number | null) {
    const show = visible();
    cv.hidden = !show;
    if (!show) return;
    const d = fit();
    const p = st.prediction!;
    const R = st.params.R;
    const id = t == null ? 0 : st.camBall;
    const w = cv.width;
    const h = cv.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);

    let omega: [number, number, number];
    let vel: [number, number];
    let q: Quat;
    let z = 0;
    let gone = false;
    const aim = (st.shot.aimDeg * Math.PI) / 180;
    if (t == null) {
      omega = [p.strike.spin.x, p.strike.spin.y, p.strike.spin.z];
      vel = [Math.cos(aim) * p.strike.ballSpeed, Math.sin(aim) * p.strike.ballSpeed];
      q = previewQ;
    } else {
      omega = omegaAt(p, id, t, R);
      vel = velocity(id, t);
      q = C.orientAt(id, t);
      const pos = positionAt(p, id, t);
      z = pos.z;
      gone = pos.pocketed;
    }
    const speed = Math.hypot(...vel);
    const dir: [number, number] = speed > 1e-3 ? [vel[0] / speed, vel[1] / speed] : [Math.cos(aim), Math.sin(aim)];
    const top = -omega[0] * dir[1] + omega[1] * dir[0]; // + = follow
    // the part of the horizontal spin that is not top/back: massé curl
    const curl = omega[0] * dir[0] + omega[1] * dir[1];

    const cx = w / 2;
    const cy = h * 0.42;
    const look = id === 0 ? { cueStyle: st.settings.cueStyle === 'white' ? ('dots' as const) : st.settings.cueStyle, orient: q } : { orient: q };
    if (gone) ctx.globalAlpha = 0.35;
    drawBallCam(ctx, C.tableView(), w, h, cx, cy, id, R, look, st.settings.spinArrows ? { w: omega, dir } : null);
    ctx.globalAlpha = 1;

    // readouts
    const fs = Math.max(9, Math.round(10 * d));
    ctx.font = `600 ${fs}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#8b949e';
    ctx.fillText(t == null ? 'spin preview' : id === 0 ? 'cue ball' : `${id}-ball`, cx, 4 * d);
    const lines: [string, string][] = [];
    lines.push([`${Math.abs(top) < 0.5 ? 'stun' : top > 0 ? 'follow' : 'draw'} ${rps(Math.abs(top))} rps`, top > 0.5 ? '#66bb6a' : top < -0.5 ? '#ffa726' : '#c9d1d9']);
    lines.push([`side ${rps(Math.abs(omega[2]))} rps${Math.abs(omega[2]) > 0.5 ? (omega[2] > 0 ? ' R' : ' L') : ''}`, '#4fc3f7']);
    if (Math.abs(curl) > 0.5) lines.push([`massé ${rps(Math.abs(curl))} rps`, '#ce93d8']);
    lines.push([gone ? 'off the table' : `${speed.toFixed(2)} m/s${z > 0.001 ? ` · air ${(z * 100).toFixed(1)} cm` : ''}`, '#c9d1d9']);
    let y = h - (lines.length * (fs + 2) + 4 * d);
    for (const [txt, col] of lines) {
      ctx.fillStyle = col;
      ctx.fillText(txt, cx, y);
      y += fs + 2;
    }
  }

  // set-up preview: turn the cue ball with its post-strike spin, slowed down
  function previewLoop(now: number) {
    raf = 0;
    if (st.phase !== 'setup' || !visible()) return;
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
    last = now;
    const s = st.prediction!.strike.spin;
    const w = Math.hypot(s.x, s.y, s.z);
    if (w > 1e-6) previewQ = qnorm(qmul(qaxis(s.x, s.y, s.z, w * dt * PREVIEW_SLOW), previewQ));
    paint(null);
    raf = requestAnimationFrame(previewLoop);
  }
  const kick = () => {
    if (!raf && st.phase === 'setup' && visible()) {
      last = 0;
      raf = requestAnimationFrame(previewLoop);
    }
  };

  // tap the cam to move it to the next corner of the table
  const corners = ['tr', 'br', 'bl', 'tl'];
  let corner = 0;
  cv.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    cv.classList.remove(corners[corner]);
    corner = (corner + 1) % corners.length;
    cv.classList.add(corners[corner]);
  });

  C.onFrame((t) => {
    paint(t);
    kick();
  });
  on((topic) => {
    if (topic === 'settings' || topic === 'cam' || topic === 'phase' || topic === 'sim') {
      if (topic === 'phase' && st.phase === 'setup') previewQ = DEFAULT_CUE_ORIENT;
      paint(st.phase === 'setup' ? null : st.animT);
      kick();
    }
  });
}
