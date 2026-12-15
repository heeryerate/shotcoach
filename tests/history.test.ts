import { describe, expect, it } from 'vitest';
import { canRedo, canUndo, commit, newHistory, redo, reset, toStart, touch, undo, type Snapshot } from '../src/history';

const shot = { aimDeg: 0, speed: 2, tipX: 0, tipY: 0, elevDeg: 0 };
const snap = (x: number): Snapshot => ({ balls: [{ id: 0, x, y: 0.5 }], shot: { ...shot, aimDeg: x } });

describe('shot history', () => {
  it('undoes and redoes shots in order', () => {
    const h = newHistory(snap(1));
    expect(canUndo(h)).toBe(false);
    commit(h, snap(2));
    commit(h, snap(3));
    expect(undo(h)!.balls[0].x).toBe(2);
    expect(undo(h)!.balls[0].x).toBe(1);
    expect(undo(h)).toBeNull();
    expect(redo(h)!.balls[0].x).toBe(2);
    expect(canRedo(h)).toBe(true);
  });

  it('many undos and redos; reset goes to the start and keeps redo', () => {
    const h = newHistory(snap(0));
    for (let i = 1; i <= 4; i++) commit(h, snap(i));
    for (let i = 3; i >= 0; i--) expect(undo(h)!.balls[0].x).toBe(i);
    for (let i = 1; i <= 4; i++) expect(redo(h)!.balls[0].x).toBe(i);
    expect(toStart(h)!.balls[0].x).toBe(0);
    expect(toStart(h)).toBeNull();
    expect(redo(h)!.balls[0].x).toBe(1);
  });

  it('a new shot after undo drops the redo tail', () => {
    const h = newHistory(snap(1));
    commit(h, snap(2));
    commit(h, snap(3));
    undo(h);
    undo(h);
    commit(h, snap(9));
    expect(canRedo(h)).toBe(false);
    expect(h.states.map((s) => s.balls[0].x)).toEqual([1, 9]);
  });

  it('touch keeps edits made since the last shot; snapshots are copies', () => {
    const h = newHistory(snap(1));
    commit(h, snap(2));
    const edited = snap(5);
    touch(h, edited);
    edited.balls[0].x = 99;
    undo(h);
    expect(redo(h)!.balls[0].x).toBe(5);
    reset(h, snap(7));
    expect(h.states.length).toBe(1);
    expect(canUndo(h)).toBe(false);
  });
});
