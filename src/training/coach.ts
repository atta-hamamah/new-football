// The training screen: a strip at the top that says what to do, over the real match screen, with the button it is
// about lit up. What is taught, and whether it worked, is decided in lessons.ts and session.ts.

import { t } from '../i18n';
import type { MatchMode } from '../match/matchMode';
import type { Session } from '../match/session';
import type { Stage } from '../render/app';
import { haptic, sfx } from '../ui/audio';
import { h, root } from '../ui/dom';
import { save, store } from '../ui/save';
import { LESSONS, type Pointer } from './lessons';
import { type Progress, TrainingSession } from './session';

type Play = (stage: Stage, session: Session, back: () => void) => MatchMode;

/** For those at a keyboard. */
const KEYS: Record<Pointer, string> = { stick: 'W A S D', pass: 'J', shoot: 'K', long: 'L', through: 'I', fever: 'F' };

export function startTraining(stage: Stage, play: Play, back: () => void, playMatch: () => void): void {
  const session = new TrainingSession();
  let next = back;
  const mode = play(stage, session, () => {
    document.body.classList.remove('training');
    strip.remove();
    end?.remove();
    next();
  });
  document.body.classList.add('training');
  const keyboard = matchMedia('(pointer: fine)').matches;
  const title = h('b', {});
  const count = h('i', {});
  const text = h('p', {});
  const dots = h('div', { class: 'coach-dots' });
  const strip = h(
    'div',
    { class: 'coach glass', id: 'coach' },
    h('button', { class: 'icon-btn', id: 'coach-quit', title: t('coach.leave'), onclick: () => leave(back) }, '✕'),
    h('div', { class: 'coach-say' }, h('div', { class: 'coach-head' }, title, count, dots), text),
    h(
      'button',
      {
        class: 'btn ghost',
        id: 'coach-skip',
        onclick: () => {
          sfx.click();
          session.start(session.progress.at + 1);
        },
      },
      t('coach.skip'),
    ),
  );
  let end: HTMLElement | null = null;

  const leave = (then: () => void) => {
    next = then;
    mode.leave();
  };

  const finish = () => {
    save.trained = true;
    store(save);
    sfx.fanfare();
    strip.classList.add('hidden');
    end = h(
      'div',
      { class: 'panel end-panel', id: 'trained' },
      h('div', { class: 'end-icon' }, '🎓'),
      h('p', {}, t('coach.finished')),
      h('span', { class: 'muted' }, t('coach.finishedText')),
      h(
        'div',
        { class: 'row' },
        h(
          'button',
          { class: 'btn ghost', id: 'train-again', onclick: () => leave(() => startTraining(stage, play, back, playMatch)) },
          t('coach.repeat'),
        ),
        h('button', { class: 'btn', id: 'train-play', onclick: () => leave(playMatch) }, t('coach.playMatch')),
      ),
    );
    root().appendChild(end);
  };

  const show = (p: Progress) => {
    for (const el of document.querySelectorAll('.coach-on')) el.classList.remove('coach-on');
    if (p.finished) return finish();
    const { lesson, said } = p;
    title.textContent = t(`lessons.${lesson.id}.title`);
    count.textContent = lesson.times > 1 ? t('coach.count', { n: p.done, total: lesson.times }) : '';
    dots.replaceChildren(...LESSONS.map((_, i) => h('span', { class: i < p.at ? 'did' : i === p.at ? 'now' : '' })));
    text.textContent =
      said === 'done'
        ? t(p.done >= lesson.times ? 'coach.wellDone' : 'coach.onceMore')
        : t(said ? said.wrong : `lessons.${lesson.id}.text`);
    if (!said && keyboard && !lesson.drag) text.append(' ', h('kbd', { dir: 'ltr' }, KEYS[lesson.point]));
    strip.classList.toggle('good', said === 'done');
    strip.classList.toggle('bad', !!said && said !== 'done');
    if (said === 'done') {
      sfx.chargeFull();
      haptic(30);
    }
    const on = lesson.point === 'stick' ? '.stick-hint' : lesson.point === 'fever' ? '#fever' : `.act.${lesson.point}`;
    if (!said) document.querySelector(on)?.classList.add('coach-on');
  };
  session.onChange = show;
  root().appendChild(strip);
  show(session.progress);
}
