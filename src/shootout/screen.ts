// The shootout on screen, seen from behind the ball: draws whatever the match says is happening, and turns
// this player's finger into an aim (when taking) or a dive (when in goal).

import { GOAL_SCALE } from '../render/projection';
import type { Stage } from '../render/app';
import type { TeamKit } from '../render/matchScene';
import { PenaltyScene } from '../render/penaltyScene';
import { type Point, ZONE_NAMES, zoneIndex } from '../duel/goal';
import { type Input, NO_INPUT, type Team } from '../match/types';
import { haptic, sfx } from '../ui/audio';
import { banner, h, hex, root } from '../ui/dom';
import { swayAmplitude, swayOffset } from './aim';
import type { KickPhase, ShootoutView } from './shootout';

const AIM_GAIN = 1.25;
/** A touch shorter than this is not a shot. */
const MIN_HOLD = 0.2;
const HOME: Point = { x: 0, y: 1.1 };
/** Shirt numbers of the takers, in order. */
const TAKERS = [7, 5, 6, 4, 2, 3];

const MISSES: Record<string, string> = { saved: 'SAVED', post: 'OFF THE POST!', wide: 'WIDE!', over: 'OVER THE BAR!' };

export interface ShootoutOptions {
  myTeam: Team;
  mySlot: number;
  kits: [TeamKit, TeamKit];
  /** What each team is called on this screen. */
  nameOf: (team: Team) => string;
  /** The match score, shown over a penalty in the middle of a match. */
  score: readonly [number, number];
}

export class ShootoutScreen {
  readonly scene = new PenaltyScene();
  private readonly hud = h('div', { class: 'pens-hud' });
  private readonly hint = h('div', { class: 'hint hidden' });
  private hudKey = '';
  private kick = -1;
  private phase: KickPhase | null = null;
  private dove = false;
  // Taking.
  private aim: Point = { ...HOME };
  private shown: Point = { ...HOME };
  private holdT = 0;
  private swayT = 0;
  private finger: { x: number; y: number } | null = null;
  private fired = false;
  // Saving.
  private swipe: { x: number; y: number } | null = null;
  private dive = -1;
  private myShot = false;
  private mySave = false;
  private readonly listeners: [string, EventListener][] = [];

  constructor(
    private readonly stage: Stage,
    private readonly o: ShootoutOptions,
  ) {
    root().append(this.hud, this.hint);
    this.bind();
  }

  destroy(): void {
    for (const [type, fn] of this.listeners) this.stage.canvas.removeEventListener(type, fn);
    window.removeEventListener('keydown', this.onKey);
    this.hud.remove();
    this.hint.remove();
    this.scene.destroy();
  }

  /** This player's input. The wobble happens here, so the shot goes exactly where they saw it. */
  read(): Input {
    return { ...NO_INPUT, ax: this.shown.x, ay: this.shown.y, shoot: this.fired, dive: this.mySave ? this.dive : -1 };
  }

  // --- finger ----------------------------------------------------------------------------------

  private get aiming(): boolean {
    return this.phase === 'aim' && this.myShot && !this.fired;
  }

  private get saving(): boolean {
    return (this.phase === 'runup' || this.phase === 'flight') && this.mySave && this.dive < 0;
  }

