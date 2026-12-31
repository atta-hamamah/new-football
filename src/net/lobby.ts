// Wi-Fi lobby screens: host a game, or find and join one on the same network.

import { t, upper } from '../i18n';
import { KITS } from '../match/kits';
import { playSession } from '../match/home';
import { parseTactics, type TeamTactics } from '../match/tactics';
import { closeTactics, tacticsButton } from '../match/tacticsButton';
import type { Team } from '../match/types';
import type { Stage } from '../render/app';
import { sfx } from '../ui/audio';
import { banner, h, hex, showScreen } from '../ui/dom';
import { save, store } from '../ui/save';
import { LanClient } from './client';
import { devRelayBackend } from './devRelay';
import { LanHost } from './host';
import { farewell } from './farewell';
import { isNativeApp, nativeLanBackend } from './nativeLan';
import { captainOf, type LobbyPlayer } from './protocol';
import type { GameInfo, NetBackend } from './transport';

async function backend(): Promise<NetBackend | null> {
  if (isNativeApp()) return nativeLanBackend();
  return devRelayBackend();
}

function noWifiScreen(back: () => void): void {
  showScreen(
    h(
      'div',
      { class: 'menu' },
      h(
        'div',
        { class: 'head' },
        h('button', { class: 'icon-btn', onclick: back }, h('span', { class: 'flip' }, '←')),
        h('h2', {}, t('lobby.title')),
        h('span', {}),
      ),
      h('div', { class: 'end-icon' }, '📶'),
      h('p', { class: 'tagline' }, t('lobby.appOnly')),
      h('p', { class: 'muted small' }, t('lobby.browser')),
    ),
  );
}

/** Asks for a display name once, then remembers it. */
function withName(next: (name: string) => void, back: () => void): void {
  if (save.playerName) return next(save.playerName);
  const input = h('input', {
    class: 'name-input',
    id: 'name',
    maxlength: '14',
    placeholder: t('lobby.namePlaceholder'),
    dir: 'auto',
  } as never) as HTMLInputElement;
  const go = () => {
    const name = input.value.trim() || t('lobby.defaultName', { n: Math.floor(Math.random() * 900 + 100) });
    save.playerName = name;
    store(save);
    sfx.click();
    next(name);
  };
  input.addEventListener('keydown', (e) => e.key === 'Enter' && go());
  showScreen(
    h(
      'div',
      { class: 'menu' },
      h(
        'div',
        { class: 'head' },
        h('button', { class: 'icon-btn', onclick: back }, h('span', { class: 'flip' }, '←')),
        h('h2', {}, t('lobby.nameTitle')),
        h('span', {}),
      ),
      h('p', { class: 'tagline' }, t('lobby.nameHint')),
      h('div', { class: 'col' }, input, h('button', { class: 'btn big', id: 'name-ok', onclick: go }, t('common.continue'))),
    ),
  );
  setTimeout(() => input.focus(), 50);
}

function teamColumns(players: LobbyPlayer[], me: number, onMove: ((p: LobbyPlayer) => void) | null): HTMLElement {
  const col = (team: Team) =>
    h(
      'div',
      { class: 'team-col', style: `--team:${hex(KITS[team].color)}` },
      h('div', { class: 'team-col-head' }, t(team === 0 ? 'lobby.blue' : 'lobby.red')),
      ...players
        .filter((p) => p.team === team)
        .map((p) =>
          h(
            'div',
            { class: 'lobby-player' + (p.slot === me ? ' me' : '') },
            h('span', {}, p.slot === 0 ? '👑 ' : null, h('span', { dir: 'auto' }, p.name)),
            onMove ? h('button', { class: 'move', title: t('lobby.switchTeam'), onclick: () => onMove(p) }, '⇄') : null,
          ),
        ),
      h('div', { class: 'muted small' }, t('lobby.computers')),
    );
  return h('div', { class: 'teams' }, col(0), col(1));
}

export async function hostLobby(stage: Stage, back: () => void): Promise<void> {
  const be = await backend();
  if (!be) return noWifiScreen(back);
  withName(async (name) => {
    const host = new LanHost(be.host(), name);
    try {
      await host.open();
    } catch (e) {
      console.error(e);
      void banner(t('lobby.hostFailed'), 'bad', t('lobby.checkWifi'), 2500);
      return back();
    }
    let duration = 180;
    const leave = () => {
      closeTactics();
      host.close();
      back();
    };
    const render = () => {
      if (host.started) return;
      const chips = [120, 180, 300].map((sec) =>
        h(
          'button',
          {
            class: 'chip-btn' + (sec === duration ? ' on' : ''),
            onclick: () => {
              duration = sec;
              render();
            },
          },
          t('lobby.minutes', { n: sec / 60 }),
        ),
      );
      showScreen(
        h(
          'div',
          { class: 'menu lobby' },
          h(
            'div',
            { class: 'head' },
            h('button', { class: 'icon-btn', onclick: leave }, '✕'),
            h('h2', {}, t('lobby.yourGame')),
            h('span', {}),
          ),
          h(
            'div',
            { class: 'split' },
            h(
              'div',
              {},
              teamColumns(host.players, 0, (p) => host.setTeam(p.slot, p.team === 0 ? 1 : 0)),
            ),
            h(
              'div',
              {},
              h('p', { class: 'tagline' }, t('lobby.invite', { name })),
              h(
                'div',
                { class: 'col' },
                h('div', { class: 'chips' }, ...chips),
                lobbyTactics(host.players, 0, (now) => host.setTactics(now)),
                h(
                  'button',
                  { class: 'btn big', id: 'start-match', onclick: () => startMatch() },
                  t('lobby.start', { n: host.players.length }),
                ),
              ),
              h('p', { class: 'muted small' }, t('lobby.emptySpots')),
            ),
          ),
        ),
      );
    };
    const startMatch = () => {
      sfx.click();
      host.start(duration);
      // Leaving the match ends the hosted game (rematches happen from the full-time screen).
      playSession(stage, host, back);
    };
    host.setTactics(parseTactics(save.tactics));
    host.onLobby = () => render();
    render();
  }, back);
}

