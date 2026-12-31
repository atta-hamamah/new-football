// The thread: every pass that finds its man spins a thread of silk between the two players. Close a loop of them round
// an opponent (three quick passes in a triangle will do) and he is tied up for a moment. The threads hang between the
// players and move with them; they fade after a while, snap when stretched too far, and are gone when the ball is lost.
// Shared by the simulation and the match screen, which shows a loop that is about to close.

import type { Team } from './types';

/** Seconds a thread lasts, and how far it stretches (m). */
export const THREAD_LIFE = 5;
export const THREAD_REACH = 19;
/** Seconds somebody is tied up, his share of his speed meanwhile, and how many one loop holds. */
export const TIE_TIME = 1.8;
export const TIE_SLOW = 0.38;
const TIE_MOST = 2;
/** A thread that touches him counts as round him (m). */
const TOUCH = 0.1;

/** A player on the thread, and how old the piece that leads to him from the one before is (seconds). */
export interface Knot {
  i: number;
  age: number;
}

interface Body {
  x: number;
  y: number;
  team: Team;
  role: number;
}

/** The loop that ends at the last of these players: himself and everybody since he was last on the thread. Null if there is none. */
export function loopOf(who: readonly number[]): number[] | null {
  const last = who[who.length - 1];
  const k = who.lastIndexOf(last, who.length - 2);
  if (k < 0) return null;
  const loop = who.slice(k + 1);
  return loop.length >= 3 && new Set(loop).size === loop.length ? loop : null;
}

/** Whether a point is inside the loop, or touched by it. */
function inside(at: { x: number; y: number }, loop: readonly { x: number; y: number }[]): boolean {
  let odd = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const a = loop[i];
    const b = loop[j];
    if (a.y > at.y !== b.y > at.y && at.x < ((b.x - a.x) * (at.y - a.y)) / (b.y - a.y) + a.x) odd = !odd;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const k = Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    if (Math.hypot(a.x + dx * k - at.x, a.y + dy * k - at.y) < TOUCH) return true;
  }
  return odd;
}

/** Who a loop ties up: the opponents in it (never the keeper), those nearest the ball first. */
export function caughtIn(players: readonly Body[], loop: readonly number[]): number[] {
  const pts = loop.map((i) => players[i]);
  const { team } = pts[0];
  const ball = pts[pts.length - 1];
  const far = (i: number) => Math.hypot(players[i].x - ball.x, players[i].y - ball.y);
  return players
    .map((_, i) => i)
    .filter((i) => players[i].team !== team && players[i].role !== 0 && inside(players[i], pts))
    .sort((a, b) => far(a) - far(b))
    .slice(0, TIE_MOST);
}

/** Who a pass to `to` would tie up right now, and the loop it closes. */
export function wouldTie(
  players: readonly Body[],
  knots: readonly { i: number }[],
  from: number,
  to: number,
): { loop: number[]; men: number[] } | null {
  if (knots.length < 3 || knots[knots.length - 1].i !== from) return null;
  const loop = loopOf([...knots.map((k) => k.i), to]);
  const men = loop && caughtIn(players, loop);
  return loop && men?.length ? { loop, men } : null;
}

export class Thread {
  knots: Knot[] = [];

  clear(): void {
    this.knots = [];
  }

  /** A pass from one to the other has arrived. The loop it closes, if it does. */
  pass(from: number, to: number): number[] | null {
    // Somebody else has had the ball since: a new thread.
    if (this.knots[this.knots.length - 1]?.i !== from) this.knots = [{ i: from, age: 0 }];
    this.knots.push({ i: to, age: 0 });
    return loopOf(this.knots.map((k) => k.i));
  }

  /** The loop is used up; from here it starts again. */
  used(): void {
    this.knots = this.knots.slice(-1);
  }

  tick(players: readonly { x: number; y: number }[], dt: number): void {
    const { knots } = this;
    let from = 0;
    for (let k = 1; k < knots.length; k++) {
      knots[k].age += dt;
      const a = players[knots[k - 1].i];
      const b = players[knots[k].i];
      if (knots[k].age > THREAD_LIFE || Math.hypot(a.x - b.x, a.y - b.y) > THREAD_REACH) from = k;
    }
    if (from) this.knots = knots.slice(from);
  }
}
