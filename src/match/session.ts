// A Session feeds the match screen: it advances the game (or receives it from the
// network) and returns what to draw. Local play and Wi-Fi play share the same screen.

import type { TeamKit } from '../render/matchScene';
import { MatchSim } from './sim';
import { DEFAULT_TACTICS, type TeamTactics } from './tactics';
import { DT, type Input, type MatchEvent, type Team } from './types';
import { type ViewState, viewFromSim } from './view';

export interface Session {
  readonly mySlot: number;
  readonly myTeam: Team;
  readonly names: Map<number, string>;
  /** Called every frame with real elapsed seconds and the local input. */
  update(dt: number, input: Input): { view: ViewState | null; events: MatchEvent[] };
  /** Whether "Rematch" is possible from this device. */
  readonly canRestart: boolean;
  restart(): void;
  close(): void;
  /** Set when the connection is lost (clients). */
  lost?: string;
  /** Whether the match can stop for the pause menu (only against the computer: on Wi-Fi it goes on). */
  readonly canPause: boolean;
  paused: boolean;
  /** Picks what my team plays (the view shows what each team is playing). */
  setTactics(t: TeamTactics): void;
  /** Colours and names of the two teams, when it is not simply you against the computer. */
  readonly kits?: readonly [TeamKit, TeamKit];
  readonly teams?: readonly [string, string];
  /** The match counts for something: told how it ended (and whether I won the penalties), says what that was worth. */
  finish?(mine: number, theirs: number, pens: boolean | null): string;
}

/** A match of a season: who you play, and what becomes of the result. */
export interface Fixture {
  kits: readonly [TeamKit, TeamKit];
  names: readonly [string, string];
  /** What they play, and how fast they are (1 = as usual at that level). */
  theirs: TeamTactics;
  pace: number;
  finish: NonNullable<Session['finish']>;
}

/** Most ticks run in one frame (0.25 s): more than a 5 fps frame needs (see Stage). */
const MAX_STEPS = 15;

/** Runs a fixed-step simulation from real time. Used by local play and by the Wi-Fi host. */
export class SimRunner {
  sim: MatchSim;
  private acc = 0;

  constructor(private readonly make: () => MatchSim) {
    this.sim = make();
  }

  reset(): void {
    this.sim = this.make();
    this.acc = 0;
  }

  /** Steps as many ticks as fit in `dt`. `inputs` is read each tick. */
  advance(dt: number, inputs: () => ReadonlyMap<number, Input>, onTick?: (events: MatchEvent[]) => void): MatchEvent[] {
    this.acc += dt;
    const all: MatchEvent[] = [];
    let steps = 0;
    while (this.acc >= DT && steps++ < MAX_STEPS) {
      this.acc -= DT;
      const ev = this.sim.step(inputs());
      all.push(...ev);
      onTick?.(ev);
    }
    if (steps >= MAX_STEPS) this.acc = 0; // tab was in the background: don't fast-forward
    return all;
  }
}

/** You against the computer on this device. */
export class LocalSession implements Session {
  readonly mySlot = 0;
  readonly myTeam: Team = 0;
  readonly names = new Map<number, string>([[0, 'YOU']]);
  /** A match that counts is played once. */
  readonly canRestart: boolean;
  readonly kits?: readonly [TeamKit, TeamKit];
  readonly teams?: readonly [string, string];
  readonly finish?: NonNullable<Session['finish']>;
  readonly canPause = true;
  paused = false;
  private readonly runner: SimRunner;

  constructor(
    difficulty: number,
    duration = 180,
    public tactics: TeamTactics = DEFAULT_TACTICS,
    fixture?: Fixture,
  ) {
    this.canRestart = !fixture;
    this.kits = fixture?.kits;
    this.teams = fixture?.names;
    this.finish = fixture?.finish;
    this.runner = new SimRunner(() => {
      const sim = new MatchSim({
        duration,
        difficulty,
        seed: (Math.random() * 2 ** 32) >>> 0,
        pace: fixture?.pace,
        plays: fixture?.theirs,
      });
      sim.addHuman(0, 0, 'YOU');
      sim.setTactics(0, this.tactics);
      return sim;
    });
  }

  get sim(): MatchSim {
    return this.runner.sim;
  }

  setTactics(t: TeamTactics): void {
    this.tactics = t;
    this.runner.sim.setTactics(this.myTeam, t);
  }

  update(dt: number, input: Input): { view: ViewState; events: MatchEvent[] } {
    const events = this.paused ? [] : this.runner.advance(dt, () => new Map([[0, input]]));
    return { view: viewFromSim(this.runner.sim), events };
  }

  restart(): void {
    this.runner.reset();
  }

  close(): void {}
}
