import { expect, test, type Page } from '@playwright/test';

interface MatchHook {
  view: {
    state: string;
    clock: number;
    score: number[];
    players: { x: number; y: number; human: number; team: number }[];
    tactics: { style: string; attack: string; defence: string; extras: string[] }[];
  } | null;
}
// Landscape phones. Software-rendered CI browsers are slow at high resolutions, so 1x pixels.
test.use({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });

const view = (page: Page) => page.evaluate(() => (window as unknown as { __match: MatchHook | null }).__match?.view ?? null);

async function openMatchMenu(page: Page) {
  await page.goto('/?speed=1');
  // A second page starting beside a running one takes a few seconds without a graphics card.
  await expect(page.locator('#play-cpu')).toBeVisible({ timeout: 30_000 });
}

test('home: the season, a quick match or Wi-Fi, and how to play is a tap away', async ({ page }) => {
  await page.goto('/?speed=1');
  await expect(page.locator('#play-cpu')).toBeVisible();
  const logo = page.getByRole('img', { name: 'Super Sevens' });
  await expect(logo).toBeVisible();
  await expect.poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await expect(page.locator('#season')).toContainText('3 divisions to climb');
  await page.screenshot({ path: 'test-results/home.png' });
  await page.click('#how-to');
  await expect(page.locator('.howto')).toContainText('Penalties');
  await page.screenshot({ path: 'test-results/how-to.png' });
  await page.click('#back');
  await expect(page.locator('#play-cpu')).toBeVisible();
});

/** Ends the match right now with this score. */
const endNow = (page: Page, mine: number, theirs: number) =>
  page.evaluate(
    ([a, b]) => {
      const { sim } = (window as unknown as { __match: { session: { sim: { state: string; clock: number; score: number[] } } } }).__match
        .session;
      sim.score[0] = a;
      sim.score[1] = b;
      sim.state = 'play';
      sim.clock = 0.02;
    },
    [mine, theirs],
  );

test('a season: name the team, results go into the table and survive a restart, and the top goes up', async ({ page }) => {
  await page.goto('/?speed=2');
  await page.click('#season');
  await page.fill('#team-name', 'Blue Stars');
  await page.click('#team-ok');
  await expect(page.locator('.standings .me')).toContainText('Blue Stars');
  await expect(page.locator('#opponent')).toHaveText('Sandpit');

  // Left half way: nothing is written down, the match is still there to play.
  await page.click('#play-season');
  await expect(page.locator('.mboard')).toContainText('BLUE STARS');
  await expect(page.locator('.mboard')).toContainText('SANDPIT');
  await page.click('#pause');
  await page.click('#quit');
  await expect(page.locator('.next-match')).toContainText('Match 1 of 7');

  for (let round = 1; round <= 7; round++) {
    await expect(page.locator('.next-match')).toContainText(`Match ${round} of 7`);
    await page.click('#play-season');
    await expect(page.locator('.mboard')).toBeVisible();
    await endNow(page, 4, 0);
    await expect(page.locator('.end-panel .ft-worth')).toContainText('+3 points');
    // A match that counts is played once.
    await expect(page.locator('#rematch')).toHaveCount(0);
    await page.click('#leave');
    await expect(page.locator('.standings .me')).toContainText(String(round * 3));
    if (round === 3) {
      // The game is closed and opened again.
      await page.reload();
      await expect(page.locator('#season')).toContainText('Division 3 · Match 4 of 7');
      await page.click('#season');
    }
  }
  await expect(page.locator('.season-end h3')).toHaveText('CHAMPIONS!');
  await page.screenshot({ path: 'test-results/season-end.png' });
  await page.click('#next-season');
  await expect(page.locator('.head h2')).toHaveText('DIVISION 2 · SEASON 2');
  await page.click('#back');
  await expect(page.locator('.home .cups')).toContainText('Division 3');
});

/** Ends the match right now with the score level. */
const drawNow = (page: Page) =>
  page.evaluate(() => {
    const { sim } = (window as unknown as { __match: { session: { sim: { state: string; clock: number; score: number[] } } } }).__match
      .session;
    sim.score[1] = sim.score[0];
    sim.state = 'play';
    sim.clock = 0.02;
  });
