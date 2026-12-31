import { describe, expect, it } from 'vitest';
import { NO_INPUT, PLAYERS_PER_TEAM } from '../../src/match/types';
import { decodeSnapshot, encodeSnapshot, viewFromSim } from '../../src/match/view';
import { MatchSim } from '../../src/match/sim';
import { readSwipe } from '../../src/match/swipe';
import { LanClient } from '../../src/net/client';
import { LanHost } from '../../src/net/host';
import { loopbackBackend } from '../../src/net/loopback';
import { decodeInput, decodeSnapFloats, encodeInput, encodeSnap } from '../../src/net/protocol';

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('protocol', () => {
  it('round-trips inputs, keeping a full push at the edge', () => {
    const i = decodeInput(
      encodeInput({
        ...NO_INPUT,
        mx: 0.6,
        my: 0.8,
        pass: true,
        shoot: false,
        long: false,
        through: true,
        fever: true,
        dive: 4,
        ax: -3.1,
        ay: 1.9,
      }),
    );
    expect(Math.hypot(i.mx, i.my)).toBeGreaterThanOrEqual(0.999);
    expect(i.pass).toBe(true);
    expect(i.shoot).toBe(false);
    expect(i.long).toBe(false);
    expect(i.through).toBe(true);
    expect(i.fever).toBe(true);
    // Aimed to within a few centimetres.
    expect(i.ax).toBeCloseTo(-3.1, 1);
    expect(i.ay).toBeCloseTo(1.9, 1);
    expect(i.dive).toBe(4);
    expect(decodeInput(encodeInput(NO_INPUT)).dive).toBe(-1);
  });

  it('round-trips snapshots with events', () => {
    const sim = new MatchSim({ duration: 60, difficulty: 1, seed: 1 });
    for (let k = 0; k < 200; k++) sim.step();
    const v = viewFromSim(sim);
    const bytes = encodeSnap(encodeSnapshot(v, [{ type: 'goal', team: 1, by: 9 }]));
    // Simulate an unaligned network buffer.
    const shifted = new Uint8Array(bytes.length + 1).subarray(1);
    shifted.set(bytes);
    const { view, events } = decodeSnapshot(decodeSnapFloats(shifted));
    expect(view.players).toHaveLength(2 * PLAYERS_PER_TEAM);
    expect(view.players[7].x).toBeCloseTo(v.players[7].x, 4);
    expect(view.state).toBe(v.state);
    expect(view.ball.owner).toBe(v.ball.owner);
    expect(events).toEqual([{ type: 'goal', team: 1, by: 9 }]);
  });
});

describe('tactics over Wi-Fi', () => {
  it('each side kicks off with what it set up beforehand, changes it mid-match, and keeps it for a rematch', async () => {
    const net = loopbackBackend();
    const host = new LanHost(net.host(), 'Atta');
    await host.open();
    const guest = new LanClient(net.client(), 'Sam');
    const games = await new Promise<{ id: string; name: string; address: string }[]>((res) => {
      void net.client().discover((g) => res(g));
    });
    const mine = { style: 'direct', attack: 'onetwo', defence: 'press', extras: [] } as const;
    const theirs = { style: 'possession', attack: 'wings', defence: 'block', extras: [] } as const;
    host.setTactics(mine);
    await guest.join(games[0]);
    guest.setTactics(theirs);
    await flush();
    await flush();
    // They swap sides in the lobby: the tactics go with the player, not with the shirt.
    host.setTeam(0, 1);
    host.setTeam(1, 0);
    host.start(60);
    expect(host.sim!.tactics).toEqual([theirs, mine]);

    const next = { style: 'balanced', attack: 'fluid', defence: 'man', extras: [] } as const;
    guest.setTactics(next);
    await flush();
    await flush();
    expect(host.sim!.tactics).toEqual([next, mine]);
    // Both screens are told.
    for (let f = 0; f < 6; f++) {
      host.update(1 / 60, NO_INPUT);
      await flush();
    }
    expect(guest.update(0, NO_INPUT).view!.tactics).toEqual([next, mine]);

    host.restart();
    expect(host.sim!.tactics).toEqual([next, mine]);
    host.close();
  });
});

