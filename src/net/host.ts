// The host phone: runs the lobby, then the authoritative match. Every client only sends
// inputs; the host simulates and broadcasts a snapshot every tick, 60 times a second.

import type { Session } from '../match/session';
import { SimRunner } from '../match/session';
import { MatchSim } from '../match/sim';
import { DEFAULT_TACTICS, parseTactics, type TeamTactics } from '../match/tactics';
import { type Input, type MatchEvent, NO_INPUT, type Team } from '../match/types';
import { encodeSnapshot, type ViewState, viewFromSim } from '../match/view';
import {
  type ByeMsg,
  decodeInput,
  decodeJson,
  encodeJson,
  encodeSnap,
  type HelloMsg,
  type LobbyMsg,
  captainOf,
  type LobbyPlayer,
  Msg,
  msgType,
  type PausedMsg,
  type PauseMsg,
  PROTOCOL_VERSION,
  type StartMsg,
  type TacticsMsg,
  type TeamMsg,
} from './protocol';
import type { HostTransport } from './transport';

export const MAX_PLAYERS = 12;

export class LanHost implements Session {
  readonly mySlot = 0;
  readonly canRestart = true;
  pausedBy: readonly number[] = [];
  /** Seconds since the others last heard from us, while the match is paused. */
  private quiet = 0;
  /** What each player brought along, by slot. A team kicks off with its first player's. */
  private readonly brought = new Map<number, TeamTactics>();
  /** What each team plays, as its players last picked it in the match (kept for rematches). */
  private readonly tactics: [TeamTactics, TeamTactics] = [DEFAULT_TACTICS, DEFAULT_TACTICS];
  readonly names = new Map<number, string>();
  players: LobbyPlayer[] = [];
  started = false;
  duration = 180;
  onLobby?: (players: LobbyPlayer[]) => void;
  private readonly peerSlot = new Map<string, number>();
  private readonly inputs = new Map<number, Input>();
  private runner: SimRunner | null = null;

  constructor(
    private readonly transport: HostTransport,
    readonly hostName: string,
  ) {
    this.players.push({ slot: 0, name: hostName, team: 0 });
    this.names.set(0, hostName);
    transport.onData = (peer, data) => this.onData(peer, data);
    transport.onLeave = (peer) => this.onLeave(peer);
  }

  get myTeam(): Team {
    return this.players.find((p) => p.slot === 0)?.team ?? 0;
  }

  async open(): Promise<void> {
    await this.transport.start(this.hostName);
  }

  private nextSlot(): number {
    for (let s = 1; s < MAX_PLAYERS; s++) if (!this.players.some((p) => p.slot === s)) return s;
    return -1;
  }

  private teamWithRoom(): Team {
    const c0 = this.players.filter((p) => p.team === 0).length;
    const c1 = this.players.filter((p) => p.team === 1).length;
    return c1 < c0 ? 1 : 0;
  }

  private onData(peer: string, data: Uint8Array): void {
    switch (msgType(data)) {
      case Msg.Hello: {
        const hello = decodeJson<HelloMsg>(data);
        if (hello.version !== PROTOCOL_VERSION) {
          this.transport.send(peer, encodeJson(Msg.Bye, { reason: 'Different game version. Update the app.' } satisfies ByeMsg));
          return;
        }
        if (this.started) {
          this.transport.send(peer, encodeJson(Msg.Bye, { reason: 'Match already started.' } satisfies ByeMsg));
          return;
        }
        const slot = this.nextSlot();
        if (slot < 0) {
          this.transport.send(peer, encodeJson(Msg.Bye, { reason: 'Game is full.' } satisfies ByeMsg));
          return;
        }
        const name = (hello.name || `Player ${slot + 1}`).slice(0, 14);
        this.peerSlot.set(peer, slot);
        this.players.push({ slot, name, team: this.teamWithRoom() });
        this.names.set(slot, name);
        this.transport.send(peer, encodeJson(Msg.Welcome, { slot }));
        this.broadcastLobby();
        break;
      }
      case Msg.Team: {
        const slot = this.peerSlot.get(peer);
        const p = this.players.find((x) => x.slot === slot);
        if (p && !this.started) {
          p.team = decodeJson<TeamMsg>(data).team === 1 ? 1 : 0;
          this.broadcastLobby();
        }
        break;
      }
      case Msg.Input: {
        const slot = this.peerSlot.get(peer);
        if (slot !== undefined) this.inputs.set(slot, decodeInput(data));
        break;
      }
      case Msg.Pause: {
        const slot = this.peerSlot.get(peer);
        if (slot !== undefined) this.menu(slot, decodeJson<PauseMsg>(data).on === true);
        break;
      }
      case Msg.Tactics: {
        const p = this.players.find((x) => x.slot === this.peerSlot.get(peer));
        if (p) this.pickTactics(p, parseTactics(decodeJson<TacticsMsg>(data)));
        break;
      }
      default:
        break;
    }
  }