const turn = (page: Page) => page.evaluate(() => (window as unknown as { __match: { penaltyTurn: string | null } }).__match.penaltyTurn);

test('a draw goes to penalties, played with a finger, and somebody wins', async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto('/?speed=3');
  await page.click('#play-cpu');
  await expect(page.locator('.mboard')).toBeVisible();
  await drawNow(page);
  await expect(page.locator('.pens-hud .board')).toBeVisible();
  await expect(page.locator('.act.pass')).toBeHidden();
  let took = 0;
  let saved = 0;
  for (let k = 0; k < 900 && !(await page.locator('.end-panel').isVisible()); k++) {
    const t = await turn(page);
    if (t === 'aim') {
      const dir = took++ % 2 ? 1 : -1;
      await page.mouse.move(420, 300);
      await page.mouse.down();
      await page.mouse.move(420 + dir * 90, 285, { steps: 5 });
      if (took === 1) await page.screenshot({ path: 'test-results/penalty-aim.png' });
      await page.waitForTimeout(350);
      await page.mouse.up();
    } else if (t === 'save') {
      if (saved++ === 0) await page.screenshot({ path: 'test-results/penalty-save.png' });
      await page.keyboard.press(saved % 2 ? 'a' : 'd');
    }
    await page.waitForTimeout(80);
  }
  expect(took).toBeGreaterThan(2);
  expect(saved).toBeGreaterThan(1);
  await expect(page.locator('.end-panel .ft-pens')).toContainText('on penalties');
  await expect(page.locator('.end-panel p')).toHaveText(/YOU (WIN!|LOSE)/);
  await page.screenshot({ path: 'test-results/penalty-end.png' });
  // A rematch starts on the pitch again.
  await page.click('#rematch');
  await expect(page.locator('.pens-hud')).toHaveCount(0);
  await expect(page.locator('.act.pass')).toBeVisible();
});

test('tactics: three layers are set up before kick-off and remembered', async ({ page }) => {
  await openMatchMenu(page);
  await page.click('#edit-tactics');
  await page.click('#tactic-possession');
  await page.click('#attack-wings');
  await page.click('#defence-block');
  await expect(page.locator('.tactic.on')).toHaveCount(3);
  // Tapping a plan again switches it off.
  await page.click('#defence-block');
  await expect(page.locator('.tactic.on')).toHaveCount(2);
  await page.click('#defence-man');
  // Extras: any number of them, on top of everything else.
  await page.click('#extra-break');
  await page.click('#extra-line');
  await page.click('#extra-swarm');
  await page.click('#extra-line');
  await expect(page.locator('.tactic.on')).toHaveCount(5);
  await expect(page.locator('.identity')).toHaveText(/ \+2$/);
  const name = await page.locator('.identity').textContent();
  await page.click('#resume');
  await expect(page.locator('.pause-menu')).toHaveCount(0);
  await expect(page.locator('#edit-tactics b')).toHaveText(name!);

  await page.reload();
  await page.click('#play-cpu');
  await expect
    .poll(async () => (await view(page))?.tactics[0])
    .toEqual({
      style: 'possession',
      attack: 'wings',
      defence: 'man',
      extras: ['break', 'swarm'],
    });
  await expect(page.locator('#plan-pill')).toHaveText(name!);
});

