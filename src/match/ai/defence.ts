// Defence: hunting the man on the ball, covering behind the hunter, marking, and holding the lines.
//
// The man on the ball is not simply run at. The first hunter arrives goal-side, holds him up at arm's
// length facing him, then picks his moment: he crouches, and lunges. Dodge the lunge and he is off
// balance and beaten. A second hunter (a press, or danger near goal) comes from the other side.
// Behind them everyone else moves as one block that slides with the ball, drops when the man on the
// ball has time to look up and steps out when he hasn't. Markers are shared out so the whole team
// has the least running to do, and stay goal-side and a little ball-side of their man.

import type { MatchSim } from '../sim';
import { FLAT_OUT, foulFrom, SPRINT, STRIDE, toTeam, WALK } from '../sim';
import { type DefenceDef, DEFENCES } from '../tactics';
import { BOX_HALF_W, DT, HALF_L, HALF_W, PLAYERS_PER_TEAM, type Team } from '../types';
import { type AiMove, clamp, dist, has, type Pt, readTime, seek, skillOf, type TeamPlan, timeTo } from './common';

/** How far off the man on the ball a hunter holds him up (just out of tackling reach). */
const CONTAIN = 2.35;
/** Seconds an opponent can be past the line before somebody goes with him. */
const LINGER = 0.9;
/** A lunge: crouch (easy to hard: the warning to get out of the way, or over him), then this fast for this long. */
const WINDUP = [0.32, 0.27, 0.21];
export const LUNGE = 0.24;
export const LUNGE_SPEED = 16.2;

/**
 * How rash they are, easy to hard: the chance (every tick) of going in from behind when there is nothing else on.
 * A person runs away from them more than a computer does, and gets more of it.
 */
const RASH = [0.02, 0.012, 0.007];
/** The same for a slide after a person who is getting away. */
const SLIDE_RASH = [0.25, 0.24, 0.22];

/** Speed that suits the distance to go: stroll, stride or sprint. */
function pace(d: number, urgent: boolean): number {
  if (urgent && d > 3) return SPRINT;
  return d > 10 ? SPRINT * 0.92 : d > 3.5 ? STRIDE : WALK * 0.85;
}

/**
 * Shares the opponents out among the free defenders for the least total cost. `cost[d][f]` may be
 * Infinity; leaving a defender without a man costs `idle`. Small teams, so every split can be tried.
 */
export function shareOut(cost: number[][], idle: number): number[] {
  const n = cost.length;
  const m = cost[0]?.length ?? 0;
  let best = Infinity;
  let pick: number[] = new Array<number>(n).fill(-1);
  const cur: number[] = new Array<number>(n).fill(-1);
  const go = (d: number, used: number, sum: number): void => {
    if (sum >= best) return;
    if (d === n) {
      best = sum;
      pick = [...cur];
      return;
    }
    for (let f = 0; f < m; f++) {
      if (used & (1 << f) || cost[d][f] === Infinity) continue;
      cur[d] = f;
      go(d + 1, used | (1 << f), sum + cost[d][f]);
    }
    cur[d] = -1;
    go(d + 1, used, sum + idle);
  };
  go(0, 0, 0);
  return pick;
}

