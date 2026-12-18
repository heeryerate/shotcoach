/**
 * APA/CPA 8-ball and 9-ball shot rules (pure). Judges a simulated shot from its
 * start positions and event list. Rule numbers refer to the APA/CPA booklet
 * (references/8-9-ball-Rules.pdf): "8.9b" = 8-ball section 9 item b.
 */
import { BLOCKER_ID, positionAt, type SimResult } from './physics/simulate';
import type { PocketId, Table } from './physics/table';
import type { BallPlacement } from './scenario';

export type RuleSet = '8' | '9';
export type Group = 'solids' | 'stripes';
export type Player = 1 | 2;

export interface GameState {
  rules: RuleSet;
  players: 1 | 2;
  turn: Player;
  groups: { 1?: Group; 2?: Group };
  /** the next shot is a break from a fresh rack */
  breakShot: boolean;
  /** pocket marked for the 8 */
  marked: PocketId | null;
  over: { winner: Player; reason: string } | null;
}

export interface Foul {
  code: 'scratch' | 'cueOff' | 'noContact' | 'wrongFirst' | 'noRail' | 'jump';
  text: string;
  /** a few words for the aim-preview badge */
  short: string;
  rule: string;
}

export interface Verdict {
  fouls: Foul[];
  /** illegal break: play goes on from where the balls stopped, the turn passes */
  illegalBreak: boolean;
  outcome: 'continue' | 'turnOver' | 'win' | 'loss';
  /** why the game ended / what happened */
  reason: string;
  /** the same in a few words, for the aim-preview badge and a tight notice */
  brief?: string;
  /** object balls to put back on the foot spot (fouled 9, balls off the table, an 8 or 9 down on an illegal break) */
  spot: number[];
  ballInHand: boolean;
  /** game state after the shot (when the result is accepted) */
  next: GameState;
}

export function newGame(rules: RuleSet, players: 1 | 2, breakShot: boolean): GameState {
  return { rules, players, turn: 1, groups: {}, breakShot, marked: null, over: null };
}

export const groupOf = (id: number): Group | null => (id >= 1 && id <= 7 ? 'solids' : id >= 9 && id <= 15 ? 'stripes' : null);
const other = (g: Group): Group => (g === 'solids' ? 'stripes' : 'solids');
const opp = (p: Player): Player => (p === 1 ? 2 : 1);
const objIds = (balls: { id: number }[]) => balls.map((b) => b.id).filter((id) => id !== 0 && id !== BLOCKER_ID);

/** Balls the shooter must hit first ([] = anything legal), and a label for messages. */
export function legalFirst(game: GameState, balls: { id: number }[]): { ids: number[]; label: string } {
  const ids = objIds(balls);
  if (game.rules === '9') {
    const low = Math.min(...ids);
    return { ids: Number.isFinite(low) ? [low] : [], label: Number.isFinite(low) ? `the ${low}` : '' };
  }
  const g = game.groups[game.turn];
  if (!g) {
    // open table: anything but the 8 (unless the 8 is all that is left)
    const non8 = ids.filter((id) => id !== 8);
    return non8.length ? { ids: non8, label: 'any ball but the 8' } : { ids: [8], label: 'the 8' };
  }
  const mine = ids.filter((id) => groupOf(id) === g);
  return mine.length ? { ids: mine, label: g } : { ids: ids.includes(8) ? [8] : [], label: 'the 8' };
}

/**
 * The called pocket for the 8 is the one being shot at: the locked pot line's
 * pocket when the 8 is the locked target, else the pocket the predicted shot
 * sends the 8 into, else none (the 8 does not drop, nothing to call). Only on
 * the 8 in 8-ball, not on a break; otherwise the game is returned as it is.
 */
export function callPocket(
  game: GameState,
  balls: { id: number }[],
  lock: { target: number; pocket: PocketId } | null,
  predictedEight: PocketId | null,
): GameState {
  if (game.rules !== '8' || game.breakShot || legalFirst(game, balls).label !== 'the 8') return game;
  const marked = lock && lock.target === 8 ? lock.pocket : predictedEight;
  return marked === game.marked ? game : { ...game, marked };
}

