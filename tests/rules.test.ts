import { describe, expect, it } from 'vitest';
import { makeBall } from '../src/physics/ball';
import { DEFAULT_PARAMS as P } from '../src/physics/params';
import { simulate, type SimEvent, type SimResult } from '../src/physics/simulate';
import { makeTable, type PocketId } from '../src/physics/table';
import { callPocket, judgeShot, newGame, noticeFor, ruleSetFor, spotBalls, statusLine, type GameState } from '../src/rules';
import { eightBallRack, nineBallRack } from '../src/scenario';

const T = makeTable();
const R = P.R;
const y0 = T.W / 2;
const opts = { jumpFoul: false, R };

/** A synthetic result: only start positions and events matter to the judge. */
function fake(ids: number[], events: Partial<SimEvent>[]): SimResult {
  let t = 0;
  const ev = events.map((e) => ({ x: 0, y: 0, ax: 0, ay: 0, bx: 0, by: 0, t: (t += 0.1), ...e })) as SimEvent[];
  const start = ids.map((id, i) => makeBall(id, 0.3 + i * 0.1, y0));
  return { duration: t, paths: new Map(), events: ev, start, final: start, strike: {} as never, truncated: false };
}
const hit = (a: number, b: number) => ({ type: 'ball' as const, a, b });
const rail = (ball: number) => ({ type: 'cushion' as const, ball });
const pot = (ball: number, pocket: PocketId = 'TR') => ({ type: 'pocket' as const, ball, pocket });
const nine = (): GameState => newGame('9', 1, false);
const eight = (g: Partial<GameState> = {}): GameState => ({ ...newGame('8', 1, false), ...g });

describe('9-ball rules', () => {
  it('hitting a higher ball first is a foul (9.9b)', () => {
    const v = judgeShot(nine(), fake([0, 1, 3], [hit(0, 3), rail(3)]), opts);
    expect(v.fouls.map((f) => f.code)).toEqual(['wrongFirst']);
    expect(v.fouls[0].short).toBe('hits 3 first'); // the badge's few words; the notice has the full text where it fits
    expect(v.fouls[0].text).toContain('the 1 is the lowest ball');
    expect(v.ballInHand).toBe(true);
  });

  it('no rail after a legal contact is a foul (9.9c); a pocketed ball counts as a rail', () => {
    expect(judgeShot(nine(), fake([0, 1, 9], [hit(0, 1)]), opts).fouls[0].code).toBe('noRail');
    expect(judgeShot(nine(), fake([0, 1, 9], [hit(0, 1), pot(1)]), opts).fouls).toEqual([]);
  });

  it('the cue ball touching nothing, or scratching, is a foul', () => {
    expect(judgeShot(nine(), fake([0, 1], [rail(0)]), opts).fouls[0].code).toBe('noContact');
    expect(judgeShot(nine(), fake([0, 1, 9], [hit(0, 1), rail(1), pot(0)]), opts).fouls[0].code).toBe('scratch');
  });

  it('a combination into the 9 wins; the 9 on a foul is spotted', () => {
    expect(judgeShot(nine(), fake([0, 1, 9], [hit(0, 1), hit(1, 9), pot(9)]), opts).outcome).toBe('win');
    const v = judgeShot(nine(), fake([0, 1, 9], [hit(0, 1), hit(1, 9), pot(9), pot(0, 'BL')]), opts);
    expect(v.outcome).toBe('turnOver');
    expect(v.spot).toEqual([9]);
  });

  it('a legal pot keeps the turn; a miss passes it with two players', () => {
    const two = { ...nine(), players: 2 as const };
    expect(judgeShot(two, fake([0, 1, 2, 9], [hit(0, 1), hit(1, 2), pot(2)]), opts).next.turn).toBe(1);
    expect(judgeShot(two, fake([0, 1, 2, 9], [hit(0, 1), rail(1)]), opts).next.turn).toBe(2);
  });

  it('the B ball is neutral: hitting it first is a foul, pocketing it spots it', () => {
    expect(judgeShot(nine(), fake([0, 1, 16], [hit(0, 16), rail(16)]), opts).fouls[0].code).toBe('wrongFirst');
    const v = judgeShot(nine(), fake([0, 1, 16], [hit(0, 1), hit(1, 16), pot(16)]), opts);
    expect(v.fouls).toEqual([]);
    expect(v.spot).toEqual([16]);
    expect(v.outcome).toBe('turnOver');
  });

  it('object balls off the table are spotted, not a foul (9.6)', () => {
    const v = judgeShot(nine(), fake([0, 1, 5, 9], [hit(0, 1), hit(1, 5), { type: 'offTable', ball: 5 }, rail(1)]), opts);
    expect(v.fouls).toEqual([]);
    expect(v.spot).toEqual([5]);
  });
});

