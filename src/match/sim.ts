// The authoritative 7v7 match simulation. Runs on the host (or locally vs the computer).
// Fixed 60 Hz tick. Clients never run this: they only send inputs and draw snapshots.

import { Rng } from '../core/rng';
import { type Zone, ZONES } from '../duel/goal';
import { Shootout } from '../shootout/shootout';
import { type AiMove, aiThink, bestPass, type Brain, LUNGE_SPEED, newBrain, newPlan, onPass, type RunKind, type TeamPlan } from './ai';
import { Fever, FEVER_SPEED } from './fever';
import { pastLine, runLine } from './line';
import { lobTime, offstage, passTargetFor, throughBallFor } from './passing';
import { alongBend, MAX_BEND, postOf, postX, swipeIn } from './swipe';
import { caughtIn, Thread, TIE_SLOW, TIE_TIME } from './thread';
import { ATTACK_IDS, ATTACKS, DEFAULT_TACTICS, DEFENCE_IDS, EXTRA_IDS, type TeamTactics } from './tactics';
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
  GRAVITY,
} from './types';

export const WALK = 8.1;
export const SPRINT = 12.1;
/** In between: a computer player crossing the pitch in good time, without sprinting. */
export const STRIDE = 9;
/** Faster than this counts as sprinting flat out: it tires him, and he watches where he runs, not the ball. */
export const FLAT_OUT = 9.4;
/** A sprint with the ball is this much slower: a defender without it can catch the carrier. */
export const DRIBBLE_MULT = 0.87;
/** Top speed of your player when not sprinting (the computer moves at WALK)... */
export const JOG = 10;
/** ...and with the ball: slower, but still under a sprint with it. */
export const DRIBBLE_JOG = 8.5;
/** How fast (rad/s) a sprint can turn: wider than walking, which turns at once. Wider still with the ball. */
const SPRINT_TURN = 4.9;
const SPRINT_TURN_BALL = 3.3;
const PICKUP = 1.15;
/** The target man: how much further he reaches for a ball meant for him (m), and how much longer he can't be tackled after taking it (s). */
const CHEST = 0.55;
const HOLD_UP = 0.7;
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
/** Every ground pass travels at this speed (m/s), whatever the distance, until someone takes it. */
export const PASS_SPEED = 29;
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
const AI_ACCEL = [33, 40, 47];
/** How fast (rad/s) computer players turn to face something. */
const AI_TURN = 11;
/**
 * The cut: flick the stick back against your run with the ball and it is dragged away in the new direction,
 * out of reach of a tackle for a moment. This fast, for this long (seconds), then not again for a while.
 */
const CUT_SPEED = 10.6;
const CUT_TIME = 0.2;
const CUT_GUARD = 0.32;
const CUT_COOLDOWN = 1.3;
/** Seconds of flat-out sprinting that empty a computer player's legs, and of easing off that fill them again. */
const TIRE = 6;
const REST = 9;
/**
 * The sliding tackle (LONG without the ball): he throws himself at the ball, this fast at first and at the end, for
 * this long (seconds), with a leg out in front (m). About 4 m in all.
 */
const SLIDE_FAST = 17;
const SLIDE_SLOW = 9.3;
export const SLIDE_TIME = 0.28;
const SLIDE_LEG = 0.4;
/** Missed: he is on the ground, next to no speed and no tackle for this long (seconds), up again over the last part of it. */
const DOWN_TIME = 1.1;
const DOWN_UP = 0.35;
const DOWN_SPEED = 0.16;
/** He won it: just the time to get to his feet with the ball (seconds). */
const GET_UP = 0.4;
/** Beaten by a slide, a man takes this much longer to get going again (seconds). */
const FLOORED = 0.15;
/** Someone who has just got the ball is only safe from a slide while he has this much of his guard left (seconds). */
const SLIDE_GUARD = 0.2;
/** Pressed a moment too early (still off balance), a slide goes in as soon as it can, for this long (seconds). */
const SLIDE_WAIT = 0.2;
/**
 * The hop: flick the stick any way just before a tackle lands and he goes over it, ball and all. In the air this long
 * (seconds), this fast, safe a moment longer; then he is away at this much more than his usual pace for a while.
 */
export const HOP_TIME = 0.42;
const HOP_SPEED = 11.4;
const HOP_GUARD = 0.12;
const HOP_COOLDOWN = 1.6;
const HOP_DASH = 0.6;
const HOP_PACE = 1.12;
/** How high the ball goes with him (m). */
const HOP_BALL = 1.3;
/** Only in the last moment: no sooner than this before the tackle gets to him (seconds). */
const HOP_EARLY = 0.32;
/**
 * A flick: the stick this far from where it has been lately (about this many seconds). It counts for this long, in
 * case the tackle is just about to start. Wasted near an opponent, there is no other for a moment: no wriggling.
 */
const FLICK = 0.75;
const FLICK_MEMORY = 0.1;
const FLICK_KEEP = 0.16;
const FLICK_AGAIN = 0.5;
/** A tackle he could still hop over takes this long to get the ball once it is there (seconds): thumbs are late, screens too. */
const TOO_LATE = 0.075;
/** Chasing the ball he stretches for it (m), and finds this much extra pace once he is this close (m). */
const CHASE_LEG = 0.2;
const CHASE_BURST = 1.07;
const CHASE_NEAR = 6;
/** A shot is blocked by a defender this near its path (m), between these distances from the ball (m). */
const BLOCK_WIDTH = 0.62;
const BLOCK_NEAR = 0.9;
const BLOCK_FAR = 6;
/** A free kick: how far off they have to stay (m), the wall being right there, and a shot is stopped by it. */
const TEN_YARDS = 7;
const WALL_RANGE = 29;
const WALL_GAP = 1.15;
const WALL_WIDTH = 0.5;
/** Seconds: everybody stops for the whistle; then nobody plays it for a moment; and the most a human gets. */
const FOUL_STOP = 1.2;
const FREE_WAIT = 0.6;
const FREE_LIMIT = 12;
/** A shot with less than this behind it is a gift to the keeper from outside the box. */
const WEAK = 0.45;
/** Hit high and no harder than this, the ball goes over the wall. */
const LIFT = 0.86;
/**
 * A foul needs a tackle that starts behind the man (cosine to the way he faces: within 55 degrees of his
 * back), from further off than this (m). Any closer and he is near enough to play the ball: fair.
 */
const BACK = -0.57;
const FAR_OFF = 2.3;
/** And he is still behind him when he gets there (within 63 degrees). */
const STILL_BEHIND = -0.45;
/**
 * The computer's keeper, easy to hard: how often he reads the side of a shot from outside the box and from inside it,
 * and how much more often when it is weak or straight at him from outside. On hard he never lets one of those in.
 */
const KEEPER = [
  { long: 0.3, box: 0.2, gift: 0.2 },
  { long: 0.5, box: 0.37, gift: 0.27 },
  { long: 0.76, box: 0.6, gift: 1 },
];
/** This near the ball (m) the tackler has got to it: hard, but fair. */
const GOT_BALL = 1.6;
/** Seconds of celebration after a goal. */
const CELEBRATE = 3.4;
/** Seconds after the whistle before an idle human's kickoff is taken for them. */
const KICKOFF_AUTO = 5;

