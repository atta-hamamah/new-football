// Landscape touch controls.
// Left half: floating joystick (push past the rim to sprint, still steering with the stick).
// Right side: four buttons in a diamond, like a console pad: PASS at the bottom, SHOOT on the left,
// LONG ball on the right, THROUGH ball on top. Hold SHOOT to charge; the stick picks where the shot goes.
// LONG and THROUGH show their target while held and are played when let go.
// Dragged from the button, SHOOT and LONG bend: the ball curves to the side the finger did (see swipe.ts).
// Without the ball: PASS (held) chases it, SHOOT switches player, LONG is a sliding tackle.
// FEVER, top right: fills up as the team plays well, and burns when it is ready to be tapped.
// Defending a shot: push the stick toward the ball and tap any button to dive.

import { type Key, t } from '../i18n';
import { haptic } from '../ui/audio';
import { h } from '../ui/dom';
import { type Pt, readSwipe, type Swipe } from './swipe';
import { type Input, NO_INPUT, SPRINT_AT } from './types';

export const STICK_R = 60;

type Action = 'pass' | 'shoot' | 'long' | 'through';

const icon = (body: string) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

const BALL = (x: number, y: number) => `<circle cx="${x}" cy="${y}" r="2.3" fill="currentColor" stroke="none"/>`;

/** Each button: what it does with the ball, and without it (null: nothing). */
const ACTIONS: Record<Action, { icon: string; label: Key; off: { icon: string; label: Key } | null }> = {
  through: { icon: icon(BALL(12, 20) + '<path d="M12 15V4M7 9l5-5 5 5"/>'), label: 'controls.through', off: null },
  long: {
    icon: icon(BALL(4, 18) + '<path d="M6 13C9 5 16 5 20 13M20 7.5V13h-5.500"/>'),
    label: 'controls.long',
    off: { icon: icon(BALL(20, 18) + '<path d="M3 7l6 4 3 5h4M3 13l3 2M3 19h9"/>'), label: 'controls.tackle' },
  },
  shoot: {
    icon: icon('<circle cx="12" cy="12" r="8.500"/><circle cx="12" cy="12" r="3.200" fill="currentColor" stroke="none"/>'),
    label: 'controls.shoot',
    off: { icon: icon('<path d="M4 9h14M14 5l4 4-4 4M20 15H6M10 19l-4-4 4-4"/>'), label: 'controls.switch' },
  },
  pass: {
    icon: icon(BALL(4, 12) + '<path d="M9 12h11M15 7l5 5-5 5"/>'),
    label: 'controls.pass',
    off: { icon: icon('<path d="M4 6l6 6-6 6M12 6l6 6-6 6"/>'), label: 'controls.chase' },
  },
};

function actionButton(a: Action): HTMLButtonElement {
  const d = ACTIONS[a];
  const b = h('button', { class: `act ${a}${d.off ? '' : ' ball-only'}`, title: t(d.label) });
  const face = (cls: string, f: { icon: string; label: Key }) =>
    `<span class="act-face ${cls}">${f.icon}<span class="act-label">${t(f.label)}</span></span>`;
  b.innerHTML = '<span class="act-ring"></span>' + face('on-ball', d) + face('off-ball', d.off ?? d);
  return b;
}

const FLAME = icon(
  '<path d="M13.200 2c.4 3.400-3.700 5.200-3.900 9.200-.1 1.300.3 2.300.9 3-1.500-.5-2.400-1.900-2.400-3.700C6.200 11.900 5.300 13.900 5.300 16c0 3.500 3 6 6.700 6s6.700-2.600 6.700-6.300c0-3.100-1.500-4.700-2.900-6.700C14.600 7.200 13.500 5 13.200 2z" fill="currentColor" stroke="none"/>',
);

/** The buttons a curve can be drawn from. */
const BENDS: readonly Action[] = ['shoot', 'long'];

