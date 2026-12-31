// A joining phone: sends its input, receives snapshots and draws them slightly in the
// past, so that movement stays smooth however unevenly they arrive (see playout.ts).

import type { Session } from '../match/session';
import type { TeamTactics } from '../match/tactics';
import { type Input, type MatchEvent, type Team } from '../match/types';
import { decodeSnapshot, type ViewState } from '../match/view';
import { Playout } from './playout';
import {
  type ByeMsg,
  decodeJson,
  decodeSnapFloats,
  encodeInput,
  encodeJson,
  type HelloMsg,
  type LobbyMsg,
  type LobbyPlayer,
  Msg,
  msgType,
  type PausedMsg,
  type PauseMsg,
  PROTOCOL_VERSION,
  type StartMsg,
  type TacticsMsg,
  type WelcomeMsg,
} from './protocol';
import type { ClientTransport, GameInfo } from './transport';

export class LanClient implements Session {
  mySlot = -1;
  readonly canRestart = false;
  pausedBy: readonly number[] = [];
  readonly names = new Map<number, string>();
  players: LobbyPlayer[] = [];
  hostName = '';
  started = false;
  /** Why it is over, once it is (see farewell.ts). */
  lost?: string;
  onLobby?: (players: LobbyPlayer[]) => void;
  onStart?: () => void;
  onBye?: (reason: string) => void;
  private readonly playout = new Playout();
  /** This phone's clock: moves with the frames, and `frameAt` is when the last one was. */
  private clock = 0;
  private frameAt = 0;
  private lastSent = '';
  private sinceSend = 0;

  constructor(
    private readonly transport: ClientTransport,
    readonly name: string,
    private readonly now: () => number = () => performance.now() / 1000,
  ) {
    this.frameAt = now();
    transport.onData = (d) => this.onData(d);
    transport.onClose = (reason) => {
      // The host has said goodbye already, and then hung up.
      if (this.lost) return;
      this.lost = reason;
      this.onBye?.(reason);
    };
  }

  get myTeam(): Team {
    return this.players.find((p) => p.slot === this.mySlot)?.team ?? 0;
  }

  async join(game: GameInfo): Promise<void> {
    await this.transport.connect(game);
    this.transport.send(encodeJson(Msg.Hello, { name: this.name, version: PROTOCOL_VERSION } satisfies HelloMsg));
  }

  setTeam(team: Team): void {
    this.transport.send(encodeJson(Msg.Team, { team }));
  }

  setTactics(t: TeamTactics): void {
    this.transport.send(encodeJson(Msg.Tactics, { ...t } satisfies TacticsMsg));
  }

  /** The host stops the match, and tells us (and everybody else) when it has. */
  pause(on: boolean): void {
    this.transport.send(encodeJson(Msg.Pause, { on } satisfies PauseMsg));
  }

  private onData(d: Uint8Array): void {
    switch (msgType(d)) {
      case Msg.Welcome:
        this.mySlot = decodeJson<WelcomeMsg>(d).slot;
        break;
      case Msg.Lobby: {
        const m = decodeJson<LobbyMsg>(d);
        this.players = m.players;
        this.hostName = m.hostName;
        for (const p of m.players) this.names.set(p.slot, p.name);
        this.onLobby?.(m.players);
        break;
      }
      case Msg.Start: {
        const m = decodeJson<StartMsg>(d);
        this.players = m.players;
        for (const p of m.players) this.names.set(p.slot, p.name);
        this.playout.clear();
        this.pausedBy = [];
        const first = !this.started;
        this.started = true;
        if (first) this.onStart?.();
        break;
      }
      case Msg.Snap: {
        const { view, events } = decodeSnapshot(decodeSnapFloats(d));
        // Messages come in between frames: a frame's worth of precision would not do.
        this.playout.push(view, events, this.clock + (this.now() - this.frameAt));
        break;
      }
      case Msg.Paused:
        this.pausedBy = decodeJson<PausedMsg>(d).by;
        this.playout.hold(this.pausedBy.length > 0);
        break;
      case Msg.Bye:
        {
          const m = decodeJson<ByeMsg>(d);
          this.lost = m.code ?? m.reason;
          this.onBye?.(this.lost);
        }
        break;
      default:
        break;
    }
  }

  update(dt: number, input: Input): { view: ViewState | null; events: MatchEvent[] } {
    this.clock += dt;
    this.frameAt = this.now();
    // Inputs: send at most 60/s, and immediately when they change.
    this.sinceSend += dt;
    const key = `${input.mx.toFixed(2)},${input.my.toFixed(2)},${input.pass},${input.shoot},${input.long},${input.through},${input.fever},${input.dive},${input.ax.toFixed(2)},${input.ay.toFixed(2)},${input.sx.toFixed(2)},${input.sy.toFixed(2)},${input.bend.toFixed(3)}`;
    if (key !== this.lastSent || this.sinceSend > 0.1) {
      if (this.sinceSend >= 1 / 60 || key !== this.lastSent) {
        this.transport.send(encodeInput(input));
        this.lastSent = key;
        this.sinceSend = 0;
      }
    }

    return this.playout.step(dt, this.clock);
  }

  restart(): void {}

  close(): void {
    this.transport.close();
  }
}