describe('8-ball rules', () => {
  it('an open table may not hit the 8 first', () => {
    expect(judgeShot(eight(), fake([0, 3, 8, 12], [hit(0, 8), rail(8)]), opts).fouls[0].code).toBe('wrongFirst');
  });

  it('the first legal pot sets the groups', () => {
    const v = judgeShot(eight(), fake([0, 3, 8, 12], [hit(0, 12), pot(12)]), opts);
    expect(v.next.groups[1]).toBe('stripes');
    expect(v.outcome).toBe('continue');
  });

  it('with a group set, hitting the other group first is a foul', () => {
    const g = eight({ groups: { 1: 'solids', 2: 'stripes' } });
    expect(judgeShot(g, fake([0, 3, 8, 12], [hit(0, 12), rail(12)]), opts).fouls[0].code).toBe('wrongFirst');
  });

  it('the 8 pocketed early loses; in the marked pocket after the group is cleared it wins', () => {
    const g = eight({ groups: { 1: 'solids', 2: 'stripes' } });
    expect(judgeShot(g, fake([0, 3, 8], [hit(0, 3), hit(3, 8), pot(8)]), opts).outcome).toBe('loss');
    const on8 = { ...g, marked: 'TR' as const };
    expect(judgeShot(on8, fake([0, 8, 12], [hit(0, 8), pot(8, 'TR')]), opts).outcome).toBe('win');
    expect(judgeShot(on8, fake([0, 8, 12], [hit(0, 8), pot(8, 'BL')]), opts).outcome).toBe('loss');
    expect(judgeShot({ ...g, marked: null }, fake([0, 8], [hit(0, 8), pot(8)]), opts).outcome).toBe('loss');
  });

  it('on the 8: a scratch loses, a plain miss is only a foul (8.10e note)', () => {
    const g = eight({ groups: { 1: 'solids', 2: 'stripes' }, marked: 'TR' });
    expect(judgeShot(g, fake([0, 8], [hit(0, 8), rail(8), pot(0)]), opts).outcome).toBe('loss');
    const miss = judgeShot(g, fake([0, 8], [rail(0)]), opts);
    expect(miss.outcome).toBe('turnOver');
    expect(miss.fouls[0].code).toBe('noContact');
  });

  it("only the opponent's ball down ends the turn", () => {
    const g = eight({ groups: { 1: 'solids', 2: 'stripes' }, players: 2 });
    const v = judgeShot(g, fake([0, 3, 8, 12], [hit(0, 3), hit(3, 12), pot(12)]), opts);
    expect(v.fouls).toEqual([]);
    expect(v.next.turn).toBe(2);
  });
});

