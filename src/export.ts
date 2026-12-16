import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import type { Shot } from './physics/collisions';
import type { SimResult } from './physics/simulate';
import type { Table } from './physics/table';
import { APP_BG, drawElevation, drawScene, drawTipPicker, View, type Overlay } from './render';
import { SPEED_MAX_BREAK, SPEED_MAX_SHOT, speedLabel, toFrac } from './power';

/** Per-frame decorations (cue style, orientation, spin, grid). t = null for the set-up frame. */
export type Look = (t: number | null) => Partial<Overlay>;
import type { BallPlacement } from './scenario';

export function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// ---- system share sheet (Web Share API level 2) ----
export const shareSupported = () => typeof navigator !== 'undefined' && typeof navigator.share === 'function';

export type ShareResult = 'shared' | 'cancelled' | 'unsupported' | 'needsTap';

/** Can this browser share these files through the OS share sheet? */
export function canShareFiles(files: File[]): boolean {
  try {
    return shareSupported() && !!navigator.canShare?.({ files });
  } catch {
    return false;
  }
}

/**
 * Open the share sheet with a file. 'needsTap': the browser wants a fresh tap
 * (the one that started a long export has expired); call again from a new tap.
 */
export async function shareFiles(files: File[]): Promise<ShareResult> {
  if (!canShareFiles(files)) return 'unsupported';
  try {
    await navigator.share({ files });
    return 'shared';
  } catch (err) {
    const name = (err as Error).name;
    if (name === 'AbortError') return 'cancelled';
    if (name === 'NotAllowedError') return 'needsTap';
    throw err;
  }
}

export function stamp() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** Export width in px: the widest iPhone screen (Pro Max, 1290 px), so images fill a phone at full sharpness. */
export const EXPORT_WIDTH = 1290;
/** GIF width: WeChat sends GIFs as plain files past some size (1290 px did, 480 px played); 720 px is the trial. */
export const GIF_WIDTH = 720;

/** Height of the strip under the table that shows the caption and the stroke (tip, elevation, power). */
const stripH = (width: number) => Math.round(width * 0.075);