export interface MatchConfig {
  /** Match length in seconds of play. */
  duration: number;
  /** 0 easy, 1 normal, 2 hard (computer-controlled players). */
  difficulty: number;
  seed: number;
  /** How fast the computer's players are against the usual at that difficulty (1). */
  pace?: number;
  /** Tackles from behind that miss the ball are fouls (left out = yes). */
  fouls?: boolean;
  /** What the computer plays when it isn't chasing or protecting a result. Left out, it picks for itself. */
  plays?: TeamTactics;
}

/** A foul, from the whistle until the free kick (or the penalty) is taken. */
export interface FreeKick {
  team: Team;
  taker: number;
  x: number;
  y: number;
  penalty: boolean;
  /** Everybody is in position: it can be taken. */
  placed: boolean;
  wall: { i: number; x: number; y: number }[];
}

type Facing = { x: number; y: number; fx: number; fy: number };

/** Where `p` is round `o`: 1 right in front of him, -1 straight behind. */
const round = (p: { x: number; y: number }, o: Facing): number =>
  ((p.x - o.x) * o.fx + (p.y - o.y) * o.fy) / (Math.hypot(p.x - o.x, p.y - o.y) || 1);

/** Whether a tackle by `p` on `o` that starts now is a foul if it gets the man and not the ball: behind him, and not close. */
export function foulFrom(p: { x: number; y: number }, o: Facing): boolean {
  return Math.hypot(p.x - o.x, p.y - o.y) > FAR_OFF && round(p, o) < BACK;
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
  /** Seconds a slide he has asked for can still go in (see SLIDE_WAIT). */
  slide: number;
  /** A shot let go while our pass was still coming: struck first time when the ball arrives. */
  strike: { col: -1 | 0 | 1; high: boolean; power: number; bend: number } | null;
  /** Where the stick has been lately; a flick of it that still counts, and for how long; and seconds until the next one does. */
  calm: { x: number; y: number };
  flick: { x: number; y: number; t: number };
  flickCd: number;
  /** Seconds during which control won't switch on its own (after a manual switch). */
  lockSwitch: number;
  wasChasing: boolean;
}

