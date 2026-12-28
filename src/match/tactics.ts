// A team's tactics come in three layers that work together, and extras on top:
//   style    how it keeps and moves the ball in general (balanced, possession, direct)
//   attack   how it makes chances (wing play, give & go, ...), or 'standard' for no special plan
//   defence  what it does without the ball (high press, low block, ...), or 'standard'
//   extras   any number of advanced instructions (fast break, high line, ...) that work with all of the above
// Every outfield player has a fixed role (shirt number) and the style gives that role a job: where it
// lives relative to the ball, how far it looks around for open space, how close it comes to the man on
// the ball and how keen it is to run in behind. The attack plan then reshapes those jobs.
// Team coordinates throughout: the team attacks +y, x < 0 is its left.

import { HALF_L } from './types';

export type Tactic = 'balanced' | 'possession' | 'direct';
export const TACTIC_IDS: readonly Tactic[] = ['balanced', 'possession', 'direct'];

/** Shirt numbers by role: 1 keeper, 2 and 3 defenders, 4 central midfielder, 5 and 6 wingers, 7 striker. */
export const SHIRT = [1, 2, 3, 5, 6, 7, 4] as const;
/** What each role is called, by role. */
export const ROLE_NAME = ['Keeper', 'Left back', 'Right back', 'Left wing', 'Right wing', 'Striker', 'Midfielder'] as const;

export interface Job {
  /** Lane across the pitch (m). */
  x: number;
  /** How far the lane slides towards the ball (0 = keeps its lane, 1 = follows the ball). */
  follow: number;
  /** Preferred depth relative to the ball (m, + = nearer the goal we attack), and its limits. */
  ahead: number;
  min: number;
  max: number;
  /** Highest point up the pitch the role goes to (team y). */
  top: number;
  /** How far (m) it looks around its spot for open space. */
  roam: number;
  /** Closest it comes to the man on the ball (m), so it never crowds him. */
  near: number;
  /** 0..1: how keen it is to run in behind the defence. */
  runs: number;
  /** Stays behind the ball against the counter-attack. */
  rest?: boolean;
  /** A defender on the ball's side pushes up this much further (m). */
  overlap?: number;
  /** With the ball on the other side he stays out here (m from the middle), high up the pitch: free for the switch. */
  weak?: number;
  /** A defender who bombs on: past the ball on its side, level with it on the other. */
  fly?: boolean;
}

export interface TacticDef {
  id: Tactic;
  name: string;
  blurb: string;
  /** By role; the keeper (0) has no job. */
  jobs: readonly (Job | null)[];
  /** Teammates closer than this push each other apart (m): the pitch never feels crowded. */
  space: number;
  /** Farthest it is worth being from the man on the ball (m). */
  far: number;
  /** What a good spot is worth: space around it, a clear passing lane, ground gained, a sight of goal. */
  w: { open: number; lane: number; prog: number; goal: number };
  /** At most this many players run in behind at once. */
  runners: number;
  /** On the ball (computer): how good a pass must be before it is played (lower = sooner). */
  passEager: number;
  /** How much a pass is worth per metre it gains. */
  passForward: number;
  /** Extra worth of a through ball to a player running in behind. */
  through: number;
  /** Whether long balls over the defence are played. */
  loft: boolean;
}

/** Mirrors a left-side job for the right side. */
const mirror = (j: Job): Job => ({ ...j, x: -j.x });

function jobs(back: Job, wing: Job, striker: Job, mid: Job): (Job | null)[] {
  return [null, back, mirror(back), wing, mirror(wing), striker, mid];
}

