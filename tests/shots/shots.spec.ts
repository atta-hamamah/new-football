// Review screenshots of every main screen on a landscape phone (npm run shots).
// Saved to test-results/shots/ (or $SHOTS_DIR), at 844x390 (or $SHOTS_SIZE: Google Play wants 960x540). The game clock is frozen for each
// in-match picture, so moments like the fireball land exactly.

import { expect, test, type Page } from '@playwright/test';

const OUT = process.env.SHOTS_DIR ?? 'test-results/shots';
const [width, height] = (process.env.SHOTS_SIZE ?? '844x390').split('x').map(Number);
const phone = { viewport: { width, height }, deviceScaleFactor: 2, hasTouch: true, isMobile: true };

interface Hooks {
  __game: { stage: { app: { ticker: { speed: number } } } };
  __match: {
    view: { state: string; duel: { tick: number; ticks: number } | null; players: { human: number; charge: number }[] } | null;
    session: {
      sim: {
        ball: { owner: number };
        players: { x: number; y: number; fx: number; fy: number; protect: number }[];
        humans: Map<number, { controlled: number }>;
        shoot(i: number, col: number, high: boolean, power: number): boolean;
      };
    };
  };
}

async function shot(page: Page, name: string, freeze = false) {
  if (freeze) await page.evaluate(() => ((window as unknown as Hooks).__game.stage.app.ticker.speed = 0));
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  if (freeze) await page.evaluate(() => ((window as unknown as Hooks).__game.stage.app.ticker.speed = 1));
}

const until = (page: Page, fn: () => boolean | undefined, timeout = 30_000) =>
  page.waitForFunction(fn, undefined, { timeout, polling: 30 });

test('home, how to play, and penalties after a draw', async ({ browser }) => {
  const page = await (await browser.newContext(phone)).newPage();
  await page.goto('/');
  await expect(page.locator('#play-cpu')).toBeVisible();
  await page.waitForTimeout(4000); // let the match behind the menu get going
  await shot(page, '01-home');
  await page.click('#how-to');
  await shot(page, '02-how-to');
  await page.click('#back');
  await page.click('#play-cpu');
  await until(page, () => !!(window as unknown as Hooks).__match?.view);
  await page.evaluate(() => {
    const { sim } = (window as unknown as { __match: { session: { sim: { state: string; clock: number } } } }).__match.session;
    sim.state = 'play';
    sim.clock = 0.02;
  });
  const turn = (t: string) =>
    page.waitForFunction((want) => (window as unknown as { __match: { penaltyTurn: string | null } }).__match.penaltyTurn === want, t, {
      timeout: 90_000,
    });
  await turn('aim');
  await page.mouse.move(420, 300);
  await page.mouse.down();
  await page.mouse.move(520, 280, { steps: 6 });
  await shot(page, '03-penalty-aiming');
  await page.mouse.up();
  await turn('save');
  await shot(page, '04-penalty-saving');
});

test('season: the table and the next match', async ({ browser }) => {
  const page = await (await browser.newContext(phone)).newPage();
  await page.goto('/');
  // Four rounds into a season in Division 2, by way of the save file.
  await page.evaluate(() => {
    const m = (a: number, b: number, ga: number, gb: number, pens?: 0 | 1) => ({ a, b, ga, gb, ...(ga === gb ? { pens } : {}) });
    const rounds = [
      [m(0, 1, 3, 1), m(2, 7, 1, 2), m(3, 6, 2, 2, 1), m(4, 5, 3, 1)],
      [m(0, 2, 2, 2, 0), m(3, 1, 2, 0), m(4, 7, 1, 1, 0), m(5, 6, 0, 1)],
      [m(0, 3, 4, 2), m(4, 2, 3, 0), m(5, 1, 2, 1), m(6, 7, 2, 3)],
      [m(0, 4, 1, 2), m(5, 3, 2, 1), m(6, 2, 3, 1), m(7, 1, 2, 0)],
    ];
    const season = { name: 'Blue Stars', number: 2, division: 2, seed: 7, rounds, titles: { 1: 0, 2: 0, 3: 1 } };
    localStorage.setItem('spot-kick:v1', JSON.stringify({ season }));
  });
  await page.reload();
  await page.waitForTimeout(2500);
  await page.click('#season');
  await expect(page.locator('.standings')).toBeVisible();
  await shot(page, '05-season');
});

