// Shared pieces of the computer players' football brain: memory, plans, and the geometry of
// space and time (who gets where first, what a ball on its way can be cut out by).

import type { MatchSim } from '../sim';
import { PASS_SPEED, SPRINT, toTeam, WALK } from '../sim';
import { DEFENCES, type Extra } from '../tactics';
import { DT, HALF_L, HALF_W, PLAYERS_PER_TEAM, type Team } from '../types';

export interface AiMove {
  vx: number;
  vy: number;
  /** A lunge: straight to this speed, no build-up. */
  burst?: boolean;
  /** Keeps facing this point (pitch coordinates) unless running flat out: jockeying, showing for the ball. */
  look?: Pt;
}

export interface Pt {
  x: number;
  y: number;
}

/**
 * The runs players make without the ball: in behind the defence, round the outside of the winger,
 * on for the return after a pass, beyond the receiver of a pass, and dropping off to show for it.
 */
export type RunKind = 'behind' | 'overlap' | 'onetwo' | 'third' | 'drop';

/** Per-player memory. */
export interface Brain {
  /** Seconds left of a run, and until the next one may start. */
  run: number;
  cd: number;
  kind: RunKind;
  /** Where the run goes, and the point it bends round on the way (team coordinates). */
  rx: number;
  ry: number;
  bx: number;
  by: number;
  bent: boolean;
  /** How he times it: metres behind the line (see line.ts) he waits for the ball (negative = gambles on going early). */
  edge: number;
  /** Seconds left of the step the other way that sells the run, and its direction (pitch). */
  feint: number;
  fx: number;
  fy: number;
  /** Seconds left of calling for the ball. */
  call: number;
  /** Just passed: seconds in which to go for the return, and who has the ball now. */
  give: number;
  giveTo: number;
  /** Defending: the opponent he is marking, or -1. */
  mark: number;
  /** Defending the man on the ball: seconds he has held him up, and how long he will before going in. */
  contain: number;
  patience: number;
  /** The tackle: crouch, lunge (direction lx, ly), then off balance if it missed. */
  windup: number;
  lunge: number;
  recover: number;
  lx: number;
  ly: number;
}

export function newBrain(): Brain {
  return {
    run: 0,
    cd: 0,
    kind: 'behind',
    rx: 0,
    ry: 0,
    bx: 0,
    by: 0,
    bent: true,
    edge: 0.4,
    feint: 0,
    fx: 0,
    fy: 0,
    call: 0,
    give: 0,
    giveTo: -1,
    mark: -1,
    contain: 0,
    patience: 0.6,
    windup: 0,
    lunge: 0,
    recover: 0,
    lx: 0,
    ly: 0,
  };
}

/** Where a team's players are heading off the ball. Re-made several times a second, all roles together. */
export interface TeamPlan {
  tick: number;
  /** The last tick it was made (`tick` is reset to force a new one). */
  stamp: number;
  attacking: boolean;
  /** The tick possession last changed, and whether it really did (not a kickoff). */
  turn: number;
  won: boolean;
  /** By role, pitch coordinates. */
  spot: Pt[];
  speed: number[];
  /** Defending: who hunts the ball (player indexes, the first one leads), and who covers behind him. */
  hunters: number[];
  /** Whether the hunters go for him, or stand off (a low block with the ball far away). */
  press: boolean;
  cover: number;
  /** Who goes for a ball nobody has, where, worked out once per tick. */
  chaseTick: number;
  chase: Chase | null;
}

export interface Chase extends Pt {
  i: number;
  /** Seconds until he gets there. */
  t: number;
}

export function newPlan(): TeamPlan {
  return {
    tick: -1e6,
    stamp: 0,
    attacking: false,
    turn: -1e6,
    won: false,
    spot: Array.from({ length: PLAYERS_PER_TEAM }, () => ({ x: 0, y: 0 })),
    speed: new Array<number>(PLAYERS_PER_TEAM).fill(WALK),
    hunters: [],
    press: true,
    cover: -1,
    chaseTick: -1,
    chase: null,
  };
}

/** Whether a team has one of the advanced instructions switched on. */
export const has = (sim: MatchSim, team: Team, e: Extra) => sim.tactics[team].extras.includes(e);

