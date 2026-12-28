// A season: eight teams, everyone plays everyone once. The top two of a division go up, the last two go
// down. No screens in here and nothing random that isn't seeded, so the same save always shows the same table.

import { Rng } from '../core/rng';
import { type Club, CLUBS, type Division } from './clubs';

/** Team 0 is you, 1..7 are the division's clubs in the order of CLUBS. */
export const TEAMS = 8;
export const ROUNDS = TEAMS - 1;
/** This many go up, and as many go down. */
export const MOVERS = 2;

/** A match is never drawn: level at full time it goes to penalties, and both get something for it. */
export const POINTS = { win: 3, pensWin: 2, pensLoss: 1, loss: 0 } as const;

export interface Result {
  a: number;
  b: number;
  ga: number;
  gb: number;
  /** Level after full time: who won the penalties (0 = a, 1 = b). */
  pens?: 0 | 1;
}

export interface Season {
  /** What your team is called. */
  name: string;
  /** 1 for your first, and so on. */
  number: number;
  division: Division;
  seed: number;
  /** One list per round played: your match first, then the other three. */
  rounds: Result[][];
  /** Divisions won so far, by division. */
  titles: Record<Division, number>;
}

export interface Row {
  team: number;
  played: number;
  won: number;
  lost: number;
  gf: number;
  ga: number;
  points: number;
}

export type Fate = 'champion' | 'up' | 'stay' | 'down';

export function newSeason(name: string, seed: number): Season {
  return { name, number: 1, division: 3, seed: seed >>> 0, rounds: [], titles: { 1: 0, 2: 0, 3: 0 } };
}

/** The clubs in the order you meet them: the strongest always waits for the last day, the weakest is a gentle start. */
function order(s: Season): number[] {
  const mid = [2, 3, 4, 5, 6];
  const rng = new Rng(s.seed ^ 0x5ea50);
  for (let i = mid.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [mid[i], mid[j]] = [mid[j], mid[i]];
  }
  return [1, ...mid, 7];
}

/** Who plays whom in a round (0..6): your match first. Everyone meets everyone once over the seven. */
export function fixtures(s: Season, round: number): [number, number][] {
  const o = order(s);
  const at = (k: number) => o[(round + k + ROUNDS * 2) % ROUNDS];
  return [[0, at(0)], ...[1, 2, 3].map((k): [number, number] => [at(k), at(-k)])];
}

export const clubOf = (s: Season, team: number): Club => CLUBS[s.division][team - 1];
export const nameOf = (s: Season, team: number): string => (team === 0 ? s.name : clubOf(s, team).name);

export const finished = (s: Season): boolean => s.rounds.length >= ROUNDS;

/** The team you play next, or -1 when the season is over. */
export const opponent = (s: Season): number => (finished(s) ? -1 : fixtures(s, s.rounds.length)[0][1]);

/** A match between two clubs that nobody watches. */
function simulate(s: Season, a: number, b: number, rng: Rng): Result {
  const edge = clubOf(s, a).strength - clubOf(s, b).strength;
  const goals = (mean: number) => {
    // Poisson, by counting how long the dice stay up.
    const stop = Math.exp(-mean);
    let n = 0;
    for (let p = rng.next(); p > stop && n < 9; p *= rng.next()) n++;
    return n;
  };
  const r: Result = { a, b, ga: goals(2.1 * Math.exp(edge * 0.8)), gb: goals(2.1 * Math.exp(-edge * 0.8)) };
  if (r.ga === r.gb) r.pens = rng.chance(0.5 + edge * 0.2) ? 0 : 1;
  return r;
}

/** Your match is over: writes it down, and plays the rest of the round. `pens`: whether you won them, if it came to that. */
export function record(s: Season, mine: number, theirs: number, pens: boolean | null): void {
  if (finished(s)) return;
  const round = s.rounds.length;
  const [us, ...rest] = fixtures(s, round);
  const rng = new Rng((s.seed + round * 7919) >>> 0);
  const ours: Result = { a: 0, b: us[1], ga: mine, gb: theirs };
  if (mine === theirs) ours.pens = pens ? 0 : 1;
  s.rounds.push([ours, ...rest.map(([a, b]) => simulate(s, a, b, rng))]);
}

