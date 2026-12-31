// The home screen: the season, a quick match against the computer, or friends on the same Wi-Fi.

import { language, LANGUAGE_CODES, LANGUAGES, setLanguage, t } from '../i18n';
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
  const b = h('button', { class: 'icon-btn', id: 'sound', title: t('home.sound') }, save.muted ? '🔇' : '🔊');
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
  const chips = (['easy', 'normal', 'hard'] as const).map((level, i) =>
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
      t(`home.${level}`),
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
          t(save.trained ? 'home.training' : 'home.trainingNew'),
        ),
        h('button', { class: 'text-btn', id: 'how-to', onclick: go(() => showHowTo(stage)) }, t('home.howTo')),
        h(
          'button',
          { class: 'text-btn lang-btn', id: 'language', title: t('home.language'), onclick: go(() => showLanguages(stage)) },
          '🌐 ',
          LANGUAGES[language()].name,
        ),
        soundButton(),
      ),
      h(
        'div',
        { class: 'split' },
        h(
          'div',
          {},
          h('h1', { class: 'logo' }, h('img', { src: './logo.png', alt: 'Super Sevens' })),
          h('p', { class: 'tagline' }, t('home.tagline')),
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
              t('home.season'),
              h('small', {}, seasonLine()),
            ),
            h('div', { class: 'or' }, t('home.or')),
            h('div', { class: 'chips' }, ...chips),
            h(
              'button',
              {
                class: 'btn alt',
                id: 'play-cpu',
                onclick: go(quick),
              },
              t('home.playCpu'),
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
                t('home.host'),
              ),
              h(
                'button',
                {
                  class: 'btn ghost',
                  id: 'join-wifi',
                  onclick: go(() => void import('../net/lobby').then((m) => m.joinLobby(stage, home))),
                },
                t('home.join'),
              ),
            ),
          ),
        ),
      ),
    ),
  );
}

/** The sections of "How to play", in order. */
const HOW_TO = ['season', 'attack', 'hop', 'thread', 'bend', 'defend', 'fouls', 'tactics', 'fever', 'penalties'] as const;

/** Google Play wants the policy reachable from inside the game too. The apps open it in the phone's browser. */
const PRIVACY_URL = 'https://github.com/atta-hamamah/new-football/blob/main/PRIVACY.md';

/** Each language by its own name, so everybody finds theirs. */
function showLanguages(stage: Stage): void {
  const home = () => {
    sfx.click();
    showHome(stage);
  };
  const pick = async (l: (typeof LANGUAGE_CODES)[number]) => {
    save.language = l;
    store(save);
    await setLanguage(l);
    home();
  };
  showScreen(
    h(
      'div',
      { class: 'menu languages' },
      h(
        'div',
        { class: 'head' },
        h('button', { class: 'icon-btn', id: 'back', title: t('common.back'), onclick: home }, h('span', { class: 'flip' }, '←')),
        h('h2', {}, t('home.language')),
        h('span', {}),
      ),
      h(
        'div',
        { class: 'col' },
        ...LANGUAGE_CODES.map((l) =>
          h(
            'button',
            {
              class: `btn big${l === language() ? '' : ' ghost'}`,
              id: `language-${l}`,
              lang: l,
              dir: LANGUAGES[l].dir,
              onclick: () => void pick(l),
            },
            LANGUAGES[l].name,
          ),
        ),
      ),
    ),
  );
}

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
            title: t('common.back'),
            onclick: () => {
              sfx.click();
              showHome(stage);
            },
          },
          h('span', { class: 'flip' }, '←'),
        ),
        h('h2', {}, t('howTo.title')),
        h('a', { class: 'text-btn', id: 'privacy', href: PRIVACY_URL, target: '_blank' }, t('howTo.privacy')),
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
        t('howTo.train'),
      ),
      h('div', { class: 'howto' }, ...HOW_TO.map((k) => h('div', {}, h('b', {}, t(`howTo.${k}.title`)), h('p', {}, t(`howTo.${k}.text`))))),
    ),
  );
}
