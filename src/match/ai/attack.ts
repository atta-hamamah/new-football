// Attack without the ball, and choosing a pass.
//
// Every player looks for the best spot around his role's home: away from defenders, reachable before
// they get there, with a clear lane from the ball, at a different angle from everyone else, so the man
// on the ball always has a triangle to play with. When he is under pressure the nearest two come short.
// On top of that, players make runs. A run is sold with a step the other way, bends round the defender
// and is a flat-out sprint, timed for when the ball can actually be played.

import type { MatchSim } from '../sim';
import { runLine } from '../line';
import { PASS_SPEED, SPRINT, STRIDE, toTeam, WALK } from '../sim';
import { type AttackShape, attackShape, DEFENCES, type Job } from '../tactics';
import { wouldTie } from '../thread';
import { DT, HALF_L, HALF_W, PLAYERS_PER_TEAM, type Team } from '../types';
import {
  type AiMove,
  type Brain,
  clamp,
  dist,
  has,
  lastLine,
  laneGap,
  passClearance,
  type Pt,
  type RunKind,
  seek,
  holdRun,
  skillOf,
  type TeamPlan,
} from './common';

export function shapeOf(sim: MatchSim, team: Team): AttackShape {
  const t = sim.tactics[team];
  return attackShape(t.style, t.attack, t.extras.includes('backs'));
}

/** Seconds of flat-out counter-attack a team plays after winning the ball. */
const counterTime = (sim: MatchSim, team: Team) => DEFENCES[sim.tactics[team].defence].counter + (has(sim, team, 'break') ? 3 : 0);

/** Just won the ball, and still inside the time the team's defence plan gives to a flat-out counter-attack. */
export function onTheBreak(sim: MatchSim, team: Team): boolean {
  const plan = sim.plans[team];
  return plan.attacking && plan.won && (sim.tick - plan.turn) * DT < counterTime(sim, team);
}

/** Seconds between two changes of places (swapping lanes): time to get there and do something with it. */
const SWAP = 5.5;

/** How far a player off the ball stays behind the line he plays along (m): room for it to move without leaving him past it. */
const SHY = 1;

export interface PassOption {
  j: number;
  score: number;
  lofted: boolean;
  /** Metres to spare along the ground (negative = it would be cut out). */
  clear: number;
}

const NO_PASS: PassOption = { j: -1, score: -Infinity, lofted: false, clear: -9 };

/**
 * The best pass on. Each receiver is judged where he will be when the ball gets there, so a runner is
 * found in his stride, and each lane against defenders stepping across it. With the ground blocked the
 * ball can go over the top: a direct team's long ball, or a cross into the box.
 */
