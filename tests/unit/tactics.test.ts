import { describe, expect, it } from 'vitest';
import { shareOut } from '../../src/match/ai/defence';
import { pastLine, runLine } from '../../src/match/line';
import { passTargetFor, throughBallFor } from '../../src/match/passing';
import { MatchSim } from '../../src/match/sim';
import { identityOf } from '../../src/match/tacticNames';
import {
  ATTACK_IDS,
  attackShape,
  type AttackPlan,
  DEFAULT_TACTICS,
  DEFENCE_IDS,
  type DefencePlan,
  type Extra,
  EXTRA_IDS,
  parseTactics,
  TACTIC_IDS,
  toggleExtra,
} from '../../src/match/tactics';
import { HALF_L, HALF_W, type MatchEvent, NO_INPUT, PLAYERS_PER_TEAM } from '../../src/match/types';
import { decodeSnapshot, encodeSnapshot, viewFromSim } from '../../src/match/view';

const T = PLAYERS_PER_TEAM;

function place(sim: MatchSim, i: number, x: number, y: number) {
  Object.assign(sim.players[i], { x, y, vx: 0, vy: 0 });
}

function giveBall(sim: MatchSim, i: number, protect = 0) {
  sim.state = 'play';
  Object.assign(sim.ball, { owner: i, lastTouch: i, passTarget: -1, x: sim.players[i].x, y: sim.players[i].y });
  sim.players[i].protect = protect;
}

describe('three layers of tactics', () => {
  it('every mix of style, attack and defence is playable and has a name', () => {
    const names = new Set<string>();
    for (const style of TACTIC_IDS)
      for (const attack of ATTACK_IDS)
        for (const defence of DEFENCE_IDS) {
          const sim = new MatchSim({ duration: 20, difficulty: 1, seed: 3 });
          sim.setTactics(0, { style, attack, defence });
          for (let t = 0; t < 420; t++) sim.step();
          for (const p of sim.players) expect(Number.isFinite(p.x + p.y + p.fx + p.fy)).toBe(true);
          expect(sim.tactics[0]).toMatchObject({ style, attack, defence });
          names.add(identityOf(sim.tactics[0]));
        }
    expect(names.size).toBe(ATTACK_IDS.length * DEFENCE_IDS.length);
  }, 30_000);

  it('one layer can be changed without touching the others', () => {
    const sim = new MatchSim({ duration: 60, difficulty: 1, seed: 1 });
    sim.setTactics(0, { style: 'possession', attack: 'wings', defence: 'press' });
    sim.setTactics(0, { defence: 'block' });
    expect(sim.tactics[0]).toEqual({ style: 'possession', attack: 'wings', defence: 'block', extras: [] });
    sim.setTactics(0, { extras: ['line', 'swap'] });
    expect(sim.tactics[0]).toMatchObject({ style: 'possession', attack: 'wings', extras: ['line', 'swap'] });
  });

  it('any number of extras go together, in any mix, and switch off one by one', () => {
    for (let k = 0; k < 64; k += 7) {
      const extras = EXTRA_IDS.filter((_, i) => k & (1 << i));
      const sim = new MatchSim({ duration: 20, difficulty: 2, seed: k });
      sim.setTactics(0, { extras, attack: ATTACK_IDS[k % 6], defence: DEFENCE_IDS[(k >> 2) % 6] });
      for (let t = 0; t < 420; t++) sim.step();
      for (const p of sim.players) expect(Number.isFinite(p.x + p.y + p.fx + p.fy)).toBe(true);
    }
    expect(toggleExtra(['line'], 'break')).toEqual(['break', 'line']);
    expect(toggleExtra(['break', 'line'], 'break')).toEqual(['line']);
    expect(identityOf({ ...DEFAULT_TACTICS, attack: 'wings', extras: ['break', 'line'] })).toBe('Flying Wingers +2');
  });

  it('no plan leaves the style exactly as it is', () => {
    const s = attackShape('direct', 'standard');
    expect(s.jobs[3]!.x).toBe(-18.5);
    expect(s.runners).toBe(2);
    // Both sides mirror each other whatever the plan.
    for (const a of ATTACK_IDS) {
      const { jobs } = attackShape('balanced', a);
      expect(jobs[4]!.x).toBe(-jobs[3]!.x);
      expect(jobs[2]!.x).toBe(-jobs[1]!.x);
    }
  });

  it('unknown values from a save file or the network fall back to the default', () => {
    expect(parseTactics(undefined)).toEqual(DEFAULT_TACTICS);
    // A save from before there were extras; and one with nonsense in it.
    expect(parseTactics({ style: 'direct', attack: 'wings', defence: 'press' }).extras).toEqual([]);
    expect(parseTactics({ extras: 'line' }).extras).toEqual([]);
    expect(parseTactics({ extras: ['sweeper', 'x', 3, 'break', 'break'] }).extras).toEqual(['break', 'sweeper']);
    expect(parseTactics({ style: 'direct', attack: 'hack', defence: 7 })).toEqual({ ...DEFAULT_TACTICS, style: 'direct' });
  });

  it('tactics and what players are up to survive the trip to another phone', () => {
    const sim = new MatchSim({ duration: 60, difficulty: 1, seed: 1 });
    sim.addHuman(11, 1, 'last slot');
    sim.setTactics(0, { style: 'direct', attack: 'target', defence: 'lanes', extras: ['break', 'swarm', 'sweeper'] });
    sim.setTactics(1, { style: 'possession', attack: 'switch', defence: 'trap', extras: [...EXTRA_IDS] });
    const v = viewFromSim(sim);
    Object.assign(v.players[2], { calling: true, running: true, lunging: false, down: true });
    Object.assign(v.players[4], { sprinting: true, lunging: true, sliding: true });
    const events: MatchEvent[] = [
      { type: 'call', by: 5, kind: 'onetwo' },
      { type: 'lunge', by: 9 },
    ];
    const back = decodeSnapshot(encodeSnapshot(v, events));
    expect(back.view.tactics).toEqual(v.tactics);
    back.view.players.forEach((p, i) => {
      const { calling, running, lunging, sliding, down, sprinting, human } = v.players[i];
      expect(p).toMatchObject({ calling, running, lunging, sliding, down, sprinting, human });
    });
    expect(back.events).toEqual(events);
  });
});