/** Points for each side of a match. */
export function pointsFor(r: Result): [number, number] {
  if (r.ga !== r.gb) return r.ga > r.gb ? [POINTS.win, POINTS.loss] : [POINTS.loss, POINTS.win];
  return r.pens === 0 ? [POINTS.pensWin, POINTS.pensLoss] : [POINTS.pensLoss, POINTS.pensWin];
}

/** The table, best first: points, then goal difference, then goals. You get the benefit of a dead heat. */
export function table(s: Season): Row[] {
  const rows: Row[] = Array.from({ length: TEAMS }, (_, team) => ({ team, played: 0, won: 0, lost: 0, gf: 0, ga: 0, points: 0 }));
  for (const r of s.rounds.flat()) {
    const pts = pointsFor(r);
    for (const [k, team, f, a] of [
      [0, r.a, r.ga, r.gb],
      [1, r.b, r.gb, r.ga],
    ]) {
      const row = rows[team];
      row.played++;
      row.gf += f;
      row.ga += a;
      row.points += pts[k];
      if (pts[k] >= POINTS.pensWin) row.won++;
      else row.lost++;
    }
  }
  return rows.sort((x, y) => y.points - x.points || y.gf - y.ga - (x.gf - x.ga) || y.gf - x.gf || x.team - y.team);
}

/** Where you are in the table, 1 = top. */
export const position = (s: Season): number => table(s).findIndex((r) => r.team === 0) + 1;

/** What a place in the table means at the end. */
export function fateOf(division: Division, place: number): Fate {
  if (place === 1) return 'champion';
  if (place <= MOVERS && division > 1) return 'up';
  if (place > TEAMS - MOVERS && division < 3) return 'down';
  return 'stay';
}

/** On to the next season, up or down a division if that is how it ended. */
export function nextSeason(s: Season, seed: number): Season {
  const fate = fateOf(s.division, position(s));
  const titles = { ...s.titles };
  if (fate === 'champion') titles[s.division]++;
  const step = fate === 'down' ? 1 : fate === 'stay' ? 0 : -1;
  const division = Math.max(1, Math.min(3, s.division + step)) as Division;
  return { name: s.name, number: s.number + 1, division, seed: seed >>> 0, rounds: [], titles };
}

/** A season from a save file, or null if there is none or it makes no sense. */
export function parseSeason(v: unknown): Season | null {
  const s = v as Partial<Season> | null | undefined;
  const count = (n: unknown, max = 99): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= max;
  if (!s || typeof s !== 'object' || typeof s.name !== 'string' || !count(s.seed, 2 ** 32) || !count(s.number, 1e6)) return null;
  if (s.division !== 1 && s.division !== 2 && s.division !== 3) return null;
  if (!Array.isArray(s.rounds) || s.rounds.length > ROUNDS) return null;
  const ok = (r: Result) =>
    !!r &&
    count(r.a, TEAMS - 1) &&
    count(r.b, TEAMS - 1) &&
    r.a !== r.b &&
    count(r.ga) &&
    count(r.gb) &&
    (r.ga !== r.gb || r.pens === 0 || r.pens === 1);
  if (!s.rounds.every((round) => Array.isArray(round) && round.length === TEAMS / 2 && round.every(ok))) return null;
  const t = (s.titles ?? {}) as Partial<Record<Division, number>>;
  const title = (d: Division) => (count(t[d], 1e6) ? t[d] : 0);
  return {
    name: s.name.slice(0, 14) || 'Super Sevens',
    number: Math.max(1, s.number),
    division: s.division,
    seed: s.seed,
    rounds: s.rounds,
    titles: { 1: title(1), 2: title(2), 3: title(3) },
  };
}
