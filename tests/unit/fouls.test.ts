// Fouls: through the back of the man and not the ball. Never from the side or the front.

import { describe, expect, it } from 'vitest';
import { MatchSim } from '../../src/match/sim';
import { MAX_BEND } from '../../src/match/swipe';
import { HALF_L, type Input, type MatchEvent, NO_INPUT, PLAYERS_PER_TEAM } from '../../src/match/types';
import { decodeSnapshot, encodeSnapshot, viewFromSim } from '../../src/match/view';

const T = PLAYERS_PER_TEAM;

/** Their 6 on the ball at (0, y) facing my goal (down), and me at (dx, dy) from him; everybody else away. I slide at once. */
function tackle(dx: number, dy: number, y = 0, fouls?: boolean) {
  const sim = new MatchSim({ duration: 60, difficulty: 1, seed: 3, fouls });
  sim.addHuman(0, 0, 'you');
  const away = sim.players.map((_, i) => [i, i % T ? -24 + (i % T) * 1.5 : 0, i < T ? 30 : 34] as const).filter(([i]) => i % T);
  sim.arrange([...away, [T + 6, 0, y], [6, dx, y + dy]], T + 6);
  for (let i = 0; i < 2 * T; i++) if (i % T && i !== 6) sim.statues.add(i);
  sim.takeOver(sim.humans.get(0)!, 6);
  const events: MatchEvent[] = [];
  for (let t = 0; t < 30; t++) events.push(...sim.step(new Map([[0, { ...NO_INPUT, long: t < 3 }]])));
  return { sim, events, foul: events.some((e) => e.type === 'foul'), won: sim.ball.owner === 6 && sim.state === 'play' };
}

describe('fouls', () => {
  it('from behind, into the man: a foul, and their free kick on the spot', () => {
    const { sim, foul, events } = tackle(0, 3.2);
    expect(foul).toBe(true);
    expect(events).toContainEqual({ type: 'foul', by: 6, on: T + 6, penalty: false });
    expect(sim.state).toBe('freekick');
    expect(sim.freeKick).toMatchObject({ team: 1, taker: T + 6, penalty: false });
    expect(sim.ball.owner).toBe(T + 6);
  });

  it('from the front or either side it is never one: he wins the ball', () => {
    for (const [dx, dy] of [
      [0, -3.2],
      [3.2, 0],
      [-3.2, 0],
      [2.4, -2.2],
      [-2.4, -2.2],
    ]) {
      const r = tackle(dx, dy);
      expect(r.foul).toBe(false);
      expect(r.won).toBe(true);
    }
  });

  it('too far off to touch him: nothing, from behind or from the side', () => {
    for (const [dx, dy] of [
      [0, 6.5],
      [6.5, 0],
    ]) {
      const r = tackle(dx, dy);
      expect(r.foul).toBe(false);
      expect(r.sim.state).toBe('play');
      expect(r.sim.ball.owner).toBe(T + 6);
    }
  });

  it('close to him, or not right behind him, it is fair too: he wins the ball', () => {
    for (const [dx, dy] of [
      [0, 1.7],
      [2.7, 1.4],
      [-2.7, 1.4],
    ]) {
      const r = tackle(dx, dy);
      expect(r.foul).toBe(false);
      expect(r.won).toBe(true);
    }
  });

  it('from behind but on to the ball is fair', () => {
    const sim = new MatchSim({ duration: 60, difficulty: 1, seed: 3 });
    sim.addHuman(0, 0, 'you');
    const away = sim.players.map((_, i) => [i, -24 + (i % T) * 1.5, 30] as const).filter(([i]) => i % T);
    sim.arrange([...away, [T + 6, 0, 0], [6, 1.4, 1.1]], T + 6);
    // Turning: the ball is by his side.
    Object.assign(sim.ball, { x: 1.1, y: 0.2 });
    sim.statues.add(T + 6);
    sim.takeOver(sim.humans.get(0)!, 6);
    const events = sim.step(new Map([[0, { ...NO_INPUT, long: true }]]));
    expect(events.some((e) => e.type === 'foul')).toBe(false);
    expect(sim.ball.owner).toBe(6);
  });

  it('in my box it is a penalty: in and they kick off against us, or our keeper has it', () => {
    let scored = 0;
    for (let seed = 1; seed <= 14; seed++) {
      const sim = new MatchSim({ duration: 60, difficulty: 1, seed });
      sim.arrange([[T + 6, 2, -HALF_L + 6]], T + 6);
      sim.foul(2, T + 6);
      expect(sim.freeKick!.penalty).toBe(true);
      const clock = sim.clock;
      for (let t = 0; t < 60 * 20 && sim.state !== 'penalty'; t++) sim.step();
      expect(viewFromSim(sim).shootout).toMatchObject({ single: true, team: 1 });
      const wire = decodeSnapshot(encodeSnapshot(viewFromSim(sim), [{ type: 'foul', by: 2, on: 13, penalty: true }]));
      expect(wire.view.shootout).toMatchObject({ single: true });
      expect(wire.view.state).toBe('penalty');
      expect(wire.events).toEqual([{ type: 'foul', by: 2, on: 13, penalty: true }]);
      while (sim.state === 'penalty') sim.step();
      // The clock stands still for it.
      expect(sim.clock).toBeCloseTo(clock, 1);
      if (sim.score[1]) {
        scored++;
        expect(sim.state).toBe('kickoff');
        expect(sim.kickoffTeam).toBe(0);
      } else {
        expect(sim.state).toBe('play');
        expect(sim.ball.owner).toBe(0);
      }
    }
    expect(scored).toBeGreaterThan(4);
    expect(scored).toBeLessThan(14);
  });

  it('can be switched off', () => {
    expect(tackle(0, 3.2, 0, false).foul).toBe(false);
  });
});

