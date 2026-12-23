// The 7v7 match screen: drives a Session, draws it, plays sounds, shows the HUD.

import type { Scene, Stage } from '../render/app';
import { MatchScene, type TeamKit } from '../render/matchScene';
import { haptic, sfx } from '../ui/audio';
import { banner, h, hex, root } from '../ui/dom';
import { save, store } from '../ui/save';
import { Controls } from './controls';
import { MatchStats } from './matchStats';
import { passTargetFor } from './passing';
import { type PauseMenu, pauseMenu } from './pauseMenu';
import type { Session } from './session';
import { ATTACKS, DEFENCES, identityOf, parseTactics, TACTICS, type TeamTactics } from './tactics';
import { type CallKind, FIREBALL, type Input, type MatchEvent, type Team } from './types';
import type { ViewState } from './view';

export const KITS: [TeamKit, TeamKit] = [
  { color: 0x2f6bff, trim: 0xffffff, shorts: 0x0d1b4d, keeper: 0xffc21a },
  { color: 0xe8364b, trim: 0x1a1a1a, shorts: 0xffffff, keeper: 0x7cff4f },
];

/** What is shouted over a player, and in which colour (null: nothing). */
const CALLS: Record<CallKind, { text: string; color: number }> = {
  onetwo: { text: 'ONE-TWO!', color: 0xc6ff00 },
  overlap: { text: 'OVERLAP!', color: 0xffd166 },
  through: { text: 'IN BEHIND!', color: 0xffd166 },
  cut: { text: 'CUT!', color: 0xffffff },
  intercept: { text: 'READ IT!', color: 0x78c8ff },
  winback: { text: 'WON IT BACK!', color: 0xff8a3d },
  tackle: { text: 'TACKLE!', color: 0x78c8ff },
  volley: { text: 'FIRST TIME!', color: 0xff8a3d },
  block: { text: 'BLOCKED!', color: 0xffffff },
};
/** A move of this many passes gets the crowd going. */
const OLE = 5;

/** What changed between two sets of tactics, in words. */
function changed(a: TeamTactics, b: TeamTactics): string {
  const out: string[] = [];
  if (a.style !== b.style) out.push(TACTICS[b.style].name);
  if (a.attack !== b.attack) out.push(b.attack === 'standard' ? 'no attack plan' : ATTACKS[b.attack].name);
  if (a.defence !== b.defence) out.push(b.defence === 'standard' ? 'no defence plan' : DEFENCES[b.defence].name);
  return out.join(' · ');
}

interface HudEls {
  left: HTMLElement;
  right: HTMLElement;
  clock: HTMLElement;
  plan: HTMLElement;
  flow: HTMLElement;
  move: HTMLElement;
  note: HTMLElement;
}

export class MatchMode implements Scene {
  readonly scene: MatchScene;
  private readonly controls: Controls;
  private readonly hud: HTMLElement;
  private hudEls: HudEls | null = null;
  private readonly stats = new MatchStats();
  private noteT = 0;
  private introduced = false;
  private lastView: ViewState | null = null;
  private lastCharge = -1;
  private screenKey = '';
  private endShown = false;
  private lostShown = false;
  private quitting = false;
  private endPanel: HTMLElement | null = null;
  private menu: PauseMenu | null = null;

  constructor(
    private readonly stage: Stage,
    private readonly session: Session,
    private readonly exit: () => void,
  ) {
    this.scene = new MatchScene(session.myTeam, KITS);
    this.scene.mySlot = session.mySlot;
    this.scene.names = session.names;
    this.controls = new Controls(session.myTeam === 0 ? 1 : -1);
    this.hud = h('div', { class: 'match-hud' });
    root().append(this.controls.el, this.hud);
    window.addEventListener('keydown', this.onKey);
    sfx.ambience(true);
  }

