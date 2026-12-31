// Shared 7v7 types and pitch geometry (metres).
// Team 0 defends y = -HALF_L and attacks +y. Team 1 the opposite.

import type { Zone } from '../duel/goal';

export const HALF_W = 27;
export const HALF_L = 41;
export const GOAL_HALF = 3;
/** Pull on a ball in the air (m/s²). */
export const GRAVITY = 12;
export const BOX_HALF_W = 10;
export const BOX_DEPTH = 9;
export const SIX_HALF_W = 5.5;
export const SIX_DEPTH = 4;
export const PLAYER_R = 0.6;
/** Radius players are drawn at (bigger than PLAYER_R so they read on a phone). Discs that look touching are touching. */
export const DISC_R = 0.78;
export const BALL_R = 0.25;
export const PLAYERS_PER_TEAM = 7;
export const TICK_HZ = 60;
export const DT = 1 / TICK_HZ;

export type Team = 0 | 1;
/** 'freekick': from the whistle for a foul until the ball is played again. 'penalty': one for a foul in the box. */
export type MatchState = 'kickoff' | 'play' | 'duel' | 'goal' | 'ended' | 'shootout' | 'freekick' | 'penalty';
export type ShotArea = 'own' | 'long' | 'danger' | 'impossible';

export interface Player {
  team: Team;
  /** 0 = goalkeeper, 1..6 field players. */
  role: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Facing direction (unit vector). */
  fx: number;
  fy: number;
  sprinting: boolean;
  /** Seconds this player cannot tackle / be tackled. */
  tackleCd: number;
  protect: number;
  /** Seconds this player is off balance (just lost the ball): no control. */
  stun: number;
  /** Human slot controlling this player, or -1 for AI. */
  human: number;
}

export interface Ball {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Height above ground (lofted passes and shots). */
  z: number;
  vz: number;
  /** A lofted ball that hasn't come down yet: nobody can touch it until it lands. */
  flying: boolean;
  owner: number;
  lastTouch: number;
  /** Intended receiver of a pass in flight, or -1. */
  passTarget: number;
}

export interface Duel {
  shooter: number;
  team: Team;
  area: ShotArea;
  zone: Zone;
  /** Where the ball crosses the goal line. */
  tx: number;
  ty: number;
  sx: number;
  sy: number;
  tick: number;
  /** How much it bends, 0 = straight (see swipe.ts). */
  bend: number;
  /** Shot power 0..1 (from how long SHOOT was held). 1 = fireball. */
  power: number;
  /** Ticks the ball takes to reach the goal (faster shots = fewer). */
  ticks: number;
  /** Ticks a human keeper has to choose a dive. */
  window: number;
  /** 0..0.4: how far off his line the keeper was caught. */
  caught: number;
  /** Keeper's choice: undefined = not yet decided, null = stayed. */
  dive: Zone | null | undefined;
  keeperHuman: boolean;
  outcome: 'goal' | 'saved' | null;
}

/** What one human sends every tick. */
export interface Input {
  /** Joystick, magnitude 0..1. Magnitude >= SPRINT_AT means "over-extended". */
  mx: number;
  my: number;
  pass: boolean;
  shoot: boolean;
  /** Long ball over the top, and through ball into space: shown while held, played on release. */
  long: boolean;
  through: boolean;
  /** A drag from SHOOT or LONG (see swipe.ts): which way, and how much it bends the ball. All 0 = a plain press. */
  sx: number;
  sy: number;
  bend: number;
  /** Sets off fever, when the meter is full. */
  fever: boolean;
  /** Dive during a save: zone index 0..5, 6 = stay, -1 none. */
  dive: number;
  /** In a shootout: the spot in the goal the taker is aiming at (metres, see duel/goal.ts). */
  ax: number;
  ay: number;
}

export const SPRINT_AT = 0.95;

/** Seconds of holding SHOOT for a full-power shot. */
export const CHARGE_TIME = 0.9;
/** Power of a quick tap. */
export const MIN_SHOT_POWER = 0.3;
/** At or above this power the ball is a fireball. */
export const FIREBALL = 0.98;

export function chargeToPower(seconds: number): number {
  return MIN_SHOT_POWER + (1 - MIN_SHOT_POWER) * Math.min(1, seconds / CHARGE_TIME);
}

/** A long ball looks for the teammate that way whose distance best matches this (metres): the far one. */
export const LONG_BALL_RANGE = 43;

export const NO_INPUT: Input = {
  mx: 0,
  my: 0,
  pass: false,
  shoot: false,
  long: false,
  through: false,
  sx: 0,
  sy: 0,
  bend: 0,
  fever: false,
  dive: -1,
  ax: 0,
  ay: 1.1,
};

/** Moments worth a shout over the player: a give-and-go, a cut past a tackle, winning it straight back... */
export const CALL_KINDS = [
  'onetwo',
  'overlap',
  'through',
  'cut',
  'intercept',
  'winback',
  'tackle',
  'volley',
  'block',
  'slide',
  'hop',
  'thread',
] as const;
export type CallKind = (typeof CALL_KINDS)[number];

export type MatchEvent =
  | { type: 'kick'; x: number; y: number; power: number }
  | { type: 'pass'; from: number; to: number }
  | { type: 'steal'; by: number }
  | { type: 'shot'; by: number; area: ShotArea }
  | { type: 'goal'; team: Team; by: number }
  | { type: 'save'; by: number }
  | { type: 'whistle'; long: boolean }
  | { type: 'lunge'; by: number }
  | { type: 'fever'; team: Team }
  | { type: 'call'; by: number; kind: CallKind }
  | { type: 'foul'; by: number; on: number; penalty: boolean }
  /** The players of a loop of thread that has just closed, in order (the last one has the ball), and who is tied up in it. */
  | { type: 'tie'; loop: number[]; men: number[] }
  | { type: 'bounce' };

/** Goal y for the goal a team attacks. */
export function attackGoalY(team: Team): number {
  return team === 0 ? HALF_L : -HALF_L;
}

/** Classifies a shooting position for the team attacking `team`'s direction. */
export function shotArea(team: Team, x: number, y: number): ShotArea {
  const depth = team === 0 ? HALF_L - y : y + HALF_L; // distance to the goal line being attacked
  if (depth > HALF_L) return 'own';
  if (Math.abs(x) <= SIX_HALF_W && depth <= SIX_DEPTH) return 'impossible';
  if (Math.abs(x) <= BOX_HALF_W && depth <= BOX_DEPTH) return 'danger';
  return 'long';
}
