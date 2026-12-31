// The thread between players, and what it does to a man who is caught in it: fine strands wound round each other with
// light running along them, a loop that draws tight, and silk wrapped round him until he has worked himself free.
// `under` lies on the grass below the players, `over` on top of them. Everything is in world pixels.

import { Graphics } from 'pixi.js';
import { TIE_TIME, wouldTie } from '../match/thread';
import type { Team } from '../match/types';
import type { ViewState } from '../match/view';
import { arc } from './arc';
import type { Pt } from './camera';

/** Mine is silver blue, theirs rose. */
const SILK = { mine: 0xc4f3ff, theirs: 0xffa9c0 } as const;
const CORE = 0xffffff;
/** The light round it: added to green grass this comes out in the colour of the silk. */
const GLOW = { mine: 0x5f7dff, theirs: 0xff3f70 } as const;
const glowOf = (silk: number) => (silk === SILK.mine ? GLOW.mine : GLOW.theirs);
/** Seconds: a new thread settles down, a cut one springs back, a loop draws tight, and the silk falls off him. */
const SETTLE = 0.9;
const SNAP = 0.4;
const TIGHTEN = 0.34;
const FREED = 0.4;
/** Bands of silk round a man: they give way one after the other. */
const BANDS = 5;

interface Strand {
  a: number;
  b: number;
  team: Team;
  /** Share of its life gone, seconds since it was spun, and since it was cut (-1 = it holds). */
  age: number;
  t: number;
  cut: number;
  /** Fades instead of springing back. */
  soft: boolean;
}

interface Loop {
  who: number[];
  men: number[];
  team: Team;
  t: number;
}

const ease = (k: number) => k * k * (3 - 2 * k);
const clamp01 = (k: number) => Math.max(0, Math.min(1, k));

export class Silk {
  /** Its light, added to the grass; the strands themselves; and what goes over a man. */
  readonly light = new Graphics();
  readonly under = new Graphics();
  readonly over = new Graphics();
  private readonly strands = new Map<string, Strand>();
  private loops: Loop[] = [];
  /** Per player: seconds he has been tied up, and since he got free (-1 = he is, or never was). */
  private readonly held: { t: number; free: number; team: Team }[] = [];
  /** Whoever has just passed: a thread runs from him to the ball. */
  private from = -1;
  private time = 0;

  constructor(
    private readonly mine: Team,
    /** Radius of a player (px). */
    private readonly R: number,
  ) {
    this.light.blendMode = 'add';
  }

  private color(team: Team): number {
    return team === this.mine ? SILK.mine : SILK.theirs;
  }

  /** The ball has been played: the thread spins out behind it. */
  spin(from: number): void {
    this.from = from;
  }

  /** A loop closes round these men. */
  tie(who: number[], men: number[], team: Team): void {
    this.loops.push({ who, men, team, t: 0 });
    // It takes its threads with it.
    for (const s of this.strands.values()) if (s.cut < 0) [s.cut, s.soft] = [0, true];
  }

  /** `at`: where a player is, `me`: the slot whose passes are shown before they are played, `aim`: who that pass is for. */
  draw(v: ViewState, dt: number, at: (i: number) => Pt, ball: Pt, me: number, aim: number): void {
    this.time += dt;
    const g = this.under.clear();
    this.light.clear();
    const o = this.over.clear();
    this.follow(v, dt);
    this.promise(g, v, at, me, aim);
    for (const s of this.strands.values()) this.strand(g, s, at(s.a), at(s.b));
    const p = v.players[this.from];
    if (v.ball.owner >= 0 || v.state !== 'play') this.from = -1;
    else if (p && p.role > 0) this.line(g, at(this.from), ball, this.color(p.team), 0.5, 5, 0, 1, true);
    this.loops = this.loops.filter((l) => (l.t += dt) < TIGHTEN);
    for (const l of this.loops) this.tighten(g, l, at);
    v.players.forEach((q, i) => {
      const h = (this.held[i] ??= { t: 0, free: FREED, team: this.mine });
      if (q.tied) {
        if (h.free >= 0) Object.assign(h, { t: 0, free: -1, team: 1 - q.team });
        h.t += dt;
      } else if (h.free < 0) h.free = 0;
      else h.free += dt;
      if (h.free < FREED) this.wrap(o, at(i), h, i);
    });
  }

  /** Which threads there are, and what became of those that are gone. */
  private follow(v: ViewState, dt: number): void {
    const now = new Set<string>();
    for (let k = 1; k < v.thread.length; k++) {
      const [a, b] = [v.thread[k - 1].i, v.thread[k].i];
      const key = `${Math.min(a, b)}-${Math.max(a, b)}`;
      now.add(key);
      const s = this.strands.get(key);
      const { age } = v.thread[k];
      if (s && s.cut < 0 && age >= s.age) s.age = age;
      else this.strands.set(key, { a, b, team: v.players[a].team, age, t: 0, cut: -1, soft: false });
    }
    for (const [key, s] of this.strands) {
      s.t += dt;
      if (s.cut < 0 && !now.has(key)) [s.cut, s.soft] = [0, s.age > 0.9 || v.state !== 'play'];
      else if (s.cut >= 0 && (s.cut += dt) > SNAP) this.strands.delete(key);
    }
  }