export const TACTICS: Record<Tactic, TacticDef> = {
  balanced: {
    id: 'balanced',
    name: 'Balanced',
    blurb: '5 and 6 keep the width, the 4 supports, the 7 picks the moment to run in behind.',
    jobs: jobs(
      { x: -12.5, follow: 0.18, ahead: -11, min: -19.5, max: -4, top: 10, roam: 4.5, near: 10, runs: 0, rest: true, overlap: 5 },
      { x: -17.5, follow: 0.15, ahead: 7.5, min: -1, max: 18.5, top: HALF_L - 8, roam: 6.5, near: 12, runs: 0.55 },
      { x: 0, follow: 0.21, ahead: 13.5, min: 4, max: 25, top: HALF_L - 6, roam: 6.5, near: 13, runs: 0.8 },
      { x: 0, follow: 0.21, ahead: -6, min: -12, max: 2, top: 19.5, roam: 6.5, near: 8.5, runs: 0.1 },
    ),
    space: 12,
    far: 31,
    w: { open: 0.8, lane: 0.6, prog: 0.5, goal: 1.5 },
    runners: 1,
    passEager: 4.5,
    passForward: 0.22,
    through: 1.5,
    loft: false,
  },
  possession: {
    id: 'possession',
    name: 'Possession',
    blurb: 'Short passes: everyone comes close to show for the ball, 2 and 3 push up.',
    jobs: jobs(
      { x: -15.5, follow: 0.18, ahead: -6, min: -14, max: -1, top: 15, roam: 4.5, near: 8.5, runs: 0, rest: true, overlap: 8 },
      { x: -14.5, follow: 0.15, ahead: 4, min: -3, max: 11, top: HALF_L - 10, roam: 6.5, near: 8.5, runs: 0.2 },
      { x: 0, follow: 0.27, ahead: 7.5, min: 1, max: 15, top: HALF_L - 8, roam: 6.5, near: 9.5, runs: 0.3 },
      { x: 0, follow: 0.27, ahead: -2, min: -8.5, max: 3, top: 22.5, roam: 5.5, near: 7.5, runs: 0 },
    ),
    space: 9.5,
    far: 21.5,
    w: { open: 1, lane: 1, prog: 0.25, goal: 0.8 },
    runners: 1,
    passEager: 3.5,
    passForward: 0.18,
    through: 0.5,
    loft: false,
  },
  direct: {
    id: 'direct',
    name: 'Direct',
    blurb: 'Through balls: 5, 6 and 7 sprint in behind, the 4 arrives late in the box.',
    jobs: jobs(
      { x: -11.5, follow: 0.15, ahead: -13, min: -21.5, max: -6.5, top: 5.5, roam: 4.5, near: 12, runs: 0, rest: true, overlap: 3 },
      { x: -18.5, follow: 0.12, ahead: 13.5, min: 3, max: 25, top: HALF_L - 7, roam: 7.5, near: 15, runs: 0.9 },
      { x: 0, follow: 0.18, ahead: 19.5, min: 7.5, max: 29, top: HALF_L - 5, roam: 7.5, near: 17, runs: 1 },
      { x: 0, follow: 0.21, ahead: 0, min: -6.5, max: 10, top: HALF_L - 11, roam: 7.5, near: 9.5, runs: 0.35 },
    ),
    space: 13,
    far: 38,
    w: { open: 0.7, lane: 0.45, prog: 0.8, goal: 2 },
    runners: 2,
    passEager: 5,
    passForward: 0.35,
    through: 3,
    loft: true,
  },
};

export function isTactic(v: unknown): v is Tactic {
  return typeof v === 'string' && (TACTIC_IDS as readonly string[]).includes(v);
}

// --- the attack plan: how chances are made, on top of the style -------------------------------------

/** 'standard' = no special plan: the style on its own. */
export type AttackPlan = 'standard' | 'wings' | 'onetwo' | 'fluid' | 'switch' | 'target';
export const ATTACK_IDS: readonly AttackPlan[] = ['standard', 'wings', 'onetwo', 'fluid', 'switch', 'target'];

export interface AttackDef {
  id: AttackPlan;
  name: string;
  blurb: string;
  /** Changes each line's job (given the left-side job of the style). */
  back: (j: Job) => Job;
  wing: (j: Job) => Job;
  striker: (j: Job) => Job;
  mid: (j: Job) => Job;
  space: number;
  far: number;
  runners: number;
  /** 0..1: how often a passer sprints on for the return ball. */
  oneTwo: number;
  /** 0..1: how often a defender overlaps the wide man on the ball. */
  overlap: number;
  /** 0..1: how often someone runs beyond the receiver while the pass is still on its way. */
  third: number;
  /** 0..1: how often the striker drops off to show for the ball, dragging his marker with him. */
  drop: number;
  /** Extra worth of a pass out to the wing, and of a cross into the box (computer). */
  wide: number;
  cross: number;
  /** Extra worth of the big ball across to the far side (computer). */
  across: number;
  /** The striker is the target: he wins the long ball, holds it up, and the others run off him. */
  target: boolean;
}

