import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import type { Shot } from './physics/collisions';
import type { SimResult } from './physics/simulate';
import type { Table } from './physics/table';
import { drawScene, View, type Overlay } from './render';
import { speedLabel, toFrac } from './power';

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
  ctx.fillStyle = '#0d1117';
  ctx.fillRect(0, y0, w, h);
  const cy = y0 + h / 2;
  const u = h / 10; // unit
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  // power bar (right)
  const barW = w * 0.2;
  const barH = u * 2.4;
  const bx = w - barW - u * 3;
  const by = cy - barH / 2 - u * 1.4;
  const f = toFrac(shot.speed);
  const g = ctx.createLinearGradient(bx, 0, bx + barW, 0);
  g.addColorStop(0, '#3fa34d');
  g.addColorStop(0.55, '#e3c13b');
  g.addColorStop(1, '#d9453a');
  ctx.fillStyle = '#21262d';
  ctx.fillRect(bx, by, barW, barH);
  ctx.fillStyle = g;
  ctx.fillRect(bx, by, barW * f, barH);
  ctx.fillStyle = '#c9d1d9';
  ctx.font = `600 ${u * 2.6}px system-ui, sans-serif`;
  ctx.fillText(`${shot.speed.toFixed(1)} m/s · ${speedLabel(shot.speed)}`, bx, cy + u * 2.2);

  // elevation (left of the power bar): cue on a ball, with the angle
  const ex = bx - u * 9;
  const ey = cy + u * 2.6;
  const br = u * 1.4;
  const L = u * 5.5;
  ctx.strokeStyle = '#3a4350';
  ctx.lineWidth = Math.max(1, u * 0.25);
  ctx.beginPath();
  ctx.arc(ex, ey, L, Math.PI, Math.PI * 1.5);
  ctx.stroke();
  ctx.strokeStyle = '#2e7d32';
  ctx.beginPath();
  ctx.moveTo(ex - L - u, ey + br);
  ctx.lineTo(ex + u * 2, ey + br);
  ctx.stroke();
  ctx.fillStyle = '#f8f6ee';
  ctx.beginPath();
  ctx.arc(ex, ey, br, 0, Math.PI * 2);
  ctx.fill();
  const th = (shot.elevDeg * Math.PI) / 180;
  ctx.strokeStyle = '#c8a26a';
  ctx.lineCap = 'round';
  ctx.lineWidth = u * 0.9;
  ctx.beginPath();
  ctx.moveTo(ex - Math.cos(th) * (br + u * 0.6), ey - Math.sin(th) * (br + u * 0.6));
  ctx.lineTo(ex - Math.cos(th) * L, ey - Math.sin(th) * L);
  ctx.stroke();
  ctx.lineCap = 'butt';
  ctx.fillStyle = '#c9d1d9';
  ctx.font = `600 ${u * 2.6}px system-ui, sans-serif`;
  ctx.textAlign = 'left';
  ctx.fillText(`${shot.elevDeg}°`, ex + u * 2.4, cy - u * 1.6);

  // tip (left of elevation): cue ball with the contact point
  const tx = ex - L - u * 6;
  const tr = u * 3.9;
  ctx.fillStyle = '#f8f6ee';
  ctx.beginPath();
  ctx.arc(tx, cy, tr, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,0.18)';
  ctx.lineWidth = Math.max(1, u * 0.2);
  ctx.beginPath();
  ctx.moveTo(tx - tr, cy);
  ctx.lineTo(tx + tr, cy);
  ctx.moveTo(tx, cy - tr);
  ctx.lineTo(tx, cy + tr);
  ctx.stroke();
  ctx.fillStyle = '#1f6feb';
  ctx.beginPath();
  ctx.arc(tx + shot.tipX * tr, cy - shot.tipY * tr, u * 0.8, 0, Math.PI * 2);
  ctx.fill();

  // caption (left), clipped before the tip
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, y0, tx - tr - u * 2, h);
  ctx.clip();
  ctx.fillStyle = '#e6edf3';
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
