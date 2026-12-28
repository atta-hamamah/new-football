import type { Graphics } from 'pixi.js';

/**
 * Adds part of a circle to the path, starting afresh. Use this and not Graphics.arc: that one repeats the point the
 * pen is on, and a line of no length has no direction, so its corners come out as NaN. Most graphics chips skip those;
 * others draw them at (0, 0), and lines shoot across the pitch to the centre spot.
 */
export function arc(g: Graphics, x: number, y: number, r: number, from: number, to: number): Graphics {
  const n = Math.max(8, Math.ceil(3 * Math.cbrt(r) * Math.abs(to - from)));
  g.moveTo(x + Math.cos(from) * r, y + Math.sin(from) * r);
  for (let i = 1; i <= n; i++) {
    const a = from + ((to - from) * i) / n;
    g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  return g;
}
