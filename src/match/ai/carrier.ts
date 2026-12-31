// The computer on the ball: shoot, pass, cross, or carry it; and wriggle out of a tackle.

import type { MatchSim } from '../sim';
import { DRIBBLE_MULT, SPRINT, toTeam, WALK } from '../sim';
import { MAX_BEND } from '../swipe';
import { DT, HALF_L, HALF_W, shotArea, type Team } from '../types';
import { throughBallFor } from '../passing';
import { bestPass, clearance, onTheBreak, shapeOf } from './attack';
import { type AiMove, clamp, laneGap, nearestOpponent, skillOf } from './common';

const DIRS = Array.from({ length: 16 }, (_, k) => ({ x: Math.cos((k * Math.PI) / 8), y: Math.sin((k * Math.PI) / 8) }));

export function carrierThink(sim: MatchSim, i: number): AiMove {
  const p = sim.players[i];
  const team = p.team;
  const tac = shapeOf(sim, team);
  const skill = skillOf(sim, team);
  const pt = toTeam(team, p.x, p.y);
  const area = shotArea(team, p.x, p.y);
  const near = nearestOpponent(sim, i);
  const canTackle = p.protect <= 0.1;
  sim.aiTimer[i] -= DT;

  // How fast the nearest one is coming at him, and so how soon he will be there.
  let closing = 0;
  if (near.j >= 0) {
    const q = sim.players[near.j];
    closing = ((p.x - q.x) * (q.vx - p.vx) + (p.y - q.y) * (q.vy - p.vy)) / (near.d || 1);
  }
  // Somebody is going in for the ball: step away from it, if he sees it in time.
  if (near.j >= 0 && near.d < 3.4) {
    const q = sim.players[near.j];
    const slide = sim.slideT[near.j] > 0;
    const coming = slide || sim.brain[near.j].windup > 0 || (q.human >= 0 && closing > 4 && near.d < 2.8);
    if (coming && sim.rng.chance((slide ? [0.01, 0.035, 0.065] : [0.015, 0.05, 0.1])[skill])) {
      const dx = (p.x - q.x) / near.d;
      const dy = (p.y - q.y) / near.d;
      // Square of him, whichever way is nearer their goal and inside the pitch.
      const up = team === 0 ? 1 : -1;
      const s = Math.sign(dx * up - Math.sign(p.x) * 0.3) || 1;
      const [wx, wy] = [-dy * s * 0.9 + dx * 0.2, dx * s * 0.9 + dy * 0.2];
      // Left it late: over the top of it instead, if he is any good.
      if (sim.tackleDue(i) < 0.16 && sim.rng.chance([0.25, 0.4, 0.55][skill]) && sim.hop(i, wx, wy)) return { vx: p.vx, vy: p.vy };
      if (sim.cut(i, wx, wy)) return { vx: p.vx, vy: p.vy };
    }
  }

  // Every few tenths of a second, or at once when a tackle is coming in.
  if (sim.aiTimer[i] <= 0 || ((near.d < 2.5 || (closing > 4 && near.d < 4.5)) && canTackle && sim.aiTimer[i] < 0.2 && sim.tick % 6 === 0)) {
    sim.aiTimer[i] = [0.6, 0.34, 0.22][skill] + sim.rng.next() * 0.2;
    const keeper = sim.players[sim.keeperOf((1 - team) as Team)];
    const kx = toTeam(team, keeper.x, keeper.y).x;
    // The post the keeper is further from, unless a defender is in the way: then the other one, or none.
    const aim = (): { col: -1 | 1; bend: number } | null => {
      const away = kx > 0.4 ? -1 : kx < -0.4 ? 1 : sim.rng.chance(0.5) ? -1 : 1;
      // Columns are in pitch coordinates; team 1 attacks the other way.
      const col = (team === 0 ? away : -away) as -1 | 1;
      const posts = [col, -col as -1 | 1];
      for (const c of posts) if (sim.blocker(i, c) < 0) return { col: c, bend: 0 };
      // Both ways shut: the better ones bend it round him.
      if (sim.rng.chance([0, 0.3, 0.6][skill]))
        for (const c of posts) for (const bend of [MAX_BEND, -MAX_BEND]) if (sim.blocker(i, c, 0.7, bend) < 0) return { col: c, bend };
      return null;
    };
    const post = aim();
    const pass = bestPass(sim, i);
    if (area === 'impossible' || area === 'danger') {
      // A tight angle and a teammate unmarked in the middle: square it.
      const square = area === 'danger' && Math.abs(pt.x) > 5 && pass.score > 6 && sim.rng.chance(0.5);
      if (square) sim.pass(i, 0, 0, pass.j, pass.lofted);
      // Bodies in the way: work half a yard first, or hit it anyway when there is no time left.
      else if (post !== null || (near.d < 1.9 && sim.rng.chance(0.4)))
        sim.shoot(i, post?.col ?? 1, sim.rng.chance(0.5), 0.55 + sim.rng.next() * 0.43, post?.bend);
      else if (pass.j >= 0 && pass.score > 3) sim.pass(i, 0, 0, pass.j, pass.lofted);
      else return dribble(sim, i, pt, false);
      return { vx: 0, vy: 0 };
    }
    // From the edge of the box with a clear sight of goal (nobody in the way), have a go.
    let sight = 9;
    const gy = toTeam(team, 0, HALF_L).y;
    for (const e of sim.players) if (e.team !== team && e.role !== 0) sight = Math.min(sight, laneGap(p.x, p.y, 0, gy, e.x, e.y));
    // (In fever nothing gets in the way of a shot, so from further out and without waiting for a sight of it.)
    const hot = sim.fever.on(team);
    const range = area === 'long' && pt.y > HALF_L - (hot ? 24 : 19) && Math.abs(pt.x) < (hot ? 15 : 12) && near.d > 1.6;
    if (range && post !== null && sim.rng.chance(hot || sight > 1.4 ? 0.65 : 0.25)) {
      sim.shoot(i, post.col, sim.rng.chance(0.4), 0.7 + sim.rng.next() * 0.3, post.bend);
      return { vx: 0, vy: 0 };
    }
    // Someone on the shoulder of the last man and a gap to play him into: slip it through.
    const slip = throughBallFor(sim.players, i, 0, 0, (j) => sim.isRunning(j));
    if (
      slip.to >= 0 &&
      sim.isRunning(slip.to) &&
      slip.race > 0.35 &&
      slip.lane > 1.4 &&
      toTeam(team, slip.x, slip.y).y > pt.y + 5 &&
      sim.rng.chance([0.2, 0.35, 0.5][skill] + tac.through * 0.08)
    ) {
      sim.through(i, 0, 0);
      return { vx: 0, vy: 0 };
    }
    // Closed down: play it while it is on. Otherwise only when it is worth more than carrying on.
    const pressed = near.d < 3 || (closing > 3 && near.d < 3 + closing * 0.3);
    // Near their box a pass has to be a safe one: better to keep it or hit it than give it away there.
    const on = pass.lofted || pass.clear > (pt.y > HALF_L - 20 ? 0.45 : 0);
    const eager = tac.passEager + 0.8 + sim.rng.next() * 3 - (pt.y < -8 ? 1 : 0);
    if (pass.j >= 0 && ((pressed && on && pass.score > (pt.y < -HALF_L + 17 ? 0.5 : -1.5)) || pass.score > eager)) {
      sim.pass(i, 0, 0, pass.j, pass.lofted);
      return { vx: 0, vy: 0 };
    }
    // Trapped near our own goal with nothing safe on: get rid of it.
    if (pt.y < -HALF_L + 17 && near.d < 3.2 && !(pass.j >= 0 && on && pass.score > 0.5)) {
      const j = clearance(sim, i);
      if (j >= 0) {
        sim.pass(i, 0, 0, j, true);
        return { vx: 0, vy: 0 };
      }
    }
  }
  return dribble(sim, i, pt, tac.plan.id === 'wings');
}

