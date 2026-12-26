// The authoritative 7v7 match simulation. Runs on the host (or locally vs the computer).
// Fixed 60 Hz tick. Clients never run this: they only send inputs and draw snapshots.

import { Rng } from '../core/rng';
import { type Zone, ZONES } from '../duel/goal';
import { Shootout } from '../shootout/shootout';
import { type AiMove, aiThink, type Brain, newBrain, newPlan, onPass, type RunKind, type TeamPlan } from './ai';
import { Fever, FEVER_SPEED } from './fever';
import { pastLine, runLine } from './line';
import { passTargetFor, throughBallFor } from './passing';
import { ATTACK_IDS, DEFAULT_TACTICS, DEFENCE_IDS, type TeamTactics } from './tactics';
import {
  attackGoalY,
  type Ball,
  type CallKind,
  DISC_R,
  DT,
  type Duel,
  GOAL_HALF,
  HALF_L,
  HALF_W,
  type Input,
  type MatchEvent,
  type MatchState,
  NO_INPUT,
  type Player,
  PLAYER_R,
  PLAYERS_PER_TEAM,
  shotArea,
  type ShotArea,
  SPRINT_AT,
  type Team,
  CHARGE_TIME,
  chargeToPower,
  FIREBALL,
} from './types';

export const WALK = 7.4;
export const SPRINT = 11.1;
/** A sprint with the ball is this much slower: a defender without it can catch the carrier. */
export const DRIBBLE_MULT = 0.87;
/** Top speed of your player when not sprinting (the computer moves at WALK)... */
export const JOG = 9.2;
/** ...and with the ball: slower, but still under a sprint with it. */
export const DRIBBLE_JOG = 7.8;
/** How fast (rad/s) a sprint can turn: wider than walking, which turns at once. Wider still with the ball. */
const SPRINT_TURN = 4.5;
const SPRINT_TURN_BALL = 3;
const PICKUP = 1.15;
/** ...and for the other team to cut out a pass at full speed: it has to be hit almost at them, not just near them. */
const CUT_OUT = 0.85;
/** Touching the ball carrier takes the ball: as soon as the drawn discs meet, so what you see is what counts. */
const TACKLE = DISC_R * 2 + 0.1;
/** Whoever wins the ball (a tackle or picking it up) can't be tackled for this long (seconds): time to get away. */
const STEAL_GUARD = 0.5;
/**
 * The loser can't touch the ball (tackle or pick it up) for this long, and can't tackle at all until
 * they have stepped off the winner: otherwise the two stay touching and the ball flips straight back.
 */
const RETACKLE = 0.5;
/** The player who lost the ball stops dead with no control for this long (seconds), so the winner gets away. */
const STUN = 0.35;
/** Rolling friction: dv/dt = -(FRICTION_K * v + FRICTION_C). */
const FRICTION_K = 0.6;
const FRICTION_C = 3.2;
const GRAVITY = 12;
/** Every ground pass travels at this speed (m/s), whatever the distance, until someone takes it. */
export const PASS_SPEED = 27;
/**
 * A through ball is hit hard and dies away over the last part of its way, down to this share of its pace, so the
 * runner chases it and catches it as it slows. The factor makes it get there just before he does.
 */
const THROUGH_ZIP = 1.65;
const THROUGH_SLOWS = 0.45;
const THROUGH_END = 0.16;
/** He lets it run on past him until this share of its way is left: a run after the ball, not a pass to his feet. */
const THROUGH_TAKE = 0.24;
/** Control moves from the passer to the receiver this many seconds before the ball gets there. */
const SWITCH_BEFORE = 0.25;
/** Seconds a computer player on the ball takes to control it before deciding what to do with it. */
const FIRST_TOUCH = 0.35;
/** A first-time shot is struck as soon as the incoming pass is this close to the receiver (m): before it is controlled. */
const STRIKE_REACH = 1.8;
/** How fast (rad/s) a long ball bends towards its receiver while in the air. */
const HOMING = 1.6;
/** How quickly computer players can change speed (m/s2), easy to hard: turn one the wrong way and he is slow to recover. */
const AI_ACCEL = [30, 37, 43];
/** How fast (rad/s) computer players turn to face something. */
const AI_TURN = 11;
/**
 * The cut: flick the stick back against your run with the ball and it is dragged away in the new direction,
 * out of reach of a tackle for a moment. This fast, for this long (seconds), then not again for a while.
 */
const CUT_SPEED = 9.7;
const CUT_TIME = 0.2;
const CUT_GUARD = 0.32;
const CUT_COOLDOWN = 1.3;
/** Seconds of flat-out sprinting that empty a computer player's legs, and of easing off that fill them again. */
const TIRE = 6;
const REST = 9;
/** A shot is blocked by a defender this near its path (m), between these distances from the ball (m). */
const BLOCK_WIDTH = 0.62;
const BLOCK_NEAR = 0.9;
const BLOCK_FAR = 6;
/** Seconds of celebration after a goal. */
const CELEBRATE = 3.4;
/** Holding PASS without the ball for longer than this makes your player chase it. */
const CHASE_HOLD = 0.2;
/** Seconds after the whistle before an idle human's kickoff is taken for them. */
const KICKOFF_AUTO = 5;

export interface MatchConfig {
  /** Match length in seconds of play. */
  duration: number;
  /** 0 easy, 1 normal, 2 hard (computer-controlled players). */
  difficulty: number;
  seed: number;
}

export interface Human {
  slot: number;
  team: Team;
  name: string;
  controlled: number;
  prev: Input;
  /** Seconds SHOOT has been held while on the ball, or -1 when not charging. */
  charge: number;
  /** Seconds PASS has been held since it was pressed, or -1 when it isn't, and whether that was on the ball. */
  passHold: number;
  passWithBall: boolean;
  /** LONG or THROUGH held on the ball: played on release. */
  aim: 'long' | 'through' | null;
  /** SHOOT held without the ball: chasing it. */
  hunt: boolean;
  /** A shot let go while our pass was still coming: struck first time when the ball arrives. */
  strike: { col: -1 | 0 | 1; high: boolean; power: number } | null;
  /** Seconds during which control won't switch on its own (after a manual switch). */
  lockSwitch: number;
  wasChasing: boolean;
}

/** Formation in team coordinates (attacking +y). Index = role. */
export const FORMATION: { x: number; y: number }[] = [
  { x: 0, y: -HALF_L + 1.4 },
  { x: -10, y: -22 },
  { x: 10, y: -22 },
  { x: -12.5, y: -6.5 },
  { x: 12.5, y: -6.5 },
  { x: 0, y: 7.5 },
  // Central midfielder, between the defenders and the wide men.
  { x: 0, y: -11.5 },
];

/** Converts between pitch coordinates and "team" coordinates (team always attacks +y). */
export function toTeam(team: Team, x: number, y: number): { x: number; y: number } {
  return team === 0 ? { x, y } : { x: -x, y: -y };
}