const same = (j: Job): Job => j;

export const ATTACKS: Record<AttackPlan, AttackDef> = {
  standard: {
    id: 'standard',
    name: 'Standard',
    blurb: 'No special plan.',
    back: same,
    wing: same,
    striker: same,
    mid: same,
    space: 0,
    far: 0,
    runners: 0,
    oneTwo: 0.25,
    overlap: 0.25,
    third: 0.2,
    drop: 0.1,
    wide: 0,
    cross: 0.4,
    across: 0,
    target: false,
  },
  wings: {
    id: 'wings',
    name: 'Wing Play',
    blurb: 'Wingers hug the line, 2 and 3 overlap, everyone else floods the box for the cross.',
    back: (j) => ({ ...j, x: j.x * 1.15, overlap: (j.overlap ?? 0) + 3 }),
    wing: (j) => ({ ...j, x: -22.5, follow: 0.06, ahead: j.ahead + 1, roam: 4, near: 9, runs: Math.min(j.runs, 0.4) }),
    striker: (j) => ({ ...j, follow: 0.15, max: j.max + 2 }),
    mid: (j) => ({ ...j, ahead: j.ahead + 2, top: HALF_L - 11 }),
    space: 1,
    far: 6,
    runners: 0,
    oneTwo: 0.15,
    overlap: 0.95,
    third: 0.2,
    drop: 0,
    wide: 1.6,
    cross: 1,
    across: 0,
    target: false,
  },
  onetwo: {
    id: 'onetwo',
    name: 'Give & Go',
    blurb: 'Pass and sprint: the passer bursts past his man for the return, a third man runs beyond.',
    back: (j) => ({ ...j, ahead: j.ahead + 2, near: 7 }),
    wing: (j) => ({ ...j, x: j.x * 0.78, follow: j.follow + 0.12, ahead: j.ahead - 1, near: 8 }),
    striker: (j) => ({ ...j, ahead: j.ahead * 0.75, follow: j.follow + 0.06, near: 9 }),
    mid: (j) => ({ ...j, ahead: j.ahead + 1, follow: j.follow + 0.1, near: 7 }),
    space: -1,
    far: -3,
    runners: 1,
    oneTwo: 1,
    overlap: 0.2,
    third: 0.8,
    drop: 0.15,
    wide: 0,
    cross: 0.2,
    across: 0,
    target: false,
  },
  fluid: {
    id: 'fluid',
    name: 'False Nine',
    blurb: 'The 7 drops off and drags his marker out; 5, 6 and the 4 dart into the hole he leaves.',
    back: same,
    wing: (j) => ({ ...j, x: j.x * 0.68, ahead: j.ahead + 3, max: j.max + 3, runs: 1, top: HALF_L - 6 }),
    striker: (j) => ({ ...j, ahead: 2, min: -5, max: 7, near: 9, roam: 7, runs: 0.1 }),
    mid: (j) => ({ ...j, ahead: j.ahead + 3, max: j.max + 8, top: HALF_L - 8, runs: 0.7 }),
    space: 0,
    far: 0,
    runners: 1,
    oneTwo: 0.35,
    overlap: 0.15,
    third: 0.6,
    drop: 1,
    wide: -0.4,
    cross: 0.3,
    across: 0,
    target: false,
  },
  switch: {
    id: 'switch',
    name: 'Switch Play',
    blurb: 'Crowd one side to draw them over. The far winger waits wide and alone for the long ball across.',
    back: (j) => ({ ...j, follow: j.follow + 0.14 }),
    wing: (j) => ({ ...j, follow: j.follow + 0.06, near: 8.5, runs: Math.min(j.runs, 0.5), weak: 21.5 }),
    striker: (j) => ({ ...j, follow: j.follow + 0.26, ahead: j.ahead - 2, near: 10 }),
    mid: (j) => ({ ...j, follow: j.follow + 0.34, near: 7.5 }),
    space: -1.5,
    far: 15,
    runners: 0,
    oneTwo: 0.35,
    overlap: 0.35,
    third: 0.2,
    drop: 0.15,
    wide: 0.3,
    cross: 0.8,
    across: 3,
    target: false,
  },
  target: {
    id: 'target',
    name: 'Target Man',
    blurb: 'Go long to the 7: he wins it, holds it up, and 5, 6 and the 4 burst past him.',
    back: same,
    wing: (j) => ({ ...j, x: j.x * 0.66, ahead: j.ahead + 2.5, runs: Math.max(j.runs, 0.6) }),
    striker: (j) => ({ ...j, follow: 0.1, ahead: j.ahead + 1.5, roam: 4, near: 14, runs: 0.1 }),
    mid: (j) => ({ ...j, ahead: j.ahead + 4, max: j.max + 5, top: HALF_L - 9, runs: 0.5 }),
    space: -1,
    far: 5,
    runners: 0,
    oneTwo: 0.3,
    overlap: 0.15,
    third: 0.7,
    drop: 0,
    wide: 0,
    cross: 0.9,
    across: 0,
    target: true,
  },
};