/** Seconds before a team's computer players react to a pass by the other side: less for one that waits in the lanes for it. */
export function readTime(sim: MatchSim, team: Team): number {
  return [0.42, 0.29, 0.21][skillOf(sim, team)] * (DEFENCES[sim.tactics[team].defence].lanes ? 0.9 : 1);
}

export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/** How good a team's computer players are: teammates of a human are always "normal". */
export function skillOf(sim: MatchSim, team: Team): number {
  return sim.teamHasHuman(team) ? 1 : sim.cfg.difficulty;
}

export function seek(px: number, py: number, tx: number, ty: number, maxSpeed: number, slowRadius = 3): AiMove {
  const dx = tx - px;
  const dy = ty - py;
  const d = Math.hypot(dx, dy);
  if (d < 0.15) return { vx: 0, vy: 0 };
  const speed = d < slowRadius ? (maxSpeed * d) / slowRadius : maxSpeed;
  return { vx: (dx / d) * speed, vy: (dy / d) * speed };
}

/** Distance from e to the line a→b, or Infinity when e is not alongside it (behind a, or past b). */
export function laneGap(ax: number, ay: number, bx: number, by: number, ex: number, ey: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const t = ((ex - ax) * dx + (ey - ay) * dy) / (dx * dx + dy * dy || 1);
  if (t < 0.08 || t > 1) return Infinity;
  return Math.hypot(ax + dx * t - ex, ay + dy * t - ey);
}

/** How close to the ball a player has to be to take it, as the passing AI judges it. */
const REACH = 1;
/** Seconds before a defender starts moving for a pass, and how fast he gets across to it. */
const READ = 0.28;
const STEP = 10;

/**
 * How clear a ground pass a→b is of a team's players: metres by which the nearest one misses it,
 * counting the ground he can make up while the ball rolls. Negative = he cuts it out.
 */
export function passClearance(sim: MatchSim, foes: Team, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const d = Math.hypot(dx, dy) || 1;
  const ux = dx / d;
  const uy = dy / d;
  let best = 9;
  for (const e of sim.players) {
    if (e.team !== foes || e.stun > 0) continue;
    const rx = e.x - ax;
    const ry = e.y - ay;
    const along = rx * ux + ry * uy;
    if (along < -0.6) continue;
    // The best place to meet it is a little further on than straight across: he runs with the ball.
    const side = Math.abs(rx * uy - ry * ux);
    const s = clamp(along + side * 0.55, 0, d);
    const t = s / PASS_SPEED;
    // Where he will be when the ball comes by, if he carries on as he is.
    const ex = e.x + e.vx * Math.min(t, 0.3);
    const ey = e.y + e.vy * Math.min(t, 0.3);
    const gap = Math.hypot(ax + ux * s - ex, ay + uy * s - ey);
    best = Math.min(best, gap - REACH - Math.max(0, t - READ) * STEP);
  }
  return best;
}

export function nearestOpponent(sim: MatchSim, i: number): { j: number; d: number } {
  const p = sim.players[i];
  let j = -1;
  let d = Infinity;
  for (let k = 0; k < sim.players.length; k++) {
    const q = sim.players[k];
    if (q.team === p.team || q.stun > 0 || sim.tied[k] > 0) continue;
    const dd = Math.hypot(q.x - p.x, q.y - p.y);
    if (dd < d) {
      d = dd;
      j = k;
    }
  }
  return { j, d };
}

/** The deepest outfield opponent (team coordinates): a ball played beyond them is in behind. */
export function lastLine(sim: MatchSim, team: Team): number {
  let line = -HALF_L;
  for (const e of sim.players) if (e.team !== team && e.role !== 0) line = Math.max(line, toTeam(team, e.x, e.y).y);
  return line;
}

/**
 * Keeps a player without the ball on the right side of the last defender: as far as the line less `edge`. He moves with it, and
 * comes back when it has left him behind. Held up at the line he runs along it rather than standing still,
 * so he is at full stride when the ball is played.
 */