export class Controls {
  readonly el: HTMLElement;
  private readonly base: HTMLElement;
  private readonly knob: HTMLElement;
  private readonly buttons: Record<Action, HTMLButtonElement>;
  /** Which buttons are held down. */
  private readonly down: Record<Action, boolean> = { pass: false, shoot: false, long: false, through: false };
  private readonly fever: HTMLButtonElement;
  private feverDown = false;
  /** The curve being drawn from SHOOT or LONG: the finger's path on the screen, and what it comes to. */
  private path: Pt[] = [];
  private swipe: Swipe | null = null;
  private readonly trail = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  /** Buttons tapped since the last read: a tap that comes and goes between two frames still counts. */
  private readonly tapped = new Set<Action | 'fever'>();
  private readonly hint: HTMLElement;
  /** The buttons as discs on the page, looked up again every second. */
  private discs: { el: HTMLElement; x: number; y: number; r: number }[] = [];
  private tick = 0;
  private readonly diveHint: HTMLElement;
  private readonly kickHint: HTMLElement;
  private kickText = '';
  private stickId: number | null = null;
  private stickOrigin = { x: 0, y: 0 };
  /** Joystick in screen space (x right, y down), magnitude 0..1. */
  private stick = { x: 0, y: 0 };
  private keys = new Set<string>();
  private dive = -1;
  private diving = false;