/**
 * Carries the ball: looks at sixteen ways to go and takes the one that gains ground without running
 * into anyone, leaning towards the way he is already going. Into open grass he opens his stride.
 */
function dribble(sim: MatchSim, i: number, pt: { x: number; y: number }, wings: boolean): AiMove {
  const p = sim.players[i];
  const team = p.team;
  // At goal; a winger in a wing-play team goes down the line first, then cuts in from the by-line.
  const down = wings && Math.abs(pt.x) > 9 && pt.y < HALF_L - 9;
  const goal = toTeam(team, down ? Math.sign(pt.x) * (HALF_W - 4) : 0, HALF_L - 4);
  const gl = Math.hypot(goal.x - p.x, goal.y - p.y) || 1;
  const gx = (goal.x - p.x) / gl;
  const gy = (goal.y - p.y) / gl;
  let best = DIRS[0];
  let bestS = -Infinity;
  let ahead = 0;
  for (const u of DIRS) {
    let s = (u.x * gx + u.y * gy) * 1.3 + (u.x * p.fx + u.y * p.fy) * 0.55;
    let room = 9;
    for (const [k, e] of sim.players.entries()) {
      if (e.team === team || e.stun > 0 || sim.tied[k] > 0) continue;
      const ex = e.x + e.vx * 0.25;
      const ey = e.y + e.vy * 0.25;
      const d2 = Math.hypot(ex - (p.x + u.x * 2.2), ey - (p.y + u.y * 2.2));
      const d5 = Math.hypot(ex - (p.x + u.x * 5), ey - (p.y + u.y * 5));
      if (d2 < 3) s -= (3 - d2) * 1.1;
      if (d5 < 3.5) s -= (3.5 - d5) * 0.35;
      room = Math.min(room, d2, d5);
    }
    // Not into a teammate either.
    for (const m of sim.players) {
      if (m.team !== team || m === p) continue;
      const d3 = Math.hypot(m.x - (p.x + u.x * 3), m.y - (p.y + u.y * 3));
      if (d3 < 3.5) s -= (3.5 - d3) * 0.35;
    }
    // The lines: no dribbling into the corner flag.
    const wx = Math.abs(p.x + u.x * 4) - (HALF_W - 2.5);
    const wy = Math.abs(p.y + u.y * 4) - (HALF_L - 2);
    if (wx > 0) s -= wx * 0.6;
    if (wy > 0) s -= wy * 0.6;
    if (s > bestS) [bestS, best, ahead] = [s, u, room];
  }
  const v = ahead > (onTheBreak(sim, team) ? 4.5 : 6) ? SPRINT * DRIBBLE_MULT * 0.96 : clamp(WALK * (0.8 + ahead * 0.05), 0, WALK);
  return { vx: best.x * v, vy: best.y * v };
}