  private readonly onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' && e.key.toLowerCase() !== 'p') return;
    if (this.menu) this.closeMenu();
    else this.openMenu();
  };

  /** The pause menu: tactics, resume, quit. Against the computer the match stops; on Wi-Fi it goes on. */
  private openMenu(): void {
    if (this.menu || this.endShown || this.quitting) return;
    sfx.click();
    this.session.paused = this.session.canPause;
    const me = this.session.myTeam;
    this.menu = pauseMenu({
      paused: this.session.canPause,
      current: this.lastView?.tactics[me] ?? parseTactics(save.tactics),
      colors: { mine: KITS[me].color, keeper: KITS[me].keeper, theirs: KITS[1 - me].color },
      onPick: (t) => {
        sfx.click();
        haptic(10);
        this.session.setTactics(t);
        save.tactics = t;
        store(save);
      },
      onResume: () => this.closeMenu(),
      onQuit: () => this.quit(),
    });
    root().appendChild(this.menu.el);
  }

  private closeMenu(): void {
    if (!this.menu) return;
    sfx.click();
    this.menu.close();
    this.menu = null;
    this.session.paused = false;
    // The team shows its shape for a moment.
    this.scene.showShape();
  }

  get root() {
    return this.scene.root;
  }

  update(dt: number): void {
    const input = this.controls.read();
    const { view, events } = this.session.update(dt, input);
    if (view) {
      this.scene.view = view;
      this.scene.passAim = this.aim(view, input);
      this.follow(view, events, this.session.paused ? 0 : dt);
      for (const e of events) this.onEvent(e, view);
      const d = view.duel;
      const defending = view.state === 'duel' && !!d && d.keeperHuman && d.team !== this.session.myTeam && d.dive === -2;
      this.controls.setDiving(defending, d ? (d.window - d.tick) / 60 : 0);
      // Charge ring on the SHOOT button follows my player's charge.
      const mine = view.players.find((p) => p.human === this.session.mySlot);
      const charge = mine ? mine.charge : -1;
      this.controls.setCharge(charge);
      this.controls.setPassCharge(mine ? mine.passCharge : -1);
      const myKickoff = view.state === 'kickoff' && view.ball.owner >= 0 && view.players[view.ball.owner]?.human === this.session.mySlot;
      this.controls.setKickoff(myKickoff);
      if (charge >= 0.999 && this.lastCharge < 0.999) {
        sfx.chargeFull();
        haptic(25);
      }
      this.lastCharge = charge;
      this.renderHud(view);
      this.fitScreen();
      if (view.state === 'ended' && !this.endShown) this.showEnd(view);
      if (view.state !== 'ended' && this.endShown) this.hideEnd();
      this.lastView = view;
    }
    if (this.session.lost && !this.lostShown) {
      this.lostShown = true;
      void banner('Connection lost', 'bad', this.session.lost, 2500).then(() => this.quit());
    }
    // Paused: the picture holds still too.
    this.scene.update(this.session.paused ? 0 : dt);
  }

  /** Who PASS would find right now (and whether as a long ball), drawn before you let go. */
  private aim(v: ViewState, input: Input): { from: number; to: number; long: boolean } | null {
    const from = v.ball.owner;
    if (from < 0 || v.players[from].human !== this.session.mySlot || (v.state !== 'play' && v.state !== 'kickoff')) return null;
    const long = v.players[from].passCharge >= 0.999;
    return { from, to: passTargetFor(v.players, from, input.mx, input.my, long), long };
  }

  /** Counts the match, and reacts to how it is going: the crowd, passing moves, a change of tactics. */
  private follow(v: ViewState, events: readonly MatchEvent[], dt: number): void {
    const me = this.session.myTeam;
    const st = this.stats;
    const grew = st.update(v, events, dt);
    if (grew && st.streak >= OLE && st.team === me) sfx.ole(Math.min(1, (st.streak - OLE) / 6));
    // The crowd rises as the ball nears either goal.
    sfx.tension(v.state === 'duel' ? 1.6 : Math.max(0, (Math.abs(v.ball.y) - 10) / 20));
    const was = this.lastView?.tactics;
    if (was && v.state !== 'ended') {
      const them = (1 - me) as Team;
      const theirs = changed(was[them], v.tactics[them]);
      if (theirs) this.note(`${this.nameOf(them)} switch to ${theirs}`);
      const ours = changed(was[me], v.tactics[me]);
      if (ours) this.scene.showShape();
    }
    if (!this.introduced && v.state === 'play') {
      this.introduced = true;
      const t = v.tactics[1 - me];
      this.note(
        `${this.nameOf((1 - me) as Team)} play ${[TACTICS[t.style].name, t.attack === 'standard' ? '' : ATTACKS[t.attack].name, t.defence === 'standard' ? '' : DEFENCES[t.defence].name].filter(Boolean).join(' · ')}`,
        4.5,
      );
    }
    this.noteT -= dt;
  }

  private nameOf(t: Team): string {
    return t === this.session.myTeam ? 'YOU' : this.session.names.size > 1 ? 'AWAY' : 'CPU';
  }

  /** A line under the scoreboard for a few seconds. */
  private note(text: string, secs = 3.2): void {
    this.hudEls ??= this.buildHud();
    this.hudEls.note.textContent = text;
    this.noteT = secs;
  }

  private onEvent(e: MatchEvent, v: ViewState): void {
    const me = this.session.myTeam;
    switch (e.type) {
      case 'kick':
        sfx.kick(Math.min(1, e.power / 26));
        break;
      case 'whistle':
        sfx.whistle(e.long);
        break;
      case 'steal':
        sfx.tackle();
        this.scene.impact(v.ball.x, v.ball.y);
        if (v.players[e.by].human === this.session.mySlot) haptic(12);
        break;
      case 'lunge':
        sfx.swish();
        this.scene.slide(e.by);
        break;
      case 'call': {
        const c = CALLS[e.kind];
        if (e.kind === 'cut') {
          this.scene.ghost(e.by);
          sfx.swish();
          if (v.players[e.by].human === this.session.mySlot) haptic(15);
        }
        if (e.kind === 'block') {
          sfx.save();
          this.scene.impact(v.ball.x, v.ball.y);
        }
        // Only my team's moments are shouted: the other side's would be noise. (A block explains itself to both.)
        if (v.players[e.by].team === me || e.kind === 'block') this.scene.callout(e.by, c.text, c.color);
        break;
      }
      case 'shot':
        this.scene.shake(4);
        if (v.duel && v.duel.power >= FIREBALL) {
          sfx.fireball();
          this.scene.shake(8);
        }
        break;
      case 'goal': {
        const ours = e.team === me;
        if (ours) sfx.goal();
        else sfx.miss();
        this.scene.burst(v.ball.x, v.ball.y, ours ? 0xc6ff00 : 0xff4d6d, 60);
        this.scene.confetti(KITS[e.team].color);
        this.scene.scorer = v.players[e.by]?.team === e.team ? e.by : -1;
        this.scene.netRipple(e.team, v.ball.x);
        this.scene.shockwave(v.ball.x, v.ball.y, KITS[e.team].color);
        this.scene.flashes(1.8);
        this.scene.shake(12);
        haptic(ours ? 40 : 15);
        void banner(ours ? 'GOAL!' : 'GOAL', ours ? 'good' : 'bad', `${v.score[0]} – ${v.score[1]}`, 1800);
        break;
      }
      case 'save': {
        const ours = this.lastView ? v.players[e.by]?.team === me : false;
        sfx.save();
        this.scene.burst(v.ball.x, v.ball.y, 0xffffff, 30);
        void banner(ours ? 'WHAT A SAVE!' : 'SAVED', ours ? 'good' : 'bad', '', 1100);
        break;
      }
      case 'bounce':
        break;
      default:
        break;
    }
  }

  /** Builds the HUD once; later frames only change its text, so the quit button never moves under a finger. */
  private buildHud(): HudEls {
    const me = this.session.myTeam;
    const side = (t: Team, align: string) =>
      h(
        'div',
        { class: `mside ${align}`, style: `--team:${hex(KITS[t].color)}` },
        h('span', { class: 'mbadge' }),
        h('span', { class: 'mname' }, this.nameOf(t)),
      );
    const els: HudEls = {
      left: h('span', {}, '0'),
      right: h('span', {}, '0'),
      clock: h('div', { class: 'mclock glass' }),
      plan: h('button', { class: 'plan-pill glass', id: 'plan-pill', title: 'Tactics', onclick: () => this.openMenu() }),
      flow: h('i', {}),
      move: h('div', { class: 'move-count' }),
      note: h('div', { class: 'hud-note' }),
    };
    // My team is always shown on the left (it attacks to the right).
    const pause = h('button', { class: 'icon-btn glass', id: 'pause', title: 'Pause · tactics', onclick: () => this.openMenu() });
    pause.innerHTML =
      '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1.2" fill="currentColor"/><rect x="14" y="5" width="4" height="14" rx="1.2" fill="currentColor"/></svg>';
    this.hud.replaceChildren(
      pause,
      els.plan,
      h(
        'div',
        { class: 'mcentre' },
        h(
          'div',
          { class: 'mboard glass' },
          side(me, 'l'),
          h('div', { class: 'mscore' }, els.left, h('i', {}, ''), els.right),
          side((1 - me) as Team, 'r'),
        ),
        // Who is on top: slides towards the side that is.
        h('div', { class: 'mflow', style: `--us:${hex(KITS[me].color)};--them:${hex(KITS[1 - me].color)}` }, els.flow),
      ),
      els.clock,
      els.note,
      els.move,
    );
    return els;
  }

  /** Tells the scene which part of it is on screen and where the HUD ends (when the layout changes). */
  private fitScreen(): void {
    const key = `${this.stage.scale}:${this.stage.offsetX}:${this.stage.offsetY}`;
    if (key === this.screenKey) return;
    this.screenKey = key;
    const hudBottom = this.hud.getBoundingClientRect().bottom;
    this.scene.screen = { ...this.stage.visibleRect(), top: this.stage.toView(0, hudBottom).y };
  }

  private renderHud(v: ViewState): void {
    this.hudEls ??= this.buildHud();
    const secs = Math.ceil(v.clock);
    const clock = v.state === 'ended' ? 'FT' : `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
    const me = this.session.myTeam;
    const set = (el: HTMLElement, text: string) => {
      if (el.textContent !== text) el.textContent = text;
    };
    set(this.hudEls.left, String(v.score[me]));
    set(this.hudEls.right, String(v.score[1 - me]));
    set(this.hudEls.clock, clock);
    this.hudEls.clock.classList.toggle('late', secs <= 10 && v.state !== 'ended');
    set(this.hudEls.plan, identityOf(v.tactics[me]));
    const st = this.stats;
    const share = 50 + st.momentum * (me === 0 ? 42 : -42);
    this.hudEls.flow.style.transform = `scaleX(${(share / 100).toFixed(3)})`;
    const moving = st.team === me && st.streak >= OLE;
    this.hudEls.move.classList.toggle('on', moving);
    if (moving) set(this.hudEls.move, `${st.streak} passes`);
    this.hudEls.note.classList.toggle('on', this.noteT > 0);
  }

  private showEnd(v: ViewState): void {
    // On Wi-Fi the clock runs on behind the menu: full time closes it.
    this.menu?.close();
    this.menu = null;
    this.endShown = true;
    const me = this.session.myTeam;
    const mine = v.score[me];
    const theirs = v.score[1 - me];
    const title = mine > theirs ? 'YOU WIN!' : mine < theirs ? 'YOU LOSE' : 'DRAW';
    if (mine > theirs) sfx.fanfare();
    else if (mine < theirs) sfx.lose();
    this.endPanel = h(
      'div',
      { class: 'panel end-panel' },
      h('h3', {}, 'FULL TIME'),
      h('div', { class: 'ft-score' }, `${mine} – ${theirs}`),
      h('p', {}, title),
      this.statTable(),
      h(
        'div',
        { class: 'row' },
        h('button', { class: 'btn ghost', onclick: () => this.quit() }, 'Menu'),
        this.session.canRestart
          ? h(
              'button',
              {
                class: 'btn',
                id: 'rematch',
                onclick: () => {
                  sfx.click();
                  this.session.restart();
                },
              },
              'Rematch',
            )
          : null,
      ),
    );
    root().appendChild(this.endPanel);
  }

  /** Full-time numbers, us on the left. */
  private statTable(): HTMLElement {
    const me = this.session.myTeam;
    const s = this.stats;
    const row = (name: string, a: number, b: number, unit = '') =>
      h(
        'div',
        {
          class: 'ft-stat',
          style: `--us:${hex(KITS[me].color)};--them:${hex(KITS[1 - me].color)};--k:${((100 * a) / (a + b || 1)).toFixed(0)}%`,
        },
        h('b', {}, `${a}${unit}`),
        h('span', {}, name),
        h('b', {}, `${b}${unit}`),
        h('i', { class: a + b ? '' : 'none' }),
      );
    const them = 1 - me;
    const mine = s.share(me);
    return h(
      'div',
      { class: 'ft-stats' },
      row('Possession', mine, 100 - mine, '%'),
      row('Shots', s.shots[me], s.shots[them]),
      row('Passes', s.passes[me], s.passes[them]),
      row('Balls won', s.won[me], s.won[them]),
    );
  }

  private hideEnd(): void {
    this.endShown = false;
    this.endPanel?.remove();
    this.endPanel = null;
  }

  private quit(): void {
    // Once only: e.g. the player taps ✕ while the "Connection lost" banner is about to leave too.
    if (this.quitting) return;
    this.quitting = true;
    sfx.click();
    this.exit();
  }

  destroy(): void {
    window.removeEventListener('keydown', this.onKey);
    this.session.close();
    this.controls.destroy();
    this.hud.remove();
    this.menu?.close();
    this.endPanel?.remove();
    sfx.ambience(false);
    this.scene.destroy();
  }

  /** For tests. */
  get view(): ViewState | null {
    return this.lastView;
  }

  get stageRef(): Stage {
    return this.stage;
  }
}
