import { DEFAULT_PARAMS, type PhysicsParams } from './physics/params';
import type { Shot } from './physics/collisions';
import type { SimResult } from './physics/simulate';
import { makeTable, TABLE_SPECS, type PocketId, type Table } from './physics/table';
import type { GenMode, GenSet } from './generator';
import type { CueStyle } from './render';
import { DEFAULT_SHOT, type BallPlacement } from './scenario';
import type { OrientationTrack } from './physics/orientation';
import type { PhysicsPreset } from './physicsPresets';

export interface Settings {
  tableKey: string;
  cueStyle: CueStyle;
  rotatingMarks: boolean;
  spinArrows: boolean;
  tipDot: boolean;
  grid: boolean;
  playback: number;
}

export const DEFAULT_SETTINGS: Settings = {
  tableKey: '9ft',
  cueStyle: 'dots',
  rotatingMarks: true,
  spinArrows: false,
  tipDot: true,
  grid: false,
  playback: 1,
};

export interface State {
  table: Table;
  params: PhysicsParams;
  /** name of the physics preset the params came from */
  presetName: string;
  userPresets: PhysicsPreset[];
  balls: BallPlacement[];
  shot: Shot;
  mode: 'aim' | 'edit';
  selected: number | null;
  /** pot-helper target ball and pocket */
  target: number | null;
  pocket: PocketId;
  prediction: SimResult | null;
  cueTrack: OrientationTrack | null;
  phase: 'setup' | 'animating' | 'done';
  animT: number;
  settings: Settings;
  gen: { set: GenSet; mode: GenMode; seed: number; note: string };
  solveInfo: string;
}

export const st: State = {
  table: makeTable(TABLE_SPECS['9ft']),
  params: { ...DEFAULT_PARAMS },
  presetName: 'Standard',
  userPresets: [],
  balls: [],
  shot: { ...DEFAULT_SHOT },
  mode: 'aim',
  selected: null,
  target: null,
  pocket: 'TR',
  prediction: null,
  cueTrack: null,
  phase: 'setup',
  animT: 0,
  settings: { ...DEFAULT_SETTINGS },
  gen: { set: 'three', mode: 'best', seed: 1, note: '' },
  solveInfo: '',
};

/** What changed; UI modules re-render the parts they care about. */
export type Topic = 'shot' | 'layout' | 'params' | 'settings' | 'sim' | 'phase' | 'mode' | 'gen' | 'presets' | 'tools';
type Listener = (t: Topic) => void;
const listeners = new Set<Listener>();
export function on(fn: Listener) {
  listeners.add(fn);
}
export function emit(t: Topic) {
  for (const fn of listeners) fn(t);
}

// ---- persistence ----
export const KEYS = { scenario: 'shotcoach.v1', settings: 'shotcoach.settings', gen: 'shotcoach.gen', preset: 'shotcoach.activePreset' };

export function loadJSON<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
export function saveJSON(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* storage unavailable */
  }
}