/** I stand on the ball at (x, y) as `me`; my team settles into its attacking shape. */
function attackWith(
  attack: AttackPlan,
  me = 6,
  x = 0,
  y = -2,
  ticks = 220,
  extras: Extra[] = [],
  each: (sim: MatchSim) => void = () => {},
) {
  const sim = new MatchSim({ duration: 60, difficulty: 1, seed: 21 });
  sim.addHuman(0, 0, 'you');
  sim.setTactics(0, { ...DEFAULT_TACTICS, attack, extras });
  sim.setTactics(1, DEFAULT_TACTICS);
  place(sim, me, x, y);
  giveBall(sim, me, 99);
  sim.assignControl(true);
  const runs = new Set<string>();
  for (let t = 0; t < ticks; t++) {
    sim.step(new Map([[0, NO_INPUT]]));
    sim.brain.slice(0, T).forEach((b, r) => b.run > 0 && runs.add(`${b.kind}:${r}`));
    each(sim);
  }
  expect(sim.ball.owner).toBe(me);
  return { sim, runs };
}

describe('attack plans', () => {
  it('Wing Play: the wingers stand wider than in any other plan', () => {
    const width = (a: AttackPlan) => {
      const { sim } = attackWith(a);
      return sim.players[4].x - sim.players[3].x;
    };
    const wings = width('wings');
    expect(wings).toBeGreaterThan(30);
    for (const a of ['standard', 'onetwo', 'fluid'] as const) expect(wings).toBeGreaterThan(width(a));
  });

  it('Wing Play: a defender overlaps the winger on the ball', () => {
    const { runs } = attackWith('wings', 3, -13, 2, 300);
    expect([...runs]).toContain('overlap:1');
  });

  it('Give & Go: the passer sprints on past his man for the return', () => {
    const sim = new MatchSim({ duration: 60, difficulty: 1, seed: 4 });
    sim.addHuman(0, 0, 'you');
    sim.setTactics(0, { ...DEFAULT_TACTICS, attack: 'onetwo' });
    place(sim, 6, 0, -6);
    place(sim, 3, -8, -3);
    for (let i = T + 1; i < 2 * T; i++) place(sim, i, 14, 12 + (i - T));
    giveBall(sim, 6, 9);
    sim.assignControl(true);
    sim.pass(6, 0, 0, 3);
    let ran = false;
    const from = sim.players[6].y;
    for (let t = 0; t < 90; t++) {
      sim.step(new Map([[0, NO_INPUT]]));
      ran ||= sim.brain[6].run > 0 && sim.brain[6].kind === 'onetwo';
    }
    expect(ran).toBe(true);
    expect(sim.players[6].y).toBeGreaterThan(from + 5);
  });

  it('False Nine: the 7 plays deeper and the wingers are the ones who go beyond him', () => {
    const { sim: std } = attackWith('standard');
    const { sim, runs } = attackWith('fluid', 6, 0, -2, 420);
    expect(sim.players[5].y).toBeLessThan(std.players[5].y);
    expect([...runs].some((r) => /^(behind|third):[346]$/.test(r))).toBe(true);
  });

  it('Switch Play: everyone comes over to the ball, and the far winger is left alone out wide', () => {
    /** With the ball on the left: how far across from it the others are, and how wide and how free the 6 is on the right. */
    const seen = (a: AttackPlan) => {
      const r = { crowd: 0, wide: 0, free: 0, n: 0 };
      attackWith(a, 3, -14, 0, 400, [], (sim) => {
        if (r.n++ < 200) return;
        for (const k of [1, 2, 5, 6]) r.crowd += Math.abs(sim.players[k].x + 14);
        const far = sim.players[4];
        r.wide += far.x;
        r.free += Math.min(...sim.players.slice(T + 1).map((e) => Math.hypot(e.x - far.x, e.y - far.y)));
      });
      return r;
    };
    const [std, sw] = [seen('standard'), seen('switch')];
    expect(sw.crowd).toBeLessThan(std.crowd * 0.85);
    expect(sw.wide).toBeGreaterThan(std.wide + 400);
    expect(sw.wide / 200).toBeGreaterThan(17);
  });

  it('Target Man: with the ball at the feet of the 7, more of the others burst past him', () => {
    const past = (a: AttackPlan) => {
      let n = 0;
      attackWith(a, 5, 2, 8, 420, [], (sim) => {
        for (const r of [3, 4, 6]) if (sim.brain[r].run > 0 && sim.brain[r].ry > sim.players[5].y + 3) n++;
      });
      return n;
    };
    expect(past('target')).toBeGreaterThan(past('standard') * 1.4 + 20);
  });

  it('Target Man: he can take a long ball down and shield it', () => {
    const guard = (attack: AttackPlan) => {
      const sim = new MatchSim({ duration: 60, difficulty: 1, seed: 4 });
      sim.addHuman(0, 0, 'you');
      sim.setTactics(0, { ...DEFAULT_TACTICS, attack });
      for (let i = T + 1; i < 2 * T; i++) place(sim, i, -20 + (i - T) * 2, -20);
      place(sim, 6, 0, -8);
      place(sim, 5, 0, 14);
      giveBall(sim, 6, 9);
      sim.assignControl(true);
      sim.pass(6, 0, 0, 5, true);
      for (let t = 0; t < 200 && sim.ball.owner !== 5; t++) sim.step(new Map([[0, NO_INPUT]]));
      expect(sim.ball.owner).toBe(5);
      return sim.players[5].protect;
    };
    expect(guard('target')).toBeGreaterThan(guard('standard') + 0.4);
  });

  it('under pressure there is always help close by', () => {
    const sim = new MatchSim({ duration: 60, difficulty: 1, seed: 8 });
    sim.addHuman(0, 0, 'you');
    place(sim, 6, 0, -4);
    giveBall(sim, 6, 99);
    sim.assignControl(true);
    for (let t = 0; t < 200; t++) {
      place(sim, T + 6, 0, -1.4);
      sim.step(new Map([[0, NO_INPUT]]));
    }
    const me = sim.players[6];
    const near = [1, 2, 3, 4, 5].filter((r) => Math.hypot(sim.players[r].x - me.x, sim.players[r].y - me.y) < 13);
    expect(near.length).toBeGreaterThanOrEqual(2);
  });
});

