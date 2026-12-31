// The clubs you meet in a season: seven in each division, weakest first. Each has its colours, its way of
// playing and how good it is.

import type texts from '../i18n/locales/en.json';
import type { TacticDef, TeamTactics } from '../match/tactics';
import type { TeamKit } from '../render/matchScene';

/** Their names are in the language files. */
export type ClubId = keyof (typeof texts)['clubs'];

/** 3 is where you start, 1 is the top. */
export type Division = 1 | 2 | 3;

export interface Club {
  id: ClubId;
  kit: TeamKit;
  tactics: TeamTactics;
  /** The computer's level (0 easy, 1 normal, 2 hard), and how fast its players are against that level's usual. */
  difficulty: 0 | 1 | 2;
  pace: number;
  /** How it does against the rest of its division (0..1): for the matches you don't play. */
  strength: number;
}

const LIME = 0x7cff4f;
const PINK = 0xff5fc8;

function club(
  id: ClubId,
  [color, trim, shorts]: [number, number, number],
  [style, attack, defence]: [TacticDef['id'], TeamTactics['attack'], TeamTactics['defence']],
  difficulty: 0 | 1 | 2,
  pace: number,
  strength: number,
  keeper = LIME,
  extras: TeamTactics['extras'] = [],
): Club {
  return { id, kit: { color, trim, shorts, keeper }, tactics: { style, attack, defence, extras }, difficulty, pace, strength };
}

/** You always play in blue, so nobody here does; and nobody in the green of the grass. */
export const CLUBS: Record<Division, readonly Club[]> = {
  3: [
    club('sandpit', [0xe9c46a, 0x5a3e1b, 0x5a3e1b], ['balanced', 'standard', 'standard'], 0, 1, 0.1),
    club('oldMill', [0x8a5a3c, 0xffffff, 0xffffff], ['balanced', 'wings', 'standard'], 0, 1.05, 0.25),
    club('harbour', [0xf4f6fb, 0xe8364b, 0x1a2036], ['possession', 'switch', 'standard'], 1, 0.93, 0.4),
    club('nightOwls', [0x5b3a8c, 0xffd166, 0x1a1030], ['balanced', 'standard', 'block'], 1, 0.95, 0.5),
    club('ironside', [0x6f7687, 0xffffff, 0x20242e], ['direct', 'target', 'man'], 1, 0.97, 0.6),
    club('redFoxes', [0xe4572e, 0xffffff, 0xffffff], ['direct', 'onetwo', 'standard'], 1, 0.98, 0.7),
    club('rovers', [0xe8364b, 0x1a1a1a, 0xffffff], ['balanced', 'onetwo', 'press'], 1, 1, 0.85),
  ],
  2: [
    club('comets', [0xff8a1f, 0xffffff, 0x1a2036], ['balanced', 'wings', 'standard'], 1, 1.01, 0.1),
    club('stonegate', [0x3a3f4b, 0xffb03a, 0x3a3f4b], ['balanced', 'standard', 'trap'], 1, 1.02, 0.25),
    club('kingsway', [0x7b1e3b, 0xffd166, 0xffffff], ['possession', 'onetwo', 'lanes'], 1, 1.04, 0.4),
    club('vipers', [0xffe14d, 0x1a1a1a, 0x1a1a1a], ['direct', 'fluid', 'press'], 2, 0.95, 0.5, PINK),
    club('highland', [0xf4f6fb, 0x7b1e3b, 0x7b1e3b], ['balanced', 'wings', 'man'], 2, 0.96, 0.6, LIME, ['backs']),
    club('corsairs', [0x15171f, 0xe8364b, 0x15171f], ['direct', 'target', 'block'], 2, 0.97, 0.7, LIME, ['break']),
    club('thunder', [0x9b30d9, 0xffffff, 0xffffff], ['balanced', 'fluid', 'press'], 2, 0.98, 0.85, LIME, ['swarm']),
  ],
  1: [
    club('sharks', [0x9aa5b8, 0x1a2036, 0x1a2036], ['direct', 'target', 'man'], 2, 0.985, 0.1),
    club('falcons', [0xd9731a, 0x1a1a1a, 0x1a1a1a], ['direct', 'onetwo', 'press'], 2, 0.995, 0.25, LIME, ['swap']),
    club('blackBears', [0x20242e, 0xffffff, 0xffffff], ['balanced', 'standard', 'block'], 2, 1.01, 0.4, LIME, ['break']),
    club('phoenix', [0xff4d6d, 0xffd166, 0x7b1e3b], ['balanced', 'fluid', 'lanes'], 2, 1.02, 0.5, LIME, ['swap']),
    club('royals', [0x6a2fb5, 0xffd166, 0xffffff], ['possession', 'switch', 'trap'], 2, 1.03, 0.6, LIME, ['backs']),
    club('titans', [0xc9142b, 0xffffff, 0xc9142b], ['direct', 'wings', 'press'], 2, 1.04, 0.72, LIME, ['line', 'sweeper']),
    club('legends', [0xffd34d, 0x7b1e3b, 0xffffff], ['balanced', 'fluid', 'press'], 2, 1.05, 0.9, PINK, ['break', 'swap']),
  ],
};
