import type { Stage } from '../render/app';
import { sfx } from '../ui/audio';
import { h, showScreen } from '../ui/dom';
import { save } from '../ui/save';
import { MatchMode } from './matchMode';
import type { Session } from './session';
import { LocalSession } from './session';
import { parseTactics } from './tactics';
import { closeTactics, tacticsButton } from './tacticsButton';

export let current: MatchMode | null = null;

/** Starts a match screen for any session (local or Wi-Fi). */
export function playSession(stage: Stage, session: Session, back: () => void): MatchMode {
  showScreen(null);
  closeTactics();
  const mode = new MatchMode(stage, session, () => {
    current = null;
    stage.idle(); // destroys the match (and closes its session)
    back();
  });
  current = mode;
  (window as unknown as { __match: MatchMode | null }).__match = mode;
  stage.show(mode);
  return mode;
}

export function showMatchMenu(stage: Stage, back: () => void): void {
  let difficulty = 1;
  const chips = ['Easy', 'Normal', 'Hard'].map((label, i) =>
    h(
      'button',
      {
        class: 'chip-btn' + (i === difficulty ? ' on' : ''),
        onclick: (e) => {
          sfx.click();
          difficulty = i;
          chips.forEach((c) => c.classList.remove('on'));
          (e.currentTarget as HTMLElement).classList.add('on');
        },
      },
      label,
    ),
  );
  const again = () => showMatchMenu(stage, back);
  const go = (fn: () => void) => () => {
    sfx.unlock();
    sfx.click();
    fn();
  };
  showScreen(
    h(
      'div',
      { class: 'menu match-menu' },
      h('div', { class: 'map-head' }, h('button', { class: 'icon-btn', onclick: back }, '←'), h('h2', {}, '7v7 MATCH'), h('span', {})),
      h(
        'div',
        { class: 'split' },
        h(
          'div',
          {},
          h(
            'div',
            { class: 'col' },
            h('div', { class: 'section-title' }, '🤖 VS COMPUTER'),
            h('div', { class: 'chips' }, ...chips),
            tacticsButton(),
            h(
              'button',
              {
                class: 'btn big',
                id: 'play-cpu',
                onclick: go(() => playSession(stage, new LocalSession(difficulty, 180, parseTactics(save.tactics)), again)),
              },
              'Kick off',
            ),
          ),
        ),
        h(
          'div',
          {},
          h(
            'div',
            { class: 'col' },
            h('div', { class: 'section-title' }, '📶 WI-FI WITH FRIENDS'),
            h(
              'button',
              {
                class: 'btn big alt',
                id: 'host-wifi',
                onclick: go(() => void import('../net/lobby').then((m) => m.hostLobby(stage, again))),
              },
              'Host a game',
            ),
            h(
              'button',
              {
                class: 'btn big ghost',
                id: 'join-wifi',
                onclick: go(() => void import('../net/lobby').then((m) => m.joinLobby(stage, again))),
              },
              'Join a game',
            ),
            h('p', { class: 'muted small' }, 'Everyone must be on the same Wi-Fi network.'),
          ),
        ),
      ),
      h(
        'div',
        { class: 'howto' },
        h(
          'div',
          {},
          h('b', {}, 'Attack'),
          h(
            'p',
            {},
            'Left thumb runs, past the edge sprints. PASS: tap to find the teammate shown, hold till the ring is full for a long ball. SHOOT: hold for power, aim with the stick. Flick back against your run to cut past a man.',
          ),
        ),
        h(
          'div',
          {},
          h('b', {}, 'Defend'),
          h(
            'p',
            {},
            'Touch the man on the ball to win it. PASS: tap to switch player, hold to chase. A red glow means a lunge is coming at you. When they shoot, push the stick toward the ball and tap to dive.',
          ),
        ),
        h(
          'div',
          {},
          h('b', {}, 'Tactics'),
          h(
            'p',
            {},
            'Mix a general style with an attack plan and a defence plan. Tap the plan at the top left to change it mid-match. SHOOT while your pass is on its way for a first-time shot.',
          ),
        ),
      ),
    ),
  );
}