/** They (a human standing still) have the ball at (x, y); my computer team defends. */
function defendWith(defence: DefencePlan, x = 0, y = 4, ticks = 200, each: (sim: MatchSim) => void = () => {}, extras: Extra[] = []) {
  const sim = new MatchSim({ duration: 60, difficulty: 1, seed: 13 });
  sim.addHuman(1, 1, 'them');
  sim.setTactics(0, { ...DEFAULT_TACTICS, defence, extras });
  const carrier = T + 6;
  place(sim, carrier, x, y);
  giveBall(sim, carrier, 99);
  sim.assignControl(true);
  for (let t = 0; t < ticks; t++) {
    each(sim);
    sim.step(new Map([[1, NO_INPUT]]));
  }
  expect(sim.ball.owner).toBe(carrier);
  const c = sim.players[carrier];
  const mine = sim.players.slice(1, T);
  return { sim, near: mine.map((p) => Math.hypot(p.x - c.x, p.y - c.y)).sort((a, b) => a - b), mine };
}

describe('defence plans', () => {
  it('High Press hunts in a pack; Low Block leaves the ball alone out there', () => {
    const press = defendWith('press', 0, 12);
    const block = defendWith('block', 0, 12);
    expect(press.near[1]).toBeLessThan(5);
    expect(block.near[0]).toBeGreaterThan(4);
  });

  it('Low Block sits deepest and narrowest, High Press plays furthest up the pitch', () => {
    // Averaged over a few matches and a few seconds: lines breathe.
    const block = (d: DefencePlan) => {
      const sum = { back: 0, width: 0, team: 0, n: 0 };
      for (let seed = 0; seed < 6; seed++) {
        const sim = new MatchSim({ duration: 60, difficulty: 1, seed });
        sim.addHuman(1, 1, 'them');
        sim.setTactics(0, { ...DEFAULT_TACTICS, defence: d });
        place(sim, T + 6, ((seed % 3) - 1) * 8, 6);
        giveBall(sim, T + 6, 99);
        sim.assignControl(true);
        for (let t = 0; t < 360; t++) {
          sim.step(new Map([[1, NO_INPUT]]));
          if (t < 150) continue;
          const mine = sim.players.slice(1, T);
          sum.back += (mine[0].y + mine[1].y) / 2;
          sum.width += Math.max(...mine.map((p) => p.x)) - Math.min(...mine.map((p) => p.x));
          sum.team += mine.reduce((s, p) => s + p.y, 0) / mine.length;
          sum.n++;
        }
      }
      return { back: sum.back / sum.n, width: sum.width / sum.n, team: sum.team / sum.n };
    };
    const std = block('standard');
    const low = block('block');
    const high = block('press');
    expect(low.back).toBeLessThan(std.back - 3);
    expect(low.width).toBeLessThan(std.width - 2);
    expect(high.team).toBeGreaterThan(std.team + 0.5);
    expect(low.team).toBeLessThan(std.team - 3);
  });

  it('Man to Man: everyone has his own man and stays with him', () => {
    const { sim } = defendWith('man', 0, 4, 240);
    const marks = [1, 2, 3, 4, 5, 6].map((r) => sim.brain[r].mark);
    expect(new Set(marks).size).toBe(6);
    for (const r of [1, 2, 3, 4, 5, 6]) {
      const m = sim.players[marks[r - 1]];
      expect(Math.hypot(m.x - sim.players[r].x, m.y - sim.players[r].y)).toBeLessThan(6);
    }
  });

  it('Wing Trap: he is left alone in the middle, but two are on him out by the line, from the inside', () => {
    expect(defendWith('trap', 0, 10).near[0]).toBeGreaterThan(3.5);
    const { near, mine } = defendWith('trap', 19, 10, 300);
    expect(near[1]).toBeLessThan(5.5);
    expect(defendWith('standard', 19, 10, 300).near[1]).toBeGreaterThan(near[1]);
    expect(mine.filter((p) => p.x > 19).length).toBeLessThanOrEqual(1);
  });

  it('Cut Lanes: more bodies in the way of his passes than man for man', () => {
    /** Passes from him to a teammate that somebody stands in the way of, over a few seconds. */
    const shut = (d: DefencePlan) => {
      let n = 0;
      for (const [x, y] of [
        [0, 6],
        [9, 3],
        [-9, 9],
      ])
        defendWith(d, x, y, 420, (sim) => {
          if (sim.tick < 180) return;
          const c = sim.players[T + 6];
          for (let k = T + 1; k < T + 6; k++) {
            const q = sim.players[k];
            const [dx, dy] = [q.x - c.x, q.y - c.y];
            const blocked = sim.players.slice(1, T).some((m) => {
              const t = ((m.x - c.x) * dx + (m.y - c.y) * dy) / (dx * dx + dy * dy);
              return t > 0.1 && t < 0.95 && Math.hypot(c.x + dx * t - m.x, c.y + dy * t - m.y) < 1.8;
            });
            if (blocked) n++;
          }
        });
      return n;
    };
    expect(shut('lanes')).toBeGreaterThan(shut('man') * 1.15);
    expect(shut('lanes')).toBeGreaterThan(shut('standard') * 1.05);
  });

  it('nobody presses without a last man: a striker left up the pitch is marked', () => {
    const { sim } = defendWith('press', 0, 10, 240, (s) => place(s, T + 5, 2, -8));
    const st = sim.players[T + 5];
    // Usually 2 or 3, but the 4 may be the one who has dropped in behind him.
    const marked = [1, 2, 6].some((r) => sim.players[r].y < st.y + 1 && Math.abs(sim.players[r].x - st.x) < 12);
    expect(marked).toBe(true);
  });

  it('shares out the marking for the least running', () => {
    // Greedy would send the first defender to his nearest man and leave the second a long way to go.
    expect(
      shareOut(
        [
          [1, 2],
          [2, 9],
        ],
        50,
      ),
    ).toEqual([1, 0]);
    // Nobody in reach: better free than chasing.
    expect(shareOut([[Infinity, Infinity]], 5)).toEqual([-1]);
  });
});