  private bind(): void {
    const on = (type: string, fn: (e: PointerEvent) => void) => {
      this.stage.canvas.addEventListener(type, fn as EventListener);
      this.listeners.push([type, fn as EventListener]);
    };
    on('pointerdown', (e) => {
      if (this.aiming) {
        this.stage.canvas.setPointerCapture(e.pointerId);
        this.finger = { x: e.clientX, y: e.clientY };
        this.holdT = 0;
      } else if (this.saving) this.swipe = this.stage.toView(e.clientX, e.clientY);
    });
    on('pointermove', (e) => {
      if (this.aiming && this.finger) {
        const k = AIM_GAIN / (this.stage.pxPerUnit * GOAL_SCALE);
        this.aim = {
          x: Math.max(-4.6, Math.min(4.6, this.aim.x + (e.clientX - this.finger.x) * k)),
          y: Math.max(0.12, Math.min(3.2, this.aim.y - (e.clientY - this.finger.y) * k)),
        };
        this.finger = { x: e.clientX, y: e.clientY };
      } else if (this.swipe && this.saving) {
        const p = this.stage.toView(e.clientX, e.clientY);
        if (Math.hypot(p.x - this.swipe.x, p.y - this.swipe.y) > 45) this.go(p.x - this.swipe.x, p.y - this.swipe.y);
      }
    });
    on('pointerup', (e) => {
      if (this.aiming && this.finger && this.holdT >= MIN_HOLD) this.fired = true;
      else if (this.swipe && this.saving) {
        const p = this.stage.toView(e.clientX, e.clientY);
        this.go(p.x - this.swipe.x, p.y - this.swipe.y);
      }
      this.finger = this.swipe = null;
    });
    on('pointercancel', () => (this.finger = this.swipe = null));
    window.addEventListener('keydown', this.onKey);
  }

  /** A swipe is a dive that way; a tap is staying put. */
  private go(dx: number, dy: number): void {
    this.swipe = null;
    const l = Math.hypot(dx, dy);
    if (l < 20) this.dive = 6;
    else this.dive = zoneIndex({ col: dx > 0.4 * l ? 1 : dx < -0.4 * l ? -1 : 0, row: dy < -0.35 * l ? 1 : 0 });
    haptic(15);
  }

  /** Desktop: QWE / ASD or the arrows to dive. */
  private readonly onKey = (e: KeyboardEvent) => {
    const keys: Record<string, number> = {
      a: 0,
      s: 1,
      d: 2,
      q: 3,
      w: 4,
      e: 5,
      ' ': 6,
      ArrowLeft: 0,
      ArrowDown: 1,
      ArrowRight: 2,
      ArrowUp: 4,
    };
    if (this.saving && e.key in keys) this.dive = keys[e.key];
  };

  // --- drawing ---------------------------------------------------------------------------------

  update(v: ShootoutView, dt: number): void {
    if (v.kick !== this.kick && v.phase !== 'over') this.newKick(v);
    if (v.phase !== this.phase) this.enter(v);
    // He has gone: get him there as the ball arrives.
    if (v.phase === 'flight' && v.dive && !this.dove) {
      this.dove = true;
      sfx.dive();
      void this.scene.dive(v.dive, Math.max(0.12, v.dur - v.t));
    }
    if (this.aiming) {
      if (this.finger) this.holdT += dt;
      this.swayT += dt;
      const amp = swayAmplitude(this.aim, this.holdT);
      const off = swayOffset(this.swayT, amp);
      this.shown = { x: this.aim.x + off.x, y: Math.max(0.12, this.aim.y + off.y) };
      this.scene.showReticle(this.shown, amp);
      sfx.tension(Math.min(1.4, 0.6 + this.holdT * 0.2));
    }
    this.renderHud(v);
    this.scene.update(dt);
  }

  private newKick(v: ShootoutView): void {
    this.kick = v.kick;
    this.myShot = v.taker === this.o.mySlot;
    this.mySave = v.keeper === this.o.mySlot;
    this.dove = this.fired = false;
    this.dive = -1;
    this.finger = this.swipe = null;
    this.aim = { ...HOME };
    this.shown = { ...HOME };
    this.holdT = this.swayT = 0;
    this.scene.resetKick();
    this.scene.setKeeperKit(this.o.kits[1 - v.team].keeper);
    // His lean is only a clue for the one shooting.
    this.scene.keeperIdle(this.myShot ? v.tell : null);
  }

