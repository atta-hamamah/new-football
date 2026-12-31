// The in-match menu: change what your team plays (any time, also mid-match), resume or quit.
// The same card, without the quit button, is used to set the team up before kick-off.

import { t } from '../i18n';
import { h } from '../ui/dom';
import { type TacticsPanelOptions, tacticsPanel } from './tacticsPanel';

export interface PauseMenuOptions extends TacticsPanelOptions {
  onResume: () => void;
  /** Left out before kick-off: there is no match to quit yet. */
  onQuit?: () => void;
}

export interface PauseMenu {
  el: HTMLElement;
  close(): void;
}

export function pauseMenu(o: PauseMenuOptions): PauseMenu {
  const panel = tacticsPanel(o);
  const el = h(
    'div',
    { class: 'pause-menu' },
    h(
      'div',
      { class: 'pause-card glass' },
      h(
        'div',
        { class: 'pause-head' },
        h('h3', {}, t(o.onQuit ? 'pause.title' : 'tactics.title')),
        panel.title,
        h(
          'div',
          { class: 'pause-actions' },
          o.onQuit ? h('button', { class: 'btn ghost', id: 'quit', onclick: o.onQuit }, t('pause.quit')) : null,
          h('button', { class: 'btn', id: 'resume', onclick: o.onResume }, t(o.onQuit ? 'pause.resume' : 'common.done')),
        ),
      ),
      panel.el,
    ),
  );
  return {
    el,
    close() {
      panel.destroy();
      el.remove();
    },
  };
}