describe('pausing over Wi-Fi', () => {
  const setUp = async () => {
    const net = loopbackBackend();
    const host = new LanHost(net.host(), 'Atta');
    await host.open();
    const games = await new Promise<{ id: string; name: string; address: string }[]>((res) => {
      void net.client().discover((g) => res(g));
    });
    let now = 0;
    const guests = ['Sam', 'Lea'].map((name) => new LanClient(net.client(), name, () => now));
    for (const g of guests) {
      await g.join(games[0]);
      await flush();
      await flush();
    }
    host.start(60);
    await flush();
    /** Frames of a match in which everybody pushes forward. Returns how far the drawn match moved in the last of them on Sam's phone. */
    const play = async (frames: number) => {
      let moved = 0;
      let was = guests[0].update(0, NO_INPUT).view;
      for (let f = 0; f < frames; f++) {
        now += 1 / 60;
        host.update(1 / 60, { ...NO_INPUT, my: 0.9, pass: f % 60 < 3 });
        await flush();
        const { view } = guests[0].update(1 / 60, { ...NO_INPUT, my: -0.9 });
        guests[1].update(1 / 60, NO_INPUT);
        moved = was && view ? view.players.reduce((n, p, i) => n + Math.hypot(p.x - was!.players[i].x, p.y - was!.players[i].y), 0) : 0;
        was = view;
      }
      return moved;
    };
    await play(120);
    expect(host.sim!.state).toBe('play');
    return { host, guests, play };
  };

  it('stops for everybody while anyone has the menu open, and everybody knows who', async () => {
    const { host, guests, play } = await setUp();
    const [sam, lea] = guests;
    expect(await play(10)).toBeGreaterThan(0);

    sam.pause(true);
    await flush();
    await flush();
    const tick = host.sim!.tick;
    expect(await play(90)).toBe(0);
    expect(host.sim!.tick).toBe(tick);
    for (const s of [host, sam, lea]) {
      expect(s.pausedBy).toEqual([1]);
      expect(s.names.get(1)).toBe('Sam');
    }

    // The host opens it too: it takes both to go on.
    host.pause(true);
    sam.pause(false);
    await flush();
    await flush();
    await play(30);
    expect(host.sim!.tick).toBe(tick);
    expect(lea.pausedBy).toEqual([0]);
    host.pause(false);
    await flush();
    expect(lea.pausedBy).toEqual([]);
    expect(await play(30)).toBeGreaterThan(0);
    expect(host.sim!.tick).toBeGreaterThan(tick + 20);
    host.close();
  });

  it('shows what a team plays as soon as it is picked, menu still open', async () => {
    const { host, guests, play } = await setUp();
    const next = { style: 'direct', attack: 'wings', defence: 'block', extras: [] } as const;
    guests[0].pause(true);
    guests[0].setTactics(next);
    await flush();
    await play(30);
    expect(guests[1].update(0, NO_INPUT).view!.tactics[guests[0].myTeam]).toEqual(next);
    host.close();
  });

  it('goes on when the one with the menu open leaves', async () => {
    const { host, guests, play } = await setUp();
    guests[1].pause(true);
    await flush();
    await flush();
    const tick = host.sim!.tick;
    await play(20);
    expect(host.sim!.tick).toBe(tick);
    guests[1].close();
    await flush();
    await flush();
    await play(20);
    expect(host.pausedBy).toEqual([]);
    expect(host.sim!.tick).toBe(tick + 20);
    host.close();
  });
});

