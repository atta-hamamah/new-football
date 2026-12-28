// The season on screen: the table on the left, your next match (or how it all ended) on the right.

import { LocalSession } from '../match/session';
import { ATTACKS, DEFENCES, parseTactics, TACTICS, type TeamTactics } from '../match/tactics';
import { closeTactics, tacticsButton } from '../match/tacticsButton';
import type { Session } from '../match/session';
import { KITS } from '../match/kits';
import type { Stage } from '../render/app';
import { sfx } from '../ui/audio';
import { h, hex, showScreen } from '../ui/dom';
import { goFullscreen } from '../ui/fullscreen';
import { save, store } from '../ui/save';
import {
  clubOf,
  fateOf,
  finished,
  MOVERS,
  nameOf,
  newSeason,
  nextSeason,
  opponent,
  parseSeason,
  pointsFor,
  position,
  record,
  type Result,
  ROUNDS,
  type Season,
  table,
  TEAMS,
} from './season';

type Play = (stage: Stage, session: Session, back: () => void) => unknown;

const DEFAULT_NAME = 'My Team';
const seed = () => (Math.random() * 2 ** 32) >>> 0;
const nth = (n: number) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;

/** The season being played, if there is one. */
export const current = (): Season | null => parseSeason(save.season);

function keep(s: Season): void {
  save.season = s;
  store(save);
}

/** A line about the season for the home screen's button. */
export function seasonLine(): string {
  const s = current();
  if (!s) return '3 divisions to climb';
  if (finished(s)) return `Division ${s.division} · Finished ${nth(position(s))}`;
  return `Division ${s.division} · Match ${s.rounds.length + 1} of ${ROUNDS}`;
}

/** The trophies won, highest division first. */
export function trophies(): string {
  const t = current()?.titles;
  return t ? ([1, 2, 3] as const).flatMap((d) => (t[d] ? [`🏆 Division ${d}${t[d] > 1 ? ` ×${t[d]}` : ''}`] : [])).join('  ') : '';
}

export function openSeason(stage: Stage, play: Play, back: () => void): void {
  const s = current();
  if (s) showSeason(stage, s, play, back);
  else nameTeam(stage, play, back);
}

const backButton = (back: () => void) =>
  h(
    'button',
    {
      class: 'icon-btn',
      id: 'back',
      title: 'Back',
      onclick: () => {
        sfx.click();
        closeTactics();
        back();
      },
    },
    '←',
  );

/** The first time: what is your team called? */
function nameTeam(stage: Stage, play: Play, back: () => void): void {
  const input = h('input', {
    class: 'name-input',
    id: 'team-name',
    maxlength: '12',
    placeholder: DEFAULT_NAME,
  } as never) as HTMLInputElement;
  const start = () => {
    sfx.click();
    const s = newSeason(input.value.trim() || DEFAULT_NAME, seed());
    keep(s);
    showSeason(stage, s, play, back);
  };
  input.addEventListener('keydown', (e) => e.key === 'Enter' && start());
  showScreen(
    h(
      'div',
      { class: 'menu name-team' },
      h('div', { class: 'head' }, backButton(back), h('h2', {}, 'NAME YOUR TEAM'), h('span', {})),
      h('p', { class: 'tagline' }, `${TEAMS} teams, ${ROUNDS} matches. The top ${MOVERS} go up a division.`),
      h('div', { class: 'col' }, input, h('button', { class: 'btn big', id: 'team-ok', onclick: start }, 'Start the season')),
    ),
  );
}

function showSeason(stage: Stage, s: Season, play: Play, back: () => void): void {
  const again = () => openSeason(stage, play, back);
  showScreen(
    h(
      'div',
      { class: 'menu season' },
      h(
        'div',
        { class: 'head' },
        backButton(back),
        h('h2', {}, `DIVISION ${s.division} · SEASON ${s.number}`),
        h('span', { class: 'cups' }, trophies()),
      ),
      h(
        'div',
        { class: 'split' },
        h('div', {}, standings(s)),
        h('div', {}, finished(s) ? ending(s, again) : nextMatch(stage, s, play, again)),
      ),
    ),
  );
}

const badge = (color: number) => h('i', { class: 'club', style: `--team:${hex(color)}` });
const kitOf = (s: Season, team: number) => (team === 0 ? KITS[0] : clubOf(s, team).kit);