describe('breaks (real simulation)', () => {
  const brk = (rack: ReturnType<typeof nineBallRack>, speed: number, rules: '8' | '9') => {
    const cue = rack.find((b) => b.id === 0)!;
    const head = rack.filter((b) => b.id !== 0).sort((a, b) => a.x - b.x)[0];
    const aim = (Math.atan2(head.y - cue.y, head.x - cue.x) * 180) / Math.PI;
    const res = simulate(T, rack.map((b) => makeBall(b.id, b.x, b.y)), 0, { aimDeg: aim, speed, tipX: 0, tipY: 0, elevDeg: 0 }, P, { maxTime: 30 });
    return judgeShot(newGame(rules, 1, true), res, opts);
  };

  it('a soft break is illegal; a full break is legal', () => {
    const soft = brk(nineBallRack(T, R, 3), 0.8, '9');
    expect(soft.illegalBreak).toBe(true);
    expect(soft.brief).toMatch(/^Illegal break · \d of 4 balls to a rail$/);
    expect(brk(nineBallRack(T, R, 3), 8, '9').illegalBreak).toBe(false);
    expect(brk(eightBallRack(T, R, 3), 8, '8').illegalBreak).toBe(false);
  });
});

describe('jump over a ball (real simulation)', () => {
  it('is a foul only with the setting on', () => {
    const balls = [makeBall(0, 0.8, y0), makeBall(1, 1.0, y0), makeBall(2, 1.6, y0)];
    const res = simulate(T, balls, 0, { aimDeg: 0, speed: 4, tipX: 0, tipY: 0.2, elevDeg: 50 }, P);
    const touched1 = res.events.some((e) => e.type === 'ball' && (e.a === 1 || e.b === 1) && (e.a === 0 || e.b === 0));
    expect(touched1).toBe(false); // the cue ball really went over the 1
    expect(judgeShot(nine(), res, opts).fouls.some((f) => f.code === 'jump')).toBe(false);
    expect(judgeShot(nine(), res, { ...opts, jumpFoul: true }).fouls.some((f) => f.code === 'jump')).toBe(true);
  });
});

describe('helpers', () => {
  it('spotting moves back along the line when the foot spot is taken', () => {
    const spotX = T.L * 0.75;
    const out = spotBalls([{ id: 0, x: 0.5, y: y0 }, { id: 4, x: spotX, y: y0 }], [9, 2], T, R);
    const b2 = out.find((b) => b.id === 2)!;
    const b9 = out.find((b) => b.id === 9)!;
    expect(b2.x).toBeGreaterThan(spotX + 2 * R - 1e-9);
    expect(b9.x).toBeGreaterThan(b2.x);
    expect(b2.y).toBe(y0);
  });

  it('picks the rule set from the layout', () => {
    expect(ruleSetFor('eightRandom', 'auto', [])).toBe('8');
    expect(ruleSetFor('three', 'auto', [])).toBe('9');
    expect(ruleSetFor(null, 'auto', [{ id: 0 }, { id: 8 }, { id: 3 }])).toBe('8');
    expect(ruleSetFor('nineBreak', 'off', [])).toBeNull();
  });
});

describe('8-ball call follows the shot', () => {
  const solids = eight({ groups: { 1: 'solids', 2: 'stripes' } });
  it('on the 8: the locked pocket, else the predicted one, else none', () => {
    const balls = [{ id: 0 }, { id: 8 }, { id: 12 }];
    expect(callPocket(solids, balls, { target: 8, pocket: 'BL' }, 'TR').marked).toBe('BL');
    expect(callPocket(solids, balls, null, 'TR').marked).toBe('TR');
    expect(callPocket(solids, balls, { target: 12, pocket: 'BL' }, 'TS').marked).toBe('TS');
    expect(callPocket({ ...solids, marked: 'BR' }, balls, null, null).marked).toBeNull();
  });
  it('not on the 8, or a break: unchanged', () => {
    const g = { ...solids, marked: null };
    expect(callPocket(g, [{ id: 0 }, { id: 8 }, { id: 3 }], null, 'TR')).toBe(g);
    const open = eight();
    expect(callPocket(open, [{ id: 0 }, { id: 8 }, { id: 3 }, { id: 12 }], null, 'TR')).toBe(open);
    const brk = eight({ breakShot: true });
    expect(callPocket(brk, [{ id: 0 }, { id: 8 }], null, 'TR')).toBe(brk);
  });
  it('potting the 8 where the shot goes wins; an explicit other pocket loses', () => {
    const res = fake([0, 8, 12], [hit(0, 8), pot(8, 'TR')]);
    const balls = [{ id: 0 }, { id: 8 }, { id: 12 }];
    expect(judgeShot(callPocket(solids, balls, null, 'TR'), res, opts).outcome).toBe('win');
    expect(judgeShot(callPocket(solids, balls, { target: 8, pocket: 'BL' }, 'TR'), res, opts).outcome).toBe('loss');
  });
});

