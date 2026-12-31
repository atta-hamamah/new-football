// The thread between passers, and being tied up in it.

import { describe, expect, it } from 'vitest';
import { MatchSim } from '../../src/match/sim';
import { caughtIn, loopOf, Thread, THREAD_LIFE, THREAD_REACH, TIE_TIME, wouldTie } from '../../src/match/thread';
import { type Input, type MatchEvent, NO_INPUT, PLAYERS_PER_TEAM } from '../../src/match/types';
import { decodeSnapshot, encodeSnapshot, viewFromSim } from '../../src/match/view';

const T = PLAYERS_PER_TEAM;

/** 6, 3 and 4 in a triangle, their 6 at (x, y), nobody else about; the ball goes 6 - 3 - 4 - 6. */
function triangle(x: number, y: number, way: readonly number[] = [3, 4, 6]) {
  const sim = new MatchSim({ duration: 60, difficulty: 1, seed: 5 });
  sim.addHuman(0, 0, 'you');
  const away = sim.players.map((_, i) => [i, -24 + (i % T) * 1.5, i < T ? -34 : 36] as const).filter(([i]) => i % T);
  sim.arrange([...away, [6, 0, -7], [3, -8, 3], [4, 8, 3], [T + 6, x, y]], 6);
  for (let i = 0; i < 2 * T; i++) if (i % T) sim.statues.add(i);
  const events: MatchEvent[] = [];
  const run = (n: number, inp: Partial<Input> = {}) => {
    for (let t = 0; t < n; t++) events.push(...sim.step(new Map([[0, { ...NO_INPUT, ...inp }]])));
  };
  for (const to of way) {
    const from = sim.ball.owner;
    sim.pass(from, 0, 0, to);
    for (let t = 0; t < 120 && sim.ball.owner !== to; t++) run(1);
  }
  return { sim, events, run, tie: events.find((e) => e.type === 'tie') };
}

describe('the thread', () => {
  it('closes when it comes back to somebody after at least two others', () => {
    expect(loopOf([6, 3, 4, 6])).toEqual([3, 4, 6]);
    expect(loopOf([5, 6, 3, 4, 2, 6])).toEqual([3, 4, 2, 6]);
    expect(loopOf([6, 3, 6, 4, 3])).toEqual([6, 4, 3]);
    for (const open of [[6], [6, 3], [6, 3, 4], [6, 3, 6], [6, 3, 4, 3, 6]]) expect(loopOf(open)).toBeNull();
  });

  it('holds opponents inside it, two at most, nearest the ball first, never the keeper or our own', () => {
    const at = (team: 0 | 1, role: number, x: number, y: number) => ({ team, role, x, y });
    const players = [
      at(0, 1, 0, 0),
      at(0, 2, 12, 0),
      at(0, 3, 0, 12),
      at(0, 4, 3, 3),
      at(1, 0, 2, 2),
      at(1, 1, 5, 5),
      at(1, 2, 1, 4),
      at(1, 3, 1, 8),
      at(1, 4, 9, 9),
    ];
    expect(caughtIn(players, [0, 1, 2])).toEqual([7, 6]);
    expect(wouldTie(players, [{ i: 2 }, { i: 0 }, { i: 1 }], 1, 2)).toEqual({ loop: [0, 1, 2], men: [7, 6] });
    // Somebody else has the ball, or it would not close.
    expect(wouldTie(players, [{ i: 2 }, { i: 0 }, { i: 1 }], 0, 2)).toBeNull();
    expect(wouldTie(players, [{ i: 0 }, { i: 1 }], 1, 2)).toBeNull();
  });

  it('fades, snaps when stretched, and starts again from whoever passes next', () => {
    const p = Array.from({ length: 7 }, (_, i) => ({ x: i, y: 0 }));
    const th = new Thread();
    th.pass(1, 2);
    for (let t = 0; t < 60 * 2; t++) th.tick(p, 1 / 60);
    th.pass(2, 3);
    for (let t = 0; t < 60 * (THREAD_LIFE - 2) + 2; t++) th.tick(p, 1 / 60);
    expect(th.knots.map((k) => k.i)).toEqual([2, 3]);
    p[3].x = p[2].x + THREAD_REACH + 1;
    th.tick(p, 1 / 60);
    expect(th.knots.map((k) => k.i)).toEqual([3]);
    th.pass(5, 6);
    expect(th.knots.map((k) => k.i)).toEqual([5, 6]);
  });
});

