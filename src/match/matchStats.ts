// Match numbers, counted on each device from what it sees (so they need no network traffic):
// possession, shots, passes, tackles, the current passing move, and who is on top right now.

import { HALF_L, type MatchEvent, type Team } from './types';
import type { ViewState } from './view';

export class MatchStats {
  readonly possession: [number, number] = [0, 0];
  readonly shots: [number, number] = [0, 0];
  readonly passes: [number, number] = [0, 0];
  readonly won: [number, number] = [0, 0];
  /** Completed passes in the move going on now, and whose it is. */
  streak = 0;
  team: Team | -1 = -1;
  /** Who is on top: -1 (team 1) .. 1 (team 0), following where the ball is and who has it. */
  momentum = 0;
  private lastOwner = -1;
  private lastClock = Infinity;

  /** Returns true when the passing move just got longer. */
  update(v: ViewState, events: readonly MatchEvent[], dt: number): boolean {
    if (v.clock > this.lastClock + 1) this.reset(); // a rematch
    this.lastClock = v.clock;
    for (const e of events) {
      if (e.type === 'shot') this.shots[v.players[e.by].team]++;
      else if (e.type === 'pass') this.passes[v.players[e.from].team]++;
      else if (e.type === 'steal') this.won[v.players[e.by].team]++;
    }
    if (v.state === 'goal' || v.state === 'kickoff') {
      this.streak = 0;
      this.team = -1;
      this.lastOwner = -1;
    }
    if (v.state !== 'play') return false;
    const o = v.ball.owner;
    let grew = false;
    if (o >= 0) {
      const t = v.players[o].team;
      if (t !== this.team) this.streak = 0;
      else if (o !== this.lastOwner) {
        this.streak++;
        grew = true;
      }
      this.team = t;
      this.lastOwner = o;
      this.possession[t] += dt;
      const target = (t === 0 ? 0.35 : -0.35) + (v.ball.y / HALF_L) * 0.65;
      this.momentum += (target - this.momentum) * Math.min(1, dt * 0.35);
    }
    return grew;
  }

  /** Share of the ball for a team, 0..100. */
  share(t: Team): number {
    const all = this.possession[0] + this.possession[1];
    return all > 0 ? Math.round((this.possession[t] / all) * 100) : 50;
  }

  private reset(): void {
    for (const a of [this.possession, this.shots, this.passes, this.won]) a.fill(0);
    this.streak = 0;
    this.momentum = 0;
    this.team = this.lastOwner = -1;
  }
}
