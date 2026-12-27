import { describe, expect, it } from 'vitest';
import { MatchSim } from '../../src/match/sim';
import { alongBend, MAX_BEND, postOf, type Pt, readSwipe } from '../../src/match/swipe';
import { chargeToPower, HALF_L, type Input, NO_INPUT, PLAYERS_PER_TEAM } from '../../src/match/types';
import { decodeInput, encodeInput } from '../../src/net/protocol';

const T = PLAYERS_PER_TEAM;

/** A finger's path: from (0,0) to `to`, bowing out sideways by `side(k)` pixels. */
const draw = (to: Pt, side: (k: number) => number = () => 0, n = 16): Pt[] => {
  const l = Math.hypot(to.x, to.y);
  return Array.from({ length: n + 1 }, (_, i) => {
    const k = i / n;
    return { x: to.x * k - (to.y / l) * side(k), y: to.y * k + (to.x / l) * side(k) };
  });
};
const arc = (px: number) => (k: number) => px * 4 * k * (1 - k);

describe('reading the finger', () => {
  it('a press is not a drag, however shaky', () => {
    expect(readSwipe([{ x: 0, y: 0 }])).toBeNull();
    expect(readSwipe(draw({ x: 8, y: 12 }))).toBeNull();
  });

  it('a straight drag is straight; a wobbly one too', () => {
    const s = readSwipe(draw({ x: 30, y: 100 }, (k) => Math.sin(k * 20) * 3))!;
    expect(s.bend).toBe(0);
    expect(Math.hypot(s.x, s.y)).toBeCloseTo(1);
    expect(s.y).toBeGreaterThan(s.x);
  });

  it('curves to the side the finger did, more for a rounder drawing', () => {
    const bend = (px: number) => readSwipe(draw({ x: 0, y: 120 }, arc(px)))!.bend;
    expect(bend(8)).toBeGreaterThan(0);
    expect(bend(16)).toBeGreaterThan(bend(8));
    expect(bend(-16)).toBeCloseTo(-bend(16), 6);
  });

  it('is never more than a natural curve, whatever was drawn', () => {
    const wild: ((k: number) => number)[] = [arc(60), arc(-200), (k) => 300 * k * k * (1 - k), (k) => 90 * Math.sin(k * 9)];
    for (const side of wild) expect(Math.abs(readSwipe(draw({ x: 0, y: 120 }, side, 60))!.bend)).toBeLessThanOrEqual(MAX_BEND);
    // Loops, and out and back.
    const loop = Array.from({ length: 41 }, (_, i) => ({ x: 60 * Math.sin(i / 4), y: i * 2 + 60 * Math.cos(i / 4) - 60 }));
    expect(Math.abs(readSwipe(loop)!.bend)).toBeLessThanOrEqual(MAX_BEND);
    // An S is as good as straight.
    expect(readSwipe(draw({ x: 0, y: 120 }, (k) => 30 * Math.sin(k * Math.PI * 2), 40))!.bend).toBe(0);
    // 16 m out, the ball never strays 2 m from the straight line, and it bows only one way.
    for (let k = 0; k <= 1; k += 0.05) {
      const { x } = alongBend({ x: 0, y: 0 }, { x: 0, y: 16 }, MAX_BEND, k);
      expect(Math.abs(x)).toBeLessThan(2);
      expect(x).toBeLessThanOrEqual(1e-9);
    }
  });

  it('starts where it is hit from and ends where it is aimed', () => {
    expect(alongBend({ x: 1, y: 2 }, { x: 5, y: 9 }, MAX_BEND, 0)).toEqual({ x: 1, y: 2 });
    expect(alongBend({ x: 1, y: 2 }, { x: 5, y: 9 }, MAX_BEND, 1)).toEqual({ x: 5, y: 9 });
  });

  it('points at a post; straight at goal, it curls in to the far one', () => {
    expect(postOf({ x: 0.5, y: 0.87, bend: 0 })).toBe(1);
    expect(postOf({ x: -0.5, y: 0.87, bend: MAX_BEND })).toBe(-1);
    expect(postOf({ x: 0, y: 1, bend: 0 })).toBe(0);
    const out = alongBend({ x: 0, y: 0 }, { x: 0, y: 1 }, MAX_BEND, 0.5).x;
    expect(postOf({ x: 0, y: 1, bend: MAX_BEND })).toBe(-Math.sign(out));
  });

  it('does the same on both screens: each team sees itself attacking to the right', () => {
    let bent = 0;
    for (const [dx, dy] of [
      [90, -35],
      [90, 35],
      [90, -12],
      [90, 0],
    ])
      for (const side of [-25, 0, 25]) {
        // [post, bow halfway] as seen on the screen (up is minus).
        const seen = ([0, 1] as const).map((team) => {
          const flip = team === 0 ? 1 : -1;
          const s = readSwipe(draw({ x: dx, y: dy }, arc(side)).map((p) => ({ x: p.y * flip, y: p.x * flip })))!;
          const goal = { x: 0, y: 30 * flip };
          return [postOf(s) * flip + 0, alongBend({ x: 0, y: 0 }, goal, s.bend, 0.5).x * flip];
        });
        expect(seen[0][0]).toBe(seen[1][0]);
        expect(seen[0][1]).toBeCloseTo(seen[1][1], 6);
        // It bows out on the side the finger did.
        if (side) expect(Math.sign(seen[0][1])).toBe(Math.sign(side));
        if (side) bent++;
        // Clearly at a post: that post, however it bends.
        if (Math.abs(dy) > 30) expect(seen[0][0]).toBe(Math.sign(dy));
      }
    expect(bent).toBe(8);
  });

  it('fits in an input message', () => {
    const i = decodeInput(encodeInput({ ...NO_INPUT, sx: -0.6, sy: 0.8, bend: -0.07 }));
    expect(i.sx).toBeCloseTo(-0.6, 1);
    expect(i.sy).toBeCloseTo(0.8, 1);
    expect(i.bend).toBeCloseTo(-0.07, 2);
  });
});

