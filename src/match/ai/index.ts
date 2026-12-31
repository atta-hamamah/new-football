// Computer players: what each one does this tick.
//   attack.ts   finding space, runs, and choosing a pass
//   carrier.ts  the computer on the ball
//   defence.ts  hunting, tackling, marking and the block
// The team-wide plan is re-made a few times a second; steering, tackles and runs are every tick.

import type { MatchSim } from '../sim';
import { FORMATION, SPRINT, toTeam, WALK } from '../sim';
import { DT, HALF_L, HALF_W, PLAYERS_PER_TEAM, type Team } from '../types';
import { planAttack, runMove } from './attack';
import { carrierThink } from './carrier';
import { type AiMove, chaseFor, clamp, has, seek, skillOf, holdRun, type TeamPlan, timeTo } from './common';
import { closeDown, hunt, lungeMove, planDefence } from './defence';

export { bestPass, onPass, type PassOption } from './attack';
export { LUNGE_SPEED } from './defence';
export { type AiMove, type Brain, newBrain, newPlan, type RunKind, type TeamPlan } from './common';

/** The team's plan, re-made when it is stale or possession changes. Harder computer teams react sooner. */
function planFor(sim: MatchSim, team: Team): TeamPlan {
  const plan = sim.plans[team];
  const poss = sim.possession();
  const attacking = poss === -1 ? plan.attacking : poss === team;
  const every = attacking ? 10 : [12, 8, 6][skillOf(sim, team)];
  if (sim.tick - plan.tick < every && attacking === plan.attacking) return plan;
  const fresh = plan.stamp === 0;
  const dt = clamp((sim.tick - plan.stamp) * DT, 0, 1);
  plan.stamp = sim.tick;
  const turned = attacking !== plan.attacking;
  if (turned) {
    plan.turn = sim.tick;
    plan.won = !fresh;
  }
  plan.tick = sim.tick;
  for (let r = 1; r < PLAYERS_PER_TEAM; r++) {
    const br = sim.brain[team * PLAYERS_PER_TEAM + r];
    br.run = turned ? 0 : Math.max(0, br.run - dt);
    br.cd = turned ? Math.min(br.cd, 0.3) : Math.max(0, br.cd - dt);
    br.give = turned && !attacking ? 0 : Math.max(0, br.give - (turned ? 0 : dt));
    br.call = turned ? 0 : Math.max(0, br.call - dt);
    if (turned) {
      br.feint = br.windup = br.lunge = br.contain = 0;
      br.mark = -1;
    }
  }
  plan.attacking = attacking;
  if (attacking) planAttack(sim, team, plan);
  else planDefence(sim, team, plan);
  return plan;
}

/** Two teammates never jog side by side: whoever is off the ball gives the other room. */
function giveRoom(sim: MatchSim, i: number, m: AiMove): AiMove {
  const p = sim.players[i];
  for (let k = p.team * PLAYERS_PER_TEAM + 1; k < (p.team + 1) * PLAYERS_PER_TEAM; k++) {
    if (k === i) continue;
    const q = sim.players[k];
    const d = Math.hypot(p.x - q.x, p.y - q.y);
    const room = k === sim.ball.owner ? 8 : 6.5;
    if (d >= room || d < 0.01) continue;
    const push = ((room - d) / room) * 7;
    m.vx += ((p.x - q.x) / d) * push;
    m.vy += ((p.y - q.y) / d) * push;
  }
  return m;
}