test('vs computer: kick off, move, pass, clock runs', async ({ page }) => {
  await openMatchMenu(page);
  await page.click('#play-cpu');
  await expect(page.locator('.mboard')).toBeVisible();
  // We kick off: after the whistle, tap PASS to play the ball to the teammate beside us.
  await expect(page.locator('.kick-hint')).toBeVisible();
  await expect
    .poll(
      async () => {
        await page.keyboard.press('j');
        return (await view(page))?.state;
      },
      { timeout: 5000 },
    )
    .toBe('play');
  const before = (await view(page))!;
  // Keyboard: run towards the goal (to the right), then pass.
  await page.keyboard.down('d');
  await page.waitForTimeout(800);
  await page.keyboard.up('d');
  await page.keyboard.press('j');
  await page.waitForTimeout(600);
  const after = (await view(page))!;
  expect(after.clock).toBeLessThan(before.clock);
  await page.screenshot({ path: 'test-results/match-cpu.png' });

  // Pause: the clock stops, a tactic can be picked mid-match, and play goes on with it.
  await page.click('#pause');
  await expect(page.locator('.pause-menu')).toBeVisible();
  const frozen = (await view(page))!.clock;
  await page.waitForTimeout(500);
  expect((await view(page))!.clock).toBe(frozen);
  await page.click('#tactic-direct');
  await page.click('#attack-onetwo');
  await page.click('#defence-press');
  await expect(page.locator('#tactic-direct')).toHaveClass(/on/);
  await page.screenshot({ path: 'test-results/match-pause.png' });
  await page.click('#resume');
  await expect(page.locator('.pause-menu')).toHaveCount(0);
  await expect
    .poll(async () => (await view(page))!.tactics[0])
    .toEqual({ style: 'direct', attack: 'onetwo', defence: 'press', extras: [] });
  // (A goal just before the pause means a celebration and a kickoff first, with the clock stopped.)
  await expect.poll(async () => (await view(page))!.clock, { timeout: 25_000 }).toBeLessThan(frozen);

  // Quit from the menu.
  await page.keyboard.press('Escape');
  await page.click('#quit');
  await expect(page.locator('#play-cpu')).toBeVisible();
});

test('nothing is drawn at an invalid point: on some phones that is a line to the centre spot', async ({ page }) => {
  await openMatchMenu(page);
  await page.click('#play-cpu');
  await expect.poll(async () => (await view(page))?.state).toBe('kickoff');
  // Looks through the corners of everything on the screen, a few times a second.
  await page.evaluate(() => {
    const w = window as any;
    const { app } = w.__game.stage;
    w.__points = 0;
    w.__invalid = [];
    const look = (o: any) => {
      const v = o.context?._gpuData?.[app.renderer.uid]?.geometryData?.vertices as number[] | undefined;
      if (v) {
        w.__points += v.length;
        const n = v.filter((x) => !Number.isFinite(x)).length;
        if (n) w.__invalid.push(n);
      }
      for (const c of o.children ?? []) look(c);
    };
    setInterval(() => look(app.stage), 150);
  });
  // My ring, the pass target's, a through ball's and the charge meter are all up at some point.
  for (const key of ['j', 'i', 'k', 'j', 'i', 'k']) {
    await page.keyboard.down('d');
    await page.keyboard.down(key);
    await page.waitForTimeout(500);
    await page.keyboard.up(key);
    await page.waitForTimeout(400);
  }
  const { points, invalid } = await page.evaluate(() => ({ points: (window as any).__points, invalid: (window as any).__invalid }));
  expect(points).toBeGreaterThan(10_000);
  expect(invalid).toEqual([]);
});

test('four equal buttons in a diamond, all under the thumb', async ({ page }) => {
  await openMatchMenu(page);
  await page.click('#play-cpu');
  await expect(page.locator('.buttons .act')).toHaveCount(4);
  const box = async (a: string) => (await page.locator(`.act.${a}`).boundingBox())!;
  const [pass, shoot, long, through] = [await box('pass'), await box('shoot'), await box('long'), await box('through')];
  for (const b of [pass, shoot, long, through]) {
    expect(b.width).toBe(pass.width);
    expect(b.width).toBeLessThan(92);
    expect(b.x + b.width).toBeLessThanOrEqual(844);
    expect(b.y + b.height).toBeLessThanOrEqual(390);
  }
  // Pass at the bottom, shoot on the left, long on the right, through on top.
  expect(pass.y).toBeGreaterThan(shoot.y);
  expect(shoot.x).toBeLessThan(pass.x);
  expect(long.x).toBeGreaterThan(pass.x);
  expect(through.y).toBeLessThan(long.y);
  // A finger on PASS kicks off.
  await expect
    .poll(
      async () => {
        await page.locator('.act.pass').tap();
        return (await view(page))?.state;
      },
      { timeout: 15_000 },
    )
    .toBe('play');
  // On a touch screen the browser's bars are gone.
  expect(await page.evaluate(() => !!document.fullscreenElement)).toBe(true);

  // They have the ball: the buttons say what they do now.
  await page.evaluate(() => {
    const m = (
      window as unknown as { __match: { session: { pause(on: boolean): void; sim: { state: string; ball: object; players: object[] } } } }
    ).__match;
    const { sim } = m.session;
    sim.state = 'play';
    Object.assign(sim.players[13], { x: 6, y: 4, protect: 9 });
    Object.assign(sim.ball, { owner: 13, lastTouch: 13, passTarget: -1 });
    m.session.pause(true);
  });
  await expect(page.locator('.act.pass .off-ball')).toBeVisible();
  await expect(page.locator('.act.pass .off-ball')).toHaveText('CHASE');
  await expect(page.locator('.act.shoot .off-ball')).toHaveText('SWITCH');
  await expect(page.locator('.act.long .off-ball')).toHaveText('TACKLE');
  await expect(page.locator('.act.shoot .on-ball')).toBeHidden();
  await page.screenshot({ path: 'test-results/match-defending-buttons.png' });
});