  private enter(v: ShootoutView): void {
    this.phase = v.phase;
    const { scene } = this;
    const ours = v.team === this.o.myTeam;
    const kit = this.o.kits[v.team];
    if (v.phase !== 'aim') scene.showReticle(null, 0);
    switch (v.phase) {
      case 'ready':
        sfx.tension(0.6);
        this.say(null);
        break;
      case 'aim':
        this.say(this.myShot ? 'Drag to aim · release to shoot' : this.mySave ? 'Get ready · swipe to dive' : null);
        if (this.myShot) haptic(15);
        break;
      case 'runup':
        this.say(this.mySave ? 'Read his run-up · swipe to dive' : null);
        void scene.runUp(
          kit.color,
          TAKERS[Math.floor(v.kick / 2) % TAKERS.length],
          this.mySave ? v.tell : { col: 0, strength: 0 },
          v.dur || 1,
        );
        break;
      case 'flight':
        sfx.kick();
        haptic(12);
        scene.fadeShooter();
        if (this.mySave && this.dive < 0) this.say('DIVE!');
        if (v.shot) void scene.flightTo(v.shot, Math.max(0.1, v.dur - v.t));
        break;
      case 'result':
        this.say(null);
        this.result(v, ours);
        break;
      case 'over': {
        const won = v.winner === this.o.myTeam;
        sfx.whistle(true);
        if (won) {
          scene.confetti(this.o.kits[v.winner as Team].color);
          scene.cheer();
        }
        break;
      }
    }
  }

  private result(v: ShootoutView, ours: boolean): void {
    const { scene } = this;
    const o = v.outcome;
    if (!o || !v.shot) return;
    scene.followThrough(v.shot, o);
    if (o === 'saved') {
      sfx.save();
      scene.burst(v.shot, 0xffffff);
      scene.shake(8);
    } else if (o === 'post') {
      sfx.post();
      scene.shake(8);
    } else if (o === 'goal' && ours) {
      sfx.goal();
      scene.confetti(this.o.kits[v.team].color);
      scene.cheer();
      scene.shake(10);
      haptic(30);
    } else sfx.miss();
    if (ours) void banner(o === 'goal' ? 'GOAL!' : MISSES[o], o === 'goal' ? 'good' : 'bad', '', 1200);
    else if (o === 'goal') {
      const went = this.dive < 0 || this.dive > 5 ? 'You stayed put' : `You went ${ZONE_NAMES[this.dive]}`;
      void banner('THEY SCORE', 'bad', this.mySave ? went : '', 1200);
    } else {
      scene.cheer();
      if (this.mySave && o === 'saved') haptic(30);
      void banner(o === 'saved' ? 'WHAT A SAVE!' : MISSES[o], 'good', '', 1200);
    }
  }

  private say(text: string | null): void {
    this.hint.textContent = text ?? '';
    this.hint.classList.toggle('hidden', !text);
  }

  /** Both teams' kicks as dots, mine on the left. */
  private renderHud(v: ShootoutView): void {
    const key = `${v.kicks.length}:${v.kick}:${v.phase === 'over'}`;
    if (key === this.hudKey) return;
    this.hudKey = key;
    const me = this.o.myTeam;
    const them = (1 - me) as Team;
    const goals = (t: Team) => v.kicks.filter((k) => k.team === t && k.scored).length;
    const each = Math.max(5, Math.ceil(v.kicks.length / 2), Math.floor(v.kick / 2) + 1);
    const side = (t: Team, cls: string) => {
      const mine = v.kicks.filter((k) => k.team === t);
      return h(
        'div',
        { class: `team ${cls}`, style: `--team:${hex(this.o.kits[t].color)}` },
        h('span', { class: 'team-name' }, this.o.nameOf(t)),
        v.single
          ? null
          : h(
              'div',
              { class: 'dots' },
              ...Array.from({ length: each }, (_, i) => h('span', { class: mine[i] ? (mine[i].scored ? 'hit' : 'miss') : '' })),
            ),
      );
    };
    this.hud.replaceChildren(
      h(
        'div',
        { class: 'board' },
        side(me, ''),
        h(
          'div',
          { class: 'score' },
          v.single ? `${this.o.score[me]} – ${this.o.score[them]}` : `${goals(me)} – ${goals(them)}`,
          h('div', { class: 'stage-name' }, v.single ? 'PENALTY' : each > 5 ? 'SUDDEN DEATH' : 'PENALTIES'),
        ),
        side(them, 'right'),
      ),
    );
  }

  /** For tests: whether this player is taking or saving right now. */
  get turn(): 'aim' | 'save' | null {
    return this.aiming ? 'aim' : this.saving ? 'save' : null;
  }
}