export function aiThink(sim: MatchSim, i: number, formationOnly: boolean): AiMove {
  const p = sim.players[i];
  const b = sim.ball;
  const team = p.team;
  if (sim.state === 'goal') return celebrate(sim, i);
  if (p.role === 0) return keeperThink(sim, i, formationOnly);
  if (sim.state === 'freekick') {
    // The taker stands over it; the others find space, or their men. The sim keeps them off the ball and the wall in place.
    if (b.owner === i) return { vx: 0, vy: 0 };
    const plan = planFor(sim, team);
    return plan.attacking && sim.brain[i].run > 0 ? runMove(sim, i) : moveToSpot(sim, i, plan);
  }
  if (formationOnly || sim.state !== 'play') return formationMove(sim, i);
  if (b.owner === i) return carrierThink(sim, i);

  const plan = planFor(sim, team);
  const tackle = lungeMove(sim, i);
  if (tackle) return tackle;

  if (b.passTarget === i) {
    // A ball into space or over the top: flat out after it, until he has it.
    if (sim.runner === i && sim.intoSpace) {
      const m = sim.meetPoint(i);
      return seek(p.x, p.y, m.x, m.y, SPRINT, 0.4);
    }
    const run = sim.passRun;
    // A ground pass is aimed into the run: keep going and it arrives at your feet.
    if (!b.flying && Math.hypot(run.x, run.y) > 1.5) return { vx: run.x, vy: run.y };
    // Standing still: step in to meet it (run to where a long ball comes down).
    const r = sim.receivePoint();
    return { ...seek(p.x, p.y, r.x, r.y, b.z > 0.05 ? SPRINT : WALK), look: b };
  }

  const ours = b.passTarget >= 0 && sim.players[b.passTarget].team === team;
  if (b.owner < 0 && !ours) {
    // Nobody has it, or their pass is on its way: whoever can get there first goes.
    const c = chaseFor(sim, team);
    if (c?.i === i) return seek(p.x, p.y, c.x, c.y, SPRINT, 0.6);
    const rank = plan.hunters.indexOf(i);
    if (b.passTarget >= 0 && rank >= 0) return closeDown(sim, i, rank);
  } else if (b.owner >= 0 && sim.players[b.owner].team !== team) {
    const rank = plan.hunters.indexOf(i);
    if (rank >= 0) {
      const engaged = plan.press;
      if (engaged) return hunt(sim, i, rank);
      return shepherd(sim, i);
    }
    sim.brain[i].contain = 0;
  } else if (sim.brain[i].run > 0) return runMove(sim, i);

  return moveToSpot(sim, i, plan);
}

/** To his place in the team's plan, giving teammates room and staying behind the last defender. */
function moveToSpot(sim: MatchSim, i: number, plan: TeamPlan): AiMove {
  const p = sim.players[i];
  const b = sim.ball;
  const s = plan.spot[p.role];
  const d = Math.hypot(s.x - p.x, s.y - p.y);
  if (d < 1.1) {
    // On his toes: a small shuffle to and fro, never rooted to the spot.
    const a = sim.tick * 0.045 + i * 2.1;
    const m = giveRoom(sim, i, { ...seek(p.x, p.y, s.x + Math.cos(a) * 0.7, s.y + Math.sin(a * 0.8) * 0.7, WALK * 0.35, 1), look: b });
    return plan.attacking ? holdRun(sim, i, m, 0.6) : m;
  }
  const m = giveRoom(sim, i, { ...seek(p.x, p.y, s.x, s.y, plan.speed[p.role], 2.2), look: b });
  return plan.attacking ? holdRun(sim, i, m, 0.6) : m;
}

/** Too far out to go for it (a low block): stand off, goal-side, and back away as he comes. */
function shepherd(sim: MatchSim, i: number): AiMove {
  const p = sim.players[i];
  const o = sim.players[sim.ball.owner];
  const goalY = p.team === 0 ? -HALF_L : HALF_L;
  const s = sim.plans[p.team].spot[p.role];
  const gl = Math.hypot(o.x, goalY - o.y) || 1;
  // Between holding the line and meeting him, but never nearer than a few metres.
  const mx = o.x + (-o.x / gl) * 6;
  const my = o.y + ((goalY - o.y) / gl) * 6;
  const near = Math.hypot(mx - s.x, my - s.y) < 9;
  const tx = near ? mx : s.x;
  const ty = near ? my : s.y;
  return { ...seek(p.x, p.y, tx, ty, WALK * 1.1, 2), look: o };
}

