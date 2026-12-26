import { describe, expect, it } from 'vitest';
import { Rng } from '../../src/core/rng';
import { zoneCenter, ZONES } from '../../src/duel/goal';
import { MatchSim } from '../../src/match/sim';
import { type Input, NO_INPUT, type Team } from '../../src/match/types';
import { decodeSnapshot, encodeSnapshot, viewFromSim } from '../../src/match/view';
import { LanClient } from '../../src/net/client';
import { LanHost } from '../../src/net/host';
import { loopbackBackend } from '../../src/net/loopback';
import { keeperGuess, KEEPERS, makeTell } from '../../src/shootout/ai';
import { swayAmplitude } from '../../src/shootout/aim';
import { resolveShot } from '../../src/shootout/resolve';
import { ShootoutRules } from '../../src/shootout/rules';

describe('a single penalty', () => {
  const dive = { target: zoneCenter(ZONES[2]), reach: 1.2, adjust: 0 }; // bottom right

  it('is saved near where the keeper dives, and beats him anywhere else', () => {
    expect(resolveShot({ x: 2.2, y: 0.4, speed: 25 }, dive).outcome).toBe('saved');
    expect(resolveShot({ x: -2.8, y: 0.4, speed: 25 }, dive).outcome).toBe('goal');
    expect(resolveShot({ x: 3.4, y: 2.2, speed: 25 }, dive).outcome).toBe('goal');
  });

  it('can miss: wide, over, or off the frame', () => {
    expect(resolveShot({ x: 4.2, y: 1, speed: 25 }, dive).outcome).toBe('wide');
    expect(resolveShot({ x: 0, y: 2.9, speed: 25 }, dive).outcome).toBe('over');
    expect(resolveShot({ x: -3.6, y: 1, speed: 25 }, dive).outcome).toBe('post');
  });

  it('the aim wobbles more in the corners than in the middle', () => {
    expect(swayAmplitude({ x: 3.3, y: 2.2 }, 1)).toBeGreaterThan(swayAmplitude({ x: 0, y: 1 }, 1) * 3);
  });

  it('a good keeper learns where you shoot, and a lean is honest about as often as it says', () => {
    const rng = new Rng(1);
    let right = 0;
    let honest = 0;
    for (let i = 0; i < 1000; i++) {
      if (keeperGuess(KEEPERS[2], [0, 0, 20, 0, 0, 0], rng) === 2) right++;
      if (makeTell(1, 0.7, rng).col === 1) honest++;
    }
    expect(right / 1000).toBeGreaterThan(0.35);
    expect(honest / 1000).toBeGreaterThan(0.65);
    expect(honest / 1000).toBeLessThan(0.75);
  });
});

describe('shootout rules', () => {
  it('alternates from whoever starts', () => {
    const so = new ShootoutRules(1);
    expect(so.next).toBe(1);
    so.record(1, true);
    expect(so.next).toBe(0);
    expect(() => so.record(1, true)).toThrow();
  });

  it('ends early when one side cannot catch up', () => {
    const so = new ShootoutRules(0);
    for (let i = 0; i < 3; i++) {
      so.record(0, true);
      so.record(1, false);
    }
    // 3-0 with two kicks each left.
    expect(so.winner).toBe(0);
    expect(so.next).toBeNull();
  });

  it('goes to sudden death after 5-5, decided only after a complete pair', () => {
    const so = new ShootoutRules(0);
    for (let i = 0; i < 5; i++) {
      so.record(0, true);
      so.record(1, true);
    }
    expect(so.winner).toBeNull();
    expect(so.suddenDeath).toBe(true);
    so.record(0, false);
    expect(so.winner).toBeNull();
    so.record(1, true);
    expect(so.winner).toBe(1);
  });
});

/** A match at full time with this score. */
function fullTime(a: number, b: number, humans: [number, Team][] = [], difficulty = 1, seed = 3) {
  const sim = new MatchSim({ duration: 60, difficulty, seed });
  for (const [slot, team] of humans) sim.addHuman(slot, team, `p${slot}`);
  sim.state = 'play';
  sim.score[0] = a;
  sim.score[1] = b;
  sim.clock = 0.01;
  sim.step();
  return sim;
}