describe('a free kick', () => {
  function awarded(x: number, y: number) {
    const sim = new MatchSim({ duration: 60, difficulty: 1, seed: 9 });
    sim.addHuman(0, 0, 'you');
    sim.arrange([[6, x, y]], 6);
    for (let t = 0; t < 120; t++) sim.step(new Map([[0, { ...NO_INPUT, my: 0.4 }]]));
    sim.whistleFor(0, 6, x, y, false);
    while (!sim.freeKick!.placed) sim.step(new Map([[0, NO_INPUT]]));
    for (let t = 0; t < 45; t++) sim.step(new Map([[0, NO_INPUT]]));
    return sim;
  }
  const strike = (sim: MatchSim, inp: Partial<Input>, hold = 30) => {
    const events: MatchEvent[] = [];
    for (let t = 0; t < hold + 2; t++) events.push(...sim.step(new Map([[0, { ...NO_INPUT, ...inp, shoot: t < hold }]])));
    return events;
  };

  it('is mine to take, with nobody near and a wall in front when it is in range', () => {
    const sim = awarded(-2, 21);
    expect(sim.state).toBe('freekick');
    expect(sim.humans.get(0)!.controlled).toBe(6);
    const f = sim.freeKick!;
    expect(f.wall.length).toBeGreaterThanOrEqual(2);
    for (const p of sim.players.slice(T + 1)) expect(Math.hypot(p.x - f.x, p.y - f.y)).toBeGreaterThan(6.9);
    expect(awarded(0, -10).freeKick!.wall).toHaveLength(0);
  });

  it('straight at goal hits the wall, even flat out; bent round it or lifted over it, it does not', () => {
    for (const hold of [30, 60])
      expect(strike(awarded(-2, 21), { mx: 0.5 }, hold)).toContainEqual(expect.objectContaining({ kind: 'block' }));
    expect(strike(awarded(-2, 21), { mx: 1 })).toContainEqual(expect.objectContaining({ type: 'shot' }));
    const bent = [1, -1].flatMap((s) => [1, -1].map((b) => strike(awarded(-2, 21), { sx: s * 0.5, sy: 0.87, bend: b * MAX_BEND })));
    expect(bent.filter((ev) => ev.some((e) => e.type === 'shot')).length).toBeGreaterThanOrEqual(2);
  });

  it('can be passed, and is played for whoever waits too long', () => {
    const sim = awarded(3, -5);
    sim.step(new Map([[0, { ...NO_INPUT, pass: true }]]));
    expect(sim.state).toBe('play');
    expect(sim.freeKick).toBeNull();
    const idle = awarded(3, -5);
    for (let t = 0; t < 60 * 13 && idle.state === 'freekick'; t++) idle.step(new Map([[0, NO_INPUT]]));
    expect(idle.state).not.toBe('freekick');
  });

  it('computer teams foul now and then, not all the time, and matches still finish', () => {
    let fouls = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const sim = new MatchSim({ duration: 120, difficulty: 1, seed });
      let guard = 0;
      while (sim.state !== 'ended' && guard++ < 60 * 600) for (const e of sim.step()) if (e.type === 'foul') fouls++;
      expect(sim.state).toBe('ended');
    }
    expect(fouls).toBeGreaterThan(0);
    expect(fouls).toBeLessThan(15);
  }, 30_000);
});