// --- the defence plan: what the team does without the ball -----------------------------------------

export type DefencePlan = 'standard' | 'press' | 'man' | 'block' | 'trap' | 'lanes';
export const DEFENCE_IDS: readonly DefencePlan[] = ['standard', 'press', 'man', 'block', 'trap', 'lanes'];

export interface DefenceDef {
  id: DefencePlan;
  name: string;
  blurb: string;
  /** The man on the ball is closed down when he is below this line (team y; HALF_L = everywhere). */
  engage: number;
  /** This close to its own goal (m) it stops waiting: two on the ball, and straight in for the tackle. */
  guard: number;
  /** How many hunt the ball together. */
  hunters: number;
  /** Seconds after losing the ball in which everyone near it swarms to win it back. */
  counterPress: number;
  /** The back line: metres behind the ball, and the lowest and highest it goes (team y). */
  behind: number;
  low: number;
  high: number;
  /** How deep the striker comes back (team y): higher = left up the pitch for the counter. */
  outlet: number;
  /** Width of the block, and the depth between its lines (1 = normal). */
  width: number;
  depth: number;
  /** How close markers stand (m), how far from home they pick a man up, and whether they follow him anywhere. */
  mark: number;
  zone: number;
  man: boolean;
  /** Patience in front of the man on the ball before going in for the tackle (1 = normal). */
  patience: number;
  /** Seconds of flat-out counter-attack after winning the ball. */
  counter: number;
  /** How far the block slides across with the ball (share of its distance from the middle). */
  slide: number;
  /** The trap: the inside is shut, and out by the line this many more hunters spring on him. 0 = no trap. */
  trap: number;
  /** Nobody is marked: everyone stands in the passing lanes, and reads the pass sooner. */
  lanes: boolean;
}