  private strand(g: Graphics, s: Strand, a: Pt, b: Pt): void {
    const c = this.color(s.team);
    // Plucked when it is new; thin and flickering before it goes.
    const pluck = Math.exp(-s.t / (SETTLE * 0.35)) * Math.sin(s.t * 34) * 13;
    const last = clamp01((1 - s.age) * 3.5);
    const alpha = (0.35 + 0.65 * last) * (last < 1 ? 0.85 + 0.15 * Math.sin(this.time * 22) : 1);
    if (s.cut < 0) return this.line(g, a, b, c, alpha, pluck);
    const k = s.cut / SNAP;
    if (s.soft) return this.line(g, a, b, c, alpha * (1 - k), 0);
    // Snapped in the middle: both ends whip back to their men.
    const end = 0.5 * (1 - ease(k));
    this.line(g, a, b, c, 1 - k, 16 * Math.sin(k * 14) * (1 - k), 0, end);
    this.line(g, a, b, c, 1 - k, -16 * Math.sin(k * 14) * (1 - k), 1 - end, 1);
  }

  /** Two fine strands wound round each other between a and b, in a soft light, with a glint running along. Only from k0 to k1 of the way. */
  private line(g: Graphics, a: Pt, b: Pt, color: number, alpha: number, bow: number, k0 = 0, k1 = 1, loose = false): void {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d = Math.hypot(dx, dy);
    if (d < this.R * 2.4 || alpha <= 0.01 || k1 - k0 < 0.02) return;
    const [ux, uy] = [dx / d, dy / d];
    // From rim to rim.
    const s0 = this.R * 1.05;
    const len = d - s0 * (loose ? 1.2 : 2);
    const n = Math.max(6, Math.min(22, Math.round((len * (k1 - k0)) / 16)));
    const turns = Math.max(2, Math.round(len / 95));
    const point = (k: number, side: number) => {
      const tied = Math.sin(k * Math.PI);
      const off = side * Math.sin(k * turns * Math.PI + this.time * 2.4) * 4.2 * Math.min(1, tied * 2.5) + bow * tied;
      return { x: a.x + ux * (s0 + len * k) - uy * off, y: a.y + uy * (s0 + len * k) + ux * off };
    };
    const trace = (g: Graphics, side: number) => {
      for (let i = 0; i <= n; i++) {
        const p = point(k0 + ((k1 - k0) * i) / n, side);
        if (i) g.lineTo(p.x, p.y);
        else g.moveTo(p.x, p.y);
      }
      return g;
    };
    trace(this.light, 0).stroke({ width: 18, color: glowOf(color), alpha: 0.2 * alpha, cap: 'round', join: 'round' });
    trace(this.light, 0).stroke({ width: 9, color: glowOf(color), alpha: 0.3 * alpha, cap: 'round', join: 'round' });
    trace(g, 1).stroke({ width: 2.1, color, alpha: 0.85 * alpha, cap: 'round', join: 'round' });
    trace(g, -1).stroke({ width: 1.5, color: CORE, alpha: 0.6 * alpha, cap: 'round', join: 'round' });
    // The glint, brightest half way.
    const k = (this.time * 0.75 + a.x * 0.01) % 1;
    if (k < k0 || k > k1) return;
    const p = point(k, 0);
    const shine = Math.sin(k * Math.PI) * alpha;
    this.light.circle(p.x, p.y, 10).fill({ color: glowOf(color), alpha: 0.6 * shine });
    g.circle(p.x, p.y, 3).fill({ color: CORE, alpha: 0.95 * shine });
  }