describe('extras', () => {
  it('Flying Backs: 2 and 3 go forward with the ball, the 4 stays behind it', () => {
    const at = (extras: Extra[]) => {
      let backs = 0;
      let mid = 0;
      attackWith('standard', 3, -14, 4, 400, extras, (sim) => {
        backs += (sim.players[1].y + sim.players[2].y) / 2 / 400;
        mid += sim.players[6].y / 400;
      });
      return { backs, mid };
    };
    const [without, fly] = [at([]), at(['backs'])];
    expect(fly.backs).toBeGreaterThan(without.backs + 2.5);
    expect(fly.mid).toBeLessThan(2.5);
  });

  it('Swap Lanes: the 7 turns up on both wings in turn, and somebody is always up front in the middle', () => {
    const spots = (extras: Extra[]) => {
      let left = 0;
      let right = 0;
      attackWith('standard', 6, 0, -2, 1500, extras, (sim) => {
        const [a, b, c] = [sim.players[3].x, sim.players[4].x, sim.players[5].x];
        if (c < a - 1) left++;
        if (c > b + 1) right++;
      });
      return { left, right };
    };
    expect(spots([]).left + spots([]).right).toBeLessThan(120);
    const swap = spots(['swap']);
    expect(swap.left).toBeGreaterThan(60);
    expect(swap.right).toBeGreaterThan(60);
  });

  /** The ball has just been won (or lost) in midfield: where my team is a moment later. */
  function turnover(mine: boolean, extras: Extra[], ticks: number) {
    const sim = new MatchSim({ duration: 60, difficulty: 1, seed: 31 });
    const s = mine ? 0 : 1;
    sim.addHuman(s, mine ? 0 : 1, 'on it');
    sim.setTactics(0, { ...DEFAULT_TACTICS, extras });
    sim.setTactics(1, DEFAULT_TACTICS);
    const me = 6 + (mine ? 0 : T);
    place(sim, me, 0, 0);
    // The other side had it.
    giveBall(sim, 6 + (mine ? T : 0), 9);
    for (let t = 0; t < 40; t++) sim.step(new Map([[s, NO_INPUT]]));
    place(sim, me, 0, 0);
    // Head up, looking where he is going.
    Object.assign(sim.players[me], { fx: 0, fy: mine ? 1 : -1 });
    giveBall(sim, me, 99);
    sim.assignControl(true);
    for (let t = 0; t < ticks; t++) sim.step(new Map([[s, NO_INPUT]]));
    expect(sim.ball.owner).toBe(me);
    return sim;
  }

  it('Fast Break: three seconds after winning it they are still pouring forward', () => {
    const up = (extras: Extra[]) => {
      let y = 0;
      for (const ticks of [150, 180, 210]) {
        const sim = turnover(true, extras, ticks);
        for (const r of [3, 4, 5]) y += sim.players[r].y;
      }
      return y / 9;
    };
    expect(up(['break'])).toBeGreaterThan(up([]) + 0.8);
  });

  it('Swarm: lose it, and more of them are straight on the man who has it', () => {
    const near = (extras: Extra[]) => {
      const sim = turnover(false, extras, 70);
      const c = sim.players[T + 6];
      const d = sim.players.slice(1, T).map((p) => Math.hypot(p.x - c.x, p.y - c.y));
      return d.sort((a, b) => a - b)[2];
    };
    expect(near(['swarm'])).toBeLessThan(near([]) - 1);
  });

  it('High Line: the back two hold a line several metres further up', () => {
    const back = (extras: Extra[]) => {
      let y = 0;
      defendWith('standard', 0, 14, 400, (sim) => (y += (sim.players[1].y + sim.players[2].y) / 800), extras);
      return y;
    };
    expect(back(['line'])).toBeGreaterThan(back([]) + 3);
  });

  it('Sweeper Keeper: far off his line, first to a ball in behind, and slower to a shot from out there', () => {
    const out = (extras: Extra[]) => defendWith('standard', 0, 20, 200, undefined, extras).sim.players[0].y + HALF_L;
    expect(out([])).toBeLessThan(7);
    expect(out(['sweeper'])).toBeGreaterThan(11);

    /** A ball over the top, their striker 17 m from where it lands. */
    const winner = (extras: Extra[]) => {
      const { sim } = defendWith('standard', 0, 14, 200, undefined, extras);
      for (let r = 1; r < T; r++) place(sim, r, 20, 10 + r);
      place(sim, T + 5, 2, -2);
      sim.players[T + 6].protect = 0;
      sim.ball.owner = -1;
      Object.assign(sim.ball, { x: 0, y: -HALF_L + 20, vx: 0, vy: 0, lastTouch: T + 6 });
      for (let t = 0; t < 240 && sim.ball.owner < 0; t++) sim.step(new Map([[1, NO_INPUT]]));
      return sim.ball.owner;
    };
    expect(winner(['sweeper'])).toBe(0);
    expect(winner([])).not.toBe(0);

    const window = (y: number) => {
      const sim = new MatchSim({ duration: 60, difficulty: 1, seed: 2 });
      for (let r = 1; r < T; r++) place(sim, r, 20, 10 + r);
      place(sim, T + 5, 0, -HALF_L + 24);
      giveBall(sim, T + 5);
      sim.players[T + 5].fy = -1;
      place(sim, 0, 0, y);
      sim.shoot(T + 5, 1, false, 0.7);
      return sim.duel!.window;
    };
    expect(window(-HALF_L + 14)).toBeLessThan(window(-HALF_L + 4));
  });
});

