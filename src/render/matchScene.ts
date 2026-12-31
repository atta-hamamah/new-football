// Landscape 7v7 match view: stadium, pitch, animated top-down players, ball, effects.
// Each player sees their own team attacking to the RIGHT of the screen.
//
// Pitch metres -> world pixels: world.x = pitch.y * PX * flip, world.y = pitch.x * PX * flip.
// A camera container then follows the action.

import { Container, Graphics, Sprite, Text, Texture } from 'pixi.js';
import { isRtlText, onCanvas, t } from '../i18n';
import { SHIRT } from '../match/tactics';
import { BOX_DEPTH, BOX_HALF_W, DISC_R, FIREBALL, GOAL_HALF, HALF_L, HALF_W, SIX_DEPTH, SIX_HALF_W, type Team } from '../match/types';
import { lobHeight, offstage } from '../match/passing';
import { HOP_TIME } from '../match/sim';
import { alongBend } from '../match/swipe';
import type { ViewState } from '../match/view';
import type { Scene } from './app';
import { VIEW_H, VIEW_W } from './app';
import { arc } from './arc';
import { Camera, type Clear, type Pt } from './camera';
import { Silk } from './silk';
import { SoftLayer, softSprite, vignette } from './soft';

export const PX = 22; // world pixels per metre
const GOAL_DEPTH = 1.8;
/** Camera zoom: high enough to see most of the pitch, close enough to read the players; it follows the ball. */
const BASE_ZOOM = 0.77;
/** How far up the screen a man hopping over a tackle goes (px), and how long the light behind him hangs in the air (seconds). */
const HOP_LIFT = 34;
const HOP_TRAIL = 0.42;
/** Flames and sparks a second behind a fireball. */
const FLAMES = 430;

export interface TeamKit {
  color: number;
  /** Second kit colour (stripes / trim). */
  trim: number;
  shorts: number;
  keeper: number;
}

function shade(c: number, k: number): number {
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(v * k)));
  return (f((c >> 16) & 255) << 16) | (f((c >> 8) & 255) << 8) | f(c & 255);
}

