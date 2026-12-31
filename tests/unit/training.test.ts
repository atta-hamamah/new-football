// Every lesson can be done with nothing but the stick and the buttons, and says so when it is done wrong.

import { describe, expect, it } from 'vitest';
import type { MatchSim } from '../../src/match/sim';
import { type Input, NO_INPUT } from '../../src/match/types';
import { MAX_BEND } from '../../src/match/swipe';
import { LESSONS } from '../../src/training/lessons';
import { TrainingSession } from '../../src/training/session';

const at = (id: string) => LESSONS.findIndex((l) => l.id === id);
const mine = (sim: MatchSim) => sim.players[sim.humans.get(0)!.controlled];
/** The stick held towards a point (1 = right at the edge). */
const to = (sim: MatchSim, x: number, y: number, mag = 0.9): Partial<Input> => {
  const p = mine(sim);
  const d = Math.hypot(x - p.x, y - p.y) || 1;
  return { mx: ((x - p.x) / d) * mag, my: ((y - p.y) / d) * mag };
};
/** A button tapped twice a second. */
const tap = (f: number) => f % 30 > 24;

/** How somebody who has read the text would do it, frame by frame. */
const PUPIL: Record<string, (s: TrainingSession, f: number) => Partial<Input>> = {
  move: (s) => to(s.sim, s.beacon!.x, s.beacon!.y),
  sprint: (s) => to(s.sim, s.beacon!.x, s.beacon!.y, 1),
  pass: (s, f) => ({ ...to(s.sim, s.sim.players[4].x, s.sim.players[4].y, 0.5), pass: tap(f) }),
  long: (_, f) => ({ mx: 0.35, my: 0.8, long: f % 60 > 40 }),
  through: (_, f) => ({ mx: 0.1, my: 0.5, through: f % 60 > 40 }),
  thread: (s, f) => {
    const next: Record<number, number> = { 6: 3, 3: 4, 4: 6 };
    const q = s.sim.players[next[mine(s.sim).role]];
    return { ...to(s.sim, q.x, q.y, 0.5), pass: tap(f) };
  },
  shoot: (_, f) => ({ mx: f % 200 < 100 ? 0.8 : -0.8, my: 0.2, shoot: f % 70 > 25 }),
  bend: (_, f) => ({ sx: 0.12, sy: 1, bend: MAX_BEND, shoot: f % 70 > 25 }),
  cut: (_, f) => ({ mx: f < 30 ? 0.9 : -0.9 }),
  hop: (s) => (s.sim.brain[13].windup > 0 && s.sim.brain[13].windup < 0.12 ? { mx: 0.9 } : { my: 0.3 }),
  chase: () => ({ pass: true }),
  switch: (_, f) => ({ shoot: tap(f) }),
  tackle: (s, f) => {
    const o = s.sim.players[13];
    const p = mine(s.sim);
    const near = Math.hypot(o.x - p.x, o.y - p.y) < 3.2;
    return { ...to(s.sim, o.x, o.y - 1), long: near && f % 6 < 3 };
  },
  save: (s) => {
    const d = s.sim.duel;
    return d && d.tick > 12 ? { dive: d.zone.row * 3 + d.zone.col + 1 } : {};
  },
  freekick: (_, f) => ({ sx: -0.12, sy: 1, bend: MAX_BEND * (f % 400 < 200 ? 1 : -1), shoot: f % 80 > 30 }),
  penalty: (_, f) => ({ ax: f % 1000 < 500 ? 2.7 : -2.7, ay: 0.6, shoot: f % 200 > 190 }),
  fever: (s, f) => (s.sim.fever.on(0) ? { mx: f % 200 < 100 ? 0.8 : -0.8, my: 0.5, shoot: f % 60 > 30 } : { fever: tap(f) }),
};

/** Plays until something is said (or the lesson is over); what it was. */
function until(s: TrainingSession, how: (s: TrainingSession, f: number) => Partial<Input>, secs = 60) {
  for (let f = 0; f < secs * 60; f++) {
    s.update(1 / 60, { ...NO_INPUT, ...how(s, f) });
    if (s.progress.said) return s.progress.said;
  }
  return null;
}