test('fever: the flame fills up, burns when it is ready, and a tap sets the team on fire', async ({ page }) => {
  await openMatchMenu(page);
  await page.click('#play-cpu');
  const fever = page.locator('#fever');
  await expect(fever).toBeVisible();
  await expect(fever).not.toHaveClass(/ready/);
  await page.evaluate(() => {
    const { sim } = (window as unknown as { __match: { session: { sim: { state: string; fever: { meter: number[] } } } } }).__match.session;
    sim.state = 'play';
    sim.fever.meter[0] = 1;
  });
  await expect(fever).toHaveClass(/ready/);
  // The quickest of taps counts, even on a slow screen.
  await fever.tap();
  await expect(fever).toHaveClass(/on/);
  await expect(page.locator('.fever-glow')).toHaveClass(/ours/);
  await page.screenshot({ path: 'test-results/match-fever.png' });
  await expect(page.locator('.fever-glow')).not.toHaveClass(/ours/, { timeout: 25_000 });
});

test('drag from SHOOT or LONG and the ball bends the way the finger went; a press is still a press', async ({ page }) => {
  await page.goto('/');
  await page.locator('#play-cpu').click();
  await page.waitForFunction(() => (window as any).__match?.view?.state === 'kickoff');
  /** My 6 on the ball at (x, y), nobody near, and every ball position from here on written down. */
  const ready = (x: number, y: number) =>
    page.evaluate(
      ([x, y]) => {
        const s = (window as any).__match.session.sim;
        const put = (i: number, x: number, y: number) => Object.assign(s.players[i], { x, y, vx: 0, vy: 0 });
        s.state = 'play';
        s.duel = null;
        s.passTo = null;
        s.flight = null;
        for (let r = 1; r < 7; r++) put(7 + r, -20 + r, -30);
        put(3, -15, y - 5);
        put(5, 10, y + 12);
        put(6, x, y);
        Object.assign(s.players[6], { protect: 60 });
        Object.assign(s.ball, { owner: 6, lastTouch: 6, passTarget: -1, x, y: y + 0.9, z: 0, vz: 0, vx: 0, vy: 0, flying: false });
        s.assignControl(true);
        const w = window as any;
        w.__path = [];
        w.__kind = '';
        if (s.__seen) return;
        s.__seen = true;
        const step = s.step.bind(s);
        s.step = (i: unknown) => {
          const e = step(i);
          const kind = s.state === 'duel' ? 'shot' : s.flight ? 'lob' : s.ball.flying ? 'long' : '';
          if (kind && (!w.__kind || w.__kind === kind)) {
            w.__kind = kind;
            w.__path.push([s.ball.x, s.ball.y]);
          }
          return e;
        };
      },
      [x, y],
    );
  /** Presses a button `off` pixels from its middle, draws to (dx, dy) bowing `side` pixels out, and lets go. */
  const draw = async (btn: string, dx: number, dy: number, side: number, off = 0) => {
    const r = (await page.locator(`.act.${btn}`).boundingBox())!;
    const [x0, y0] = [r.x + r.width / 2 + off, r.y + r.height / 2];
    const l = Math.hypot(dx, dy);
    await page.mouse.move(x0, y0);
    await page.mouse.down();
    for (let i = 1; i <= 12; i++) {
      const k = i / 12;
      const o = side * 4 * k * (1 - k);
      const x = x0 + dx * k - (dy / l) * o;
      // A finger cannot leave the screen.
      expect(x).toBeLessThan(page.viewportSize()!.width);
      await page.mouse.move(x, y0 + dy * k + (dx / l) * o);
    }
    await page.waitForTimeout(400);
    await page.mouse.up();
  };
  /** What kind of ball it was and how far it bowed out (m, signed), once it has landed. */
  const flown = async () => {
    await page.waitForFunction(() => {
      const w = window as any;
      const s = w.__match.session.sim;
      return w.__kind && s.state !== 'duel' && !s.flight && !s.ball.flying;
    });
    return page.evaluate(() => {
      const w = window as any;
      const q = w.__path as [number, number][];
      const [a, z] = [q[0], q[q.length - 1]];
      const l = Math.hypot(z[0] - a[0], z[1] - a[1]) || 1;
      let bow = 0;
      for (const c of q) {
        const o = ((c[1] - a[1]) * (z[0] - a[0]) - (c[0] - a[0]) * (z[1] - a[1])) / l;
        if (Math.abs(o) > Math.abs(bow)) bow = o;
      }
      return { kind: w.__kind as string, bow };
    });
  };

  await ready(0, 20);
  await draw('shoot', 80, -20, -26);
  const left = await flown();
  await ready(0, 20);
  await draw('shoot', 80, 20, 26);
  const right = await flown();
  expect([left.kind, right.kind]).toEqual(['shot', 'shot']);
  for (const b of [left, right]) {
    expect(Math.abs(b.bow)).toBeGreaterThan(1);
    expect(Math.abs(b.bow)).toBeLessThan(2.6);
  }
  expect(Math.sign(left.bow)).toBe(-Math.sign(right.bow));

  await ready(0, -12);
  await draw('long', 40, -18, -10);
  const lob = await flown();
  expect(lob.kind).toBe('lob');
  expect(Math.abs(lob.bow)).toBeGreaterThan(1.5);
  expect(Math.abs(lob.bow)).toBeLessThan(5);

  // Pressed near the edge of the button by a thumb that is not quite still.
  await ready(0, 20);
  await draw('shoot', 5, 4, 2, 24);
  const shot = await flown();
  expect(shot.kind).toBe('shot');
  expect(Math.abs(shot.bow)).toBeLessThan(0.5);
  await ready(0, -12);
  await draw('long', 5, 4, 2, -24);
  expect((await flown()).kind).toBe('long');
});

