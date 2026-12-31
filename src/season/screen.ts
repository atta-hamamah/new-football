// The season on screen: the table on the left, your next match (or how it all ended) on the right.

import { nth, t, upper } from '../i18n';
import { LocalSession } from '../match/session';
import { namesOf } from '../match/tacticNames';
import { parseTactics } from '../match/tactics';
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

const seed = () => (Math.random() * 2 ** 32) >>> 0;
const clubName = (s: Season, team: number) => t(`clubs.${clubOf(s, team).id}`);
const nameOf = (s: Season, team: number) => (team === 0 ? s.name : clubName(s, team));
const divisionName = (n: number) => t('season.division', { n });

/** The season being played, if there is one. */
export const current = (): Season | null => parseSeason(save.season);

function keep(s: Season): void {
  save.season = s;
  store(save);
}

/** A line about the season for the home screen's button. */
export function seasonLine(): string {
  const s = current();
  if (!s) return t('season.lineNew');
  const division = divisionName(s.division);
  if (finished(s)) return t('season.lineDone', { division, place: nth(position(s)) });
  return t('season.line', { division, n: s.rounds.length + 1, total: ROUNDS });
}

/** The trophies won, highest division first. */
export function trophies(): string {
  const won = current()?.titles;
  if (!won) return '';
  const cup = (d: 1 | 2 | 3) => t(won[d] > 1 ? 'season.trophies' : 'season.trophy', { division: divisionName(d), n: won[d] });
  return ([1, 2, 3] as const)
    .filter((d) => won[d])
    .map(cup)
    .join('  ');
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
      title: t('common.back'),
      onclick: () => {
        sfx.click();
        closeTactics();
        back();
      },
    },
    h('span', { class: 'flip' }, '←'),
  );

/** The first time: what is your team called? */
function nameTeam(stage: Stage, play: Play, back: () => void): void {
  const fallback = t('season.defaultName');
  const input = h('input', {
    class: 'name-input',
    id: 'team-name',
    maxlength: '12',
    dir: 'auto',
    placeholder: fallback,
  } as never) as HTMLInputElement;
  const start = () => {
    sfx.click();
    const s = newSeason(input.value.trim() || fallback, seed());
    keep(s);
    showSeason(stage, s, play, back);
  };
  input.addEventListener('keydown', (e) => e.key === 'Enter' && start());
  showScreen(
    h(
      'div',
      { class: 'menu name-team' },
      h('div', { class: 'head' }, backButton(back), h('h2', {}, t('season.nameTitle')), h('span', {})),
      h('p', { class: 'tagline' }, t('season.intro', { teams: TEAMS, rounds: ROUNDS, movers: MOVERS })),
      h('div', { class: 'col' }, input, h('button', { class: 'btn big', id: 'team-ok', onclick: start }, t('season.start'))),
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
        h('h2', {}, upper(t('season.title', { division: divisionName(s.division), n: s.number }))),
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
    row('st-head', '', '', t('season.played'), t('season.won'), t('season.lost'), h('bdi', {}, t('season.difference')), t('season.points')),
    ...table(s).map((r, k) => {
      const fate = fateOf(s.division, k + 1);
      const diff = r.gf - r.ga;
      // Going up is the top two everywhere but at the very top, where only first place counts.
      const zone = fate === 'champion' || fate === 'up' ? 'up' : fate === 'down' ? 'down' : '';
      return row(
        `${zone} ${r.team === 0 ? 'me' : ''}`,
        k + 1,
        h('b', {}, badge(kitOf(s, r.team).color), h('bdi', {}, nameOf(s, r.team))),
        r.played,
        r.won,
        r.lost,
        h('bdi', { dir: 'ltr' }, diff > 0 ? `+${diff}` : diff < 0 ? `−${-diff}` : '0'),
        r.points,
      );
    }),
  );
}

function results(s: Season): HTMLElement | null {
  const last = s.rounds[s.rounds.length - 1];
  if (!last) return null;
  // Behind the name of whoever won it on penalties.
  const pens = t('season.wonOnPenalties');
  const line = (r: Result) =>
    h(
      'div',
      { class: r.a === 0 ? 'me' : '' },
      h('span', { class: r.pens === 0 ? 'pens' : '', 'data-pens': pens }, nameOf(s, r.a)),
      h('b', {}, `${r.ga}–${r.gb}`),
      h('span', { class: r.pens === 1 ? 'pens' : '', 'data-pens': pens }, nameOf(s, r.b)),
    );
  return h('div', { class: 'last-round' }, h('small', {}, t('season.lastRound')), ...last.map(line));
}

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
      names: [s.name, clubName(s, team)],
      theirs: club.tactics,
      pace: club.pace,
      finish: (mine, theirs, pens) => {
        record(s, mine, theirs, pens);
        keep(s);
        const got = pointsFor(s.rounds[s.rounds.length - 1][0])[0];
        return t('season.worth', {
          points: got ? t('season.gained', { n: got }) : t('season.gainedNone'),
          place: nth(position(s)),
          division: divisionName(s.division),
        });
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
      h('small', {}, t('season.match', { n: s.rounds.length + 1, total: ROUNDS })),
      h(
        'div',
        { class: 'vs' },
        badge(club.kit.color),
        h('b', { id: 'opponent' }, clubName(s, team)),
        h('em', { title: t('season.strength'), dir: 'ltr' }, stars(s, team)),
      ),
      // Worth knowing before you pick your own.
      h('span', {}, namesOf(club.tactics).join(' · ')),
    ),
    tacticsButton(),
    h('button', { class: 'btn big', id: 'play-season', onclick: start }, t('season.play')),
    results(s),
  );
}

function ending(s: Season, again: () => void): HTMLElement {
  const place = position(s);
  const fate = fateOf(s.division, place);
  const [icon, title, text] = {
    champion: [
      '🏆',
      t('season.champions'),
      s.division > 1 ? t('season.championsText', { division: divisionName(s.division) }) : t('season.championsTop'),
    ],
    up: ['⬆️', t('season.promoted'), t('season.promotedText', { place: nth(place), division: divisionName(s.division - 1) })],
    stay: [
      '⚽',
      upper(t('season.stayed', { place: nth(place) })),
      s.division > 1 ? t('season.stayedText', { movers: MOVERS }) : t('season.stayedTop'),
    ],
    down: [
      '⬇️',
      t('season.relegated'),
      t('season.relegatedText', { place: nth(place), teams: TEAMS, division: divisionName(s.division + 1) }),
    ],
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
      t('season.next'),
    ),
  );
}