describe('the duel with a defender', () => {
  /** A computer defender goal-side of my man on the ball. */
  function faceUp() {
    const sim = new MatchSim({ duration: 60, difficulty: 1, seed: 2 });
    sim.addHuman(0, 0, 'you');
    for (let r = 1; r < T; r++) place(sim, r, -16 + r * 5, -26);
    for (let r = 1; r < T; r++) place(sim, T + r, -16 + r * 5, 26);
    place(sim, 6, 0, -6);
    place(sim, T + 6, 0, -1);
    giveBall(sim, 6);
    sim.assignControl(true);
    return sim;
  }

  it('he holds me up first, then crouches, then lunges: never a tackle out of nowhere', () => {
    const sim = faceUp();
    let crouched = -1;
    let lost = -1;
    for (let t = 0; t < 300 && lost < 0; t++) {
      sim.step(new Map([[0, NO_INPUT]]));
      if (crouched < 0 && sim.brain.slice(T).some((b) => b.windup > 0)) crouched = t;
      if (sim.ball.owner >= T) lost = t;
    }
    expect(crouched).toBeGreaterThan(20);
    expect(lost).toBeGreaterThanOrEqual(crouched + 8);
  });

  it('flicking the stick back against my run cuts the ball away from him, then not again for a while', () => {
    const sim = faceUp();
    const me = sim.players[6];
    for (let t = 0; t < 18; t++) sim.step(new Map([[0, { ...NO_INPUT, mx: 0.9 }]]));
    expect(me.vx).toBeGreaterThan(5);
    const ev = sim.step(new Map([[0, { ...NO_INPUT, mx: -0.9 }]]));
    expect(ev).toContainEqual({ type: 'call', by: 6, kind: 'cut' });
    expect(me.vx).toBeLessThan(-7);
    expect(me.protect).toBeGreaterThan(0.2);
    for (let t = 0; t < 14; t++) sim.step(new Map([[0, { ...NO_INPUT, mx: -0.9 }]]));
    const again = sim.step(new Map([[0, { ...NO_INPUT, mx: 0.9 }]]));
    expect(again.some((e) => e.type === 'call' && e.kind === 'cut')).toBe(false);
  });
});