/**
 * The ball to aim at: 9-ball, the lowest on the table; 8-ball, the lowest of
 * the shooter's group (open table: the lowest but the 8), the 8 last. Without
 * rules, the lowest object ball. The blocker is never a target.
 */
export function lowestLegal(game: GameState | null, balls: { id: number }[]): number | null {
  const ids = game ? legalFirst(game, balls).ids : objIds(balls);
  const pool = ids.filter((id) => id !== BLOCKER_ID && balls.some((b) => b.id === id));
  return pool.length ? Math.min(...pool) : null;
}

export function ruleSetFor(set: string | null, override: 'auto' | '8' | '9' | 'off', balls: { id: number }[]): RuleSet | null {
  if (override === 'off') return null;
  if (override !== 'auto') return override;
  if (set === 'eightBreak' || set === 'eightRandom') return '8';
  if (set) return '9';
  const ids = objIds(balls);
  return ids.includes(8) && !ids.includes(9) ? '8' : '9';
}

/** Did the cue ball fly over another ball (no contact) during the shot? */
export function jumpedOver(res: SimResult, R: number): number | null {
  const segs = (res.paths.get(0) ?? []).filter((s) => s.state === 'airborne');
  if (!segs.length) return null;
  const others = res.start.filter((b) => b.id !== 0);
  for (const s of segs) {
    const n = 24;
    for (let k = 0; k <= n; k++) {
      const t = s.t0 + ((s.t1 - s.t0) * k) / n;
      const c = positionAt(res, 0, t);
      if (c.pocketed || c.z < 2 * R - 1e-4) continue; // not above a ball top
      for (const o of others) {
        const p = positionAt(res, o.id, t);
        if (!p.pocketed && Math.hypot(c.x - p.x, c.y - p.y) < 2 * R) return o.id;
      }
    }
  }
  return null;
}

export interface JudgeOpts {
  jumpFoul: boolean;
  R: number;
}