function standings(s: Season): HTMLElement {
  const row = (cls: string, ...cells: (string | number | Node)[]) =>
    h('div', { class: `st-row ${cls}` }, ...cells.map((c) => h('span', {}, c)));
  return h(
    'div',
    { class: 'standings glass' },
    row('st-head', '', '', 'P', 'W', 'L', '+/−', 'Pts'),
    ...table(s).map((r, k) => {
      const fate = fateOf(s.division, k + 1);
      const diff = r.gf - r.ga;
      // Going up is the top two everywhere but at the very top, where only first place counts.
      const zone = fate === 'champion' || fate === 'up' ? 'up' : fate === 'down' ? 'down' : '';
      return row(
        `${zone} ${r.team === 0 ? 'me' : ''}`,
        k + 1,
        h('b', {}, badge(kitOf(s, r.team).color), nameOf(s, r.team)),
        r.played,
        r.won,
        r.lost,
        diff > 0 ? `+${diff}` : diff < 0 ? `−${-diff}` : '0',
        r.points,
      );
    }),
  );
}

function results(s: Season): HTMLElement | null {
  const last = s.rounds[s.rounds.length - 1];
  if (!last) return null;
  const line = (r: Result) =>
    h(
      'div',
      { class: r.a === 0 ? 'me' : '' },
      h('span', { class: r.pens === 0 ? 'pens' : '' }, nameOf(s, r.a)),
      h('b', {}, `${r.ga}–${r.gb}`),
      h('span', { class: r.pens === 1 ? 'pens' : '' }, nameOf(s, r.b)),
    );
  return h('div', { class: 'last-round' }, h('small', {}, 'Last round'), ...last.map(line));
}

/** What a team plays, in full: worth knowing before you pick your own tactics. */
const plays = (t: TeamTactics) =>
  [TACTICS[t.style].name, t.attack === 'standard' ? '' : ATTACKS[t.attack].name, t.defence === 'standard' ? '' : DEFENCES[t.defence].name]
    .filter(Boolean)
    .join(' · ');

/** Out of five: how hard a team is to beat, over all three divisions. */
const stars = (s: Season, team: number) => {
  const c = clubOf(s, team);
  const n = c.difficulty === 0 ? 1 : c.difficulty === 1 ? (c.pace < 1 ? 2 : 3) : c.pace < 1 ? 4 : 5;
  return '★'.repeat(n) + '☆'.repeat(5 - n);
};

function nextMatch(stage: Stage, s: Season, play: Play, again: () => void): HTMLElement {
  const team = opponent(s);
  const club = clubOf(s, team);
  const start = () => {
    sfx.unlock();
    sfx.click();
    void goFullscreen();
    const session = new LocalSession(club.difficulty, 180, parseTactics(save.tactics), {
      kits: [KITS[0], club.kit],
      names: [s.name, club.name],
      theirs: club.tactics,
      pace: club.pace,
      finish: (mine, theirs, pens) => {
        record(s, mine, theirs, pens);
        keep(s);
        const got = pointsFor(s.rounds[s.rounds.length - 1][0])[0];
        return `${got ? `+${got} point${got > 1 ? 's' : ''}` : 'No points'} · ${nth(position(s))} in Division ${s.division}`;
      },
    });
    play(stage, session, () => {
      if (finished(s) && ['champion', 'up'].includes(fateOf(s.division, position(s)))) sfx.fanfare();
      again();
    });
  };
  return h(
    'div',
    { class: 'col' },
    h(
      'div',
      { class: 'next-match glass' },
      h('small', {}, `Match ${s.rounds.length + 1} of ${ROUNDS}`),
      h(
        'div',
        { class: 'vs' },
        badge(club.kit.color),
        h('b', { id: 'opponent' }, club.name),
        h('em', { title: 'How strong they are' }, stars(s, team)),
      ),
      h('span', {}, plays(club.tactics)),
    ),
    tacticsButton(),
    h('button', { class: 'btn big', id: 'play-season', onclick: start }, 'Play match'),
    results(s),
  );
}

function ending(s: Season, again: () => void): HTMLElement {
  const place = position(s);
  const fate = fateOf(s.division, place);
  const [icon, title, text] = {
    champion: ['🏆', 'CHAMPIONS!', s.division > 1 ? `You win Division ${s.division} and go up.` : 'You are the best team there is.'],
    up: ['⬆️', 'PROMOTED!', `${nth(place)} place takes you up to Division ${s.division - 1}.`],
    stay: [
      '⚽',
      `${nth(place)} PLACE`,
      s.division > 1 ? `The top ${MOVERS} go up. Next season!` : 'First place is the one to win. Next season!',
    ],
    down: ['⬇️', 'RELEGATED', `${nth(place)} of ${TEAMS}: down to Division ${s.division + 1}. Win your way back.`],
  }[fate];
  return h(
    'div',
    { class: `col season-end ${fate}` },
    h('div', { class: 'end-icon' }, icon),
    h('h3', {}, title),
    h('p', {}, text),
    h(
      'button',
      {
        class: 'btn big',
        id: 'next-season',
        onclick: () => {
          sfx.click();
          keep(nextSeason(s, seed()));
          again();
        },
      },
      'Next season',
    ),
  );
}