export const DEFENCES: Record<DefencePlan, DefenceDef> = {
  standard: {
    id: 'standard',
    name: 'Standard',
    blurb: 'No special plan.',
    engage: 17.5,
    guard: 18,
    hunters: 1,
    counterPress: 1,
    behind: 9.5,
    low: -HALF_L + 5,
    high: -2,
    outlet: -9.5,
    width: 1,
    depth: 1,
    mark: 2.7,
    zone: 13,
    man: false,
    patience: 1,
    counter: 1.5,
    slide: 0.3,
    trap: 0,
    lanes: false,
  },
  press: {
    id: 'press',
    name: 'High Press',
    blurb: 'Hunt in packs and swarm the ball the moment it is lost. Leaves space behind, and tires legs.',
    engage: HALF_L,
    guard: 18,
    hunters: 2,
    counterPress: 2,
    behind: 7,
    low: -HALF_L + 5,
    high: 9.5,
    outlet: -4,
    width: 0.92,
    depth: 0.85,
    mark: 2.4,
    zone: 12,
    man: false,
    patience: 0.7,
    counter: 1,
    slide: 0.3,
    trap: 0,
    lanes: false,
  },
  man: {
    id: 'man',
    name: 'Man to Man',
    blurb: 'Everyone has a shadow: tight on his own man wherever he runs. Lose your duel and he is away.',
    engage: 4.5,
    guard: 18,
    hunters: 1,
    counterPress: 1,
    behind: 9.5,
    low: -HALF_L + 5,
    high: 0,
    outlet: -9.5,
    width: 1,
    depth: 1,
    mark: 2.8,
    zone: 60,
    man: true,
    patience: 0.7,
    counter: 0.6,
    slide: 0.3,
    trap: 0,
    lanes: false,
  },
  block: {
    id: 'block',
    name: 'Low Block',
    blurb: 'Two tight lines in front of the box. Soak it up, then break at full speed.',
    engage: 0,
    guard: 27,
    hunters: 1,
    counterPress: 0,
    behind: 7.5,
    low: -HALF_L + 5,
    high: -14,
    outlet: 6.5,
    width: 0.72,
    depth: 0.68,
    mark: 1.6,
    zone: 11,
    man: false,
    patience: 0.8,
    counter: 4.5,
    slide: 0.3,
    trap: 0,
    lanes: false,
  },
  trap: {
    id: 'trap',
    name: 'Wing Trap',
    blurb: 'Shut the middle and show them the wing. By the touchline the trap snaps: two or three on the ball.',
    engage: 2,
    guard: 20,
    hunters: 1,
    counterPress: 1,
    behind: 8.5,
    low: -HALF_L + 5,
    high: 1,
    outlet: -7,
    width: 0.76,
    depth: 0.82,
    mark: 2.3,
    zone: 13,
    man: false,
    patience: 0.75,
    counter: 2,
    slide: 0.52,
    trap: 1,
    lanes: false,
  },
  lanes: {
    id: 'lanes',
    name: 'Cut Lanes',
    blurb: 'Nobody dives in. Everyone stands in the passing lanes, reads the pass and steals it.',
    engage: 6,
    guard: 18,
    hunters: 1,
    counterPress: 0.5,
    behind: 9,
    low: -HALF_L + 5,
    high: -1,
    outlet: -7,
    width: 0.88,
    depth: 0.9,
    mark: 2.7,
    zone: 15,
    man: false,
    patience: 2.1,
    counter: 2.5,
    slide: 0.34,
    trap: 0,
    lanes: true,
  },
};

// --- the extras: advanced instructions, any number of them -----------------------------------------

export type Extra = 'break' | 'backs' | 'swap' | 'swarm' | 'line' | 'sweeper';
export const EXTRA_IDS: readonly Extra[] = ['break', 'backs', 'swap', 'swarm', 'line', 'sweeper'];

export interface ExtraDef {
  id: Extra;
  name: string;
  blurb: string;
  /** When it shows: with the ball or without it. */
  phase: 'attack' | 'defence';
}

export const EXTRAS: Record<Extra, ExtraDef> = {
  break: {
    id: 'break',
    name: 'Fast Break',
    blurb: 'Win the ball and everybody sprints forward at once, with one more runner in behind.',
    phase: 'attack',
  },
  backs: {
    id: 'backs',
    name: 'Flying Backs',
    blurb: '2 and 3 storm up the wings to join every attack, the 4 stays home. Beware of the counter.',
    phase: 'attack',
  },
  swap: {
    id: 'swap',
    name: 'Swap Lanes',
    blurb: 'The 7 keeps changing places with 5 and 6, so their defenders lose track of who is who.',
    phase: 'attack',
  },
  swarm: {
    id: 'swarm',
    name: 'Swarm',
    blurb: 'Lose the ball and everyone near it pounces to win it straight back. Tiring, and risky if they get out.',
    phase: 'defence',
  },
  line: {
    id: 'line',
    name: 'High Line',
    blurb: 'The defence pushes right up and squeezes the pitch. Big space behind them.',
    phase: 'defence',
  },
  sweeper: {
    id: 'sweeper',
    name: 'Sweeper Keeper',
    blurb: 'The keeper comes far out to clean up balls in behind. Caught out there, he is slow to a shot.',
    phase: 'defence',
  },
};

// --- all together -----------------------------------------------------------------------------------

/** Everything a team plays: the general style, how it makes chances, what it does without the ball, and the extras. */
export interface TeamTactics {
  style: Tactic;
  attack: AttackPlan;
  defence: DefencePlan;
  /** In the order of EXTRA_IDS, none twice. */
  extras: readonly Extra[];
}

export const DEFAULT_TACTICS: TeamTactics = { style: 'balanced', attack: 'standard', defence: 'standard', extras: [] };

/** The same extras with one switched on or off, in their usual order. */
export function toggleExtra(extras: readonly Extra[], id: Extra): Extra[] {
  return EXTRA_IDS.filter((e) => (e === id ? !extras.includes(e) : extras.includes(e)));
}

