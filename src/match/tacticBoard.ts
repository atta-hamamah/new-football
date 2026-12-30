// The live tactics board: a small pitch where your team plays the chosen tactics. It is not a drawing.
// It runs the real match simulation from a set situation (you on the ball, or them), so what it shows
// is exactly what the team will do in the match.

import { hex } from '../ui/dom';
import { MatchSim } from './sim';
import { DEFAULT_TACTICS, type Extra, SHIRT, type TeamTactics } from './tactics';
import { BOX_DEPTH, BOX_HALF_W, DT, GOAL_HALF, HALF_L, HALF_W, NO_INPUT, PLAYERS_PER_TEAM } from './types';

/** Which half of the game the board shows. */
export type Phase = 'attack' | 'defence';

/** Canvas pixels per metre (drawn at twice the size it is shown at, for sharp phone screens). */
const S = 11;
const PAD = 14;
const W = HALF_L * 2 * S + PAD * 2;
const H = HALF_W * 2 * S + PAD * 2;
/** Longest a move is shown before starting another (seconds). */
const LOOP = 7.5;

/** Where the ball starts: who has it (role) and where (our team coordinates). */
function opening(t: TeamTactics, phase: Phase, n: number, extra?: Extra): { role: number; x: number; y: number } {
  const side = n % 2 ? 1 : -1;
  if (extra === 'break') return { role: 6, x: side * 4, y: -12 };
  if (extra === 'backs') return { role: 6, x: side * 6, y: 3 };
  if (extra === 'swarm') return { role: 6, x: side * 5, y: 10 };
  if (extra === 'sweeper') return { role: 6, x: side * 4, y: 9 };
  if (phase === 'attack') {
    if (t.attack === 'switch') return { role: side < 0 ? 3 : 4, x: side * 14, y: 0 };
    if (t.attack === 'target') return { role: 6, x: side * 4, y: -9 };
    if (t.attack === 'wings') return { role: side < 0 ? 3 : 4, x: side * 13, y: 2 };
    return { role: 6, x: side * 3, y: -4 };
  }
  if (t.defence === 'trap') return { role: side < 0 ? 3 : 4, x: side * 12, y: 8 };
  if (t.defence === 'press') return { role: side < 0 ? 1 : 2, x: side * 7, y: 14 };
  return { role: 6, x: side * 3, y: t.defence === 'block' ? 2 : 6 };
}

export class TacticBoard {
  readonly canvas = document.createElement('canvas');
  private readonly g: CanvasRenderingContext2D;
  private sim!: MatchSim;
  private phase: Phase = 'attack';
  private tactics: TeamTactics = DEFAULT_TACTICS;
  /** The extra to show off, if one has just been picked. */
  private extra?: Extra;
  private n = 0;
  private t = 0;
  private acc = 0;
  private last = 0;
  private raf = 0;
  /** Seconds since the move broke down (or a shot was taken), or -1. */
  private over = -1;
  private trails: { x: number; y: number }[][] = [];

  constructor(private readonly colors: { mine: number; keeper: number; theirs: number }) {
    this.canvas.width = W;
    this.canvas.height = H;
    this.canvas.className = 'tac-board';
    this.canvas.setAttribute('aria-hidden', 'true');
    this.g = this.canvas.getContext('2d')!;
    this.show(DEFAULT_TACTICS, 'attack');
    this.raf = requestAnimationFrame(this.frame);
  }

