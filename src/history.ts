/** Shot-by-shot history for undo / redo (pure). */
import type { Shot } from './physics/collisions';
import type { GameState } from './rules';
import type { BallPlacement } from './scenario';

export interface Snapshot {
  balls: BallPlacement[];
  shot: Shot;
  /** rules game state (turn, groups, marked pocket); null when rules are off */
  game?: GameState | null;
}

export interface History {
  states: Snapshot[];
  index: number;
}

const copy = (s: Snapshot): Snapshot => ({
  balls: s.balls.map((b) => ({ ...b })),
  shot: { ...s.shot },
  game: s.game ? { ...s.game, groups: { ...s.game.groups } } : null,
});

export function newHistory(s: Snapshot): History {
  return { states: [copy(s)], index: 0 };
}

/** Start over from this layout (new rack, loaded scenario). */
export function reset(h: History, s: Snapshot): void {
  h.states = [copy(s)];
  h.index = 0;
}

/** Overwrite the current state, so edits since the last shot are kept. */
export function touch(h: History, s: Snapshot): void {
  h.states[h.index] = copy(s);
}

/** Record the result of a shot; anything that was undone is dropped. */
export function commit(h: History, s: Snapshot): void {
  h.states = h.states.slice(0, h.index + 1);
  h.states.push(copy(s));
  h.index = h.states.length - 1;
}

/** Replace the latest state (a shot's result amended by its penalty), keeping the undo point before it. */
export function replaceTop(h: History, s: Snapshot): void {
  h.states[h.index] = copy(s);
}

export const canUndo = (h: History) => h.index > 0;
export const canRedo = (h: History) => h.index < h.states.length - 1;

export function undo(h: History): Snapshot | null {
  if (!canUndo(h)) return null;
  h.index--;
  return copy(h.states[h.index]);
}

export function redo(h: History): Snapshot | null {
  if (!canRedo(h)) return null;
  h.index++;
  return copy(h.states[h.index]);
}

/** Back to the first state (the layout as dealt); later states stay available to Redo. */
export function toStart(h: History): Snapshot | null {
  if (!canUndo(h)) return null;
  h.index = 0;
  return copy(h.states[0]);
}