export function bestPass(sim: MatchSim, i: number): PassOption {
  const p = sim.players[i];
  const team = p.team;
  const foes = (1 - team) as Team;
  const tac = shapeOf(sim, team);
  const pt = toTeam(team, p.x, p.y);
  const line = lastLine(sim, team);
  const base = team * PLAYERS_PER_TEAM;
  const breaking = onTheBreak(sim, team) && pt.y < HALF_L - 14;
  // Over the top is on for a direct team, on the counter, and against anyone who leaves the space for it.
  const overTop = tac.loft || breaking || line < 7;
  const forward = tac.passForward + (breaking ? 0.12 : 0);
  const wide = Math.abs(pt.x) > 8 && pt.y > HALF_L - 20;
  let best = NO_PASS;
  for (let j = base + 1; j < base + PLAYERS_PER_TEAM; j++) {
    if (j === i) continue;
    const q = sim.players[j];
    if (q.stun > 0) continue;
    const br = sim.brain[j];
    const running = br.run > 0 && br.feint <= 0;
    const at = (t: number): Pt => ({
      x: clamp(q.x + q.vx * t, -HALF_W + 1, HALF_W - 1),
      y: clamp(q.y + q.vy * t, -HALF_L + 1, HALF_L - 1),
    });
    const space = (to: Pt, t: number) => {
      let open = 9;
      for (const e of sim.players) {
        if (e.team === team) continue;
        open = Math.min(open, Math.hypot(e.x + e.vx * t * 0.5 - to.x, e.y + e.vy * t * 0.5 - to.y));
      }
      return open;
    };
    const t = Math.hypot(q.x - p.x, q.y - p.y) / PASS_SPEED;
    const to = at(t);
    const d = Math.hypot(to.x - p.x, to.y - p.y);
    const open = space(to, t);
    const lt = toTeam(team, to.x, to.y);
    const gain = lt.y - pt.y;
    let worth = gain * forward * (gain < 0 ? 1.5 : 1);
    if (running && lt.y > line - 1) worth += tac.through;
    if (running && br.kind === 'onetwo') worth += 1 + 1.6 * tac.plan.oneTwo;
    if (running && br.kind === 'overlap') worth += 1 + tac.plan.overlap;
    if (Math.abs(lt.x) > 12) worth += tac.plan.wide;
    if (q.role === 5 && lt.y < line - 3) worth += tac.plan.drop * 0.8;
    // Over to the winger waiting alone on the other side; or up to the big man.
    const across = tac.plan.across > 0 && lt.x * pt.x < 0 && Math.abs(lt.x - pt.x) > 17 && open > 4;
    if (across) worth += tac.plan.across;
    const target = tac.plan.target && q.role === 5 && gain > 8;
    if (target) worth += 2;
    // In front of goal with room to shoot.
    if (lt.y > HALF_L - 9 && Math.abs(lt.x) < 8 && open > 1.8) worth += 2.5;
    // Straight back where it came from goes nowhere, unless he is on the move for it.
    if (j === sim.lastPasser && !running) worth -= 1;
    // It would close the thread round somebody.
    if (wouldTie(sim.players, sim.thread.knots, i, j)) worth += [0.6, 1.4, 2.4][skillOf(sim, team)];
    const clear = passClearance(sim, foes, p.x + p.fx * 0.9, p.y + p.fy * 0.9, to.x, to.y);
    const score =
      Math.min(open, 6) * 0.75 + worth - Math.max(0, d - 22) * 0.4 - (d < 4 ? 2.5 : 0) - (clear < 0 ? 8 : clear < 1 ? (1 - clear) * 2 : 0);
    if (score > best.score) best = { j, score, lofted: false, clear };
    // Over the top.
    const cross = wide && lt.y > HALF_L - 14 && Math.abs(lt.x) < 9 && d > 8;
    const long = across || target;
    if ((cross || (long && clear < 0.6) || (overTop && clear < 0.6 && d > 13 && gain > 6)) && d < 40) {
      const ft = 0.75 + d * 0.016;
      const land = at(ft);
      // It hangs in the air long enough for everyone near it to get there: what counts is who wins the race.
      let race = 6;
      for (const e of sim.players) if (e.team !== team) race = Math.min(race, dist(e, land));
      race -= dist(q, land) * 0.6;
      const lo = space(land, ft);
      // Nobody beats the target man in the air.
      if (target) race += 2;
      if (race > (cross ? 1.6 : 3)) {
        const s = Math.min(race, 6) * 0.7 + worth + (cross ? 2.8 * tac.plan.cross - 0.6 : tac.loft || breaking || long ? -1.8 : -3);
        if (s > best.score) best = { j, score: s, lofted: true, clear: lo };
      }
    }
  }
  return best;
}

/**
 * Getting it away from our own goal: the teammate up the pitch with the best chance of winning a long
 * ball, however slim. Losing it up there beats losing it here. -1 when nobody is far enough up.
 */
export function clearance(sim: MatchSim, i: number): number {
  const p = sim.players[i];
  const pt = toTeam(p.team, p.x, p.y);
  let best = -1;
  let bestS = -Infinity;
  for (let j = p.team * PLAYERS_PER_TEAM + 1; j < (p.team + 1) * PLAYERS_PER_TEAM; j++) {
    const q = sim.players[j];
    const qt = toTeam(p.team, q.x, q.y);
    if (j === i || qt.y - pt.y < 11) continue;
    let open = 8;
    for (const e of sim.players) if (e.team !== p.team) open = Math.min(open, dist(e, q));
    const s = open + (qt.y - pt.y) * 0.12 + Math.abs(qt.x) * 0.08;
    if (s > bestS) [bestS, best] = [s, j];
  }
  return best;
}