describe('status line', () => {
  const balls = [0, 3, 5, 9].map((id) => ({ id }));
  it('full and compact (a tight header: the layout chip already names the game)', () => {
    expect(statusLine(nine(), balls)).toBe('9-ball · on the 3');
    expect(statusLine(nine(), balls, true)).toBe('on the 3');
    const two = { ...newGame('8', 2, false), turn: 2 as const };
    expect(statusLine(two, balls)).toBe('8-ball · P2 · open table');
    expect(statusLine(two, balls, true)).toBe('P2 · open table');
    const on8 = eight({ groups: { 1: 'solids' } });
    expect(statusLine(on8, [0, 8, 9].map((id) => ({ id })))).toBe('8-ball · on the 8 (mark a pocket)');
    expect(statusLine(on8, [0, 8, 9].map((id) => ({ id })), true)).toBe('on the 8 (mark)');
  });
});

describe('playing on after an illegal break', () => {
  // the 1 is the head ball; nothing reaches a rail
  const brk = (game: GameState, extra: Partial<SimEvent>[]) => judgeShot(game, fake([0, 1, 2, 3, 8, 9], [hit(0, 1), ...extra]), opts);

  it('the next shot is an ordinary one, and the turn passes', () => {
    const v = brk(newGame('9', 2, true), []);
    expect(v.illegalBreak).toBe(true);
    expect(v.next).toMatchObject({ breakShot: false, turn: 2, over: null });
    expect(v.ballInHand).toBe(false);
  });

  it('a scratch gives ball in hand', () => {
    expect(brk(newGame('9', 2, true), [pot(0)])).toMatchObject({ illegalBreak: true, ballInHand: true, next: { turn: 2 } });
  });

  it('a 9 (or an 8 in 8-ball) that went down is spotted', () => {
    const wrong = (rules: '8' | '9', id: number) => judgeShot(newGame(rules, 1, true), fake([0, 1, 2, 3, 8, 9], [hit(0, 9), pot(id)]), opts);
    expect(wrong('9', 9)).toMatchObject({ illegalBreak: true, spot: [9] });
    expect(wrong('8', 8)).toMatchObject({ illegalBreak: true, spot: [8] });
    expect(wrong('9', 3).spot).toEqual([]);
  });
});

describe('the notice after a shot', () => {
  const scratch = (players: 1 | 2) => judgeShot(newGame('9', players, false), fake([0, 1, 9], [hit(0, 1), rail(1), pot(0)]), opts);

  it('a foul and the ball in hand, with the rule number in the title', () => {
    expect(noticeFor(scratch(1)).parts).toEqual([
      { text: '⚠ Foul · Scratch: the cue ball was pocketed', tone: 'foul' },
      { text: 'Ball in hand', tone: 'hand' },
    ]);
    expect(noticeFor(scratch(2), true).parts.map((p) => p.text)).toEqual(['⚠ Foul · scratch', 'Ball in hand · P2']);
    expect(noticeFor(scratch(1)).title).toContain('APA 9.9a');
  });

  it('a game won and lost', () => {
    const win = judgeShot(nine(), fake([0, 9], [hit(0, 9), pot(9)]), opts);
    expect(noticeFor(win).parts[0]).toEqual({ text: 'You win', tone: 'win' });
    const loss = judgeShot({ ...eight(), players: 2 }, fake([0, 1, 8], [hit(0, 1), pot(8)]), opts);
    expect(noticeFor(loss, true).parts).toEqual([
      { text: 'P2 wins', tone: 'loss' },
      { text: '8 down early', tone: 'plain' },
    ]);
  });
});