  show(tactics: TeamTactics, phase: Phase, extra?: Extra): void {
    this.tactics = tactics;
    this.extra = extra;
    this.phase = phase;
    this.n = 0;
    this.reset();
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private reset(): void {
    const sim = new MatchSim({ duration: 600, difficulty: 1, fouls: false, seed: 40 + this.n });
    sim.setTactics(0, this.tactics);
    sim.setTactics(1, DEFAULT_TACTICS);
    sim.state = 'play';
    const o = opening(this.tactics, this.phase, this.n, this.extra);
    const mine = this.phase === 'attack';
    const i = (mine ? 0 : PLAYERS_PER_TEAM) + o.role;
    // Let both teams settle into shape round a man standing on the ball, then let them play.
    const p = sim.players[i];
    Object.assign(p, { x: o.x, y: o.y, vx: 0, vy: 0, fx: 0, fy: mine ? 1 : -1 });
    Object.assign(sim.ball, { owner: i, lastTouch: i, passTarget: -1, x: o.x, y: o.y });
    sim.addHuman(0, mine ? 0 : 1, '');
    if (!mine) sim.setTactics(1, DEFAULT_TACTICS);
    for (let k = 0; k < 110; k++) {
      p.protect = 1;
      Object.assign(p, { x: o.x, y: o.y, vx: 0, vy: 0, stun: 0 });
      sim.step(new Map([[0, NO_INPUT]]));
      if (sim.state !== 'play') break;
    }
    sim.removeHuman(0);
    p.protect = 0.6;
    // These two are about the moment the ball changes hands: it has just done so.
    if (this.extra === 'break' || this.extra === 'swarm') Object.assign(sim.plans[0], { won: true, turn: sim.tick, tick: -1e6 });
    this.sim = sim;
    this.t = 0;
    this.over = -1;
    this.trails = sim.players.map(() => []);
  }

  private readonly frame = (now: number): void => {
    if (!this.raf) return;
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, (now - (this.last || now)) / 1000);
    this.last = now;
    // A touch slower than life, so the movement is easy to read.
    this.acc += dt * 0.85;
    while (this.acc >= DT) {
      this.acc -= DT;
      this.t += DT;
      this.sim.step();
      const poss = this.sim.possession();
      const done = this.sim.state !== 'play' || (poss !== -1 && poss !== (this.phase === 'attack' ? 0 : 1));
      if (this.over < 0 && done) this.over = 0;
      if (this.over >= 0) this.over += DT;
    }
    this.draw();
    if (this.over > 1.3 || this.t > LOOP) {
      this.n++;
      this.reset();
    }
  };

