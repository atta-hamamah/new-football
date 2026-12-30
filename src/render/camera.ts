// Where the camera looks in a match. It follows the ball, leans ahead of the play, and keeps what matters (the ball,
// and the player I am running with) out from under my thumbs: clear of the stick, the buttons and the score.
// No drawing in here. Positions are world pixels; `Clear` is in the scene's own units (1280x720, more on long phones).

export interface Pt {
  x: number;
  y: number;
}

/** The part of the screen with nothing on top of it. */
export interface Clear {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** What the camera has to go by. */
export interface Shot {
  /** What it follows, and what must stay in the clear part, most important first. */
  target: Pt;
  keep: readonly Pt[];
  zoom: number;
  /** Where the target sits on the screen when nothing else matters. */
  focus: Pt;
  clear: Clear;
  /** How far from the centre of the pitch the target is followed, before the edges hold the picture back. */
  max: Pt;
}

/** How fast it goes after the play, and how much faster (per unit out of place) when something is about to be covered. */
const FOLLOW = 3.2;
const HURRY = 0.05;
const FASTEST = 9;

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** Where the point the camera looks at belongs along one axis, so that everything in `keep` is between `a` and `b`. */
function settle(at: number, keep: readonly number[], zoom: number, focus: number, a: number, b: number): number {
  // Least important first: whatever comes later has the last word.
  for (let i = keep.length - 1; i >= 0; i--) {
    const on = (keep[i] - at) * zoom + focus;
    if (on < a) at -= (a - on) / zoom;
    else if (on > b) at += (on - b) / zoom;
  }
  return at;
}

export class Camera {
  x = 0;
  y = 0;

  /** Where it should be looking right now. */
  static aim(s: Shot): Pt {
    return {
      x: settle(
        clamp(s.target.x, -s.max.x, s.max.x),
        s.keep.map((p) => p.x),
        s.zoom,
        s.focus.x,
        s.clear.left,
        s.clear.right,
      ),
      y: settle(
        clamp(s.target.y, -s.max.y, s.max.y),
        s.keep.map((p) => p.y),
        s.zoom,
        s.focus.y,
        s.clear.top,
        s.clear.bottom,
      ),
    };
  }

  update(dt: number, s: Shot): void {
    const to = Camera.aim(s);
    // How badly the most important of them is out of place already.
    const p = s.keep[0];
    const px = p ? (p.x - this.x) * s.zoom + s.focus.x : 0;
    const py = p ? (p.y - this.y) * s.zoom + s.focus.y : 0;
    const out = (v: number, a: number, b: number) => (p ? Math.max(0, a - v, v - b) : 0);
    const go = (over: number) => Math.min(1, dt * Math.min(FASTEST, FOLLOW + over * HURRY));
    this.x += (to.x - this.x) * go(out(px, s.clear.left, s.clear.right));
    this.y += (to.y - this.y) * go(out(py, s.clear.top, s.clear.bottom));
  }
}