export function planDefence(sim: MatchSim, team: Team, plan: TeamPlan): void {
  const P = sim.players;
  const b = sim.ball;
  const def: DefenceDef = DEFENCES[sim.tactics[team].defence];
  const base = team * PLAYERS_PER_TEAM;
  const theirs = (i: number) => i >= 0 && P[i].team !== team;
  // The man on the ball, or the one about to be.
  const carrier = theirs(b.owner) ? b.owner : theirs(b.passTarget) ? b.passTarget : -1;
  const o = carrier >= 0 ? P[carrier] : null;
  const bt = o ? toTeam(team, o.x + o.vx * 0.3, o.y + o.vy * 0.3) : toTeam(team, b.x + b.vx * 0.3, b.y + b.vy * 0.3);
  const diff = skillOf(sim, team);
  const since = (sim.tick - plan.turn) * DT;
  // Just lost it: straight back in, for longer and with more men when that is what they are told.
  const pounce = has(sim, team, 'swarm');
  const swarm = plan.won && since < def.counterPress + (pounce ? 1.5 : 0);
  const highLine = has(sim, team, 'line');
  // The trap: out by the line there is no way out for him.
  const trapped = def.trap > 0 && Math.abs(bt.x) > 10 && bt.y < 27;
  const at = (r: number): Pt => toTeam(team, P[base + r].x, P[base + r].y);
  // Right in front of goal everyone goes in; within shooting range, no more waiting.
  const close = bt.y < -HALF_L + def.guard - 5 && Math.abs(bt.x) < BOX_HALF_W + 2;
  const danger = bt.y < -HALF_L + def.guard && Math.abs(bt.x) < BOX_HALF_W + 4;

  // Someone who has just strayed past the line is on his way back: nobody follows him, and the line holds.
  // If he stays there he is a man free in front of goal, and gets picked up.
  const foes = (1 - team) as Team;
  const straying = (i: number) => i !== carrier && sim.beyond[i] > 0 && sim.beyond[i] < LINGER;

  // --- who hunts, who covers ---
  const humanNear = o
    ? P.some(
        (q, i) =>
          q.team === team && q.human >= 0 && q.stun <= 0 && sim.down[i] <= 0 && sim.tied[i] <= 0 && Math.hypot(q.x - o.x, q.y - o.y) < 8,
      )
    : false;
  const engaged = swarm || danger || trapped || bt.y < def.engage;
  plan.press = engaged;
  let hunters =
    !o || o.role === 0
      ? 0
      : engaged
        ? def.hunters +
          (swarm ? (pounce && since < 1.2 ? 2 : 1) : 0) +
          (trapped && !swarm ? def.trap : 0) +
          (close && def.hunters < 2 && !trapped ? 1 : 0)
        : 1;
  // You are on him already: a teammate covers behind you instead of getting in your way.
  if (humanNear && hunters > 0) hunters--;
  /** Whether one of theirs without the ball would be through on goal if the man at `me` left. */
  const loose = (me: Pt) =>
    P.some((q, i) => {
      if (q.team === team || q.role === 0 || i === carrier || straying(i)) return false;
      const a = toTeam(team, q.x, q.y);
      return a.y < me.y + 4 && Math.abs(a.x - me.x) < 14;
    });
  const ranked: { r: number; s: number }[] = [];
  if (o) {
    for (let r = 1; r < PLAYERS_PER_TEAM; r++) {
      const q = P[base + r];
      if (q.human >= 0 || q.stun > 0) continue;
      const me = at(r);
      // Seconds to get to him; someone he has already gone past has further to go than it looks.
      let s = timeTo(q, o.x + o.vx * 0.25, o.y + o.vy * 0.25) + (me.y > bt.y + 1.5 ? 0.3 : 0);
      // The marker of the man on the ball goes to him; whoever was hunting keeps at it.
      if (sim.brain[base + r].mark === carrier) s -= def.man ? 0.8 : 0.25;
      if (plan.hunters.includes(base + r)) s -= 0.3;
      // The last men don't fly out of the line unless they have to.
      if (r <= 2 && bt.y > -4) s += 0.35;
      // Least of all when he is all that stands between one of theirs and our goal.
      if (r <= 2 && !danger && loose(me)) s += 1.3;
      // Tied up: somebody else will have to.
      if (sim.tied[base + r] > 0) s += 2.5;
      ranked.push({ r, s });
    }
    ranked.sort((x, y) => x.s - y.s);
  }
  plan.hunters = ranked.slice(0, hunters).map((x) => base + x.r);
  const lead = plan.hunters[0] ?? -1;
  // Someone behind the hunter, in case he is beaten.
  plan.cover = -1;
  // (a man-marking team has nobody spare for that).
  if (o && (!def.man || danger) && (lead >= 0 || humanNear)) {
    let bestS = Infinity;
    for (const { r } of ranked) {
      if (plan.hunters.includes(base + r) || r === 5) continue;
      const me = at(r);
      const s = Math.hypot(me.x - bt.x * 0.75, me.y - (bt.y - 5)) + (me.y > bt.y ? 4 : 0);
      if (s < bestS) [bestS, plan.cover] = [s, base + r];
    }
  }

  // --- the block: lines that slide, drop and step out together ---
  let onBall = 99;
  for (let r = 1; r < PLAYERS_PER_TEAM; r++) if (o) onBall = Math.min(onBall, Math.hypot(P[base + r].x - o.x, P[base + r].y - o.y));
  const facing = o ? toTeam(team, o.fx, o.fy).y : 0;
  // Time to look up and run at us: drop off. Closed down or facing his own goal: step out.
  const step = !o ? 0 : onBall > 3.5 && facing < 0 ? -2 : onBall < 3 && facing > -0.2 ? 1.5 : 0;
  let back = clamp(Math.min(bt.y - def.behind + step + (highLine ? 3.5 : 0), bt.y - 2.5), def.low, def.high + (highLine ? 9 : 0));
  // Near our box nobody of theirs is left standing behind the line: it drops with him.
  if (bt.y < -HALF_L + 20) {
    for (let i = foes * PLAYERS_PER_TEAM + 1; i < (foes + 1) * PLAYERS_PER_TEAM; i++) {
      if (straying(i)) continue;
      const a = toTeam(team, P[i].x, P[i].y);
      if (Math.abs(a.x) < 12) back = Math.min(back, Math.max(a.y - 0.8, -HALF_L + 3.5));
    }
  }
  const mid = clamp(back + 8 * def.depth, -HALF_L + 8, Math.max(back + 4, bt.y + 3));
  const slide = bt.x * def.slide;
  const home: Pt[] = [
    { x: 0, y: 0 },
    { x: -8 * def.width + slide, y: back },
    { x: 8 * def.width + slide, y: back },
    { x: -13.5 * def.width + slide, y: mid + 0.5 },
    { x: 13.5 * def.width + slide, y: mid + 0.5 },
    // The striker screens the pass back, and stays up for the counter.
    // Well off the ball either way: his job is the next pass, not this one.
    { x: bt.x * 0.25, y: engaged ? clamp(bt.y + 9, def.outlet, 24) : bt.y - 8 },
    { x: slide * 1.1, y: mid - 1 },
  ];
  for (const p of home) p.x = clamp(p.x, -(HALF_W - 3), HALF_W - 3);

  // --- marking ---
  const free: number[] = [];
  for (const r of [1, 2, 6, 3, 4, 5]) {
    const i = base + r;
    if (P[i].human >= 0 || plan.hunters.includes(i) || i === plan.cover) continue;
    if (r === 5 && !def.man && !def.lanes && !danger) continue;
    free.push(r);
  }
  const men: { i: number; p: Pt; threat: number }[] = [];
  P.forEach((q, i) => {
    if (q.team === team || q.role === 0 || i === carrier || straying(i)) return;
    // A human of ours is already on him.
    if (P.some((m) => m.team === team && m.human >= 0 && Math.hypot(m.x - q.x, m.y - q.y) < 2.5)) return;
    // A zone sees the run coming; a man-marker can only react to it.
    const see = def.man ? -0.3 : 0.35;
    const p = toTeam(team, q.x + q.vx * see, q.y + q.vy * see);
    // Danger: near our goal, central, near the ball, and most of all left alone behind the line.
    const threat =
      clamp((6 - p.y) / 12, 0, 3) +
      (p.y < -HALF_L + 16 && Math.abs(p.x) < 11 ? 1.5 : 0) +
      clamp((14 - dist(p, bt)) / 14, 0, 1) +
      (sim.beyond[i] >= LINGER ? 2 : 0);
    if (def.man || p.y < Math.max(bt.y + 3, -6) || dist(p, bt) < 12) men.push({ i, p, threat });
  });
  const cost = free.map((r) => {
    const me = at(r);
    const br = sim.brain[base + r];
    return men.map(({ i, p, threat }) => {
      const near = dist(me, p);
      const far = dist(home[r], p);
      if (!def.man && far > def.zone + threat * 5) return Infinity;
      // Keep your man: swapping is how runners get lost.
      const keep = br.mark === i ? (def.man ? 9 : 3) : 0;
      return near * 0.6 + far * (def.man ? 0.25 : 0.5) - threat * 4 - keep + 8;
    });
  });
  const pick = free.length && men.length ? shareOut(cost, def.man ? 40 : 15) : free.map(() => -1);
  const deepest = men.reduce<(typeof men)[number] | null>((d, m) => (!d || m.p.y < d.p.y ? m : d), null);
  const tight = def.mark * [1.25, 1, 0.85][diff];
  const spot: Pt[] = [];
  for (let r = 1; r < PLAYERS_PER_TEAM; r++) spot[r] = { ...home[r] };
  free.forEach((r, k) => {
    const br = sim.brain[base + r];
    const m = pick[k] >= 0 ? men[pick[k]] : null;
    br.mark = m ? m.i : -1;
    if (!m) return;
    // Goal-side and a little ball-side of him, closer the nearer he is to the ball and our goal.
    const a = m.p;
    const gl = Math.hypot(a.x, -HALF_L - a.y) || 1;
    const bl = dist(a, bt) || 1;
    const ux = (-a.x / gl) * 0.7 + ((bt.x - a.x) / bl) * 0.3;
    const uy = ((-HALF_L - a.y) / gl) * 0.7 + ((bt.y - a.y) / bl) * 0.3;
    const ul = Math.hypot(ux, uy) || 1;
    const gap = tight * clamp(0.7 + bl / 45 - m.threat * 0.08, 0.6, 1.4);
    const s = { x: a.x + (ux / ul) * gap, y: a.y + (uy / ul) * gap };
    if (def.lanes && !danger && m !== deepest) {
      // Not tight on him but in the lane to him, near enough to the ball to get there first.
      const t = clamp(1 - 4.2 / bl, 0.45, 0.8);
      const q = { x: bt.x + (a.x - bt.x) * t, y: bt.y + (a.y - bt.y) * t };
      const k = clamp(1.35 - dist(q, home[r]) / 16, 0.35, 1);
      spot[r] = { x: home[r].x + (q.x - home[r].x) * k, y: home[r].y + (q.y - home[r].y) * k };
      if (r <= 2) spot[r].y = clamp(spot[r].y, back - 1, back + 3);
      return;
    }
    // Zonal: leave the line for him only as far as he is worth it. But the furthest man behind the line is never
    // let go: one goes with him, the others hold.
    const behind = m === deepest && a.y < home[r].y - 2;
    const pull = def.man || behind ? 1 : clamp(0.45 + m.threat * 0.3 - dist(home[r], s) / (def.zone * 3), 0.25, 1);
    spot[r] = { x: home[r].x + (s.x - home[r].x) * pull, y: home[r].y + (s.y - home[r].y) * pull };
    // The back two stay level, unless there is a man behind the line to pick up.
    if (r <= 2 && !def.man && !danger && !behind) spot[r].y = Math.max(spot[r].y, back - 1);
  });
  // Nobody to mark: step into the lane from the man on the ball to whoever is nearest that line.
  if (o) {
    free.forEach((r, k) => {
      if (pick[k] >= 0) return;
      let to: Pt | null = null;
      let near = 6;
      for (const { p } of men) {
        const dx = p.x - bt.x;
        const dy = p.y - bt.y;
        const t = clamp(((home[r].x - bt.x) * dx + (home[r].y - bt.y) * dy) / (dx * dx + dy * dy || 1), 0.3, 0.85);
        const q = { x: bt.x + dx * t, y: bt.y + dy * t };
        const d = dist(q, home[r]);
        if (d < near) [near, to] = [d, q];
      }
      if (to) spot[r] = { x: home[r].x + (to.x - home[r].x) * 0.6, y: home[r].y + (to.y - home[r].y) * 0.6 };
    });
  }
  if (plan.cover >= 0) {
    // Behind the hunter, towards the middle: beat one and the next is there.
    const r = plan.cover - base;
    sim.brain[plan.cover].mark = -1;
    // Far enough back to deal with a man who has got past, not to join the crowd.
    spot[r] = { x: bt.x * 0.65, y: Math.max(bt.y - (close ? 4.5 : 10.5), -HALF_L + 3.5) };
  }
  for (const i of plan.hunters) sim.brain[i].mark = carrier;
  // Room between them: two in the same place mark nobody.
  for (let r = 1; r < PLAYERS_PER_TEAM; r++) {
    for (let s = r + 1; s < PLAYERS_PER_TEAM; s++) {
      if (plan.hunters.includes(base + r) || plan.hunters.includes(base + s)) continue;
      const d = dist(spot[r], spot[s]);
      if (d >= 3.5) continue;
      const k = (3.5 - d) / 2 / (d || 1);
      const dx = (spot[r].x - spot[s].x || r - s) * k;
      const dy = (spot[r].y - spot[s].y) * k;
      spot[r] = { x: spot[r].x + dx, y: spot[r].y + dy };
      spot[s] = { x: spot[s].x - dx, y: spot[s].y - dy };
    }
  }
  for (let r = 1; r < PLAYERS_PER_TEAM; r++) {
    const me = at(r);
    const d = dist(me, spot[r]);
    plan.spot[r] = toTeam(team, spot[r].x, spot[r].y);
    // Caught the wrong side of the ball, or his man is away: sprint back.
    const run = sim.brain[base + r].mark;
    const away = run >= 0 && Math.hypot(P[run].vx, P[run].vy) > FLAT_OUT;
    plan.speed[r] = pace(d, (me.y > bt.y + 2 && spot[r].y < me.y - 2) || (away && d > 2.5) || (danger && d > 3));
  }
}

