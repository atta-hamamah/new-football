// What a screen needs to draw a match. Built straight from the simulation (local/host),
// or decoded from network snapshots and interpolated (clients).

import type { Outcome } from '../shootout/resolve';
import { OUTCOMES as KICK_OUTCOMES, PHASES, type ShootoutView } from '../shootout/shootout';
import type { MatchSim } from './sim';
import { type Knot, THREAD_LIFE } from './thread';
import { ATTACK_IDS, DEFAULT_TACTICS, DEFENCE_IDS, EXTRA_IDS, TACTIC_IDS, type TeamTactics } from './tactics';
import { CALL_KINDS, type MatchEvent, type MatchState, PLAYERS_PER_TEAM, type ShotArea, type Team } from './types';

export interface PlayerView {
  x: number;
  y: number;
  fx: number;
  fy: number;
  team: Team;
  role: number;
  /** Human slot controlling this player, -1 = computer. */
  human: number;
  sprinting: boolean;
  /** Computer players: calling for the ball, on a run, going in for a tackle. */
  calling: boolean;
  running: boolean;
  lunging: boolean;
  /** In a sliding tackle, or on the ground after missing with one. */
  sliding: boolean;
  down: boolean;
  /** Hopping over a tackle; tied up in the thread. */
  hopping: boolean;
  tied: boolean;
  /** Shot charge 0..1 while a human holds SHOOT, else -1. */
  charge: number;
}

export interface DuelView {
  team: Team;
  area: ShotArea;
  tx: number;
  ty: number;
  tick: number;
  /** -2 undecided, -1 stayed, 0..5 zone. */
  dive: number;
  keeperHuman: boolean;
  outcome: 'goal' | 'saved' | null;
  power: number;
  ticks: number;
  window: number;
  /** How much the shot bends (0 = straight). */
  bend: number;
  /** Where the shot started (for drawing the ball's path). */
  sx: number;
  sy: number;
}

export interface FeverView {
  meter: number;
  left: number;
}

export interface ViewState {
  tick: number;
  clock: number;
  state: MatchState;
  score: [number, number];
  kickoffTeam: Team;
  ball: { x: number; y: number; z: number; owner: number };
  players: PlayerView[];
  /** The thread between those who have passed to each other, oldest first (see thread.ts); `age` 0..1 of its life. */
  thread: Knot[];
  duel: DuelView | null;
  /** Penalties after a draw (kept when they are over). */
  shootout: ShootoutView | null;
  /** Each team's fever: how full the meter is (0..1), and the seconds left while it lasts. */
  fever: [FeverView, FeverView];
  /** What each team is playing. */
  tactics: [TeamTactics, TeamTactics];
}

export function viewFromSim(sim: MatchSim): ViewState {
  const d = sim.duel;
  return {
    tick: sim.tick,
    clock: sim.clock,
    state: sim.state,
    score: [sim.score[0], sim.score[1]],
    kickoffTeam: sim.kickoffTeam,
    ball: { x: sim.ball.x, y: sim.ball.y, z: sim.ball.z, owner: sim.ball.owner },
    players: sim.players.map((p, i) => ({
      x: p.x,
      y: p.y,
      fx: p.fx,
      fy: p.fy,
      team: p.team,
      role: p.role,
      human: p.human,
      sprinting: p.sprinting,
      calling: p.human < 0 && sim.brain[i].call > 0,
      running: sim.isRunning(i),
      lunging: p.human < 0 && (sim.brain[i].windup > 0 || sim.brain[i].lunge > 0),
      sliding: sim.slideT[i] > 0,
      down: sim.down[i] > 0 && sim.ball.owner !== i,
      hopping: sim.hopT[i] > 0,
      tied: sim.tied[i] > 0,
      charge: sim.chargeOf(i),
    })),
    // One man alone is not a thread yet.
    thread: sim.thread.knots.length > 1 ? sim.thread.knots.map((k) => ({ i: k.i, age: k.age / THREAD_LIFE })) : [],
    duel:
      d && (sim.state === 'duel' || sim.state === 'goal')
        ? {
            team: d.team,
            area: d.area,
            tx: d.tx,
            ty: d.ty,
            tick: d.tick,
            dive: d.dive === undefined ? -2 : d.dive === null ? -1 : d.dive.row * 3 + d.dive.col + 1,
            keeperHuman: d.keeperHuman,
            outcome: d.outcome,
            power: d.power,
            ticks: d.ticks,
            window: d.window,
            sx: d.sx,
            sy: d.sy,
            bend: d.bend,
          }
        : null,
    shootout: sim.shootout?.view() ?? null,
    fever: [
      { meter: sim.fever.meter[0], left: sim.fever.left[0] },
      { meter: sim.fever.meter[1], left: sim.fever.left[1] },
    ],
    tactics: [{ ...sim.tactics[0] }, { ...sim.tactics[1] }],
  };
}