/** The keeper narrows the angle, sweeps up balls played in behind, and rushes loose ones in the box. */
function keeperThink(sim: MatchSim, i: number, formationOnly: boolean): AiMove {
  const p = sim.players[i];
  const b = sim.ball;
  const team = p.team;
  if (b.owner === i) return { vx: 0, vy: 0 };
  const bt = toTeam(team, b.x, b.y);
  // On the line from the ball to the middle of the goal: further out the further away it is.
  const dx = bt.x;
  const dy = bt.y + HALF_L;
  const d = Math.hypot(dx, dy) || 1;
  // A sweeper stands far off his line while the ball is away: everything played in behind is his.
  const sweeper = has(sim, team, 'sweeper');
  const out = d > 30 ? (sweeper ? clamp((d - 24) * 0.75, 5, 15) : 5) : d > 14 ? 3.4 : clamp(d * 0.22, 0.9, 3);
  let tx = clamp((dx / d) * out, -2.6, 2.6);
  let ty = -HALF_L + 0.6 + (dy / d) * out;
  let speed = SPRINT * 0.8;
  if (!formationOnly && b.owner < 0) {
    // A ball running loose near his goal is his if nobody of theirs can beat him to it.
    const lx = clamp(b.x + b.vx * 0.45, -HALF_W + 1, HALF_W - 1);
    const ly = clamp(b.y + b.vy * 0.45, -HALF_L + 1, HALF_L - 1);
    const lt = toTeam(team, lx, ly);
    const to = sweeper && (b.flying || sim.passTo) ? sim.receivePoint() : null;
    const [gx, gy] = to ? [to.x, to.y] : [lx, ly];
    const gt = to ? toTeam(team, gx, gy) : lt;
    const deep = sweeper ? 24 : 10;
    if ((!b.flying || to) && gt.y < -HALF_L + deep && Math.abs(gt.x) < (sweeper ? 17 : 10)) {
      const mine = timeTo(p, gx, gy);
      let theirs = 9;
      for (const e of sim.players) if (e.team !== team) theirs = Math.min(theirs, timeTo(e, gx, gy));
      if (mine < theirs - (gt.y > -HALF_L + 10 ? 0.15 : 0.05)) {
        tx = gt.x;
        ty = gt.y;
        speed = SPRINT;
      }
    }
  }
  const w = toTeam(team, tx, ty);
  return { ...seek(p.x, p.y, w.x, w.y, speed), look: b };
}

/** Before the whistle: the formation, shifted with the ball. */
function formationMove(sim: MatchSim, i: number): AiMove {
  const p = sim.players[i];
  const team = p.team;
  const bt = toTeam(team, sim.ball.x, sim.ball.y);
  const f = FORMATION[p.role];
  const w = toTeam(team, f.x * 0.85 + bt.x * 0.35, clamp(f.y + bt.y * 0.5, -HALF_L + 3, HALF_L - 3));
  return { ...seek(p.x, p.y, w.x, w.y, WALK * 0.85), look: sim.ball };
}

/** After a goal: the scorer wheels away to the corner, his team mobs him, the others trudge back. */
function celebrate(sim: MatchSim, i: number): AiMove {
  const p = sim.players[i];
  const g = sim.lastGoal;
  if (!g || p.team !== g.team || p.role === 0) {
    if (g && p.team === g.team) {
      // Their keeper jumps for joy on the spot.
      const a = sim.stateT * 9;
      return { vx: Math.cos(a) * 3, vy: Math.sin(a) * 3 };
    }
    const f = FORMATION[p.role];
    const w = toTeam(p.team, f.x * 0.9, Math.min(f.y, -1.5));
    return seek(p.x, p.y, w.x, w.y, WALK * 0.42);
  }
  const s = sim.players[g.by];
  if (i === g.by) {
    // To the nearest corner of the end he scored in, then a victory lap on the spot.
    const cx = (Math.sign(p.x) || 1) * (HALF_W - 4);
    const cy = (g.team === 0 ? 1 : -1) * (HALF_L - 5);
    const d = Math.hypot(cx - p.x, cy - p.y);
    if (d > 2.5) return seek(p.x, p.y, cx, cy, SPRINT * 0.95, 1);
    const a = sim.stateT * 6;
    return { vx: Math.cos(a) * 5, vy: Math.sin(a) * 5 };
  }
  // Everyone piles in, each from his own side, bouncing round him.
  const a = p.role * 1.05 + sim.stateT * 2.2;
  return seek(p.x, p.y, s.x + Math.cos(a) * 2, s.y + Math.sin(a) * 2, SPRINT, 1.5);
}
