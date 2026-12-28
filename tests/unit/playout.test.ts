// A joined phone has to look as smooth as the host's, whatever the Wi-Fi does.

import { describe, expect, it } from 'vitest';
import { MatchSim } from '../../src/match/sim';
import { interpolate, type ViewState, viewFromSim } from '../../src/match/view';
import { Playout } from '../../src/net/playout';
import { BUSY, GOOD, HOME, watch } from './helpers/wifi';

const start = viewFromSim(new MatchSim({ duration: 180, difficulty: 1, seed: 1 }));
/** Player 3 at (0, y), `tick` ticks into the match. */
const at = (tick: number, y: number): ViewState => ({
  ...start,
  state: 'play',
  tick,
  players: start.players.map((p, i) => (i === 3 ? { ...p, x: 0, y } : p)),
});

describe('drawing a match that comes in over Wi-Fi', () => {
  it('is perfectly smooth and close behind on a good network', () => {
    const seen = watch(GOOD);
    expect(seen.uneven).toBeLessThan(0.02);
    expect(seen.behind).toBeLessThan(0.065);
  });

  it('never freezes or jumps on normal home Wi-Fi, with no more delay than it needs', () => {
    for (const seed of [1, 2, 3]) {
      const seen = watch(HOME, seed);
      expect(seen.frozen).toBe(0);
      expect(seen.jumped).toBe(0);
      expect(seen.uneven).toBeLessThan(0.05);
      expect(seen.behind).toBeLessThan(0.1);
    }
  });

  it('stays smooth on a bad network by falling a little further behind', () => {
    for (const seed of [1, 2, 3]) {
      const seen = watch(BUSY, seed);
      expect(seen.frozen).toBeLessThan(0.002);
      expect(seen.jumped).toBeLessThan(0.002);
      expect(seen.uneven).toBeLessThan(0.08);
      expect(seen.behind).toBeLessThan(0.2);
    }
  });

  it('lets a player run on when a snapshot is late, not for ever, and brings him back without a jump', () => {
    const p = new Playout();
    let now = 0;
    const frame = () => p.step(1 / 60, (now += 1 / 60)).view!.players[3].y;
    let y = 0;
    for (let tick = 2; tick <= 120; tick += 2) {
      p.push(at(tick, (8 * tick) / 60), [], now);
      frame();
      y = frame();
    }
    // Nothing comes for half a second: on he runs, then he waits.
    const steps: number[] = [];
    for (let i = 0; i < 30; i++) {
      const next = frame();
      steps.push(next - y);
      y = next;
    }
    expect(Math.min(...steps.slice(0, 8))).toBeGreaterThan(0.1);
    expect(steps.at(-1)).toBeCloseTo(0, 5);
    // He had stopped just after the last one we saw: back he goes, a bit at a time.
    let biggest = 0;
    for (let tick = 122; tick <= 210; tick += 2) p.push(at(tick, 16.2), [], now);
    for (let i = 0; i < 40; i++) {
      const next = frame();
      biggest = Math.max(biggest, Math.abs(next - y));
      y = next;
    }
    expect(y).toBeCloseTo(16.2, 1);
    expect(biggest).toBeLessThan(0.35);
  });

  for (const pause of [0.2, 1, 9])
    it(`stands still in a ${pause} s pause, and goes on without a jump or a wait`, () => {
      const p = new Playout();
      let now = 0;
      let tick = 0;
      const frame = () => p.step(1 / 60, (now += 1 / 60)).view!.players[3].y;
      const run = (frames: number) => {
        const steps: number[] = [];
        for (let i = 0; i < frames; i++) {
          tick++;
          p.push(at(tick, (8 * tick) / 60), [], now + 0.004);
          const next = frame();
          steps.push(next - y);
          y = next;
        }
        return steps;
      };
      let y = 0;
      run(200);
      p.hold(true);
      for (let i = 0; i < pause * 60; i++) y = frame();
      // Everything the host sent is drawn, and not a step more.
      expect(y).toBeCloseTo((8 * tick) / 60, 5);
      p.hold(false);
      const steps = run(120);
      expect(Math.max(...steps)).toBeLessThan((8 / 60) * 1.8);
      expect(Math.min(...steps.slice(6))).toBeGreaterThan((8 / 60) * 0.5);
    });

  it('plays a sound when its moment is on the screen, and starts over for a rematch', () => {
    const p = new Playout();
    let now = 0;
    const heard: number[] = [];
    const run = (from: number, to: number) => {
      for (let tick = from; tick <= to; tick += 2) {
        p.push(at(tick, tick / 60), tick === from + 60 ? [{ type: 'bounce' }] : [], now);
        for (let k = 0; k < 2; k++) {
          const { view, events } = p.step(1 / 60, (now += 1 / 60));
          if (events.length) heard.push(view!.players[3].y * 60 - (from + 60));
        }
      }
    };
    run(600, 900);
    run(2, 300);
    expect(heard).toHaveLength(2);
    for (const late of heard) {
      expect(late).toBeGreaterThanOrEqual(-0.01);
      expect(late).toBeLessThan(2);
    }
  });

  it('turns players and moves a shot in between two snapshots, not in steps', () => {
    const duel = { ...({} as NonNullable<ViewState['duel']>), tick: 10, ticks: 30 };
    const a = { ...at(100, 0), duel };
    const b = { ...at(102, 1), duel: { ...duel, tick: 12 } };
    Object.assign(a.players[3], { fx: 1, fy: 0 });
    Object.assign(b.players[3], { fx: 0, fy: 1 });
    const v = interpolate(a, b, 0.5);
    expect(v.duel!.tick).toBe(11);
    expect(v.players[3].fx).toBeCloseTo(Math.SQRT1_2);
    expect(v.players[3].fy).toBeCloseTo(Math.SQRT1_2);
  });
});