/** The page background behind whatever was drawn (the table canvas itself is transparent around the table). */
function paintBehind(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.save();
  ctx.globalCompositeOperation = 'destination-over';
  ctx.fillStyle = APP_BG;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

/** Canvas and view for an export: the table on top, the stroke strip below. */
function frameSetup(table: Table, width: number, readBack = false) {
  const tableH = Math.round(width * ((table.W + 0.26) / (table.L + 0.26)));
  const height = tableH + stripH(width);
  const v = new View(table, width, tableH);
  v.fit(width, tableH, false);
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d', { willReadFrequently: readBack })!;
  return { v, c, ctx, height, tableH };
}

/** The stroke the shot was played with, drawn in the strip under the table. */
export function drawStrokeStrip(ctx: CanvasRenderingContext2D, y0: number, w: number, h: number, shot: Shot, caption: string) {
  ctx.fillStyle = APP_BG;
  ctx.fillRect(0, y0, w, h);
  ctx.fillStyle = 'rgba(255,255,255,0.07)';
  ctx.fillRect(0, y0, w, Math.max(1, h / 60));
  const cy = y0 + h / 2;
  const u = h / 10; // unit
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  // power (right): glass capsule with LED segments and a gold thumb
  const barW = w * 0.2;
  const barH = u * 2.6;
  const bx = w - barW - u * 3;
  const by = cy - barH / 2 - u * 1.5;
  // only a break goes past the ordinary 5 m/s range
  const f = toFrac(shot.speed, shot.speed > SPEED_MAX_SHOT ? SPEED_MAX_BREAK : SPEED_MAX_SHOT);
  ctx.save();
  ctx.fillStyle = '#0c1117';
  ctx.beginPath();
  ctx.roundRect(bx, by, barW, barH, barH / 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = Math.max(1, u * 0.15);
  ctx.stroke();
  const pad = u * 0.45;
  const g = ctx.createLinearGradient(bx, 0, bx + barW, 0);
  g.addColorStop(0, '#22c55e');
  g.addColorStop(0.35, '#a3e635');
  g.addColorStop(0.6, '#facc15');
  g.addColorStop(0.8, '#f97316');
  g.addColorStop(1, '#ef4444');
  ctx.fillStyle = g;
  const seg = u * 0.9;
  const gap = u * 0.3;
  const fillTo = bx + pad + (barW - 2 * pad) * f;
  for (let x = bx + pad; x < fillTo - 0.5; x += seg + gap) {
    ctx.beginPath();
    ctx.roundRect(x, by + pad, Math.min(seg, fillTo - x), barH - 2 * pad, u * 0.25);
    ctx.fill();
  }
  const gloss = ctx.createLinearGradient(0, by, 0, by + barH);
  gloss.addColorStop(0, 'rgba(255,255,255,0.22)');
  gloss.addColorStop(0.5, 'rgba(255,255,255,0)');
  ctx.fillStyle = gloss;
  ctx.beginPath();
  ctx.roundRect(bx, by, barW, barH, barH / 2);
  ctx.fill();
  const thumb = ctx.createLinearGradient(0, by - u * 0.4, 0, by + barH + u * 0.4);
  thumb.addColorStop(0, '#ffe08a');
  thumb.addColorStop(1, '#ffb81f');
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = u * 0.8;
  ctx.fillStyle = thumb;
  ctx.beginPath();
  ctx.roundRect(Math.max(bx, fillTo - u * 0.6), by - u * 0.4, u * 1.2, barH + u * 0.8, u * 0.6);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#eef2f6';
  ctx.font = `700 ${u * 2.6}px system-ui, sans-serif`;
  ctx.fillText(`${shot.speed.toFixed(1)} m/s`, bx, cy + u * 2.3);
  ctx.fillStyle = '#8a96a6';
  ctx.font = `600 ${u * 2.2}px system-ui, sans-serif`;
  ctx.textAlign = 'right';
  ctx.fillText(speedLabel(shot.speed), bx + barW, cy + u * 2.3);
  ctx.textAlign = 'left';

  // elevation (left of power): the HUD gauge, small
  const ue = u * 0.2;
  const L = u * 5.5;
  const ex = bx - u * 10;
  const ey = cy + u * 2.4;
  const box = { x: ex - L - u * 1.5, y: y0 + u * 0.8, w: L + u * 4, h: h - u * 1.6 };
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, box.w, box.h, u);
  ctx.fillStyle = 'rgba(255,255,255,0.03)';
  ctx.fill();
  ctx.clip();
  drawElevation(ctx, box, shot.elevDeg, ex, ey, L, ue, false);
  ctx.restore();
  ctx.fillStyle = '#eef2f6';
  ctx.font = `700 ${u * 2.6}px system-ui, sans-serif`;
  ctx.fillText(`${shot.elevDeg}°`, box.x + box.w + u * 0.8, cy - u * 1.5);

  // tip (left of elevation): the HUD picker, small
  const tr = u * 3.9;
  const size = tr / 0.46;
  const tx = box.x - u * 2 - tr;
  ctx.save();
  ctx.translate(tx - size / 2, cy - size / 2);
  drawTipPicker(ctx, size, shot.tipX, shot.tipY, shot.elevDeg, { clear: false, presets: false });
  ctx.restore();

  // caption (left), clipped before the tip
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, y0, tx - tr - u * 2, h);
  ctx.clip();
  ctx.fillStyle = '#eef2f6';
  ctx.font = `600 ${u * 3}px system-ui, sans-serif`;
  ctx.fillText(caption, u * 2.5, cy);
  ctx.restore();
}