/** Plays penalties to the end. Each human's input comes from `play`. */
function toTheEnd(sim: MatchSim, play: (slot: number) => Partial<Input> = () => ({})) {
  let t = 0;
  while (sim.state === 'shootout' && t++ < 60 * 60 * 10) {
    sim.step(new Map([...sim.humans.keys()].map((slot) => [slot, { ...NO_INPUT, ...play(slot) }])));
  }
  expect(sim.state).toBe('ended');
  return sim.shootout!.view();
}

describe('after a match', () => {
  it('a winner needs no penalties; a draw always goes to them', () => {
    const won = fullTime(2, 1);
    expect(won.state).toBe('ended');
    expect(won.shootout).toBeNull();
    expect(viewFromSim(won).shootout).toBeNull();
    expect(fullTime(1, 1).state).toBe('shootout');
    expect(fullTime(0, 0).state).toBe('shootout');
  });

  it('the computer plays them out, and there is always a winner', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const v = toTheEnd(fullTime(1, 1, [], 1, seed));
      const goals = (t: Team) => v.kicks.filter((k) => k.team === t && k.scored).length;
      expect(v.winner).not.toBe(-1);
      expect(goals(v.winner as Team)).toBeGreaterThan(goals((1 - v.winner) as Team));
      expect(v.kicks.length).toBeGreaterThanOrEqual(6);
    }
  });

  it('I take ours and save theirs', () => {
    const sim = fullTime(0, 0, [[0, 0]]);
    const seen = new Set<string>();
    for (let t = 0; t < 60 * 40 && sim.state === 'shootout'; t++) {
      const v = sim.shootout!.view();
      if (v.phase !== 'over') seen.add(`${v.team}:${v.taker}:${v.keeper}`);
      sim.step(new Map([[0, { ...NO_INPUT, shoot: v.phase === 'aim' && t % 2 === 0, ax: 2.8, ay: 0.4 }]]));
    }
    expect([...seen].sort()).toEqual(['0:0:-1', '1:-1:0']);
  });

  it('the ball goes where I aimed, and diving there saves it', () => {
    const sim = fullTime(0, 0, [
      [0, 0],
      [1, 1],
    ]);
    const outcomes: string[] = [];
    toTheEnd(sim, (slot) => {
      const v = sim.shootout!.view();
      if (v.phase === 'flight' && v.shot) {
        expect(v.shot.x).toBeCloseTo(-2, 0);
        expect(v.shot.y).toBeCloseTo(0.5, 0);
      }
      if (v.phase === 'result' && v.t < 0.02 && slot === 0) outcomes.push(`${v.team}${v.outcome}`);
      // Everyone shoots low left. Team 0's keeper goes there, team 1's the other way.
      return { shoot: v.phase === 'aim', ax: -2, ay: 0.5, dive: v.phase === 'runup' ? (slot === 0 ? 0 : 2) : -1 };
    });
    expect(outcomes.every((o) => o === '0goal' || o === '1saved')).toBe(true);
    expect(sim.shootout!.view().winner).toBe(0);
  });

  it('friends on a team take turns', () => {
    const sim = fullTime(0, 0, [
      [0, 0],
      [2, 0],
    ]);
    const takers: number[] = [];
    toTheEnd(sim, () => {
      const v = sim.shootout!.view();
      if (v.phase === 'aim' && v.team === 0 && v.t < 0.02 && takers.length <= v.kick / 2) takers.push(v.taker);
      return { shoot: v.phase === 'aim' };
    });
    expect(new Set(takers)).toEqual(new Set([0, 2]));
  });

  it('nobody is left waiting: an idle taker shoots in the end, and one who leaves is replaced', () => {
    const idle = fullTime(0, 0, [
      [0, 0],
      [1, 1],
    ]);
    expect(toTheEnd(idle).winner).not.toBe(-1);
    const gone = fullTime(0, 0, [
      [0, 0],
      [1, 1],
    ]);
    for (let t = 0; t < 200; t++) gone.step();
    gone.removeHuman(1);
    expect(toTheEnd(gone, () => ({ shoot: false })).winner).not.toBe(-1);
  });

  it('the shot and the dive are secret until the ball is struck', () => {
    const sim = fullTime(0, 0);
    toTheEnd(sim, () => ({}));
    const live = fullTime(0, 0, [], 1, 8);
    for (let t = 0; t < 60 * 20 && live.state === 'shootout'; t++) {
      live.step();
      const v = live.shootout!.view();
      if (v.phase === 'ready' || v.phase === 'aim' || v.phase === 'runup') expect([v.shot, v.dive, v.outcome]).toEqual([null, null, null]);
    }
  });

  it('survives the trip to another phone', () => {
    const sim = fullTime(1, 1, [[0, 0]]);
    for (let t = 0; t < 60 * 45 && sim.state === 'shootout'; t++) {
      sim.step(new Map([[0, { ...NO_INPUT, shoot: t % 3 === 0, ax: 1.5, ay: 1, dive: 2 }]]));
      if (t % 7) continue;
      const v = viewFromSim(sim);
      const back = decodeSnapshot(encodeSnapshot(v, [{ type: 'whistle', long: true }]));
      expect(back.events).toHaveLength(1);
      const want = v.shootout!;
      const got = back.view.shootout!;
      expect({ ...got, t: 0, dur: 0, tell: 0, shot: 0, dive: 0 }).toEqual({ ...want, t: 0, dur: 0, tell: 0, shot: 0, dive: 0 });
      expect(got.t).toBeCloseTo(want.t, 4);
      expect(got.tell.col).toBe(want.tell.col);
      if (want.shot) expect(got.shot!.x).toBeCloseTo(want.shot.x, 4);
      else expect(got.shot).toBeNull();
    }
  });

  it('is winnable but not a gift, and harder on harder levels', () => {
    /** How often a careful player wins: shoots at a random corner, dives where the taker leans. */
    const rate = (difficulty: number) => {
      let won = 0;
      const n = 160;
      for (let seed = 1; seed <= n; seed++) {
        const sim = fullTime(0, 0, [[0, 0]], difficulty, seed);
        const v = toTheEnd(sim, () => {
          const s = sim.shootout!.view();
          const side = (seed + s.kick) % 4 < 2 ? -1 : 1;
          return {
            shoot: s.phase === 'aim' && s.t > 0.5,
            ax: side * 2.9,
            ay: (seed * 7 + s.kick) % 3 ? 0.4 : 1.9,
            dive: s.phase === 'runup' && s.t > 1 ? s.tell.col + 1 + (s.kick % 3 ? 0 : 3) : -1,
          };
        });
        if (v.winner === 0) won++;
      }
      return won / n;
    };
    const [easy, normal, hard] = [0, 1, 2].map(rate);
    expect(easy).toBeGreaterThan(normal - 0.03);
    expect(normal).toBeGreaterThan(hard);
    expect(hard).toBeGreaterThan(0.15);
    expect(easy).toBeLessThan(0.97);
  }, 30_000);
});