describe('playing along the last defender (there is no offside)', () => {
  /** My 6 on the ball at halfway, my 5 up front at `y`; their back line at 15, their keeper at home. */
  function upFront(y: number) {
    const sim = new MatchSim({ duration: 60, difficulty: 1, seed: 3 });
    sim.addHuman(0, 0, 'you');
    for (let r = 1; r < T; r++) place(sim, r, -20 + r * 2, -15);
    for (let r = 1; r < T; r++) place(sim, T + r, 14 + r, 5);
    place(sim, T + 1, -14, 15);
    place(sim, T + 2, 14, 15);
    place(sim, T, 0, HALF_L - 1);
    place(sim, 6, 0, 1);
    place(sim, 5, 2, y);
    giveBall(sim, 6);
    sim.assignControl(true);
    return sim;
  }
  const run = (sim: MatchSim, ticks: number, each: () => void = () => {}) => {
    const ev: MatchEvent[] = [];
    for (let k = 0; k < ticks; k++) {
      each();
      ev.push(...sim.step(new Map([[0, NO_INPUT]])));
    }
    return ev;
  };

  it('the line is the last defender but one, the ball, or halfway', () => {
    const sim = upFront(20);
    expect(runLine(sim.players, 0, sim.ball.y)).toBeCloseTo(15, 5);
    expect(pastLine(sim.players, 5, sim.ball.y)).toBe(true);
    // Level is not past it, nor is anyone behind the ball or in his own half.
    place(sim, 5, 2, 15.2);
    expect(pastLine(sim.players, 5, sim.ball.y)).toBe(false);
    place(sim, 5, 2, 20);
    expect(pastLine(sim.players, 5, 21)).toBe(false);
    for (let r = 1; r < T; r++) place(sim, T + r, 0, -10);
    place(sim, 5, 2, -2);
    expect(pastLine(sim.players, 5, -20)).toBe(false);
  });

  it('a pass to someone past the line is just a pass: play goes on, and he can score', () => {
    const sim = upFront(24);
    sim.pass(6, 0, 0, 5);
    while (sim.ball.owner < 0) {
      const ev = run(sim, 1);
      expect(sim.state).toBe('play');
      expect(ev.some((x) => x.type === 'whistle')).toBe(false);
    }
    expect(sim.ball.owner).toBe(5);
    expect(sim.shoot(5, 1, false, 1)).toBe(true);
    expect(sim.state).toBe('duel');
  });

  it('PASS and THROUGH go where I point, past the line or not', () => {
    const sim = upFront(20);
    place(sim, 4, 12, 9);
    expect(passTargetFor(sim.players, 6, 0.1, 0.9)).toBe(5);
    expect(throughBallFor(sim.players, 6, 0.1, 0.9, () => false).to).toBe(5);
  });

  it('a computer teammate left past the line comes straight back', () => {
    const sim = upFront(22);
    sim.players[6].protect = 99;
    let t = 0;
    while (pastLine(sim.players, 5, sim.ball.y) && t++ < 200) run(sim, 1);
    expect(t).toBeLessThan(110);
  });

  it('a defender goes with a man who stays past the line, but not with one who has only just strayed', () => {
    /** They have the ball; their striker stands behind my back line. */
    const { sim } = defendWith('standard', 0, 6, 200);
    const line = Math.min(sim.players[1].y, sim.players[2].y);
    /** How close anyone comes to him in that time. */
    const closest = (ticks: number) => {
      let near = Infinity;
      for (let t = 0; t < ticks; t++) {
        place(sim, T + 5, 3, line - 6);
        sim.step(new Map([[1, NO_INPUT]]));
        const st = sim.players[T + 5];
        near = Math.min(near, ...[1, 2, 3, 4, 6].map((r) => Math.hypot(sim.players[r].x - st.x, sim.players[r].y - st.y)));
      }
      return near;
    };
    expect(closest(30)).toBeGreaterThan(4);
    expect(closest(150)).toBeLessThan(3);
  });

  it('attackers still time their runs: hardly ever past the line over whole matches, and play never stops for it', () => {
    let past = 0;
    let all = 0;
    const states = new Set<string>();
    for (let seed = 1; seed <= 6; seed++) {
      const sim = new MatchSim({ duration: 120, difficulty: 1, seed });
      while (sim.state !== 'ended') {
        sim.step();
        states.add(sim.state);
        const o = sim.ball.owner;
        if (sim.state !== 'play' || o < 0) continue;
        const base = sim.teamOf(o) * T;
        for (let i = base + 1; i < base + T; i++) {
          if (i === o) continue;
          all++;
          if (pastLine(sim.players, i, sim.ball.y)) past++;
        }
      }
    }
    expect(past / all).toBeLessThan(0.03);
    for (const s of states) expect(['kickoff', 'play', 'duel', 'goal', 'shootout', 'ended', 'freekick', 'penalty']).toContain(s);
  }, 30_000);
});