  private draw(): void {
    const g = this.g;
    const X = (y: number) => PAD + (y + HALF_L) * S;
    const Y = (x: number) => PAD + (x + HALF_W) * S;
    // Grass and markings.
    for (let k = 0; k < 12; k++) {
      g.fillStyle = k % 2 ? '#17613a' : '#14573a';
      g.fillRect((W / 12) * k, 0, W / 12 + 1, H);
    }
    g.strokeStyle = 'rgba(255,255,255,0.4)';
    g.lineWidth = 2;
    g.strokeRect(PAD, PAD, W - 2 * PAD, H - 2 * PAD);
    g.beginPath();
    g.moveTo(W / 2, PAD);
    g.lineTo(W / 2, H - PAD);
    g.moveTo(W / 2 + 5 * S, H / 2);
    g.arc(W / 2, H / 2, 5 * S, 0, Math.PI * 2);
    g.stroke();
    for (const s of [0, 1]) {
      g.strokeRect(s ? W - PAD - BOX_DEPTH * S : PAD, Y(-BOX_HALF_W), BOX_DEPTH * S, BOX_HALF_W * 2 * S);
      g.fillStyle = 'rgba(255,255,255,0.75)';
      g.fillRect(s ? W - PAD : PAD - 5, Y(-GOAL_HALF), 5, GOAL_HALF * 2 * S);
    }

    const sim = this.sim;
    const b = sim.ball;
    const mine = sim.players.slice(1, PLAYERS_PER_TEAM);
    const { mine: color, keeper, theirs } = this.colors;
    // The shape: links between teammates close enough to help each other.
    g.lineWidth = 2;
    for (let a = 0; a < mine.length; a++) {
      for (let c = a + 1; c < mine.length; c++) {
        const d = Math.hypot(mine[a].x - mine[c].x, mine[a].y - mine[c].y);
        if (d > 17) continue;
        g.strokeStyle =
          this.phase === 'attack'
            ? `rgba(198,255,0,${(0.5 * (1 - d / 17)).toFixed(3)})`
            : `rgba(120,200,255,${(0.6 * (1 - d / 17)).toFixed(3)})`;
        g.beginPath();
        g.moveTo(X(mine[a].y), Y(mine[a].x));
        g.lineTo(X(mine[c].y), Y(mine[c].x));
        g.stroke();
      }
    }
    // Where our players have just come from: runs leave a bright streak.
    sim.players.forEach((p, i) => {
      const tr = this.trails[i];
      tr.push({ x: X(p.y), y: Y(p.x) });
      if (tr.length > 26) tr.shift();
      if (p.team !== 0 || p.role === 0) return;
      const run = sim.brain[i].run > 0 || (this.phase === 'defence' && sim.plans[0].hunters.includes(i) && sim.plans[0].press);
      g.lineCap = 'butt';
      for (let k = 1; k < tr.length; k++) {
        g.strokeStyle = run
          ? `rgba(255,209,102,${((k / tr.length) * 0.75).toFixed(3)})`
          : `rgba(255,255,255,${((k / tr.length) * 0.16).toFixed(3)})`;
        g.lineWidth = run ? 5 : 3;
        g.beginPath();
        g.moveTo(tr[k - 1].x, tr[k - 1].y);
        g.lineTo(tr[k].x, tr[k].y);
        g.stroke();
      }
    });
    // Marking: who has whom.
    if (this.phase === 'defence') {
      g.strokeStyle = 'rgba(255,255,255,0.4)';
      g.lineWidth = 2;
      g.setLineDash([3, 6]);
      for (let i = 1; i < PLAYERS_PER_TEAM; i++) {
        const m = sim.brain[i].mark;
        if (m < 0 || sim.possession() === 0) continue;
        g.beginPath();
        g.moveTo(X(sim.players[i].y), Y(sim.players[i].x));
        g.lineTo(X(sim.players[m].y), Y(sim.players[m].x));
        g.stroke();
      }
      g.setLineDash([]);
    }
    const R = 13;
    const order = sim.players.map((_, i) => i).sort((a, c) => sim.players[c].team - sim.players[a].team);
    for (const i of order) {
      const p = sim.players[i];
      const us = p.team === 0;
      const x = X(p.y);
      const y = Y(p.x);
      g.fillStyle = 'rgba(0,0,0,0.3)';
      g.beginPath();
      g.arc(x + 2, y + 4, R, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = us ? hex(p.role === 0 ? keeper : color) : hex(theirs);
      g.globalAlpha = us ? 1 : 0.62;
      g.beginPath();
      g.arc(x, y, us ? R : R - 3, 0, Math.PI * 2);
      g.fill();
      g.lineWidth = 2;
      g.strokeStyle = '#fff';
      g.stroke();
      g.globalAlpha = 1;
      if (us) {
        g.fillStyle = p.role === 0 ? '#111' : '#fff';
        g.font = '900 15px system-ui, sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(String(SHIRT[p.role]), x, y + 1);
      }
    }
    // The ball.
    const lift = b.z * 7;
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.beginPath();
    g.arc(X(b.y) + 2, Y(b.x) + 3 + lift * 0.4, 5.5, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#fff';
    g.beginPath();
    g.arc(X(b.y), Y(b.x) - lift, 6 + b.z * 0.6, 0, Math.PI * 2);
    g.fill();
    g.lineWidth = 1.5;
    g.strokeStyle = '#1c1c22';
    g.stroke();
    // Fade between moves.
    const fade = Math.max(1 - this.t * 3, (this.over - 0.95) * 3, (this.t - LOOP + 0.3) * 3, 0);
    if (fade > 0) {
      g.fillStyle = `rgba(10,30,20,${Math.min(1, fade).toFixed(3)})`;
      g.fillRect(0, 0, W, H);
    }
  }
}