describe('penalties over Wi-Fi', () => {
  it('both phones see the same shootout, each taking their own', async () => {
    const flush = () => new Promise((r) => setTimeout(r, 0));
    const net = loopbackBackend();
    const host = new LanHost(net.host(), 'Atta');
    await host.open();
    const guest = new LanClient(net.client(), 'Sam');
    const games = await new Promise<{ id: string; name: string; address: string }[]>((res) => {
      void net.client().discover((g) => res(g));
    });
    await guest.join(games[0]);
    await flush();
    await flush();
    host.start(60);
    await flush();
    const sim = host.sim!;
    sim.state = 'play';
    sim.clock = 0.01;
    let last = guest.update(0, NO_INPUT).view;
    for (let f = 0; f < 60 * 240 && (sim.state as string) !== 'ended'; f++) {
      const s = last?.shootout;
      const mine = (slot: number): Input => ({
        ...NO_INPUT,
        shoot: s?.phase === 'aim' && s.taker === slot && f % 2 === 0,
        ax: slot ? 2.6 : -2.6,
        ay: 0.5,
        dive: s?.phase === 'runup' && s.keeper === slot ? 2 : -1,
      });
      host.update(1 / 60, mine(0));
      last = guest.update(1 / 60, mine(1)).view;
      if (f % 4 === 0) await flush();
    }
    expect(sim.state).toBe('ended');
    // The guest dives right and the host shoots left; the host dives right, where the guest shoots.
    for (let f = 0; f < 20; f++) {
      host.update(1 / 60, NO_INPUT);
      last = guest.update(1 / 60, NO_INPUT).view;
      await flush();
    }
    expect(last!.shootout!.winner).toBe(sim.shootout!.view().winner);
    expect(last!.shootout!.kicks).toEqual(sim.shootout!.view().kicks);
    host.close();
  }, 30_000);
});