/** Reads tactics from a save file or the network: anything unknown falls back to the default. */
export function parseTactics(v: unknown): TeamTactics {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Partial<Record<keyof TeamTactics, unknown>>;
  return {
    style: isTactic(o.style) ? o.style : DEFAULT_TACTICS.style,
    attack: ATTACK_IDS.find((a) => a === o.attack) ?? DEFAULT_TACTICS.attack,
    defence: DEFENCE_IDS.find((d) => d === o.defence) ?? DEFAULT_TACTICS.defence,
    extras: EXTRA_IDS.filter((e) => Array.isArray(o.extras) && o.extras.includes(e)),
  };
}

/** How a team attacks once its style and its attack plan are put together. */
export interface AttackShape extends TacticDef {
  plan: AttackDef;
}

const shapes = new Map<string, AttackShape>();

/** 2 and 3 fly forward and the 4 minds the house. */
const flyBack = (j: Job): Job => ({ ...j, x: j.x * 1.28, ahead: j.ahead + 12, max: j.max + 10, top: j.top + 15, near: 9, fly: true });
const stayHome = (j: Job): Job => ({ ...j, ahead: Math.min(j.ahead, -6), max: Math.min(j.max, -1) });

export function attackShape(style: Tactic, plan: AttackPlan, backs = false): AttackShape {
  const key = `${style}+${plan}+${backs}`;
  let s = shapes.get(key);
  if (!s) {
    const t = TACTICS[style];
    const a = ATTACKS[plan];
    const [, back, , wing, , striker, mid] = t.jobs as [null, Job, Job, Job, Job, Job, Job];
    s = {
      ...t,
      plan: backs ? { ...a, overlap: Math.max(a.overlap, 0.8) } : a,
      jobs: jobs(backs ? flyBack(a.back(back)) : a.back(back), a.wing(wing), a.striker(striker), backs ? stayHome(a.mid(mid)) : a.mid(mid)),
      space: t.space + a.space,
      far: t.far + a.far,
      runners: t.runners + a.runners,
    };
    shapes.set(key, s);
  }
  return s;
}

/** What a mix of attack and defence plans is called. */
const IDENTITY: Record<AttackPlan, Record<DefencePlan, string>> = {
  standard: {
    standard: 'By the book',
    press: 'All Over You',
    man: 'Shadow Squad',
    block: 'The Fortress',
    trap: 'Dead End',
    lanes: 'Pickpockets',
  },
  wings: {
    standard: 'Flying Wingers',
    press: 'Storm the Flanks',
    man: 'Wide & Tight',
    block: 'Soak & Cross',
    trap: 'Sideline Kings',
    lanes: 'Catch & Cross',
  },
  onetwo: {
    standard: 'Quick Feet',
    press: 'Total Football',
    man: 'Dance & Duel',
    block: 'Rope-a-Dope',
    trap: 'Cat & Mouse',
    lanes: 'Steal & Go',
  },
  fluid: {
    standard: 'Ghost Striker',
    press: 'Heavy Metal',
    man: 'Chaos Theory',
    block: 'Smash & Grab',
    trap: 'Smoke & Mirrors',
    lanes: 'Phantom Thieves',
  },
  switch: {
    standard: 'Side to Side',
    press: 'Tidal Wave',
    man: 'Mirror Match',
    block: 'Swing & Sting',
    trap: 'Wide Awake',
    lanes: 'Crossfire',
  },
  target: {
    standard: 'The Big Man',
    press: 'Battering Ram',
    man: 'Street Fight',
    block: 'Route One',
    trap: 'Iron Corridor',
    lanes: 'Hook & Hold',
  },
};

/** The name of the mix, and how many extras are on. */
export function identityOf(t: TeamTactics): string {
  return IDENTITY[t.attack][t.defence] + (t.extras.length ? ` +${t.extras.length}` : '');
}

/** Everything a team plays, by name: style, plans (not 'standard'), extras. */
export function namesOf(t: TeamTactics): string[] {
  return [
    TACTICS[t.style].name,
    ...(t.attack === 'standard' ? [] : [ATTACKS[t.attack].name]),
    ...(t.defence === 'standard' ? [] : [DEFENCES[t.defence].name]),
    ...t.extras.map((e) => EXTRAS[e].name),
  ];
}