  /** `flip` = 1 for the team attacking pitch +y (shown to the right), -1 for the other team. */
  constructor(private readonly flip: number) {
    this.base = h('div', { class: 'stick-base hidden' });
    this.knob = h('div', { class: 'stick-knob' });
    this.base.appendChild(this.knob);
    this.buttons = {
      through: actionButton('through'),
      long: actionButton('long'),
      shoot: actionButton('shoot'),
      pass: actionButton('pass'),
    };
    this.fever = h('button', { class: 'fever-btn', id: 'fever', title: t('controls.fever') });
    this.fever.innerHTML = `<span class="fever-ring"></span><span class="fever-face">${FLAME}<b>${t('controls.fever')}</b></span>`;
    this.diveHint = h(
      'div',
      { class: 'dive-hint hidden' },
      h('div', { class: 'dive-title' }, t('controls.diveTitle')),
      h('div', { class: 'dive-sub' }, t('controls.diveHint')),
      h('div', { class: 'dive-bar' }, h('span', {})),
    );
    this.kickHint = h('div', { class: 'kick-hint hidden' });
    const zone = h('div', { class: 'stick-zone' });
    const hint = h('div', { class: 'stick-hint' }, t('controls.move'));
    this.hint = hint;
    this.el = h(
      'div',
      { class: 'controls' },
      zone,
      hint,
      this.base,
      h('div', { class: 'buttons' }, ...Object.values(this.buttons)),
      this.fever,
      this.diveHint,
      this.kickHint,
    );
    this.trail.setAttribute('class', 'swipe-trail');
    this.el.append(this.trail);

    this.fever.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.fever.setPointerCapture?.(e.pointerId);
      this.feverDown = true;
      this.tapped.add('fever');
    });
    for (const type of ['pointerup', 'pointercancel']) this.fever.addEventListener(type, () => (this.feverDown = false));

    zone.addEventListener('pointerdown', (e) => {
      hint.remove();
      this.onDown(e);
    });
    this.el.addEventListener('pointermove', (e) => this.onMove(e));
    this.el.addEventListener('pointerup', (e) => this.onUp(e));
    this.el.addEventListener('pointercancel', (e) => this.onUp(e));
    const hold = (btn: HTMLButtonElement, set: (v: boolean, at?: Pt) => void) => {
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        btn.setPointerCapture?.(e.pointerId);
        if (this.diving) {
          this.commitDive();
          return;
        }
        set(true, { x: e.clientX, y: e.clientY });
        btn.classList.add('down');
        haptic(8);
      });
      const up = () => {
        set(false);
        btn.classList.remove('down');
      };
      btn.addEventListener('pointerup', up);
      btn.addEventListener('pointercancel', up);
    };
    for (const a of Object.keys(this.buttons) as Action[]) {
      hold(this.buttons[a], (v, at) => {
        this.down[a] = v;
        if (!v) this.trail.classList.remove('on');
        else {
          this.tapped.add(a);
          // What was drawn last stays until the next press: the shot is taken on letting go.
          this.swipe = null;
          // From where the finger came down, so a press near the edge of the button is still just a press.
          this.path = at ? [at] : [];
        }
      });
    }
    for (const a of BENDS) this.buttons[a].addEventListener('pointermove', (e) => this.draw(a, e));
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKeyUp);
  }

  /** The finger moves with SHOOT or LONG held: a curve is being drawn. */
  private draw(a: Action, e: PointerEvent): void {
    if (!this.down[a] || this.diving) return;
    // Every point the finger went through, not just the one at this frame.
    const all = e.getCoalescedEvents?.() ?? [];
    for (const p of all.length ? all : [e]) this.path.push({ x: p.clientX, y: p.clientY });
    // Screen to pitch axes, as for the stick.
    this.swipe = readSwipe(this.path.map((p) => ({ x: p.y * this.flip, y: p.x * this.flip })));
    this.trail.classList.toggle('on', !!this.swipe);
    this.trail.dataset.of = a;
    this.trail.innerHTML = `<polyline points="${this.path.map((p) => `${p.x.toFixed(0)},${p.y.toFixed(0)}`).join(' ')}"/>`;
  }

  /** Where the stick is, or was last: its centre, on the page. */
  get stickAt(): Pt {
    if (this.stickId !== null || this.stickOrigin.x) return this.stickOrigin;
    const r = this.hint.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }

  /** The buttons' own box, on the page. */
  get buttonsAt(): DOMRect {
    return this.buttons.shoot.parentElement!.getBoundingClientRect();
  }

  /** Whatever has a player or the ball under it (points on the page) goes see-through until he is out again. */
  seeThrough(points: readonly Pt[]): void {
    if (this.tick++ % 60 === 0)
      this.discs = [...Object.values(this.buttons), this.fever].map((el) => {
        const r = el.getBoundingClientRect();
        return { el, x: r.left + r.width / 2, y: r.top + r.height / 2, r: r.width / 2 };
      });
    const stick = { el: this.base, ...this.stickAt, r: STICK_R };
    for (const d of [...this.discs, stick]) {
      const on = d.el.classList.contains('see');
      // A little wider to let go than to start, so it doesn't flicker.
      const near = d.r + (on ? 14 : 4);
      const under = points.some((p) => Math.hypot(p.x - d.x, p.y - d.y) < near);
      if (under !== on) d.el.classList.toggle('see', under);
    }
  }

  destroy(): void {
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKeyUp);
    this.el.remove();
  }

  /** Shows the dive prompt while the opponent's shot is in the air. `secondsLeft` animates the bar. */
  setDiving(on: boolean, secondsLeft = 0.5): void {
    if (on === this.diving) return;
    this.diving = on;
    this.diveHint.classList.toggle('hidden', !on);
    this.el.classList.toggle('diving', on);
    if (on) {
      const bar = this.diveHint.querySelector('.dive-bar span') as HTMLElement;
      bar.style.animation = 'none';
      void bar.offsetWidth;
      bar.style.animation = `drain ${Math.max(0.2, secondsLeft)}s linear forwards`;
    } else this.dive = -1;
  }

  /** Fills the ring on the SHOOT button (0..1), or hides it (-1). */
  setCharge(c: number): void {
    const b = this.buttons.shoot;
    b.style.setProperty('--charge', String(Math.max(0, c)));
    b.classList.toggle('charging', c >= 0);
    b.classList.toggle('full', c >= 0.999);
  }

  /** The buttons say what they do right now: with the ball, or without it. */
  setDefending(on: boolean): void {
    this.el.classList.toggle('defending', on);
  }

  /** The fever meter (0..1), or how much of it is left while it lasts (0..1). */
  setFever(meter: number, left: number): void {
    const f = this.fever;
    f.style.setProperty('--fill', (left > 0 ? left : meter).toFixed(3));
    f.classList.toggle('ready', left <= 0 && meter >= 1);
    f.classList.toggle('on', left > 0);
  }

  /** Lights up THROUGH while there is a good one to play. */
  setRunner(on: boolean): void {
    this.buttons.through.classList.toggle('hot', on);
  }

  /** The TACKLE button: glows when a slide would get there, red when it would be through the back of him (a foul), fades while he is still getting up from the last one. */
  setTackle(on: boolean, down: boolean, foul = false): void {
    this.buttons.long.classList.toggle('reach', on && !down && !foul);
    this.buttons.long.classList.toggle('foul', on && !down && foul);
    this.buttons.long.classList.toggle('resting', down);
  }

  /** A line on what to do while it is my kick-off or free kick ('' = nothing). */
  setKick(text: string): void {
    if (text === this.kickText) return;
    this.kickText = text;
    if (text) this.kickHint.textContent = text;
    this.kickHint.classList.toggle('hidden', !text);
  }

  private onDown(e: PointerEvent): void {
    if (this.stickId !== null) return;
    this.stickId = e.pointerId;
    this.stickOrigin = { x: e.clientX, y: e.clientY };
    this.base.style.left = `${e.clientX}px`;
    this.base.style.top = `${e.clientY}px`;
    this.base.classList.remove('hidden');
    this.knob.style.transform = 'translate(-50%, -50%)';
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
  }

  private onMove(e: PointerEvent): void {
    if (e.pointerId !== this.stickId) return;
    const dx = e.clientX - this.stickOrigin.x;
    const dy = e.clientY - this.stickOrigin.y;
    const d = Math.hypot(dx, dy);
    // Past the rim = over-extended (sprint / longest pass / high shot).
    const over = d > STICK_R * 1.05;
    const mag = over ? 1 : Math.min(SPRINT_AT - 0.01, d / STICK_R);
    this.stick = d > 4 ? { x: (dx / d) * mag, y: (dy / d) * mag } : { x: 0, y: 0 };
    const k = Math.min(d, STICK_R * 1.15) / (d || 1);
    this.knob.style.transform = `translate(calc(-50% + ${dx * k}px), calc(-50% + ${dy * k}px))`;
    this.base.classList.toggle('over', over);
  }

  private onUp(e: PointerEvent): void {
    if (e.pointerId !== this.stickId) return;
    this.stickId = null;
    this.stick = { x: 0, y: 0 };
    this.base.classList.add('hidden');
    this.base.classList.remove('over');
  }

  /** Dive where the stick points: up/down = side, centred = stay, pushed to the edge = high. */
  private commitDive(): void {
    if (!this.diving || this.dive >= 0) return;
    const inp = this.read();
    const mag = Math.hypot(inp.mx, inp.my);
    if (mag < 0.3) this.dive = 6;
    else {
      const col = inp.mx > 0.35 ? 1 : inp.mx < -0.35 ? -1 : 0;
      this.dive = (mag >= SPRINT_AT ? 3 : 0) + col + 1;
    }
    haptic(20);
  }

  private readonly onKey = (e: KeyboardEvent) => {
    // A key has no curve to it.
    if (['k', 'l'].includes(e.key.toLowerCase())) this.swipe = null;
    this.keys.add(e.key.toLowerCase());
    if (this.diving && [' ', 'j', 'k', 'l', 'i'].includes(e.key.toLowerCase())) this.commitDive();
  };

  private readonly onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.key.toLowerCase());
  };

  /** Current input in pitch coordinates. */
  read(): Input {
    let sx = this.stick.x;
    let sy = this.stick.y;
    const k = this.keys;
    const pressed = (a: Action) => this.down[a] || this.tapped.has(a);
    const kx = (k.has('arrowright') || k.has('d') ? 1 : 0) - (k.has('arrowleft') || k.has('a') ? 1 : 0);
    const ky = (k.has('arrowdown') || k.has('s') ? 1 : 0) - (k.has('arrowup') || k.has('w') ? 1 : 0);
    if (kx || ky) {
      const l = Math.hypot(kx, ky);
      const mag = k.has('shift') ? 1 : 0.8;
      sx = (kx / l) * mag;
      sy = (ky / l) * mag;
    }
    const input: Input = {
      ...NO_INPUT,
      // Landscape: screen right = towards the goal you attack (pitch +y for team 0),
      // screen down = pitch +x. Mirrored for the other team.
      mx: sy * this.flip,
      my: sx * this.flip,
      pass: !this.diving && (pressed('pass') || k.has(' ') || k.has('j')),
      shoot: !this.diving && (pressed('shoot') || k.has('k')),
      long: !this.diving && (pressed('long') || k.has('l')),
      through: !this.diving && (pressed('through') || k.has('i')),
      sx: this.swipe?.x ?? 0,
      sy: this.swipe?.y ?? 0,
      bend: this.swipe?.bend ?? 0,
      fever: this.feverDown || this.tapped.has('fever') || k.has('f'),
      dive: this.dive,
    };
    this.tapped.clear();
    return input;
  }
}
