// The home screen: the season, a quick match against the computer, or friends on the same Wi-Fi.

import type { Stage } from '../render/app';
import { openSeason, seasonLine, trophies } from '../season/screen';
import { sfx } from '../ui/audio';
import { h, showScreen } from '../ui/dom';
import { startTraining } from '../training/coach';
import { goFullscreen } from '../ui/fullscreen';
import { save, store } from '../ui/save';
import { MatchMode } from './matchMode';
import type { Session } from './session';
import { LocalSession } from './session';
import { parseTactics } from './tactics';
import { closeTactics, tacticsButton } from './tacticsButton';

/** Starts a match screen for any session (local or Wi-Fi). */
export function playSession(stage: Stage, session: Session, back: () => void): MatchMode {
  showScreen(null);
  closeTactics();
  const mode = new MatchMode(stage, session, () => {
    (window as unknown as { __match: MatchMode | null }).__match = null;
    stage.idle(); // destroys the match (and closes its session)
    back();
  });
  (window as unknown as { __match: MatchMode | null }).__match = mode;
  stage.show(mode);
  return mode;
}

function soundButton(): HTMLButtonElement {
  const b = h('button', { class: 'icon-btn', id: 'sound', title: 'Sound' }, save.muted ? '🔇' : '🔊');
  b.addEventListener('click', () => {
    sfx.unlock();
    save.muted = !save.muted;
    sfx.setMuted(save.muted);
    store(save);
    b.textContent = save.muted ? '🔇' : '🔊';
  });
  return b;
}

/** Any button that starts something: sound on, full screen, go. */
const go = (fn: () => void) => () => {
  sfx.unlock();
  sfx.click();
  void goFullscreen();
  fn();
};