/** Going after the man on the ball: arrive goal-side, hold him up, pick the moment, lunge. */
export function hunt(sim: MatchSim, i: number, rank: number): AiMove {
  const p = sim.players[i];
  const b = sim.ball;
  const o = sim.players[b.owner];
  const br = sim.brain[i];
  const team = p.team;
  const def = DEFENCES[sim.tactics[team].defence];
  const diff = skillOf(sim, team);
  const goal = { x: 0, y: team === 0 ? -HALF_L : HALF_L };
  const d = Math.hypot(o.x - p.x, o.y - p.y);

  // Which side to stand: goal-side, leaning across his best pass, and showing him the touchline.
  const gl = Math.hypot(goal.x - o.x, goal.y - o.y) || 1;
  let ux = (goal.x - o.x) / gl;
  let uy = (goal.y - o.y) / gl;
  if (rank === 0) {
    const lane = bestLane(sim, b.owner);
    if (lane) {
      ux += lane.x * 0.45;
      uy += lane.y * 0.45;
    }
    if (Math.abs(o.x) > HALF_W - 9) ux -= Math.sign(o.x) * 0.45;
    // Setting the trap: on his inside shoulder, so that the only way left is along the line.
    if (def.trap && Math.abs(o.x) > 3) ux -= Math.sign(o.x) * 0.5;
  } else {
    // The second man closes the way out on the other side of the first.
    const f = sim.players[sim.plans[team].hunters[0]];
    const side = Math.sign((f.x - o.x) * (p.y - o.y) - (f.y - o.y) * (p.x - o.x)) || 1;
    const a = 1.7 * side;
    const c = Math.cos(a);
    const s = Math.sin(a);
    [ux, uy] = [ux * c - uy * s, ux * s + uy * c];
  }
  const ul = Math.hypot(ux, uy) || 1;
  ux /= ul;
  uy /= ul;

  const speedO = Math.hypot(o.vx, o.vy);
  // Whether he stands between the man on the ball and our goal.
  const goalSide = ((p.x - o.x) * (goal.x - o.x) + (p.y - o.y) * (goal.y - o.y)) / ((d || 1) * gl) > 0.2;
  const inRange = Math.abs(o.y - goal.y) < def.guard && Math.abs(o.x) < BOX_HALF_W + 4;

  if (d < 3.6) {
    if (br.contain === 0) br.patience = [0.95, 0.6, 0.36][diff] * def.patience * (0.75 + sim.rng.next() * 0.5) * (inRange ? 0.4 : 1);
    br.contain += DT;
  } else br.contain = Math.max(0, br.contain - DT * 2);

  // The moment: he has been held up long enough, or has his back to us and can't see it coming.
  const blind = o.fx * (p.x - o.x) + o.fy * (p.y - o.y) < -0.3 * d;
  // Through the back of him is a foul: he waits for a better moment, unless the red mist comes down.
  const behind = foulFrom(p, o);
  const open =
    o.protect <= 0.1 &&
    p.tackleCd <= 0 &&
    sim.tied[i] <= 0 &&
    br.recover <= 0 &&
    (!behind || sim.rng.chance(RASH[diff] * (o.human >= 0 ? 6 : 1)));
  // He has gone past him and is getting away: one desperate slide, which as often as not takes the man.
  if (o.human >= 0 && behind && d > 1.9 && d < 3.4 && speedO > 4.5 && o.protect <= 0.1 && sim.rng.chance(SLIDE_RASH[diff])) sim.slide(i);
  if (open && d < 3.1 && (goalSide || blind) && br.contain > br.patience * (blind ? 0.5 : 1)) {
    br.windup = WINDUP[diff];
    return { vx: p.vx * 0.5, vy: p.vy * 0.5, look: o };
  }

  if (d > 5 || !goalSide) {
    // Get there: run to where he is going to be, not where he is. Beaten: race back alongside him.
    const lead = Math.min(0.7, d / SPRINT);
    const off = goalSide ? CONTAIN - (inRange ? 0.5 : 0) : 1;
    return seek(p.x, p.y, o.x + o.vx * lead + ux * off, o.y + o.vy * lead + uy * off, SPRINT, 1);
  }
  // Hold him up: back off as he comes, at his pace, always facing him.
  const hold = CONTAIN - (inRange ? 0.35 : 0);
  const tx = o.x + o.vx * 0.22 + ux * hold;
  const ty = o.y + o.vy * 0.22 + uy * hold;
  return { ...seek(p.x, p.y, tx, ty, Math.min(SPRINT, Math.max(WALK * [0.85, 0.95, 1.05][diff], speedO + 1.6)), 1.4), look: o };
}

