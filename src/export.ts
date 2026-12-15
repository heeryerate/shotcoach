import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import type { Shot } from './physics/collisions';
import type { SimResult } from './physics/simulate';
import type { Table } from './physics/table';
import { drawScene, View, type Overlay } from './render';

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
export async function shareFiles(files: File[], title: string): Promise<ShareResult> {
  if (!canShareFiles(files)) return 'unsupported';
  try {
    await navigator.share({ files, title });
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

/** Landscape still of the set-up with the predicted paths, at a fixed resolution. */
export async function exportPNG(
  table: Table,
  balls: BallPlacement[],
  R: number,
  prediction: SimResult | null,
  shot: Shot,
  caption: string,
  look: Look = () => ({}),
  width = 1600,
): Promise<Blob> {
  const v = new View(table, width, 10);
  const height = Math.round(width * ((table.W + 0.26) / (table.L + 0.26)));
  v.fit(width, height, false);
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d')!;
  drawScene(ctx, v, balls, R, { ...look(null), prediction, showCue: shot, caption });
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('PNG encode failed'))), 'image/png'));
}

/**
 * Animated GIF: ~0.8 s of the set-up with the aim, then the shot in real time
 * (time-lapsed if longer than maxSeconds), then a hold on the result.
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
  const width = opts.width ?? 600;
  const fps = opts.fps ?? 20;
  const maxSeconds = opts.maxSeconds ?? 10;
  const height = Math.round(width * ((table.W + 0.26) / (table.L + 0.26)));
  const v = new View(table, width, height);
  v.fit(width, height, false);
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;

  const playSecs = Math.min(sim.duration, maxSeconds);
  const timeScale = sim.duration / Math.max(playSecs, 1e-6);
  const nPlay = Math.max(2, Math.ceil(playSecs * fps));
  const delay = Math.round(1000 / fps);

  type Frame = { draw: () => void; delay: number };
  const frames: Frame[] = [];
  frames.push({ draw: () => drawScene(ctx, v, balls, R, { ...look(null), prediction: sim, showCue: shot, caption }), delay: 900 });
  for (let i = 0; i <= nPlay; i++) {
    const t = Math.min(sim.duration, (i / nPlay) * playSecs * timeScale);
    frames.push({ draw: () => drawScene(ctx, v, balls, R, { ...look(t), prediction: sim, animT: t, caption }), delay });
  }
  const end = sim.duration;
  frames.push({ draw: () => drawScene(ctx, v, balls, R, { ...look(end), prediction: sim, animT: end, caption }), delay: 1800 });

  // palette from a frame that contains every ball and the table colours
  frames[0].draw();
  const palette = quantize(ctx.getImageData(0, 0, width, height).data, 128, { format: 'rgb444' });
  const gif = GIFEncoder();
  for (let i = 0; i < frames.length; i++) {
    frames[i].draw();
    const data = ctx.getImageData(0, 0, width, height).data;
    const index = applyPalette(data, palette, 'rgb444');
    gif.writeFrame(index, width, height, { palette, delay: frames[i].delay });
    if (i % 5 === 0) {
      onProgress(i / frames.length);
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  gif.finish();
  onProgress(1);
  return new Blob([gif.bytes()], { type: 'image/gif' });
}
