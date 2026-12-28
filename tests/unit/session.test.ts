// The match runs in fixed ticks, screens in frames of their own: every frame has to move things along.

import { describe, expect, it } from 'vitest';
import { LocalSession } from '../../src/match/session';
import { NO_INPUT } from '../../src/match/types';
import type { ViewState } from '../../src/match/view';

/** Metres all players together move from one picture to the next. */
const moved = (a: ViewState, b: ViewState) => b.players.reduce((n, p, i) => n + Math.hypot(p.x - a.players[i].x, p.y - a.players[i].y), 0);

describe('drawing the match in between ticks', () => {
  for (const hz of [60, 90, 120, 144])
    it(`moves evenly in every frame of a ${hz} Hz screen`, () => {
      const s = new LocalSession(1);
      let was: ViewState | null = null;
      let last = 0;
      let frames = 0;
      let uneven = 0;
      for (let f = 0; f < hz * 12; f++) {
        // Frames are never quite the same length.
        const dt = (1 + 0.03 * Math.sin(f * 1.7)) / hz;
        const { view } = s.update(dt, { ...NO_INPUT, my: 0.9, pass: f % hz < 3 });
        if (was?.state === 'play' && view.state === 'play') {
          const speed = moved(was, view) / dt;
          // Somebody is always running.
          if (last > 14) {
            frames++;
            expect(speed).toBeGreaterThan(last * 0.4);
            uneven += Math.abs(speed / last - 1);
          }
          last = speed;
        } else last = 0;
        was = view;
      }
      expect(frames).toBeGreaterThan(hz * 5);
      expect(uneven / frames).toBeLessThan(0.05);
    });

  it('is never more than a tick behind the match', () => {
    const s = new LocalSession(1);
    for (let f = 0; f < 400; f++) {
      const { view } = s.update(1 / 47, { ...NO_INPUT, my: 0.9, pass: f % 60 < 3 });
      if (view.state !== 'play') continue;
      s.sim.players.forEach((p, i) => expect(Math.hypot(p.x - view.players[i].x, p.y - view.players[i].y)).toBeLessThan(0.5));
      expect(view.score).toEqual([...s.sim.score]);
    }
  });
});
