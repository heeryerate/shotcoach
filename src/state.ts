import { DEFAULT_PARAMS, type PhysicsParams } from './physics/params';
import type { Shot } from './physics/collisions';
import type { SimResult } from './physics/simulate';
import { makeTable, TABLE_SPECS, type PocketId, type Table } from './physics/table';
import type { BallCount, GenMode, GenSet } from './generator';
import type { CueStyle } from './render';
import { DEFAULT_SHOT, type BallPlacement, type NineRack } from './scenario';
import type { OrientationTrack } from './physics/orientation';
import type { PotOption } from './physics/analysis';
import type { CueBlock } from './physics/cue';
import type { PhysicsPreset } from './physicsPresets';
import type { GameState, Verdict } from './rules';

export type GridStyle = 'off' | 'diamond' | 'diagonal' | 'both';

export interface Settings {
  tableKey: string;
  cueStyle: CueStyle;
  rotatingMarks: boolean;
  spinArrows: boolean;
  /** cloth grid: lines between the diamonds, 45° diagonals through them, or both */
  grid: GridStyle;
  /** preview only the cue ball's path up to the first ball it touches */
  firstContactOnly: boolean;
  /** cloth colour: green (reference "game" images) or blue (reference "real" images) */
  cloth: 'green' | 'blue';
  /** 9-ball rack: traditional / APA (1 on the foot spot) or WPA 2025 (9 on the foot spot) */
  nineRack: NineRack;
  playback: number;
  /** numbers and stripes turn with the balls */
  rotateObjects: boolean;
  /** with a target and pocket chosen, re-aim so tip/power/elevation changes keep the pot */
  keepPotLine: boolean;
  /** each new position aims at the lowest legal ball (a pot of it when one is makeable) */
  autoAim: boolean;
  /** deal the generator's next layout when no object ball is left */
  autoNext: boolean;
  /** APA rules: auto picks 8-ball for 8-ball layouts, rotation (9-ball) otherwise */
  rules: 'auto' | '8' | '9' | 'off';
  /** 1 = solo practice, 2 = two players alternating */
  players: 1 | 2;
  /** APA 9e: jumping the cue ball over a ball is a foul */
  jumpFoul: boolean;
  /** bumped when defaults change in a way saved settings should pick up */
  settingsVersion: number;
}

export const DEFAULT_SETTINGS: Settings = {
  tableKey: '9ft',
  cueStyle: 'dots',
  rotatingMarks: true,
  spinArrows: true,
  grid: 'off',
  firstContactOnly: false,
  cloth: 'green',
  nineRack: 'traditional',
  playback: 1,
  rotateObjects: true,
  keepPotLine: true,
  autoAim: true,
  autoNext: true,
  rules: 'auto',
  players: 1,
  jumpFoul: false,
  settingsVersion: 5,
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
  /** target ball (double-tap) and the pocket it is being sent to */
  target: number | null;
  pocket: PocketId;
  /** pockets the target can be potted in with the current stroke (shown until one is chosen) */
  potOptions: PotOption[] | null;
  /** target + pocket fixed: the aim follows stroke changes when keepPotLine is on */
  potLock: { target: number; pocket: PocketId } | null;
  prediction: SimResult | null;
  /** the shot last played (its start position, stroke and result): what PNG / GIF / JSON export */
  lastShot: { tableKey: string; balls: BallPlacement[]; shot: Shot; result: SimResult } | null;
  /** playing the latest shot again (display only; the live set-up is untouched) */
  replay: { t: number } | null;
  /** per-ball orientation tracks for the current prediction (built lazily) */
  tracks: Map<number, OrientationTrack>;
  /** the cue stick would hit a ball: shot not allowed */
  cueBlock: CueBlock | null;
  phase: 'setup' | 'animating';
  animT: number;
  settings: Settings;
  gen: { set: GenSet; mode: GenMode; seed: number; note: string; count: BallCount };
  /** generator set the current layout came from (null: loaded / hand-made) */
  layoutSet: GenSet | null;
  /** where the layout came from when not dealt by the generator ('image': imported from a picture) */
  layoutFrom: 'image' | null;
  /** rules game in progress (null: rules off) */
  game: GameState | null;
  /** the foul, illegal break or game end being shown in the header (display only: the penalty is already applied) */
  verdict: Verdict | null;
  /** first foul the predicted shot would commit (aim preview) */
  previewFoul: string | null;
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
  potOptions: null,
  potLock: null,
  prediction: null,
  lastShot: null,
  replay: null,
  tracks: new Map(),
  cueBlock: null,
  phase: 'setup',
  animT: 0,
  settings: { ...DEFAULT_SETTINGS },
  gen: { set: 'three', mode: 'all', seed: 1, note: '', count: 'random' },
  layoutSet: null,
  layoutFrom: null,
  game: null,
  verdict: null,
  previewFoul: null,
};

/** What changed; UI modules re-render the parts they care about. */
export type Topic = 'shot' | 'layout' | 'params' | 'settings' | 'sim' | 'phase' | 'mode' | 'gen' | 'presets' | 'target' | 'history' | 'game' | 'verdict' | 'replay' | 'viewport';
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