  /** My next pass would close a loop: the missing side is dotted in, and when it is the one I am pointing at, the loop lights up. */
  private promise(g: Graphics, v: ViewState, at: (i: number) => Pt, me: number, aim: number): void {
    const from = v.ball.owner;
    if (v.state !== 'play' || from < 0 || v.players[from].human !== me || v.thread.length < 3) return;
    v.players.forEach((q, j) => {
      if (q.team !== this.mine || j === from || q.role === 0) return;
      const t = wouldTie(v.players, v.thread, from, j);
      if (!t) return;
      const on = j === aim;
      const beat = 0.5 + 0.5 * Math.sin(this.time * 7);
      const a = at(from);
      const b = at(j);
      const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const gap = 15;
      for (let s = this.R * 1.4 + ((this.time * 40) % gap); s < d - this.R * 1.3; s += gap)
        g.circle(a.x + ((b.x - a.x) * s) / d, a.y + ((b.y - a.y) * s) / d, on ? 3 : 2).fill({ color: SILK.mine, alpha: on ? 0.95 : 0.5 });
      if (!on) return;
      g.poly(t.loop.flatMap((i) => [at(i).x, at(i).y])).fill({ color: SILK.mine, alpha: 0.13 + 0.09 * beat });
      for (const i of t.men) {
        const m = at(i);
        for (let k = 0; k < 4; k++) {
          const a0 = this.time * 1.6 + (k * Math.PI) / 2;
          arc(g, m.x, m.y, this.R * (1.55 + 0.12 * beat), a0, a0 + 0.8).stroke({ width: 3, color: SILK.mine, alpha: 0.9, cap: 'round' });
        }
      }
    });
  }

  /** The loop draws in from the players who made it on to the men inside. */
  private tighten(g: Graphics, l: Loop, at: (i: number) => Pt): void {
    const k = clamp01(l.t / TIGHTEN);
    const c = this.color(l.team);
    const pull = k * k;
    for (const m of l.men) {
      const o = at(m);
      const pts = l.who.map((i) => {
        const p = at(i);
        const d = Math.hypot(p.x - o.x, p.y - o.y) || 1;
        const r = this.R * 1.2 + (d - this.R * 1.2) * (1 - pull);
        // A twist as it closes.
        const a = Math.atan2(p.y - o.y, p.x - o.x) + pull * 1.5;
        return { x: o.x + Math.cos(a) * r, y: o.y + Math.sin(a) * r };
      });
      const flat = pts.flatMap((p) => [p.x, p.y]);
      g.poly(flat).fill({ color: c, alpha: 0.26 * (1 - k * 0.6) });
      this.light.poly(flat).stroke({ width: 14, color: glowOf(c), alpha: 0.55, join: 'round' });
      g.poly(flat).stroke({ width: 3, color: CORE, alpha: 0.95, join: 'round' });
    }
  }

  /** Silk round a man: bands across him that slip on one after the other, strain as he struggles, and give way one by one. */
  private wrap(g: Graphics, p: Pt, h: { t: number; free: number; team: Team }, i: number): void {
    const c = this.color(h.team);
    const { R } = this;
    const gone = h.free < 0 ? 0 : h.free / FREED;
    const left = BANDS * (1 - clamp01(h.t / TIE_TIME));
    const strain = Math.sin(this.time * 31 + i) * 0.05 + Math.sin(this.time * 7) * 0.09;
    for (let k = 0; k < BANDS; k++) {
      const on = clamp01((h.t - TIGHTEN * 0.6 - k * 0.04) / 0.12);
      // The last one holds to the end.
      const off = Math.max(gone, k === 0 ? 0 : clamp01((k - left) * 1.6));
      const alpha = on * (1 - off);
      if (alpha <= 0.02) continue;
      const r = R * (1.12 + 0.7 * (1 - on) + 0.75 * ease(off));
      const a = (k * Math.PI) / BANDS + 0.35 + strain * (k % 2 ? 1 : -1) + off * 0.7;
      const [x, y] = [Math.cos(a), Math.sin(a)];
      // Bowed over him: it goes round something round.
      const bow = R * 0.42 * (k % 2 ? 1 : -1);
      const band = () => g.moveTo(p.x + x * r, p.y + y * r).quadraticCurveTo(p.x - y * bow, p.y + x * bow, p.x - x * r, p.y - y * r);
      band().stroke({ width: 5.5, color: 0x06202c, alpha: 0.38 * alpha, cap: 'round' });
      band().stroke({ width: 3.2, color: c, alpha: 0.95 * alpha, cap: 'round' });
      band().stroke({ width: 1.1, color: CORE, alpha: 0.95 * alpha, cap: 'round' });
    }
    // The coil round the outside, turning slowly: what is left of it is how long he has to go.
    const coil = clamp01(h.t / 0.3) * (1 - gone);
    const rest = 1 - clamp01(h.t / TIE_TIME);
    if (coil <= 0.02) return;
    const r = R * (1.28 + 0.5 * ease(gone));
    const a0 = -Math.PI / 2 + this.time * 0.9;
    g.circle(p.x, p.y, r).stroke({ width: 7, color: c, alpha: 0.2 * coil });
    if (rest > 0.02) {
      arc(g, p.x, p.y, r, a0, a0 + Math.PI * 2 * rest).stroke({ width: 2.6, color: c, alpha: 0.95 * coil, cap: 'round' });
      arc(g, p.x, p.y, r + 4, a0 + 1, a0 + 1 + Math.PI * 1.4 * rest).stroke({ width: 1.4, color: CORE, alpha: 0.7 * coil, cap: 'round' });
    }
  }
}