export class MatchSim {
  readonly players: Player[] = [];
  readonly ball: Ball = { x: 0, y: 0, vx: 0, vy: 0, z: 0, vz: 0, flying: false, owner: -1, lastTouch: -1, passTarget: -1 };
  /** The receiver's velocity when the last pass was played: the run it was aimed into. */
  passRun = { x: 0, y: 0 };
  /** A through ball on its way: the spot it is played into (null = the ball goes to the receiver's feet). */
  passTo: { x: number; y: number } | null = null;
  /** Per-player seconds spent past the last defender without the ball (see line.ts): long enough and he is marked. */
  readonly beyond: number[] = [];
  private readonly lines = [0, 0];
  private linesTick = -1;
  /** How fast the ground pass on its way travels (m/s). */
  passPace = 0;
  /** How far a through ball has to go in all (m). */
  private passLength = 0;
  /** Seconds a through ball has been lying at its spot. */
  private passWait = 0;
  readonly score: [number, number] = [0, 0];
  readonly humans = new Map<number, Human>();
  readonly rng: Rng;
  clock: number;
  state: MatchState = 'kickoff';
  stateT = 0;
  tick = 0;
  duel: Duel | null = null;
  kickoffTeam: Team = 0;
  /** Per-player seconds during which they cannot pick up the ball (after kicking it). */
  readonly noPickup: number[] = [];
  /** Per-player AI timers. */
  readonly aiTimer: number[] = [];
  /** Per-player memory for moving off the ball (runs in behind). */
  readonly brain: Brain[] = [];
  /** Where each team's players are heading off the ball (see ai.ts). */
  readonly plans: [TeamPlan, TeamPlan] = [newPlan(), newPlan()];
  /** What each team plays. A team without a human picks its own and changes it with the score. */
  readonly tactics: [TeamTactics, TeamTactics];
  private readonly baseTactics: [TeamTactics, TeamTactics];
  private readonly tacticsPicked: [boolean, boolean] = [false, false];
  /** The tick the last pass was played, by whom, and the run its receiver was on (null = none). */
  passTick = 0;
  lastPasser = -1;
  private passRunKind: RunKind | null = null;
  /** Whether a computer receiver in front of goal hits the pass first time. */
  private volley = false;
  /** Each team's fever (see fever.ts). A computer team fills up faster on the harder levels. */
  readonly fever = new Fever((team) => (this.teamHasHuman(team) ? 1 : [0.6, 0.85, 1.05][this.cfg.difficulty]));
  /** Level at full time: decided on penalties. */
  shootout: Shootout | null = null;
  /** Who scored last, for the celebration. */
  lastGoal: { team: Team; by: number } | null = null;
  /** Per-player seconds left of a cut, and until the next one. */
  private readonly cutT: number[] = [];
  private readonly cutCd: number[] = [];
  /** Computer players' legs, 1 = fresh: sprinting tires them, easing off brings them back (see tire). */
  readonly legs: number[] = [];
  /** Metres run with the ball at the feet: gives the dribble its touches. */
  private stride = 0;
  /** How long the goalkeeper has been holding the ball. */
  keeperHold = 0;
  private kickoffWhistle = false;
  private events: MatchEvent[] = [];

  constructor(readonly cfg: MatchConfig) {
    this.rng = new Rng(cfg.seed);
    this.clock = cfg.duration;
    for (let t = 0 as Team; t <= 1; t = (t + 1) as Team) {
      for (let role = 0; role < PLAYERS_PER_TEAM; role++) {
        this.players.push({
          team: t,
          role,
          x: 0,
          y: 0,
          vx: 0,
          vy: 0,
          fx: 0,
          fy: t === 0 ? 1 : -1,
          sprinting: false,
          tackleCd: 0,
          protect: 0,
          stun: 0,
          human: -1,
        });
        this.noPickup.push(0);
        this.aiTimer.push(0);
        this.brain.push(newBrain());
        this.legs.push(1);
        this.beyond.push(0);
        this.cutT.push(0);
        this.cutCd.push(0);
      }
    }
    // The computer picks its own plans; possession is for seeing out a lead (see adaptTactics).
    const pick = (k: number): TeamTactics => {
      const n = (cfg.seed >>> 0) + k;
      return {
        style: n % 2 ? 'direct' : 'balanced',
        attack: ATTACK_IDS[1 + (Math.floor(n / 2) % (ATTACK_IDS.length - 1))],
        defence: cfg.difficulty === 0 ? 'standard' : DEFENCE_IDS[Math.floor(n / 6) % DEFENCE_IDS.length],
      };
    };
    this.baseTactics = [pick(0), pick(1)];
    this.tactics = [pick(0), pick(1)];
    this.setupKickoff(0);
  }

  // --- humans ------------------------------------------------------------------------------

  addHuman(slot: number, team: Team, name: string): void {
    this.humans.set(slot, {
      slot,
      team,
      name,
      controlled: -1,
      prev: NO_INPUT,
      charge: -1,
      passHold: -1,
      passWithBall: false,
      aim: null,
      hunt: false,
      strike: null,
      lockSwitch: 0,
      wasChasing: false,
    });
    // Their team plays what they pick, not what the computer had in mind.
    if (!this.tacticsPicked[team]) this.tactics[team] = { ...DEFAULT_TACTICS };
    this.assignControl(true);
  }

  /** A player picks what their team plays: all of it, or one layer (any time, also mid-match). */
  setTactics(team: Team, t: Partial<TeamTactics>): void {
    this.tactics[team] = { ...this.tactics[team], ...t };
    this.tacticsPicked[team] = true;
    // Re-plan at once, so the change shows straight away.
    this.plans[team].tick = -1e6;
  }

  /** A team nobody picked tactics for chases the game when behind late on, and shuts up shop when ahead. */
  private adaptTactics(): void {
    for (const team of [0, 1] as Team[]) {
      if (this.tacticsPicked[team] || this.teamHasHuman(team)) continue;
      const lead = this.score[team] - this.score[1 - team];
      const base = this.baseTactics[team];
      this.tactics[team] =
        lead < 0 && this.clock < 80
          ? { ...base, style: 'direct', defence: 'press' }
          : lead > 0 && this.clock < 60
            ? { ...base, style: 'possession', defence: 'block' }
            : { ...base };
    }
  }

  removeHuman(slot: number): void {
    const h = this.humans.get(slot);
    if (h && h.controlled >= 0) this.players[h.controlled].human = -1;
    this.humans.delete(slot);
  }

  teamHasHuman(team: Team): boolean {
    for (const h of this.humans.values()) if (h.team === team) return true;
    return false;
  }

  // --- helpers ---------------------------------------------------------------------------------

  teamOf(i: number): Team {
    return this.players[i].team;
  }

  keeperOf(team: Team): number {
    return team * PLAYERS_PER_TEAM;
  }

  /** Team in possession, or -1 when the ball is loose. Passes in flight count for the passer. */
  possession(): Team | -1 {
    if (this.ball.owner >= 0) return this.teamOf(this.ball.owner);
    if (this.ball.passTarget >= 0) return this.teamOf(this.ball.passTarget);
    return -1;
  }

  emit(e: MatchEvent): void {
    this.events.push(e);
  }

  private setupKickoff(team: Team): void {
    this.kickoffTeam = team;
    this.state = 'kickoff';
    this.stateT = 0;
    this.duel = null;
    this.keeperHold = 0;
    this.kickoffWhistle = false;
    this.lastPasser = -1;
    this.passTo = null;
    this.beyond.fill(0);
    this.lastGoal = null;
    this.legs.fill(1);
    this.cutT.fill(0);
    this.cutCd.fill(0);
    this.plans[0] = newPlan();
    this.plans[1] = newPlan();
    for (let i = 0; i < this.brain.length; i++) this.brain[i] = newBrain();
    for (const h of this.humans.values()) {
      h.charge = -1;
      h.passHold = -1;
      h.aim = null;
      h.hunt = false;
      h.lockSwitch = 0;
    }
    for (const p of this.players) {
      const f = FORMATION[p.role];
      let tx = f.x * 0.9;
      let ty = Math.min(f.y, -1.5);
      // The other team's striker waits just outside the centre circle, in front of their midfielder.
      if (p.role === 5) ty = p.team === team ? -0.7 : -6;
      if (p.role === 4 && p.team === team) {
        // The kickoff partner stands beside the taker: the first touch is a pass to them.
        tx = 3.2;
        ty = -1.2;
      }
      const pos = toTeam(p.team, tx, ty);
      p.x = pos.x;
      p.y = pos.y;
      p.vx = p.vy = 0;
      p.fx = 0;
      p.fy = p.team === 0 ? 1 : -1;
      p.sprinting = false;
      p.tackleCd = 0;
      p.protect = 0;
      p.stun = 0;
    }
    const striker = team * PLAYERS_PER_TEAM + 5;
    Object.assign(this.ball, {
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      z: 0,
      vz: 0,
      flying: false,
      owner: striker,
      lastTouch: striker,
      passTarget: -1,
    });
    this.players[striker].protect = 1.5;
    this.assignControl(true);
  }

  // --- control assignment ------------------------------------------------------------------------

  /** Gives each human the most useful player: the ball carrier, the pass receiver, or the one nearest the ball. */
  assignControl(force = false): void {
    const taken = new Set<number>();
    for (const h of this.humans.values()) {
      const want = this.pickControlled(h, taken, force);
      this.setControl(h, want);
      taken.add(want);
    }
  }

  private setControl(h: Human, want: number): void {
    if (want !== h.controlled) {
      if (h.controlled >= 0 && this.players[h.controlled].human === h.slot) this.players[h.controlled].human = -1;
      h.controlled = want;
      this.players[want].sprinting = false;
    }
    this.players[want].human = h.slot;
  }