export function holdRun(sim: MatchSim, i: number, m: AiMove, edge: number, across = 0): AiMove {
  const p = sim.players[i];
  const me = toTeam(p.team, p.x, p.y);
  const now = toTeam(p.team, p.vx, p.vy);
  // What he can still run before the line, allowing for the strides it takes to stop.
  const room = sim.runLine(p.team) - edge - me.y - Math.max(0, now.y) * 0.16;
  const v = toTeam(p.team, m.vx, m.vy);
  const most = clamp(room * 4.5, -SPRINT * 0.85, SPRINT);
  if (v.y <= most) return m;
  const speed = Math.hypot(v.x, v.y);
  v.y = most;
  if (across && speed > WALK) {
    const side = Math.abs(across) < 0.6 ? 0 : Math.sign(across);
    v.x = side * Math.min(Math.sqrt(Math.max(0, speed * speed - most * most)), 8.8, Math.abs(across) * 2.5);
  }
  const w = toTeam(p.team, v.x, v.y);
  return { ...m, vx: w.x, vy: w.y };
}

/** Seconds a player needs to get within reach of a point, given how he is moving now. */
export function timeTo(p: { x: number; y: number; vx: number; vy: number }, x: number, y: number, speed = SPRINT, reach = 0.9): number {
  // A player already running the other way has to turn first.
  const d = Math.hypot(x - (p.x + p.vx * 0.2), y - (p.y + p.vy * 0.2));
  return Math.max(0, d - reach) / speed + (d > reach ? 0.12 : 0);
}

/**
 * Who of a team (computer players without the ball) gets to a ball nobody has first, and where.
 * Their pass is only chased by someone who can actually beat the receiver to it (null = nobody can);
 * defenders need a moment to read it. A ball in the air is met where it comes down.
 */
export function chaseFor(sim: MatchSim, team: Team): Chase | null {
  const plan = sim.plans[team];
  if (plan.chaseTick === sim.tick) return plan.chase;
  plan.chaseTick = sim.tick;
  plan.chase = findChase(sim, team);
  return plan.chase;
}

function findChase(sim: MatchSim, team: Team): Chase | null {
  const b = sim.ball;
  const theirs = b.passTarget >= 0 && sim.players[b.passTarget].team !== team;
  const who: number[] = [];
  for (let k = team * PLAYERS_PER_TEAM + 1; k < (team + 1) * PLAYERS_PER_TEAM; k++) {
    const q = sim.players[k];
    if (q.human < 0 && q.stun <= 0) who.push(k);
  }
  if (b.flying) {
    const r = sim.receivePoint();
    let best: Chase | null = null;
    for (const i of who) {
      const t = timeTo(sim.players[i], r.x, r.y);
      if (!best || t < best.t) best = { i, t, ...r };
    }
    return best;
  }
  const react = theirs ? Math.max(0, readTime(sim, team) - (sim.tick - sim.passTick) * DT) : 0;
  let end = 1.8;
  if (theirs) {
    const q = sim.players[b.passTarget];
    // A through ball can be won at its spot too, for as long as it takes the runner to get there.
    end = sim.passTo
      ? Math.max(timeTo(q, sim.passTo.x, sim.passTo.y), (dist(b, sim.passTo) / sim.passPace) * 1.6)
      : Math.max(0, (Math.hypot(q.x - b.x, q.y - b.y) - 1.4) / PASS_SPEED);
  }
  let x = b.x;
  let y = b.y;
  let vx = b.vx;
  let vy = b.vy;
  const step = 0.08;
  let last: Chase | null = null;
  for (let t = 0; t <= end + 1e-6; t += step) {
    for (const i of who) {
      const p = sim.players[i];
      if (sim.noPickup[i] > t) continue;
      if (react + timeTo(p, x, y) <= t + 0.02) return { i, x, y, t };
    }
    if (sim.passTo && Math.hypot(sim.passTo.x - x, sim.passTo.y - y) <= Math.hypot(vx, vy) * step) {
      ({ x, y } = sim.passTo);
      vx = vy = 0;
    }
    x = clamp(x + vx * step, -HALF_W + 0.5, HALF_W - 0.5);
    y = clamp(y + vy * step, -HALF_L + 0.5, HALF_L - 0.5);
    if (!theirs) {
      const sp = Math.hypot(vx, vy);
      const k = sp > 0 ? Math.max(0, sp * (1 - 0.6 * step) - 3.2 * step) / sp : 0;
      vx *= k;
      vy *= k;
    }
  }
  if (theirs) return null;
  // Rolling away from everyone: the best placed goes after where it is heading.
  for (const i of who) {
    const t = timeTo(sim.players[i], x, y);
    if (!last || t < last.t) last = { i, x, y, t };
  }
  return last;
}
