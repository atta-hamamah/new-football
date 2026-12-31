import { describe, expect, it } from 'vitest';
import { KITS } from '../../src/match/kits';
import { MatchSim } from '../../src/match/sim';
import { t } from '../../src/i18n';
import { CLUBS } from '../../src/season/clubs';
import {
  fateOf,
  finished,
  fixtures,
  newSeason,
  nextSeason,
  opponent,
  parseSeason,
  pointsFor,
  position,
  record,
  ROUNDS,
  type Season,
  table,
  TEAMS,
} from '../../src/season/season';

/** Plays a whole season with the same result every time. */
function playAll(s: Season, mine: number, theirs: number, pens: boolean | null = null): Season {
  while (!finished(s)) record(s, mine, theirs, pens);
  return s;
}

describe('fixtures', () => {
  it('everyone meets everyone once, each round has all eight teams, and I am in the first match', () => {
    for (let seed = 0; seed < 40; seed++) {
      const s = newSeason('Us', seed);
      const met = new Set<string>();
      for (let r = 0; r < ROUNDS; r++) {
        const f = fixtures(s, r);
        expect(new Set(f.flat()).size).toBe(TEAMS);
        expect(f[0][0]).toBe(0);
        for (const [a, b] of f) met.add([a, b].sort().join('-'));
      }
      expect(met.size).toBe((TEAMS * (TEAMS - 1)) / 2);
    }
  });

  it('starts against the weakest and ends against the strongest', () => {
    for (let seed = 0; seed < 20; seed++) {
      const s = newSeason('Us', seed);
      expect(opponent(s)).toBe(1);
      expect(fixtures(s, ROUNDS - 1)[0][1]).toBe(7);
    }
  });
});

describe('the table', () => {
  it('gives 3 for a win, 2 and 1 after penalties, 0 for a defeat', () => {
    expect(pointsFor({ a: 0, b: 1, ga: 2, gb: 1 })).toEqual([3, 0]);
    expect(pointsFor({ a: 0, b: 1, ga: 0, gb: 1 })).toEqual([0, 3]);
    expect(pointsFor({ a: 0, b: 1, ga: 2, gb: 2, pens: 0 })).toEqual([2, 1]);
    expect(pointsFor({ a: 0, b: 1, ga: 2, gb: 2, pens: 1 })).toEqual([1, 2]);
  });

  it('adds up: everyone has played, goals for match goals against, 3 points a match', () => {
    const s = newSeason('Us', 9);
    for (let r = 1; r <= ROUNDS; r++) {
      record(s, r % 3, 1, r % 3 === 1 ? r % 2 === 0 : null);
      const t = table(s);
      expect(t.every((x) => x.played === r && x.won + x.lost === r)).toBe(true);
      expect(t.reduce((n, x) => n + x.gf - x.ga, 0)).toBe(0);
      expect(t.reduce((n, x) => n + x.points, 0)).toBe(r * (TEAMS / 2) * 3);
      for (let k = 1; k < t.length; k++) expect(t[k - 1].points).toBeGreaterThanOrEqual(t[k].points);
    }
    // Nothing more to play.
    record(s, 9, 0, null);
    expect(s.rounds).toHaveLength(ROUNDS);
    expect(opponent(s)).toBe(-1);
  });

  it('stronger clubs do better over many seasons, but not every time', () => {
    const pts = new Array<number>(TEAMS).fill(0);
    const first = new Set<number>();
    for (let seed = 0; seed < 200; seed++) {
      const t = table(playAll(newSeason('Us', seed), 0, 1));
      for (const r of t) pts[r.team] += r.points;
      first.add(t[0].team);
    }
    expect(pts[7]).toBeGreaterThan(pts[4]);
    expect(pts[4]).toBeGreaterThan(pts[1]);
    expect(first.size).toBeGreaterThan(3);
  });
});