function mix(a: number, b: number, t: number): number {
  const ch = (sh: number) => Math.round(((a >> sh) & 255) * (1 - t) + ((b >> sh) & 255) * t);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

/** Whether a kit colour is light enough to need dark text on it. */
function isLight(color: number): boolean {
  return ((color >> 16) & 255) * 0.3 + ((color >> 8) & 255) * 0.59 + (color & 255) * 0.11 > 170;
}

/** One player: a modern disc token with a shirt number and a facing arrow on its rim. */
class PlayerSprite {
  readonly root = new Container();
  /** Turned to the way he is moving, so it can stretch that way; `body` inside is turned back upright. */
  private readonly lean = new Container();
  readonly body = new Container();
  /** Rotates to show which way the player faces. */
  readonly pointer = new Graphics();
  readonly ring = new Graphics();
  /** Legs out in front of him, in a sliding tackle. */
  private readonly legs = new Graphics();
  private lastX = 0;
  private lastY = 0;
  private pulse = 0;
  private vx = 0;
  private vy = 0;
  /** Seconds into a hop over a tackle, or -1. */
  private air = -1;
  /** How high he is right now, 0..1. */
  up = 0;

  constructor(kit: TeamKit, keeper: boolean, number: number) {
    const R = DISC_R * PX;
    const color = keeper ? kit.keeper : kit.color;
    const disc = new Graphics();
    // Depth: darker base, main colour slightly up-left, soft highlight, crisp rim.
    disc.circle(0, 0, R).fill(shade(color, 0.62));
    disc.circle(-R * 0.03, -R * 0.06, R * 0.93).fill(color);
    disc.ellipse(-R * 0.22, -R * 0.36, R * 0.62, R * 0.4).fill({ color: 0xffffff, alpha: 0.22 });
    disc.circle(0, 0, R).stroke({ width: R * 0.13, color: 0xffffff, alpha: 0.96 });
    disc.circle(0, 0, R * 0.9).stroke({ width: R * 0.05, color: keeper ? 0x111111 : kit.trim, alpha: keeper ? 0.25 : 0.35 });
    const dark = isLight(color);
    const label = new Text({
      text: String(number),
      style: {
        fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
        fontSize: Math.round(R * 1.05),
        fontWeight: '900',
        fill: dark ? 0x121521 : 0xffffff,
        stroke: { color: dark ? 0xffffff : 0x0b0f1a, width: 2, alpha: 0.35 },
      },
    });
    label.anchor.set(0.5, 0.52);
    label.resolution = 3;

    // Facing arrow: a small chevron just outside the rim.
    this.pointer.poly([R * 1.12, -R * 0.36, R * 1.62, 0, R * 1.12, R * 0.36]).fill({ color: 0xffffff, alpha: 0.95 });
    this.pointer
      .poly([R * 1.12, -R * 0.36, R * 1.62, 0, R * 1.12, R * 0.36])
      .stroke({ width: 1.5, color: 0x0b0f1a, alpha: 0.35, join: 'round' });

    this.body.addChild(disc, label);
    for (const [y, x] of [
      [R * 0.34, R * 1.5],
      [-R * 0.36, R * 1.95],
    ]) {
      // Sock in his colour, white boot.
      this.legs
        .moveTo(R * 0.6, y)
        .lineTo(x, y)
        .stroke({ width: R * 0.46, color: 0x0b0f1a, alpha: 0.5, cap: 'round' });
      this.legs
        .moveTo(R * 0.6, y)
        .lineTo(x, y)
        .stroke({ width: R * 0.34, color, cap: 'round' });
      this.legs.circle(x, y, R * 0.24).fill(0xffffff);
    }
    this.legs.visible = false;
    this.lean.addChild(this.legs, this.body);
    this.root.addChild(this.ring, this.pointer, this.lean);
  }

  /** Stretches with speed along the way he is going, with a bounce for each stride; crouches before a lunge, legs first in a slide. */
  animate(
    x: number,
    y: number,
    dt: number,
    p: { lunging: boolean; sliding: boolean; down: boolean; hopping: boolean; tied: boolean },
  ): void {
    if (dt <= 0) return;
    this.air = !p.hopping && this.air < 0 ? -1 : this.air < 0 ? 0 : this.air + dt;
    const k = this.air / HOP_TIME;
    if (k >= 1 && !p.hopping) this.air = -1;
    this.up = k > 0 && k < 1 ? 4 * k * (1 - k) : 0;
    this.lean.y = this.pointer.y = -this.up * HOP_LIFT;
    // Struggling against the silk.
    this.lean.x = p.tied ? Math.sin(this.pulse * 3 + performance.now() * 0.045) * 1.6 : 0;
    const dx = x - this.lastX;
    const dy = y - this.lastY;
    const d = Math.hypot(dx, dy);
    this.lastX = x;
    this.lastY = y;
    if (d > 60) return; // put somewhere else (kickoff), not running
    const soft = Math.min(1, dt * (p.sliding ? 40 : 9));
    this.vx += (dx / dt - this.vx) * soft;
    this.vy += (dy / dt - this.vy) * soft;
    const speed = Math.hypot(this.vx, this.vy);
    this.pulse += d * 0.16;
    const run = Math.min(1, speed / 230);
    const stretch = run * run * 0.15 + Math.sin(this.pulse) * run * 0.03 + (p.lunging && speed < 200 ? -0.16 : 0) + (p.sliding ? 0.1 : 0);
    this.legs.visible = p.sliding;
    // On the ground he is dimmed: out of it for a moment.
    this.body.alpha += ((p.down ? 0.55 : 1) - this.body.alpha) * Math.min(1, dt * 14);
    if (speed > 12) this.lean.rotation = Math.atan2(this.vy, this.vx);
    this.body.rotation = -this.lean.rotation;
    const big = 1 + this.up * 0.24;
    this.lean.scale.set((1 + stretch) * big, (1 - stretch * 0.6) * big);
    this.pointer.scale.set(big);
  }
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  color: number;
  size: number;
  grow: number;
  drag: number;
  /** Fireball flames: drawn under the ball with normal blending (yellow when young, deep red when old). */
  flame?: boolean;
}

/** The pass a player is about to play, drawn before it is. */
export interface PassAim {
  from: number;
  to: number;
  /** 'shot' and 'lob' (a long through ball) are dragged from the button, and bend. `to` is -1 for a shot. */
  kind: 'pass' | 'long' | 'through' | 'shot' | 'lob';
  bend?: number;
  /** Where a through ball is played (pitch metres). */
  spot?: { x: number; y: number };
}

/** Words floating up from a player. */
interface Callout {
  tag: Container;
  by: number;
  t: number;
}

/** A ring spreading over the grass, or the afterimage of a player. */
interface Wave {
  x: number;
  y: number;
  t: number;
  life: number;
  r0: number;
  r1: number;
  color: number;
  fill: boolean;
}

/** Each kind of pass in the colour of its button. */
const PASS_COLOR = { pass: 0xffffff, long: 0xff8fd0, through: 0x4ff7a5, shot: 0xff5d74, lob: 0xff8fd0 } as const;
/** How many past positions make a run's streak. */
const STREAK = 16;
const CALLOUT_TIME = 1.1;
/** Seconds the mark of a sliding tackle stays in the grass. */
const SKID_TIME = 2.4;

export class MatchScene implements Scene {
  readonly root = new Container();
  private readonly cam = new Container();
  private readonly world = new Container();
  private readonly shadows = new SoftLayer(0.7);
  private readonly netG = new Graphics();
  private readonly marks = new Graphics();
  private readonly playersLayer = new Container();
  private readonly trailG = new Graphics();
  private readonly ballShadow = new Graphics();
  private readonly ball = new Container();
  private readonly ballG = new Graphics();
  private readonly fxG = new Graphics();
  private readonly flameG = new Graphics();
  private readonly glow = new SoftLayer(0.3);
  /** The light under whoever has the ball: below the players, so his colour and number stay clear. */
  private readonly spot = new SoftLayer(0.45);
  private readonly overlay = new Container();
  private readonly sprites: PlayerSprite[] = [];
  private readonly tags = new Map<number, Container>();
  private readonly flip: number;
  private particles: Particle[] = [];
  private trail: { x: number; y: number }[] = [];
  private shakeAmt = 0;
  private time = 0;
  private readonly camera = new Camera();
  private zoom = BASE_ZOOM;
  private ballSpin = 0;
  /** Flames of a fireball still to be lit. */
  private fuel = 0;
  private ripple: { side: number; y: number; t: number } | null = null;
  /** Edge markers for teammates outside the view (by player index). */
  private readonly markers = new Container();
  private readonly markerOf = new Map<number, Container>();
  /** Passing lanes, runs and shape lines, on the grass under the players. */
  private readonly lanes = new Graphics();
  private readonly streaks: { x: number; y: number }[][] = [];
  private readonly callouts: Callout[] = [];
  private readonly calloutArt = new Map<string, Container[]>();
  private waves: Wave[] = [];
  /** The thread between players, and the light behind whoever hops over a tackle. */
  private readonly silk: Silk;
  private readonly leaps: { by: number; path: { x: number; y: number; t: number; up: number }[]; down: boolean }[] = [];
  /** Marks sliding tackles leave in the grass: they fade. */
  private skids: { x0: number; y0: number; x1: number; y1: number; t: number }[] = [];
  private shapeT = 0;
  private flashT = 0;
  /** Where the camera leans: ahead of the play. */
  private leadX = 0;
  private leadY = 0;
  /** Who my player's PASS would find right now. */
  passAim: PassAim | null = null;
  /** Only watching (behind the menus): nobody to point out off screen, and the picture is centred. */
  spectator = false;
  /** Training: run to here. */
  beacon: { x: number; y: number } | null = null;
  /** The player to follow after a goal, or -1. */
  scorer = -1;
  view: ViewState | null = null;
  names = new Map<number, string>();
  mySlot = -1;
  /** The part of the scene on screen (wider than 1280x720 on long phones); `top` = just below the HUD. */
  screen = { x: 0, y: 0, w: VIEW_W, h: VIEW_H, top: 70 };
  /** The part of it with no controls and no score on top: the ball and my player are kept in here. */
  clear: Clear = { left: 260, right: 1000, top: 110, bottom: 680 };
  /** From here down the buttons are on the right. */
  padTop = VIEW_H;

  constructor(
    readonly viewTeam: Team,
    readonly kits: [TeamKit, TeamKit],
  ) {
    this.flip = viewTeam === 0 ? 1 : -1;
    this.buildStadium();
    this.silk = new Silk(viewTeam, DISC_R * PX);
    this.shadows.root.alpha = 0.45;
    this.fxG.blendMode = 'add';
    this.glow.root.blendMode = 'add';
    this.spot.root.blendMode = 'add';
    this.drawBall();
    this.world.addChild(
      this.netG,
      this.marks,
      this.lanes,
      this.silk.light,
      this.silk.under,
      this.shadows.root,
      this.trailG,
      this.spot.root,
      this.playersLayer,
      this.silk.over,
      this.ballShadow,
      this.glow.root,
      this.flameG,
      this.ball,
      this.fxG,
      this.overlay,
    );
    this.cam.addChild(this.world);
    this.root.addChild(this.cam, vignette(VIEW_W, VIEW_H), this.markers);
  }

  /** Pitch metres -> world pixels. */
  w(x: number, y: number): { x: number; y: number } {
    return { x: y * PX * this.flip, y: x * PX * this.flip };
  }

  // --- static stadium ----------------------------------------------------------------------

  private buildStadium(): void {
    const L = HALF_L * PX;
    const W = HALF_W * PX;
    const g = new Graphics();
    // LED boards.
    const board = (x: number, y: number, w: number, h: number, i: number) => {
      const c = [0x3a86ff, 0xff006e, 0x06d6a0, 0xffbe0b][i % 4];
      g.roundRect(x, y, w, h, 4).fill(0x0b1022);
      g.roundRect(x + 3, y + 3, w - 6, h - 6, 3).fill({ color: c, alpha: 0.55 });
    };
    // About 8 m each, and always a whole number of them along a side.
    const nx = Math.round((2 * L) / (8 * PX));
    const bx = (2 * L) / nx;
    for (let i = 0; i < nx; i++) {
      board(-L + i * bx + 3, -W - 3.2 * PX, bx - 6, 0.9 * PX, i);
      board(-L + i * bx + 3, W + 2.3 * PX, bx - 6, 0.9 * PX, i + 2);
    }
    const ny = Math.round((2 * W) / (8 * PX));
    const by = (2 * W) / ny;
    for (let i = 0; i < ny; i++) {
      board(-L - 3.4 * PX, -W + i * by + 3, 0.9 * PX, by - 6, i + 1);
      board(L + 2.5 * PX, -W + i * by + 3, 0.9 * PX, by - 6, i + 3);
    }

    // Run-off grass and the pitch with mowing stripes (both directions, subtle).
    g.roundRect(-L - 2.2 * PX, -W - 2.2 * PX, 2 * L + 4.4 * PX, 2 * W + 4.4 * PX, 10).fill(0x1d6a37);
    const bands = 14;
    for (let i = 0; i < bands; i++) {
      g.rect(-L + (2 * L * i) / bands, -W, (2 * L) / bands, 2 * W).fill(i % 2 ? 0x2b8f4a : 0x268443);
    }
    for (let j = 0; j < 8; j++) {
      if (j % 2) g.rect(-L, -W + (2 * W * j) / 8, 2 * L, (2 * W) / 8).fill({ color: 0x000000, alpha: 0.035 });
    }

    // Markings.
    const line = { width: 0.13 * PX, color: 0xffffff, alpha: 0.88 };
    g.rect(-L, -W, 2 * L, 2 * W).stroke(line);
    g.moveTo(0, -W).lineTo(0, W).stroke(line);
    g.circle(0, 0, 5 * PX).stroke(line);
    g.circle(0, 0, 0.25 * PX).fill(0xffffff);
    for (const s of [-1, 1]) {
      const gx = s * L;
      g.rect(s > 0 ? gx - BOX_DEPTH * PX : gx, -BOX_HALF_W * PX, BOX_DEPTH * PX, BOX_HALF_W * 2 * PX).stroke(line);
      g.rect(s > 0 ? gx - SIX_DEPTH * PX : gx, -SIX_HALF_W * PX, SIX_DEPTH * PX, SIX_HALF_W * 2 * PX).stroke(line);
      g.circle(gx - s * 6 * PX, 0, 0.22 * PX).fill(0xffffff);
      // Penalty arc outside the box.
      const cx = gx - s * 6 * PX;
      const r = 4.2 * PX;
      const a = Math.acos((BOX_DEPTH - 6) / 4.2);
      const a0 = s > 0 ? Math.PI - a : -a;
      arc(g, cx, 0, r, a0, a0 + 2 * a).stroke(line);
      // Corner arcs.
      for (const t of [-1, 1]) {
        const cy = t * W;
        const start = s > 0 ? (t > 0 ? Math.PI : Math.PI / 2) : t > 0 ? -Math.PI / 2 : 0;
        arc(g, gx, cy, PX, start, start + Math.PI / 2).stroke(line);
      }
    }

    // Floodlight pools.
    const light = new Container();
    for (const [x, y] of [
      [-L * 0.6, -W * 0.7],
      [L * 0.6, -W * 0.7],
      [-L * 0.6, W * 0.7],
      [L * 0.6, W * 0.7],
    ]) {
      light.addChild(softSprite(x, y, L * 0.55 + 90, W * 0.65 + 90, 0xfff6d8, 0.08, 0.55));
    }
    light.blendMode = 'add';

    this.world.addChild(this.crowd(), g, this.grass(), light);
  }

  /**
   * The stands: rows of people drawn once into a picture (a little soft, like a real crowd out of focus).
   * My fans fill the end behind my goal, theirs the other one, and both share the sides.
   */
  private crowd(): Sprite {
    const L = HALF_L * PX;
    const W = HALF_W * PX;
    // Deeper behind the goals: a wide phone sees a long way past them, but hardly past the touchlines.
    const deep = 33 * PX;
    const side = 21 * PX;
    const k = 0.5;
    const c = document.createElement('canvas');
    c.width = Math.round((L + deep) * 2 * k);
    c.height = Math.round((W + side) * 2 * k);
    const g = c.getContext('2d')!;
    g.fillStyle = '#080d1b';
    g.fillRect(0, 0, c.width, c.height);
    g.setTransform(k, 0, 0, k, c.width / 2, c.height / 2);
    let seed = 11;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const css = (n: number) => '#' + n.toString(16).padStart(6, '0');
    const others = [0xffffff, 0xffd166, 0xb8c0ff, 0x2a3350, 0x394566, 0x10172c];
    const us = this.kits[this.viewTeam].color;
    const them = this.kits[1 - this.viewTeam].color;
    for (let d = 4.6 * PX; d < deep; d += 14) {
      const x0 = L + d;
      const y0 = W + Math.min(d, side);
      const sides = d < side;
      // Further back is darker, and every few rows there is a walkway.
      const row = Math.round((d - 4.6 * PX) / 14);
      if (row % 9 === 8) continue;
      g.globalAlpha = 0.95 - (d / deep) * 0.62;
      g.fillStyle = '#151d36';
      if (sides) {
        g.fillRect(-x0, -y0 - 6, 2 * x0, 12);
        g.fillRect(-x0, y0 - 6, 2 * x0, 12);
      }
      g.fillRect(-x0 - 6, -y0, 12, 2 * y0);
      g.fillRect(x0 - 6, -y0, 12, 2 * y0);
      const seat = (x: number, y: number, along: number, end: number) => {
        // Aisles, and a few empty seats.
        if (Math.abs(((along + 4000) % 190) - 95) < 7 || rand() < 0.14) return;
        const fans = end < 0 ? us : end > 0 ? them : rand() < 0.5 ? us : them;
        g.fillStyle = css(rand() < (end ? 0.62 : 0.3) ? fans : others[Math.floor(rand() * others.length)]);
        g.beginPath();
        g.arc(x + rand() * 4 - 2, y + rand() * 4 - 2, 4.6, 0, Math.PI * 2);
        g.fill();
      };
      for (let x = -x0; sides && x < x0; x += 11.5) {
        seat(x, -y0, x, 0);
        seat(x, y0, x, 0);
      }
      for (let y = -y0; y < y0; y += 11.5) {
        seat(-x0, y, y, -1);
        seat(x0, y, y, 1);
      }
    }
    const s = new Sprite(Texture.from(c));
    s.anchor.set(0.5);
    s.width = 2 * (L + deep);
    s.height = 2 * (W + side);
    return s;
  }

  /** Grass that looks played on: fine speckle, and wear in the goal mouths and the middle. */
  private grass(): Sprite {
    const c = document.createElement('canvas');
    c.width = 726;
    c.height = 484;
    const g = c.getContext('2d')!;
    let seed = 7;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 26000; i++) {
      g.fillStyle = rand() < 0.5 ? 'rgba(6,40,18,0.11)' : 'rgba(190,255,170,0.055)';
      g.fillRect(rand() * 726, rand() * 484, 1 + rand(), 1 + rand() * 3);
    }
    const wear = (x: number, y: number, rx: number, ry: number, n: number) => {
      for (let i = 0; i < n; i++) {
        const a = rand() * Math.PI * 2;
        const r = Math.sqrt(rand());
        g.fillStyle = 'rgba(214,226,140,0.07)';
        g.fillRect(x + Math.cos(a) * r * rx, y + Math.sin(a) * r * ry, 3, 2);
      }
    };
    wear(26, 242, 46, 74, 1500);
    wear(700, 242, 46, 74, 1500);
    wear(363, 242, 70, 70, 900);
    const s = new Sprite(Texture.from(c));
    s.anchor.set(0.5);
    s.width = 2 * HALF_L * PX;
    s.height = 2 * HALF_W * PX;
    return s;
  }

  /** Goal frames and nets (redrawn when the net ripples). */
  private drawGoals(): void {
    const n = this.netG.clear();
    const L = HALF_L * PX;
    const half = GOAL_HALF * PX;
    const depth = GOAL_DEPTH * PX;
    for (const s of [-1, 1]) {
      const line = s * L;
      const back = line + s * depth;
      // Net (top-down): mesh with optional ripple bulge.
      const r = this.ripple && this.ripple.side === s ? this.ripple : null;
      const bulge = (yy: number) => {
        if (!r) return 0;
        const amp = Math.max(0, 1 - r.t / 0.9) * 0.6 * PX;
        return amp * Math.exp(-((yy - r.y) * (yy - r.y)) / (2.2 * PX * PX)) * Math.cos(r.t * 16);
      };
      n.rect(Math.min(line, back), -half, depth, 2 * half).fill({ color: 0xffffff, alpha: 0.08 });
      for (let yy = -half; yy <= half + 0.1; yy += 0.4 * PX) {
        n.moveTo(line, yy).lineTo(back + s * bulge(yy), yy);
      }
      for (let k = 0; k <= 4; k++) {
        const xx = line + (s * depth * k) / 4;
        n.moveTo(xx, -half);
        for (let yy = -half; yy <= half + 0.1; yy += 0.4 * PX) n.lineTo(xx + (s * bulge(yy) * k) / 4, yy);
      }
      n.stroke({ width: 1, color: 0xffffff, alpha: 0.4 });
      // Frame: posts and crossbar seen from above.
      n.moveTo(back, -half).lineTo(line, -half).lineTo(line, half).lineTo(back, half).stroke({ width: 2, color: 0xdfe6f0, alpha: 0.7 });
      n.moveTo(line, -half)
        .lineTo(line, half)
        .stroke({ width: 0.24 * PX, color: 0xffffff });
      n.circle(line, -half, 0.16 * PX).fill(0xffffff);
      n.circle(line, half, 0.16 * PX).fill(0xffffff);
    }
  }

  private drawBall(): void {
    const g = this.ballG;
    const R = 50;
    g.circle(0, 0, R).fill(0xfafafa);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const d = i === 0 ? 0 : R * 0.68;
      const cx = i === 0 ? 0 : Math.cos(a) * d;
      const cy = i === 0 ? 0 : Math.sin(a) * d;
      const pts: number[] = [];
      for (let k = 0; k < 5; k++) {
        const b = a + (k / 5) * Math.PI * 2;
        pts.push(cx + Math.cos(b) * R * 0.26, cy + Math.sin(b) * R * 0.26);
      }
      g.poly(pts).fill(0x1c1c22);
    }
    g.circle(0, 0, R).stroke({ width: 4, color: 0x9aa3b2, alpha: 0.6 });
    this.ball.addChild(g);
    const shine = new Graphics().circle(-R * 0.3, -R * 0.32, R * 0.42).fill({ color: 0xffffff, alpha: 0.35 });
    this.ball.addChild(shine);
  }

  // --- effects ---------------------------------------------------------------------------------

  /** The ball has been played: the thread spins out behind it. */
  spin(from: number): void {
    this.silk.spin(from);
  }

  /** A loop of thread closes round these men. */
  tie(who: number[], men: number[]): void {
    if (!this.view) return;
    this.silk.tie(who, men, this.view.players[who[0]].team);
    for (const i of men) {
      const p = this.view.players[i];
      const c = this.w(p.x, p.y);
      this.waves.push({ ...c, t: -0.24, life: 0.5, r0: DISC_R * PX, r1: 88, color: 0xd9f8ff, fill: false });
    }
  }

  shake(n: number): void {
    this.shakeAmt = Math.min(22, this.shakeAmt + n);
  }

  private emit(p: Partial<Particle> & { x: number; y: number }): void {
    const life = p.life ?? 0.5;
    this.particles.push({ vx: 0, vy: 0, color: 0xffffff, size: 3, grow: 0, drag: 2, ...p, life, max: life });
  }

  burst(x: number, y: number, color: number, n = 40): void {
    const c = this.w(x, y);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = 80 + Math.random() * 360;
      this.emit({
        x: c.x,
        y: c.y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        life: 0.5 + Math.random() * 0.7,
        color,
        size: 2 + Math.random() * 3,
      });
    }
  }

  confetti(color: number): void {
    const colors = [color, 0xffffff, 0xffd166];
    const c = this.w(this.view?.ball.x ?? 0, this.view?.ball.y ?? 0);
    for (let i = 0; i < 120; i++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.4;
      const v = 200 + Math.random() * 500;
      this.emit({
        x: c.x,
        y: c.y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        life: 1.2 + Math.random(),
        color: colors[i % 3],
        size: 3 + Math.random() * 3,
        drag: 1.2,
      });
    }
  }

  /** A tackle: a small ring and a puff of turf. */
  impact(x: number, y: number): void {
    const c = this.w(x, y);
    this.waves.push({ ...c, t: 0, life: 0.3, r0: 8, r1: 46, color: 0xffffff, fill: false });
    for (let i = 0; i < 9; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = 60 + Math.random() * 150;
      this.emit({ ...c, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.35, color: 0xbfe8a8, size: 2.5, grow: 3, drag: 4 });
    }
    this.shake(1.5);
  }

  /** A lunge tears up the grass behind it. */
  slide(i: number): void {
    const p = this.view?.players[i];
    if (!p) return;
    const c = this.w(p.x, p.y);
    const fx = p.fy * this.flip;
    const fy = p.fx * this.flip;
    for (let k = 0; k < 14; k++) {
      this.emit({
        x: c.x + (Math.random() - 0.5) * 16,
        y: c.y + (Math.random() - 0.5) * 16,
        vx: -fx * (40 + Math.random() * 120) + (Math.random() - 0.5) * 70,
        vy: -fy * (40 + Math.random() * 120) + (Math.random() - 0.5) * 70,
        life: 0.4,
        color: 0xbfe8a8,
        size: 2.5,
        grow: 7,
        drag: 4,
      });
    }
  }

  /** A cut: the player leaves himself behind for a moment. */
  ghost(i: number): void {
    const p = this.view?.players[i];
    if (!p) return;
    const color = this.kits[p.team].color;
    for (let k = 0; k < 3; k++) {
      const c = this.w(p.x - p.fx * k * 0.75, p.y - p.fy * k * 0.75);
      this.waves.push({ ...c, t: -k * 0.02, life: 0.34, r0: DISC_R * PX, r1: DISC_R * PX * 0.8, color, fill: true });
    }
  }

  /** Somebody goes over a tackle: a ring where he takes off, and light behind him all the way. */
  hop(i: number): void {
    const p = this.view?.players[i];
    if (!p) return;
    this.leaps.push({ by: i, path: [], down: false });
    this.touchGrass(p.x, p.y, 74, 10);
  }

  /** A ring over the grass and blades of it in the air: he takes off, or lands. */
  private touchGrass(x: number, y: number, r1: number, blades: number): void {
    const c = this.w(x, y);
    this.waves.push({ ...c, t: 0, life: 0.42, r0: DISC_R * PX, r1, color: 0xfff0b8, fill: false });
    this.waves.push({ ...c, t: -0.06, life: 0.36, r0: DISC_R * PX * 0.7, r1: r1 * 0.72, color: 0xffffff, fill: false });
    for (let k = 0; k < blades; k++) {
      const a = (k / blades) * Math.PI * 2 + Math.random() * 0.5;
      const v = 70 + Math.random() * 90;
      this.emit({
        x: c.x + Math.cos(a) * DISC_R * PX * 1.1,
        y: c.y + Math.sin(a) * DISC_R * PX * 1.1,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        life: 0.4,
        color: k % 3 ? 0xbfe8a8 : 0xfff0b8,
        size: 2.4,
        grow: 2,
        drag: 4,
      });
    }
  }

  /** The ribbon of light behind a man in the air, and the shapes he leaves in it. */
  private drawLeaps(v: ViewState, dt: number): void {
    const { light, under } = this.silk;
    const R = DISC_R * PX;
    for (let n = this.leaps.length - 1; n >= 0; n--) {
      const l = this.leaps[n];
      const p = v.players[l.by];
      const s = this.sprites[l.by];
      for (const q of l.path) q.t += dt;
      while (l.path.length && l.path[0].t > HOP_TRAIL) l.path.shift();
      if (!l.down && dt > 0) {
        const c = this.w(p.x, p.y);
        l.path.push({ x: c.x, y: c.y - s.up * HOP_LIFT, t: 0, up: s.up });
        if (!p.hopping) {
          l.down = true;
          this.touchGrass(p.x, p.y, 96, 14);
        }
      }
      if (l.down && !l.path.length) {
        this.leaps.splice(n, 1);
        continue;
      }
      l.path.forEach((q, k) => {
        const a = 1 - q.t / HOP_TRAIL;
        const was = l.path[k - 1];
        if (was) {
          light
            .moveTo(was.x, was.y)
            .lineTo(q.x, q.y)
            .stroke({ width: R * 1.8 * a, color: 0xff7a1c, alpha: 0.26 * a, cap: 'round' });
          under
            .moveTo(was.x, was.y)
            .lineTo(q.x, q.y)
            .stroke({ width: R * 0.6 * a, color: 0xfff0c2, alpha: 0.7 * a, cap: 'round' });
        }
        // Now and then his outline stays behind.
        if (Math.floor(q.up * 2.4) !== Math.floor((was?.up ?? 0) * 2.4))
          under.circle(q.x, q.y, R * (1 + q.up * 0.24)).stroke({ width: 2, color: 0xfff3d0, alpha: 0.55 * a });
      });
    }
  }

  shockwave(x: number, y: number, color: number): void {
    const c = this.w(x, y);
    for (let k = 0; k < 3; k++)
      this.waves.push({ ...c, t: -k * 0.12, life: 0.9, r0: 10, r1: 330 - k * 70, color: k ? color : 0xffffff, fill: false });
  }

  /** Cameras go off all round the stands for a while. */
  flashes(secs: number): void {
    this.flashT = Math.max(this.flashT, secs);
  }

  /** My team shows its shape for a moment (after a change of tactics). */
  showShape(): void {
    this.shapeT = 2;
  }

  /** A word or two over a player. */
  callout(by: number, text: string, color: number): void {
    // One at a time over the same player.
    for (const c of this.callouts) if (c.by === by) c.t = CALLOUT_TIME;
    const tag = this.calloutArt.get(text)?.pop() ?? this.makeCallout(text, color);
    tag.visible = true;
    this.overlay.addChild(tag);
    this.callouts.push({ tag, by, t: 0 });
  }

  private makeCallout(text: string, color: number): Container {
    const label = new Text({
      text: onCanvas(text),
      style: {
        fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
        fontSize: isRtlText(text) ? 22 : 19,
        fontWeight: '900',
        fontStyle: isRtlText(text) ? 'normal' : 'italic',
        fill: color,
        stroke: { color: 0x0b0f1a, width: 5, join: 'round' },
      },
    });
    label.anchor.set(0.5);
    label.resolution = 2;
    const tag = new Container();
    tag.label = text;
    tag.addChild(label);
    return tag;
  }

  private drawCallouts(v: ViewState, dt: number): void {
    for (let k = this.callouts.length - 1; k >= 0; k--) {
      const c = this.callouts[k];
      c.t += dt;
      if (c.t >= CALLOUT_TIME) {
        c.tag.visible = false;
        this.calloutArt.set(c.tag.label, [...(this.calloutArt.get(c.tag.label) ?? []), c.tag]);
        this.callouts.splice(k, 1);
        continue;
      }
      const p = v.players[c.by];
      const at = this.w(p.x, p.y);
      const pop = Math.min(1, c.t / 0.12);
      c.tag.scale.set(0.6 + 0.4 * pop + Math.max(0, 0.18 - Math.abs(c.t - 0.12)) * 0.8);
      c.tag.alpha = Math.min(1, (CALLOUT_TIME - c.t) * 4);
      c.tag.position.set(at.x, at.y - DISC_R * PX - (p.human >= 0 ? 52 : 24) - c.t * 16 - this.sprites[c.by].up * HOP_LIFT);
    }
  }

  /** The pass you are about to play, the runs your team is making, who wants it, and the team's shape. */
  private drawLanes(v: ViewState, dt: number): void {
    const g = this.lanes.clear();
    const R = DISC_R * PX;
    this.skids = this.skids.filter((s) => (s.t += dt) < SKID_TIME);
    for (const s of this.skids)
      g.moveTo(s.x0, s.y0)
        .lineTo(s.x1, s.y1)
        .stroke({ width: R * 1.1, color: 0x4a3a1c, alpha: 0.42 * (1 - s.t / SKID_TIME) });
    v.players.forEach((p, i) => {
      const at = this.w(p.x, p.y);
      const tr = (this.streaks[i] ??= []);
      const last = tr[tr.length - 1];
      if (last && Math.hypot(at.x - last.x, at.y - last.y) > 60) tr.length = 0;
      if (dt > 0) tr.push(at);
      if (tr.length > STREAK) tr.shift();
      if (p.sliding && dt > 0 && last && Math.hypot(at.x - last.x, at.y - last.y) < 60) {
        this.skids.push({ x0: last.x, y0: last.y, x1: at.x, y1: at.y, t: 0 });
        // Turf flying up on both sides of him.
        for (const s of [-1, 1])
          this.emit({
            x: at.x,
            y: at.y,
            vx: -(at.y - last.y) * s * (3 + Math.random() * 5) + (Math.random() - 0.5) * 60,
            vy: (at.x - last.x) * s * (3 + Math.random() * 5) + (Math.random() - 0.5) * 60,
            life: 0.45,
            color: Math.random() < 0.4 ? 0x7a5c34 : 0xbfe8a8,
            size: 3,
            grow: 3,
            drag: 4,
          });
      }
      if (v.fever[p.team].left > 0 && p.role > 0) {
        // Fever burns behind him, so his colour and number stay clear.
        const f = 1 + Math.sin(this.time * 15 + i * 1.7) * 0.09;
        g.circle(at.x, at.y, R * 1.75 * f).fill({ color: 0xff4a00, alpha: 0.3 });
        g.circle(at.x, at.y, R * 1.42 * f).fill({ color: 0xffa51f, alpha: 0.6 });
      }
      if (p.team !== this.viewTeam || v.state !== 'play') return;
      if (p.running) {
        // A run: a streak behind him and a chevron on the way ahead.
        for (let k = 1; k < tr.length; k++) {
          const a = k / tr.length;
          g.moveTo(tr[k - 1].x, tr[k - 1].y)
            .lineTo(tr[k].x, tr[k].y)
            .stroke({ width: R * 1.3 * a, color: 0xffd166, alpha: 0.34 * a });
        }
        const fx = p.fy * this.flip;
        const fy = p.fx * this.flip;
        for (let k = 0; k < 2; k++) {
          const d = R * (2.3 + k * 0.75) + Math.sin(this.time * 10 - k) * 2;
          const cx = at.x + fx * d;
          const cy = at.y + fy * d;
          g.moveTo(cx - fx * 7 - fy * 8, cy - fy * 7 + fx * 8)
            .lineTo(cx, cy)
            .lineTo(cx - fx * 7 + fy * 8, cy - fy * 7 - fx * 8)
            .stroke({ width: 3.5, color: 0xffd166, alpha: 0.85 - k * 0.35, cap: 'round', join: 'round' });
        }
      }
      if (p.calling) {
        // Calling for it: rings going out, like a shout.
        for (let k = 0; k < 2; k++) {
          const t = (this.time * 1.5 + k * 0.5) % 1;
          g.circle(at.x, at.y, R * (1.1 + t * 1.3)).stroke({ width: 3, color: 0xc6ff00, alpha: (1 - t) * 0.75 });
        }
      }
    });

    const aim = this.passAim;
    if (aim?.bend !== undefined && aim.spot) this.drawBend(g, v, aim, aim.spot, aim.bend);
    else if (aim && v.players[aim.from] && v.players[aim.to]) {
      const a = this.w(v.players[aim.from].x, v.players[aim.from].y);
      const man = this.w(v.players[aim.to].x, v.players[aim.to].y);
      const b = aim.spot ? this.w(aim.spot.x, aim.spot.y) : man;
      const long = aim.kind === 'long';
      const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const ux = (b.x - a.x) / d;
      const uy = (b.y - a.y) / d;
      const color = PASS_COLOR[aim.kind];
      const strong = aim.kind === 'pass' ? 0.42 : 0.9;
      // Dashes running towards him; a long ball is an arc of dots over the top.
      const gap = 22;
      for (let s = R * 1.9 + ((this.time * 60) % gap); s < d - R * 1.7; s += gap) {
        const k = s / d;
        const up = long ? Math.sin(k * Math.PI) * Math.min(90, d * 0.18) : 0;
        const x = a.x + ux * s;
        const y = a.y + uy * s - up;
        if (long) g.circle(x, y, 3.2).fill({ color, alpha: 0.75 });
        else
          g.moveTo(x, y)
            .lineTo(x + ux * 9, y + uy * 9)
            .stroke({ width: aim.spot ? 4 : 3, color, alpha: strong, cap: 'round' });
      }
      if (aim.spot) {
        // The spot it is played into, and the runner's way to it.
        g.circle(b.x, b.y, 7 + Math.sin(this.time * 9) * 1.5).fill({ color, alpha: 0.9 });
        g.moveTo(man.x, man.y)
          .lineTo(b.x, b.y)
          .stroke({ width: R * 1.1, color, alpha: 0.2, cap: 'round' });
      }
      const t = this.time * 2.2;
      for (let k = 0; k < 4; k++) {
        const a0 = t + (k * Math.PI) / 2;
        arc(g, man.x, man.y, R * 1.45, a0, a0 + 0.9).stroke({ width: 3.5, color, alpha: 0.9, cap: 'round' });
      }
    }

    if (this.shapeT > 0 && v.state !== 'duel') {
      this.shapeT -= dt;
      const mine = v.players.filter((p) => p.team === this.viewTeam && p.role > 0);
      const a = Math.min(1, this.shapeT, (2 - this.shapeT) * 4);
      for (let i = 0; i < mine.length; i++) {
        for (let j = i + 1; j < mine.length; j++) {
          const d = Math.hypot(mine[i].x - mine[j].x, mine[i].y - mine[j].y);
          if (d > 19) continue;
          const p = this.w(mine[i].x, mine[i].y);
          const q = this.w(mine[j].x, mine[j].y);
          g.moveTo(p.x, p.y)
            .lineTo(q.x, q.y)
            .stroke({ width: 3, color: 0xc6ff00, alpha: Math.max(0, a) * (0.75 - d / 34) });
        }
      }
    }

    this.waves = this.waves.filter((w) => (w.t += dt) < w.life);
    for (const w of this.waves) {
      if (w.t < 0) continue;
      const k = w.t / w.life;
      const r = w.r0 + (w.r1 - w.r0) * (1 - (1 - k) * (1 - k));
      if (w.fill) g.circle(w.x, w.y, r).fill({ color: w.color, alpha: 0.45 * (1 - k) });
      else g.circle(w.x, w.y, r).stroke({ width: 5 * (1 - k) + 1, color: w.color, alpha: 0.8 * (1 - k) });
    }
  }

  /** The curve a shot or a long through ball is about to fly: just as it will. */
  private drawBend(g: Graphics, v: ViewState, aim: PassAim, spot: { x: number; y: number }, bend: number): void {
    const color = PASS_COLOR[aim.kind];
    const lob = aim.kind === 'lob';
    const from = v.ball;
    const dist = Math.hypot(spot.x - from.x, spot.y - from.y);
    const far = dist * PX;
    const at = (k: number) => {
      const p = alongBend(from, spot, bend, k);
      const w = this.w(p.x, p.y);
      return { x: w.x, y: w.y - (lob ? lobHeight(dist, k) * PX * 0.75 : 0) };
    };
    // A soft ribbon with light running along it.
    const N = 28;
    const first = at(0.04);
    g.moveTo(first.x, first.y);
    for (let i = 2; i <= N; i++) {
      const p = at(i / N);
      g.lineTo(p.x, p.y);
    }
    g.stroke({ width: 8, color, alpha: 0.34, cap: 'round', join: 'round' });
    const n = Math.max(6, Math.round(far / 26));
    for (let i = 0; i < n; i++) {
      const k = (i + ((this.time * 2.6) % 1)) / n;
      const p = at(k);
      g.circle(p.x, p.y, 3 + k * 2).fill({ color, alpha: 0.7 + k * 0.3 });
    }
    const end = at(1);
    const pulse = Math.sin(this.time * 9) * 1.5;
    g.circle(end.x, end.y, 8 + pulse).fill({ color, alpha: 0.95 });
    g.circle(end.x, end.y, 15 + pulse).stroke({ width: 3, color, alpha: 0.6 });
    const q = v.players[aim.to];
    if (!q) return;
    // Who runs onto it.
    const man = this.w(q.x, q.y);
    const R = DISC_R * PX;
    g.circle(man.x, man.y, R * 1.45).stroke({ width: 3.5, color, alpha: 0.9 });
    g.moveTo(man.x, man.y)
      .lineTo(end.x, end.y)
      .stroke({ width: R * 1.1, color, alpha: 0.2, cap: 'round' });
  }

  /** Camera flashes in the stands: now and then, and a storm of them after a goal. */
  private drawFlashes(dt: number): void {
    this.flashT = Math.max(0, this.flashT - dt);
    const rate = this.flashT > 0 ? 40 : 1.2;
    if (Math.random() > rate * dt) return;
    const side = Math.random() < 0.8;
    const s = Math.random() < 0.5 ? -1 : 1;
    const x = side ? (Math.random() * 2 - 1) * HALF_L * PX : s * (HALF_L + 7) * PX;
    const y = side ? s * (HALF_W + 7) * PX : (Math.random() * 2 - 1) * HALF_W * PX;
    this.emit({ x, y, life: 0.16, color: 0xffffff, size: 9, grow: -30 });
  }

  netRipple(team: Team, x: number): void {
    // Which end (in world space) the ball went into.
    const goalY = team === 0 ? HALF_L : -HALF_L;
    this.ripple = { side: Math.sign(goalY * this.flip), y: x * PX * this.flip, t: 0 };
  }

  private nameTag(slot: number, text: string, mine: boolean): Container {
    let tag = this.tags.get(slot);
    if (!tag) {
      tag = new Container();
      const label = new Text({
        text: onCanvas(text),
        style: {
          fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
          fontSize: isRtlText(text) ? 15 : 13,
          fontWeight: '800',
          fill: mine ? 0x10131c : 0xffffff,
          letterSpacing: isRtlText(text) ? 0 : 0.5,
        },
      });
      label.anchor.set(0.5);
      const bg = new Graphics();
      const w = label.width + 16;
      bg.roundRect(-w / 2, -11, w, 22, 11).fill({ color: mine ? 0xffe14d : 0x111522, alpha: mine ? 1 : 0.85 });
      if (!mine) bg.roundRect(-w / 2, -11, w, 22, 11).stroke({ width: 1, color: 0xffffff, alpha: 0.35 });
      const arrow = new Graphics().poly([-6, 11, 6, 11, 0, 18]).fill({ color: mine ? 0xffe14d : 0x111522, alpha: mine ? 1 : 0.85 });
      tag.addChild(bg, arrow, label);
      this.overlay.addChild(tag);
      this.tags.set(slot, tag);
    }
    return tag;
  }

  // --- per frame -------------------------------------------------------------------------------

  update(dt: number): void {
    this.time += dt;
    const v = this.view;
    if (v) {
      this.drawView(v, dt);
      this.drawLanes(v, dt);
      const b = this.w(v.ball.x, v.ball.y);
      this.silk.draw(v, dt, (i) => this.w(v.players[i].x, v.players[i].y), b, this.mySlot, this.passAim?.to ?? -1);
      this.drawLeaps(v, dt);
      this.drawCallouts(v, dt);
    }
    this.drawFlashes(dt);
    this.drawGoals();
    if (this.ripple) {
      this.ripple.t += dt;
      if (this.ripple.t > 0.9) this.ripple = null;
    }

    // Particles.
    const fx = this.fxG.clear();
    const flames = this.flameG.clear();
    this.particles = this.particles.filter((p) => (p.life -= dt) > 0);
    for (const p of this.particles) {
      const k = Math.max(0, 1 - p.drag * dt);
      p.vx *= k;
      p.vy *= k;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.size += p.grow * dt;
      const a = p.life / p.max;
      const r = Math.max(0.5, p.size * (0.5 + a * 0.5));
      if (p.flame) flames.circle(p.x, p.y, r).fill({ color: mix(0xc81e00, 0xffc93d, a * a), alpha: Math.min(0.95, a * 1.6) });
      else fx.circle(p.x, p.y, r).fill({ color: p.color, alpha: Math.min(1, a * 1.4) });
    }

    // Camera: follow the ball, zoom in on shots, gentle shake.
    let target = v ? this.w(v.ball.x, v.ball.y) : { x: 0, y: 0 };
    // These are never to be under a thumb: the ball, and me.
    const keep: Pt[] = v && !this.spectator ? [target] : [];
    const me = v?.players.find((p) => p.human === this.mySlot);
    if (keep.length && me && !offstage(me)) keep.push(this.w(me.x, me.y));
    // During a shot, frame both the ball and the goal.
    if (v?.duel && v.state === 'duel') {
      const g = this.w(v.duel.tx, v.duel.ty);
      target = { x: (target.x + g.x) / 2, y: (target.y + g.y) / 2 };
      if (keep.length) keep.splice(0, 2, g, keep[0]);
    }
    // In open play, look ahead of the ball: the way it is moving, and up the pitch for whoever attacks.
    let ax = 0;
    let ay = 0;
    if (v && v.state === 'play') {
      const was = this.trail[0];
      const now = this.trail[this.trail.length - 1];
      if (was && now) {
        ax = Math.max(-90, Math.min(90, (now.x - was.x) * 0.55));
        ay = Math.max(-50, Math.min(50, (now.y - was.y) * 0.4));
      }
      if (v.ball.owner >= 0) ax += (v.players[v.ball.owner].team === this.viewTeam ? 1 : -1) * 45;
      // Drawing a long through ball: bring the spot it comes down in into the picture.
      const spot = this.passAim?.kind === 'lob' && this.passAim.spot;
      if (spot) {
        const s = this.w(spot.x, spot.y);
        target = { x: target.x + (s.x - target.x) * 0.35, y: target.y + (s.y - target.y) * 0.6 };
        if (keep.length) keep.splice(1, 1, s);
      }
    } else if (v?.state === 'goal' && this.scorer >= 0) {
      const s = v.players[this.scorer];
      target = this.w(s.x, s.y);
      keep.length = 0;
    }
    this.leadX += (ax - this.leadX) * Math.min(1, dt * 1.6);
    this.leadY += (ay - this.leadY) * Math.min(1, dt * 1.6);
    target = { x: target.x + this.leadX, y: target.y + this.leadY };
    const zoomTarget = BASE_ZOOM * (v?.state === 'duel' ? 1.15 : v?.state === 'goal' ? 1.28 : 1);
    this.zoom += (zoomTarget - this.zoom) * Math.min(1, dt * 3);
    const halfVw = VIEW_W / 2 / this.zoom;
    const halfVh = VIEW_H / 2 / this.zoom;
    // Let the camera run past the end lines so a goal never hides under the on-screen buttons.
    const max = { x: Math.max(0, (HALF_L + 14) * PX - halfVw), y: Math.max(0, (HALF_W + 4) * PX - halfVh) };
    // Focus well left of centre: the buttons cover the right, and what is ahead of you matters most.
    const focus = { x: VIEW_W * (this.spectator ? 0.5 : 0.38), y: VIEW_H / 2 + 14 };
    this.camera.update(dt, { target, keep, zoom: this.zoom, focus, clear: this.clear, max });
    this.shakeAmt *= Math.pow(0.003, dt);
    this.world.scale.set(this.zoom);
    this.world.position.set(
      focus.x - this.camera.x * this.zoom + (Math.random() - 0.5) * this.shakeAmt,
      focus.y - this.camera.y * this.zoom + (Math.random() - 0.5) * this.shakeAmt,
    );
    if (v) this.drawMarkers(v);
  }

  /** Where a spot on the pitch is in the scene right now. */
  onScreen(x: number, y: number): Pt {
    const p = this.w(x, y);
    return { x: this.world.x + p.x * this.zoom, y: this.world.y + p.y * this.zoom };
  }

  /** Teammates outside the view get a marker on the screen edge, pointing at them: who you can pass to. */
  private drawMarkers(v: ViewState): void {
    const s = this.screen;
    // Hidden during a shot, which is a moment to focus on the ball.
    this.markers.visible = v.state !== 'duel' && !this.spectator;
    const r = DISC_R * PX * this.zoom;
    const left = s.x + 40;
    const right = s.x + s.w - 40;
    const top = Math.max(s.y + 40, s.top + 30);
    const bottom = s.y + s.h - 40;
    v.players.forEach((p, i) => {
      // (Nor anybody who is not in this training exercise.)
      if (p.team !== this.viewTeam) return;
      if (offstage(p)) {
        this.markerOf.get(i)?.removeFromParent();
        this.markerOf.delete(i);
        return;
      }
      const wp = this.w(p.x, p.y);
      const px = this.world.x + wp.x * this.zoom;
      const py = this.world.y + wp.y * this.zoom;
      const onScreen = px > s.x - r * 0.3 && px < s.x + s.w + r * 0.3 && py > s.y - r * 0.3 && py < s.y + s.h + r * 0.3;
      let m = this.markerOf.get(i);
      if (onScreen) {
        if (m) m.visible = false;
        return;
      }
      if (!m) {
        m = this.makeMarker(p.team, p.role);
        this.markers.addChild(m);
        this.markerOf.set(i, m);
      }
      const my = Math.max(top, Math.min(bottom, py));
      // Not under the buttons either.
      const mx = Math.max(left, Math.min(my > this.padTop - 20 ? Math.min(right, this.clear.right) : right, px));
      m.visible = true;
      m.position.set(mx, my);
      m.children[0].rotation = Math.atan2(py - my, px - mx);
    });
  }

  private makeMarker(team: Team, role: number): Container {
    const kit = this.kits[team];
    const color = role === 0 ? kit.keeper : kit.color;
    const R = 20;
    const m = new Container();
    const arrow = new Graphics().poly([R + 12, 0, R - 1, -10, R - 1, 10]).fill({ color: 0xffffff, alpha: 0.95 });
    const disc = new Graphics().circle(0, 0, R).fill(color).circle(0, 0, R).stroke({ width: 2.5, color: 0xffffff, alpha: 0.95 });
    const label = new Text({
      text: String(SHIRT[role] ?? role),
      style: {
        fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
        fontSize: 21,
        fontWeight: '900',
        fill: isLight(color) ? 0x121521 : 0xffffff,
      },
    });
    label.anchor.set(0.5, 0.52);
    label.resolution = 3;
    m.addChild(arrow, disc, label);
    m.alpha = 0.92;
    return m;
  }

  private drawView(v: ViewState, dt: number): void {
    // Lazily create one sprite per player.
    while (this.sprites.length < v.players.length) {
      const i = this.sprites.length;
      const p = v.players[i];
      const s = new PlayerSprite(this.kits[p.team], p.role === 0, SHIRT[p.role] ?? i);
      this.sprites.push(s);
      this.playersLayer.addChild(s.root);
    }

    const shadow = this.shadows;
    const marks = this.marks.clear();
    const glow = this.glow;
    shadow.begin();
    glow.begin();
    this.spot.begin();
    const usedTags = new Set<number>();

    if (this.beacon) {
      const t = this.w(this.beacon.x, this.beacon.y);
      const k = (this.time * 0.9) % 1;
      marks.circle(t.x, t.y, 2 * PX).fill({ color: 0xc6ff00, alpha: 0.22 });
      marks.circle(t.x, t.y, 2 * PX).stroke({ width: 5, color: 0xc6ff00, alpha: 0.95 });
      marks.circle(t.x, t.y, (2 + k * 1.6) * PX).stroke({ width: 4, color: 0xc6ff00, alpha: 0.7 * (1 - k) });
    }
    // Pass target / shot target hints.
    if (v.duel && (!v.duel.bend || v.duel.tick > v.duel.ticks * 0.55)) {
      const t = this.w(v.duel.tx, v.duel.ty);
      marks.circle(t.x, t.y, 0.9 * PX + Math.sin(this.time * 18) * 3).fill({ color: 0xff4d6d, alpha: 0.28 });
    }

    // Draw back-to-front by screen y so overlaps look right.
    const order = v.players
      .map((_, i) => i)
      .sort((a, b) => this.w(v.players[a].x, v.players[a].y).y - this.w(v.players[b].x, v.players[b].y).y);
    order.forEach((i, z) => {
      const p = v.players[i];
      const s = this.sprites[i];
      const pos = this.w(p.x, p.y);
      s.root.position.set(pos.x, pos.y);
      s.root.zIndex = z;
      const fx = p.fy * this.flip;
      const fy = p.fx * this.flip;
      s.pointer.rotation = Math.atan2(fy, fx);
      s.animate(pos.x, pos.y, dt, p);
      // In the air he is above everybody, and his shadow stays behind on the grass.
      const { up } = s;
      if (up > 0) s.root.zIndex = 100;
      const wide = DISC_R * PX * (1.2 - up * 0.3);
      shadow.add(pos.x + 3 + up * 12, pos.y + 6 + up * 10, wide, wide, 0x000000, 1 - up * 0.35);
      if (up > 0) glow.add(pos.x, pos.y - up * HOP_LIFT, wide * 2.1, wide * 2.1, 0xffe9a0, 0.3 * up);

      // Rings: you (yellow), friends (white).
      const ring = s.ring.clear();
      const r = DISC_R * PX * 1.05;
      if (p.human >= 0) {
        const mine = p.human === this.mySlot;
        const c = mine ? 0xffe14d : 0xffffff;
        ring.circle(0, 0, r + 3).stroke({ width: 3, color: c, alpha: 0.9 });
        const a0 = this.time * 3;
        arc(ring, 0, 0, r + 8, a0, a0 + 1.2).stroke({ width: 3, color: c, alpha: 0.7, cap: 'round' });
        arc(ring, 0, 0, r + 8, a0 + Math.PI, a0 + Math.PI + 1.2).stroke({ width: 3, color: c, alpha: 0.7, cap: 'round' });
        glow.add(pos.x, pos.y, (r + 6) * 1.35, (r + 6) * 1.35, c, 0.2);
        // Shot charge meter.
        if (p.charge >= 0) {
          const full = p.charge >= 0.999;
          const col = full ? 0xff3b1f : mix(0xffe14d, 0xff7a00, p.charge);
          arc(ring, 0, 0, r + 14, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.02, p.charge)).stroke({
            width: 6,
            color: col,
            cap: 'round',
          });
          if (full || Math.random() < p.charge * 0.6) {
            const a = Math.random() * Math.PI * 2;
            this.emit({
              x: pos.x + Math.cos(a) * (r + 14),
              y: pos.y + Math.sin(a) * (r + 14),
              vy: -60,
              life: 0.35,
              color: full ? 0xff5a1f : 0xffc14d,
              size: full ? 4 : 2.5,
              grow: -4,
            });
          }
        }
        const tag = this.nameTag(p.human, mine ? t('match.you') : (this.names.get(p.human) ?? t('match.player', { n: p.human + 1 })), mine);
        tag.position.set(pos.x, pos.y - r - 26 - up * HOP_LIFT * 1.15);
        tag.visible = true;
        usedTags.add(p.human);
      }
      // Whoever has the ball stands in a soft light of his team's colour: found at a glance, whoever he is.
      if (v.ball.owner === i) {
        const kit = this.kits[p.team];
        // Lightened, so that dark shirts shine as well.
        const c = mix(p.role === 0 ? kit.keeper : kit.color, 0xffffff, 0.3);
        const beat = 0.5 + 0.5 * Math.sin(this.time * 3.5);
        const pool = r * (2.7 + beat * 0.25);
        this.spot.add(pos.x, pos.y, pool, pool, c, 0.36 + beat * 0.1);
      }
      if (p.lunging) {
        // Going in for the tackle: the warning to cut away from him.
        const c = p.team === this.viewTeam ? 0x78c8ff : 0xff5a3d;
        ring.circle(0, 0, r + 6).stroke({ width: 5, color: c, alpha: 0.9 });
        glow.add(pos.x, pos.y, r * 2.1, r * 2.1, c, 0.4);
      }
      // Fever: he burns, and leaves embers behind him.
      if (v.fever[p.team].left > 0 && p.role > 0) {
        const flick = 0.85 + Math.sin(this.time * 17 + i * 2) * 0.15;
        glow.add(pos.x, pos.y, r * 2.3 * flick, r * 2.3 * flick, 0xff5a00, 0.13);
        ring.circle(0, 0, r + 2).stroke({ width: 3, color: mix(0xff5a00, 0xffd34d, flick - 0.5), alpha: 0.95 });
        if (Math.random() < 0.55) {
          this.emit({
            x: pos.x + (Math.random() - 0.5) * r * 1.6,
            y: pos.y + (Math.random() - 0.5) * r * 1.6,
            vx: (Math.random() - 0.5) * 30,
            vy: -40 - Math.random() * 50,
            life: 0.35 + Math.random() * 0.3,
            size: r * 0.42,
            grow: -r * 0.6,
            flame: true,
          });
        }
      }
      // Sprint dust.
      if (p.sprinting && Math.random() < 0.5) {
        this.emit({
          x: pos.x - fx * r,
          y: pos.y - fy * r,
          vx: -fx * 40 + (Math.random() - 0.5) * 30,
          vy: -fy * 40 + (Math.random() - 0.5) * 30,
          life: 0.45,
          color: 0xc9e8b8,
          size: 2.5,
          grow: 6,
          drag: 3,
        });
      }
    });
    this.playersLayer.sortableChildren = true;
    for (const [slot, tag] of this.tags) if (!usedTags.has(slot)) tag.visible = false;

    // Ball: shadow, spin, height, trails.
    const b = this.w(v.ball.x, v.ball.y);
    const z = v.ball.z;
    const lift = z * PX * 0.75;
    // Grows only a little with height: the lift and the shadow already show it is in the air.
    const br = 0.24 * PX * 1.25 * (1 + z * 0.08);
    shadow.add(b.x + 3 + z * 6, b.y + 5 + z * 9, br * 1.25, br * 0.95, 0x000000, 1);
    this.ballShadow
      .clear()
      .ellipse(b.x + z * 6, b.y + 2 + z * 9, br * 0.9, br * 0.55)
      .fill({ color: 0x000000, alpha: 0.3 });
    const prev = this.trail[this.trail.length - 1];
    const moved = prev ? Math.hypot(b.x - prev.x, b.y - lift - prev.y) : 0;
    this.ballSpin += moved * 0.08;
    this.ball.position.set(b.x, b.y - lift);
    this.ball.scale.set(br / 50);
    this.ballG.rotation = this.ballSpin;
    this.trail.push({ x: b.x, y: b.y - lift });
    if (this.trail.length > 14) this.trail.shift();

    const tg = this.trailG.clear();
    const d = v.duel;
    const fire = !!d && v.state === 'duel' && d.power >= FIREBALL;
    const shot = !!d && v.state === 'duel';
    if (moved > 2.5 || shot) {
      for (let k = 1; k < this.trail.length; k++) {
        const a = this.trail[k - 1];
        const c = this.trail[k];
        const t = k / this.trail.length;
        tg.moveTo(a.x, a.y)
          .lineTo(c.x, c.y)
          .stroke({
            width: br * 2 * t * (fire ? 1.15 : 1),
            color: fire ? mix(0xb81800, 0xff8a1f, t) : 0xffffff,
            alpha: t * (fire ? 0.6 : shot ? 0.7 : 0.35),
            cap: fire ? 'round' : 'butt',
          });
      }
    }
    const hotBall = v.ball.owner >= 0 && v.fever[v.players[v.ball.owner].team].left > 0;
    if (hotBall) glow.add(b.x, b.y - lift, br * 3.4, br * 3.4, 0xff7a1f, 0.5);
    if (fire) {
      // Flaming tail: flames stream back from the ball, plus a few bright sparks.
      const dirx = prev ? b.x - prev.x : 0;
      const diry = prev ? b.y - lift - prev.y : 0;
      const l = Math.hypot(dirx, diry) || 1;
      // So many a second, not a frame: a fast screen would burn twice as bright.
      this.fuel = Math.min(12, this.fuel + dt * FLAMES);
      for (; this.fuel >= 1; this.fuel--) {
        const spark = Math.random() < 0.14;
        this.emit({
          x: b.x + (Math.random() - 0.5) * br,
          y: b.y - lift + (Math.random() - 0.5) * br,
          vx: (-dirx / l) * (120 + Math.random() * 160) + (Math.random() - 0.5) * (spark ? 200 : 60),
          vy: (-diry / l) * (120 + Math.random() * 160) + (Math.random() - 0.5) * (spark ? 200 : 60),
          life: spark ? 0.25 : 0.16 + Math.random() * 0.2,
          color: 0xffe9a8,
          size: spark ? 1.5 + Math.random() : br * (0.7 + Math.random() * 0.55),
          grow: spark ? 0 : -br * 2.2,
          drag: 2,
          flame: !spark,
        });
      }
      glow.add(b.x, b.y - lift, br * 3.8, br * 3.8, 0xff4a00, 0.28);
      glow.add(b.x, b.y - lift, br * 2.1, br * 2.1, 0xffb347, 0.28);
    }
    shadow.end();
    glow.end();
    this.spot.end();
  }

  destroy(): void {
    this.root.destroy({ children: true });
  }
}
