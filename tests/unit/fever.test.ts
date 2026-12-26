import { describe, expect, it } from 'vitest';
import { Fever, FEVER_TIME } from '../../src/match/fever';
import { MatchSim } from '../../src/match/sim';
import { HALF_L, type Input, type MatchEvent, NO_INPUT, PLAYERS_PER_TEAM } from '../../src/match/types';
import { decodeSnapshot, encodeSnapshot, viewFromSim } from '../../src/match/view';

const T = PLAYERS_PER_TEAM;

describe('the fever meter', () => {
  it('fills with good play, faster in a long passing move', () => {
    const f = new Fever(() => 1);
    f.pass(0, 1, 2);
    const one = f.meter[0];
    expect(one).toBeGreaterThan(0);
    for (const [a, b] of [
      [2, 3],
      [3, 4],
      [4, 5],
    ])
      f.pass(0, a, b);
    const before = f.meter[0];
    f.pass(0, 5, 6);
    expect(f.meter[0] - before).toBeGreaterThan(one * 1.5);
    f.moment(0, 'tackle');
    expect(f.meter[0]).toBeGreaterThan(before + one * 1.5);
    expect(f.meter[1]).toBe(0);
  });

  it('can not be filled by passing to and fro between two players', () => {
    const honest = new Fever(() => 1);
    const lazy = new Fever(() => 1);
    for (let k = 0; k < 12; k++) {
      honest.pass(0, 1 + (k % 5), 1 + ((k + 1) % 5));
      lazy.pass(0, 1 + (k % 2), 1 + ((k + 1) % 2));
    }
    expect(lazy.meter[0]).toBeLessThan(honest.meter[0] * 0.35);
  });

  it('starts only when full, lasts its time, and does not refill itself meanwhile', () => {
    const f = new Fever(() => 1);
    expect(f.start(0)).toBe(false);
    f.meter[0] = 1;
    expect(f.start(0)).toBe(true);
    expect(f.meter[0]).toBe(0);
    expect(f.start(0)).toBe(false);
    f.save(0);
    expect(f.meter[0]).toBe(0);
    for (let t = 0; t < FEVER_TIME * 60 + 1; t++) f.tick(1 / 60);
    expect(f.on(0)).toBe(false);
    f.save(0);
    expect(f.meter[0]).toBeGreaterThan(0);
  });

  it('a goal ends it, and helps the team that let it in', () => {
    const f = new Fever(() => 1);
    f.meter[0] = 1;
    f.start(0);
    f.goal(0);
    expect(f.on(0)).toBe(false);
    expect(f.meter[1]).toBeGreaterThan(0.1);
  });
});

describe('fever in a match', () => {
  /** My 6 on the ball at (0, y), everyone else out of the way. */
  function onTheBall(y = 0) {
    const sim = new MatchSim({ duration: 60, difficulty: 1, seed: 4 });
    sim.addHuman(0, 0, 'you');
    for (let r = 1; r < T; r++) Object.assign(sim.players[r], { x: -20 + r * 2, y: -20, vx: 0, vy: 0 });
    for (let r = 1; r < T; r++) Object.assign(sim.players[T + r], { x: 14 + r, y: -10, vx: 0, vy: 0 });
    sim.state = 'play';
    Object.assign(sim.players[6], { x: 0, y, vx: 0, vy: 0, protect: 99 });
    Object.assign(sim.ball, { owner: 6, lastTouch: 6, passTarget: -1, x: 0, y });
    sim.assignControl(true);
    const step = (inp: Partial<Input> = {}) => sim.step(new Map([[0, { ...NO_INPUT, ...inp }]]));
    return { sim, step };
  }

  it('I set it off with the button, once it is full', () => {
    const { sim, step } = onTheBall();
    expect(step({ fever: true }).some((e) => e.type === 'fever')).toBe(false);
    step();
    sim.fever.meter[0] = 1;
    step();
    expect(sim.fever.on(0)).toBe(false);
    expect(step({ fever: true })).toContainEqual({ type: 'fever', team: 0 });
    expect(sim.fever.on(0)).toBe(true);
  });

  it('makes my team faster', () => {
    const speed = (hot: boolean) => {
      const { sim, step } = onTheBall(-10);
      if (hot) sim.fever.left[0] = 6;
      for (let t = 0; t < 40; t++) step({ my: 1 });
      return sim.players[6].vy;
    };
    expect(speed(true)).toBeGreaterThan(speed(false) * 1.1);
  });

  it('turns every shot into a fireball, even a tap', () => {
    const { sim } = onTheBall(HALF_L - 16);
    sim.fever.left[0] = 6;
    expect(sim.shoot(6, 1, false, 0.3)).toBe(true);
    expect(sim.duel!.power).toBe(1);
  });

  it('the computer uses its own, going forward', () => {
    const sim = new MatchSim({ duration: 60, difficulty: 2, seed: 4 });
    sim.addHuman(0, 0, 'you');
    sim.state = 'play';
    sim.fever.meter[1] = 1;
    let when = -1;
    for (let t = 0; t < 60 * 40 && when < 0; t++) {
      const attacking = sim.ball.owner >= T;
      if (sim.step(new Map([[0, NO_INPUT]])).some((e: MatchEvent) => e.type === 'fever')) {
        when = t;
        expect(attacking).toBe(true);
      }
    }
    expect(when).toBeGreaterThan(0);
  });

  it('comes a couple of times a match, not all the time', () => {
    let n = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const sim = new MatchSim({ duration: 180, difficulty: 1, seed });
      while (sim.state !== 'ended' && sim.state !== 'shootout') for (const e of sim.step()) if (e.type === 'fever') n++;
    }
    expect(n / 12).toBeGreaterThan(0.8);
    expect(n / 12).toBeLessThan(3.2);
  }, 30_000);

  it('both phones see the meters and the moment', () => {
    const { sim } = onTheBall();
    sim.fever.meter[0] = 0.4;
    sim.fever.left[1] = 3.5;
    const { view, events } = decodeSnapshot(encodeSnapshot(viewFromSim(sim), [{ type: 'fever', team: 1 }]));
    expect(view.fever[0].meter).toBeCloseTo(0.4, 5);
    expect(view.fever[1].left).toBeCloseTo(3.5, 5);
    expect(events).toEqual([{ type: 'fever', team: 1 }]);
  });
});