test('7v7 vs computer: charge, fireball, save', async ({ browser }) => {
  const page = await (await browser.newContext(phone)).newPage();
  await page.goto('/');
  await shot(page, '07-match-menu');
  // The live board needs a moment to show a move.
  await page.click('#edit-tactics');
  await page.click('#attack-wings');
  await page.waitForTimeout(2200);
  await shot(page, '07a-tactics-wings');
  await page.click('#defence-press');
  await page.waitForTimeout(1800);
  await shot(page, '07b-tactics-press');
  await page.click('#defence-press');
  await page.click('#attack-wings');
  await page.click('#resume');
  await page.click('#play-cpu');
  await until(page, () => (window as unknown as Hooks).__match?.view?.state === 'play');
  await page.waitForTimeout(1500);
  await shot(page, '08-match-play', true);

  // My team's attacking shape: I keep the ball in midfield, my teammates find space around me.
  const holdBall = () =>
    page.evaluate(() => {
      const sim = (window as unknown as Hooks).__match.session.sim;
      const i = sim.humans.get(0)!.controlled;
      Object.assign(sim.players[i], { x: 0, y: -2, fx: 0, fy: 1, protect: 8 });
      sim.ball.owner = i;
    });
  await holdBall();
  await page.waitForTimeout(2500);
  await shot(page, '08a-match-shape-balanced', true);
  await page.click('#pause');
  await shot(page, '08b-match-pause');
  await page.click('#tactic-direct');
  await page.click('#resume');
  await holdBall();
  await page.waitForTimeout(2500);
  await shot(page, '08c-match-shape-direct', true);
  await page.keyboard.press('Escape');
  await page.click('#tactic-balanced');
  await page.keyboard.press('Escape');

  // My player on the ball in front of the box, safe from tackles while charging.
  await page.evaluate(() => {
    const sim = (window as unknown as Hooks).__match.session.sim;
    const i = sim.humans.get(0)!.controlled;
    Object.assign(sim.players[i], { x: -4, y: 14, fx: 0, fy: 1, protect: 6 });
    sim.ball.owner = i;
  });
  await page.keyboard.down('k');
  await until(page, () => ((window as unknown as Hooks).__match.view?.players.find((p) => p.human === 0)?.charge ?? -1) >= 0.5);
  await shot(page, '09-match-charging', true);
  await until(page, () => ((window as unknown as Hooks).__match.view?.players.find((p) => p.human === 0)?.charge ?? -1) >= 1);
  await shot(page, '10-match-full-charge', true);
  await page.keyboard.down('w'); // aim: top post
  await page.waitForTimeout(80);
  // Shots are quick (a fireball is ~0.3 s): slow the clock so the mid-flight moment can't be skipped.
  await page.evaluate(() => ((window as unknown as Hooks).__game.stage.app.ticker.speed = 0.25));
  await page.keyboard.up('k');
  await until(page, () => {
    const v = (window as unknown as Hooks).__match.view;
    return v?.state === 'duel' && !!v.duel && v.duel.tick >= v.duel.ticks * 0.45;
  });
  await shot(page, '11-match-fireball', true);
  await page.keyboard.up('w');
  await until(page, () => (window as unknown as Hooks).__match.view?.state === 'play');
  await page.waitForTimeout(800);

  // The computer shoots at my goal: the dive prompt.
  await page.evaluate(() => {
    const sim = (window as unknown as Hooks).__match.session.sim;
    const striker = 11;
    // Nobody of mine in the way of the shot.
    for (let i = 1; i < 7; i++) Object.assign(sim.players[i], { x: -16, y: i * 3 });
    Object.assign(sim.players[striker], { x: 3, y: -15, fx: 0, fy: -1 });
    sim.ball.owner = striker;
    sim.shoot(striker, 1, false, 0.75);
  });
  await expect(page.locator('.dive-hint')).toBeVisible();
  await page.waitForTimeout(150);
  await shot(page, '12-match-defending', true);
});

test('Wi-Fi lobby and match', async ({ browser }) => {
  const hostPage = await (await browser.newContext(phone)).newPage();
  const joinPage = await (await browser.newContext(phone)).newPage();
  await hostPage.goto('/');
  await hostPage.click('#host-wifi');
  await hostPage.fill('#name', 'Alex');
  await hostPage.click('#name-ok');
  await joinPage.goto('/');
  await joinPage.click('#join-wifi');
  await joinPage.fill('#name', 'Sam');
  await joinPage.click('#name-ok');
  await expect(joinPage.locator('.game', { hasText: 'Alex' })).toBeVisible();
  await shot(joinPage, '13-wifi-games');
  await joinPage.locator('.game', { hasText: 'Alex' }).click();
  await expect(hostPage.locator('.lobby-player')).toHaveCount(2);
  await shot(hostPage, '14-wifi-lobby-host');
  await shot(joinPage, '15-wifi-lobby-joiner');
  await hostPage.click('#start-match');
  // The host's team kicks off: tap PASS until play starts.
  await expect
    .poll(
      async () => {
        await hostPage.keyboard.press('j', { delay: 120 });
        return joinPage.evaluate(() => (window as unknown as Hooks).__match?.view?.state);
      },
      { timeout: 90_000 },
    )
    .toBe('play');
  await joinPage.waitForTimeout(1500);
  await shot(joinPage, '16-wifi-match-joiner');
});
