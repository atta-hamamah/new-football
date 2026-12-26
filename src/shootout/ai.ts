// The computer in a shootout, as keeper and as taker. Both give something away with their body language
// (the "tell"), though not always honestly, and the keeper learns where you like to shoot.

import { gaussian, Rng, weightedIndex } from '../core/rng';
import { type Col, GOAL_H, GOAL_HALF_W, type Point, type Zone, ZONES, zoneCenter } from '../duel/goal';
import type { Dive, Shot } from './resolve';

export interface KeeperProfile {
  reach: number;
  /** Probability his lean before the kick points the way he will actually dive. */
  honesty: number;
  /** 0..1: how much he goes where you have been shooting. */
  learn: number;
  /** 0..1: late correction towards the ball. */
  adjust: number;
}

export interface TakerProfile {
  /** Ball speed, m/s. */
  speed: number;
  /** Aiming error (standard deviation, metres). */
  error: number;
  /** Probability his lean in the run-up points to his real side. */
  honesty: number;
  /** 0..1: how close to the posts and the bar he dares to aim. */
  edge: number;
}

/** Easy, normal, hard. */
export const KEEPERS: readonly KeeperProfile[] = [
  { reach: 1.1, honesty: 0.75, learn: 0, adjust: 0 },
  { reach: 1.28, honesty: 0.6, learn: 0.3, adjust: 0.05 },
  { reach: 1.36, honesty: 0.5, learn: 0.45, adjust: 0.08 },
];
export const TAKERS: readonly TakerProfile[] = [
  { speed: 22, error: 0.42, honesty: 0.72, edge: 0.7 },
  { speed: 25, error: 0.3, honesty: 0.58, edge: 0.8 },
  { speed: 27, error: 0.27, honesty: 0.52, edge: 0.84 },
];
/** Corners rather than down the middle. */
const FAVOURITES = [1.3, 0.4, 1.3, 1, 0.3, 1];

export interface Tell {
  /** Direction of the lean, as seen from behind the ball. */
  col: Col;
  /** 0..1 visual strength. */
  strength: number;
}

/** The keeper commits to a zone before the kick, like a real one. `history` counts kicks per zone so far. */
export function keeperGuess(k: KeeperProfile, history: readonly number[], rng: Rng): number {
  const total = history.reduce((a, b) => a + b, 0);
  return weightedIndex(
    rng,
    history.map((n) => (1 - k.learn) / 6 + (k.learn * (n + 0.5)) / (total + 3)),
  );
}

export function makeTell(realCol: Col, honesty: number, rng: Rng): Tell {
  let col = realCol;
  if (!rng.chance(honesty)) {
    const others = ([-1, 0, 1] as Col[]).filter((c) => c !== realCol);
    col = others[rng.int(0, others.length - 1)];
  }
  return { col, strength: 0.6 + rng.next() * 0.4 };
}

export function keeperDive(k: KeeperProfile, zone: number): Dive {
  return { target: zoneCenter(ZONES[zone]), reach: k.reach, adjust: k.adjust };
}

/** A computer taker picks a zone and shoots. */
export function takerShot(s: TakerProfile, rng: Rng): { shot: Shot; tell: Tell } {
  const z: Zone = ZONES[weightedIndex(rng, FAVOURITES)];
  const target: Point = {
    x: z.col * GOAL_HALF_W * s.edge * (0.88 + rng.next() * 0.12) + (z.col === 0 ? (rng.next() - 0.5) * 0.8 : 0),
    y: z.row ? GOAL_H * (0.62 + s.edge * 0.3 * (0.85 + rng.next() * 0.15)) : 0.18 + rng.next() * 0.45,
  };
  return {
    shot: {
      x: target.x + gaussian(rng) * s.error,
      y: Math.max(0.11, target.y + gaussian(rng) * s.error * 0.6),
      speed: s.speed * (0.94 + rng.next() * 0.12),
    },
    tell: makeTell(z.col, s.honesty, rng),
  };
}