/** Direction from the man on the ball to the teammate he would most like to find, if it is on. */
function bestLane(sim: MatchSim, i: number): Pt | null {
  const o = sim.players[i];
  let best: Pt | null = null;
  let bestS = 0;
  for (const q of sim.players) {
    if (q.team !== o.team || q === o || q.role === 0) continue;
    const d = Math.hypot(q.x - o.x, q.y - o.y);
    if (d > 20 || d < 3) continue;
    const fwd = (o.team === 0 ? 1 : -1) * (q.y - o.y);
    if (fwd < -2) continue;
    const s = 1 + fwd * 0.08 - d * 0.03;
    if (s > bestS) [bestS, best] = [s, { x: (q.x - o.x) / d, y: (q.y - o.y) / d }];
  }
  return best;
}

/** The tackle itself, once he has gone for it: crouch, lunge, and off balance if he missed. Null = not in one. */
export function lungeMove(sim: MatchSim, i: number): AiMove | null {
  const p = sim.players[i];
  const br = sim.brain[i];
  const b = sim.ball;
  const diff = skillOf(sim, p.team);
  if (br.recover > 0) {
    br.recover -= DT;
    return { vx: p.vx * 0.86, vy: p.vy * 0.86, look: b };
  }
  const o = b.owner >= 0 && sim.players[b.owner].team !== p.team ? sim.players[b.owner] : null;
  if (br.windup > 0) {
    br.windup -= DT;
    if (!o || Math.hypot(o.x - p.x, o.y - p.y) > 4.2) {
      br.windup = 0;
      return null;
    }
    if (br.windup <= 0) {
      // Goes for where the ball will be. Better defenders read the dribble better.
      const lead = [0.05, 0.12, 0.2][diff];
      const dx = o.x + o.vx * lead - p.x;
      const dy = o.y + o.vy * lead - p.y;
      const d = Math.hypot(dx, dy) || 1;
      br.lx = dx / d;
      br.ly = dy / d;
      br.lunge = LUNGE;
      sim.goesIn(i);
      sim.emit({ type: 'lunge', by: i });
    }
    return { vx: p.vx * 0.8, vy: p.vy * 0.8, look: o };
  }
  if (br.lunge > 0) {
    br.lunge -= DT;
    if (b.owner === i) {
      br.lunge = 0;
      return null;
    }
    if (br.lunge <= 0) {
      br.recover = [0.7, 0.55, 0.42][diff];
      br.contain = 0;
    }
    return { vx: br.lx * LUNGE_SPEED, vy: br.ly * LUNGE_SPEED, burst: true };
  }
  return null;
}

/** Closing down the receiver of their pass: be there, goal-side, as it arrives. */
export function closeDown(sim: MatchSim, i: number, rank: number): AiMove {
  const p = sim.players[i];
  // It takes a moment to see where it is going.
  if ((sim.tick - sim.passTick) * DT < readTime(sim, p.team)) return { vx: p.vx * 0.9, vy: p.vy * 0.9, look: sim.ball };
  const q = sim.players[sim.ball.passTarget];
  const goalY = p.team === 0 ? -HALF_L : HALF_L;
  const at = sim.ball.flying || sim.passTo ? sim.receivePoint() : { x: q.x + q.vx * 0.3, y: q.y + q.vy * 0.3 };
  const gl = Math.hypot(at.x, goalY - at.y) || 1;
  const off = CONTAIN + rank;
  const tx = at.x + (-at.x / gl) * off;
  const ty = at.y + ((goalY - at.y) / gl) * off;
  return { ...seek(p.x, p.y, tx, ty, SPRINT, 2.5), look: sim.ball };
}
