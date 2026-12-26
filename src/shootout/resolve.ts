// Decides what happens to a single penalty: shot point + keeper dive -> outcome.

import { BALL_R, dist, GOAL_H, GOAL_HALF_W, PENALTY_DIST, type Point } from '../duel/goal';

export type Outcome = 'goal' | 'saved' | 'post' | 'wide' | 'over';

export interface Shot extends Point {
  /** Ball speed in m/s. Faster shots give the keeper less time. */
  speed: number;
}

export interface Dive {
  /** Where the keeper commits his body (usually a zone centre). */
  target: Point;
  /** How far he can stretch from there, in metres. */
  reach: number;
  /** 0..1: how much he can still correct towards the ball after committing. */
  adjust: number;
}

export interface Resolution {
  outcome: Outcome;
  /** Where the keeper ended up (for animation). */
  keeper: Point;
  /** Time the ball takes to reach the goal, seconds. */
  flightTime: number;
  /** Distance between keeper and ball at the line (negative = inside his reach). */
  margin: number;
}

export const REFERENCE_FLIGHT = 0.42;

export function flightTime(speed: number): number {
  return PENALTY_DIST / Math.max(5, speed);
}

export function resolveShot(shot: Shot, dive: Dive): Resolution {
  const t = flightTime(shot.speed);
  const ax = Math.abs(shot.x);
  const keeperStart = dive.target;

  if (ax > GOAL_HALF_W + BALL_R) return { outcome: 'wide', keeper: keeperStart, flightTime: t, margin: 99 };
  if (shot.y > GOAL_H + BALL_R) return { outcome: 'over', keeper: keeperStart, flightTime: t, margin: 99 };
  const hitsFrame = ax > GOAL_HALF_W - BALL_R || shot.y > GOAL_H - BALL_R;
  if (hitsFrame) return { outcome: 'post', keeper: keeperStart, flightTime: t, margin: 99 };

  const keeper = {
    x: dive.target.x + (shot.x - dive.target.x) * dive.adjust,
    y: dive.target.y + (shot.y - dive.target.y) * dive.adjust,
  };
  const reach = dive.reach + (t - REFERENCE_FLIGHT) * 2.2;
  const margin = dist(shot, keeper) - reach;
  return { outcome: margin <= 0 ? 'saved' : 'goal', keeper, flightTime: t, margin };
}