export function judgeShot(game: GameState, res: SimResult, opts: JudgeOpts): Verdict {
  const R = opts.R;
  const ev = res.events;
  const start = res.start.filter((b) => b.state !== 'pocketed');
  const eight = game.rules === '8';
  const rule = (n: string) => `${game.rules}.${n}`;
  const fouls: Foul[] = [];
  const next: GameState = { ...game, groups: { ...game.groups }, breakShot: false };

  const first = ev.find((e) => e.type === 'ball' && (e.a === 0 || e.b === 0));
  const firstId = first && first.type === 'ball' ? (first.a === 0 ? first.b : first.a) : null;
  const tFirst = first ? first.t : Infinity;
  const pocketed = ev.filter((e) => e.type === 'pocket') as Extract<(typeof ev)[number], { type: 'pocket' }>[];
  const offTable = ev.filter((e) => e.type === 'offTable').map((e) => e.ball);
  const potIds = pocketed.map((e) => e.ball);
  const cueGone = potIds.includes(0) || offTable.includes(0);
  // the B ball is neutral: pocketed or off the table it goes back on the foot spot, and it never counts as a pot
  const bDown = potIds.includes(BLOCKER_ID) || offTable.includes(BLOCKER_ID);
  const objPotted = potIds.filter((id) => id !== 0 && id !== BLOCKER_ID);
  const objOff = [...offTable.filter((id) => id !== 0 && id !== BLOCKER_ID), ...(bDown ? [BLOCKER_ID] : [])];

  // --- the break (8.3 / 9.3) ---
  if (game.breakShot) {
    const rackIds = objIds(start);
    const ordered = [...start.filter((b) => b.id !== 0)].sort((a, b) => a.x - b.x);
    const headBall = ordered[0]?.id;
    const second = eight ? ordered.slice(1, 3).map((b) => b.id) : [];
    const railBalls = new Set(ev.filter((e) => e.type === 'cushion' && e.ball !== 0).map((e) => (e as { ball: number }).ball));
    const cueRailFirst = ev.some((e) => e.type === 'cushion' && e.ball === 0 && e.t < tFirst);
    const reasons: string[] = [];
    const briefs: string[] = [];
    if (firstId == null) {
      reasons.push('the cue ball missed the rack');
      briefs.push('misses the rack');
    } else if (firstId !== headBall && !second.includes(firstId)) {
      reasons.push(eight ? 'the head ball or second ball must be hit first' : 'the head ball must be hit first');
      briefs.push('head ball not hit first');
    }
    if (cueRailFirst) {
      reasons.push('the cue ball hit a rail before the rack');
      briefs.push('rail before the rack');
    }
    if (objPotted.length === 0 && [...railBalls].filter((id) => rackIds.includes(id)).length < 4) {
      reasons.push(`only ${railBalls.size} object ball${railBalls.size === 1 ? '' : 's'} reached a rail (need 4, or a ball pocketed)`);
      briefs.push(`${railBalls.size} of 4 balls to a rail`);
    }
    if (reasons.length) {
      return {
        fouls: [],
        illegalBreak: true,
        outcome: 'turnOver',
        reason: `Illegal break: ${reasons.join('; ')}${cueGone ? '; scratch' : ''}.`,
        brief: `Illegal break · ${briefs[0]}`,
        spot: [...new Set([...objOff, ...potIds.filter((id) => id === (eight ? 8 : 9))])],
        ballInHand: cueGone,
        next: pass(next),
      };
    }
    if (cueGone) fouls.push({ code: 'scratch', text: 'Scratch on the break', short: 'scratch', rule: rule('4a') });
    if (eight) {
      if (potIds.includes(8) || objOff.includes(8)) {
        const lose = cueGone || objOff.includes(8);
        return done(lose ? 'loss' : 'win', lose ? 'The 8 went down on a break scratch.' : 'The 8 on the break wins.');
      }
      const solids = objPotted.filter((id) => groupOf(id) === 'solids').length;
      const stripes = objPotted.filter((id) => groupOf(id) === 'stripes').length;
      if (!cueGone && (solids > 0) !== (stripes > 0)) assign(solids ? 'solids' : 'stripes');
    } else if (potIds.includes(9) && !cueGone) {
      return done('win', 'The 9 on the break wins.');
    }
    const spot = [...objOff, ...(!eight && cueGone && potIds.includes(9) ? [9] : [])];
    if (fouls.length) return foulOut(spot);
    const keep = objPotted.length > 0;
    return {
      fouls,
      illegalBreak: false,
      outcome: keep ? 'continue' : 'turnOver',
      reason: keep ? 'Legal break: keep shooting.' : 'Legal break: nothing down.',
      spot,
      ballInHand: false,
      next: keep ? next : pass(next),
    };
  }

  // --- a normal shot ---
  const legal = legalFirst(game, start);
  const onEight = eight && legal.ids.length === 1 && legal.ids[0] === 8;
  if (cueGone)
    fouls.push(
      potIds.includes(0)
        ? { code: 'scratch', text: 'Scratch: the cue ball was pocketed', short: 'scratch', rule: rule('9a') }
        : { code: 'cueOff', text: 'The cue ball left the table', short: 'cue ball off the table', rule: rule('9a') },
    );
  if (firstId == null) fouls.push({ code: 'noContact', text: 'The cue ball did not touch any ball', short: 'no contact', rule: rule('9h') });
  else if (legal.ids.length && !legal.ids.includes(firstId))
    fouls.push({
      code: 'wrongFirst',
      text: (() => {
        const hitName = firstId === BLOCKER_ID ? 'the B ball' : `the ${firstId}`;
        return eight ? `Hit ${hitName} first: you must hit ${legal.label} first` : `Hit ${hitName} first: the ${legal.ids[0]} is the lowest ball`;
      })(),
      short: `hits ${firstId === BLOCKER_ID ? 'B' : firstId} first`,
      rule: rule('9b'),
    });
  else {
    const railAfter = ev.some((e) => (e.type === 'cushion' || e.type === 'pocket') && e.t > tFirst);
    if (!railAfter) fouls.push({ code: 'noRail', text: 'No ball reached a rail after contact', short: 'no rail', rule: rule('9c') });
  }
  if (opts.jumpFoul) {
    const over = jumpedOver(res, R);
    if (over != null) fouls.push({ code: 'jump', text: `The cue ball jumped over the ${over === BLOCKER_ID ? 'B' : over}`, short: `jumps the ${over === BLOCKER_ID ? 'B' : over}`, rule: rule('9e') });
  }

  if (eight) {
    const eightDown = potIds.includes(8);
    if (objOff.includes(8)) return done('loss', 'The 8 left the table.', '8 off the table');
    if (eightDown) {
      const ev8 = pocketed.find((e) => e.ball === 8)!;
      if (!onEight) return done('loss', game.groups[game.turn] ? 'The 8 went down before your group was cleared.' : 'The 8 went down on an open table.', '8 down early');
      if (fouls.length) return done('loss', `The 8 went down on a foul (${fouls[0].text.toLowerCase()}).`, `8 down on a foul (${fouls[0].short})`);
      if (!game.marked) return done('loss', 'The 8 went down without a marked pocket.', '8 down, no pocket called');
      if (ev8.pocket !== game.marked) return done('loss', `The 8 went in the ${pocketName(ev8.pocket)}, not the marked ${pocketName(game.marked)}.`, '8 in the wrong pocket');
      return done('win', 'The 8 in the marked pocket: game won.');
    }
    if (onEight && fouls.some((f) => f.code === 'scratch' || f.code === 'cueOff')) {
      // scratching while on the 8 loses (8.10e); missing the 8 without a scratch is only a foul
      return done('loss', 'Scratch while shooting the 8.', 'scratch on the 8');
    }
    if (fouls.length) return foulOut(objOff);
    const g = game.groups[game.turn];
    if (!g) {
      // open table: the first legally pocketed ball (by the group hit first) sets the groups
      const pg = objPotted.map(groupOf).filter((x): x is Group => !!x);
      if (pg.length) {
        const hitG = firstId != null ? groupOf(firstId) : null;
        assign(hitG && pg.includes(hitG) ? hitG : pg[0]);
      }
    }
    const mine = next.groups[next.turn];
    const madeOwn = mine ? objPotted.some((id) => groupOf(id) === mine) : false;
    return {
      fouls,
      illegalBreak: false,
      outcome: madeOwn ? 'continue' : 'turnOver',
      reason: madeOwn ? 'Legal shot: keep shooting.' : objPotted.length ? "Only the opponent's ball went down: turn over." : 'Miss: turn over.',
      spot: objOff,
      ballInHand: false,
      next: madeOwn ? next : pass(next),
    };
  }

  // 9-ball / rotation
  const nineDown = potIds.includes(9) || objOff.includes(9);
  if (fouls.length) return foulOut([...objOff, ...(nineDown ? [9] : [])].filter((v, i, a) => a.indexOf(v) === i));
  if (potIds.includes(9)) return done('win', 'The 9 went down legally: game won.');
  const keep = objPotted.length > 0;
  return {
    fouls,
    illegalBreak: false,
    outcome: keep ? 'continue' : 'turnOver',
    reason: keep ? 'Legal shot: keep shooting.' : 'Miss: turn over.',
    spot: objOff,
    ballInHand: false,
    next: keep ? next : pass(next),
  };

  // ---- helpers (hoisted) ----
  function assign(g: Group) {
    next.groups[game.turn] = g;
    next.groups[opp(game.turn)] = other(g);
  }
  function pass(s: GameState): GameState {
    return s.players === 2 ? { ...s, turn: opp(s.turn), marked: null } : s;
  }
  function foulOut(spot: number[]): Verdict {
    return {
      fouls,
      illegalBreak: false,
      outcome: 'turnOver',
      reason: `Ball in hand${next.players === 2 ? ` for P${opp(game.turn)}` : ''}.`,
      spot,
      ballInHand: true,
      next: pass(next),
    };
  }
  function done(outcome: 'win' | 'loss', reason: string, brief?: string): Verdict {
    const winner = outcome === 'win' ? game.turn : opp(game.turn);
    return { fouls, illegalBreak: false, outcome, reason, brief, spot: [], ballInHand: false, next: { ...next, over: { winner, reason } } };
  }
}