test('Wi-Fi: one phone hosts, another joins, both play the same match', async ({ browser }) => {
  const phone = { viewport: { width: 844, height: 390 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true };
  const hostPage = await (await browser.newContext(phone)).newPage();
  const joinPage = await (await browser.newContext(phone)).newPage();

  await openMatchMenu(hostPage);
  await hostPage.click('#host-wifi');
  await hostPage.fill('#name', 'Atta');
  await hostPage.click('#name-ok');
  await expect(hostPage.locator('.lobby-player')).toHaveCount(1);

  await openMatchMenu(joinPage);
  await joinPage.click('#join-wifi');
  await joinPage.fill('#name', 'Sam');
  await joinPage.click('#name-ok');
  await joinPage.locator('.game', { hasText: 'Atta' }).click();
  await expect(joinPage.locator('.lobby-player')).toHaveCount(2);
  await expect(hostPage.locator('.lobby-player')).toHaveCount(2);
  await expect(hostPage.locator('.team-col').nth(1)).toContainText('Sam');
  // Both set their team up in the lobby.
  await hostPage.click('#edit-tactics');
  await hostPage.click('#attack-onetwo');
  await hostPage.click('#defence-press');
  await hostPage.click('#extra-sweeper');
  await hostPage.click('#resume');
  await joinPage.click('#edit-tactics');
  await joinPage.click('#attack-wings');
  await joinPage.click('#defence-block');
  await joinPage.click('#resume');
  await hostPage.screenshot({ path: 'test-results/lobby-host.png' });
  await joinPage.screenshot({ path: 'test-results/lobby-joiner.png' });

  await hostPage.click('#start-match');
  await expect(joinPage.locator('.mboard')).toBeVisible({ timeout: 5000 });
  const setUp = [
    { style: 'balanced', attack: 'onetwo', defence: 'press', extras: ['sweeper'] },
    { style: 'balanced', attack: 'wings', defence: 'block', extras: [] },
  ];
  await expect.poll(async () => (await view(hostPage))?.tactics).toEqual(setUp);
  await expect.poll(async () => (await view(joinPage))?.tactics).toEqual(setUp);
  // The host's team kicks off: tap PASS.
  await expect
    .poll(
      async () => {
        await hostPage.keyboard.press('j');
        return (await view(hostPage))?.state;
      },
      { timeout: 15000 },
    )
    .toBe('play');
  await expect.poll(async () => (await view(joinPage))?.state, { timeout: 15000 }).toBe('play');

  // Sam (red) holds "right" on his screen: towards the goal red attacks.
  await expect.poll(async () => (await view(hostPage))?.state, { timeout: 15000 }).toBe('play');
  // Control can switch to the teammate nearest the ball, so follow whoever Sam controls.
  const samNow = async () => {
    const v = (await view(hostPage))!;
    const i = v.players.findIndex((p) => p.human === 1);
    return { i, y: v.players[i].y, team: v.players[i].team, state: v.state };
  };
  expect((await samNow()).team).toBe(1);
  await joinPage.keyboard.down('d');
  let moved = 0;
  let prev = await samNow();
  for (let k = 0; k < 10; k++) {
    await hostPage.waitForTimeout(250);
    const cur = await samNow();
    if (cur.i === prev.i && cur.state === 'play') moved += cur.y - prev.y;
    prev = cur;
  }
  await joinPage.keyboard.up('d');
  // Everyone attacks to the right of their own screen: for red that is pitch -y.
  expect(moved).toBeLessThan(-2);

  // Both screens agree on the match.
  const hv = (await view(hostPage))!;
  const jv = (await view(joinPage))!;
  expect(Math.abs(hv.clock - jv.clock)).toBeLessThan(1);
  expect(jv.players.some((p) => p.human === 0)).toBe(true);
  await joinPage.screenshot({ path: 'test-results/match-wifi-joiner.png' });
  await hostPage.screenshot({ path: 'test-results/match-wifi-host.png' });

  // Sam picks red's tactic from his menu while the match goes on: the host plays it, both screens show it.
  await joinPage.click('#pause');
  await expect(joinPage.locator('.pause-head h3')).toHaveText('PAUSED');
  // The match stops on both screens, and the host sees who stopped it.
  await expect(hostPage.locator('#paused')).toContainText('GAME PAUSED');
  await expect(hostPage.locator('#paused')).toContainText('Sam opened the menu');
  await expect(joinPage.locator('#paused')).toHaveCount(0);
  const stopped = (await view(hostPage))!.clock;
  await hostPage.waitForTimeout(700);
  expect((await view(hostPage))!.clock).toBe(stopped);
  await joinPage.click('#tactic-possession');
  await joinPage.click('#attack-switch');
  await joinPage.click('#extra-backs');
  const want = { style: 'possession', attack: 'switch', defence: 'block', extras: ['backs'] };
  await expect.poll(async () => (await view(hostPage))!.tactics[1]).toEqual(want);
  await expect.poll(async () => (await view(joinPage))!.tactics[1]).toEqual(want);
  await joinPage.click('#resume');
  await expect(hostPage.locator('#paused')).toHaveCount(0);
  // Sam may just have won a free kick: nobody plays it here, and the clock waits for him (12 seconds at most).
  await expect.poll(async () => (await view(hostPage))!.clock, { timeout: 20_000 }).toBeLessThan(stopped);

  // Sam sets off red's fever: his screen burns gold, the host's red.
  await hostPage.evaluate(() => {
    const { sim } = (window as unknown as { __match: { session: { sim: { state: string; fever: { meter: number[] } } } } }).__match.session;
    sim.state = 'play';
    sim.fever.meter[1] = 1;
  });
  await expect(joinPage.locator('#fever')).toHaveClass(/ready/);
  await expect(hostPage.locator('.mfire')).toHaveClass(/on/);
  await joinPage.locator('#fever').tap();
  await expect(joinPage.locator('.fever-glow')).toHaveClass(/ours/);
  await expect(hostPage.locator('.fever-glow')).toHaveClass(/theirs/);

  // Level at full time: penalties on both screens, one shooting while the other keeps goal.
  await drawNow(hostPage);
  await expect(hostPage.locator('.pens-hud .board')).toBeVisible();
  await expect(joinPage.locator('.pens-hud .board')).toBeVisible();
  const hints = [hostPage, joinPage].map((p) => p.locator('.hint'));
  await expect
    .poll(
      async () => (await Promise.all(hints.map((x) => x.textContent()))).map((x) => /Drag to aim/.test(x ?? '')).filter(Boolean).length,
      { timeout: 20_000 },
    )
    .toBe(1);
  await expect
    .poll(
      async () => (await Promise.all(hints.map((x) => x.textContent()))).map((x) => /swipe to dive/.test(x ?? '')).filter(Boolean).length,
      { timeout: 20_000 },
    )
    .toBe(1);
  await joinPage.screenshot({ path: 'test-results/penalty-wifi.png' });

  // Host quits: the joiner is told.
  await hostPage.click('#pause');
  await expect(joinPage.locator('#paused')).toContainText('Atta opened the menu');
  await hostPage.click('#quit');
  await expect(joinPage.locator('#paused')).toHaveCount(0);
  await expect(joinPage.locator('.banner', { hasText: 'Connection lost' })).toHaveCount(1, { timeout: 5000 });
});

test('training: every lesson comes up with its button lit, passes count, and it ends in a match', async ({ page }) => {
  await openMatchMenu(page);
  await page.click('#training');
  const coach = page.locator('#coach');
  await expect(coach).toContainText('Go to the ring');
  await expect(page.locator('.match-hud').first()).toBeHidden();
  await page.click('#coach-skip');
  await page.click('#coach-skip');
  await expect(coach).toContainText('0 of 3');
  await expect(page.locator('.act.pass')).toHaveClass(/coach-on/);
  await expect(async () => {
    await page.keyboard.press('j', { delay: 120 });
    await expect(coach).toContainText(/[1-3] of 3/, { timeout: 1500 });
  }).toPass({ timeout: 40_000 });
  const seen = new Set<string>();
  while (await page.locator('#trained').isHidden()) {
    seen.add((await coach.locator('b').textContent()) ?? '');
    await page.click('#coach-skip');
  }
  expect(seen.size).toBeGreaterThanOrEqual(12);
  await page.click('#train-play');
  await expect(coach).toHaveCount(0);
  await expect.poll(async () => (await view(page))?.state).toBe('kickoff');
  await expect(page.locator('.match-hud').first()).toBeVisible();
});

test('a foul: a free kick, and in the box a penalty with the match score over it', async ({ page }) => {
  await openMatchMenu(page);
  await page.click('#play-cpu');
  await expect.poll(async () => (await view(page))?.state).toBe('kickoff');
  /** Their player brings my 7 down there. */
  const foul = (y: number) =>
    page.evaluate((y) => {
      const { sim } = (window as unknown as { __match: { session: { sim: Record<string, any> } } }).__match.session; // eslint-disable-line @typescript-eslint/no-explicit-any
      sim.state = 'play';
      sim.duel = null;
      Object.assign(sim.players[6], { x: 3, y, fx: 0, fy: 1 });
      Object.assign(sim.players[13], { x: 3, y: y - 1.7 });
      Object.assign(sim.ball, { owner: 6, lastTouch: 6, passTarget: -1, x: 3, y: y + 0.9 });
      sim.foul(13, 6);
    }, y);
  await foul(19);
  await expect.poll(async () => (await view(page))?.state).toBe('freekick');
  await expect(page.locator('.kick-hint')).toContainText('Free kick', { timeout: 20_000 });
  await foul(35);
  await expect.poll(async () => (await view(page))?.state, { timeout: 20_000 }).toBe('penalty');
  await expect(page.locator('.pens-hud')).toContainText('PENALTY');
  await expect(page.locator('.pens-hud .dots')).toHaveCount(0);
});