// --- where to be ------------------------------------------------------------------------------------

/** Roles in the order they pick their spots: forwards first, then the support fills in around them. */
const ATTACK_ORDER = [5, 3, 4, 6, 1, 2];

const RING = Array.from({ length: 8 }, (_, k) => ({ x: Math.cos((k * Math.PI) / 4), y: Math.sin((k * Math.PI) / 4) }));

/**
 * A role's home in attack: its lane, slid towards the ball, at its depth in the team's shape.
 * The shape moves as one around the man on the ball: `c` is where the team's middle is, given where he
 * plays (a defender on the ball deep in his half has everyone else ahead of him; the striker on it, behind).
 */
function anchorFor(role: number, job: Job, h: Pt, c: number, line: number, opps: Pt[]): Pt {
  let lane = job.x;
  let ahead = job.ahead;
  let max = job.max;
  let follow = job.follow;
  const ballSide = Math.sign(job.x) === Math.sign(h.x) && Math.abs(h.x) > 4;
  if (job.rest) {
    // The defender on the ball's side pushes on; the other tucks in to cover the middle.
    if (ballSide) {
      ahead += job.overlap ?? 0;
      max += job.overlap ?? 0;
    } else lane *= job.fly ? 0.85 : 0.6;
  } else if (job.weak && !ballSide && Math.abs(h.x) > 3) {
    // Everybody is over there: he stays out here on his own, up the pitch, until the ball comes across.
    lane = Math.sign(job.x) * job.weak;
    follow = 0;
    ahead += 3;
  }
  let x = clamp(lane + (h.x - lane) * follow, -(HALF_W - 3), HALF_W - 3);
  let y = Math.min(clamp(c + ahead, h.y + job.min, h.y + max), job.top);
  // Near their box the forwards attack it: the 7 the near post, the far winger the far post,
  // the near winger stays wide for the ball down the line, the 4 waits at the edge for the cut-back.
  const box = BOX_SPOT[role]?.(h);
  const k = box ? clamp((h.y - (HALF_L - 30)) / 12, 0, 1) : 0;
  if (box && k > 0) {
    x += (box.x - x) * k;
    y += (Math.min(box.y, job.top) - y) * k;
  }
  if (job.rest) {
    // Behind the ball, and goal-side of any forward of theirs left up the pitch in this lane:
    // no free run at our goal on the counter.
    // Never so far back that the team splits in two, unless one of theirs is lurking back there.
    // One who bombs on goes past the ball on its side, and leaves whoever is up there to the others.
    const on = job.fly && (ballSide || Math.abs(h.x) <= 4);
    y = clamp(y, h.y - 13, h.y + (on ? 7 : -1.5));
    if (on) return { x, y: clamp(Math.min(y, line - SHY), -HALF_L + 7, HALF_L - 9) };
    for (const o of opps) if (o.y < y + 2 && Math.abs(o.x - x) < 9) y = Math.min(y, o.y - 2.5);
    y = Math.max(y, -HALF_L + 7);
  } else {
    // On the shoulder of their last defender until it is time to run in behind.
    y = Math.min(y, line - SHY);
  }
  return { x, y: clamp(y, -HALF_L + 5, HALF_L - 5) };
}

/** Where each attacking role goes when the ball is near the box we attack (by role; defenders stay put). */
const BOX_SPOT: (((h: Pt) => Pt) | null)[] = [
  null,
  null,
  null,
  (h) => (h.x < -4 ? { x: -16, y: Math.min(h.y + 3, HALF_L - 6) } : { x: -4, y: HALF_L - 6.5 }),
  (h) => (h.x > 4 ? { x: 16, y: Math.min(h.y + 3, HALF_L - 6) } : { x: 4, y: HALF_L - 6.5 }),
  (h) => ({ x: clamp(h.x * 0.3, -4, 4), y: HALF_L - 5.5 }),
  (h) => ({ x: clamp(h.x * 0.4, -6, 6), y: HALF_L - 12 }),
];

