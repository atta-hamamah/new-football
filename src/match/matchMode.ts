// The 7v7 match screen: drives a Session, draws it, plays sounds, shows the HUD.

import { Container } from 'pixi.js';
import { score, t, upper } from '../i18n';
import type { Scene, Stage } from '../render/app';
import { MatchScene, type PassAim, type TeamKit } from '../render/matchScene';
import { ShootoutScreen } from '../shootout/screen';
import { haptic, sfx } from '../ui/audio';
import { banner, h, hex, root } from '../ui/dom';
import { save, store } from '../ui/save';
import { Controls, STICK_R } from './controls';
import { KITS } from './kits';
import { FEVER_TIME } from './fever';
import { MatchStats } from './matchStats';
import { passTargetFor, throughBallFor, throughIsOn } from './passing';
import { type PauseMenu, pauseMenu } from './pauseMenu';
import type { Session } from './session';
import { farewell } from '../net/farewell';
import { postOf, postX, swipeIn } from './swipe';
import { extraName, identityOf, nameIn, namesOf } from './tacticNames';
import { EXTRA_IDS, parseTactics, type TeamTactics } from './tactics';
import { attackGoalY, type CallKind, FIREBALL, type Input, type MatchEvent, type Team } from './types';
import { foulFrom, SLIDE_TIME } from './sim';
import type { PlayerView, ViewState } from './view';

/** The colour in which each moment is shouted over a player (the words: match.calls in the language files). */
const CALLS: Record<CallKind, number> = {
  onetwo: 0xc6ff00,
  overlap: 0xffd166,
  through: 0xffd166,
  cut: 0xffffff,
  intercept: 0x78c8ff,
  winback: 0xff8a3d,
  tackle: 0x78c8ff,
  volley: 0xff8a3d,
  block: 0xffffff,
  slide: 0xffb03a,
  hop: 0xfff0b8,
  thread: 0xc4f3ff,
};
/** A move of this many passes gets the crowd going. */
const OLE = 5;

/** Whether a sliding tackle would about get to the man on the ball, the way he is going: the button lights up. */
function slideReaches(me: PlayerView, o: PlayerView | null): boolean {
  if (!o || o.team === me.team || o.role === 0) return false;
  const on = (o.sprinting ? 10 : 5) * SLIDE_TIME;
  return Math.hypot(o.x + o.fx * on - me.x, o.y + o.fy * on - me.y) < 5.2;
}

/** A list of tactics short enough for the strip under the score. */
const brief = (names: string[]) =>
  (names.length > 4 ? [...names.slice(0, 3), t('match.more', { n: names.length - 3 })] : names).join(' · ');

/** What changed between two sets of tactics, in words. */
function changed(a: TeamTactics, b: TeamTactics): string {
  const out: string[] = [];
  if (a.style !== b.style) out.push(nameIn(b, 'style'));
  if (a.attack !== b.attack) out.push(b.attack === 'standard' ? t('match.noAttackPlan') : nameIn(b, 'attack'));
  if (a.defence !== b.defence) out.push(b.defence === 'standard' ? t('match.noDefencePlan') : nameIn(b, 'defence'));
  for (const e of EXTRA_IDS)
    if (a.extras.includes(e) !== b.extras.includes(e))
      out.push(b.extras.includes(e) ? extraName(e) : t('match.without', { name: extraName(e) }));
  return brief(out);
}

interface HudEls {
  left: HTMLElement;
  right: HTMLElement;
  clock: HTMLElement;
  plan: HTMLElement;
  flow: HTMLElement;
  move: HTMLElement;
  note: HTMLElement;
  /** A flame by their name when their fever is ready. */
  theirs: HTMLElement;
}

export class MatchMode implements Scene {
  readonly root = new Container();
  readonly scene: MatchScene;
  private readonly kits: [TeamKit, TeamKit];
  /** Penalties after a draw, once it comes to that. */
  private pens: ShootoutScreen | null = null;
  private readonly controls: Controls;
  private readonly hud: HTMLElement;
  private hudEls: HudEls | null = null;
  private readonly stats = new MatchStats();
  private noteT = 0;
  private introduced = false;
  /** How many of my team are on the thread. */
  private spun = 0;
  private lastView: ViewState | null = null;
  private lastCharge = -1;
  private frame = 0;
  private screenKey = '';
  private endShown = false;
  private lostShown = false;
  private quitting = false;
  private endPanel: HTMLElement | null = null;
  private menu: PauseMenu | null = null;
  private pausedNote: HTMLElement | null = null;
  private pausedKey = '';
  private readonly glow = h('div', { class: 'fever-glow' });

