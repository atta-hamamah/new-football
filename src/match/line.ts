// The line attackers play along: level with the last defender but one (the keeper counts as one), the ball,
// or halfway, whichever is furthest up the pitch. There is no offside in this game, nothing is ever given
// against anyone, but the players move as if there were: runs are timed along this line and burst past it
// when the ball is played, and whoever is left beyond it comes back.

import type { Team } from './types';

interface Body {
  x: number;
  y: number;
  team: Team;
}

/** Level is not past it (m). */
const LEVEL = 0.4;

/** How far up the pitch the line is for a team's attackers (metres from halfway towards the goal they attack). */
export function runLine(players: readonly Body[], team: Team, ballY: number): number {
  const up = team === 0 ? 1 : -1;
  let last = -Infinity;
  let second = -Infinity;
  for (const e of players) {
    if (e.team === team) continue;
    const u = e.y * up;
    if (u > last) [last, second] = [u, last];
    else if (u > second) second = u;
  }
  return Math.max(second, ballY * up, 0);
}

export function pastLine(players: readonly Body[], i: number, ballY: number): boolean {
  const p = players[i];
  return p.y * (p.team === 0 ? 1 : -1) > runLine(players, p.team, ballY) + LEVEL;
}