interface SpotWorld {
  tac: AttackShape;
  /** The man on the ball (or our pass's receiver), and whether there is one. */
  h: Pt;
  hasHub: boolean;
  line: number;
  opps: Pt[];
  keeper: Pt;
  /** Spots teammates already hold or have claimed. */
  taken: Pt[];
}

/** How good a spot is for a player (now at `me`) without the ball. */
function spotScore(w: SpotWorld, job: Job, anchor: Pt, me: Pt, prev: Pt, c: Pt): number {
  const { tac, h } = w;
  // Stay near the role's home: that keeps the shape (and the width) of the team.
  const da = dist(c, anchor);
  let s = -0.22 * da - 0.025 * da * da;
  // Room around it, where the defenders will be a moment from now, and getting there before they do.
  let open = 9;
  for (const o of w.opps) open = Math.min(open, dist(o, c));
  if (c.y > HALF_L - 9) open = Math.min(open, dist(w.keeper, c) + 1);
  s += tac.w.open * Math.min(open, 5) - (open < 2 ? 3 : 0);
  s += 0.12 * clamp(open - dist(me, c) * 0.8, -5, 4);
  // A clear line for the pass.
  const dc = dist(c, h);
  if (w.hasHub) {
    let lane = 9;
    for (const o of w.opps) lane = Math.min(lane, laneGap(h.x, h.y, c.x, c.y, o.x, o.y));
    s += tac.w.lane * Math.min(lane, 3.5) - (lane < 1.2 + dc * 0.05 ? 2.5 : 0);
  }
  // Ground gained, and a sight of goal for the attackers.
  s += tac.w.prog * (c.y - h.y) * 0.3;
  if (!job.rest) s += tac.w.goal * Math.max(0, 1 - Math.hypot(c.x, HALF_L - c.y) / 20);
  // Room from teammates, and a different angle from theirs: triangles, not queues.
  const angle = Math.atan2(c.x - h.x, c.y - h.y);
  for (const t of w.taken) {
    const d = dist(t, c);
    if (d < tac.space) s -= (tac.space - d) ** 2 * 0.2;
    if (t === h || !w.hasHub) continue;
    const da2 = Math.abs(Math.atan2(t.x - h.x, t.y - h.y) - angle);
    const turn = Math.min(da2, Math.PI * 2 - da2);
    if (turn < 0.45) s -= (0.45 - turn) * 2.5;
  }
  // Close enough to be an option, not so close the carrier's marker picks off both.
  if (dc < job.near) s -= (job.near - dc) * 0.9;
  if (dc > tac.far) s -= (dc - tac.far) * 0.4;
  // Not hugging the touchline (unless that is the job) or the goal line.
  const ex = Math.abs(c.x) - Math.max(HALF_W - 5, Math.abs(job.x));
  if (ex > 0) s -= ex * 0.5;
  const ey = c.y - (HALF_L - 6);
  if (ey > 0) s -= ey * 0.6;
  // A little loyalty to the current spot, so nobody dithers between two equal ones.
  if (dist(c, prev) < 1.2) s += 0.7;
  return s;
}

function bestSpot(w: SpotWorld, job: Job, anchor: Pt, me: Pt, prev: Pt): Pt {
  const yMax = job.rest ? anchor.y + 1.5 : Math.min(job.top, w.line - SHY);
  const cands: Pt[] = [anchor, prev];
  for (const r of [job.roam * 0.5, job.roam]) for (const u of RING) cands.push({ x: anchor.x + u.x * r, y: anchor.y + u.y * r });
  let best = anchor;
  let bestS = -Infinity;
  for (const c0 of cands) {
    const c = { x: clamp(c0.x, -(HALF_W - 2.5), HALF_W - 2.5), y: clamp(c0.y, -HALF_L + 4, Math.max(-HALF_L + 4, yMax)) };
    const s = spotScore(w, job, anchor, me, prev, c);
    if (s > bestS) {
      bestS = s;
      best = c;
    }
  }
  return best;
}