describe('tied up', () => {
  it('three passes round him: he crawls, can not tackle, and is free again after a moment', () => {
    const { sim, tie, run } = triangle(0, 0);
    expect(tie).toEqual({ type: 'tie', loop: [3, 4, 6], men: [T + 6] });
    expect(sim.thread.knots).toHaveLength(1);
    const him = T + 6;
    expect(sim.tied[him]).toBeGreaterThan(TIE_TIME - 0.1);
    expect(sim.slide(him)).toBe(false);
    // Right on top of the man with the ball, and still he does not get it.
    Object.assign(sim.players[him], { x: sim.players[6].x, y: sim.players[6].y + 1.3 });
    run(40);
    expect(sim.ball.owner).toBe(6);
    // On his feet he would be sprinting.
    sim.statues.delete(him);
    Object.assign(sim.players[him], { x: 0, y: 12, vx: 0, vy: 0 });
    run(25);
    expect(Math.hypot(sim.players[him].vx, sim.players[him].vy)).toBeLessThan(5);
    run(60 * TIE_TIME);
    expect(sim.tied[him]).toBe(0);
  });

  it('not when he is outside, nor by passing to and fro', () => {
    expect(triangle(0, 7).tie).toBeUndefined();
    const { tie, sim } = triangle(0, 0, [3, 6, 3, 6]);
    expect(tie).toBeUndefined();
    expect(sim.tied.every((t) => t === 0)).toBe(true);
  });

  it('lose the ball and the thread is gone, and he is free', () => {
    const { sim, run } = triangle(0, 0);
    sim.pass(6, 0, 0, 3);
    for (let t = 0; t < 120 && sim.ball.owner !== 3; t++) run(1);
    expect(sim.thread.knots.length).toBe(2);
    // Another of theirs comes and takes it.
    Object.assign(sim.players[T + 4], { x: sim.players[3].x + 1.3, y: sim.players[3].y });
    run(60);
    expect(sim.teamOf(sim.ball.owner)).toBe(1);
    expect(sim.thread.knots.length).toBeLessThan(2);
    expect(sim.tied[T + 6]).toBe(0);
  });

  it('a shot is the end of the move: no thread is left when the keeper has it', () => {
    const { sim, run } = triangle(0, 0);
    sim.pass(6, 0, 0, 3);
    for (let t = 0; t < 120 && sim.ball.owner !== 3; t++) run(1);
    expect(sim.thread.knots.length).toBe(2);
    expect(sim.shoot(3, 1, false, 0.7)).toBe(true);
    expect(viewFromSim(sim).thread).toEqual([]);
  });

  it('when it is me who is tied up, I get somebody else', () => {
    const sim = new MatchSim({ duration: 60, difficulty: 1, seed: 5 });
    sim.addHuman(0, 0, 'you');
    const away = [1, 2, 4, 5].map((i) => [i, -20 + i, -34] as const);
    sim.arrange([...away, [6, 0, 0], [3, 4, -4], [T + 6, 0, 4]], T + 6);
    expect(sim.humans.get(0)!.controlled).toBe(6);
    sim.tied[6] = TIE_TIME;
    sim.assignControl();
    expect(sim.humans.get(0)!.controlled).toBe(3);
  });

  it('is the same on the other phone', () => {
    const { sim, tie } = triangle(0, 0);
    sim.thread.pass(6, 3);
    sim.thread.knots[1].age = THREAD_LIFE / 2;
    sim.hopT[2] = 0.2;
    const theirs = { type: 'tie', loop: [T + 1, T + 5, T + 2, T + 6], men: [1, 6] } as const;
    const { view, events } = decodeSnapshot(
      encodeSnapshot(viewFromSim(sim), [tie!, { ...theirs, loop: [...theirs.loop], men: [...theirs.men] }]),
    );
    expect(events).toEqual([tie, theirs]);
    expect(view.thread.map((k) => k.i)).toEqual([6, 3]);
    expect(view.thread[1].age).toBeCloseTo(0.5, 3);
    expect(view.players.map((p) => p.tied)).toEqual(sim.tied.map((t) => t > 0));
    expect(view.players.map((p) => p.hopping)).toEqual(sim.players.map((_, i) => i === 2));
    expect(view.players.map((p) => p.human)).toEqual(sim.players.map((p) => p.human));
  });

  it('happens now and then between computer teams, not all the time', () => {
    let men = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const sim = new MatchSim({ duration: 120, difficulty: 1, seed });
      let guard = 0;
      while (sim.state !== 'ended' && sim.state !== 'shootout' && guard++ < 60 * 600)
        for (const e of sim.step()) if (e.type === 'tie') men += e.men.length;
    }
    expect(men).toBeGreaterThan(3);
    expect(men).toBeLessThan(45);
  }, 30_000);
});
