// The in-match menu: change what your team plays (any time, also mid-match), resume or quit.
// The same card, without the quit button, is used to set the team up before kick-off.

import { h } from '../ui/dom';
import { type TacticsPanelOptions, tacticsPanel } from './tacticsPanel';

export interface PauseMenuOptions extends TacticsPanelOptions {
  /** Whether the match is stopped while the menu is open (false on Wi-Fi: it goes on). */
  paused: boolean;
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
        h('h3', {}, o.paused && o.onQuit ? 'PAUSED' : 'TACTICS'),
        panel.title,
        h(
          'div',
          { class: 'pause-actions' },
          o.onQuit ? h('button', { class: 'btn ghost', id: 'quit', onclick: o.onQuit }, 'Quit') : null,
          h('button', { class: 'btn', id: 'resume', onclick: o.onResume }, o.onQuit ? 'Resume' : 'Done'),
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