// --- runs ---------------------------------------------------------------------------------------------

/** Sends a player on a run to `to`, bending round `bend` on the way, sold with a step the other way. */
function startRun(sim: MatchSim, i: number, kind: RunKind, me: Pt, to: Pt, bend: Pt | null, feint: number): void {
  const br = sim.brain[i];
  const team = sim.players[i].team;
  br.kind = kind;
  br.rx = clamp(to.x, -(HALF_W - 2), HALF_W - 2);
  br.ry = clamp(to.y, -HALF_L + 4, HALF_L - 4);
  br.bx = bend?.x ?? me.x;
  br.by = bend?.y ?? me.y;
  br.bent = !bend;
  const way = bend ? dist(me, bend) + dist(bend, to) : dist(me, to);
  br.feint = feint;
  br.run = Math.min(2.6, way / SPRINT + 0.4) + feint;
  // Most wait on the shoulder; now and then someone gambles on going a stride early.
  br.edge = sim.rng.chance(0.35) ? -1.6 : 0;
  br.cd = br.run + 1 + sim.rng.next() * 1.4;
  if (feint > 0) {
    // The step the other way, back towards where he came from and a little across.
    const d = dist(me, to) || 1;
    const f = toTeam(team, (-(to.x - me.x) / d) * 0.8, (-(to.y - me.y) / d) * 0.8);
    br.fx = f.x;
    br.fy = f.y;
  }
}

/** The channel in behind with the most room: between two defenders rather than at one, and not where a teammate is already going. */
function behindTarget(job: Job, me: Pt, line: number, opps: Pt[], h: Pt, others: Pt[]): Pt {
  const y = Math.min(HALF_L - 5, job.top + 3, line + 5 + 4 * job.runs);
  let best = me.x;
  let bestS = -Infinity;
  for (const x0 of [me.x, me.x * 0.4, me.x - 5, me.x + 5, me.x - 9, me.x + 9]) {
    const x = clamp(x0, -(HALF_W - 4), HALF_W - 4);
    let open = 7;
    for (const o of opps) open = Math.min(open, Math.hypot(o.x - x, o.y - y));
    let lane = 4;
    for (const o of opps) lane = Math.min(lane, laneGap(h.x, h.y, x, y, o.x, o.y));
    let s = open + lane - Math.abs(x - me.x) * 0.25 - Math.abs(x) * 0.12;
    for (const o of others) s -= Math.max(0, 10 - Math.hypot(o.x - x, o.y - y)) * 0.9;
    if (s > bestS) {
      bestS = s;
      best = x;
    }
  }
  return { x: best, y };
}

/** Runs across the defender and then in behind, rather than straight at him. */
function bendFor(me: Pt, to: Pt, opps: Pt[]): Pt | null {
  let near: Pt | null = null;
  for (const o of opps) {
    if (o.y < me.y - 1 || laneGap(me.x, me.y, to.x, to.y, o.x, o.y) > 2.2) continue;
    if (!near || dist(o, me) < dist(near, me)) near = o;
  }
  if (!near) return null;
  const side = Math.sign(to.x - near.x) || Math.sign(me.x - near.x) || 1;
  return { x: clamp(near.x + side * 2.8, -(HALF_W - 2), HALF_W - 2), y: near.y - 0.5 };
}

/** Moving on a run: the step the other way, round the bend, then flat out to the end of it. */
export function runMove(sim: MatchSim, i: number): AiMove {
  const p = sim.players[i];
  const br = sim.brain[i];
  if (br.feint > 0) {
    br.feint -= DT;
    return { vx: br.fx * WALK, vy: br.fy * WALK, look: sim.ball };
  }
  const me = toTeam(p.team, p.x, p.y);
  if (!br.bent && (Math.hypot(br.bx - me.x, br.by - me.y) < 1.8 || me.y > br.by + 1)) br.bent = true;
  const d = Math.hypot(br.rx - me.x, br.ry - me.y);
  if (br.bent && d < 0.8) br.run = 0;
  const a = br.bent ? toTeam(p.team, br.rx, br.ry) : toTeam(p.team, br.bx, br.by);
  // Up to the line at full speed and along it, until the ball is played: then he is away (see aiThink).
  return holdRun(sim, i, seek(p.x, p.y, a.x, a.y, SPRINT, br.bent ? 0.8 : 0.1), br.edge, br.rx - me.x);
}

