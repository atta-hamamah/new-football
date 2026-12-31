// What the training mode teaches, one button at a time. A lesson puts a few players on the pitch, says what to do and
// checks that it was done. No screens in here: see coach.ts for those.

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

/** Done, or what went wrong (then it is set up again), or neither yet. */
export type Verdict = 'done' | { wrong: string } | null;

export interface Lesson {
  id: string;
  title: string;
  /** What to do. The same words on a phone and at a keyboard: the coach adds the key. */
  text: string;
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
    title: 'Run',
    text: 'Put your left thumb on the screen and slide it: your player runs that way. Go to the ring.',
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
    title: 'Sprint',
    text: 'Slide your thumb further, past the edge of the circle, to sprint. Get to the ring at a sprint.',
    point: 'stick',
    times: 1,
    setUp: (sim) => stage(sim, [[6, 0, -16]], 6),
    beacon: () => ({ x: 0, y: 14 }),
    check: ({ sim, mem }) => {
      const p = me(sim);
      if (p.sprinting) mem.fast = (mem.fast ?? 0) + 1;
      if (Math.hypot(p.x, p.y - 14) > 2) return null;
      return (mem.fast ?? 0) > 60 ? 'done' : { wrong: 'That was a jog. Push further, past the edge of the circle.' };
    },
  },
  {
    id: 'pass',
    title: 'PASS',
    text: 'The dotted line shows who gets the ball. Point at a teammate and tap PASS.',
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
      return mem.from && t > 8 ? { wrong: 'That one got away. Again!' } : null;
    },
  },
  {
    id: 'long',
    title: 'LONG',
    text: 'Too many in the way? Point at a teammate far away and tap LONG: over the top.',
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
      if (sim.ball.owner === 5) return mem.up ? 'done' : { wrong: 'It got there, but along the ground. Use LONG.' };
      return sim.ball.owner >= N || t > 14 ? { wrong: 'Lost it. Point up the pitch at your 7 and tap LONG.' } : null;
    },
  },
  {
    id: 'through',
    title: 'THROUGH',
    text: 'Your 7 is ready to run. THROUGH puts the ball into the space in front of him, and he goes after it by himself.',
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
      if (sim.ball.owner === 5) return mem.through ? 'done' : { wrong: 'A pass to his feet. Use THROUGH and let him run.' };
      return sim.ball.owner >= N || (mem.through && t > 12) ? { wrong: 'Cut out. Point up the pitch and tap THROUGH.' } : null;
    },
  },
  {
    id: 'thread',
    title: 'The thread',
    text: 'Every pass leaves a thread. Pass to one teammate, from him to the other, and back to the first: tie the defender up!',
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
      if (sim.ball.owner >= N) return { wrong: 'He got it. Pass round him, not through him.' };
      const n = sim.thread.knots.length;
      if (n >= 4) return { wrong: 'Not round him. To one, from him to the other, and back to the first.' };
      if (n >= 2) mem.spun = 1;
      return mem.spun && n < 2 ? { wrong: 'Too slow: the thread has faded. Three quick passes!' } : null;
    },
  },
  {
    id: 'shoot',
    title: 'SHOOT',
    text: 'Hold SHOOT for power. Point the stick at a corner, away from the keeper, and let go. Score!',
    point: 'shoot',
    times: 1,
    setUp: (sim) => stage(sim, [[5, 0, 27]], 5),
    check: (t) => {
      if (has(t, 'goal')) return 'done';
      if (has(t, 'save')) return { wrong: 'Saved! Hold it a little longer, and point up or down for a corner.' };
      return null;
    },
  },
  {
    id: 'bend',
    title: 'Bend it',
    text: 'Somebody is in the way. Press SHOOT and draw a curve from it, hold for power, let go: the ball flies the way you drew.',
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
      if (called(t, 'block')) return { wrong: 'Blocked! Draw a rounder curve, to go round him.' };
      if (!has(t, 'shot')) return null;
      return t.sim.duel?.bend ? 'done' : { wrong: 'That was straight. Draw a curve from the button before you let go.' };
    },
  },
  {
    id: 'cut',
    title: 'Trick',
    text: 'A defender is coming. Run one way, then flick the stick straight back the other way: you drag the ball past him.',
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
      return t.sim.ball.owner >= N ? { wrong: 'He got it. Flick back before you reach him.' } : null;
    },
  },
  {
    id: 'hop',
    title: 'Hop',
    text: 'Wait for the defender. When he glows red he is about to dive in: flick the stick, any way you like, and you hop over him.',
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
      return sim.humans.get(0)!.flickCd > 0
        ? { wrong: 'Too soon! Wait until he glows red, then flick.' }
        : { wrong: 'He got it. The moment he glows red, flick the stick.' };
    },
  },
  {
    id: 'chase',
    title: 'CHASE',
    text: 'They have the ball, and the buttons change. Hold CHASE: you run after it by yourself. Touch him to win it.',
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
    title: 'SWITCH',
    text: 'You are too far away. Tap SWITCH to take over the teammate who is nearest the ball.',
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
    title: 'TACKLE',
    text: 'Get near him, from the front or the side, and tap TACKLE: you slide in and take the ball. Diving in from behind, not close to him, is a foul!',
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
      if (has(t, 'foul')) return { wrong: 'FOUL! From behind, and too far off. Get close first, or come from the side.' };
      if (called(t, 'slide')) return 'done';
      if (t.sim.ball.owner >= 0 && t.sim.ball.owner < N) return { wrong: 'You won it, but without a slide. This time tap TACKLE.' };
      return null;
    },
  },
  {
    id: 'save',
    title: 'Save it',
    text: 'When they shoot, you are the keeper. Push the stick to the side the ball goes and tap any button to dive.',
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
      if (!mem.shot && (has(t, 'foul') || (sim.ball.owner >= 0 && sim.ball.owner < N)))
        return { wrong: 'This time let him shoot: you are the keeper.' };
      if (!mem.shot && t.t > 1.4 && sim.ball.owner === foe(5)) {
        mem.shot = 1;
        sim.shoot(foe(5), n % 2 ? -1 : 1, false, 0.5);
      }
      if (has(t, 'save')) return 'done';
      return has(t, 'goal') ? { wrong: 'He scored. Watch the ball: stick up or down, then tap a button.' } : null;
    },
  },
  {
    id: 'freekick',
    title: 'Free kick',
    text: 'You were fouled: a free kick. Draw a curve from SHOOT to go round the wall, or push the stick to the edge and shoot over it.',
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
      if (called(t, 'block')) return { wrong: 'Into the wall! A rounder curve, or the stick right at the edge and not full power.' };
      if (has(t, 'shot')) return 'done';
      return has(t, 'pass') ? { wrong: 'A pass is fine in a match. Here: have a go at goal.' } : null;
    },
  },
  {
    id: 'penalty',
    title: 'Penalty',
    text: 'A foul in the box is a penalty. Drag anywhere to aim at a corner, and let go to shoot.',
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
      return mem.taken === 2 ? 'done' : { wrong: 'Not in. The nearer the corner, the better, but not too near!' };
    },
  },
  {
    id: 'fever',
    title: 'FEVER',
    text: 'Good play fills the flame. When it burns, tap it: for six seconds you are faster and every shot is a fireball. Then score!',
    point: 'fever',
    times: 1,
    setUp: (sim) => {
      stage(sim, [[5, 0, 14]], 5);
      sim.fever.meter[0] = 1;
    },
    check: (t) => {
      if (has(t, 'fever')) t.mem.lit = 1;
      if (has(t, 'shot') && !t.mem.lit) return { wrong: 'Tap the flame first, then shoot.' };
      if (has(t, 'goal')) return 'done';
      return has(t, 'save') ? { wrong: 'Saved! Point at a corner this time.' } : null;
    },
  },
];