describe('training', () => {
  it('has a script here for every lesson, and every button is taught', () => {
    expect(Object.keys(PUPIL)).toEqual(LESSONS.map((l) => l.id));
    expect(new Set(LESSONS.map((l) => l.point))).toEqual(new Set(['stick', 'pass', 'shoot', 'long', 'through', 'fever']));
  });

  for (const [k, lesson] of LESSONS.entries())
    it(`"${lesson.title}" can be done, and leads on to the next one`, () => {
      const s = new TrainingSession(k);
      let f = 0;
      for (; f < 60 * 90 && s.progress.at === k && !s.progress.finished; f++) {
        // Between tries nobody touches anything.
        s.update(1 / 60, { ...NO_INPUT, ...(s.progress.said ? {} : PUPIL[lesson.id](s, f)) });
      }
      expect(s.progress.finished || s.progress.at === k + 1).toBe(true);
      if (lesson.id !== 'penalty') expect(f / 60).toBeLessThan(75);
    });

  it('says what went wrong, and sets it up again', () => {
    // Straight through the back of him.
    const s = new TrainingSession(at('tackle'));
    Object.assign(s.sim.players[6], { x: 0, y: 11 });
    expect(until(s, (_, f) => ({ long: f % 10 < 5 }))).toMatchObject({ wrong: expect.stringContaining('FOUL') });
    for (let f = 0; f < 160; f++) s.update(1 / 60, NO_INPUT);
    expect(s.progress).toMatchObject({ said: null, done: 0 });
    expect(s.sim.state).toBe('play');

    expect(until(new TrainingSession(at('sprint')), (q) => to(q.sim, 0, 14, 0.8))).toMatchObject({ wrong: expect.stringContaining('jog') });
    expect(until(new TrainingSession(at('through')), (_, f) => ({ mx: 0.2, my: 0.8, pass: tap(f) }))).toHaveProperty('wrong');
    expect(until(new TrainingSession(at('save')), () => ({}))).toHaveProperty('wrong');
    expect(until(new TrainingSession(at('hop')), () => ({}))).toMatchObject({ wrong: expect.stringContaining('glows red') });
    // To and fro ties nobody up.
    const back = (q: TrainingSession, f: number) => {
      const m = q.sim.players[mine(q.sim).role === 6 ? 3 : 6];
      return { ...to(q.sim, m.x, m.y, 0.5), pass: tap(f) };
    };
    expect(until(new TrainingSession(at('thread')), back)).toMatchObject({ wrong: expect.stringContaining('round him') });
    expect(until(new TrainingSession(at('freekick')), (_, f) => ({ mx: 0.5, shoot: f % 80 > 30 }))).toHaveProperty('wrong');
  });

  it('nothing breaks whatever is pressed, and the ball never goes to somebody who is not there', () => {
    for (const k of LESSONS.keys()) {
      const s = new TrainingSession(k);
      let r = 17 + k;
      const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647;
      let inp: Input = NO_INPUT;
      let far = 0;
      for (let f = 0; f < 60 * 20; f++) {
        if (f % 12 === 0) {
          const b = Math.floor(rnd() * 6);
          inp = {
            ...NO_INPUT,
            mx: rnd() * 2 - 1,
            my: rnd() * 2 - 1,
            pass: b === 0,
            shoot: b === 1,
            long: b === 2,
            through: b === 3,
            fever: b === 4,
          };
        }
        s.update(1 / 60, inp);
        // (NaN sticks: it would fail below.)
        far = Math.max(far, Math.abs(s.sim.ball.x), Math.abs(s.sim.ball.y), Math.abs(mine(s.sim).x));
      }
      expect(far).toBeLessThan(60);
    }
  });

  it('a lesson can be skipped, and after the last one it is over', () => {
    const s = new TrainingSession(LESSONS.length - 1);
    s.start(s.progress.at + 1);
    expect(s.progress.finished).toBe(true);
    s.update(1 / 60, NO_INPUT);
  });
});
