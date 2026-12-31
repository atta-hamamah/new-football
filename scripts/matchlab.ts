// Headless match lab: plays whole 7v7 matches and measures how the football looks.
//   npm run lab                     computer v computer, and a scripted human v computer
//   npm run lab -- tactics [n]      every attack and defence plan against every other (n matches a pair)
// Used to tune the AI: numbers first, then eyes.

import { bestPass } from '../src/match/ai';
import { throughBallFor } from '../src/match/passing';
import { FLAT_OUT, MatchSim } from '../src/match/sim';
import { DEFAULT_TACTICS, type TeamTactics } from '../src/match/tactics';
import { HALF_L, HALF_W, type Input, NO_INPUT, PLAYERS_PER_TEAM, shotArea, type Team } from '../src/match/types';

const N = PLAYERS_PER_TEAM;

export interface Report {
  goals: [number, number];
  shots: [number, number];
  box: number;
  passes: number;
  done: number;
  cut: number;
  tackles: number;
  /** Mean number of teammates the man on the ball can play a clean pass to. */
  options: number;
  /** Mean gap from the man on the ball to the nearest opponent (m). */
  pressure: number;
  /** Share of time the attacking team's players without the ball are standing about (under 1 m/s). */
  idle: number;
  /** Share of off-ball time spent at a sprint. */
  sprint: number;
  /** Mean change of velocity per second for players off the ball (m/s2): lower = smoother. */
  jerk: number;
  /** Mean seconds a team keeps the ball. */
  spell: number;
  /** Closest pair of teammates (mean, m). */
  crowd: number;
  /** Fevers per team, and goals scored during one. */
  fevers: [number, number];
  hot: number;
  /** Sliding tackles, and how many won the ball. */
  slides: number;
  slid: number;
  poss0: number;
  /** Fouls by each team, free kicks shot at goal, and penalties. */
  fouls: [number, number];
  frees: number;
  pens: number;
  /** Hops over a tackle, and opponents tied up in the thread, by each team. */
  hops: [number, number];
  ties: [number, number];
}

/** A plausible thumb: runs at goal, passes under pressure, shoots in range, chases without the ball. */
function thumb(sim: MatchSim, slot: number, mem: { wait: number; hold: number; dive: number }): Input {
  const h = sim.humans.get(slot)!;
  const p = sim.players[h.controlled];
  // Fever as soon as there is an attack to use it on.
  if (sim.state === 'play' && sim.fever.ready(p.team) && sim.ball.owner === h.controlled && sim.tick % 2)
    return { ...NO_INPUT, fever: true };
  const s = p.team === 0 ? 1 : -1;
  if (sim.state === 'duel') {
    // Reads about four shots in ten, guesses the rest.
    const d = sim.duel!;
    const luck = Math.abs(Math.round(d.sx * 977 + d.sy * 131)) % 100;
    const zone = luck < 40 ? d.zone.row * 3 + d.zone.col + 1 : luck % 6;
    return { ...NO_INPUT, dive: d.tick > 10 ? zone : -1 };
  }
  // A free kick: bent round the wall when it is near enough, or played short.
  if (sim.state === 'freekick') {
    if (sim.ball.owner !== h.controlled || !sim.freeKick?.placed) return NO_INPUT;
    const near = HALF_L - p.y * s < 25;
    const t = Math.round(sim.stateT * 60);
    if (!near) return { ...NO_INPUT, pass: t > 60 && t % 20 < 4 };
    const side = sim.tick & 128 ? 1 : -1;
    return t > 50 && t < 80
      ? { ...NO_INPUT, shoot: true, sx: side * 0.12, sy: s, bend: 0.11 * side }
      : { ...NO_INPUT, sx: side * 0.12, sy: s, bend: 0.11 * side };
  }
  if (sim.state === 'kickoff') return { ...NO_INPUT, pass: sim.tick % 20 < 4 };
  if (sim.ball.owner !== h.controlled) {
    if (sim.possession() === p.team) return NO_INPUT;
    // Slides in now and then when he is close, not always wisely.
    const o = sim.ball.owner >= 0 ? sim.players[sim.ball.owner] : null;
    // Without a thought for fouls: a real thumb does not think of them either.
    const long = !!o && sim.tick % 40 < 2 && Math.hypot(o.x - p.x, o.y - p.y) < 4.5;
    return { ...NO_INPUT, pass: true, long };
  }
  let near = 99;
  let ex = 0;
  let ey = 0;
  for (const e of sim.players) {
    if (e.team === p.team) continue;
    const d = Math.hypot(e.x - p.x, e.y - p.y);
    if (d < near) [near, ex, ey] = [d, e.x, e.y];
  }
  const area = shotArea(p.team, p.x, p.y);
  const depth = HALF_L - p.y * s;
  // Holding SHOOT: let go when charged, aiming at a corner.
  if (h.charge >= 0) return { ...NO_INPUT, mx: (sim.tick & 64 ? 1 : -1) * 0.8, my: s * 0.35, shoot: h.charge < (near < 2.6 ? 0.2 : 0.5) };
  if (area !== 'own' && depth < 17 && Math.abs(p.x) < 12) return { ...NO_INPUT, my: s * 0.3, shoot: true };
  mem.wait--;
  // Holding THROUGH: let go. A runner on the shoulder of the last man, and a gap: play him in.
  if (h.aim === 'through') return NO_INPUT;
  if (mem.wait <= 0 && sim.tick % 15 === 0) {
    const t = throughBallFor(sim.players, h.controlled, 0, 0, (j) => sim.isRunning(j));
    if (t.to >= 0 && sim.isRunning(t.to) && t.race > 0.3 && t.lane > 1.4) {
      mem.wait = 30;
      return { ...NO_INPUT, through: true };
    }
  }
  if (h.passHold >= 0) return NO_INPUT_AIM(sim, h.controlled);
  if (mem.wait <= 0 && (near < 3.2 || sim.tick % 90 === 0)) {
    const b = bestPass(sim, h.controlled);
    if (b.j >= 0 && b.score > 0) {
      mem.wait = 20;
      const q = sim.players[b.j];
      const d = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      return { ...NO_INPUT, mx: ((q.x - p.x) / d) * 0.8, my: ((q.y - p.y) / d) * 0.8, pass: true };
    }
  }
  // Run at goal, veering off whoever is nearest.
  let dx = -p.x * 0.05;
  let dy = s;
  if (near < 6) {
    dx += ((p.x - ex) / near) * 1.1;
    dy += ((p.y - ey) / near) * 0.7;
  }
  if (Math.abs(p.x) > HALF_W - 4) dx -= Math.sign(p.x) * 0.8;
  const l = Math.hypot(dx, dy) || 1;
  // Nobody between him and the goal: flat out.
  const clearRun = !sim.players.some((e) => e.team !== p.team && e.role !== 0 && e.y * s > p.y * s + 0.5 && Math.abs(e.x - p.x) < 9);
  const m = near > 7 || clearRun ? 1 : 0.9;
  return { ...NO_INPUT, mx: (dx / l) * m, my: (dy / l) * m };
}