/** My 6 on the ball at (x, y) with everybody else out of the way. */
function onTheBall(x: number, y: number) {
  const sim = new MatchSim({ duration: 60, difficulty: 1, seed: 4 });
  sim.addHuman(0, 0, 'you');
  for (let r = 1; r < T; r++) Object.assign(sim.players[r], { x: -20 + r * 2, y: -20, vx: 0, vy: 0 });
  for (let r = 1; r < T; r++) Object.assign(sim.players[T + r], { x: 14 + r, y: -10, vx: 0, vy: 0 });
  sim.state = 'play';
  Object.assign(sim.players[6], { x, y, vx: 0, vy: 0, fx: 0, fy: 1, protect: 99 });
  Object.assign(sim.ball, { owner: 6, lastTouch: 6, passTarget: -1, x, y: y + 0.9 });
  sim.assignControl(true);
  const step = (inp: Partial<Input> = {}) => sim.step(new Map([[0, { ...NO_INPUT, ...inp }]]));
  step();
  return { sim, step };
}

describe('SHOOT', () => {
  const drag = { sx: 0.45, sy: 0.89, bend: MAX_BEND };

  it('pressed: exactly as before, straight, aimed with the stick', () => {
    const { sim, step } = onTheBall(0, HALF_L - 17);
    step({ shoot: true, mx: -0.7 });
    step({ mx: -0.7 });
    expect(sim.duel!.zone).toEqual({ col: -1, row: 0 });
    expect(sim.duel!.power).toBeLessThan(0.35);
    const { sx, sy, tx, ty, ticks } = sim.duel!;
    while (sim.state === 'duel') {
      const k = sim.duel!.tick / ticks;
      if (k > 0) expect(sim.ball.x).toBeCloseTo(sx + (tx - sx) * k, 5);
      if (k > 0) expect(sim.ball.y).toBeCloseTo(sy + (ty - sy) * k, 5);
      step();
    }
  });

  it('dragged: as hard and as high as a press held just as long', () => {
    const shot = (extra: Partial<Input>, ticks: number, stick: number) => {
      const { sim, step } = onTheBall(0, HALF_L - 17);
      for (let t = 0; t < ticks; t++) step({ shoot: true, my: stick, ...extra });
      step({ my: stick, ...extra });
      return { power: sim.duel!.power, high: sim.duel!.zone.row, ticks: sim.duel!.ticks };
    };
    for (const ticks of [1, 15, 30, 70])
      for (const stick of [0, 1]) {
        const [press, dragged] = [shot({}, ticks, stick), shot(drag, ticks, stick)];
        expect(dragged.power).toBe(press.power);
        expect(dragged.high).toBe(press.high);
        expect(Math.abs(dragged.ticks - press.ticks)).toBeLessThanOrEqual(2);
      }
    expect(shot(drag, 1, 0).power).toBeCloseTo(chargeToPower(0), 1);
  });

  it('dragged: flies the curve, and still ends up where it was aimed', () => {
    const { sim, step } = onTheBall(0, HALF_L - 17);
    step({ shoot: true, ...drag });
    // The stick is still running the player: the drag alone aims.
    step({ mx: -1, ...drag });
    const d = sim.duel!;
    expect(d.zone.col).toBe(1);
    let widest = 0;
    while (sim.duel === d && d.tick < d.ticks - 1) {
      step();
      const k = d.tick / d.ticks;
      widest = Math.max(widest, Math.abs(sim.ball.x - (d.sx + (d.tx - d.sx) * k)));
    }
    expect(widest).toBeGreaterThan(1.2);
    expect(widest).toBeLessThan(2.4);
    expect(Math.abs(sim.ball.x - d.tx)).toBeLessThan(1.2);
  });

  it('bends round a man who would have blocked it', () => {
    const { sim } = onTheBall(0, HALF_L - 17);
    const b = sim.ball;
    const at = alongBend(b, { x: 2.45, y: HALF_L }, 0, 0.2);
    Object.assign(sim.players[T + 1], at);
    expect(sim.blocker(6, 1, 0.7)).toBe(T + 1);
    expect(sim.blocker(6, 1, 0.7, MAX_BEND)).toBe(-1);
    expect(sim.blocker(6, 1, 0.7, MAX_BEND * 0.2)).toBe(T + 1);
  });
});