// --- the plan -----------------------------------------------------------------------------------------

export function planAttack(sim: MatchSim, team: Team, plan: TeamPlan): void {
  plan.hunters = [];
  plan.cover = -1;
  const tac = shapeOf(sim, team);
  const P = sim.players;
  const b = sim.ball;
  const rng = sim.rng;
  const base = team * PLAYERS_PER_TEAM;
  // Play revolves around the man on the ball, or the receiver of our pass on its way.
  const hub = b.owner >= 0 ? b.owner : b.passTarget;
  const hp = hub >= 0 ? P[hub] : null;
  const h = hp ? toTeam(team, hp.x + hp.vx * 0.4, hp.y + hp.vy * 0.4) : toTeam(team, b.x, b.y);
  const opps: Pt[] = [];
  let keeper: Pt = { x: 0, y: HALF_L };
  for (const q of P) {
    if (q.team === team) continue;
    const o = toTeam(team, q.x + q.vx * 0.35, q.y + q.vy * 0.35);
    if (q.role === 0) keeper = o;
    else opps.push(o);
  }
  // The line they play along: level with it is as far as anyone goes before the ball is played. With a pass on its way
  // it is where the ball will be when the next one can be.
  const next = b.owner < 0 && hp ? toTeam(team, hp.x, hp.y).y : -HALF_L;
  const line = Math.min(Math.max(runLine(P, team, b.y), next), HALF_L - 4);
  let pressure = 99;
  for (const o of opps) pressure = Math.min(pressure, dist(o, h));
  // A run is only worth making when the man on the ball can play it: facing forward, and for the
  // computer nobody on top of him (a human can thread it under pressure).
  let free = false;
  const coming = b.owner < 0 && b.passTarget >= 0;
  if (hp && b.owner === hub && hp.role !== 0) {
    const face = toTeam(team, hp.fx, hp.fy);
    free = face.y > -0.3 && (hp.human >= 0 || pressure > 1.8);
  }
  // Just won it: the forwards go at once, before the other team is back in shape.
  const breaking = onTheBreak(sim, team) && h.y < HALF_L - 14;
  // Where the team's middle is: the ball, less how far up or back the man on it normally plays.
  const hubAhead = !hp ? 0 : hp.role === 0 ? -16 : (tac.jobs[hp.role]?.ahead ?? 0);
  const c = h.y - 0.5 * hubAhead;
  const w: SpotWorld = { tac, h, hasHub: hp !== null, line, opps, keeper, taken: hp ? [h] : [] };

  const at = (r: number): Pt => toTeam(team, P[base + r].x, P[base + r].y);
  const idle = (r: number) => base + r !== hub && P[base + r].human < 0 && sim.brain[base + r].run <= 0 && P[base + r].stun <= 0;
  let running = 0;
  let backUp = false;
  for (let r = 1; r < PLAYERS_PER_TEAM; r++) {
    if (base + r !== hub && P[base + r].human >= 0) w.taken.push(at(r));
    const br = sim.brain[base + r];
    if (br.run > 0 && br.kind !== 'onetwo') running++;
    if (br.run > 0 && r <= 2) backUp = true;
  }
  const fast = breaking && has(sim, team, 'break');
  // The target man has it, or it is on its way to him: go past him, now.
  const lay = tac.plan.target && !!hp && hp.role === 5;
  const runners = tac.runners + (breaking ? (counterTime(sim, team) > 3 ? 2 : 1) : 0) + (lay ? 2 : 0);

  // Swapping lanes: every few seconds the striker and one of the wingers do each other's job.
  const jobs = [0, 1, 2, 3, 4, 5, 6];
  if (has(sim, team, 'swap')) {
    const beat = Math.floor((sim.tick * DT) / SWAP) % 4;
    const wing = beat === 1 ? 3 : beat === 3 ? 4 : 0;
    const busy = (r: number) => base + r === hub || P[base + r].human >= 0;
    if (wing && !busy(wing) && !busy(5)) [jobs[wing], jobs[5]] = [5, wing];
  }

  // The passer goes for the return: past his man, into the space ahead of him.
  for (let r = 1; r < PLAYERS_PER_TEAM; r++) {
    const br = sim.brain[base + r];
    if (br.give <= 0 || br.giveTo !== hub || !idle(r)) continue;
    br.give = 0;
    const me = at(r);
    if (r <= 2 && (backUp || me.y > 6)) continue;
    const go = r <= 2 ? 8 : 11;
    let to: Pt | null = null;
    let bestS = 1.5;
    for (const dx of [0, -4, 4, -7, 7]) {
      const s = { x: clamp(me.x + dx, -(HALF_W - 3), HALF_W - 3), y: Math.min(me.y + go, HALF_L - 5) };
      if (s.y < me.y + 4) continue;
      let open = 6;
      let lane = 4;
      for (const o of opps) {
        open = Math.min(open, dist(o, s));
        lane = Math.min(lane, laneGap(h.x, h.y, s.x, s.y, o.x, o.y));
      }
      const score = open + lane * 0.8 - Math.abs(dx) * 0.15;
      if (score > bestS) [bestS, to] = [score, s];
    }
    if (to) startRun(sim, base + r, 'onetwo', me, to, bendFor(me, to, opps), 0);
    if (to && r <= 2) backUp = true;
  }

  // The overlap: a wide man on the ball is passed on the outside by the defender behind him
  // (on the inside when he is hugging the line).
  if (hp && hub !== base + 1 && hub !== base + 2 && Math.abs(h.x) > 7 && h.y > -18 && h.y < HALF_L - 9 && !backUp && running <= runners) {
    const s = Math.sign(h.x);
    const r = s < 0 ? 1 : 2;
    const me = at(r);
    if (idle(r) && sim.brain[base + r].cd <= 0 && me.y < h.y + 1 && me.y > h.y - 15 && rng.chance(tac.plan.overlap * 0.45)) {
      const outside = Math.abs(h.x) < HALF_W - 6;
      const x = outside ? s * (HALF_W - 2.5) : s * 8;
      startRun(sim, base + r, 'overlap', me, { x, y: Math.min(h.y + 10, HALF_L - 6) }, { x, y: h.y - 1 }, 0);
      running++;
    }
  }

  // The striker drops off his marker to show for the ball: whoever follows leaves a hole behind.
  if (hp && hp.role !== 5 && idle(5) && sim.brain[base + 5].cd <= 0 && (free || coming) && rng.chance(tac.plan.drop * 0.22)) {
    const me = at(5);
    const d = dist(me, h);
    if (d > 11 && me.y > h.y + 4) {
      const k = 8 / d;
      startRun(sim, base + 5, 'drop', me, { x: h.x + (me.x - h.x) * k, y: h.y + (me.y - h.y) * k }, null, 0);
      // The others know what it is for: they may go in behind at once.
      for (const r of [3, 4, 6]) sim.brain[base + r].cd = Math.min(sim.brain[base + r].cd, 0.35);
    }
  }

  // Under pressure two come short to help: always a way out. The middle and the back before the wingers,
  // who keep the pitch wide, and the 7 only when dropping off is his job.
  const help: number[] = [];
  if (hp && pressure < 2.6 && h.y < HALF_L - 12) {
    const stay = (r: number) => (r === 5 ? tac.plan.drop <= 0.5 : (r === 3 || r === 4) && tac.plan.id === 'wings');
    const far = (r: number) => dist(at(r), h) + (r === 3 || r === 4 ? 7 : 0);
    help.push(
      ...[1, 2, 3, 4, 5, 6]
        .filter((r) => idle(r) && !stay(r))
        .sort((p, q) => far(p) - far(q))
        .slice(0, 2),
    );
  }

  for (const role of ATTACK_ORDER) {
    const i = base + role;
    const q = P[i];
    if (i === hub || q.human >= 0) {
      plan.spot[role] = { x: q.x, y: q.y };
      continue;
    }
    const as = jobs[role];
    const job = tac.jobs[as]!;
    const br = sim.brain[i];
    const me = toTeam(team, q.x, q.y);
    if (br.run <= 0 && br.cd <= 0 && job.runs > 0 && q.stun <= 0 && running < runners && !help.includes(role)) {
      const room = line < HALF_L - 8 && me.y > line - (fast ? 14 : 9);
      const third = coming && me.y > h.y - 3 && rng.chance(tac.plan.third * job.runs * 0.5);
      const go = room && ((free && rng.chance(job.runs * (breaking ? 0.7 : 0.4))) || third || (lay && !job.rest && rng.chance(0.5)));
      if (go) {
        const others: Pt[] = [];
        for (let r = 1; r < PLAYERS_PER_TEAM; r++) {
          const o = sim.brain[base + r];
          if (r !== role && o.run > 0) others.push({ x: o.rx, y: o.ry });
        }
        const to = behindTarget(job, me, line, opps, h, others);
        startRun(sim, i, third ? 'third' : 'behind', me, to, bendFor(me, to, opps), breaking || third ? 0 : 0.26);
        running++;
      }
    }
    if (br.run > 0) {
      const to = { x: br.rx, y: br.ry };
      w.taken.push(to);
      plan.spot[role] = toTeam(team, to.x, to.y);
      plan.speed[role] = SPRINT;
      continue;
    }
    let anchor = anchorFor(as, job, h, c, line, opps);
    // Everybody over to the ball's side, but for the man waiting on the other.
    if (tac.plan.across > 0 && Math.abs(h.x) > 6 && !(job.weak && job.x * h.x < 0)) anchor.x += (h.x - anchor.x) * 0.32;
    // On the break the forwards go; on a fast break they go all the way.
    if (breaking && !job.rest) anchor.y = Math.min(fast && as !== 6 ? line : anchor.y + (fast ? 10 : 6), line - SHY, HALF_L - 6);
    if (help.includes(role)) {
      const d = dist(anchor, h) || 1;
      const k = Math.min(1, (help[0] === role ? 9.5 : 13) / d);
      anchor = { x: h.x + (anchor.x - h.x) * k, y: h.y + (anchor.y - h.y) * k };
    }
    const spot = bestSpot(w, job, anchor, me, toTeam(team, plan.spot[role].x, plan.spot[role].y));
    w.taken.push(spot);
    plan.spot[role] = toTeam(team, spot.x, spot.y);
    // Left beyond the line: back behind it, quickly, ready to go again.
    if (!job.rest && me.y > line - 0.2) {
      plan.speed[role] = SPRINT * 0.85;
      continue;
    }
    // Change of pace: sprint when it matters, stride across the pitch, stroll into a yard of space.
    const d = dist(spot, me);
    plan.speed[role] = d > 12 || (breaking && d > 5) ? SPRINT * 0.92 : d > 4 || help.includes(role) ? STRIDE : WALK * 0.8;
  }

  // Calling for it: whoever has worked himself free for the man on the ball shouts.
  if (hp && hp.human >= 0 && b.owner === hub && sim.tick % 2 === 0) {
    const o = bestPass(sim, hub);
    if (o.j >= 0 && o.score > 5.2 && o.clear > 0.4) sim.brain[o.j].call = 0.55;
  }
}

/** Called when a pass is played: the passer may go for the return. */
export function onPass(sim: MatchSim, from: number, to: number): void {
  const p = sim.players[from];
  const br: Brain = sim.brain[from];
  sim.plans[p.team].tick = -1e6;
  if (p.role === 0) return;
  if (sim.rng.chance(shapeOf(sim, p.team).plan.oneTwo)) {
    br.give = 2.2;
    br.giveTo = to;
    br.cd = 0;
  }
}
