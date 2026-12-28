// What a joined phone draws, and when. Snapshots leave the host evenly, one every tick, but Wi-Fi hands them over
// in fits and starts. So they are played back on the host's own clock (every snapshot says when it is from),
// far enough behind it that the next one is nearly always there already: a little on a good network, more on a bad
// one. One that is late all the same is bridged by letting everybody run on the way they were going.

import { type MatchEvent, TICK_HZ } from '../match/types';
import { ahead, interpolate, type ViewState } from '../match/view';

/** The last few seconds decide how much the network can be trusted. */
const WINDOW = 4;
/** This share of the snapshots has to arrive in time. */
const IN_TIME = 0.92;
/** Seconds to spare on top. */
const SPARE = 0.012;
/** The most it falls behind, however bad the network is. */
const MOST = 0.3;
/** Catching up and falling back: this much faster or slower, so little that nobody sees it. Further off than JUMP it goes there at once. */
const FASTER = 0.06;
const SLOWER = 0.1;
const JUMP = 0.5;
/** Everybody runs on for this long at most, and is back where he should be in about this time (seconds). */
const RUN_ON = 0.14;
const SETTLE = 0.07;
/** Further off than this (m) it is not worth pretending. */
const FAR = 2.5;

interface Snap {
  t: number;
  view: ViewState;
}

export class Playout {
  private snaps: Snap[] = [];
  private events: { t: number; e: MatchEvent }[] = [];
  private lags: { at: number; t: number; lag: number }[] = [];
  /** How far behind the newest snapshots to stay: they are this old when nearly all of them are here, plus the gap between two. */
  private wait = 0;
  /** The host's time that is being drawn. */
  private head = NaN;
  /** While running on: how far each player and the ball (last) is from where he should be. */
  private off: { x: number; y: number }[] = [];
  private drawn: ViewState | null = null;
  private ranOn = false;
  /** Paused: nobody runs on. Off again with the first new snapshot, which is where the clock starts from. */
  private held = false;
  private goOn = false;

  /** A snapshot has come in at `now` (this phone's clock, seconds). */
  push(view: ViewState, events: readonly MatchEvent[], now: number): void {
    const newest = this.snaps[this.snaps.length - 1];
    if (newest && view.tick === newest.view.tick) {
      newest.view = view; // paused, and somebody has changed their tactics
      return;
    }
    if (newest && view.tick <= newest.view.tick) {
      if (view.tick >= newest.view.tick - 2 * TICK_HZ) return; // out of order
      this.clear(); // a rematch
    }
    const t = view.tick / TICK_HZ;
    this.snaps.push({ t, view });
    for (const e of events) this.events.push({ t, e });
    // The host stood still for a while (a pause, or a call coming in): what we knew about its clock is worth nothing now.
    if (this.goOn || (this.lags.length && now - t > Math.min(...this.lags.map((l) => l.lag)) + JUMP)) this.lags = [];
    if (this.goOn) this.held = this.goOn = false;
    this.lags.push({ at: now, t, lag: now - t });
    while (this.lags[0].at < now - WINDOW) this.lags.shift();
    this.wait = this.slowest() + this.interval() + SPARE;
  }

  /** The match is paused, or goes on. */
  hold(on: boolean): void {
    if (on) this.held = true;
    this.goOn = this.held && !on;
  }

  clear(): void {
    this.snaps = [];
    this.lags = [];
    this.off = [];
    this.head = NaN;
    this.drawn = null;
    this.ranOn = this.held = this.goOn = false;
  }

  /** How long after it left the host nearly every snapshot is here (on the two phones' clocks, so only good for comparing). */
  private slowest(): number {
    const l = this.lags.map((x) => x.lag).sort((a, b) => a - b);
    return Math.min(l[Math.floor((l.length - 1) * IN_TIME)], l[0] + MOST);
  }

  /** Seconds between two snapshots, as this host sends them. */
  private interval(): number {
    const l = this.lags;
    return l.length > 1 ? Math.min(1 / 15, (l[l.length - 1].t - l[0].t) / (l.length - 1)) : 1 / 30;
  }

  /** One frame of `dt` seconds: what to draw, and everything that has happened by then. */
  step(dt: number, now: number): { view: ViewState | null; events: MatchEvent[] } {
    const { snaps } = this;
    if (!snaps.length) return { view: null, events: this.happened(Infinity) };
    const newest = snaps[snaps.length - 1];
    const was = this.head;
    const goal = now - this.wait;
    const gap = goal - (this.head + dt);
    if (!(Math.abs(gap) < JUMP)) this.head = goal;
    else this.head += dt * (1 + Math.max(-SLOWER, Math.min(FASTER, gap * 1.5)));
    this.head = Math.min(this.head, !this.held ? newest.t + RUN_ON : was > newest.t ? was : newest.t);

    const late = this.head > newest.t;
    if (this.ranOn && !late) this.found(this.at(was));
    this.ranOn = late;
    while (snaps.length > 2 && snaps[1].t <= this.head) snaps.shift();
    this.drawn = this.settle(this.at(this.head), dt);
    return { view: this.drawn, events: this.happened(this.head) };
  }

  /** The match as it was at `t`, or as it probably is if nothing that new has come in. */
  private at(t: number): ViewState {
    const { snaps } = this;
    let i = snaps.length - 1;
    while (i > 1 && snaps[i - 1].t > t) i--;
    const [a, b] = [snaps[Math.max(0, i - 1)], snaps[i]];
    if (a === b || t <= a.t) return a.view;
    const k = (t - a.t) / (b.t - a.t);
    return k > 1 ? ahead(a.view, b.view, k) : interpolate(a.view, b.view, k);
  }

  /** After running on, the real thing is in: `v` is how it really was when the last frame was drawn. */
  private found(v: ViewState): void {
    const was = this.drawn;
    if (!was || was.players.length !== v.players.length) return;
    const spots = [...v.players, v.ball];
    this.off = [...was.players, was.ball].map((p, i) => {
      const d = { x: p.x - spots[i].x, y: p.y - spots[i].y };
      return Math.hypot(d.x, d.y) < FAR ? d : { x: 0, y: 0 };
    });
  }

  /** What was drawn wrong slides over to where it should be instead of jumping there. */
  private settle(v: ViewState, dt: number): ViewState {
    if (!this.off.length) return v;
    const k = Math.exp(-dt / SETTLE);
    this.off = this.off.map((o) => ({ x: o.x * k, y: o.y * k }));
    if (this.off.length !== v.players.length + 1 || this.off.every((o) => Math.hypot(o.x, o.y) < 0.01)) {
      this.off = [];
      return v;
    }
    const put = <T extends { x: number; y: number }>(p: T, i: number): T => ({ ...p, x: p.x + this.off[i].x, y: p.y + this.off[i].y });
    return { ...v, players: v.players.map(put), ball: put(v.ball, v.players.length) };
  }

  /** Sounds and shouts belong to the moment they happened in: they wait until it is drawn. */
  private happened(t: number): MatchEvent[] {
    const n = this.events.findIndex((x) => x.t > t);
    return this.events.splice(0, n < 0 ? this.events.length : n).map((x) => x.e);
  }
}