/** Landscape still of the set-up with the shot's paths and its stroke, at a fixed resolution. */
export async function exportPNG(
  table: Table,
  balls: BallPlacement[],
  R: number,
  prediction: SimResult | null,
  shot: Shot,
  caption: string,
  look: Look = () => ({}),
  width = EXPORT_WIDTH,
): Promise<Blob> {
  const { v, c, ctx, height, tableH } = frameSetup(table, width);
  drawScene(ctx, v, balls, R, { ...look(null), prediction, showCue: shot });
  paintBehind(ctx, c.width, c.height);
  drawStrokeStrip(ctx, tableH, width, height - tableH, shot, caption);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('PNG encode failed'))), 'image/png'));
}

/**
 * Animated GIF: ~0.8 s of the set-up with the aim, then the shot (time-lapsed if
 * longer than maxSeconds), then a hold on the result. The stroke strip is on
 * every frame. Each frame after the first stores only the pixels that changed.
 */
export async function exportGIF(
  table: Table,
  balls: BallPlacement[],
  R: number,
  sim: SimResult,
  shot: Shot,
  caption: string,
  look: Look,
  onProgress: (f: number) => void,
  opts: { width?: number; fps?: number; maxSeconds?: number } = {},
): Promise<Blob> {
  const width = opts.width ?? GIF_WIDTH;
  const fps = opts.fps ?? 15;
  const maxSeconds = opts.maxSeconds ?? 6;
  const { v, ctx, height, tableH } = frameSetup(table, width, true);

  const playSecs = Math.min(sim.duration, maxSeconds);
  const timeScale = sim.duration / Math.max(playSecs, 1e-6);
  const nPlay = Math.max(2, Math.ceil(playSecs * fps));
  const delay = Math.round(1000 / fps);

  const scene = (o: Partial<Overlay>) => {
    drawScene(ctx, v, balls, R, o);
    paintBehind(ctx, width, height);
    drawStrokeStrip(ctx, tableH, width, height - tableH, shot, caption);
  };
  type Frame = { draw: () => void; delay: number };
  const frames: Frame[] = [];
  frames.push({ draw: () => scene({ ...look(null), prediction: sim, showCue: shot }), delay: 900 });
  for (let i = 0; i <= nPlay; i++) {
    const t = Math.min(sim.duration, (i / nPlay) * playSecs * timeScale);
    frames.push({ draw: () => scene({ ...look(t), prediction: sim, animT: t }), delay });
  }
  const end = sim.duration;
  frames.push({ draw: () => scene({ ...look(end), prediction: sim, animT: end }), delay: 1800 });

  // 63 colours from the set-up frame (every ball and the table), plus one transparent slot
  frames[0].draw();
  const palette = quantize(ctx.getImageData(0, 0, width, height).data, 63, { format: 'rgb444' });
  const TRANSPARENT = palette.length;
  palette.push([0, 0, 0]);
  const gif = GIFEncoder();
  let prev: Uint8Array | null = null;
  for (let i = 0; i < frames.length; i++) {
    frames[i].draw();
    const index = applyPalette(ctx.getImageData(0, 0, width, height).data, palette.slice(0, TRANSPARENT), 'rgb444');
    if (!prev) {
      gif.writeFrame(index, width, height, { palette, delay: frames[i].delay, dispose: 1 } as never); // gifenc's types omit dispose / transparentIndex
    } else {
      // unchanged pixels show the previous frame through
      const diff = new Uint8Array(index.length);
      for (let k = 0; k < index.length; k++) diff[k] = index[k] === prev[k] ? TRANSPARENT : index[k];
      gif.writeFrame(diff, width, height, { delay: frames[i].delay, transparent: true, transparentIndex: TRANSPARENT, dispose: 1 } as never);
    }
    prev = index;
    if (i % 5 === 0) {
      onProgress(i / frames.length);
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  gif.finish();
  onProgress(1);
  return new Blob([gif.bytes()], { type: 'image/gif' });
}