describe('LONG', () => {
  /** A teammate up front with grass ahead of him. */
  function runner() {
    const o = onTheBall(0, -8);
    Object.assign(o.sim.players[4], { x: 8, y: 6, vx: 0, vy: 0 });
    return o;
  }

  it('tapped: as before, to the feet of the teammate that way', () => {
    const { sim, step } = runner();
    step({ long: true, mx: 0.4, my: 0.6 });
    step({ mx: 0.4, my: 0.6 });
    expect(sim.ball.flying).toBe(true);
    expect(sim.flight).toBeNull();
    expect(sim.ball.passTarget).toBe(4);
  });

  it('dragged: goes to the side it was drawn to, even if a man on the other side is freer', () => {
    for (const side of [1, -1]) {
      const { sim, step } = onTheBall(0, -8);
      Object.assign(sim.players[4], { x: 14 * side, y: 0, vx: 0, vy: 0 });
      Object.assign(sim.players[5], { x: -14 * side, y: 0, vx: 0, vy: 0 });
      // A defender near the one it is meant for.
      Object.assign(sim.players[T + 2], { x: 14 * side, y: 7, vx: 0, vy: 0 });
      const drag = { sx: 0.45 * side, sy: 0.89, bend: 0 };
      step({ long: true, ...drag });
      step(drag);
      expect(sim.ball.passTarget).toBe(4);
      expect(Math.sign(sim.flight!.to.x)).toBe(side);
    }
  });

  it('dragged: over the top along the curve, into space, and he runs onto it', () => {
    const { sim, step } = runner();
    const drag = { sx: 0.5, sy: 0.87, bend: -MAX_BEND };
    step({ long: true, ...drag });
    step(drag);
    const f = sim.flight!;
    expect(sim.ball.passTarget).toBe(4);
    expect(f.to.y).toBeGreaterThan(6 + 5);
    let widest = 0;
    let top = 0;
    while (sim.flight) {
      step();
      const l = Math.hypot(f.to.x - f.s.x, f.to.y - f.s.y);
      widest = Math.max(widest, Math.abs((sim.ball.x - f.s.x) * (f.to.y - f.s.y) - (sim.ball.y - f.s.y) * (f.to.x - f.s.x)) / l);
      top = Math.max(top, sim.ball.z);
      // Nobody can touch it up there.
      expect(sim.ball.owner).toBe(-1);
    }
    const l = Math.hypot(f.to.x - f.s.x, f.to.y - f.s.y);
    expect(widest / l).toBeGreaterThan(0.09);
    expect(widest / l).toBeLessThan(0.12);
    expect(top).toBeGreaterThan(1);
    expect(Math.hypot(sim.ball.x - f.to.x, sim.ball.y - f.to.y)).toBeLessThan(1.5);
    for (let t = 0; t < 120 && sim.ball.owner < 0; t++) step();
    expect(sim.ball.owner).toBe(4);
    expect(sim.players[4].y).toBeGreaterThan(6 + 4);
  });
});