describe('blocked shots', () => {
  function shooter(power: number, at = HALF_L - 13) {
    const sim = new MatchSim({ duration: 60, difficulty: 1, seed: 6 });
    for (let r = 1; r < T; r++) place(sim, T + r, 18, -20 + r * 2);
    place(sim, 5, 0, at);
    giveBall(sim, 5);
    // Right in the way of the far post.
    const k = 2.5 / (HALF_L - at);
    place(sim, T + 1, 2.45 * k, at + 2.5);
    const ev: MatchEvent[] = [];
    sim.shoot(5, 1, false, power);
    ev.push(...sim.step());
    return { sim, ev };
  }

  it('a defender in the path of the shot stops it, and the ball runs loose', () => {
    const { sim } = shooter(0.7);
    expect(sim.state).toBe('play');
    expect(sim.ball.owner).toBe(-1);
    expect(sim.ball.lastTouch).toBe(T + 1);
  });

  it('the other side of the goal is still open, and nothing stops a fireball', () => {
    expect(shooter(1).sim.state).toBe('duel');
    const sim = shooter(0.7).sim;
    place(sim, 5, 0, HALF_L - 13);
    giveBall(sim, 5);
    expect(sim.blocker(5, -1)).toBe(-1);
  });
});

describe('the match', () => {
  it('flows: most passes find a teammate and a team keeps the ball for a while', () => {
    let done = 0;
    let cut = 0;
    let spells = 0;
    let live = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const sim = new MatchSim({ duration: 90, difficulty: 1, seed });
      let from = -1;
      let last = -1;
      while (sim.state !== 'ended') {
        for (const e of sim.step()) if (e.type === 'pass') from = e.from;
        if (sim.state !== 'play') {
          from = last = -1;
          continue;
        }
        live++;
        const o = sim.ball.owner;
        if (from >= 0 && o >= 0) {
          if (sim.teamOf(o) === sim.teamOf(from)) done++;
          else cut++;
          from = -1;
        }
        const p = sim.possession();
        if (p !== -1 && p !== last) spells++;
        if (p !== -1) last = p;
      }
    }
    expect(done / (done + cut)).toBeGreaterThan(0.7);
    expect(live / 60 / spells).toBeGreaterThan(2);
  }, 30_000);

  it('after a goal the scorer is mobbed by his team in the corner, inside the pitch', () => {
    const sim = new MatchSim({ duration: 60, difficulty: 1, seed: 9 });
    place(sim, 5, 1, HALF_L - 2);
    for (const [r, x] of [
      [3, -8],
      [4, 9],
      [6, 0],
    ])
      place(sim, r, x, 18);
    giveBall(sim, 5);
    sim.shoot(5, 1, false, 0.8);
    let t = 0;
    while (sim.state === 'duel') sim.step();
    expect(sim.state).toBe('goal');
    expect(sim.lastGoal).toEqual({ team: 0, by: 5 });
    while (sim.state === 'goal' && t++ < 190) sim.step();
    const s = sim.players[5];
    expect(Math.abs(s.x)).toBeGreaterThan(10);
    expect(Math.abs(s.x)).toBeLessThan(HALF_W);
    const mob = [1, 2, 3, 4, 6].filter((r) => Math.hypot(sim.players[r].x - s.x, sim.players[r].y - s.y) < 8);
    expect(mob.length).toBeGreaterThanOrEqual(2);
  });

  it('the pass shown on screen is the pass that is played', () => {
    const sim = new MatchSim({ duration: 60, difficulty: 1, seed: 5 });
    for (let t = 0; t < 400; t++) sim.step();
    giveBall(sim, 6);
    for (const [dx, dy, long] of [
      [0, 0, false],
      [0.7, 0.2, false],
      [0, 0.9, true],
      [-1, 0, true],
    ] as const) {
      const shown = passTargetFor(viewFromSim(sim).players, 6, dx, dy, long);
      giveBall(sim, 6);
      sim.pass(6, dx, dy, -1, long);
      expect(sim.ball.passTarget).toBe(shown);
    }
    giveBall(sim, 6);
    const v = viewFromSim(sim).players;
    const shown = throughBallFor(v, 6, 0.5, 0.5, (j) => v[j].running);
    sim.through(6, 0.5, 0.5);
    expect(sim.ball.passTarget).toBe(shown.to);
    expect(sim.passTo).toEqual({ x: shown.x, y: shown.y });
  });
});