export function showHome(stage: Stage): void {
  let difficulty = 1;
  const chips = ['Easy', 'Normal', 'Hard'].map((label, i) =>
    h(
      'button',
      {
        class: 'chip-btn' + (i === difficulty ? ' on' : ''),
        onclick: () => {
          sfx.click();
          difficulty = i;
          chips.forEach((c, k) => c.classList.toggle('on', k === i));
        },
      },
      label,
    ),
  );
  const home = () => showHome(stage);
  const quick = () => playSession(stage, new LocalSession(difficulty, 180, parseTactics(save.tactics)), home);
  showScreen(
    h(
      'div',
      { class: 'menu home' },
      h(
        'div',
        { class: 'menu-top' },
        h(
          'button',
          {
            class: `btn ghost train-btn${save.trained ? '' : ' new'}`,
            id: 'training',
            onclick: go(() => startTraining(stage, playSession, home, quick)),
          },
          save.trained ? 'Training' : 'New here? Learn to play',
        ),
        h('button', { class: 'text-btn', id: 'how-to', onclick: go(() => showHowTo(stage)) }, 'How to play'),
        soundButton(),
      ),
      h(
        'div',
        { class: 'split' },
        h(
          'div',
          {},
          h('h1', { class: 'logo' }, h('img', { src: './logo.png', alt: 'Super Sevens' })),
          h('p', { class: 'tagline' }, '7 v 7. Your team, your tactics.'),
          h('div', { class: 'cups' }, trophies()),
        ),
        h(
          'div',
          {},
          h(
            'div',
            { class: 'col' },
            tacticsButton(),
            h(
              'button',
              { class: 'btn big season-btn', id: 'season', onclick: go(() => openSeason(stage, playSession, home)) },
              'Season',
              h('small', {}, seasonLine()),
            ),
            h('div', { class: 'or' }, 'or a quick match'),
            h('div', { class: 'chips' }, ...chips),
            h(
              'button',
              {
                class: 'btn alt',
                id: 'play-cpu',
                onclick: go(quick),
              },
              'Play the computer',
            ),
            h(
              'div',
              { class: 'row' },
              h(
                'button',
                {
                  class: 'btn ghost',
                  id: 'host-wifi',
                  onclick: go(() => void import('../net/lobby').then((m) => m.hostLobby(stage, home))),
                },
                'Host on Wi-Fi',
              ),
              h(
                'button',
                {
                  class: 'btn ghost',
                  id: 'join-wifi',
                  onclick: go(() => void import('../net/lobby').then((m) => m.joinLobby(stage, home))),
                },
                'Join on Wi-Fi',
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

const HOW_TO: [string, string][] = [
  [
    'Season',
    'Eight teams, seven matches. A win is 3 points, a win on penalties 2, a defeat on penalties 1. The top two go up a division, the last two go down. Win Division 1 for the big one.',
  ],
  [
    'Attack',
    'Left thumb runs, past the edge sprints. PASS goes to the teammate shown, THROUGH into space for a runner, LONG over the top. SHOOT: hold for power, aim with the stick. Flick back against your run to cut past a man.',
  ],
  [
    'Hop over him',
    'When a defender dives in (the computer glows red first), flick the stick any way at the last moment: you hop over him with the ball and burst away. Too early or too late and he has it.',
  ],
  [
    'The thread',
    'Every short pass leaves a glowing thread between two players. Close a loop round an opponent, three quick passes in a triangle, and he is tied up: slow, and no tackles, for nearly two seconds. Dots show the pass that would close it. Lose the ball and the thread snaps. If it is you who is tied up, tap SWITCH.',
  ],
  [
    'Bend it',
    'Drag from SHOOT and the shot curves, left or right, the way you drew it. Drag from LONG for a long through ball that curves too.',
  ],
  [
    'Defend',
    'Touch the man on the ball to win it. Hold CHASE (PASS) to hunt it down, tap SWITCH (SHOOT) to change player. TACKLE (LONG) is a sliding tackle: close enough and the ball is yours, miss and you are left on the ground. A red glow means a lunge is coming at you. When they shoot, push the stick toward the ball and tap to dive.',
  ],
  [
    'Fouls',
    'A tackle from behind, started too far off to reach the ball, is a foul: a free kick, or a penalty in the box. Close to him, or from the side or the front, it never is. TACKLE turns red when it would be one. At a free kick, bend it round the wall or lift it over.',
  ],
  [
    'Tactics',
    'Mix a general style with an attack plan and a defence plan, and add as many Advanced extras as you like. Tap the plan at the top left to change it mid-match. SHOOT while your pass is on its way for a first-time shot.',
  ],
  [
    'Fever',
    'Passing moves, tackles, cuts and hops fill the flame. When it burns, tap it: six seconds of extra speed, and every shot is a fireball.',
  ],
  [
    'Level at full time?',
    'Penalties: five each, then sudden death. Taking one: drag to aim, let go to shoot. In goal: watch his run-up and swipe to dive.',
  ],
];

/** Google Play wants the policy reachable from inside the game too. The apps open it in the phone's browser. */
const PRIVACY_URL = 'https://github.com/atta-hamamah/new-football/blob/main/PRIVACY.md';

function showHowTo(stage: Stage): void {
  showScreen(
    h(
      'div',
      { class: 'menu how-to' },
      h(
        'div',
        { class: 'head' },
        h(
          'button',
          {
            class: 'icon-btn',
            id: 'back',
            title: 'Back',
            onclick: () => {
              sfx.click();
              showHome(stage);
            },
          },
          '←',
        ),
        h('h2', {}, 'How to play'),
        h('a', { class: 'text-btn', id: 'privacy', href: PRIVACY_URL, target: '_blank' }, 'Privacy'),
      ),
      h(
        'button',
        {
          class: 'btn',
          id: 'training',
          onclick: go(() =>
            startTraining(
              stage,
              playSession,
              () => showHome(stage),
              () => playSession(stage, new LocalSession(1, 180, parseTactics(save.tactics)), () => showHome(stage)),
            ),
          ),
        },
        'Try every button in training',
      ),
      h('div', { class: 'howto' }, ...HOW_TO.map(([t, p]) => h('div', {}, h('b', {}, t), h('p', {}, p)))),
    ),
  );
}