// --- binary snapshot encoding -----------------------------------------------------------------

const STATES: MatchState[] = ['kickoff', 'play', 'duel', 'goal', 'ended', 'shootout', 'freekick', 'penalty'];
const AREAS: ShotArea[] = ['own', 'long', 'danger', 'impossible'];
const OUTCOMES = [null, 'goal', 'saved'] as const;
const HEADER = 32;
const PER_PLAYER = 7;
/** Bits for what a player is doing; which human he is comes above them. */
const FLAGS = 256;

const EVENT_TYPES: MatchEvent['type'][] = [
  'kick',
  'pass',
  'steal',
  'shot',
  'goal',
  'save',
  'whistle',
  'bounce',
  'lunge',
  'call',
  'fever',
  'foul',
  'tie',
];

function encodeEvent(e: MatchEvent): [number, number, number] {
  const t = EVENT_TYPES.indexOf(e.type);
  switch (e.type) {
    case 'kick':
      return [t, e.power, 0];
    case 'pass':
      return [t, e.from, e.to];
    case 'steal':
    case 'save':
    case 'lunge':
      return [t, e.by, 0];
    case 'fever':
      return [t, e.team, 0];
    case 'call':
      return [t, e.by, CALL_KINDS.indexOf(e.kind)];
    case 'foul':
      return [t, e.by, e.on + (e.penalty ? 100 : 0)];
    case 'tie':
      // The loop as digits, 1 to 7 for each role; and a bit for everybody caught in it, below the team.
      return [
        t,
        e.loop.reduce((n, i) => n * 8 + (i % PLAYERS_PER_TEAM) + 1, 0),
        e.men.reduce((n, i) => n | (1 << i), e.loop[0] >= PLAYERS_PER_TEAM ? 1 << 14 : 0),
      ];
    case 'shot':
      return [t, e.by, AREAS.indexOf(e.area)];
    case 'goal':
      return [t, e.team, e.by];
    case 'whistle':
      return [t, e.long ? 1 : 0, 0];
    default:
      return [t, 0, 0];
  }
}

function decodeEvent(t: number, a: number, b: number, v: ViewState): MatchEvent {
  switch (EVENT_TYPES[t]) {
    case 'kick':
      return { type: 'kick', x: v.ball.x, y: v.ball.y, power: a };
    case 'pass':
      return { type: 'pass', from: a, to: b };
    case 'steal':
      return { type: 'steal', by: a };
    case 'save':
      return { type: 'save', by: a };
    case 'lunge':
      return { type: 'lunge', by: a };
    case 'fever':
      return { type: 'fever', team: a as Team };
    case 'call':
      return { type: 'call', by: a, kind: CALL_KINDS[b] ?? 'tackle' };
    case 'foul':
      return { type: 'foul', by: a, on: b % 100, penalty: b >= 100 };
    case 'tie': {
      const loop: number[] = [];
      for (let n = a; n > 0; n = Math.floor(n / 8)) loop.unshift((n % 8) - 1 + (b & (1 << 14) ? PLAYERS_PER_TEAM : 0));
      return { type: 'tie', loop, men: v.players.map((_, i) => i).filter((i) => b & (1 << i)) };
    }
    case 'shot':
      return { type: 'shot', by: a, area: AREAS[b] };
    case 'goal':
      return { type: 'goal', team: a as Team, by: b };
    case 'whistle':
      return { type: 'whistle', long: a === 1 };
    default:
      return { type: 'bounce' };
  }
}

/** A team's tactics in one small number: a decimal digit for each of the three layers, and a bit for each extra above them. */
function packTactics(t: TeamTactics): number {
  const extras = EXTRA_IDS.reduce((n, e, k) => n + (t.extras.includes(e) ? 1 << k : 0), 0);
  return extras * 1000 + TACTIC_IDS.indexOf(t.style) * 100 + ATTACK_IDS.indexOf(t.attack) * 10 + DEFENCE_IDS.indexOf(t.defence);
}

function unpackTactics(n: number): TeamTactics {
  return {
    style: TACTIC_IDS[Math.floor(n / 100) % 10] ?? DEFAULT_TACTICS.style,
    attack: ATTACK_IDS[Math.floor(n / 10) % 10] ?? DEFAULT_TACTICS.attack,
    defence: DEFENCE_IDS[n % 10] ?? DEFAULT_TACTICS.defence,
    extras: EXTRA_IDS.filter((_, k) => Math.floor(n / 1000) & (1 << k)),
  };
}

