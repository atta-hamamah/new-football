// The shootout after a drawn match, or the one penalty for a foul in the box. Part of the match simulation: it runs where the match runs (this device
// or the Wi-Fi host), and every screen draws it from a ShootoutView.
//
// One kick: ready -> aim (the taker picks his spot) -> run-up (the keeper reads it and may already go)
// -> flight -> result. Whoever is a human takes and saves; the computer does the rest.

import { gaussian, type Rng } from '../core/rng';
import { type Point, ZONES, zoneCenter, zoneIndex, zoneOf } from '../duel/goal';
import { type Input, NO_INPUT, type Team, TICK_HZ } from '../match/types';
import { keeperDive, keeperGuess, KEEPERS, makeTell, TAKERS, takerShot, type Tell } from './ai';
import { type Dive, flightTime, type Outcome, resolveShot, type Shot } from './resolve';
import { type Kick, ShootoutRules } from './rules';

export type KickPhase = 'ready' | 'aim' | 'runup' | 'flight' | 'result' | 'over';
export const PHASES: readonly KickPhase[] = ['ready', 'aim', 'runup', 'flight', 'result', 'over'];
export const OUTCOMES: readonly Outcome[] = ['goal', 'saved', 'post', 'wide', 'over'];

/** Seconds: before the first kick, before every other, a computer taker's pause, and the most a human gets to aim. */
const FIRST = 2.4;
const FIRST_SINGLE = 1.5;
const READY = 0.9;
const THINK = 0.8;
export const AIM_LIMIT = 10;
const RESULT = 2;
const OVER = 1.8;
/** The ball flies in slow motion: more of it when a human has to save it, and this long to choose a dive. */
const SLOW = 1.6;
const SLOW_SAVE = 2.3;
const REACT = 0.62;
/** A human taker's ball speed and scatter, and a human keeper's reach. */
const SPEED = 25;
const SCATTER = 0.1;
const REACH = 1.25;
/** A keeper who does not dive covers the middle. */
const STAND: Point = { x: 0, y: 0.95 };

export interface ShootoutView {
  phase: KickPhase;
  /** Kicks taken before this one. */
  kick: number;
  /** Seconds into the phase, and how long a run-up or a flight lasts. */
  t: number;
  dur: number;
  /** The team shooting, and the human slots taking it and saving it (-1 = computer). */
  team: Team;
  taker: number;
  keeper: number;
  /** The keeper's lean while the taker aims, then the taker's in his run-up. Strength 0 = none. */
  tell: Tell;
  /** Known to the screens only once the ball is struck. */
  shot: Point | null;
  /** Where the keeper ends up, once he has gone. */
  dive: Point | null;
  outcome: Outcome | null;
  first: Team;
  kicks: readonly Kick[];
  winner: Team | -1;
  /** One penalty in a match, not a shootout. */
  single: boolean;
}

const NO_TELL: Tell = { col: 0, strength: 0 };

export class Shootout {
  readonly rules: ShootoutRules;
  phase: KickPhase = 'ready';
  done = false;
  private t = 0;
  private dur = 0;
  private team: Team = 0;
  private taker = -1;
  private keeper = -1;
  private tell: Tell = NO_TELL;
  /** The computer keeper's choice, made before the kick. */
  private guess = 0;
  private shot: Shot | null = null;
  /** A human keeper's choice: undefined = none yet, null = stay. */
  private choice: number | null | undefined;
  private dive: Point | null = null;
  private outcome: Outcome | null = null;
  /** Kicks so far per zone, for each team: what a keeper learns from. */
  private readonly history = [new Array<number>(6).fill(0), new Array<number>(6).fill(0)];

  constructor(
    private readonly rng: Rng,
    private readonly difficulty: number,
    /** The human slots of a team, in order (empty = all computer). */
    private readonly humans: (team: Team) => number[],
    /** Who takes it, when it is just the one. */
    single?: Team,
  ) {
    this.rules = single === undefined ? new ShootoutRules(rng.chance(0.5) ? 0 : 1) : new ShootoutRules(single, 1, true);
    this.setUp();
  }

