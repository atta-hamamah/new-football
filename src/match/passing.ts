// Who a pass goes to, from the stick. Shared by the simulation (which plays the pass) and the
// match screen (which shows it before you let go), so the two can never disagree.

import { HALF_L, HALF_W, LONG_BALL_RANGE, PLAYERS_PER_TEAM, type Team } from './types';

interface Body {
  x: number;
  y: number;
  fx: number;
  fy: number;
  team: Team;
}

/**
 * The nearest teammate in the stick direction (no direction = nearest of all). A long ball goes to the
 * teammate in that direction whose distance best matches a long ball's; with the stick centred, the way
 * the player is facing.
 */
export function passTargetFor(players: readonly Body[], i: number, dx: number, dy: number, long = false): number {
  const p = players[i];
  const range = long ? LONG_BALL_RANGE : 0;
  const mates: number[] = [];
  for (let j = p.team * PLAYERS_PER_TEAM + 1; j < (p.team + 1) * PLAYERS_PER_TEAM; j++) if (j !== i) mates.push(j);
  const dist = (j: number) => Math.hypot(players[j].x - p.x, players[j].y - p.y);
  let mag = Math.hypot(dx, dy);
  if (mag < 0.2) {
    if (!range) return mates.reduce((a, b) => (dist(a) < dist(b) ? a : b));
    dx = p.fx;
    dy = p.fy;
    mag = Math.hypot(dx, dy) || 1;
  }
  const ux = dx / mag;
  const uy = dy / mag;
  const cos = (j: number) => ((players[j].x - p.x) * ux + (players[j].y - p.y) * uy) / (dist(j) || 1);
  // Lower is better. Slightly off-line teammates count as a bit farther away.
  const score = (j: number) => (range ? Math.abs(dist(j) - range) + 12 * (1 - cos(j)) : dist(j) * (1 + 2 * (1 - cos(j))));
  // Within 60 degrees of the stick, else anyone on that side, else whoever is most that way.
  for (const minCos of [0.5, 0]) {
    const ok = mates.filter((j) => cos(j) > minCos);
    if (ok.length) return ok.reduce((a, b) => (score(a) <= score(b) ? a : b));
  }
  return mates.reduce((a, b) => (cos(a) >= cos(b) ? a : b));
}

export interface ThroughBall {
  /** Who runs onto it, and where it is played. */
  to: number;
  x: number;
  y: number;
  /** Seconds he gets there before anyone else, and metres by which the ball misses the nearest defender on the way. */
  race: number;
  lane: number;
}

/** Top speed of a player running onto a ball (m/s), a little under a flat-out sprint. */
const RUNNER = 10.4;

/** Whether a through ball is worth playing: he should get there first, and nobody is in the way of it. */
export const throughIsOn = (t: ThroughBall): boolean => t.to >= 0 && t.race > 0.15 && t.lane > 1.5;

/**
 * A through ball: into the space ahead of a teammate rather than to his feet. Looks at a few spots in front
 * of everyone on the stick's side (no direction = up the pitch) and takes the one the teammate wins the race
 * to, with a clear line for the ball. Someone already on a run (`running`) is found first, and in his path.
 */
export function throughBallFor(players: readonly Body[], i: number, dx: number, dy: number, running: (j: number) => boolean): ThroughBall {
  const p = players[i];
  const up = p.team === 0 ? 1 : -1;
  const mag = Math.hypot(dx, dy);
  const ux = mag < 0.2 ? 0 : dx / mag;
  const uy = mag < 0.2 ? up : dy / mag;
  let best: ThroughBall = { to: -1, x: p.x, y: p.y, race: -9, lane: 0 };
  let bestS = -Infinity;
  for (let j = p.team * PLAYERS_PER_TEAM + 1; j < (p.team + 1) * PLAYERS_PER_TEAM; j++) {
    if (j === i) continue;
    const q = players[j];
    const run = running(j);
    // The way he is already going, or up the pitch.
    const [hx, hy] = run ? [q.fx, q.fy] : [0, up];
    for (const ahead of [5, 8, 11, 14]) {
      for (const side of [0, -4, 4]) {
        const x = Math.max(-HALF_W + 2, Math.min(HALF_W - 2, q.x + hx * ahead + hy * up * side));
        const y = Math.max(-HALF_L + 5, Math.min(HALF_L - 5, q.y + hy * ahead));
        // A man at full stride has a head start on everyone who has to turn.
        const way = Math.hypot(x - q.x, y - q.y) - (run ? 2.5 : 0);
        const d = Math.hypot(x - p.x, y - p.y) || 1;
        // The race to it, and whether anyone stands in the ball's way.
        let race = 1.5;
        let lane = 3;
        for (const e of players) {
          if (e.team === p.team) continue;
          race = Math.min(race, (Math.hypot(e.x - x, e.y - y) - way) / RUNNER + 0.15);
          const along = ((e.x - p.x) * (x - p.x) + (e.y - p.y) * (y - p.y)) / d;
          if (along > 0.5 && along < d) lane = Math.min(lane, Math.abs((e.x - p.x) * (y - p.y) - (e.y - p.y) * (x - p.x)) / d);
        }
        const cos = ((x - p.x) * ux + (y - p.y) * uy) / d;
        const s =
          cos * 5 -
          (cos < 0.4 ? 6 : 0) +
          Math.max(-3, Math.min(0.5, race)) * 6 +
          (run ? 2 : 0) -
          (lane < 1.7 ? (1.7 - lane) * 4 : 0) +
          (y - p.y) * up * 0.05 +
          // As long a run after it as he can win: that is what gets a team in behind.
          ahead * 0.14 -
          Math.max(0, d - 32) * 0.25 -
          (d < 6 ? 2 : 0) -
          Math.abs(side) * 0.08;
        if (s > bestS) [bestS, best] = [s, { to: j, x, y, race, lane }];
      }
    }
  }
  return best;
}
