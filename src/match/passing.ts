// Who a pass goes to, from the stick. Shared by the simulation (which plays the pass) and the
// match screen (which shows it before you let go), so the two can never disagree.

import { LONG_BALL_RANGE, PLAYERS_PER_TEAM, type Team } from './types';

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