/** The shootout as numbers: nothing at all while there is none. */
function encodeShootout(s: ShootoutView | null): number[] {
  if (!s) return [];
  const at = (p: { x: number; y: number } | null) => (p ? [1, p.x, p.y] : [0, 0, 0]);
  return [
    PHASES.indexOf(s.phase),
    s.kick,
    s.t,
    s.dur,
    s.team,
    s.taker,
    s.keeper,
    s.tell.col,
    s.tell.strength,
    ...at(s.shot),
    ...at(s.dive),
    s.outcome ? KICK_OUTCOMES.indexOf(s.outcome) : -1,
    s.first,
    s.winner,
    s.single ? 1 : 0,
    // Kicks alternate from the first team on: only whether each went in.
    ...s.kicks.map((k) => (k.scored ? 1 : 0)),
  ];
}
const SHOOTOUT_HEAD = 19;

function decodeShootout(f: Float32Array): ShootoutView | null {
  if (f.length < SHOOTOUT_HEAD) return null;
  const at = (o: number) => (f[o] ? { x: f[o + 1], y: f[o + 2] } : null);
  const first = f[16] as Team;
  return {
    phase: PHASES[f[0]],
    kick: f[1],
    t: f[2],
    dur: f[3],
    team: f[4] as Team,
    taker: f[5],
    keeper: f[6],
    tell: { col: f[7] as -1 | 0 | 1, strength: f[8] },
    shot: at(9),
    dive: at(12),
    outcome: (KICK_OUTCOMES[f[15]] as Outcome | undefined) ?? null,
    first,
    winner: f[17] as Team | -1,
    single: f[18] === 1,
    kicks: Array.from(f.subarray(SHOOTOUT_HEAD), (k, i) => ({ team: (i % 2 ? 1 - first : first) as Team, scored: k === 1 })),
  };
}

export function encodeSnapshot(v: ViewState, events: readonly MatchEvent[]): Float32Array {
  const n = v.players.length;
  const pens = encodeShootout(v.shootout);
  const out = new Float32Array(HEADER + n * PER_PLAYER + 1 + v.thread.length + 1 + events.length * 3 + pens.length);
  const d = v.duel;
  out.set([
    v.tick,
    v.clock,
    STATES.indexOf(v.state),
    v.score[0],
    v.score[1],
    v.kickoffTeam,
    v.ball.x,
    v.ball.y,
    v.ball.z,
    v.ball.owner,
    d ? 1 : 0,
    d?.team ?? 0,
    d ? AREAS.indexOf(d.area) : 0,
    d?.tx ?? 0,
    d?.ty ?? 0,
    d?.tick ?? 0,
    d?.dive ?? -2,
    d ? (d.keeperHuman ? 1 : 0) : 0,
    d ? OUTCOMES.indexOf(d.outcome) : 0,
    n,
    d?.power ?? 0,
    d?.ticks ?? 0,
    d?.window ?? 0,
    d?.sx ?? 0,
    d?.sy ?? 0,
    packTactics(v.tactics[0]),
    packTactics(v.tactics[1]),
    v.fever[0].meter,
    v.fever[0].left,
    v.fever[1].meter,
    v.fever[1].left,
    d?.bend ?? 0,
  ]);
  let o = HEADER;
  for (const p of v.players) {
    const flags =
      (p.sprinting ? 1 : 0) |
      (p.calling ? 2 : 0) |
      (p.running ? 4 : 0) |
      (p.lunging ? 8 : 0) |
      (p.sliding ? 16 : 0) |
      (p.down ? 32 : 0) |
      (p.hopping ? 64 : 0) |
      (p.tied ? 128 : 0);
    out.set([p.x, p.y, p.fx, p.fy, p.team * 8 + p.role, (p.human + 1) * FLAGS + flags, p.charge], o);
    o += PER_PLAYER;
  }
  // Who, and how old in what is left of the number.
  out[o++] = v.thread.length;
  for (const k of v.thread) out[o++] = k.i + Math.min(0.999, k.age);
  out[o++] = events.length;
  for (const e of events) {
    out.set(encodeEvent(e), o);
    o += 3;
  }
  out.set(pens, o);
  return out;
}

