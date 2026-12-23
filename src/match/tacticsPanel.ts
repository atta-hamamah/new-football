// Picking what your team plays: three layers that work together (style, attack, defence), next to a
// live board that plays them. Used by the pause menu and before kick-off.

import { h } from '../ui/dom';
import { type Phase, TacticBoard } from './tacticBoard';
import { ATTACK_IDS, ATTACKS, DEFENCE_IDS, DEFENCES, identityOf, TACTIC_IDS, TACTICS, type TeamTactics } from './tactics';

const icon = (body: string) =>
  `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

const dot = (x: number, y: number) => `<circle cx="${x}" cy="${y}" r="1.7" fill="currentColor" stroke="none"/>`;

const ICONS: Record<string, string> = {
  balanced: icon('<path d="M12 4v16M5 20h14M4 8h16"/><path d="M4 8l-2 5a3 3 0 0 0 4 0zM20 8l-2 5a3 3 0 0 0 4 0z"/>'),
  possession: icon(`<path d="M6 7h12M18 7l-6 11M12 18L6 7" stroke-dasharray="2 2.6"/>${dot(6, 7)}${dot(18, 7)}${dot(12, 18)}`),
  direct: icon('<path d="M3 12h17M14 6l6 6-6 6"/>'),
  wings: icon('<path d="M3 5h12M12 2l3 3-3 3M3 19h12M12 16l3 3-3 3"/><path d="M19 7c2 3 2 7 0 10" stroke-dasharray="2 2.6"/>'),
  onetwo: icon('<path d="M4 16c3-9 13-9 16 0M16.5 14.5L20 16l1.5-3.5"/><path d="M4 20h9" stroke-dasharray="2 2.6"/>'),
  fluid: icon('<path d="M17 6a7 7 0 1 0 2 7M17 2v4.5h-4.5"/>' + dot(12, 12)),
  press: icon(`<path d="M3 5l5 4M21 5l-5 4M12 22v-6M5.500 9H8V6.500M18.500 9H16V6.500M9.500 18l2.500-2.500 2.500 2.500"/>${dot(12, 11)}`),
  man: icon(`<circle cx="8" cy="12" r="4.500"/><circle cx="16" cy="12" r="4.500"/>`),
  block: icon('<path d="M4 6h16M4 12h16M4 18h16M9 6v6M15 6v6M12 12v6"/>'),
};

export interface TacticsPanelOptions {
  current: TeamTactics;
  colors: { mine: number; keeper: number; theirs: number };
  onPick: (t: TeamTactics) => void;
}

export interface TacticsPanel {
  el: HTMLElement;
  /** The name of the mix, kept up to date. */
  title: HTMLElement;
  destroy(): void;
}

export function tacticsPanel(o: TacticsPanelOptions): TacticsPanel {
  let now: TeamTactics = { ...o.current };
  let phase: Phase = 'attack';
  const board = new TacticBoard(o.colors);
  const title = h('div', { class: 'identity' });
  const blurb = h('p', { class: 'tac-blurb' });
  const tabs = (['attack', 'defence'] as Phase[]).map((p) =>
    h('button', { class: 'phase', 'data-phase': p, onclick: () => show(p) }, p === 'attack' ? 'With the ball' : 'Without the ball'),
  );

  const describe = (key: keyof TeamTactics) => {
    const d = key === 'style' ? TACTICS[now.style] : key === 'attack' ? ATTACKS[now.attack] : DEFENCES[now.defence];
    blurb.replaceChildren(h('b', {}, d.name), ' ', d.id === 'standard' ? `No special ${key} plan: the general style on its own.` : d.blurb);
  };

  const show = (p: Phase) => {
    phase = p;
    for (const t of tabs) t.classList.toggle('on', t.dataset.phase === p);
    board.show(now, p);
  };

  const refresh = () => {
    for (const c of chips) {
      const on = now[c.dataset.layer as keyof TeamTactics] === c.dataset.id;
      c.classList.toggle('on', on);
      c.setAttribute('aria-pressed', String(on));
    }
    title.textContent = identityOf(now);
  };

  const pick = (key: keyof TeamTactics, id: string) => {
    // Attack and defence plans can be switched off again by tapping them.
    const next = key !== 'style' && now[key] === id ? 'standard' : id;
    now = { ...now, [key]: next };
    refresh();
    describe(key);
    show(key === 'defence' ? 'defence' : key === 'attack' ? 'attack' : phase);
    o.onPick(now);
  };

  const chips: HTMLButtonElement[] = [];
  const layer = (key: keyof TeamTactics, label: string, hint: string, defs: { id: string; name: string }[]) =>
    h(
      'div',
      { class: `layer ${key}` },
      h('div', { class: 'layer-head' }, h('b', {}, label), h('span', {}, hint)),
      h(
        'div',
        { class: 'layer-row' },
        ...defs.map((d) => {
          const b = h('button', {
            class: 'tactic',
            id: `${key === 'style' ? 'tactic' : key}-${d.id}`,
            'data-layer': key,
            'data-id': d.id,
            onclick: () => pick(key, d.id),
          });
          b.innerHTML = ICONS[d.id];
          b.append(h('span', {}, d.name));
          chips.push(b);
          return b;
        }),
      ),
    );

  const el = h(
    'div',
    { class: 'tac-body' },
    h('div', { class: 'board-side' }, h('div', { class: 'board-frame' }, board.canvas, h('div', { class: 'phases' }, ...tabs)), blurb),
    h(
      'div',
      { class: 'layers' },
      layer(
        'style',
        'General',
        'how you move the ball',
        TACTIC_IDS.map((id) => TACTICS[id]),
      ),
      layer(
        'attack',
        'Attack',
        'how you make chances',
        ATTACK_IDS.filter((id) => id !== 'standard').map((id) => ATTACKS[id]),
      ),
      layer(
        'defence',
        'Defence',
        'how you win it back',
        DEFENCE_IDS.filter((id) => id !== 'standard').map((id) => DEFENCES[id]),
      ),
    ),
  );
  refresh();
  describe(now.attack !== 'standard' ? 'attack' : 'style');
  show('attack');
  return { el, title, destroy: () => board.destroy() };
}