/** Formation in team coordinates (attacking +y). Index = role. */
export const FORMATION: { x: number; y: number }[] = [
  { x: 0, y: -HALF_L + 1.4 },
  { x: -11, y: -24 },
  { x: 11, y: -24 },
  { x: -13.5, y: -7 },
  { x: 13.5, y: -7 },
  { x: 0, y: 8 },
  // Central midfielder, between the defenders and the wide men.
  { x: 0, y: -12.5 },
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
  /** A long through ball in the air: from where to where, the curve it flies, and how far into its time it is (seconds). */
  flight: { s: { x: number; y: number }; to: { x: number; y: number }; bend: number; t: number; dur: number } | null = null;
  /**
   * Who our pass is for, or -1: he goes to it by himself, whatever the stick says, until somebody has it. Played
   * into space or over the top (THROUGH, LONG, or both in one) he has to run after it.
   */
  runner = -1;
  intoSpace = false;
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
  freeKick: FreeKick | null = null;
  /** Who scored last, for the celebration. */
  lastGoal: { team: Team; by: number } | null = null;
  /** Per-player seconds left of a cut, and until the next one. */
  private readonly cutT: number[] = [];
  /** The sliding tackle: seconds left of it and which way it goes; and after a miss, seconds until he is up again. */
  readonly slideT: number[] = [];
  private readonly slideDir: { x: number; y: number }[] = [];
  readonly down: number[] = [];
  private readonly cutCd: number[] = [];
  /** Hopping over a tackle: seconds left in the air, and until he can again. */
  readonly hopT: number[] = [];
  private readonly hopCd: number[] = [];
  /** A tackle that has got to a human on the ball, and the seconds he has left to do something about it. */
  private landing: { by: number; on: number; slid: boolean; t: number } | null = null;
  /** The silk between those who have passed to each other (see thread.ts), and seconds left of being tied up in it. */
  readonly thread = new Thread();
  readonly tied: number[] = [];
  /** Computer players' legs, 1 = fresh: sprinting tires them, easing off brings them back (see tire). */
  readonly legs: number[] = [];
  /** Whose tackle, now going in, started from where it is a foul (see foulFrom). */
  private readonly reckless: boolean[] = [];
  /** Training: these stand where they are put, whatever happens. */
  readonly statues = new Set<number>();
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
        this.slideT.push(0);
        this.slideDir.push({ x: 0, y: 0 });
        this.down.push(0);
        this.cutCd.push(0);
        this.hopT.push(0);
        this.hopCd.push(0);
        this.tied.push(0);
      }
    }
    // The computer picks its own plans; possession is for seeing out a lead (see adaptTactics).
    const pick = (k: number): TeamTactics => {
      if (cfg.plays) return { ...cfg.plays };
      const n = (cfg.seed >>> 0) + k;
      return {
        style: n % 2 ? 'direct' : 'balanced',
        attack: ATTACK_IDS[1 + (Math.floor(n / 2) % (ATTACK_IDS.length - 1))],
        defence: cfg.difficulty === 0 ? 'standard' : DEFENCE_IDS[Math.floor(n / 6) % DEFENCE_IDS.length],
        // The best have something extra up their sleeve.
        extras: cfg.difficulty === 2 ? [EXTRA_IDS[Math.floor(n / 3) % EXTRA_IDS.length]] : [],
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
      slide: 0,
      strike: null,
      calm: { x: 0, y: 0 },
      flick: { x: 0, y: 0, t: 0 },
      flickCd: 0,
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
    this.freeKick = null;
    this.keeperHold = 0;
    this.kickoffWhistle = false;
    this.lastPasser = -1;
    this.passTo = null;
    this.flight = null;
    this.runner = -1;
    this.beyond.fill(0);
    this.lastGoal = null;
    this.legs.fill(1);
    this.cutT.fill(0);
    this.slideT.fill(0);
    this.down.fill(0);
    this.cutCd.fill(0);
    this.hopT.fill(0);
    this.hopCd.fill(0);
    this.landing = null;
    this.unravel();
    this.plans[0] = newPlan();
    this.plans[1] = newPlan();
    for (let i = 0; i < this.brain.length; i++) this.brain[i] = newBrain();
    for (const h of this.humans.values()) {
      h.charge = -1;
      h.passHold = -1;
      h.aim = null;
      h.slide = 0;
      h.flick.t = h.flickCd = 0;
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

  /**
   * Training: everybody to these places ([player, x, y, facing (+1 = up the pitch, -1 = down)]) and still, the ball at
   * the feet of `owner` (-1: lying at `ball`), and play on from here.
   */
  arrange(spots: readonly (readonly [number, number, number, number?])[], owner: number, ball?: { x: number; y: number }): void {
    this.setupKickoff(0);
    this.shootout = null;
    for (const [i, x, y, face] of spots)
      Object.assign(this.players[i], { x, y, vx: 0, vy: 0, fx: 0, fy: face ?? (this.teamOf(i) === 0 ? 1 : -1) });
    const o = owner >= 0 ? this.players[owner] : null;
    for (const p of this.players) p.protect = 0;
    Object.assign(this.ball, {
      owner,
      lastTouch: owner,
      x: o ? o.x + o.fx * 0.9 : (ball?.x ?? 0),
      y: o ? o.y + o.fy * 0.9 : (ball?.y ?? 0),
    });
    this.state = 'play';
    this.noPickup.fill(0);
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

  /** Training: this human plays that man, for now. */
  takeOver(h: Human, i: number): void {
    this.setControl(h, i);
    h.lockSwitch = 1e6;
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
    if (mine(h.controlled) && this.tied[h.controlled] <= 0 && (h.lockSwitch > 0 || this.chasing(h))) return h.controlled;
    let best = -1;
    let bestD = Infinity;
    for (let i = h.team * PLAYERS_PER_TEAM + 1; i < (h.team + 1) * PLAYERS_PER_TEAM; i++) {
      if (taken.has(i)) continue;
      const p = this.players[i];
      // Somebody who is tied up is the last one you want to be.
      const d = Math.hypot(p.x - b.x, p.y - b.y) + (this.tied[i] > 0 ? 9 : 0);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    const cur = h.controlled;
    if (!force && mine(cur) && this.tied[cur] <= 0) {
      // Hysteresis: only switch when someone is clearly closer, so control doesn't flicker.
      const cp = this.players[cur];
      const cd = Math.hypot(cp.x - b.x, cp.y - b.y);
      if (cd < bestD + 4) return cur;
    }
    return best;
  }

  /** SHOOT pressed without the ball: take the teammate nearest the ball (the next nearest if that's you already). */
  private switchPlayer(h: Human): void {
    const b = this.ball;
    const taken = new Set<number>();
    for (const o of this.humans.values()) if (o !== h && o.controlled >= 0) taken.add(o.controlled);
    const mates: number[] = [];
    for (let j = h.team * PLAYERS_PER_TEAM + 1; j < (h.team + 1) * PLAYERS_PER_TEAM; j++)
      if (!taken.has(j) && !offstage(this.players[j])) mates.push(j);
    const dist = (j: number) => Math.hypot(this.players[j].x - b.x, this.players[j].y - b.y) + (this.tied[j] > 0 ? 9 : 0);
    mates.sort((a, c) => dist(a) - dist(c));
    const next = mates[0] === h.controlled && mates.length > 1 ? mates[1] : mates[0];
    if (next === undefined) return;
    this.setControl(h, next);
    h.lockSwitch = 1.5;
  }

  /** Whether a human is holding PASS without the ball, so their player runs at it. */
  chasing(h: Human): boolean {
    return h.passHold >= 0 && !h.passWithBall && this.possession() !== h.team;
  }

  /** Where a pass receiver goes to meet the ball: where a lofted ball comes down, else a step towards it. */
  receivePoint(): { x: number; y: number } {
    if (this.passTo) return { ...this.passTo };
    if (this.flight) return { ...this.flight.to };
    const b = this.ball;
    let t = 0.25;
    if (b.z > 0.05 || b.vz > 0) t = (b.vz + Math.sqrt(b.vz * b.vz + 2 * GRAVITY * b.z)) / GRAVITY;
    return {
      x: Math.max(-HALF_W + 1, Math.min(HALF_W - 1, b.x + b.vx * t)),
      y: Math.max(-HALF_L + 1, Math.min(HALF_L - 1, b.y + b.vy * t)),
    };
  }

  /** Where the man running onto the ball should run to: the spot it is played to, and once it is near him, to meet it. */
  meetPoint(i: number): { x: number; y: number } {
    const b = this.ball;
    if (this.passTo || this.flight || b.flying) return this.receivePoint();
    const p = this.players[i];
    const t = Math.hypot(b.x - p.x, b.y - p.y) / (SPRINT + Math.hypot(b.vx, b.vy));
    return {
      x: Math.max(-HALF_W + 0.5, Math.min(HALF_W - 0.5, b.x + b.vx * t)),
      y: Math.max(-HALF_L + 0.5, Math.min(HALF_L - 0.5, b.y + b.vy * t)),
    };
  }

  // --- actions ---------------------------------------------------------------------------------

  kick(i: number, vx: number, vy: number, passTarget = -1, vz = 0): void {
    const b = this.ball;
    this.passTo = null;
    this.flight = null;
    this.runner = passTarget;
    this.intoSpace = false;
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
    if (target < 0) return;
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
    this.intoSpace = lofted;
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
    const pace = Math.max(28, Math.min(45, (zip * d) / (Math.hypot(x - q.x, y - q.y) / SPRINT + slow)));
    this.passRun = { x: 0, y: 0 };
    this.passRunKind = 'behind';
    this.passTick = this.tick;
    this.lastPasser = i;
    this.volley = false;
    this.kick(i, ((x - b.x) / d) * pace, ((y - b.y) / d) * pace, to);
    this.passTo = { x, y };
    this.intoSpace = true;
    this.passPace = pace;
    this.passLength = d;
    this.passWait = 0;
    this.emit({ type: 'pass', from: i, to });
    onPass(this, i, to);
  }

  /** Long and through in one: over everybody, bending a little if it was drawn that way, into space for a teammate to run onto. */
  longThrough(i: number, dx: number, dy: number, bend: number): void {
    const { to, x, y } = throughBallFor(this.players, i, dx, dy, (j) => this.isRunning(j), true);
    if (to < 0) return;
    const b = this.ball;
    const s = { x: b.x, y: b.y };
    const dur = lobTime(Math.hypot(x - s.x, y - s.y));
    const first = alongBend(s, { x, y }, bend, 1 / (dur * 60));
    this.passRun = { x: 0, y: 0 };
    this.passRunKind = 'behind';
    this.passTick = this.tick;
    this.lastPasser = i;
    this.volley = false;
    this.kick(i, (first.x - s.x) * 60, (first.y - s.y) * 60, to, (GRAVITY * dur) / 2);
    this.flight = { s, to: { x, y }, bend, t: 0, dur };
    this.intoSpace = true;
    this.emit({ type: 'pass', from: i, to });
    onPass(this, i, to);
  }

  /**
   * A sliding tackle: he throws himself a short way at the ball, and is committed to it. Gets there and it is his
   * (see tackles); misses and he is left on the ground. False if he can't: our ball, in the air, or off balance.
   */
  slide(i: number): boolean {
    const p = this.players[i];
    const b = this.ball;
    if (
      this.state !== 'play' ||
      b.flying ||
      this.possession() === p.team ||
      (b.owner < 0 && b.passTarget < 0 && b.lastTouch >= 0 && this.teamOf(b.lastTouch) === p.team)
    )
      return false;
    if (this.slideT[i] > 0 || this.down[i] > 0 || p.stun > 0 || p.tackleCd > 0 || p.role === 0 || this.tied[i] > 0) return false;
    // At where the ball will be when he gets there.
    const o = b.owner >= 0 ? this.players[b.owner] : null;
    const at = o ?? b;
    const lead = Math.min(SLIDE_TIME, Math.hypot(at.x - p.x, at.y - p.y) / (SLIDE_FAST * 1.4));
    const dx = at.x + at.vx * lead - p.x;
    const dy = at.y + at.vy * lead - p.y;
    const d = Math.hypot(dx, dy) || 1;
    this.slideDir[i] = { x: dx / d, y: dy / d };
    this.slideT[i] = SLIDE_TIME;
    this.goesIn(i);
    this.emit({ type: 'lunge', by: i });
    return true;
  }

  /** A slide or a lunge starts: from here it is decided whether it can be a foul. */
  goesIn(i: number): void {
    const o = this.ball.owner;
    this.reckless[i] = o >= 0 && foulFrom(this.players[i], this.players[o]);
  }

  /** How much further than usual a player reaches for the ball: a leg out, sliding or chasing it down. */
  private stretch(i: number): number {
    if (this.slideT[i] > 0) return SLIDE_LEG;
    const h = this.humans.get(this.players[i].human);
    return h && this.chasing(h) ? CHASE_LEG : 0;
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

  /** Seconds until a tackle that somebody has thrown himself into (or is crouching for) gets to player i, or Infinity. */
  tackleDue(i: number): number {
    const p = this.players[i];
    let due = Infinity;
    this.players.forEach((q, j) => {
      if (q.team === p.team || q.stun > 0) return;
      const br = this.brain[j];
      const dx = p.x - q.x;
      const dy = p.y - q.y;
      const d = Math.hypot(dx, dy) || 1;
      const gap = Math.max(0, d - TACKLE);
      const slide = this.slideT[j] > 0;
      if (slide || br.lunge > 0) {
        const [x, y] = slide ? [this.slideDir[j].x, this.slideDir[j].y] : [br.lx, br.ly];
        // Going past him, or falling short.
        if (gap > 0 && (x * dx + y * dy) / d < 0.3) return;
        const t = gap / (slide ? SLIDE_FAST : LUNGE_SPEED);
        if (t < (slide ? this.slideT[j] : br.lunge) + 0.1) due = Math.min(due, t);
      } else if (br.windup > 0 && d < 4.2) due = Math.min(due, br.windup + gap / LUNGE_SPEED);
    });
    return due;
  }

  /** Over the tackle, that way, with the ball. False if he can't: no ball, or he has only just done it. */
  hop(i: number, dx: number, dy: number): boolean {
    if (this.ball.owner !== i || this.hopT[i] > 0 || this.hopCd[i] > 0) return false;
    const p = this.players[i];
    const l = Math.hypot(dx, dy) || 1;
    Object.assign(p, { fx: dx / l, fy: dy / l, sprinting: false, protect: Math.max(p.protect, HOP_TIME + HOP_GUARD) });
    this.cutT[i] = 0;
    this.hopT[i] = HOP_TIME;
    this.hopCd[i] = HOP_COOLDOWN;
    this.call(i, 'hop');
    return true;
  }

  /** Watches the sticks for a flick, and if a tackle is about to land on that man, he hops over it. */
  private flicks(inputs: ReadonlyMap<number, Input>): void {
    for (const h of this.humans.values()) {
      const { mx, my } = inputs.get(h.slot) ?? NO_INPUT;
      const far = Math.hypot(mx - h.calm.x, my - h.calm.y);
      const k = 1 - Math.exp(-DT / FLICK_MEMORY);
      h.calm.x += (mx - h.calm.x) * k;
      h.calm.y += (my - h.calm.y) * k;
      h.flickCd = Math.max(0, h.flickCd - DT);
      const i = h.controlled;
      if (i < 0 || this.ball.owner !== i) {
        h.flick.t = 0;
        continue;
      }
      if (h.flick.t > 0) {
        h.flick.t = Math.max(0, h.flick.t - DT);
        if (h.flick.t <= 0 && this.crowded(i, 6)) h.flickCd = FLICK_AGAIN;
      } else if (h.flickCd <= 0 && far > FLICK && Math.hypot(mx, my) > 0.6) h.flick = { x: mx, y: my, t: FLICK_KEEP };
      if (h.flick.t > 0 && this.tackleDue(i) < HOP_EARLY && this.hop(i, h.flick.x, h.flick.y)) h.flick.t = 0;
    }
  }

  /** A pass has found its man: the thread goes on to him, and if that closes a loop, whoever is in it is tied up. */
  private spin(from: number, to: number): void {
    // (The keeper's throw is where a move starts, not part of the web.)
    if (this.players[from].role === 0) return this.thread.clear();
    const loop = this.thread.pass(from, to);
    const men = loop ? caughtIn(this.players, loop).filter((j) => this.tied[j] <= 0) : [];
    if (!loop || !men.length) return;
    for (const j of men) {
      this.tied[j] = TIE_TIME;
      this.slideT[j] = 0;
      Object.assign(this.brain[j], { windup: 0, lunge: 0, contain: 0 });
      this.players[j].sprinting = false;
    }
    this.thread.used();
    this.emit({ type: 'tie', loop, men });
    this.call(to, 'thread');
  }

  /** The ball is gone: no more threads, and nobody is held by one. */
  private unravel(): void {
    this.thread.clear();
    this.tied.fill(0);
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
    if (this.flight) return this.flight.dur - this.flight.t < 0.35;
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
  blocker(i: number, col: -1 | 0 | 1, power = 0.7, bend = 0, high = false): number {
    const p = this.players[i];
    // From a free kick there is no way through the wall, however hard: round it, or over it.
    const free = this.freeKick !== null;
    if (free ? high && power < LIFT : power >= FIREBALL || shotArea(p.team, p.x, p.y) === 'impossible') return -1;
    const far = free ? TEN_YARDS + 1.2 : BLOCK_FAR;
    const width = free ? WALL_WIDTH : BLOCK_WIDTH;
    const b = this.ball;
    const dx = postX(col) - b.x;
    const dy = attackGoalY(p.team) - b.y;
    const d = Math.hypot(dx, dy) || 1;
    if (bend) {
      // Along the curve: a bent shot goes round the man in front, if it bends enough.
      const t = { x: b.x + dx, y: b.y + dy };
      for (let s = BLOCK_NEAR; s < Math.min(far, d); s += 0.3) {
        const at = alongBend(b, t, bend, s / d);
        const j = this.players.findIndex(
          (e) => e.team !== p.team && e.role !== 0 && e.stun <= 0 && Math.hypot(e.x - at.x, e.y - at.y) < width,
        );
        if (j >= 0) return j;
      }
      return -1;
    }
    let hit = -1;
    let first: number = far;
    this.players.forEach((e, j) => {
      if (e.team === p.team || e.role === 0 || e.stun > 0) return;
      const along = ((e.x - b.x) * dx + (e.y - b.y) * dy) / d;
      if (along < BLOCK_NEAR || along > first) return;
      if (Math.abs((e.x - b.x) * dy - (e.y - b.y) * dx) / d < width) [first, hit] = [along, j];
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
  shoot(i: number, col: -1 | 0 | 1, high: boolean, power = 0.7, bend = 0): boolean {
    const p = this.players[i];
    const area = shotArea(p.team, p.x, p.y);
    if (area === 'own') return false;
    this.runner = -1;
    // In fever every shot is a fireball.
    if (this.fever.on(p.team)) power = 1;
    const blocked = this.blocker(i, col, power, bend, high);
    if (blocked >= 0) {
      this.blockShot(i, blocked);
      return true;
    }
    const zone: Zone = { col, row: high ? 1 : 0 };
    // A keeper caught far off his line has less time to get to it.
    const kp = this.players[this.keeperOf((1 - p.team) as Team)];
    const caught = Math.min(0.4, Math.max(0, HALF_L - Math.abs(kp.y) - 6) * 0.05);
    const tx = postX(col) + (this.rng.next() - 0.5) * 0.4;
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
      bend,
      tick: 0,
      power,
      ticks,
      window: Math.min(ticks, Math.max(11, Math.round(ticks * 0.9 * (1 - caught)))),
      caught,
      dive: undefined,
      keeperHuman: this.teamHasHuman(defending),
      outcome: null,
    };
    this.passTo = null;
    this.flight = null;
    this.ball.owner = -1;
    this.ball.passTarget = -1;
    this.ball.lastTouch = i;
    this.ball.vz = 0;
    this.ball.flying = false;
    this.state = 'duel';
    this.stateT = 0;
    this.unravel();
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
        this.thread.tick(this.players, DT);
        this.flicks(inputs);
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
      case 'freekick':
        this.stepFreeKick(inputs);
        break;
      case 'penalty':
        this.shootout!.step(inputs, (slot) => (inputs.get(slot)?.shoot ?? false) && !this.humans.get(slot)?.prev.shoot);
        if (this.shootout!.done) this.afterPenalty();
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
    this.shootout = new Shootout(this.rng, this.cfg.difficulty, (team) => this.slotsOf(team));
    this.state = 'shootout';
    this.stateT = 0;
  }

  /** A team's human slots, in order. */
  private slotsOf(team: Team): number[] {
    return [...this.humans.values()]
      .filter((h) => h.team === team)
      .map((h) => h.slot)
      .sort((a, b) => a - b);
  }

  // --- fouls ---------------------------------------------------------------------------------------

  /** Player `by` has gone through the back of `on`: a free kick where he was, or a penalty in the box. */
  foul(by: number, on: number): void {
    const o = this.players[on];
    const area = shotArea(o.team, o.x, o.y);
    this.whistleFor(o.team, on, o.x, o.y, area === 'danger' || area === 'impossible');
    this.slideT[by] = 0;
    this.brain[by].lunge = 0;
    this.emit({ type: 'foul', by, on, penalty: this.freeKick!.penalty });
  }

  /** Stops the match for a free kick (or a penalty) to `team`, taken by `taker`. */
  whistleFor(team: Team, taker: number, x: number, y: number, penalty: boolean): void {
    this.freeKick = {
      team,
      taker,
      x: Math.max(-HALF_W + 1.5, Math.min(HALF_W - 1.5, x)),
      y: Math.max(-HALF_L + 2, Math.min(HALF_L - 2, y)),
      penalty,
      placed: false,
      wall: [],
    };
    this.state = 'freekick';
    this.stateT = 0;
    this.hopT.fill(0);
    this.landing = null;
    this.unravel();
    this.passTo = null;
    this.flight = null;
    this.runner = -1;
    Object.assign(this.ball, { owner: taker, lastTouch: taker, passTarget: -1, vx: 0, vy: 0, z: 0, vz: 0, flying: false });
    this.emit({ type: 'whistle', long: false });
  }

  private stepFreeKick(inputs: ReadonlyMap<number, Input>): void {
    const f = this.freeKick!;
    if (!f.placed) {
      // The whistle: everybody pulls up where he is.
      for (const p of this.players) {
        if (offstage(p)) continue;
        p.vx *= 0.86;
        p.vy *= 0.86;
        p.x = Math.max(-HALF_W + PLAYER_R, Math.min(HALF_W - PLAYER_R, p.x + p.vx * DT));
        p.y = Math.max(-HALF_L + PLAYER_R, Math.min(HALF_L - PLAYER_R, p.y + p.vy * DT));
      }
      if (this.stateT < FOUL_STOP) return;
      if (f.penalty) this.startPenalty(f.team);
      else this.placeFreeKick();
      return;
    }
    const taker = this.players[f.taker];
    const human = taker.human >= 0;
    if (this.stateT > FREE_WAIT && this.stateT - DT <= FREE_WAIT) this.emit({ type: 'whistle', long: false });
    if (this.stateT > FREE_WAIT) {
      if (human) this.handleHumanActions(inputs);
      if (this.ball.owner === f.taker && this.stateT > (human ? FREE_LIMIT : 1.7)) this.computerFreeKick(f, !human);
    }
    if (this.state !== 'freekick' || this.ball.owner !== f.taker) {
      // Played: the wall is just defenders again.
      this.freeKick = null;
      if (this.state === 'freekick') {
        this.state = 'play';
        this.stateT = 0;
      }
      this.noPickup[f.taker] = Math.max(this.noPickup[f.taker], 0.4);
      return;
    }
    const at = { x: taker.x, y: taker.y, fx: taker.fx, fy: taker.fy };
    this.movePlayers(inputs, false);
    Object.assign(taker, at, { vx: 0, vy: 0, protect: 1, stun: 0 });
    for (const w of f.wall) Object.assign(this.players[w.i], { x: w.x, y: w.y, vx: 0, vy: 0 });
    // Nobody of theirs comes near.
    for (const p of this.players) {
      if (p.team === f.team || p.role === 0) continue;
      const d = Math.hypot(p.x - f.x, p.y - f.y) || 1;
      if (d >= TEN_YARDS) continue;
      p.x = f.x + ((p.x - f.x) / d) * TEN_YARDS;
      p.y = f.y + ((p.y - f.y) / d) * TEN_YARDS;
    }
  }

  /** The ball on the spot, the taker behind it, the others back; and a wall if it is near enough to shoot. */
  private placeFreeKick(): void {
    const f = this.freeKick!;
    f.placed = true;
    this.stateT = 0;
    const goalY = attackGoalY(f.team);
    const far = Math.hypot(f.x, goalY - f.y) || 1;
    const gx = -f.x / far;
    const gy = (goalY - f.y) / far;
    this.slideT.fill(0);
    this.down.fill(0);
    this.noPickup.fill(0);
    for (const h of this.humans.values()) Object.assign(h, { charge: -1, aim: null, strike: null, slide: 0, passHold: -1 });
    for (const [i, p] of this.players.entries()) {
      Object.assign(p, { vx: 0, vy: 0, stun: 0, tackleCd: 0, protect: 0, sprinting: false });
      if (p.role === 0 || i === f.taker) continue;
      const near = p.team === f.team ? 4.5 : TEN_YARDS + 0.5;
      const d = Math.hypot(p.x - f.x, p.y - f.y);
      if (d >= near) continue;
      // Straight back from it, towards their own goal if they are standing right on it.
      const [ux, uy] = d > 0.3 ? [(p.x - f.x) / d, (p.y - f.y) / d] : p.team === f.team ? [-gx, -gy] : [gx, gy];
      p.x = Math.max(-HALF_W + 1, Math.min(HALF_W - 1, f.x + ux * near));
      p.y = Math.max(-HALF_L + 1, Math.min(HALF_L - 1, f.y + uy * near));
    }
    const t = this.players[f.taker];
    Object.assign(t, { x: f.x - gx * 0.9, y: f.y - gy * 0.9, fx: gx, fy: gy, protect: 1 });
    Object.assign(this.ball, { x: f.x, y: f.y, vx: 0, vy: 0, owner: f.taker, lastTouch: f.taker });
    if (far < WALL_RANGE) {
      const n = far < 21 ? 3 : 2;
      const wx = f.x + gx * TEN_YARDS;
      const wy = f.y + gy * TEN_YARDS;
      const men = this.players
        .map((p, i) => ({ i, d: Math.hypot(p.x - wx, p.y - wy), ok: p.team !== f.team && p.role !== 0 && p.human < 0 }))
        .filter((m) => m.ok)
        .sort((a, b) => a.d - b.d)
        .slice(0, n);
      f.wall = men.map(({ i }, k) => {
        const off = (k - (men.length - 1) / 2) * WALL_GAP;
        return { i, x: wx - gy * off, y: wy + gx * off };
      });
      for (const w of f.wall) Object.assign(this.players[w.i], { x: w.x, y: w.y, fx: -gx, fy: -gy });
    }
    for (const plan of this.plans) plan.tick = -1e6;
    this.assignControl(true);
  }

  /** The computer takes it: at goal, round the wall or over it, if it is near enough; or else to a teammate. */
  private computerFreeKick(f: FreeKick, shoot: boolean): void {
    const far = Math.hypot(f.x, attackGoalY(f.team) - f.y);
    if (shoot && far < WALL_RANGE - 2 && this.rng.chance(0.75)) {
      const ways = ([-1, 1] as const).flatMap((col) => [
        ...[MAX_BEND, -MAX_BEND].map((bend) => ({ col, bend, high: this.rng.chance(0.5), power: 0.6 + this.rng.next() * 0.3 })),
        { col, bend: 0, high: true, power: 0.6 + this.rng.next() * 0.2 },
      ]);
      const on = ways.filter((w) => this.blocker(f.taker, w.col, w.power, w.bend, w.high) < 0);
      // Now and then he just hits the wall.
      const w = this.rng.chance(0.12) || !on.length ? ways[this.rng.int(0, ways.length - 1)] : on[this.rng.int(0, on.length - 1)];
      if (this.shoot(f.taker, w.col, w.high, w.power, w.bend)) return;
    }
    const to = bestPass(this, f.taker);
    this.pass(f.taker, 0, 0, to.j, to.j >= 0 && to.lofted);
    this.assignControl(true);
  }

  /** The one penalty for a foul in the box. */
  startPenalty(team: Team): void {
    this.freeKick = null;
    this.shootout = new Shootout(this.rng, this.cfg.difficulty, (t) => this.slotsOf(t), team);
    this.state = 'penalty';
    this.stateT = 0;
  }

  /** In: a goal, and a kick-off. Not in: the keeper has the ball, and on it goes. */
  private afterPenalty(): void {
    const { team, scored } = this.shootout!.rules.kicks[0];
    this.shootout = null;
    if (scored) {
      this.score[team]++;
      this.fever.goal(team);
      this.setupKickoff((1 - team) as Team);
      return;
    }
    const k = this.keeperOf((1 - team) as Team);
    Object.assign(this.players[k], { x: 0, y: attackGoalY(team) * (1 - 1.5 / HALF_L), vx: 0, vy: 0, fx: 0, fy: team === 0 ? -1 : 1 });
    Object.assign(this.ball, { owner: k, lastTouch: k, passTarget: -1, vx: 0, vy: 0, z: 0, vz: 0, flying: false });
    this.players[k].protect = 1;
    this.keeperHold = 0;
    this.state = 'play';
    this.stateT = 0;
    this.stickBall();
    this.assignControl(true);
  }

  /** Whether `i`, sliding or lunging and touching the man on the ball, has gone through the back of him without getting the ball. */
  private isFoul(i: number, o: number): boolean {
    if (this.cfg.fouls === false || this.players[o].role === 0) return false;
    if (this.slideT[i] <= 0 && this.brain[i].lunge <= 0) return false;
    const p = this.players[i];
    return this.reckless[i] && round(p, this.players[o]) < STILL_BEHIND && Math.hypot(this.ball.x - p.x, this.ball.y - p.y) > GOT_BALL;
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
      // Without the ball PASS, held, chases it (see chasing).
      if (pressed('pass')) {
        h.passHold = 0;
        h.passWithBall = mine;
      } else if (inp.pass && h.passHold >= 0) h.passHold += DT;
      else if (!inp.pass) h.passHold = -1;
      // Without the ball LONG is the sliding tackle.
      h.slide = kickoff || mine || receiving ? 0 : pressed('long') ? SLIDE_WAIT : Math.max(0, h.slide - DT);
      if (h.slide > 0 && this.slide(i)) {
        h.slide = 0;
        // He stays yours while he is at it, and for the start of the price of a miss.
        h.lockSwitch = Math.max(h.lockSwitch, SLIDE_TIME + 0.4);
      }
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
          h.strike = this.shotOf(h, inp);
          h.charge = -1;
        }
      } else if (mine) {
        if (h.charge < 0 && (pressed('pass') || play)) {
          const drag = play === 'long' ? swipeIn(inp) : null;
          if (play === 'through') this.through(i, inp.mx, inp.my);
          else if (drag) this.longThrough(i, drag.x, drag.y, drag.bend);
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
          const s = this.shotOf(h, inp);
          h.charge = -1;
          if (!this.shoot(i, s.col, s.high, s.power, s.bend)) this.emit({ type: 'bounce' });
          if (this.state !== 'play') return;
        }
      } else if (!kickoff && pressed('shoot') && this.possession() !== h.team) {
        // ...and SHOOT takes another player.
        this.switchPlayer(h);
      }
    }
  }

  /**
   * The shot a human has just let go of. Holding on gives the power, and the stick pushed to the edge goes high.
   * The stick picks the side, or a drag from the button does, and bends it.
   */
  private shotOf(h: Human, inp: Input): NonNullable<Human['strike']> {
    const drag = swipeIn(inp);
    return {
      col: drag ? postOf(drag) : inp.mx > 0.35 ? 1 : inp.mx < -0.35 ? -1 : 0,
      high: Math.hypot(inp.mx, inp.my) >= SPRINT_AT,
      power: chargeToPower(h.charge),
      bend: drag?.bend ?? 0,
    };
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
    const speedMult = ([0.92, 0.99, 1.06][this.cfg.difficulty] ?? 1) * (this.cfg.pace ?? 1);
    // Phase 1: everyone decides from the same snapshot of the world.
    const want: AiMove[] = new Array(this.players.length);
    for (const i of this.order()) {
      const p = this.players[i];
      p.tackleCd = Math.max(0, p.tackleCd - DT);
      p.protect = Math.max(0, p.protect - DT);
      this.noPickup[i] = Math.max(0, this.noPickup[i] - DT);
      this.cutCd[i] = Math.max(0, this.cutCd[i] - DT);
      this.hopCd[i] = Math.max(0, this.hopCd[i] - DT);
      this.beyond[i] = this.ball.owner !== i && pastLine(this.players, i, this.ball.y) ? this.beyond[i] + DT : 0;
      let dvx = 0;
      let dvy = 0;
      let burst = false;
      let look: AiMove['look'];
      if (this.statues.has(i)) {
        p.stun = 0;
      } else if (this.slideT[i] > 0) {
        // Mid-slide: nothing to be done about it now. It slows as it goes.
        const k = this.slideT[i] / SLIDE_TIME;
        const v = SLIDE_SLOW + (SLIDE_FAST - SLIDE_SLOW) * k;
        this.slideT[i] = Math.max(0, this.slideT[i] - DT);
        p.fx = this.slideDir[i].x;
        p.fy = this.slideDir[i].y;
        dvx = p.fx * v;
        dvy = p.fy * v;
        burst = true;
        p.sprinting = false;
        if (this.slideT[i] <= 0) this.down[i] = p.tackleCd = DOWN_TIME;
      } else if (this.hopT[i] > 0) {
        // In the air. The stick may still be on its way as he takes off: he goes where it ends up.
        const inp = this.hopT[i] > HOP_TIME - 0.08 ? inputs.get(p.human) : undefined;
        const mag = inp ? Math.hypot(inp.mx, inp.my) : 0;
        if (inp && mag > 0.6) Object.assign(p, { fx: inp.mx / mag, fy: inp.my / mag });
        this.hopT[i] = Math.max(0, this.hopT[i] - DT);
        dvx = p.fx * HOP_SPEED;
        dvy = p.fy * HOP_SPEED;
        burst = true;
      } else if (this.cutT[i] > 0) {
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
        if (h && h.wasChasing && !this.chasing(h) && !(this.runner === i && b.owner < 0)) {
          // Chase over: a sprint now follows the stick, not the chase direction.
          h.wasChasing = false;
          p.sprinting = false;
        }
        if (h && this.runner === i && b.owner < 0) {
          // The pass is for him: he goes to it by himself. The stick is his again once he has it.
          const r = this.meetPoint(i);
          const d = Math.hypot(r.x - p.x, r.y - p.y);
          const run = this.passRun;
          h.wasChasing = true;
          p.sprinting = this.intoSpace && d > 0.3;
          if (!this.intoSpace && Math.hypot(run.x, run.y) > 1.5) {
            // To feet, and on the run: it is aimed to meet him if he keeps going.
            dvx = run.x;
            dvy = run.y;
          } else if (d > 0.3) {
            const v = this.intoSpace ? SPRINT : WALK;
            dvx = ((r.x - p.x) / d) * v;
            dvy = ((r.y - p.y) / d) * v;
            if (this.intoSpace) {
              p.fx = dvx / v;
              p.fy = dvy / v;
            }
          }
        } else if (h && this.chasing(h)) {
          // PASS held off the ball: sprint at the ball (or whoever has it, or where it comes down) to win it back.
          const o = b.owner >= 0 ? this.players[b.owner] : null;
          const land = b.flying ? this.receivePoint() : null;
          // Not at his heels but across his path: the further off he is, the further ahead of him.
          const lead = o ? Math.max(0.08, Math.min(0.45, (Math.hypot(o.x - p.x, o.y - p.y) - 1) * 0.06)) : 0.3;
          const tx = o ? o.x + o.vx * lead : land ? land.x : b.x + b.vx * lead;
          const ty = o ? o.y + o.vy * lead : land ? land.y : b.y + b.vy * lead;
          const d = Math.hypot(tx - p.x, ty - p.y);
          h.wasChasing = true;
          if (d > 0.1) {
            p.sprinting = true;
            p.fx = (tx - p.x) / d;
            p.fy = (ty - p.y) / d;
            const pace = SPRINT * (o && d < CHASE_NEAR ? CHASE_BURST : 1);
            dvx = p.fx * pace;
            dvy = p.fy * pace;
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
      if (this.down[i] > 0) {
        // Missed: he has to pick himself up first.
        this.down[i] = Math.max(0, this.down[i] - DT);
        if (!burst) {
          const f = DOWN_SPEED + (1 - DOWN_SPEED) * Math.max(0, 1 - this.down[i] / DOWN_UP);
          dvx *= f;
          dvy *= f;
          p.sprinting = false;
        }
      }
      if (this.tied[i] > 0) {
        // Tied up: he drags himself along.
        this.tied[i] = Math.max(0, this.tied[i] - DT);
        dvx *= TIE_SLOW;
        dvy *= TIE_SLOW;
        burst = p.sprinting = false;
      }
      if (!burst && this.ball.owner === i && this.hopCd[i] > HOP_COOLDOWN - HOP_TIME - HOP_DASH) {
        // Down on the other side of him, and gone.
        dvx *= HOP_PACE;
        dvy *= HOP_PACE;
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
        if (look && sp < FLAT_OUT && this.ball.owner !== i) {
          tx = look.x - p.x;
          ty = look.y - p.y;
        }
        if (Math.hypot(tx, ty) > 0.4) this.turnTo(p, tx, ty, AI_TURN * DT);
      } else if (sp > 0.4 && p.stun <= 0 && !(p.human >= 0 && p.sprinting)) {
        p.fx = p.vx / sp;
        p.fy = p.vy / sp;
      }
      // (Those who are not in the exercise at all stand off the pitch.)
      if (this.statues.has(i)) continue;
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
        // (Nor is anybody in the way of a man in the air.)
        if (d > 0 && d < min && pa.stun <= 0 && pb.stun <= 0 && this.hopT[a] <= 0 && this.hopT[b] <= 0) {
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
    const hard = Math.hypot(p.vx, p.vy) > FLAT_OUT;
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
    b.x = Math.max(-HALF_W + 0.25, Math.min(HALF_W - 0.25, b.x));
    b.y = Math.max(-HALF_L + 0.25, Math.min(HALF_L - 0.25, b.y));
    b.vx = p.vx;
    b.vy = p.vy;
    const up = this.hopT[b.owner] / HOP_TIME;
    b.z = 4 * up * (1 - up) * HOP_BALL;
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
        if (this.flight) {
          // Down in space: from here it rolls on for its runner.
          this.flight = null;
          this.passPace = 11;
        }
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
    } else if (this.flight) {
      // A long through ball flies its curve.
      const f = this.flight;
      f.t += DT;
      const at = alongBend(f.s, f.to, f.bend, Math.min(1, f.t / f.dur));
      b.vx = (Math.max(-HALF_W + 0.5, Math.min(HALF_W - 0.5, at.x)) - b.x) / DT;
      b.vy = (at.y - b.y) / DT;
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
      const reach =
        p.role === 0
          ? PICKUP + 0.4
          : (passTeam >= 0 && this.teamOf(i) !== passTeam ? CUT_OUT : PICKUP + (this.holdsUp(i) ? CHEST : 0)) +
            (this.slideT[i] > 0 ? SLIDE_LEG : 0);
      if (d < reach && d < bestD + (reach > PICKUP ? reach - PICKUP : 0)) {
        bestD = d;
        best = i;
      }
    }
    if (best >= 0) {
      const passer = b.lastTouch;
      const mine = this.teamOf(best);
      if (passer >= 0 && this.teamOf(passer) !== mine) {
        this.fever.lost(this.teamOf(passer));
        this.unravel();
      } else if (b.passTarget === best && passer >= 0) {
        this.fever.pass(mine, passer, best);
        this.spin(passer, best);
      }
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
      this.runner = -1;
      const holds = this.holdsUp(best);
      b.owner = best;
      b.passTarget = -1;
      b.lastTouch = best;
      this.players[best].protect = STEAL_GUARD + (holds ? HOLD_UP : 0);
      // Whoever has the ball can always run with it.
      this.players[best].stun = 0;
      this.slideT[best] = this.down[best] = 0;
      // The computer takes a touch to control it before choosing: a longer one with a man right on him.
      this.aiTimer[best] = this.crowded(best, 2.2) ? FIRST_TOUCH * 1.8 : FIRST_TOUCH;
      if (this.players[best].role === 0) this.keeperHold = 0;
      this.stickBall();
      this.assignControl(true);
    }
  }

  /** The target man, back to goal, with a ball for him: he is hard to beat to it, and hard to take it off. */
  private holdsUp(i: number): boolean {
    const p = this.players[i];
    return p.role === 5 && this.ball.passTarget === i && ATTACKS[this.tactics[p.team].attack].target;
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
    if (!this.shoot(b.passTarget, s.col, s.high, s.power, s.bend)) {
      this.emit({ type: 'bounce' });
      return false;
    }
    if (this.inDuel()) this.call(this.duel!.shooter, 'volley');
    return true;
  }

  /** Whether a pressing team is winning the ball straight back after losing it. */
  private wonBack(team: Team): boolean {
    const plan = this.plans[team];
    const t = this.tactics[team];
    return (t.defence === 'press' || t.extras.includes('swarm')) && plan.won && (this.tick - plan.turn) * DT < 4;
  }

  private tackles(): void {
    const o = this.ball.owner;
    if (o < 0 || this.hopT[o] > 0 || this.landing?.on !== o) this.landing = null;
    // (In the air he is over the top of them all.)
    if (o < 0 || this.hopT[o] > 0) return;
    if (this.landing && (this.landing.t -= DT) <= 0) return this.winBall(this.landing.by, o, this.landing.slid);
    const owner = this.players[o];
    const guarded = owner.protect > 0 || owner.role === 0;
    // A slide gets through sooner, but never through a cut.
    const cutting = this.cutCd[o] > CUT_COOLDOWN - CUT_GUARD;
    const slideOff = owner.role === 0 || cutting || owner.protect > SLIDE_GUARD;
    for (const i of this.order()) {
      const p = this.players[i];
      if (p.team === owner.team || this.tied[i] > 0) continue;
      const touching = Math.hypot(p.x - owner.x, p.y - owner.y) < TACKLE + this.stretch(i);
      if (p.tackleCd > 0) {
        // Still leaning on the carrier: the wait doesn't run out until they step away.
        if (touching) p.tackleCd = Math.max(p.tackleCd, DT * 2);
        continue;
      }
      if (touching && this.isFoul(i, o)) {
        this.foul(i, o);
        return;
      }
      if (touching && !(this.slideT[i] > 0 ? slideOff : guarded)) {
        const slid = this.slideT[i] > 0;
        const h = this.humans.get(owner.human);
        if (h && h.flickCd <= 0 && this.hopCd[o] <= 0 && (slid || this.brain[i].lunge > 0)) {
          // Thrown himself into it, and there is still time to hop over him: just.
          this.landing ??= { by: i, on: o, slid, t: TOO_LATE };
          return;
        }
        return this.winBall(i, o, slid);
      }
    }
  }

  /** A touch takes the ball. The loser just stops for a moment: no shove. */
  private winBall(i: number, o: number, slid: boolean): void {
    const p = this.players[i];
    const owner = this.players[o];
    this.landing = null;
    this.fever.lost(owner.team);
    this.unravel();
    this.ball.owner = i;
    this.ball.lastTouch = i;
    p.protect = STEAL_GUARD;
    p.tackleCd = 0;
    this.aiTimer[i] = FIRST_TOUCH;
    // The loser can't touch the ball for a moment (no tackle, no picking up a pass): the winner gets away.
    const late = slid ? FLOORED : 0;
    this.slideT[i] = 0;
    this.down[i] = slid ? GET_UP : 0;
    owner.tackleCd = RETACKLE + late;
    this.noPickup[o] = RETACKLE + late;
    owner.vx = 0;
    owner.vy = 0;
    owner.stun = STUN + late;
    p.stun = 0;
    // The winner turns away with the ball instead of leaving it at the loser's feet.
    // If they keep running at the loser, they go straight through (see movePlayers).
    const d = Math.hypot(p.x - owner.x, p.y - owner.y) || 1;
    p.fx = (p.x - owner.x) / d;
    p.fy = (p.y - owner.y) / d;
    owner.sprinting = false;
    this.emit({ type: 'steal', by: i });
    this.call(i, slid ? 'slide' : this.wonBack(p.team) ? 'winback' : 'tackle');
    this.stickBall();
    this.assignControl(true);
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
    const at = alongBend({ x: d.sx, y: d.sy }, { x: d.tx, y: d.ty }, d.bend, k);
    this.ball.x = Math.max(-HALF_W + 0.25, Math.min(HALF_W - 0.25, at.x));
    this.ball.y = Math.max(-HALF_L, Math.min(HALF_L, at.y));
    this.ball.z = (d.zone.row ? 2.0 : 0.4) * Math.sin(k * Math.PI * 0.5) * (d.zone.row ? 1 : 0.6);
    if (d.dive !== undefined) {
      const tx = d.dive === null ? 0 : d.dive.col * (GOAL_HALF - 0.8);
      keeper.x += (tx - keeper.x) * 0.25;
      keeper.y += (d.ty - Math.sign(d.ty) * 0.6 - keeper.y) * 0.25;
    }

    if (d.tick >= d.ticks) {
      d.outcome = resolveDuel(d.area, d.zone, d.dive ?? null, d.power, d.keeperHuman || this.cfg.difficulty === 2);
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
    const k = KEEPER[this.cfg.difficulty];
    const gift = d.area === 'long' && d.power < FIREBALL && (d.power < WEAK || d.zone.col === 0);
    const base = d.area === 'long' ? k.long + (gift ? k.gift : 0) : k.box;
    // Harder shots are harder to read, and so are bent ones.
    const pCol = base - (d.power - 0.6) * 0.3 - (Math.abs(d.bend) / MAX_BEND) * 0.1 - d.caught * 0.6;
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
 *   saved, and so are weak (barely charged) shots, unless it's a full-power fireball. An easy or normal
 *   computer keeper isn't that `safe`: if he dives the wrong way, those go in too.
 */
export function resolveDuel(area: ShotArea, zone: Zone, dive: Zone | null, power = 0.7, safe = true): 'goal' | 'saved' {
  if (area === 'impossible') return 'goal';
  const k: Zone = dive ?? { col: 0, row: 0 };
  if (area === 'long') {
    if (safe && power < WEAK) return 'saved';
    if (safe && zone.col === 0 && power < FIREBALL) return 'saved';
    return k.col === zone.col ? 'saved' : 'goal';
  }
  return k.col === zone.col && k.row === zone.row ? 'saved' : 'goal';
}
