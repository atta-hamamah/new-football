// Hopping over a tackle at the last moment.

import { describe, expect, it } from 'vitest';
import { HOP_TIME, MatchSim } from '../../src/match/sim';
import { type Input, type MatchEvent, NO_INPUT, PLAYERS_PER_TEAM } from '../../src/match/types';

const T = PLAYERS_PER_TEAM;

/** I walk up the pitch with the ball, one defender in front of me and nobody else about. `me` is what my thumb does. */
function duel(
  gap: number,
  me: (sim: MatchSim, t: number) => Partial<Input>,
  ticks: number,
  before?: (sim: MatchSim) => void,
  difficulty = 1,
) {
  const sim = new MatchSim({ duration: 60, difficulty, seed: 3 });
  sim.addHuman(0, 0, 'you');
  const away = sim.players.map((_, i) => [i, -24 + (i % T) * 1.5, i < T ? -34 : 34] as const).filter(([i]) => i % T);
  sim.arrange([...away, [6, 0, 0], [T + 6, 0, gap]], 6);
  for (let i = 0; i < 2 * T; i++) if (i % T && i !== 6 && i !== T + 6) sim.statues.add(i);
  before?.(sim);
  const events: MatchEvent[] = [];
  let lost = -1;
  let high = 0;
  for (let t = 0; t < ticks; t++) {
    events.push(...sim.step(new Map([[0, { ...NO_INPUT, ...me(sim, t) }]])));
    high = Math.max(high, sim.ball.owner === 6 ? sim.ball.z : 0);
    if (lost < 0 && sim.ball.owner !== 6) lost = t;
  }
  return { sim, lost, high, hops: events.filter((e) => e.type === 'call' && e.kind === 'hop').length };
}

const him = T + 6;
/** He slides at me at once. */
const slides = (sim: MatchSim) => {
  sim.statues.add(him);
  sim.step(new Map([[0, NO_INPUT]]));
  sim.statues.delete(him);
  sim.slide(him);
};

describe('the hop', () => {
  it('a flick as the slide comes in: over him, ball and all, and away', () => {
    for (const way of [{ mx: 1 }, { mx: -1 }, { my: 1 }, { my: -1 }, { mx: 0.7, my: 0.7 }]) {
      const { sim, lost, hops, high } = duel(4, (_, t) => (t < 2 ? {} : way), 50, slides);
      expect(hops).toBe(1);
      expect(lost).toBe(-1);
      // Up with him, and down again.
      expect(high).toBeGreaterThan(0.8);
      expect(sim.ball.z).toBe(0);
      expect(sim.down[him]).toBeGreaterThan(0);
      const p = sim.players[6];
      expect(p.x * (way.mx ?? 0) + p.y * (way.my ?? 0)).toBeGreaterThan(4);
    }
  });

  it('no flick, or one that was too early, and he has it', () => {
    expect(duel(4, () => ({}), 40, slides).lost).toBeGreaterThan(0);
    // Steady on the stick is not a flick.
    const steady = (sim: MatchSim) => {
      sim.humans.get(0)!.calm = { x: 0, y: 0.9 };
      slides(sim);
    };
    expect(duel(4, () => ({ my: 0.9 }), 40, steady)).toMatchObject({ hops: 0 });
    // A fifth of a second before he goes in is too soon; and flicking again at once does not save me.
    const early = duel(
      4,
      (sim, t) => {
        if (t === 17) {
          sim.statues.delete(him);
          sim.slide(him);
        }
        return t >= 5 && t < 8 ? { mx: 1 } : t > 18 ? { mx: -1 } : {};
      },
      50,
      (sim) => sim.statues.add(him),
    );
    expect(early.hops).toBe(0);
    expect(early.lost).toBeGreaterThan(17);
  });

  it('there is time for it: a quarter of a second after he glows red is soon enough on easy and normal', () => {
    for (const difficulty of [0, 1])
      for (const side of [-1, 1]) {
        let red = -1;
        const r = duel(
          7,
          (sim, t) => {
            if (red < 0 && sim.brain[him].windup > 0) red = t;
            return red >= 0 && t - red > 15 ? { mx: side } : { my: 0.5 };
          },
          60 * 5,
          undefined,
          difficulty,
        );
        expect(red).toBeGreaterThan(0);
        expect(r.hops).toBeGreaterThan(0);
        expect(r.lost === -1 || r.lost > red + 60).toBe(true);
      }
  });

  it('does nothing against somebody who just runs up and touches me, and not twice in a row', () => {
    const { sim } = duel(
      4,
      () => ({}),
      1,
      (s) => s.statues.add(him),
    );
    expect(sim.tackleDue(6)).toBe(Infinity);
    expect(sim.hop(6, 1, 0)).toBe(true);
    expect(sim.hop(6, -1, 0)).toBe(false);
    for (let t = 0; t < HOP_TIME * 60 + 5; t++) sim.step(new Map([[0, NO_INPUT]]));
    expect(sim.hopT[6]).toBe(0);
    expect(sim.hop(6, -1, 0)).toBe(false);
    expect(sim.hop(5, 1, 0)).toBe(false);
  });

  it('a tackle that got there just after I passed is not held against me when I get the ball back', () => {
    const { sim } = duel(4, () => ({}), 1, slides);
    for (let t = 0; t < 30 && !sim['landing']; t++) sim.step(new Map([[0, NO_INPUT]]));
    expect(sim['landing']).not.toBeNull();
    expect(sim.ball.owner).toBe(6);
    sim.pass(6, 0, -1, 3);
    sim.step(new Map([[0, NO_INPUT]]));
    expect(sim['landing']).toBeNull();
  });

  it('he can play the ball while he is in the air', () => {
    const { sim } = duel(
      4,
      () => ({}),
      1,
      (s) => s.statues.add(him),
    );
    sim.hop(6, 1, 0);
    for (let t = 0; t < 10; t++) sim.step(new Map([[0, NO_INPUT]]));
    sim.pass(6, 0, -1, 3);
    for (let t = 0; t < 200 && sim.ball.owner < 0; t++) sim.step(new Map([[0, NO_INPUT]]));
    expect(sim.ball.owner).toBe(3);
    expect(sim.ball.z).toBe(0);
  });
});