/** The tactics button for whoever sets them for my team; the others are told who does. */
function lobbyTactics(players: LobbyPlayer[], mySlot: number, onPick: (now: TeamTactics) => void): HTMLElement | null {
  const me = players.find((p) => p.slot === mySlot);
  if (!me) return null;
  const first = captainOf(players, me.team)!;
  if (first.slot === mySlot) return tacticsButton(me.team, onPick);
  return h('p', { class: 'muted small' }, t('lobby.captain', { name: first.name }));
}

export async function joinLobby(stage: Stage, back: () => void): Promise<void> {
  const be = await backend();
  if (!be) return noWifiScreen(back);
  withName(async (name) => {
    const finder = be.client();
    let games: GameInfo[] = [];
    const list = h('div', { class: 'col game-list' });
    const renderList = () => {
      list.replaceChildren(
        ...(games.length
          ? games.map((g) =>
              h('button', { class: 'btn big ghost game', onclick: () => void join(g) }, '⚽ ', h('span', { dir: 'auto' }, g.name)),
            )
          : [h('p', { class: 'muted searching' }, t('lobby.searching'))]),
      );
    };
    let stopFinding: () => void = () => {};
    const leave = () => {
      stopFinding();
      back();
    };
    showScreen(
      h(
        'div',
        { class: 'menu lobby' },
        h(
          'div',
          { class: 'head' },
          h('button', { class: 'icon-btn', onclick: leave }, h('span', { class: 'flip' }, '←')),
          h('h2', {}, t('lobby.joinTitle')),
          h('span', {}),
        ),
        h('p', { class: 'tagline' }, t('lobby.joinHint')),
        list,
      ),
    );
    renderList();
    try {
      let shown = '';
      stopFinding = await finder.discover((g) => {
        // Only rebuild when the list changes, so a button never vanishes under a finger.
        const key = g.map((x) => `${x.id}:${x.name}`).join('|');
        if (key === shown) return;
        shown = key;
        games = g;
        renderList();
      });
    } catch {
      void banner(t('lobby.searchFailed'), 'bad', t('lobby.checkWifi'), 2500);
    }

    const join = async (game: GameInfo) => {
      sfx.click();
      stopFinding();
      const client = new LanClient(be.client(), name);
      const leaveLobby = () => {
        closeTactics();
        client.close();
        back();
      };
      const render = () => {
        if (client.started) return;
        showScreen(
          h(
            'div',
            { class: 'menu lobby' },
            h(
              'div',
              { class: 'head' },
              h('button', { class: 'icon-btn', onclick: leaveLobby }, '✕'),
              h('h2', {}, client.hostName ? upper(t('lobby.theirGame', { name: client.hostName })) : t('lobby.theirGameUnknown')),
              h('span', {}),
            ),
            h(
              'div',
              { class: 'split' },
              h('div', {}, teamColumns(client.players, client.mySlot, null)),
              h(
                'div',
                {},
                h(
                  'div',
                  { class: 'col' },
                  h(
                    'button',
                    { class: 'btn big ghost', id: 'switch-team', onclick: () => client.setTeam(client.myTeam === 0 ? 1 : 0) },
                    t('lobby.switchTeam'),
                  ),
                  lobbyTactics(client.players, client.mySlot, (now) => client.setTactics(now)),
                ),
                h('p', { class: 'muted waiting' }, t('lobby.waiting')),
              ),
            ),
          ),
        );
      };
      client.onLobby = () => render();
      client.onStart = () => playSession(stage, client, back);
      client.onBye = (reason) => {
        if (!client.started) {
          closeTactics();
          void banner(t('lobby.left'), 'neutral', farewell(reason), 2000);
          back();
        }
      };
      try {
        await client.join(game);
        client.setTactics(parseTactics(save.tactics));
        render();
      } catch (e) {
        console.error(e);
        void banner(t('lobby.joinFailed'), 'bad', t('lobby.checkWifi'), 2000);
        back();
      }
    };
  }, back);
}
