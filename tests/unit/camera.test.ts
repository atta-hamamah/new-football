// The camera keeps the ball and my player out from under the controls, everywhere on the pitch.

import { describe, expect, it } from 'vitest';
import { HALF_L, HALF_W } from '../../src/match/types';
import { Camera, type Pt, type Shot } from '../../src/render/camera';

const PX = 22;
const zoom = 0.77;
const focus = { x: 486, y: 374 };
const clear = { left: 258, right: 990, top: 130, bottom: 675 };
const max = { x: (HALF_L + 14) * PX - 640 / zoom, y: (HALF_W + 4) * PX - 360 / zoom };
const shot = (target: Pt, keep: Pt[] = [target]): Shot => ({ target, keep, zoom, focus, clear, max });
const seen = (cam: Pt, p: Pt) => ({ x: (p.x - cam.x) * zoom + focus.x, y: (p.y - cam.y) * zoom + focus.y });
const isClear = (cam: Pt, p: Pt) => {
  const s = seen(cam, p);
  return s.x > clear.left - 1 && s.x < clear.right + 1 && s.y > clear.top - 1 && s.y < clear.bottom + 1;
};

describe('camera', () => {
  it('the ball is clear of the controls wherever it is, corners and goal lines too', () => {
    for (let x = -HALF_L; x <= HALF_L; x += HALF_L / 8)
      for (let y = -HALF_W; y <= HALF_W; y += HALF_W / 6) {
        const ball = { x: x * PX, y: y * PX };
        expect(isClear(Camera.aim(shot(ball)), ball)).toBe(true);
      }
  });

  it('so is my player when he is away from it; if they do not both fit, the ball comes first', () => {
    const ball = { x: 100, y: 0 };
    const near = { x: 100 - 30 * PX, y: 12 * PX };
    const cam = Camera.aim(shot(ball, [ball, near]));
    expect(isClear(cam, ball) && isClear(cam, near)).toBe(true);
    const far = { x: 100 - 60 * PX, y: 0 };
    expect(isClear(Camera.aim(shot(ball, [ball, far])), ball)).toBe(true);
  });

  it('in open midfield nothing changes: the ball sits where it always did', () => {
    const ball = { x: 0, y: 0 };
    expect(Camera.aim(shot(ball))).toEqual(ball);
  });

  it('moves smoothly, and gets a ball that is covered back out quickly', () => {
    const cam = new Camera();
    const ball = { x: -HALF_L * PX, y: HALF_W * PX };
    let was = { x: cam.x, y: cam.y };
    let t = 0;
    for (; t < 300 && !isClear(cam, ball); t++) {
      cam.update(1 / 60, shot(ball));
      expect(Math.hypot(cam.x - was.x, cam.y - was.y)).toBeLessThan(180);
      was = { x: cam.x, y: cam.y };
    }
    expect(t).toBeLessThan(150);
  });
});
