// What the training mode teaches, one button at a time. A lesson puts a few players on the pitch, says what to do and
// checks that it was done. No screens in here: see coach.ts for those.

import type { Key } from '../i18n';
import type texts from '../i18n/locales/en.json';
import { type MatchSim } from '../match/sim';
import { type Input, type MatchEvent, PLAYERS_PER_TEAM } from '../match/types';

/** What a lesson points at: one of the four buttons, the fever flame, or the stick. */
export type Pointer = 'stick' | 'pass' | 'shoot' | 'long' | 'through' | 'fever';

/** One try at a lesson, as seen by its check. */
export interface Try {
  sim: MatchSim;
  events: readonly MatchEvent[];
  input: Input;
  /** Seconds since it was set up. */
  t: number;
  /** Which go this is (0, 1, ...): lessons change sides. */
  n: number;
  /** Anything the check wants to remember until the next try. */
  mem: Record<string, number>;
}

export type LessonId = keyof (typeof texts)['lessons'];

/** Done, or what went wrong (then it is set up again), or neither yet. */
export type Verdict = 'done' | { wrong: Key } | null;

export interface Lesson {
  /**
   * Its title and what to do are in the language files under lessons.<id>, and so is everything that can go wrong. The
   * same words on a phone and at a keyboard: the coach adds the key.
   */
  id: LessonId;
  point: Pointer;
  /** Not played with keys (a drag, with the mouse too). */
  drag?: boolean;
  /** How many times it has to work. */
  times: number;
  setUp: (sim: MatchSim, n: number) => void;
  /** Where to run to, if anywhere. */
  beacon?: (n: number) => { x: number; y: number };
  check: (t: Try) => Verdict;
}

const N = PLAYERS_PER_TEAM;
/** The other team's player with this role. */
const foe = (role: number) => N + role;

type Spot = readonly [number, number, number, number?];

/** Only these are on the pitch; those in `free` can move by themselves, the rest stand still. The ball is at `owner`'s feet. */
function stage(sim: MatchSim, spots: readonly Spot[], owner: number, free: readonly number[] = []): void {
  const on = new Set(spots.map((s) => s[0]));
  const off: Spot[] = [];
  sim.players.forEach((p, i) => {
    // The keepers mind their goals; everybody else who is not needed waits well out of sight.
    if (!on.has(i) && p.role !== 0) off.push([i, p.team === 0 ? -300 : 300, p.team === 0 ? -20 : 0]);
  });
  sim.statues.clear();
  sim.players.forEach((p, i) => {
    if (p.role !== 0 && !free.includes(i)) sim.statues.add(i);
  });
  sim.arrange([...off, ...spots], owner);
  sim.fever.meter.fill(0);
  sim.fever.left.fill(0);
  // Whoever is mine moves when I say so.
  for (const h of sim.humans.values()) sim.statues.delete(h.controlled);
}

/** Players I may end up controlling must not be statues. */
const wake = (sim: MatchSim, ...who: number[]) => who.forEach((i) => sim.statues.delete(i));

const has = (t: Try, type: MatchEvent['type']) => t.events.some((e) => e.type === type);
const called = (t: Try, kind: string) => t.events.some((e) => e.type === 'call' && e.kind === kind);
const me = (sim: MatchSim) => sim.players[sim.humans.get(0)!.controlled];
const side = (n: number) => (n % 2 ? -1 : 1);