describe('going up and down', () => {
  it('top two up, last two down, except where there is nowhere to go', () => {
    expect([1, 2, 3, 6, 7, 8].map((p) => fateOf(3, p))).toEqual(['champion', 'up', 'stay', 'stay', 'stay', 'stay']);
    expect([1, 2, 3, 6, 7, 8].map((p) => fateOf(2, p))).toEqual(['champion', 'up', 'stay', 'stay', 'down', 'down']);
    expect([1, 2, 3, 6, 7, 8].map((p) => fateOf(1, p))).toEqual(['champion', 'stay', 'stay', 'stay', 'down', 'down']);
  });

  it('three perfect seasons take you from Division 3 to champions of Division 1; bad ones bring you back', () => {
    let s = newSeason('Us', 1);
    for (const division of [3, 2, 1]) {
      expect(s.division).toBe(division);
      expect(position(playAll(s, 4, 0))).toBe(1);
      s = nextSeason(s, division);
    }
    expect(s).toMatchObject({ division: 1, number: 4, rounds: [], name: 'Us', titles: { 1: 1, 2: 1, 3: 1 } });
    for (const division of [2, 3, 3]) {
      s = nextSeason(playAll(s, 0, 5), 5);
      expect(s.division).toBe(division);
    }
  });
});

describe('the save file', () => {
  it('a season survives being saved, half way through and at the end', () => {
    const s = newSeason('Us', 77);
    for (let r = 0; r <= ROUNDS; r++) {
      const back = parseSeason(JSON.parse(JSON.stringify(s)));
      expect(back).toEqual(s);
      expect(table(back!)).toEqual(table(s));
      record(s, 1, 1, true);
    }
  });

  it('nonsense is no season, instead of a crash', () => {
    const good = playAll(newSeason('Us', 3), 1, 0);
    for (const bad of [
      null,
      undefined,
      7,
      'season',
      {},
      { ...good, division: 4 },
      { ...good, name: 5 },
      { ...good, seed: -1 },
      { ...good, rounds: 'x' },
      { ...good, rounds: [[null, null, null, null]] },
      { ...good, rounds: [[{ a: 0, b: 1, ga: 1, gb: 1 }]] },
      { ...good, rounds: [...good.rounds, good.rounds[0]] },
    ])
      expect(parseSeason(bad)).toBeNull();
  });
});

describe('the clubs', () => {
  const lum = (c: number) => ((c >> 16) & 255) * 0.3 + ((c >> 8) & 255) * 0.59 + (c & 255) * 0.11;
  const apart = (a: number, b: number) =>
    Math.hypot(((a >> 16) & 255) - ((b >> 16) & 255), ((a >> 8) & 255) - ((b >> 8) & 255), (a & 255) - (b & 255));

  it('21 different ones, harder from division to division, none dressed like you, the grass or their own keeper', () => {
    const all = [...CLUBS[3], ...CLUBS[2], ...CLUBS[1]];
    expect(new Set(all.map((c) => c.id)).size).toBe(21);
    const speed = all.map((c) => [0.92, 0.99, 1.06][c.difficulty] * c.pace);
    for (let k = 1; k < 21; k++) if (all[k].difficulty === all[k - 1].difficulty) expect(speed[k]).toBeGreaterThan(speed[k - 1] - 1e-9);
    for (const c of all) {
      expect(t(`clubs.${c.id}`).length).toBeLessThanOrEqual(12);
      expect(apart(c.kit.color, KITS[0].color)).toBeGreaterThan(110);
      expect(apart(c.kit.color, 0x2b8f4a)).toBeGreaterThan(80);
      expect(apart(c.kit.color, c.kit.keeper)).toBeGreaterThan(100);
      expect(lum(c.kit.color)).toBeGreaterThan(0);
    }
  });

  it('plays its own tactics at its own pace, and still changes them when it has to chase the game', () => {
    const c = CLUBS[2][3];
    const sim = new MatchSim({ duration: 60, difficulty: c.difficulty, seed: 5, pace: c.pace, plays: c.tactics });
    sim.addHuman(0, 0, 'you');
    expect(sim.tactics[1]).toEqual(c.tactics);
    sim.state = 'play';
    sim.score[0] = 1;
    for (let t = 0; t < 130; t++) sim.step();
    expect(sim.tactics[1]).toMatchObject({ style: 'direct', defence: 'press', attack: c.tactics.attack });
  });
});
