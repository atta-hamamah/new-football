// Penalty shootout rules: 5 kicks each, alternating, ends early once decided, then sudden death in pairs.

import type { Team } from '../match/types';

export interface Kick {
  team: Team;
  scored: boolean;
}

export class ShootoutRules {
  readonly kicks: Kick[] = [];

  constructor(
    readonly first: Team,
    readonly perSide = 5,
    /** Just the one kick, for `first`: a penalty in the middle of a match. */
    readonly single = false,
  ) {}

  score(team: Team): number {
    return this.kicks.filter((k) => k.team === team && k.scored).length;
  }

  taken(team: Team): number {
    return this.kicks.filter((k) => k.team === team).length;
  }

  /** Who kicks next, or null when it is decided. */
  get next(): Team | null {
    if (this.single) return this.kicks.length ? null : this.first;
    if (this.winner !== null) return null;
    const second = (1 - this.first) as Team;
    return this.taken(this.first) === this.taken(second) ? this.first : second;
  }

  get suddenDeath(): boolean {
    return this.taken(0) >= this.perSide && this.taken(1) >= this.perSide;
  }

  get winner(): Team | null {
    if (this.single) return null;
    const s = [this.score(0), this.score(1)];
    const t = [this.taken(0), this.taken(1)];
    if (t[0] <= this.perSide && t[1] <= this.perSide) {
      // Regular kicks: decided when one side cannot catch up any more.
      if (s[0] > s[1] + this.perSide - t[1]) return 0;
      if (s[1] > s[0] + this.perSide - t[0]) return 1;
      if (t[0] < this.perSide || t[1] < this.perSide) return null;
    }
    // Sudden death: decided after each complete pair.
    if (t[0] === t[1] && s[0] !== s[1]) return s[0] > s[1] ? 0 : 1;
    return null;
  }

  record(team: Team, scored: boolean): void {
    if (this.next !== team) throw new Error(`not team ${team}'s kick`);
    this.kicks.push({ team, scored });
  }
}
