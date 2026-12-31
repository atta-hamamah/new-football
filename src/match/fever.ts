// Fever: playing well fills a team's meter; full, it can be set off for a few seconds in which the whole
// team runs faster without tiring and every shot is a fireball. It is over when somebody scores.

import type { CallKind, Team } from './types';

/** Seconds of open play it lasts, and how much faster the team is. */
export const FEVER_TIME = 6;
export const FEVER_SPEED = 1.15;

/** What each moment is worth (a full meter is 1). */
const MOMENTS: Record<CallKind, number> = {
  onetwo: 0.035,
  overlap: 0.03,
  through: 0.04,
  cut: 0.025,
  intercept: 0.02,
  winback: 0.025,
  tackle: 0.025,
  volley: 0.04,
  block: 0.03,
  slide: 0.035,
  hop: 0.04,
  thread: 0.05,
};
const PASS = 0.008;
/** From this many passes in a move on, each is worth this much more. */
const FLOWING = 4;
const FLOW = 0.007;
const SAVE = 0.07;
/** Conceding stings: the way back into the match. */
const CONCEDED = 0.15;

export class Fever {
  readonly meter: [number, number] = [0, 0];
  /** Seconds left of it, or 0. */
  readonly left: [number, number] = [0, 0];
  private readonly passes = [0, 0];
  /** Who passed to the man now on the ball. */
  private from = -1;

  /** `rate`: how quickly each team fills up (the computer's difficulty). */
  constructor(private readonly rate: (team: Team) => number) {}

  on(team: Team): boolean {
    return this.left[team] > 0;
  }

  ready(team: Team): boolean {
    return this.meter[team] >= 1 && !this.on(team);
  }

  private add(team: Team, n: number): void {
    // It does not fill itself up again while it lasts.
    if (!this.on(team)) this.meter[team] = Math.min(1, this.meter[team] + n * this.rate(team));
  }

  moment(team: Team, kind: CallKind): void {
    this.add(team, MOMENTS[kind]);
  }

  /** A pass that found its man. To and fro between the same two is worth next to nothing. */
  pass(team: Team, passer: number, receiver: number): void {
    const back = receiver === this.from;
    this.from = passer;
    this.passes[1 - team] = 0;
    if (!back) this.passes[team]++;
    this.add(team, back ? PASS * 0.15 : PASS + (this.passes[team] >= FLOWING ? FLOW : 0));
  }

  /** The other side has the ball: the move is over. */
  lost(team: Team): void {
    this.passes[team] = 0;
    this.from = -1;
  }

  save(team: Team): void {
    this.add(team, SAVE);
  }

  goal(team: Team): void {
    this.left[0] = this.left[1] = 0;
    this.add((1 - team) as Team, CONCEDED);
    this.lost(0);
    this.lost(1);
  }

  /** Sets it off. False if the meter is not full. */
  start(team: Team): boolean {
    if (!this.ready(team)) return false;
    this.meter[team] = 0;
    this.left[team] = FEVER_TIME;
    return true;
  }

  tick(dt: number): void {
    for (const t of [0, 1]) this.left[t] = Math.max(0, this.left[t] - dt);
  }
}