export function decodeSnapshot(f: Float32Array): { view: ViewState; events: MatchEvent[] } {
  const n = f[19];
  const hasDuel = f[10] === 1;
  const view: ViewState = {
    tick: f[0],
    clock: f[1],
    state: STATES[f[2]],
    score: [f[3], f[4]],
    kickoffTeam: f[5] as Team,
    ball: { x: f[6], y: f[7], z: f[8], owner: f[9] },
    duel: hasDuel
      ? {
          team: f[11] as Team,
          area: AREAS[f[12]],
          tx: f[13],
          ty: f[14],
          tick: f[15],
          dive: f[16],
          keeperHuman: f[17] === 1,
          outcome: OUTCOMES[f[18]],
          power: f[20],
          ticks: f[21],
          window: f[22],
          sx: f[23],
          sy: f[24],
          bend: f[31],
        }
      : null,
    players: [],
    thread: [],
    shootout: null,
    tactics: [unpackTactics(f[25]), unpackTactics(f[26])],
    fever: [
      { meter: f[27], left: f[28] },
      { meter: f[29], left: f[30] },
    ],
  };
  let o = HEADER;
  for (let i = 0; i < n; i++) {
    const tr = f[o + 4];
    const hs = f[o + 5];
    view.players.push({
      x: f[o],
      y: f[o + 1],
      fx: f[o + 2],
      fy: f[o + 3],
      team: Math.floor(tr / 8) as Team,
      role: tr % 8,
      human: Math.floor(hs / FLAGS) - 1,
      sprinting: (hs & 1) !== 0,
      calling: (hs & 2) !== 0,
      running: (hs & 4) !== 0,
      lunging: (hs & 8) !== 0,
      sliding: (hs & 16) !== 0,
      down: (hs & 32) !== 0,
      hopping: (hs & 64) !== 0,
      tied: (hs & 128) !== 0,
      charge: f[o + 6],
    });
    o += PER_PLAYER;
  }
  const nk = f[o++];
  for (let k = 0; k < nk; k++, o++) view.thread.push({ i: Math.floor(f[o]), age: f[o] % 1 });
  const ne = f[o++];
  const events: MatchEvent[] = [];
  for (let i = 0; i < ne; i++, o += 3) events.push(decodeEvent(f[o], f[o + 1], f[o + 2], view));
  view.shootout = decodeShootout(f.subarray(o));
  return { view, events };
}

/** Two snapshots that show one movement, not a jump to somewhere else (kick-offs)? */
const flows = (a: ViewState, b: ViewState) =>
  a.players.length === b.players.length && Math.hypot(a.ball.x - b.ball.x, a.ball.y - b.ball.y) <= 8;

/** The moment `k` (0..1) of the way from one snapshot to the next: everything that moves is in between, the rest is from the newer one. */
export function interpolate(a: ViewState, b: ViewState, k: number): ViewState {
  if (!flows(a, b)) return b;
  const lerp = (x: number, y: number) => x + (y - x) * k;
  const [da, db, sa, sb] = [a.duel, b.duel, a.shootout, b.shootout];
  return {
    ...b,
    clock: lerp(a.clock, b.clock),
    ball: { ...b.ball, x: lerp(a.ball.x, b.ball.x), y: lerp(a.ball.y, b.ball.y), z: lerp(a.ball.z, b.ball.z) },
    players: b.players.map((p, i) => {
      const o = a.players[i];
      const [fx, fy] = [lerp(o.fx, p.fx), lerp(o.fy, p.fy)];
      const l = Math.hypot(fx, fy);
      // Somebody turning right round has no in-between.
      const face = l > 0.2 ? { fx: fx / l, fy: fy / l } : {};
      const charge = o.charge >= 0 && p.charge > o.charge ? lerp(o.charge, p.charge) : p.charge;
      return { ...p, ...face, charge, x: lerp(o.x, p.x), y: lerp(o.y, p.y) };
    }),
    // Shots and penalties are drawn from how far along they are.
    duel: da && db && db.tick >= da.tick ? { ...db, tick: lerp(da.tick, db.tick) } : db,
    shootout: sa && sb && sa.kick === sb.kick && sa.phase === sb.phase ? { ...sb, t: lerp(sa.t, sb.t) } : sb,
  };
}

/** The next snapshot is late: everybody and the ball run on the way they were going, `k` > 1 as in interpolate. */
export function ahead(a: ViewState, b: ViewState, k: number): ViewState {
  if (!flows(a, b) || a.state !== b.state || (b.state !== 'play' && b.state !== 'duel')) return b;
  const on = (x: number, y: number) => x + (y - x) * k;
  return {
    ...b,
    ball: { ...b.ball, x: on(a.ball.x, b.ball.x), y: on(a.ball.y, b.ball.y), z: Math.max(0, on(a.ball.z, b.ball.z)) },
    players: b.players.map((p, i) => ({ ...p, x: on(a.players[i].x, p.x), y: on(a.players[i].y, p.y) })),
    duel: a.duel && b.duel && b.duel.tick >= a.duel.tick ? { ...b.duel, tick: on(a.duel.tick, b.duel.tick) } : b.duel,
  };
}