describe('bending it over Wi-Fi', () => {
  it('the second phone draws a curve, and the ball flies it on both', async () => {
    const net = loopbackBackend();
    const host = new LanHost(net.host(), 'Atta');
    await host.open();
    const guest = new LanClient(net.client(), 'Sam');
    const games = await new Promise<{ id: string; name: string; address: string }[]>((res) => {
      void net.client().discover((g) => res(g));
    });
    await guest.join(games[0]);
    await flush();
    await flush();
    host.start(60);
    await flush();
    const sim = host.sim!;
    // Sam's team (red) attacks the other end: his man on the ball outside our box, everybody else well away.
    sim.state = 'play';
    sim.players.forEach((p, i) => Object.assign(p, { x: -22 + (i % 7), y: i < 7 ? 20 : 26, vx: 0, vy: 0 }));
    const me = PLAYERS_PER_TEAM + 6;
    Object.assign(sim.players[me], { x: 0, y: -20, protect: 99 });
    Object.assign(sim.ball, { owner: me, lastTouch: me, passTarget: -1, x: 0, y: -20.9 });
    sim.assignControl(true);
    expect(sim.players[me].human).toBe(1);
    // On his screen (goal on the right): to the right and up, at the top post, bowing out upwards.
    const finger = Array.from({ length: 13 }, (_, i) => {
      const k = i / 12;
      return { x: 90 * k, y: -35 * k - 100 * k * (1 - k) };
    });
    const flip = -1;
    const s = readSwipe(finger.map((p) => ({ x: p.y * flip, y: p.x * flip })))!;
    const drag = { sx: s.x, sy: s.y, bend: s.bend };
    let seen = 0;
    let widest = 0;
    for (let f = 0; f < 40; f++) {
      host.update(1 / 60, NO_INPUT);
      const v = guest.update(1 / 60, { ...NO_INPUT, ...drag, shoot: f < 8 }).view;
      await flush();
      seen = Math.max(seen, Math.abs(v?.duel?.bend ?? 0));
      if (sim.duel) {
        const d = sim.duel;
        expect(d.team).toBe(1);
        expect(d.ty).toBeLessThan(0);
        // Up on his screen is +x on the pitch: the top post, and the ball bows out that way.
        expect(d.zone.col).toBe(1);
        widest = Math.max(widest, sim.ball.x - (d.sx + (d.tx - d.sx) * Math.min(1, d.tick / d.ticks)));
      }
    }
    expect(widest).toBeGreaterThan(1);
    expect(seen).toBeCloseTo(Math.abs(s.bend), 2);
    host.close();
  });
});

describe('host + clients over a network', () => {
  it('discovers, joins, picks teams, starts and plays', async () => {
    const net = loopbackBackend();
    const host = new LanHost(net.host(), 'Atta');
    await host.open();

    const c1 = new LanClient(net.client(), 'Sam');
    const c2 = new LanClient(net.client(), 'Lea');
    let found: { id: string; name: string; address: string }[] = [];

    const transport = net.client();
    const games = await new Promise<{ id: string; name: string; address: string }[]>((res) => {
      void transport.discover((g) => res(g)).then((s) => s);
    });
    expect(games.map((g) => g.name)).toContain('Atta');
    found = games;

    await c1.join(found[0]);
    await c2.join(found[0]);
    await flush();
    await flush();
    expect(host.players.map((p) => p.name)).toEqual(['Atta', 'Sam', 'Lea']);
    // Auto-balanced: host on blue, first joiner on red, next on blue.
    expect(host.players.map((p) => p.team)).toEqual([0, 1, 0]);
    expect(c1.mySlot).toBe(1);
    expect(c2.players).toHaveLength(3);

    c2.setTeam(1);
    await flush();
    await flush();
    expect(host.players.find((p) => p.name === 'Lea')!.team).toBe(1);

    let started = 0;
    c1.onStart = () => started++;
    host.start(60);
    await flush();
    await flush();
    expect(started).toBe(1);

    // Run ~2 seconds: host simulates, clients send inputs and receive snapshots.
    // The host kicks off (taps PASS) after the whistle.
    for (let f = 0; f < 120; f++) {
      host.update(1 / 60, { ...NO_INPUT, pass: f === 66 });
      c1.update(1 / 60, { ...NO_INPUT, mx: 0.8, my: 0 });
      c2.update(1 / 60, NO_INPUT);
      await flush();
    }
    const v1 = c1.update(0, NO_INPUT).view;
    expect(v1).not.toBeNull();
    expect(v1!.players).toHaveLength(2 * PLAYERS_PER_TEAM);
    const sim = host.sim!;
    expect(sim.humans.size).toBe(3);
    // Sam's controlled player is moving in +x (his input) after kickoff.
    const sam = sim.players[sim.humans.get(1)!.controlled];
    expect(sam.team).toBe(1);
    expect(sam.vx).toBeGreaterThan(2);

    // A client leaving hands their player back to the computer.
    c2.close();
    await flush();
    await flush();
    expect(sim.humans.size).toBe(2);
    expect(host.players).toHaveLength(2);

    // Host leaving tells clients.
    const byes: string[] = [];
    c1.onBye = (r) => byes.push(r);
    host.close();
    await flush();
    await flush();
    // Once, though the connection goes too.
    expect(byes).toEqual(['hostLeft']);
  });
});
