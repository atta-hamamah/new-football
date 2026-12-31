// Training as a Session: the match screen draws it like any match, while the lessons are set up, checked and counted here.

import type { Key } from '../i18n';
import { SimRunner, type Session } from '../match/session';
import { MatchSim } from '../match/sim';
import { DEFAULT_TACTICS } from '../match/tactics';
import { DT, type Input, type MatchEvent, type Team } from '../match/types';
import type { ViewState } from '../match/view';
import { type Lesson, LESSONS } from './lessons';

/** Seconds a "well done" stays, and a "try again". */
const PRAISE = 1.5;
const AGAIN = 2.3;

/** What the coach has to show. */
export interface Progress {
  lesson: Lesson;
  /** Which one, from 0. */
  at: number;
  /** How often it has worked so far. */
  done: number;
  /** Just now: it worked, or what went wrong. */
  said: 'done' | { wrong: Key } | null;
  finished: boolean;
}

export class TrainingSession implements Session {
  readonly mySlot = 0;
  readonly myTeam: Team = 0;
  readonly names = new Map<number, string>([[0, 'YOU']]);
  readonly canRestart = false;
  pausedBy: readonly number[] = [];
  progress: Progress;
  /** Told whenever there is something new to show. */
  onChange?: (p: Progress) => void;
  private readonly runner: SimRunner;
  private t = 0;
  private n = 0;
  private wait = 0;
  /** Seconds that the ball has been with a keeper, or back on the centre spot: this try is over. */
  private dead = 0;
  private mem: Record<string, number> = {};

  constructor(from = 0) {
    this.runner = new SimRunner(() => {
      const sim = new MatchSim({ duration: 1e6, difficulty: 0, seed: 7 });
      sim.addHuman(0, 0, 'YOU');
      sim.setTactics(0, DEFAULT_TACTICS);
      sim.setTactics(1, DEFAULT_TACTICS);
      return sim;
    });
    this.progress = { lesson: LESSONS[0], at: 0, done: 0, said: null, finished: false };
    this.start(from);
  }

  get sim(): MatchSim {
    return this.runner.sim;
  }

  get beacon(): { x: number; y: number } | null {
    return this.progress.finished ? null : (this.progress.lesson.beacon?.(this.n) ?? null);
  }

  /** Goes to a lesson (or past the last one: finished). */
  start(at: number): void {
    const finished = at >= LESSONS.length;
    const k = Math.min(at, LESSONS.length - 1);
    this.n = 0;
    this.tell({ lesson: LESSONS[k], at: k, done: 0, said: null, finished });
    if (!finished) this.setUp();
  }

  private setUp(): void {
    this.t = 0;
    this.wait = 0;
    this.dead = 0;
    this.mem = {};
    this.progress.lesson.setUp(this.sim, this.n);
  }

  private tell(p: Progress): void {
    this.progress = p;
    this.onChange?.(p);
  }

  private tick(events: readonly MatchEvent[], input: Input): void {
    const p = this.progress;
    if (p.finished) return;
    if (p.said) {
      this.wait -= DT;
      if (this.wait > 0) return;
      if (p.said === 'done' && p.done >= p.lesson.times) return this.start(p.at + 1);
      this.n++;
      this.tell({ ...p, said: null });
      this.setUp();
      return;
    }
    this.t += DT;
    const { state, ball, players } = this.sim;
    const over = state === 'kickoff' || (state === 'play' && ball.owner >= 0 && players[ball.owner].role === 0);
    this.dead = over ? this.dead + DT : 0;
    const said =
      p.lesson.check({ sim: this.sim, events, input, t: this.t, n: this.n, mem: this.mem }) ??
      (this.dead > 0.8 ? { wrong: 'coach.again' as const } : null);
    if (!said) return;
    this.wait = said === 'done' ? PRAISE : AGAIN;
    this.tell({ ...p, said, done: p.done + (said === 'done' ? 1 : 0) });
  }

  update(dt: number, input: Input): { view: ViewState; events: MatchEvent[] } {
    const events = this.pausedBy.length
      ? []
      : this.runner.advance(
          dt,
          () => new Map([[0, input]]),
          (ev) => this.tick(ev, input),
        );
    return { view: this.runner.view(), events };
  }

  pause(on: boolean): void {
    this.pausedBy = on ? [0] : [];
  }

  setTactics(): void {}
  restart(): void {}
  close(): void {}
}