export const LESSONS: readonly Lesson[] = [
  {
    id: 'move',
    point: 'stick',
    times: 2,
    setUp: (sim, n) => stage(sim, [[6, 0, side(n) * -6]], 6),
    beacon: (n) => ({ x: side(n) * 7, y: side(n) * 3 }),
    check: ({ sim, n }) => {
      const p = me(sim);
      return Math.hypot(p.x - side(n) * 7, p.y - side(n) * 3) < 2 ? 'done' : null;
    },
  },
  {
    id: 'sprint',
    point: 'stick',
    times: 1,
    setUp: (sim) => stage(sim, [[6, 0, -16]], 6),
    beacon: () => ({ x: 0, y: 14 }),
    check: ({ sim, mem }) => {
      const p = me(sim);
      if (p.sprinting) mem.fast = (mem.fast ?? 0) + 1;
      if (Math.hypot(p.x, p.y - 14) > 2) return null;
      return (mem.fast ?? 0) > 60 ? 'done' : { wrong: 'lessons.sprint.jog' };
    },
  },
  {
    id: 'pass',
    point: 'pass',
    times: 3,
    setUp: (sim, n) => {
      stage(
        sim,
        [
          [6, 0, -5],
          [3, -9 * side(n), 3],
          [4, 9, 5 * side(n)],
        ],
        6,
      );
      wake(sim, 3, 4);
    },
    check: ({ sim, events, mem, t }) => {
      if (events.some((e) => e.type === 'pass')) mem.from = sim.lastPasser + 1;
      const o = sim.ball.owner;
      if (mem.from && o >= 0 && o !== mem.from - 1 && o < N) return 'done';
      return mem.from && t > 8 ? { wrong: 'lessons.pass.away' } : null;
    },
  },
  {
    id: 'long',
    point: 'long',
    times: 1,
    setUp: (sim) => {
      stage(
        sim,
        [
          [6, -6, -18],
          [5, 5, 14],
          [foe(6), -3, -6],
          [foe(5), 0, -2],
          [foe(3), 3, 2],
        ],
        6,
      );
      wake(sim, 5);
    },
    check: ({ sim, mem, t }) => {
      if (sim.ball.flying) mem.up = 1;
      if (sim.ball.owner === 5) return mem.up ? 'done' : { wrong: 'lessons.long.ground' };
      return sim.ball.owner >= N || t > 14 ? { wrong: 'lessons.long.lost' } : null;
    },
  },
  {
    id: 'through',
    point: 'through',
    times: 1,
    setUp: (sim) =>
      stage(
        sim,
        [
          [6, -2, -2],
          [5, 5, 9],
          [foe(1), -5, 13],
          [foe(2), 12, 13],
        ],
        6,
        [5],
      ),
    check: ({ sim, mem, t }) => {
      if (sim.passTo) mem.through = 1;
      if (sim.ball.owner === 5) return mem.through ? 'done' : { wrong: 'lessons.through.feet' };
      return sim.ball.owner >= N || (mem.through && t > 12) ? { wrong: 'lessons.through.cut' } : null;
    },
  },
  {
    id: 'thread',
    point: 'pass',
    times: 1,
    setUp: (sim) =>
      stage(
        sim,
        [
          [6, 0, -8],
          [3, -8, 3],
          [4, 8, 3],
          [foe(6), 0, -0.5],
        ],
        6,
      ),
    check: (t) => {
      const { sim, mem } = t;
      if (has(t, 'tie')) return 'done';
      // Only the one with the ball moves: the others hold the shape.
      for (const i of [3, 4, 6]) if (i !== me(sim).role) sim.statues.add(i);
      wake(sim, me(sim).role);
      if (sim.ball.owner >= N) return { wrong: 'lessons.thread.lost' };
      const n = sim.thread.knots.length;
      if (n >= 4) return { wrong: 'lessons.thread.notRound' };
      if (n >= 2) mem.spun = 1;
      return mem.spun && n < 2 ? { wrong: 'lessons.thread.slow' } : null;
    },
  },
  {
    id: 'shoot',
    point: 'shoot',
    times: 1,
    setUp: (sim) => stage(sim, [[5, 0, 27]], 5),
    check: (t) => {
      if (has(t, 'goal')) return 'done';
      if (has(t, 'save')) return { wrong: 'lessons.shoot.saved' };
      return null;
    },
  },
  {
    id: 'bend',
    point: 'shoot',
    times: 1,
    setUp: (sim) =>
      stage(
        sim,
        [
          [5, 0, 21],
          [foe(1), 0, 25.5],
        ],
        5,
      ),
    check: (t) => {
      if (called(t, 'block')) return { wrong: 'lessons.bend.blocked' };
      if (!has(t, 'shot')) return null;
      return t.sim.duel?.bend ? 'done' : { wrong: 'lessons.bend.straight' };
    },
  },
  {
    id: 'cut',
    point: 'stick',
    times: 1,
    setUp: (sim) =>
      stage(
        sim,
        [
          [6, 0, -4],
          [foe(6), 0, 5],
        ],
        6,
      ),
    check: (t) => {
      if (called(t, 'cut')) return 'done';
      return t.sim.ball.owner >= N ? { wrong: 'lessons.cut.lost' } : null;
    },
  },
  {
    id: 'hop',
    point: 'stick',
    times: 2,
    setUp: (sim, n) =>
      stage(
        sim,
        [
          [6, 0, -6],
          [foe(6), side(n) * 1.5, 1],
        ],
        6,
        [foe(6)],
      ),
    check: (t) => {
      const { sim } = t;
      if (called(t, 'hop')) return 'done';
      if (sim.ball.owner < N) return null;
      return sim.humans.get(0)!.flickCd > 0 ? { wrong: 'lessons.hop.soon' } : { wrong: 'lessons.hop.lost' };
    },
  },
  {
    id: 'chase',
    point: 'pass',
    times: 1,
    setUp: (sim) =>
      stage(
        sim,
        [
          [6, -4, -6],
          [foe(6), 5, 6],
        ],
        foe(6),
      ),
    check: ({ sim }) => (sim.ball.owner >= 0 && sim.ball.owner < N ? 'done' : null),
  },
  {
    id: 'switch',
    point: 'shoot',
    times: 1,
    setUp: (sim) => {
      stage(
        sim,
        [
          [3, -9, 0],
          [6, 5, -1],
          [foe(6), 0, 8],
        ],
        foe(6),
      );
      const h = sim.humans.get(0)!;
      sim.takeOver(h, 3);
      wake(sim, 3);
    },
    check: ({ sim, input, mem }) => {
      if (input.shoot) mem.tapped = 1;
      return mem.tapped && sim.humans.get(0)!.controlled === 6 ? 'done' : null;
    },
  },
  {
    id: 'tackle',
    point: 'long',
    times: 1,
    setUp: (sim, n) =>
      stage(
        sim,
        [
          [6, 7 * side(n), 1],
          [foe(6), 0, 6],
        ],
        foe(6),
      ),
    check: (t) => {
      if (has(t, 'foul')) return { wrong: 'lessons.tackle.foul' };
      if (called(t, 'slide')) return 'done';
      if (t.sim.ball.owner >= 0 && t.sim.ball.owner < N) return { wrong: 'lessons.tackle.noSlide' };
      return null;
    },
  },
  {
    id: 'save',
    point: 'stick',
    times: 1,
    setUp: (sim) =>
      stage(
        sim,
        [
          [6, -14, 2],
          [foe(5), 2, -15],
        ],
        foe(5),
      ),
    check: (t) => {
      const { sim, mem, n } = t;
      if (!mem.shot && (has(t, 'foul') || (sim.ball.owner >= 0 && sim.ball.owner < N))) return { wrong: 'lessons.save.letHim' };
      if (!mem.shot && t.t > 1.4 && sim.ball.owner === foe(5)) {
        mem.shot = 1;
        sim.shoot(foe(5), n % 2 ? -1 : 1, false, 0.5);
      }
      if (has(t, 'save')) return 'done';
      return has(t, 'goal') ? { wrong: 'lessons.save.scored' } : null;
    },
  },
  {
    id: 'freekick',
    point: 'shoot',
    times: 1,
    setUp: (sim) => {
      stage(
        sim,
        [
          [6, -3, 20],
          [foe(1), -3, 30],
          [foe(2), 0, 30],
          [foe(6), 3, 30],
        ],
        6,
      );
      sim.whistleFor(0, 6, -3, 20, false);
    },
    check: (t) => {
      if (called(t, 'block')) return { wrong: 'lessons.freekick.wall' };
      if (has(t, 'shot')) return 'done';
      return has(t, 'pass') ? { wrong: 'lessons.freekick.passed' } : null;
    },
  },
  {
    id: 'penalty',
    point: 'stick',
    drag: true,
    times: 1,
    setUp: (sim) => {
      stage(sim, [[5, 0, 30]], 5);
      sim.startPenalty(0);
    },
    check: ({ sim, mem }) => {
      const k = sim.shootout?.rules.kicks[0];
      if (k) mem.taken = k.scored ? 2 : 1;
      // Let it be seen before going on.
      if (sim.state === 'penalty' || !mem.taken) return null;
      return mem.taken === 2 ? 'done' : { wrong: 'lessons.penalty.missed' };
    },
  },
  {
    id: 'fever',
    point: 'fever',
    times: 1,
    setUp: (sim) => {
      stage(sim, [[5, 0, 14]], 5);
      sim.fever.meter[0] = 1;
    },
    check: (t) => {
      if (has(t, 'fever')) t.mem.lit = 1;
      if (has(t, 'shot') && !t.mem.lit) return { wrong: 'lessons.fever.flameFirst' };
      if (has(t, 'goal')) return 'done';
      return has(t, 'save') ? { wrong: 'lessons.fever.saved' } : null;
    },
  },
];