  constructor(
    private readonly stage: Stage,
    private readonly session: Session,
    private readonly exit: () => void,
  ) {
    this.kits = [...(session.kits ?? KITS)];
    this.scene = new MatchScene(session.myTeam, this.kits);
    this.root.addChild(this.scene.root);
    this.scene.mySlot = session.mySlot;
    this.scene.names = session.names;
    this.controls = new Controls(session.myTeam === 0 ? 1 : -1);
    this.hud = h('div', { class: 'match-hud' });
    root().append(this.glow, this.controls.el, this.hud);
    window.addEventListener('keydown', this.onKey);
    sfx.ambience(true);
  }

  private readonly onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' && e.key.toLowerCase() !== 'p') return;
    if (this.menu) this.closeMenu();
    else this.openMenu();
  };

  /** The pause menu: tactics, resume, quit. The match stops while it is open, on Wi-Fi for everybody. */
  private openMenu(): void {
    if (this.menu || this.endShown || this.quitting) return;
    sfx.click();
    this.session.pause(true);
    const me = this.session.myTeam;
    this.menu = pauseMenu({
      current: this.lastView?.tactics[me] ?? parseTactics(save.tactics),
      colors: { mine: this.kits[me].color, keeper: this.kits[me].keeper, theirs: this.kits[1 - me].color },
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

  private shutMenu(): void {
    if (!this.menu) return;
    this.menu.close();
    this.menu = null;
    this.session.pause(false);
  }

  /** Somebody else has stopped the match: say so, and who it is. My own menu says it for me. */
  private showPaused(): void {
    const others = this.menu || this.endShown || this.session.lost ? [] : this.session.pausedBy.filter((s) => s !== this.session.mySlot);
    const key = others.join();
    if (key === this.pausedKey) return;
    this.pausedKey = key;
    this.pausedNote?.remove();
    this.pausedNote = null;
    if (!others.length) return;
    const who = others.map((s) => this.session.names.get(s) ?? t('pause.somebody')).reduce((a, b) => t('pause.and', { a, b }));
    this.pausedNote = h(
      'div',
      { class: 'paused-note', id: 'paused' },
      h('div', { class: 'glass' }, h('h3', {}, t('pause.theirs')), h('p', {}, t('pause.by', { who }))),
    );
    root().appendChild(this.pausedNote);
  }

  private closeMenu(): void {
    if (!this.menu) return;
    sfx.click();
    this.shutMenu();
    // The team shows its shape for a moment.
    this.scene.showShape();
  }

  update(dt: number): void {
    const input = this.pens ? this.pens.read() : this.controls.read();
    const { view, events } = this.session.update(dt, input);
    const paused = this.session.pausedBy.length > 0;
    this.showPaused();
    if (view) this.penalties(view);
    if (view?.shootout && this.pens) {
      for (const e of events) this.onEvent(e, view);
      this.pens.update(view.shootout, paused ? 0 : dt);
      if (view.state === 'ended' && !this.endShown) this.showEnd(view);
      this.lastView = view;
    } else if (view) {
      this.scene.view = view;
      this.scene.beacon = this.session.beacon ?? null;
      this.scene.passAim = this.aim(view, input);
      this.follow(view, events, paused ? 0 : dt);
      for (const e of events) this.onEvent(e, view);
      const d = view.duel;
      const defending = view.state === 'duel' && !!d && d.keeperHuman && d.team !== this.session.myTeam && d.dive === -2;
      this.controls.setDiving(defending, d ? (d.window - d.tick) / 60 : 0);
      // Charge ring on the SHOOT button follows my player's charge.
      const mine = view.players.find((p) => p.human === this.session.mySlot);
      const charge = mine ? mine.charge : -1;
      this.controls.setCharge(charge);
      const holder = view.ball.owner >= 0 ? view.players[view.ball.owner] : null;
      if (holder) this.controls.setDefending(holder.team !== this.session.myTeam);
      this.controls.setTackle(
        !!mine && view.state === 'play' && slideReaches(mine, holder),
        !!mine?.down,
        !!mine && !!holder && foulFrom(mine, holder),
      );
      this.showFever(view);
      this.controls.setRunner(!!mine && holder === mine && view.state === 'play' && this.runnerOn(view, input));
      const myKickoff = view.state === 'kickoff' && view.ball.owner >= 0 && view.players[view.ball.owner]?.human === this.session.mySlot;
      const myFree = view.state === 'freekick' && holder === mine && !!mine && mine.team === this.session.myTeam;
      const near = !!mine && Math.hypot(mine.x, attackGoalY(mine.team) - mine.y) < 28;
      this.controls.setKick(myKickoff ? t('controls.kickOff') : myFree ? (near ? t('controls.freeKickNear') : t('controls.freeKick')) : '');
      if (charge >= 0.999 && this.lastCharge < 0.999) {
        sfx.chargeFull();
        haptic(25);
      }
      this.lastCharge = charge;
      this.renderHud(view);
      this.fitScreen();
      this.uncover(view);
      if (view.state === 'ended' && !this.endShown) this.showEnd(view);
      if (view.state !== 'ended' && this.endShown) this.hideEnd();
      this.lastView = view;
    }
    if (this.session.lost && !this.lostShown) {
      this.lostShown = true;
      void banner(t('match.connectionLost'), 'bad', farewell(this.session.lost), 2500).then(() => this.quit());
    }
    // Paused: the picture holds still too.
    if (!this.pens) this.scene.update(paused ? 0 : dt);
  }

  /** Level at full time: from the pitch to the penalty spot (and back again for a rematch). */
  private penalties(v: ViewState): void {
    if (!!v.shootout === !!this.pens) return;
    if (v.shootout) {
      this.shutMenu();
      this.pens = new ShootoutScreen(this.stage, {
        myTeam: this.session.myTeam,
        mySlot: this.session.mySlot,
        kits: this.kits,
        nameOf: (team) => this.nameOf(team),
        score: v.score,
      });
      this.root.addChild(this.pens.scene.root);
      if (!v.shootout.single)
        void banner(
          t('match.penalties'),
          'neutral',
          t('match.endsLevel', { score: score(v.score[this.session.myTeam], v.score[1 - this.session.myTeam]) }),
          1700,
        );
    } else {
      this.hideEnd();
      this.pens?.destroy();
      this.pens = null;
    }
    this.scene.root.visible = !this.pens;
    this.controls.el.classList.toggle('hidden', !!this.pens);
    this.hud.classList.toggle('pens', !!this.pens);
    this.glow.className = 'fever-glow';
  }

  /** The meter on the button, and the screen burning at the edges while either side has it. */
  private showFever(v: ViewState): void {
    const me = this.session.myTeam;
    const ours = v.fever[me];
    const theirs = v.fever[1 - me];
    this.controls.setFever(ours.meter, ours.left / FEVER_TIME);
    this.glow.className = `fever-glow${ours.left > 0 ? ' ours' : theirs.left > 0 ? ' theirs' : ''}`;
    this.hudEls?.theirs.classList.toggle('on', theirs.meter >= 1 || theirs.left > 0);
    const was = this.lastView?.fever[me];
    if (was && was.meter < 1 && ours.meter >= 1) {
      sfx.chargeFull();
      haptic(25);
      this.note(t('match.feverReady'), 3.5);
    }
    if (was && was.left > 0 && ours.left <= 0) sfx.feverEnd();
  }

  /** Whether THROUGH, pressed now, would send a teammate away: the button lights up. */
  private runnerOn(v: ViewState, input: Input): boolean {
    const ball = throughBallFor(v.players, v.ball.owner, input.mx, input.my, (j) => v.players[j].running);
    return throughIsOn(ball) && v.players[ball.to].running;
  }

  /** Where the ball would go right now: PASS, or LONG / THROUGH while one of them is held. */
  private aim(v: ViewState, input: Input): PassAim | null {
    const from = v.ball.owner;
    if (from < 0 || v.players[from].human !== this.session.mySlot || !['play', 'kickoff', 'freekick'].includes(v.state)) return null;
    const drag = swipeIn(input);
    // A curve drawn from SHOOT: the way the ball is going to go.
    if (input.shoot && drag && v.players[from].charge >= 0) {
      const team = v.players[from].team;
      return { from, to: -1, kind: 'shot', spot: { x: postX(postOf(drag)), y: attackGoalY(team) }, bend: drag.bend };
    }
    if (input.long && drag) {
      const ball = throughBallFor(v.players, from, drag.x, drag.y, (j) => v.players[j].running, true);
      return { from, to: ball.to, kind: 'lob', spot: ball, bend: drag.bend };
    }
    if (input.through) {
      const ball = throughBallFor(v.players, from, input.mx, input.my, (j) => v.players[j].running);
      return { from, to: ball.to, kind: 'through', spot: ball };
    }
    const to = passTargetFor(v.players, from, input.mx, input.my, input.long);
    return to < 0 ? null : { from, to, kind: input.long ? 'long' : 'pass' };
  }

  /** Counts the match, and reacts to how it is going: the crowd, passing moves, a change of tactics. */
  private follow(v: ViewState, events: readonly MatchEvent[], dt: number): void {
    const me = this.session.myTeam;
    const st = this.stats;
    const grew = st.update(v, events, dt);
    if (grew && st.streak >= OLE && st.team === me) sfx.ole(Math.min(1, (st.streak - OLE) / 6));
    // The crowd rises as the ball nears either goal.
    sfx.tension(v.state === 'duel' || v.fever[0].left > 0 || v.fever[1].left > 0 ? 1.6 : Math.max(0, (Math.abs(v.ball.y) - 10) / 20));
    // Every thread is a note higher than the last; cut, and the tune is over.
    const spun = v.players[v.thread[0]?.i]?.team === me ? v.thread.length : 0;
    if (spun > this.spun) sfx.pluck(spun - 2);
    if (this.spun > 2 && !spun && v.ball.owner >= 0 && v.players[v.ball.owner].team !== me) sfx.snap();
    this.spun = spun;
    const was = this.lastView?.tactics;
    if (was && v.state !== 'ended') {
      const them = (1 - me) as Team;
      const theirs = changed(was[them], v.tactics[them]);
      if (theirs) this.note(t('match.switches', { team: this.nameOf(them), plan: theirs }));
      const ours = changed(was[me], v.tactics[me]);
      if (ours) this.scene.showShape();
    }
    if (!this.introduced && v.state === 'play') {
      this.introduced = true;
      this.note(t('match.plays', { team: this.nameOf((1 - me) as Team), plan: brief(namesOf(v.tactics[1 - me])) }), 4.5);
    }
    this.noteT -= dt;
  }

  private nameOf(team: Team): string {
    if (this.session.teams) return upper(this.session.teams[team]);
    return t(team === this.session.myTeam ? 'match.you' : this.session.names.size > 1 ? 'match.away' : 'match.cpu');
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
      case 'pass':
        this.scene.spin(e.from);
        break;
      case 'tie': {
        this.scene.tie(e.loop, e.men);
        sfx.tie();
        const mine = e.men.find((i) => v.players[i].human === this.session.mySlot);
        if (v.players[e.loop[0]].team === me) haptic(30);
        else if (mine !== undefined) {
          haptic(35);
          this.scene.callout(mine, t('match.calls.tied'), 0xffa9c0);
        }
        break;
      }
      case 'steal':
        sfx.tackle();
        this.scene.impact(v.ball.x, v.ball.y);
        if (v.players[e.by].human === this.session.mySlot) haptic(12);
        break;
      case 'fever': {
        const ours = e.team === me;
        sfx.fever();
        haptic(ours ? 40 : 25);
        this.scene.flashes(FEVER_TIME);
        this.scene.shake(9);
        void banner(
          ours ? t('match.fever') : t('match.feverOther', { team: this.nameOf(e.team) }),
          ours ? 'good' : 'bad',
          t(ours ? 'match.feverHint' : 'match.feverOtherHint'),
          600,
        );
        break;
      }
      case 'foul': {
        const ours = v.players[e.on].team === me;
        this.noteT = 0;
        sfx.tackle();
        haptic(35);
        this.scene.shake(e.penalty ? 10 : 6);
        this.scene.impact(v.players[e.on].x, v.players[e.on].y);
        this.scene.callout(e.by, t('match.calls.behind'), 0xff4d6d);
        if (e.penalty) void banner(t('match.penalty'), ours ? 'good' : 'bad', t(ours ? 'match.penaltyOurs' : 'match.penaltyTheirs'), 1000);
        else void banner(t('match.foul'), ours ? 'good' : 'bad', t(ours ? 'match.foulOurs' : 'match.foulTheirs'), 1000);
        break;
      }
      case 'lunge':
        if (v.players[e.by].sliding) {
          sfx.slide();
          if (v.players[e.by].human === this.session.mySlot) haptic(15);
        } else sfx.swish();
        this.scene.slide(e.by);
        break;
      case 'call': {
        if (e.kind === 'cut') {
          this.scene.ghost(e.by);
          sfx.swish();
          if (v.players[e.by].human === this.session.mySlot) haptic(15);
        }
        if (e.kind === 'hop') {
          this.scene.hop(e.by);
          sfx.hop();
          if (v.players[e.by].human === this.session.mySlot) haptic(25);
        }
        if (e.kind === 'slide') {
          this.scene.shake(5);
          if (v.players[e.by].human === this.session.mySlot) haptic(35);
        }
        if (e.kind === 'block') {
          sfx.save();
          this.scene.impact(v.ball.x, v.ball.y);
        }
        // Only my team's moments are shouted: the other side's would be noise. (A block explains itself to both.)
        if (v.players[e.by].team === me || e.kind === 'block') this.scene.callout(e.by, t(`match.calls.${e.kind}`), CALLS[e.kind]);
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
        this.scene.confetti(this.kits[e.team].color);
        this.scene.scorer = v.players[e.by]?.team === e.team ? e.by : -1;
        this.scene.netRipple(e.team, v.ball.x);
        this.scene.shockwave(v.ball.x, v.ball.y, this.kits[e.team].color);
        this.scene.flashes(1.8);
        this.scene.shake(12);
        haptic(ours ? 40 : 15);
        void banner(t(ours ? 'match.goal' : 'match.goalTheirs'), ours ? 'good' : 'bad', score(v.score[0], v.score[1]), 1800);
        break;
      }
      case 'save': {
        const ours = this.lastView ? v.players[e.by]?.team === me : false;
        sfx.save();
        this.scene.burst(v.ball.x, v.ball.y, 0xffffff, 30);
        void banner(t(ours ? 'match.save' : 'match.saved'), ours ? 'good' : 'bad', '', 1100);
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
    const theirs = h('span', { class: 'mfire', title: t('match.feverTheirs') }, '🔥');
    const side = (team: Team, align: string) =>
      h(
        'div',
        { class: `mside ${align}`, style: `--team:${hex(this.kits[team].color)}` },
        h('span', { class: 'mbadge' }),
        h('span', { class: 'mname', dir: 'auto' }, this.nameOf(team)),
        team === me ? null : theirs,
      );
    const els: HudEls = {
      left: h('span', {}, '0'),
      right: h('span', {}, '0'),
      clock: h('div', { class: 'mclock glass' }),
      plan: h('button', {
        class: 'plan-pill glass',
        id: 'plan-pill',
        dir: 'auto',
        title: t('tactics.button'),
        onclick: () => this.openMenu(),
      }),
      flow: h('i', {}),
      move: h('div', { class: 'move-count', dir: 'auto' }),
      note: h('div', { class: 'hud-note', dir: 'auto' }),
      theirs,
    };
    // My team is always shown on the left (it attacks to the right).
    const pause = h('button', { class: 'icon-btn glass', id: 'pause', title: t('pause.button'), onclick: () => this.openMenu() });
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
        h('div', { class: 'mflow', style: `--us:${hex(this.kits[me].color)};--them:${hex(this.kits[1 - me].color)}` }, els.flow),
      ),
      els.clock,
      els.note,
      els.move,
    );
    return els;
  }

  /** Tells the scene which part of it is on screen and where the HUD ends (when the layout changes). */
  private fitScreen(): void {
    this.watchClear();
    const key = `${this.stage.scale}:${this.stage.offsetX}:${this.stage.offsetY}`;
    if (key === this.screenKey) return;
    this.screenKey = key;
    const hudBottom = this.hud.getBoundingClientRect().bottom;
    this.scene.screen = { ...this.stage.visibleRect(), top: this.stage.toView(0, hudBottom).y };
  }

  /** Tells the camera what the controls and the bar at the top cover: now and then, for the stick goes where the thumb goes. */
  private watchClear(): void {
    if (this.frame++ % 15) return;
    const stick = this.controls.stickAt;
    const buttons = this.controls.buttonsAt;
    // Not there during penalties.
    if (!buttons.width) return;
    const bar = Math.max(this.hud.getBoundingClientRect().bottom, document.getElementById('coach')?.getBoundingClientRect().bottom ?? 0);
    const w = this.stage.app.screen.width;
    const h = this.stage.app.screen.height;
    const right = buttons.left - 12;
    // A thumb put down near the middle can't push the play off the other side.
    const left = Math.min(stick.x + STICK_R + 20, w * 0.4, right - 140);
    const a = this.stage.toView(left, bar + 34);
    const b = this.stage.toView(right, h - 24);
    this.scene.padTop = this.stage.toView(0, buttons.top).y;
    this.scene.clear = { left: a.x, top: a.y, right: b.x, bottom: b.y };
  }

  /** Buttons and stick go see-through over anybody they cover. */
  private uncover(v: ViewState): void {
    const at = (p: { x: number; y: number }) => {
      const s = this.scene.onScreen(p.x, p.y);
      return this.stage.toClient(s.x, s.y);
    };
    this.controls.seeThrough([...v.players.map(at), at(v.ball)]);
  }

  private renderHud(v: ViewState): void {
    this.hudEls ??= this.buildHud();
    const secs = Math.ceil(v.clock);
    const clock = v.state === 'ended' ? t('match.end') : `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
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
    if (moving) set(this.hudEls.move, t('match.passes', { n: st.streak }));
    this.hudEls.note.classList.toggle('on', this.noteT > 0);
  }

  private showEnd(v: ViewState): void {
    // On Wi-Fi the menu can open in the very moment the match ends.
    this.shutMenu();
    this.endShown = true;
    const me = this.session.myTeam;
    const mine = v.score[me];
    const theirs = v.score[1 - me];
    const s = v.shootout;
    const won = s ? s.winner === me : mine > theirs;
    // In a season this is where the result goes into the table.
    const worth = this.session.finish?.(mine, theirs, s ? won : null);
    const goals = (team: number) => s!.kicks.filter((k) => k.team === team && k.scored).length;
    if (won) sfx.fanfare();
    else sfx.lose();
    this.endPanel = h(
      'div',
      { class: 'panel end-panel' },
      h('h3', {}, t('fullTime.title')),
      h('div', { class: 'ft-score' }, score(mine, theirs)),
      s ? h('div', { class: 'ft-pens' }, t('fullTime.onPenalties', { score: score(goals(me), goals(1 - me)) })) : null,
      h('p', {}, t(won ? 'fullTime.win' : 'fullTime.lose')),
      worth ? h('div', { class: 'ft-worth' }, worth) : null,
      this.statTable(),
      h(
        'div',
        { class: 'row' },
        h(
          'button',
          { class: worth ? 'btn' : 'btn ghost', id: 'leave', onclick: () => this.quit() },
          t(worth ? 'common.continue' : 'fullTime.menu'),
        ),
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
              t('fullTime.rematch'),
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
          style: `--us:${hex(this.kits[me].color)};--them:${hex(this.kits[1 - me].color)};--k:${((100 * a) / (a + b || 1)).toFixed(0)}%`,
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
      row(t('fullTime.possession'), mine, 100 - mine, '%'),
      row(t('fullTime.shots'), s.shots[me], s.shots[them]),
      row(t('fullTime.passes'), s.passes[me], s.passes[them]),
      row(t('fullTime.won'), s.won[me], s.won[them]),
    );
  }

  private hideEnd(): void {
    this.endShown = false;
    this.endPanel?.remove();
    this.endPanel = null;
  }

  /** Leaves from outside: the training screen has its own way out. */
  leave(): void {
    this.quit();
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
    this.glow.remove();
    this.menu?.close();
    this.pausedNote?.remove();
    this.endPanel?.remove();
    sfx.ambience(false);
    this.pens?.destroy();
    this.scene.destroy();
    this.root.destroy();
  }

  /** For tests. */
  get penaltyTurn(): 'aim' | 'save' | null {
    return this.pens?.turn ?? null;
  }

  /** For tests. */
  get view(): ViewState | null {
    return this.lastView;
  }

  get stageRef(): Stage {
    return this.stage;
  }
}
