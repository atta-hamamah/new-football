// Bending the ball: a drag from SHOOT or LONG comes down to which way it points and how much it curves, left or
// right. The ball then flies one simple, natural curve, however wild the drawing was. One set of formulas for
// reading the finger, drawing the line before it is played, moving the ball and working out what it hits, so they
// always agree. Everything is in pitch axes, so it works the same for the team attacking either way.

import { GOAL_HALF, type Input } from './types';

export interface Pt {
  x: number;
  y: number;
}

export interface Swipe {
  /** Which way (length 1). */
  x: number;
  y: number;
  /** How far the ball bows out sideways at half way, as a share of the distance it goes. Sign = side, 0 = straight. */
  bend: number;
}

/** The most a ball bends: 1.8 m on a shot from 16 m, 3.3 m on a 30 m long ball. */
export const MAX_BEND = 0.11;
/** How round a drawn curve has to be for all of that, and less than this is a straight line drawn by a human. */
const FULL = 0.2;
const SLIGHT = 0.03;
/** Pixels a finger has to go for it to be a drag. */
const START = 26;

/** The point `k` (0..1) of the way from s to t along the bend. */
export function alongBend(s: Pt, t: Pt, bend: number, k: number): Pt {
  const dx = t.x - s.x;
  const dy = t.y - s.y;
  const o = 4 * bend * k * (1 - k);
  return { x: s.x + dx * k - dy * o, y: s.y + dy * k + dx * o };
}

/** Reads a finger's path (pitch axes, in pixels). Null while it is still just a press. */
export function readSwipe(path: readonly Pt[]): Swipe | null {
  if (path.length < 2) return null;
  const s = path[0];
  const e = path[path.length - 1];
  const dx = e.x - s.x;
  const dy = e.y - s.y;
  const l = Math.hypot(dx, dy);
  if (l < START) return null;
  // The area between the path and the straight line: which side it went, and how far on the whole.
  // Wobbles and an S even out.
  let area = 0;
  for (let i = 1; i < path.length; i++) area += (path[i - 1].y - s.y) * (path[i].x - s.x) - (path[i - 1].x - s.x) * (path[i].y - s.y);
  const round = (0.75 * area) / (l * l);
  const bend = Math.abs(round) < SLIGHT ? 0 : Math.max(-1, Math.min(1, round / FULL)) * MAX_BEND;
  return { x: dx / l, y: dy / l, bend };
}

/** The drag in an input, or null for a plain press. */
export function swipeIn(inp: Input): Swipe | null {
  return Math.hypot(inp.sx, inp.sy) > 0.5 ? { x: inp.sx, y: inp.sy, bend: inp.bend } : null;
}

/** The side of the goal a drag from SHOOT aims at: the post it points to, or straight at goal, the one it curls in to. */
export function postOf(s: Swipe): -1 | 0 | 1 {
  if (Math.abs(s.x) >= 0.24) return s.x > 0 ? 1 : -1;
  if (Math.abs(s.bend) < MAX_BEND * 0.3) return 0;
  // Bowing out to one side of the pitch, it comes in at the other.
  return -s.y * s.bend > 0 ? -1 : 1;
}

/** Where in the goal a shot at this side goes (pitch x). */
export const postX = (col: -1 | 0 | 1): number => col * (GOAL_HALF - 0.55);
