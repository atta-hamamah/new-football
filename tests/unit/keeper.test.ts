// The computer's keeper: beatable on easy, a match on normal, very good on hard.

import { describe, expect, it } from 'vitest';
import { MatchSim } from '../../src/match/sim';

/** The share of these shots that he keeps out. */
function saved(difficulty: number, y: number, col: 0 | 1, power: number): number {
  const N = 400;
  let kept = 0;
  for (let seed = 1; seed <= N; seed++) {
    const sim = new MatchSim({ duration: 60, difficulty, seed });
    sim.addHuman(0, 0, 'you');
    const away = [1, 2, 3, 4, 5, 6].map((r) => [7 + r, 22, -30 + r] as const);
    sim.arrange([...away, [5, 0, y]], 5);
    expect(sim.shoot(5, col, false, power)).toBe(true);
    while (sim.state === 'duel') sim.step();
    if (sim.state !== 'goal') kept++;
  }
  return kept / N;
}

describe("the computer's keeper", () => {
  it('from outside the box, a good shot at a corner mostly goes in on easy, half the time on normal, seldom on hard', () => {
    const [easy, normal, hard] = [0, 1, 2].map((d) => saved(d, 20, 1, 0.6));
    expect(easy).toBeLessThan(0.4);
    expect(normal).toBeGreaterThan(easy + 0.08);
    expect(normal).toBeLessThan(0.6);
    expect(hard).toBeGreaterThan(0.68);
  });

  it('inside the box he saves few, fewest on easy', () => {
    const [easy, normal, hard] = [0, 1, 2].map((d) => saved(d, 32, 1, 0.6));
    expect(easy).toBeLessThan(0.2);
    expect(normal).toBeLessThan(0.3);
    expect(hard).toBeGreaterThan(normal);
  });

  it('a weak one, or one straight at him, is still easier for him, but only on hard is it always saved', () => {
    for (const [col, power] of [
      [0, 0.6],
      [1, 0.4],
    ] as const) {
      const [easy, normal, hard] = [0, 1, 2].map((d) => saved(d, 20, col, power));
      expect(easy).toBeGreaterThan(0.35);
      expect(easy).toBeLessThan(0.68);
      expect(normal).toBeGreaterThan(easy);
      expect(normal).toBeLessThan(0.95);
      expect(hard).toBe(1);
    }
  });
});