function NO_INPUT_AIM(sim: MatchSim, i: number): Input {
  const b = bestPass(sim, i);
  if (b.j < 0) return NO_INPUT;
  const p = sim.players[i];
  const q = sim.players[b.j];
  const d = Math.hypot(q.x - p.x, q.y - p.y) || 1;
  return { ...NO_INPUT, mx: ((q.x - p.x) / d) * 0.8, my: ((q.y - p.y) / d) * 0.8 };
}

export function play(
  seed: number,
  o: { human?: boolean; two?: boolean; difficulty?: number; plans?: Partial<TeamTactics>[]; pace?: number; plays?: TeamTactics } = {},
): Report {
  const sim = new MatchSim({ duration: 180, difficulty: o.difficulty ?? 1, seed, pace: o.pace, plays: o.plays });
  if (o.human) sim.addHuman(0, 0, 'bot');
  if (o.two) sim.addHuman(1, 1, 'bot too');
  o.plans?.forEach((t, k) => sim.setTactics(k as Team, { ...DEFAULT_TACTICS, ...t }));
  const mem = { wait: 0, hold: 0, dive: -1 };
  const mem2 = { ...mem };
  const r: Report = {
    goals: [0, 0],
    shots: [0, 0],
    box: 0,
    passes: 0,
    done: 0,
    cut: 0,
    tackles: 0,
    options: 0,
    pressure: 0,
    idle: 0,
    sprint: 0,
    jerk: 0,
    spell: 0,
    crowd: 0,
    fevers: [0, 0],
    hot: 0,
    slides: 0,
    slid: 0,
    poss0: 0,
    fouls: [0, 0],
    frees: 0,
    pens: 0,
    hops: [0, 0],
    ties: [0, 0],
  };
  let held = 0;
  let off = 0;
  let all = 0;
  let spells = 0;
  let live = 0;
  let last: Team | -1 = -1;
  let passer = -1;
  const pv = sim.players.map(() => ({ x: 0, y: 0 }));
  for (let g = 0; g < 60 * 600 && sim.state !== 'ended' && sim.state !== 'shootout'; g++) {
    const inputs = o.human
      ? new Map([[0, thumb(sim, 0, mem)], ...(o.two ? [[1, thumb(sim, 1, mem2)] as [number, Input]] : [])])
      : undefined;
    const before = sim.ball.owner;
    const was = sim.state;
    const hot = [sim.fever.on(0), sim.fever.on(1)];
    for (const e of sim.step(inputs)) {
      if (e.type === 'goal') {
        if (hot[e.team]) r.hot++;
      }
      if (e.type === 'fever') r.fevers[e.team]++;
      if (e.type === 'foul') {
        r.fouls[sim.teamOf(e.by)]++;
        if (e.penalty) r.pens++;
      }
      if (e.type === 'shot' && was === 'freekick') r.frees++;
      if (e.type === 'lunge' && sim.slideT[e.by] > 0) r.slides++;
      if (e.type === 'call' && e.kind === 'slide') r.slid++;
      if (e.type === 'call' && e.kind === 'hop') r.hops[sim.teamOf(e.by)]++;
      if (e.type === 'tie') r.ties[sim.teamOf(e.loop[0])] += e.men.length;
      if (e.type === 'shot') {
        r.shots[sim.teamOf(e.by)]++;
        if (e.area !== 'long') r.box++;
        passer = -1;
      }
      if (e.type === 'pass') {
        r.passes++;
        passer = e.from;
      }
      if (e.type === 'steal' && before >= 0) r.tackles++;
    }
    if (sim.state !== 'play') {
      last = -1;
      passer = -1;
      continue;
    }
    live++;
    const ow = sim.ball.owner;
    if (passer >= 0 && ow >= 0) {
      if (sim.teamOf(ow) === sim.teamOf(passer)) r.done++;
      else r.cut++;
      passer = -1;
    }
    const poss = sim.possession();
    if (poss === 0) r.poss0++;
    if (poss !== -1 && poss !== last) {
      spells++;
      last = poss;
    }
    // Movement, sampled every tick.
    sim.players.forEach((p, i) => {
      const dv = Math.hypot(p.vx - pv[i].x, p.vy - pv[i].y);
      pv[i] = { x: p.vx, y: p.vy };
      if (p.role === 0 || i === ow || p.human >= 0) return;
      all++;
      r.jerk += dv * 60;
      const sp = Math.hypot(p.vx, p.vy);
      if (sp > FLAT_OUT) r.sprint++;
      if (p.team === poss) {
        off++;
        if (sp < 1) r.idle++;
      }
    });
    if (ow >= 0 && sim.players[ow].role !== 0 && g % 6 === 0) {
      held++;
      const p = sim.players[ow];
      let near = 99;
      for (const e of sim.players) if (e.team !== p.team) near = Math.min(near, Math.hypot(e.x - p.x, e.y - p.y));
      r.pressure += near;
      let close = 99;
      for (let a = p.team * N + 1; a < (p.team + 1) * N; a++) {
        const q = sim.players[a];
        for (let b = a + 1; b < (p.team + 1) * N; b++) close = Math.min(close, Math.hypot(sim.players[b].x - q.x, sim.players[b].y - q.y));
        if (a === ow) continue;
        const dx = q.x - p.x;
        const dy = q.y - p.y;
        const d = Math.hypot(dx, dy);
        let ok = d > 4 && d < 26;
        for (const e of sim.players) {
          if (e.team === p.team) continue;
          if (Math.hypot(e.x - q.x, e.y - q.y) < 2.2) ok = false;
          const t = ((e.x - p.x) * dx + (e.y - p.y) * dy) / (d * d || 1);
          if (t > 0.1 && t < 1 && Math.hypot(p.x + dx * t - e.x, p.y + dy * t - e.y) < 1.1 + d * 0.05) ok = false;
        }
        if (ok) r.options++;
      }
      r.crowd += close;
    }
  }
  r.goals = [...sim.score];
  r.options /= held || 1;
  r.pressure /= held || 1;
  r.crowd /= held || 1;
  r.idle /= off || 1;
  r.sprint /= all || 1;
  r.jerk /= all || 1;
  r.spell = live / 60 / (spells || 1);
  r.poss0 /= live || 1;
  return r;
}

