// A pretend Wi-Fi link between a host and a joined phone: snapshots of a player running at a steady speed go out
// every tick (or every other: `every`), arrive whenever the air lets them, and we look at what the joined phone draws frame by frame.

import { Rng } from '../../../src/core/rng';
import { MatchSim } from '../../../src/match/sim';
import { encodeSnapshot, viewFromSim } from '../../../src/match/view';
import { LanClient } from '../../../src/net/client';
import { encodeSnap } from '../../../src/net/protocol';
import type { ClientTransport } from '../../../src/net/transport';

export interface Air {
  /** Seconds every message takes, how much more on average, and how often one is held up, by how much. */
  base: number;
  spread: number;
  hiccups: number;
  hiccup: [number, number];
}

export const GOOD: Air = { base: 0.004, spread: 0.002, hiccups: 0, hiccup: [0, 0] };
export const HOME: Air = { base: 0.006, spread: 0.008, hiccups: 0.03, hiccup: [0.04, 0.1] };
export const BUSY: Air = { base: 0.01, spread: 0.015, hiccups: 0.08, hiccup: [0.06, 0.16] };

const SPEED = 8;

export interface Seen {
  /** Share of frames in which a steadily running player stood still, or went more than twice as far as he should. */
  frozen: number;
  jumped: number;
  /** The longest he stood still (seconds), and how far off steady his speed was on average (0 = perfectly smooth). */
  longest: number;
  uneven: number;
  /** How far behind the host the picture was, on average (seconds). */
  behind: number;
}

export function watch(air: Air, seed = 1, seconds = 40, every = 1): Seen {
  const rng = new Rng(seed);
  const transport: ClientTransport = { discover: async () => () => {}, connect: async () => {}, send: () => {}, close: () => {} };
  let now = 0;
  const client = new LanClient(transport, 'Sam', () => now);
  const sim = new MatchSim({ duration: 180, difficulty: 1, seed: 1 });
  const base = viewFromSim(sim);
  // Everything that will arrive, and when: in order, like TCP.
  const mail: { at: number; data: Uint8Array }[] = [];
  let last = 0;
  for (let tick = every; tick < seconds * 60; tick += every) {
    const sent = tick / 60;
    const held = rng.chance(air.hiccups) ? air.hiccup[0] + rng.next() * (air.hiccup[1] - air.hiccup[0]) : 0;
    last = Math.max(last, sent + air.base - Math.log(1 - rng.next()) * air.spread + held);
    const players = base.players.map((p, i) => (i === 3 ? { ...p, x: 0, y: SPEED * sent } : p));
    mail.push({ at: last, data: encodeSnap(encodeSnapshot({ ...base, state: 'play', tick, players }, [])) });
  }
  let prev: number | null = null;
  let still = 0;
  const seen: Seen = { frozen: 0, jumped: 0, longest: 0, uneven: 0, behind: 0 };
  let frames = 0;
  const input = { mx: 0, my: 0, sx: 0, sy: 0, bend: 0, ax: 0, ay: 0, dive: -1 } as never;
  while (now < seconds - 1) {
    const dt = 1 / 60;
    // Messages come in between frames.
    const end = now + dt;
    while (mail.length && mail[0].at <= end) {
      const m = mail.shift()!;
      now = Math.max(now, m.at);
      transport.onData?.(m.data);
    }
    now = end;
    const { view } = client.update(dt, input);
    const y = view?.players[3].y ?? null;
    if (now > 3 && y !== null && prev !== null) {
      const share = (y - prev) / (SPEED * dt);
      frames++;
      seen.uneven += Math.abs(share - 1);
      seen.behind += now - y / SPEED;
      if (share < 0.1) {
        seen.frozen++;
        still += dt;
        seen.longest = Math.max(seen.longest, still);
      } else still = 0;
      if (share > 2) seen.jumped++;
    }
    prev = y;
  }
  for (const k of ['frozen', 'jumped', 'uneven', 'behind'] as const) seen[k] /= frames;
  return seen;
}