export function pocketName(p: PocketId): string {
  const side = p[0] === 'B' ? 'bottom' : 'top';
  return p[1] === 'S' ? `${side} side pocket` : `${side}-${p[1] === 'L' ? 'left' : 'right'} corner`;
}

/**
 * Spot balls on the foot spot; if it is taken, on the line behind it toward the
 * foot rail, as close as possible. Lowest number goes nearest the spot.
 */
export function spotBalls(balls: BallPlacement[], ids: number[], table: Table, R: number): BallPlacement[] {
  const out = balls.filter((b) => !ids.includes(b.id));
  const y = table.W / 2;
  for (const id of [...ids].sort((a, b) => a - b)) {
    for (let x = table.L * 0.75; x < table.L - R; x += R / 4) {
      if (out.every((b) => Math.hypot(b.x - x, b.y - y) >= 2 * R + 1e-4)) {
        out.push({ id, x, y });
        break;
      }
    }
  }
  return out;
}

export interface Notice {
  parts: { text: string; tone: 'foul' | 'hand' | 'win' | 'loss' | 'plain' }[];
  /** everything that happened, with the rule numbers (tooltip) */
  title: string;
}

/** The notice after a foul, an illegal break or the end of a game; `compact` for a tight header. */
export function noticeFor(v: Verdict, compact = false): Notice {
  const two = v.next.players === 2;
  const ballName = (id: number) => (id === BLOCKER_ID ? 'B' : `${id}`);
  const title = [
    ...v.fouls.map((f) => `${f.text} (APA ${f.rule})`),
    v.reason,
    v.spot.length ? `Back on the foot spot: ${v.spot.map(ballName).join(', ')}.` : '',
  ]
    .filter(Boolean)
    .join('\n');
  const parts: Notice['parts'] = [];
  if (v.next.over) {
    const won = v.outcome === 'win';
    parts.push({ text: two ? `P${v.next.over.winner} wins` : won ? 'You win' : compact ? 'You lose' : 'Game over: you lose', tone: won ? 'win' : 'loss' });
    const why = compact ? v.brief : v.reason;
    if (why) parts.push({ text: why, tone: 'plain' });
    return { parts, title };
  }
  if (v.illegalBreak) parts.push({ text: `⚠ ${compact ? (v.brief ?? 'Illegal break') : v.reason.replace(/\.$/, '')}`, tone: 'foul' });
  else if (v.fouls.length) parts.push({ text: `⚠ Foul · ${compact ? v.fouls[0].short : v.fouls[0].text}`, tone: 'foul' });
  if (v.ballInHand) parts.push({ text: `Ball in hand${two ? ` · P${v.next.turn}` : ''}`, tone: 'hand' });
  else if (two) parts.push({ text: `P${v.next.turn} to shoot`, tone: 'plain' });
  return { parts, title };
}

/** One-line status: what the shooter is on. */
export function statusLine(game: GameState, balls: { id: number }[], compact = false): string {
  // compact (a tight header): no "9-ball · ", which the layout chip already shows
  const game_ = compact ? '' : `${game.rules}-ball · `;
  const who = game.players === 2 ? `P${game.turn} · ` : '';
  if (game.over) return `${game_}${game.players === 2 ? `P${game.over.winner} wins` : game.over.winner === 1 ? 'won' : 'lost'}`;
  if (game.breakShot) return `${game_}${who}break`;
  if (game.rules === '9') return `${game_}${who}on the ${legalFirst(game, balls).ids[0] ?? '–'}`;
  const g = game.groups[game.turn];
  if (!g) return `${game_}${who}open table`;
  const l = legalFirst(game, balls);
  if (l.label === 'the 8') return `${game_}${who}on the 8${game.marked ? ` → ${pocketName(game.marked)}` : compact ? ' (mark)' : ' (mark a pocket)'}`;
  return `${game_}${who}${g}`;
}
