// "Your tactics": shows what your team will play and opens the tactics card to change it before
// kick-off. Used by the match menu and by both sides of the Wi-Fi lobby.

import { sfx } from '../ui/audio';
import { h, root } from '../ui/dom';
import { save, store } from '../ui/save';
import { KITS } from './matchMode';
import { type PauseMenu, pauseMenu } from './pauseMenu';
import { identityOf, parseTactics, type TeamTactics } from './tactics';
import type { Team } from './types';

let card: PauseMenu | null = null;

/** Closes the card if it is open (the match is starting, or its screen has gone). */
export function closeTactics(): void {
  card?.close();
  card = null;
}

export function tacticsButton(team: Team = 0, onPick?: (t: TeamTactics) => void): HTMLButtonElement {
  const name = h('b', {}, identityOf(parseTactics(save.tactics)));
  const open = () => {
    if (card) return;
    sfx.unlock();
    sfx.click();
    card = pauseMenu({
      paused: false,
      current: parseTactics(save.tactics),
      colors: { mine: KITS[team].color, keeper: KITS[team].keeper, theirs: KITS[1 - team].color },
      onPick: (t) => {
        sfx.click();
        save.tactics = t;
        store(save);
        name.textContent = identityOf(t);
        onPick?.(t);
      },
      onResume: () => {
        sfx.click();
        closeTactics();
      },
    });
    root().appendChild(card.el);
  };
  return h('button', { class: 'plan-btn', id: 'edit-tactics', onclick: open }, h('span', {}, 'Your tactics'), name, h('i', {}, '›'));
}