export function mean(rs: Report[]): Report {
  const out = {} as Record<string, unknown>;
  for (const k of Object.keys(rs[0]) as (keyof Report)[]) {
    const v = rs.map((r) => r[k]);
    out[k] = Array.isArray(v[0])
      ? [0, 1].map((t) => v.reduce((a: number, b) => a + (b as number[])[t], 0) / v.length)
      : v.reduce((a: number, b) => a + (b as number), 0) / v.length;
  }
  return out as unknown as Report;
}

const f = (n: number, d = 1) => n.toFixed(d);

export function line(label: string, r: Report): string {
  return (
    `${label.padEnd(16)} goals ${f(r.goals[0])}-${f(r.goals[1])}  shots ${f(r.shots[0])}-${f(r.shots[1])} (box ${f(r.box)})  ` +
    `passes ${f(r.passes, 0)} done ${f((100 * r.done) / (r.done + r.cut || 1), 0)}% cut ${f(r.cut)}  tackles ${f(r.tackles)} (slides ${f(r.slid)} of ${f(r.slides)})  fever ${f(r.fevers[0])}-${f(r.fevers[1])} (${f(r.hot)} goals)  poss ${f(r.poss0 * 100, 0)}%  fouls ${f(r.fouls[0])}-${f(r.fouls[1])} (free kicks at goal ${f(r.frees)}, penalties ${f(r.pens, 2)})  hops ${f(r.hops[0])}-${f(r.hops[1])}  tied up ${f(r.ties[0])}-${f(r.ties[1])}\n` +
    `${''.padEnd(16)} options ${f(r.options, 2)}  gap ${f(r.pressure)}m  spell ${f(r.spell)}s  idle ${f(r.idle * 100, 0)}%  ` +
    `sprint ${f(r.sprint * 100, 0)}%  accel ${f(r.jerk)}  closest pair ${f(r.crowd)}m`
  );
}