  private pickControlled(h: Human, taken: Set<number>, force: boolean): number {
    const b = this.ball;
    const mine = (i: number) => i >= 0 && this.teamOf(i) === h.team && this.players[i].role !== 0 && !taken.has(i);
    if (mine(b.owner)) return b.owner;
    if (b.passTarget >= 0 && this.teamOf(b.passTarget) === h.team) {
      // Our pass on its way: stay on the passer until it is about to reach the receiver.
      if (mine(b.passTarget) && this.passArriving()) return b.passTarget;
      if (mine(h.controlled)) return h.controlled;
    }
    // Just picked by hand, or chasing the ball: keep that player.
    if (mine(h.controlled) && (h.lockSwitch > 0 || this.chasing(h))) return h.controlled;
    let best = -1;
    let bestD = Infinity;
    for (let i = h.team * PLAYERS_PER_TEAM + 1; i < (h.team + 1) * PLAYERS_PER_TEAM; i++) {
      if (taken.has(i)) continue;
      const p = this.players[i];
      const d = Math.hypot(p.x - b.x, p.y - b.y);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    const cur = h.controlled;
    if (!force && mine(cur)) {
      // Hysteresis: only switch when someone is clearly closer, so control doesn't flicker.
      const cp = this.players[cur];
      const cd = Math.hypot(cp.x - b.x, cp.y - b.y);
      if (cd < bestD + 4) return cur;
    }
    return best;
  }

  /** PASS tapped without the ball: take the teammate nearest the ball (the next nearest if that's you already). */
  private switchPlayer(h: Human): void {
    const b = this.ball;
    const taken = new Set<number>();
    for (const o of this.humans.values()) if (o !== h && o.controlled >= 0) taken.add(o.controlled);
    const mates: number[] = [];
    for (let j = h.team * PLAYERS_PER_TEAM + 1; j < (h.team + 1) * PLAYERS_PER_TEAM; j++) if (!taken.has(j)) mates.push(j);
    const dist = (j: number) => Math.hypot(this.players[j].x - b.x, this.players[j].y - b.y);
    mates.sort((a, c) => dist(a) - dist(c));
    const next = mates[0] === h.controlled && mates.length > 1 ? mates[1] : mates[0];
    if (next === undefined) return;
    this.setControl(h, next);
    h.lockSwitch = 1.5;
  }

  /** Whether a human is holding PASS or SHOOT without the ball, so their player runs at it. */
  chasing(h: Human): boolean {
    return (h.hunt || (h.passHold >= CHASE_HOLD && !h.passWithBall)) && this.possession() !== h.team;
  }

  /** Where a pass receiver goes to meet the ball: where a lofted ball comes down, else a step towards it. */
  receivePoint(): { x: number; y: number } {
    if (this.passTo) return { ...this.passTo };
    const b = this.ball;
    let t = 0.25;
    if (b.z > 0.05 || b.vz > 0) t = (b.vz + Math.sqrt(b.vz * b.vz + 2 * GRAVITY * b.z)) / GRAVITY;
    return {
      x: Math.max(-HALF_W + 1, Math.min(HALF_W - 1, b.x + b.vx * t)),
      y: Math.max(-HALF_L + 1, Math.min(HALF_L - 1, b.y + b.vy * t)),
    };
  }

  // --- actions ---------------------------------------------------------------------------------

  kick(i: number, vx: number, vy: number, passTarget = -1, vz = 0): void {
    const b = this.ball;
    this.passTo = null;
    this.passPace = PASS_SPEED;
    b.owner = -1;
    b.lastTouch = i;
    b.passTarget = passTarget;
    b.vx = vx;
    b.vy = vy;
    b.vz = vz;
    b.flying = vz > 0;
    this.noPickup[i] = 0.3;
    this.emit({ type: 'kick', x: b.x, y: b.y, power: Math.hypot(vx, vy, vz) });
  }

  /**
   * Passes to a teammate (see passTargetFor): a ground pass at PASS_SPEED, or a lofted long ball to the far one.
   * Either way the ball keeps going for the receiver once it is on the ground: only an opponent can cut it out.
   */
  pass(i: number, dx: number, dy: number, forceTarget = -1, lofted = false): void {
    const target = forceTarget >= 0 ? forceTarget : passTargetFor(this.players, i, dx, dy, lofted);
    const q = this.players[target];
    const b = this.ball;
    // Speed and flight time for a given distance.
    const plan = (d: number) => {
      if (lofted) {
        // Flies over defenders and comes down at the receiver's feet.
        const t = 0.62 + d * 0.012;
        return { speed: (d * 0.95) / t, vz: (GRAVITY * t) / 2, t };
      }
      return { speed: PASS_SPEED, vz: 0, t: d / PASS_SPEED };
    };
    // Played into the receiver's run: aimed where the ball meets them if they keep going.
    const t = lofted ? plan(Math.hypot(q.x - b.x, q.y - b.y)).t : this.interceptTime(target, PASS_SPEED);
    const { x: aimX, y: aimY } = this.leadPoint(target, t);
    const ad = Math.hypot(aimX - b.x, aimY - b.y) || 1;
    const { speed, vz } = plan(ad);
    this.passRun = { x: q.vx, y: q.vy };
    this.passRunKind = this.brain[target].run > 0 ? this.brain[target].kind : null;
    this.passTick = this.tick;
    this.lastPasser = i;
    this.volley = this.rng.chance(0.6);
    this.kick(i, ((aimX - b.x) / ad) * speed, ((aimY - b.y) / ad) * speed, target, vz);
    this.emit({ type: 'pass', from: i, to: target });
    onPass(this, i, target);
  }

  /** Whether a computer player is on a run (and past the step that sells it). */
  isRunning(i: number): boolean {
    return this.players[i].human < 0 && this.brain[i].run > 0 && this.brain[i].feint <= 0;
  }

  /** The line a team's attackers play along (team y, see line.ts), worked out once a tick. */
  runLine(team: Team): number {
    if (this.linesTick !== this.tick) {
      this.linesTick = this.tick;
      for (const t of [0, 1] as Team[]) this.lines[t] = runLine(this.players, t, this.ball.y);
    }
    return this.lines[team];
  }

  /** Plays the ball into space for a teammate to run onto (see throughBallFor), timed to get there as he does. */
  through(i: number, dx: number, dy: number): void {
    const { to, x, y } = throughBallFor(this.players, i, dx, dy, (j) => this.isRunning(j));
    if (to < 0) return;
    const q = this.players[to];
    const b = this.ball;
    const d = Math.hypot(x - b.x, y - b.y) || 1;
    const slow = 0.32 * (1 - Math.min(1, Math.hypot(q.vx, q.vy) / SPRINT));
    // From deep it has further to come to get past him, so it is hit harder still.
    const zip = THROUGH_ZIP + Math.max(0, d - 14) * 0.05;
    const pace = Math.max(26, Math.min(42, (zip * d) / (Math.hypot(x - q.x, y - q.y) / SPRINT + slow)));
    this.passRun = { x: 0, y: 0 };
    this.passRunKind = 'behind';
    this.passTick = this.tick;
    this.lastPasser = i;
    this.volley = false;
    this.kick(i, ((x - b.x) / d) * pace, ((y - b.y) / d) * pace, to);
    this.passTo = { x, y };
    this.passPace = pace;
    this.passLength = d;
    this.passWait = 0;
    this.emit({ type: 'pass', from: i, to });
    onPass(this, i, to);
  }

  /** Drags the ball away in a new direction, clear of a tackle for a moment. False if it is too soon to do it again. */
  cut(i: number, dx: number, dy: number): boolean {
    if (this.ball.owner !== i || this.cutCd[i] > 0) return false;
    const p = this.players[i];
    const l = Math.hypot(dx, dy) || 1;
    p.fx = dx / l;
    p.fy = dy / l;
    p.vx = p.fx * CUT_SPEED;
    p.vy = p.fy * CUT_SPEED;
    p.sprinting = false;
    p.protect = Math.max(p.protect, CUT_GUARD);
    this.cutT[i] = CUT_TIME;
    this.cutCd[i] = CUT_COOLDOWN;
    this.call(i, 'cut');
    return true;
  }

  /** Something worth shouting about, shown over the player. */
  private call(by: number, kind: CallKind): void {
    this.fever.moment(this.teamOf(by), kind);
    this.emit({ type: 'call', by, kind });
  }

  /** Seconds for a ball at `speed` to meet player j if they keep running as they are. */
  private interceptTime(j: number, speed: number): number {
    const q = this.players[j];
    const b = this.ball;
    const rx = q.x - b.x;
    const ry = q.y - b.y;
    const a = q.vx * q.vx + q.vy * q.vy - speed * speed;
    const rv = rx * q.vx + ry * q.vy;
    const c = rx * rx + ry * ry;
    // A receiver faster than the ball can't be met head-on: just aim at them.
    if (a > -1e-6) return Math.sqrt(c) / speed;
    return Math.min(3, (-rv - Math.sqrt(rv * rv - a * c)) / a);
  }

  /** Whether a through ball has run far enough for its receiver to take it. */
  private throughRunOn(): boolean {
    const to = this.passTo;
    return !!to && Math.hypot(to.x - this.ball.x, to.y - this.ball.y) < THROUGH_TAKE * this.passLength;
  }

  /** Whether a pass is about to reach its receiver: control moves to them only then. */
  private passArriving(): boolean {
    // A through ball: once it is his to catch, for the last strides of the run.
    if (this.passTo) return this.throughRunOn();
    const b = this.ball;
    const q = this.players[b.passTarget];
    return Math.hypot(q.x - b.x, q.y - b.y) < Math.max(2.5, Math.hypot(b.vx, b.vy) * SWITCH_BEFORE);
  }

  /** Where player j will be in `t` seconds if they keep running, kept on the pitch. */
  private leadPoint(j: number, t: number): { x: number; y: number } {
    const q = this.players[j];
    return {
      x: Math.max(-HALF_W + 0.5, Math.min(HALF_W - 0.5, q.x + q.vx * t)),
      y: Math.max(-HALF_L + 0.5, Math.min(HALF_L - 0.5, q.y + q.vy * t)),
    };
  }

  /**
   * The defender a shot at this side of the goal would hit, or -1: one standing in its path, close in front.
   * Nobody gets in the way of a fireball, or of a shot from the six-yard box.
   */
  blocker(i: number, col: -1 | 0 | 1, power = 0.7): number {
    const p = this.players[i];
    if (power >= FIREBALL || shotArea(p.team, p.x, p.y) === 'impossible') return -1;
    const b = this.ball;
    const dx = col * (GOAL_HALF - 0.55) - b.x;
    const dy = attackGoalY(p.team) - b.y;
    const d = Math.hypot(dx, dy) || 1;
    let hit = -1;
    let first: number = BLOCK_FAR;
    this.players.forEach((e, j) => {
      if (e.team === p.team || e.role === 0 || e.stun > 0) return;
      const along = ((e.x - b.x) * dx + (e.y - b.y) * dy) / d;
      if (along < BLOCK_NEAR || along > first) return;
      if (Math.abs((e.x - b.x) * dy - (e.y - b.y) * dx) / d < BLOCK_WIDTH) [first, hit] = [along, j];
    });
    return hit;
  }

  /** The shot hits a defender and spins loose. */
  private blockShot(i: number, by: number): void {
    const b = this.ball;
    const q = this.players[by];
    const p = this.players[i];
    // Off his shins: back out and to one side.
    const side = this.rng.chance(0.5) ? 1 : -1;
    const out = p.team === 0 ? -1 : 1;
    b.x = q.x;
    b.y = q.y + out * (PLAYER_R + 0.3);
    this.kick(i, side * (4 + this.rng.next() * 5), out * (3 + this.rng.next() * 4));
    b.lastTouch = by;
    this.noPickup[i] = 0.45;
    this.noPickup[by] = 0.45;
    this.call(by, 'block');
  }

  /** Starts a shot. Returns false if the player is too far (own half). */
  shoot(i: number, col: -1 | 0 | 1, high: boolean, power = 0.7): boolean {
    const p = this.players[i];
    const area = shotArea(p.team, p.x, p.y);
    if (area === 'own') return false;
    // In fever every shot is a fireball.
    if (this.fever.on(p.team)) power = 1;
    const blocked = this.blocker(i, col, power);
    if (blocked >= 0) {
      this.blockShot(i, blocked);
      return true;
    }
    const zone: Zone = { col, row: high ? 1 : 0 };
    const tx = col * (GOAL_HALF - 0.55) + (this.rng.next() - 0.5) * 0.4;
    const ty = attackGoalY(p.team);
    const defending = (1 - p.team) as Team;
    // Real time: harder shots arrive sooner and leave less time to react.
    // More charge, more speed: a tap (power 0.3) about 25 m/s, a full charge about 50 m/s.
    const speed = 15 + 35 * power;
    const dist = Math.hypot(tx - this.ball.x, ty - this.ball.y);
    const ticks = Math.round(Math.max(12, Math.min(84, (dist / speed) * 60)));
    this.duel = {
      shooter: i,
      team: p.team,
      area,
      zone,
      tx,
      ty,
      sx: this.ball.x,
      sy: this.ball.y,
      tick: 0,
      power,
      ticks,
      window: Math.min(ticks, Math.max(11, Math.round(ticks * 0.9))),
      dive: undefined,
      keeperHuman: this.teamHasHuman(defending),
      outcome: null,
    };
    this.passTo = null;
    this.ball.owner = -1;
    this.ball.passTarget = -1;
    this.ball.lastTouch = i;
    this.ball.vz = 0;
    this.ball.flying = false;
    this.state = 'duel';
    this.stateT = 0;
    this.emit({ type: 'kick', x: this.ball.x, y: this.ball.y, power: 14 + 16 * power });
    this.emit({ type: 'shot', by: i, area });
    return true;
  }

  // --- main step ---------------------------------------------------------------------------------

  /** Advances one tick. `inputs` maps human slot -> input. Returns the events of this tick. */
  step(inputs: ReadonlyMap<number, Input> = new Map()): MatchEvent[] {
    this.events = [];
    this.tick++;
    this.stateT += DT;
    switch (this.state) {
      case 'kickoff':
        // Everyone holds their kickoff position until the whistle, then the taker passes to start play.
        this.stickBall();
        if (this.stateT > 1.0) {
          if (!this.kickoffWhistle) {
            this.kickoffWhistle = true;
            this.emit({ type: 'whistle', long: false });
          }
          this.takeKickoff(inputs);
        }
        break;
      case 'play':
        this.clock -= DT;
        if (this.clock <= 0) {
          this.clock = 0;
          this.fullTime();
          this.emit({ type: 'whistle', long: true });
          break;
        }
        // Every tick while a pass is out, so control moves the moment it is about to arrive.
        if (this.tick % 6 === 0 || this.ball.passTarget >= 0) this.assignControl();
        if (this.tick % 60 === 0) this.adaptTactics();
        this.fever.tick(DT);
        this.setOffFever(inputs);
        this.handleHumanActions(inputs);
        this.movePlayers(inputs, false);
        this.updateBall();
        this.tackles();
        this.keeperDistribution();
        break;
      case 'duel':
        this.updateDuel(inputs);
        break;
      case 'goal':
        this.movePlayers(new Map(), true);
        if (this.stateT > CELEBRATE) {
          if (this.clock <= 0) this.fullTime();
          else this.setupKickoff(this.kickoffTeam);
        }
        break;
      case 'shootout':
        this.shootout!.step(inputs, (slot) => (inputs.get(slot)?.shoot ?? false) && !this.humans.get(slot)?.prev.shoot);
        if (this.shootout!.done) this.state = 'ended';
        break;
      case 'ended':
        break;
    }
    for (const h of this.humans.values()) h.prev = inputs.get(h.slot) ?? NO_INPUT;
    return this.events;
  }

  /** Whoever wants their fever now: a human who has just pressed the button, or the computer when it is on the attack. */
  private setOffFever(inputs: ReadonlyMap<number, Input>): void {
    for (const team of [0, 1] as Team[]) {
      if (!this.fever.ready(team)) continue;
      let go = false;
      if (this.teamHasHuman(team)) {
        for (const h of this.humans.values()) go ||= h.team === team && (inputs.get(h.slot)?.fever ?? false) && !h.prev.fever;
      } else if (this.tick % 30 === 0) {
        const o = this.ball.owner;
        const up = team === 0 ? this.ball.y : -this.ball.y;
        const attacking = o >= 0 && this.teamOf(o) === team && this.players[o].role !== 0 && up > -4;
        go = (attacking && this.rng.chance([0.15, 0.35, 0.6][this.cfg.difficulty])) || this.clock < 12;
      }
      if (go && this.fever.start(team)) this.emit({ type: 'fever', team });
    }
  }

  /** A winner, or penalties. */
  private fullTime(): void {
    if (this.score[0] !== this.score[1]) {
      this.state = 'ended';
      return;
    }
    const slots = (team: Team) => [...this.humans.values()].filter((h) => h.team === team).map((h) => h.slot);
    this.shootout = new Shootout(this.rng, this.cfg.difficulty, (team) => slots(team).sort((a, b) => a - b));
    this.state = 'shootout';
    this.stateT = 0;
  }

  /** After the whistle: the taker must pass. The computer does it at once; an idle human gets it done for them. */
  private takeKickoff(inputs: ReadonlyMap<number, Input>): void {
    const taker = this.ball.owner;
    if (taker < 0) return;
    const human = this.players[taker].human >= 0;
    if (human) this.handleHumanActions(inputs, true);
    const waited = this.stateT - 1.0;
    if (this.ball.owner === taker && waited > (human ? KICKOFF_AUTO : 0.5)) {
      this.pass(taker, 0, 0);
      this.assignControl(true);
    }
    if (this.ball.owner !== taker) {
      this.state = 'play';
      this.stateT = 0;
    }
  }

  private handleHumanActions(inputs: ReadonlyMap<number, Input>, kickoff = false): void {
    for (const h of this.humans.values()) {
      const inp = inputs.get(h.slot) ?? NO_INPUT;
      const pressed = (k: 'pass' | 'shoot' | 'long' | 'through') => inp[k] && !h.prev[k];
      h.lockSwitch = Math.max(0, h.lockSwitch - DT);
      const b = this.ball;
      // Our pass on its way: SHOOT takes the receiver at once, for a first-time shot.
      const ours = !kickoff && b.owner < 0 && b.passTarget >= 0 && this.teamOf(b.passTarget) === h.team;
      const rq = ours ? this.players[b.passTarget] : null;
      if (rq && pressed('shoot') && rq.role !== 0 && (rq.human < 0 || rq.human === h.slot)) this.setControl(h, b.passTarget);
      const i = h.controlled;
      if (i < 0) continue;
      const mine = b.owner === i;
      const receiving = ours && b.passTarget === i;
      if (!receiving) h.strike = null;
      if (!mine && !receiving) h.charge = -1;
      // Without the ball PASS means two things: a tap switches player, holding it chases.
      const held = h.passHold;
      if (pressed('pass')) {
        h.passHold = 0;
        h.passWithBall = mine;
      } else if (inp.pass && h.passHold >= 0) h.passHold += DT;
      else if (!inp.pass) h.passHold = -1;
      // LONG and THROUGH show where the ball will go while they are held, and play it when let go.
      const play = mine && h.aim && !inp[h.aim] ? h.aim : null;
      if (play || !mine) h.aim = null;
      else if (!h.aim && h.charge < 0) h.aim = pressed('long') ? 'long' : pressed('through') ? 'through' : null;

      if (receiving) {
        // Charge while the pass comes in. Released before it arrives: struck first time (see firstTimeStrike).
        if (pressed('shoot')) {
          h.charge = 0;
          h.strike = null;
        } else if (h.charge >= 0 && inp.shoot) {
          h.charge += DT;
        } else if (h.charge >= 0) {
          const col = inp.mx > 0.35 ? 1 : inp.mx < -0.35 ? -1 : 0;
          h.strike = { col, high: Math.hypot(inp.mx, inp.my) >= SPRINT_AT, power: chargeToPower(h.charge) };
          h.charge = -1;
        }
      } else if (mine) {
        if (h.charge < 0 && (pressed('pass') || play)) {
          if (play === 'through') this.through(i, inp.mx, inp.my);
          else this.pass(i, inp.mx, inp.my, -1, play === 'long');
          h.aim = null;
          this.assignControl(true);
        } else if (kickoff) {
          continue;
        } else if (pressed('shoot') && !h.aim) {
          // Hold SHOOT to charge: the longer, the harder.
          h.charge = 0;
        } else if (h.charge >= 0 && inp.shoot) {
          h.charge += DT;
        } else if (h.charge >= 0) {
          // Released: the held stick direction picks the side, pushed to the edge goes high.
          const col = inp.mx > 0.35 ? 1 : inp.mx < -0.35 ? -1 : 0;
          const power = chargeToPower(h.charge);
          h.charge = -1;
          if (!this.shoot(i, col, Math.hypot(inp.mx, inp.my) >= SPRINT_AT, power)) this.emit({ type: 'bounce' });
          if (this.state !== 'play') return;
        }
      } else if (!kickoff && !inp.pass && held >= 0 && held < CHASE_HOLD && !h.passWithBall) {
        if (this.possession() !== h.team) this.switchPlayer(h);
      }
      h.hunt = !kickoff && inp.shoot && h.charge < 0 && this.ball.owner !== h.controlled;
    }
  }

  /** How charged a player's shot is (0..1), or -1 if they are not charging. */
  chargeOf(i: number): number {
    const p = this.players[i];
    if (p.human < 0) return -1;
    const h = this.humans.get(p.human);
    return h && h.charge >= 0 ? Math.min(1, h.charge / CHARGE_TIME) : -1;
  }

  /** Alternates which team is processed first each tick, so neither side gets a systematic edge. */
  order(): number[] {
    const n = this.players.length;
    const first = this.tick % 2;
    const out: number[] = [];
    for (let k = 0; k < n; k++) out.push((k + first * PLAYERS_PER_TEAM) % n);
    return out;
  }

  private movePlayers(inputs: ReadonlyMap<number, Input>, formationOnly: boolean): void {
    const speedMult = [0.92, 0.99, 1.06][this.cfg.difficulty] ?? 1;
    // Phase 1: everyone decides from the same snapshot of the world.
    const want: AiMove[] = new Array(this.players.length);
    for (const i of this.order()) {
      const p = this.players[i];
      p.tackleCd = Math.max(0, p.tackleCd - DT);
      p.protect = Math.max(0, p.protect - DT);
      this.noPickup[i] = Math.max(0, this.noPickup[i] - DT);
      this.cutCd[i] = Math.max(0, this.cutCd[i] - DT);
      this.beyond[i] = this.ball.owner !== i && pastLine(this.players, i, this.ball.y) ? this.beyond[i] + DT : 0;
      let dvx = 0;
      let dvy = 0;
      let burst = false;
      let look: AiMove['look'];
      if (this.cutT[i] > 0) {
        // Mid-cut: committed to it for a moment.
        this.cutT[i] -= DT;
        if (this.ball.owner !== i) this.cutT[i] = 0;
        dvx = p.fx * CUT_SPEED;
        dvy = p.fy * CUT_SPEED;
        burst = true;
      } else if (p.stun > 0) {
        // Just lost the ball: no control for a moment, so the winner gets away.
        p.stun = Math.max(0, p.stun - DT);
        p.sprinting = false;
      } else if (p.human >= 0 && !formationOnly) {
        const inp = inputs.get(p.human) ?? NO_INPUT;
        const h = this.humans.get(p.human);
        const mag = Math.hypot(inp.mx, inp.my);
        const carry = this.ball.owner === i ? DRIBBLE_MULT : 1;
        const b = this.ball;
        if (h && h.wasChasing && !this.chasing(h)) {
          // Chase over: a sprint now follows the stick, not the chase direction.
          h.wasChasing = false;
          p.sprinting = false;
        }
        if (h && this.chasing(h)) {
          // PASS held off the ball: sprint at the ball (or whoever has it, or where it comes down) to win it back.
          const o = b.owner >= 0 ? this.players[b.owner] : null;
          const land = b.flying ? this.receivePoint() : null;
          const tx = o ? o.x + o.vx * 0.15 : land ? land.x : b.x + b.vx * 0.3;
          const ty = o ? o.y + o.vy * 0.15 : land ? land.y : b.y + b.vy * 0.3;
          const d = Math.hypot(tx - p.x, ty - p.y);
          h.wasChasing = true;
          if (d > 0.1) {
            p.sprinting = true;
            p.fx = (tx - p.x) / d;
            p.fy = (ty - p.y) / d;
            dvx = p.fx * SPRINT;
            dvy = p.fy * SPRINT;
          }
        } else if (b.passTarget === i && b.owner < 0 && mag < 0.2) {
          // Receiving with the stick idle: step in to meet the ball.
          p.sprinting = false;
          const r = this.receivePoint();
          const d = Math.hypot(r.x - p.x, r.y - p.y);
          if (d > 0.3) {
            const s = b.z > 0.05 || this.passTo ? SPRINT : WALK;
            dvx = ((r.x - p.x) / d) * s;
            dvy = ((r.y - p.y) / d) * s;
          }
        } else if (this.reverses(i, inp, mag) && this.cut(i, inp.mx, inp.my)) {
          dvx = p.vx;
          dvy = p.vy;
          burst = true;
        } else if (mag >= SPRINT_AT) {
          // Sprint: steer with the stick held at the edge, turning wider than at a walk.
          const sx = inp.mx / mag;
          const sy = inp.my / mag;
          if (!p.sprinting) {
            p.sprinting = true;
            p.fx = sx;
            p.fy = sy;
          } else {
            this.turnTo(p, sx, sy, (this.ball.owner === i ? SPRINT_TURN_BALL : SPRINT_TURN) * DT);
          }
          dvx = p.fx * SPRINT * carry;
          dvy = p.fy * SPRINT * carry;
        } else {
          p.sprinting = false;
          const jog = this.ball.owner === i ? DRIBBLE_JOG : JOG;
          dvx = inp.mx * jog;
          dvy = inp.my * jog;
        }
      } else {
        const t = aiThink(this, i, formationOnly);
        // Difficulty only changes the computer's team.
        const mult = (this.teamHasHuman(p.team) ? 1 : speedMult) * this.tire(i);
        dvx = t.vx * mult;
        dvy = t.vy * mult;
        burst = t.burst === true;
        look = t.look;
        p.sprinting = Math.hypot(dvx, dvy) > WALK + 0.5;
      }
      if (!burst && p.role !== 0 && this.fever.on(p.team)) {
        dvx *= FEVER_SPEED;
        dvy *= FEVER_SPEED;
      }
      want[i] = { vx: dvx, vy: dvy, burst, look };
    }
    // Phase 2: move.
    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i];
      const { vx: dvx, vy: dvy, burst, look } = want[i];
      let ax = (dvx - p.vx) * (burst ? 1 : Math.min(1, 10 * DT));
      let ay = (dvy - p.vy) * (burst ? 1 : Math.min(1, 10 * DT));
      if (p.human < 0 && !burst && p.role !== 0) {
        // Computer players have weight: they need a few strides to change direction at speed.
        const most = AI_ACCEL[this.teamHasHuman(p.team) ? 1 : this.cfg.difficulty] * DT;
        const a = Math.hypot(ax, ay);
        if (a > most) {
          ax *= most / a;
          ay *= most / a;
        }
      }
      p.vx += ax;
      p.vy += ay;
      p.x += p.vx * DT;
      p.y += p.vy * DT;
      const sp = Math.hypot(p.vx, p.vy);
      // A player who just lost the ball keeps facing the one who took it.
      if (p.human < 0 && p.stun <= 0) {
        // Computer players watch the ball unless they are running flat out, and turn like people do.
        let tx = p.vx;
        let ty = p.vy;
        if (look && sp < 8.2 && this.ball.owner !== i) {
          tx = look.x - p.x;
          ty = look.y - p.y;
        }
        if (Math.hypot(tx, ty) > 0.4) this.turnTo(p, tx, ty, AI_TURN * DT);
      } else if (sp > 0.4 && p.stun <= 0 && !(p.human >= 0 && p.sprinting)) {
        p.fx = p.vx / sp;
        p.fy = p.vy / sp;
      }
      const lim = p.role === 0 ? HALF_L - 0.3 : HALF_L - PLAYER_R;
      p.x = Math.max(-HALF_W + PLAYER_R, Math.min(HALF_W - PLAYER_R, p.x));
      p.y = Math.max(-lim, Math.min(lim, p.y));
    }
    // Keep players from overlapping.
    for (let a = 0; a < this.players.length; a++) {
      for (let b = a + 1; b < this.players.length; b++) {
        const pa = this.players[a];
        const pb = this.players[b];
        const dx = pb.x - pa.x;
        const dy = pb.y - pa.y;
        const d = Math.hypot(dx, dy);
        const min = PLAYER_R * 2;
        // A player who just lost the ball doesn't block anyone: the winner can run straight on with it.
        if (d > 0 && d < min && pa.stun <= 0 && pb.stun <= 0) {
          const push = (min - d) / 2;
          pa.x -= (dx / d) * push;
          pa.y -= (dy / d) * push;
          pb.x += (dx / d) * push;
          pb.y += (dy / d) * push;
        }
      }
    }
  }

  /** Wears out or rests a computer player, and returns how much of his speed he has left. */
  private tire(i: number): number {
    const p = this.players[i];
    if (p.role === 0) return 1;
    if (this.fever.on(p.team)) {
      this.legs[i] = 1;
      return 1;
    }
    const hard = Math.hypot(p.vx, p.vy) > 8.6;
    this.legs[i] = Math.max(0, Math.min(1, this.legs[i] + (hard ? -DT / TIRE : DT / REST)));
    // Fine for a few runs in a row; then he is a yard short until he has caught his breath.
    return this.legs[i] > 0.5 ? 1 : 0.8 + 0.4 * this.legs[i];
  }

  /** Turns a player towards a direction, by at most `rate` radians. */
  private turnTo(p: Player, x: number, y: number, rate: number): void {
    const da = Math.atan2(p.fx * y - p.fy * x, p.fx * x + p.fy * y);
    const turn = Math.max(-rate, Math.min(rate, da));
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    const fx = p.fx * c - p.fy * s;
    p.fy = p.fx * s + p.fy * c;
    p.fx = fx;
  }

  /** Whether a human on the ball has just flicked the stick back against their own run (a cut). */
  private reverses(i: number, inp: Input, mag: number): boolean {
    const p = this.players[i];
    if (this.ball.owner !== i || mag < 0.5 || this.cutCd[i] > 0) return false;
    const sp = Math.hypot(p.vx, p.vy);
    return sp > 5 && (inp.mx * p.vx + inp.my * p.vy) / (mag * sp) < -0.3;
  }

  private stickBall(): void {
    const b = this.ball;
    if (b.owner < 0) return;
    const p = this.players[b.owner];
    // At the carrier's feet, but never through a wall (a player in the corner facing out).
    // On the run it is knocked on and caught up with, stride by stride; on a turn it swings round the feet.
    const sp = Math.hypot(p.vx, p.vy);
    this.stride += sp * DT;
    const touch = sp > 3 ? (0.5 - 0.5 * Math.cos(this.stride * 1.9)) * 0.032 * sp : 0;
    const reach = PLAYER_R + 0.28 + touch;
    const tx = Math.max(-HALF_W + 0.25, Math.min(HALF_W - 0.25, p.x + p.fx * reach));
    const ty = Math.max(-HALF_L + 0.25, Math.min(HALF_L - 0.25, p.y + p.fy * reach));
    const far = Math.hypot(tx - b.x, ty - b.y);
    const k = far > 3 ? 1 : 0.4;
    b.x += p.vx * DT + (tx - p.vx * DT - b.x) * k;
    b.y += p.vy * DT + (ty - p.vy * DT - b.y) * k;
    b.vx = p.vx;
    b.vy = p.vy;
    b.z = 0;
    b.vz = 0;
  }

  private updateBall(): void {
    const b = this.ball;
    if (b.owner >= 0) {
      this.stickBall();
      return;
    }
    if (b.z > 0 || b.vz > 0) {
      // In the air: gravity, a small bounce on landing.
      b.vz -= GRAVITY * DT;
      b.z += b.vz * DT;
      if (b.z <= 0) {
        b.z = 0;
        b.flying = false;
        // A long ball drops dead for its receiver; anything else bounces.
        if (b.vz < -3 && b.passTarget < 0) {
          b.vz = -b.vz * 0.3;
          b.vx *= 0.8;
          b.vy *= 0.8;
        } else b.vz = 0;
      }
    } else if (b.passTarget < 0) {
      // Rolling friction.
      const sp = Math.hypot(b.vx, b.vy);
      if (sp > 0) {
        const ns = Math.max(0, sp * (1 - FRICTION_K * DT) - FRICTION_C * DT);
        b.vx *= ns / sp;
        b.vy *= ns / sp;
      }
    }
    if (b.passTarget >= 0 && this.passTo) {
      // A through ball: past the runner and on to its spot, slowing down as it gets there for him to catch.
      const q = this.players[b.passTarget];
      const d = Math.hypot(this.passTo.x - b.x, this.passTo.y - b.y);
      const pace = this.passPace * Math.max(THROUGH_END, Math.min(1, d / (THROUGH_SLOWS * this.passLength)));
      if (this.throughRunOn() && Math.hypot(q.x - b.x, q.y - b.y) < 1.8) {
        this.passTo = null;
        this.passPace = Math.max(pace, 9);
      } else if (d < pace * DT * 1.5) {
        b.vx = b.vy = 0;
        this.passWait += DT;
        // Nobody came for it: it is anyone's.
        if (this.passWait > 1.2) {
          b.passTarget = -1;
          this.passTo = null;
        }
      } else {
        b.vx = ((this.passTo.x - b.x) / d) * pace;
        b.vy = ((this.passTo.y - b.y) / d) * pace;
      }
    } else if (b.passTarget >= 0 && !b.flying) {
      // A pass on the ground runs at a fixed pace straight for its receiver, wherever they go.
      const aim = this.leadPoint(b.passTarget, this.interceptTime(b.passTarget, this.passPace));
      const d = Math.hypot(aim.x - b.x, aim.y - b.y);
      if (d > 0.05) {
        b.vx = ((aim.x - b.x) / d) * this.passPace;
        b.vy = ((aim.y - b.y) / d) * this.passPace;
      }
    } else if (b.passTarget >= 0) {
      // A long ball bends gently towards the receiver while it is in the air.
      const q = this.players[b.passTarget];
      const sp = Math.hypot(b.vx, b.vy);
      let da = Math.atan2(q.y - b.y, q.x - b.x) - Math.atan2(b.vy, b.vx);
      da = Math.atan2(Math.sin(da), Math.cos(da));
      if (sp > 1 && Math.abs(da) < 1.2) {
        const turn = Math.max(-HOMING * DT, Math.min(HOMING * DT, da));
        const c = Math.cos(turn);
        const s = Math.sin(turn);
        const vx = b.vx * c - b.vy * s;
        b.vy = b.vx * s + b.vy * c;
        b.vx = vx;
      }
    }
    b.x += b.vx * DT;
    b.y += b.vy * DT;

    // Walls (arcade: the ball stays in play), except the goal mouths. A pass off the wall is a loose ball.
    if (Math.abs(b.x) > HALF_W - 0.25) {
      b.x = Math.sign(b.x) * (HALF_W - 0.25);
      b.vx = -b.vx * 0.6;
      b.passTarget = -1;
      this.emit({ type: 'bounce' });
    }
    if (Math.abs(b.y) > HALF_L - 0.25) {
      b.passTarget = -1;
      if (Math.abs(b.x) < GOAL_HALF && b.z < 2.4) {
        // A loose ball rolling over the line between the posts is a goal (own goals too).
        const scorer = (b.y > 0 ? 0 : 1) as Team;
        this.goalScored(scorer, b.lastTouch);
        return;
      }
      b.y = Math.sign(b.y) * (HALF_L - 0.25);
      b.vy = -b.vy * 0.6;
      this.emit({ type: 'bounce' });
    }

    // A long ball in the air can't be touched by anyone, teammates and keepers too, until it lands.
    if (b.flying) return;
    if (this.firstTimeStrike()) return;
    // Pick-up: the nearest player who is close enough and allowed. A pass is only for its receiver or an opponent.
    let best = -1;
    let bestD = PICKUP;
    const passTeam = b.passTarget >= 0 ? this.teamOf(b.passTarget) : -1;
    for (const i of this.order()) {
      if (this.noPickup[i] > 0) continue;
      if (this.teamOf(i) === passTeam && (i !== b.passTarget || (this.passTo && !this.throughRunOn()))) continue;
      const p = this.players[i];
      const d = Math.hypot(p.x - b.x, p.y - b.y);
      const reach = p.role === 0 ? PICKUP + 0.4 : passTeam >= 0 && this.teamOf(i) !== passTeam ? CUT_OUT : PICKUP;
      if (d < reach && d < bestD + (p.role === 0 ? 0.4 : 0)) {
        bestD = d;
        best = i;
      }
    }
    if (best >= 0) {
      const passer = b.lastTouch;
      const mine = this.teamOf(best);
      if (passer >= 0 && this.teamOf(passer) !== mine) this.fever.lost(this.teamOf(passer));
      else if (b.passTarget === best && passer >= 0) this.fever.pass(mine, passer, best);
      if (passer >= 0 && this.teamOf(passer) !== mine) {
        this.emit({ type: 'steal', by: best });
        if (b.passTarget >= 0 && this.players[best].role !== 0) this.call(best, this.wonBack(mine) ? 'winback' : 'intercept');
      } else if (b.passTarget === best && this.passRunKind && this.passRunKind !== 'drop') {
        // The run paid off.
        this.call(best, this.passRunKind === 'onetwo' ? 'onetwo' : this.passRunKind === 'overlap' ? 'overlap' : 'through');
        this.brain[best].run = 0;
      }
      this.passRunKind = null;
      this.passTo = null;
      b.owner = best;
      b.passTarget = -1;
      b.lastTouch = best;
      this.players[best].protect = STEAL_GUARD;
      // Whoever has the ball can always run with it.
      this.players[best].stun = 0;
      // The computer takes a touch to control it before choosing: a longer one with a man right on him.
      this.aiTimer[best] = this.crowded(best, 2.2) ? FIRST_TOUCH * 1.8 : FIRST_TOUCH;
      if (this.players[best].role === 0) this.keeperHold = 0;
      this.stickBall();
      this.assignControl(true);
    }
  }

  private inDuel(): boolean {
    return this.state === 'duel';
  }

  /** Whether an opponent is within `r` metres of a player. */
  private crowded(i: number, r: number): boolean {
    const p = this.players[i];
    return this.players.some((e) => e.team !== p.team && e.stun <= 0 && Math.hypot(e.x - p.x, e.y - p.y) < r);
  }

  /** A receiver who already let go of SHOOT hits the pass first time as it reaches them. Returns true if shot. */
  private firstTimeStrike(): boolean {
    const b = this.ball;
    if (b.passTarget < 0) return false;
    const q = this.players[b.passTarget];
    const h = q.human >= 0 ? this.humans.get(q.human) : undefined;
    if (Math.hypot(q.x - b.x, q.y - b.y) > STRIKE_REACH || (this.passTo && !this.throughRunOn())) return false;
    if (q.human < 0 && this.volley && ['danger', 'impossible'].includes(shotArea(q.team, q.x, q.y)) && !this.crowded(b.passTarget, 1.9)) {
      // A computer striker meets it in front of goal, if he has the room to swing at it.
      const by = b.passTarget;
      this.shoot(by, this.rng.int(-1, 1) as -1 | 0 | 1, this.rng.chance(0.5), 0.65 + this.rng.next() * 0.3);
      if (this.inDuel()) this.call(by, 'volley');
      return true;
    }
    if (!h || !h.strike || h.controlled !== b.passTarget) return false;
    const s = h.strike;
    h.strike = null;
    // Too far out to shoot: they just take the ball as usual.
    if (!this.shoot(b.passTarget, s.col, s.high, s.power)) {
      this.emit({ type: 'bounce' });
      return false;
    }
    if (this.inDuel()) this.call(this.duel!.shooter, 'volley');
    return true;
  }

  /** Whether a pressing team is winning the ball straight back after losing it. */
  private wonBack(team: Team): boolean {
    const plan = this.plans[team];
    return this.tactics[team].defence === 'press' && plan.won && (this.tick - plan.turn) * DT < 4;
  }

  private tackles(): void {
    const o = this.ball.owner;
    if (o < 0) return;
    const owner = this.players[o];
    const guarded = owner.protect > 0 || owner.role === 0;
    for (const i of this.order()) {
      const p = this.players[i];
      if (p.team === owner.team) continue;
      const touching = Math.hypot(p.x - owner.x, p.y - owner.y) < TACKLE;
      if (p.tackleCd > 0) {
        // Still leaning on the carrier: the wait doesn't run out until they step away.
        if (touching) p.tackleCd = Math.max(p.tackleCd, DT * 2);
        continue;
      }
      if (touching && !guarded) {
        // A touch takes the ball. The loser just stops for a moment: no shove.
        this.fever.lost(owner.team);
        this.ball.owner = i;
        this.ball.lastTouch = i;
        p.protect = STEAL_GUARD;
        this.aiTimer[i] = FIRST_TOUCH;
        // The loser can't touch the ball for a moment (no tackle, no picking up a pass): the winner gets away.
        owner.tackleCd = RETACKLE;
        this.noPickup[o] = RETACKLE;
        owner.vx = 0;
        owner.vy = 0;
        owner.stun = STUN;
        p.stun = 0;
        // The winner turns away with the ball instead of leaving it at the loser's feet.
        // If they keep running at the loser, they go straight through (see movePlayers).
        const d = Math.hypot(p.x - owner.x, p.y - owner.y) || 1;
        p.fx = (p.x - owner.x) / d;
        p.fy = (p.y - owner.y) / d;
        owner.sprinting = false;
        this.emit({ type: 'steal', by: i });
        this.call(i, this.wonBack(p.team) ? 'winback' : 'tackle');
        this.stickBall();
        this.assignControl(true);
        return;
      }
    }
  }

  private keeperDistribution(): void {
    const o = this.ball.owner;
    if (o < 0 || this.players[o].role !== 0) return;
    this.keeperHold += DT;
    if (this.keeperHold > 0.9) {
      const team = this.teamOf(o);
      // Throw to the most open outfield teammate.
      let best = -1;
      let bestScore = -Infinity;
      for (let j = team * PLAYERS_PER_TEAM + 1; j < (team + 1) * PLAYERS_PER_TEAM; j++) {
        const q = this.players[j];
        let open = 10;
        for (const e of this.players) if (e.team !== team) open = Math.min(open, Math.hypot(e.x - q.x, e.y - q.y));
        const d = Math.hypot(q.x - this.players[o].x, q.y - this.players[o].y);
        const score = open - Math.max(0, d - 18) * 0.5;
        if (score > bestScore) {
          bestScore = score;
          best = j;
        }
      }
      // Far teammates get a lofted ball over the press, and so does anyone when an opponent could cut out
      // a ball rolled along the ground: a save stays ours until the keeper's throw comes down.
      const k = this.players[o];
      const q = this.players[best];
      const far = Math.hypot(q.x - k.x, q.y - k.y) > 20;
      const lx = q.x - k.x;
      const ly = q.y - k.y;
      const ll = lx * lx + ly * ly || 1;
      const inTheWay = this.players.some((e) => {
        if (e.team === k.team) return false;
        const s = Math.max(0, Math.min(1, ((e.x - k.x) * lx + (e.y - k.y) * ly) / ll));
        return Math.hypot(e.x - k.x, e.y - k.y) < 7 || Math.hypot(k.x + lx * s - e.x, k.y + ly * s - e.y) < 3;
      });
      this.pass(o, 0, 0, best, far || inTheWay);
      this.keeperHold = 0;
    }
  }

  // --- shots ----------------------------------------------------------------------------------

  private updateDuel(inputs: ReadonlyMap<number, Input>): void {
    const d = this.duel!;
    d.tick++;
    const defending = (1 - d.team) as Team;
    const keeper = this.players[this.keeperOf(defending)];

    if (d.dive === undefined) {
      if (d.keeperHuman) {
        for (const h of this.humans.values()) {
          if (h.team !== defending) continue;
          const dv = (inputs.get(h.slot) ?? NO_INPUT).dive;
          if (dv >= 0) {
            d.dive = dv >= 6 ? null : ZONES[dv];
            break;
          }
        }
      } else if (d.tick === Math.max(6, Math.round(d.ticks * 0.3))) d.dive = this.aiDive(d);
      if (d.dive === undefined && d.tick >= d.window) {
        // Time's up: a human keeper dives where their stick is pointing (or stays if it's centred).
        d.dive = null;
        for (const h of this.humans.values()) {
          if (h.team !== defending) continue;
          const inp = inputs.get(h.slot) ?? NO_INPUT;
          const mag = Math.hypot(inp.mx, inp.my);
          if (mag > 0.3) d.dive = { col: inp.mx > 0.35 ? 1 : inp.mx < -0.35 ? -1 : 0, row: mag >= SPRINT_AT ? 1 : 0 };
          break;
        }
      }
    }

    // Ball travels to the goal; players freeze (slow-motion moment).
    const k = Math.min(1, d.tick / d.ticks);
    this.ball.x = d.sx + (d.tx - d.sx) * k;
    this.ball.y = d.sy + (d.ty - d.sy) * k;
    this.ball.z = (d.zone.row ? 2.0 : 0.4) * Math.sin(k * Math.PI * 0.5) * (d.zone.row ? 1 : 0.6);
    if (d.dive !== undefined) {
      const tx = d.dive === null ? 0 : d.dive.col * (GOAL_HALF - 0.8);
      keeper.x += (tx - keeper.x) * 0.25;
      keeper.y += (d.ty - Math.sign(d.ty) * 0.6 - keeper.y) * 0.25;
    }

    if (d.tick >= d.ticks) {
      d.outcome = resolveDuel(d.area, d.zone, d.dive ?? null, d.power);
      if (d.outcome === 'goal') this.goalScored(d.team, d.shooter);
      else {
        this.emit({ type: 'save', by: this.keeperOf(defending) });
        this.fever.save(defending);
        const ki = this.keeperOf(defending);
        Object.assign(this.ball, { owner: ki, lastTouch: ki, passTarget: -1, vx: 0, vy: 0, z: 0, vz: 0, flying: false });
        this.keeperHold = 0;
        this.players[ki].protect = 1;
        this.state = 'play';
        this.stateT = 0;
        this.stickBall();
        this.assignControl(true);
      }
    }
  }

  /** Computer keeper guesses; harder difficulty reads shots better. */
  private aiDive(d: Duel): Zone {
    const base = d.area === 'long' ? 0.66 : d.area === 'danger' ? 0.5 : 0.3;
    // Harder shots are harder to read.
    const pCol = base + (this.cfg.difficulty - 1) * 0.1 - (d.power - 0.6) * 0.3;
    const col = this.rng.chance(pCol)
      ? d.zone.col
      : (([-1, 0, 1] as const).filter((c) => c !== d.zone.col)[this.rng.int(0, 1)] as -1 | 0 | 1);
    const row = this.rng.chance(0.6) ? d.zone.row : ((1 - d.zone.row) as 0 | 1);
    return { col, row };
  }

  private goalScored(team: Team, by: number): void {
    this.score[team]++;
    this.fever.goal(team);
    this.state = 'goal';
    this.stateT = 0;
    this.ball.owner = -1;
    this.ball.passTarget = -1;
    this.ball.vx = this.ball.vy = this.ball.vz = 0;
    this.ball.flying = false;
    this.kickoffTeam = (1 - team) as Team;
    // An own goal is still celebrated by the team that gets it: their striker takes the credit.
    this.lastGoal = { team, by: by >= 0 && this.teamOf(by) === team ? by : team * PLAYERS_PER_TEAM + 5 };
    this.emit({ type: 'goal', team, by });
  }
}

/**
 * Shot rules (from the original design, plus shot power):
 * - six-yard box ("impossible area"): always a goal;
 * - penalty box ("danger area"): keeper must match direction AND height;
 * - outside the box ("long area"): keeper must match direction; shots down the middle are
 *   saved, and so are weak (barely charged) shots, unless it's a full-power fireball.
 */
export function resolveDuel(area: ShotArea, zone: Zone, dive: Zone | null, power = 0.7): 'goal' | 'saved' {
  if (area === 'impossible') return 'goal';
  const k: Zone = dive ?? { col: 0, row: 0 };
  if (area === 'long') {
    if (power < 0.45) return 'saved';
    if (zone.col === 0 && power < FIREBALL) return 'saved';
    return k.col === zone.col ? 'saved' : 'goal';
  }
  return k.col === zone.col && k.row === zone.row ? 'saved' : 'goal';
}