  private onLeave(peer: string): void {
    const slot = this.peerSlot.get(peer);
    if (slot === undefined) return;
    this.peerSlot.delete(peer);
    this.players = this.players.filter((p) => p.slot !== slot);
    this.inputs.delete(slot);
    this.brought.delete(slot);
    // Their player is handed back to the computer, and nobody waits for them.
    this.runner?.sim.removeHuman(slot);
    this.menu(slot, false);
    this.broadcastLobby();
  }

  pause(on: boolean): void {
    this.menu(this.mySlot, on);
  }

  /** Somebody opens or closes the pause menu: the match stops for the first and goes on after the last. */
  private menu(slot: number, open: boolean): void {
    if (!this.started || open === this.pausedBy.includes(slot)) return;
    this.pausedBy = open ? [...this.pausedBy, slot] : this.pausedBy.filter((s) => s !== slot);
    this.quiet = 0;
    this.transport.broadcast(encodeJson(Msg.Paused, { by: [...this.pausedBy] } satisfies PausedMsg));
  }

  setTactics(t: TeamTactics): void {
    this.pickTactics(this.players[0], t);
  }

  /** Before kick-off a player's tactics go with them, whichever team they end up in; after it they are the team's. */
  private pickTactics(p: LobbyPlayer, t: TeamTactics): void {
    this.brought.set(p.slot, t);
    if (!this.started) return;
    this.tactics[p.team] = t;
    this.runner?.sim.setTactics(p.team, t);
  }

  setTeam(slot: number, team: Team): void {
    const p = this.players.find((x) => x.slot === slot);
    if (!p || this.started) return;
    p.team = team;
    this.broadcastLobby();
  }

  broadcastLobby(): void {
    const msg: LobbyMsg = { players: this.players, hostName: this.hostName, started: this.started };
    this.transport.broadcast(encodeJson(Msg.Lobby, msg));
    this.onLobby?.(this.players);
  }

  start(duration = this.duration): void {
    this.duration = duration;
    if (!this.started) {
      for (const team of [0, 1] as Team[]) {
        const first = captainOf(this.players, team);
        this.tactics[team] = (first && this.brought.get(first.slot)) ?? DEFAULT_TACTICS;
      }
    }
    this.started = true;
    for (const slot of this.pausedBy) this.menu(slot, false);
    const roster = [...this.players];
    this.runner = new SimRunner(() => {
      const sim = new MatchSim({ duration, difficulty: 1, seed: (Math.random() * 2 ** 32) >>> 0 });
      for (const p of roster) if (this.players.some((q) => q.slot === p.slot)) sim.addHuman(p.slot, p.team, p.name);
      for (const team of [0, 1] as Team[]) if (sim.teamHasHuman(team)) sim.setTactics(team, this.tactics[team]);
      return sim;
    });
    this.transport.broadcast(encodeJson(Msg.Start, { duration, players: roster } satisfies StartMsg));
    this.broadcastLobby();
  }

  // --- Session ----------------------------------------------------------------------------

  update(dt: number, input: Input): { view: ViewState | null; events: MatchEvent[] } {
    if (!this.runner) return { view: null, events: [] };
    const runner = this.runner;
    if (this.pausedBy.length) {
      // Still there, and this is what everybody plays now: tactics are what the menu is for.
      this.quiet += dt;
      if (this.quiet > 0.25) {
        this.quiet = 0;
        this.transport.broadcast(encodeSnap(encodeSnapshot(viewFromSim(runner.sim), [])));
      }
      return { view: runner.view(), events: [] };
    }
    const events = runner.advance(
      dt,
      () => {
        const m = new Map(this.inputs);
        m.set(0, input);
        for (const p of this.players) if (!m.has(p.slot)) m.set(p.slot, NO_INPUT);
        return m;
      },
      (ev) => {
        // Half a kilobyte: nothing for Wi-Fi, and the sooner it is there the less the others have to wait.
        this.transport.broadcast(encodeSnap(encodeSnapshot(viewFromSim(runner.sim), ev)));
      },
    );
    return { view: runner.view(), events };
  }

  restart(): void {
    this.start(this.duration);
  }

  close(): void {
    this.transport.broadcast(encodeJson(Msg.Bye, { reason: 'The host left.' } satisfies ByeMsg));
    this.transport.stop();
  }

  /** For tests. */
  get sim(): MatchSim | null {
    return this.runner?.sim ?? null;
  }
}