  /** One tick. `pressed` tells whether a human has only just pressed SHOOT. */
  step(inputs: ReadonlyMap<number, Input>, pressed: (slot: number) => boolean): void {
    this.t += 1 / TICK_HZ;
    const here = (slot: number) => slot >= 0 && this.humans(this.teamOf(slot)).includes(slot);
    // Someone left: the computer takes over.
    if (!here(this.taker)) this.taker = -1;
    if (!here(this.keeper)) this.keeper = -1;
    const saver = this.keeper >= 0 ? (inputs.get(this.keeper) ?? NO_INPUT) : null;
    switch (this.phase) {
      case 'ready':
        if (this.t > (this.rules.single ? FIRST_SINGLE : this.rules.kicks.length ? READY : FIRST)) this.enter('aim');
        break;
      case 'aim':
        if (this.taker >= 0) {
          const inp = inputs.get(this.taker) ?? NO_INPUT;
          const aimed = Math.hypot(inp.ax - NO_INPUT.ax, inp.ay - NO_INPUT.ay) > 0.4;
          if (pressed(this.taker)) this.kickFrom(inp);
          else if (this.t > AIM_LIMIT) {
            // Time's up: it goes where they were aiming, or the computer takes it for someone who is away.
            if (aimed) this.kickFrom(inp);
            else this.computerKick();
          }
        } else if (this.t > THINK) this.computerKick();
        break;
      case 'runup':
        this.listen(saver);
        if (this.t >= this.dur) {
          this.enter('flight');
          this.dur = flightTime(this.shot!.speed) * (saver ? SLOW_SAVE : SLOW);
          this.settle(!saver);
        }
        break;
      case 'flight':
        this.listen(saver);
        this.settle(!saver || this.t > REACT);
        if (this.t >= this.dur) {
          this.rules.record(this.team, this.outcome === 'goal');
          this.enter('result');
        }
        break;
      case 'result':
        if (this.t > RESULT) {
          if (this.rules.single) this.done = true;
          else if (this.rules.next === null) this.enter('over');
          else this.setUp();
        }
        break;
      case 'over':
        this.done = this.t > OVER;
        break;
    }
  }

  private teamOf(slot: number): Team {
    return this.humans(0).includes(slot) ? 0 : 1;
  }

  private enter(p: KickPhase): void {
    this.phase = p;
    this.t = 0;
  }

  /** The next kick: friends on a team take turns, both at shooting and in goal. */
  private setUp(): void {
    const turn = (team: Team, n: number) => {
      const slots = this.humans(team);
      return slots.length ? slots[n % slots.length] : -1;
    };
    this.team = this.rules.next!;
    const other = (1 - this.team) as Team;
    this.taker = turn(this.team, this.rules.taken(this.team));
    this.keeper = turn(other, this.rules.taken(this.team));
    this.shot = this.dive = this.outcome = null;
    this.choice = undefined;
    const k = KEEPERS[this.difficulty];
    this.guess = keeperGuess(k, this.history[this.team], this.rng);
    this.tell = this.keeper >= 0 ? NO_TELL : makeTell(ZONES[this.guess].col, k.honesty, this.rng);
    this.enter('ready');
  }

  private computerKick(): void {
    const { shot, tell } = takerShot(TAKERS[this.difficulty], this.rng);
    this.runUp(shot, tell);
  }

  private kickFrom(inp: Input): void {
    const shot: Shot = {
      x: inp.ax + gaussian(this.rng) * SCATTER,
      y: Math.max(0.11, inp.ay + gaussian(this.rng) * SCATTER * 0.6),
      speed: SPEED,
    };
    // A person's run-up gives away as much as it hides.
    this.runUp(shot, makeTell(zoneOf(shot).col, 0.55, this.rng));
  }

  private runUp(shot: Shot, tell: Tell): void {
    this.shot = shot;
    this.tell = tell;
    this.history[this.team][zoneIndex(zoneOf(shot))]++;
    this.enter('runup');
    this.dur = this.keeper >= 0 ? 1.25 : 0.7;
  }

  /** A human keeper dives any time from the run-up on: the first choice counts. */
  private listen(inp: Input | null): void {
    if (inp && this.choice === undefined && inp.dive >= 0) this.choice = inp.dive >= 6 ? null : inp.dive;
  }

  /** Once the keeper has gone (or `now`, his time is up), the kick is decided. */
  private settle(now: boolean): void {
    if (this.outcome || (this.choice === undefined && !now)) return;
    let d: Dive;
    if (this.keeper < 0) d = keeperDive(KEEPERS[this.difficulty], this.guess);
    else if (this.choice === undefined || this.choice === null) d = { target: STAND, reach: REACH * 0.85, adjust: 0 };
    else d = { target: zoneCenter(ZONES[this.choice]), reach: REACH, adjust: 0 };
    const r = resolveShot(this.shot!, d);
    this.outcome = r.outcome;
    // A save ends with his hands on the ball.
    this.dive = r.outcome === 'saved' ? { x: this.shot!.x, y: this.shot!.y } : { x: r.keeper.x, y: r.keeper.y };
  }

  view(): ShootoutView {
    const struck = this.phase === 'flight' || this.phase === 'result' || this.phase === 'over';
    return {
      phase: this.phase,
      // In its result phase a kick has already been counted.
      kick: this.rules.kicks.length - (this.phase === 'result' || this.phase === 'over' ? 1 : 0),
      t: this.t,
      dur: this.dur,
      team: this.team,
      taker: this.taker,
      keeper: this.keeper,
      tell: this.tell,
      shot: struck && this.shot ? { x: this.shot.x, y: this.shot.y } : null,
      dive: struck ? this.dive : null,
      outcome: struck ? this.outcome : null,
      first: this.rules.first,
      kicks: [...this.rules.kicks],
      winner: this.rules.winner ?? -1,
      single: this.rules.single,
    };
  }
}
