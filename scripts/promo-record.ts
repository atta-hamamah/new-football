// Films the game for the Google Play promo video: a real Chrome tab, with the game's own sound, while a
// little autopilot plays with the same keys a player would. Needs Chrome, and `npm run build` first.
//   npx tsx scripts/promo-record.ts <out folder> match=40 tactics=7 penalties=14   (scene=seconds)
// It takes over the screen while it films: tab capture needs a visible window. Writes <scene>.webm and <scene>.json (when things happened, in seconds into the film).

import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { preview } from 'vite';

const [out, ...wanted] = process.argv.slice(2);
if (!out) throw new Error('Say which folder the films go to (not test-results/: Playwright empties it).');
const scenes = (wanted.length ? wanted : ['match=40', 'tactics=7', 'penalties=14']).map((w) => w.split('='));
mkdirSync(out, { recursive: true });

const server = await preview({ preview: { port: 0 }, logLevel: 'silent' });
const url = server.resolvedUrls!.local[0];

const browser = await chromium.launch({
  channel: 'chrome',
  headless: false,
  args: ['--auto-accept-this-tab-capture', '--autoplay-policy=no-user-gesture-required', '--force-device-scale-factor=2'],
  ignoreDefaultArgs: ['--mute-audio'],
});
const context = await browser.newContext({ viewport: null, acceptDownloads: true });

async function record(scene: string, seconds: number): Promise<void> {
  const page = await context.newPage();
  // Full screen: 960x540 at 2x is exactly 1920x1080, with no browser bars.
  const cdp = await context.newCDPSession(page);
  const { windowId } = (await cdp.send('Browser.getWindowForTarget')) as { windowId: number };
  // A window that has only just opened can ignore the request: ask until it is really full screen.
  for (let tries = 0; ((await page.evaluate('innerHeight')) as number) < 480; tries++) {
    if (tries === 10) throw new Error('Chrome would not go full screen.');
    await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
    await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'fullscreen' } });
    await page.waitForTimeout(700);
  }
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(url);
  await page.waitForSelector('#play-cpu');

  // Passed as text: tsx wraps functions in helpers that don't exist in the page.
  await page.evaluate(`(() => {
  const log = (window.__log = []);
  let t0 = 0;
  window.__mark = (what) => log.push({ t: (performance.now() - t0) / 1000, what });
  addEventListener('keydown', async (e) => {
    if (e.key !== 'F9') return;
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 60, width: 1920, height: 1080, cursor: 'never' }, audio: true, preferCurrentTab: true });
    const rec = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp9,opus', videoBitsPerSecond: 24e6 });
    const parts = [];
    rec.ondataavailable = (d) => parts.push(d.data);
    rec.onstart = () => { t0 = performance.now(); window.__recording = true; };
    rec.onstop = () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(parts));
      a.download = 'film.webm';
      a.click();
    };
    window.__stop = () => rec.stop();
    window.__size = stream.getVideoTracks()[0].getSettings();
    window.__audio = stream.getAudioTracks().length;
    rec.start();
  });

  const send = (type, key) => dispatchEvent(new KeyboardEvent(type, { key }));
  const held = new Set();
  const hold = (keys) => {
    for (const k of held) if (!keys.includes(k)) { held.delete(k); send('keyup', k); }
    for (const k of keys) if (!held.has(k)) { held.add(k); send('keydown', k); }
  };
  const tap = (k) => { send('keydown', k); setTimeout(() => send('keyup', k), 60); };
  const steer = (dx, dy) => [...(dy > 0.35 ? ['d'] : dy < -0.35 ? ['a'] : []), ...(dx > 0.35 ? ['s'] : dx < -0.35 ? ['w'] : [])];

  // Attacks to the right (pitch +y); screen down is pitch +x.
  let shooting = 0, side = 'w', lastPass = 0, goals = [0, 0], state = '';
  window.__autopilot = () => setInterval(() => {
    const m = window.__match; const sim = m && m.session && m.session.sim;
    if (!sim) return;
    const now = performance.now();
    if (sim.state !== state) { state = sim.state; window.__mark('state ' + state); }
    if (sim.score && (sim.score[0] !== goals[0] || sim.score[1] !== goals[1])) { goals = [...sim.score]; window.__mark('goal ' + goals.join('-')); }
    const h = sim.humans.get(0); const i = h ? h.controlled : -1;
    if (i < 0) return hold([]);
    if (sim.state === 'kickoff') { hold([]); if (now - lastPass > 500) { lastPass = now; tap('j'); } return; }
    if (sim.state === 'duel') {
      if (sim.duel && sim.duel.team === 1) { hold(['w']); if (now - lastPass > 250) { lastPass = now; tap('j'); } } else if (!shooting) hold([]);
      return;
    }
    if (sim.state !== 'play') { shooting = 0; return hold([]); }
    const me = sim.players[i];
    if (window.__fever) { window.__fever = false; tap('f'); window.__mark('fever'); }
    if (sim.ball.owner !== i) {
      shooting = 0;
      const b = sim.ball, d = Math.hypot(b.x - me.x, b.y - me.y) || 1;
      const ours = sim.ball.owner >= 0 && sim.ball.owner < 7;
      return hold(ours ? ['d'] : [...steer((b.x - me.x) / d, (b.y - me.y) / d), 'k']);
    }
    const toGoal = 38 - me.y;
    if (shooting) {
      if (now - shooting > 720) { shooting = 0; window.__mark('shot'); hold([side]); } else hold([side, 'k']);
      return;
    }
    if (toGoal < 17 && Math.abs(me.x) < 13) { shooting = now; side = me.x > 0 ? 'w' : 's'; return hold([side, 'k']); }
    const foe = Math.min(...sim.players.slice(7).map((p) => (p.y > me.y - 1 ? Math.hypot(p.x - me.x, p.y - me.y) : 99)));
    if (now - lastPass > 1100 && foe < 4.2) {
      lastPass = now;
      hold(['d']);
      tap(Math.random() < 0.45 ? 'i' : 'j');
      return;
    }
    const gx = -me.x, gy = 32 - me.y, l = Math.hypot(gx, gy) || 1;
    hold([...steer(gx / l, gy / l), ...(foe > 5 ? ['Shift'] : [])]);
  }, 50);
})()`);

  const wait = (ms: number) => page.waitForTimeout(ms);
  const film = async () => {
    await page.keyboard.press('F9');
    await page.waitForFunction('window.__recording === true');
    await page.waitForTimeout(2500); // the capture shows a still picture at first
  };

  if (scene === 'match') {
    await page.locator('.chip-btn', { hasText: 'Easy' }).click();
    await film();
    await wait(1800); // the home screen
    await page.click('#play-cpu');
    await page.evaluate('window.__autopilot()');
    // Fever halfway: fill the flame, then the autopilot taps it.
    await wait((seconds * 1000) / 2);
    await page.evaluate(`(() => {
    const sim = window.__match.session.sim;
    if (Array.isArray(sim.fever)) sim.fever[0] = 1; else if (sim.fever && sim.fever.meter) sim.fever.meter[0] = 1;
    setTimeout(() => (window.__fever = true), 900);
  })()`);
    await wait((seconds * 1000) / 2);
  } else if (scene === 'tactics') {
    await page.click('#edit-tactics');
    await film();
    await wait(900);
    for (const id of ['#attack-wings', '#defence-press', '#attack-onetwo']) {
      await page
        .locator(id)
        .first()
        .click({ timeout: 2000 })
        .catch(() => console.warn('no', id));
      await wait((seconds * 1000 - 900) / 3);
    }
  } else {
    await page.locator('.chip-btn', { hasText: 'Easy' }).click();
    await page.click('#play-cpu');
    await page.waitForFunction('!!window.__match?.view');
    await page.evaluate(`Object.assign(window.__match.session.sim, { state: 'play', clock: 0.02 })`);
    await page.waitForFunction(`window.__match.penaltyTurn === 'aim'`, undefined, { timeout: 60_000 });
    await film();
    const end = Date.now() + seconds * 1000;
    const size = (await page.evaluate('({ w: innerWidth, h: innerHeight })')) as { w: number; h: number };
    for (let k = 0; Date.now() < end; k++) {
      const turn = await page.evaluate('window.__match?.penaltyTurn');
      if (turn === 'aim') {
        await wait(500);
        const x = size.w / 2;
        const y = size.h * 0.78;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + (k % 2 ? -1 : 1) * size.w * 0.13, y - size.h * 0.14, { steps: 14 });
        await wait(250);
        await page.evaluate(`window.__mark('penalty')`);
        await page.mouse.up();
        await wait(600);
      } else if (turn === 'save') {
        await wait(900);
        await page.keyboard.press(['q', 'e'][k % 2], { delay: 60 });
        await wait(400);
      } else await wait(80);
    }
  }

  const info = (await page.evaluate(
    '({ log: window.__log, size: window.__size, audio: window.__audio, dpr: devicePixelRatio, w: innerWidth, h: innerHeight })',
  )) as {
    log: { t: number; what: string }[];
  };
  const download = page.waitForEvent('download');
  await page.evaluate('window.__stop()');
  await (await download).saveAs(join(out, `${scene}.webm`));
  writeFileSync(join(out, `${scene}.json`), JSON.stringify(info, null, 1));
  console.log(scene, JSON.stringify({ ...info, log: info.log.map((l) => `${l.t.toFixed(1)} ${l.what}`) }));
  await page.close();
}

try {
  for (const [scene, seconds] of scenes) await record(scene, Number(seconds));
} finally {
  await browser.close();
  await server.close();
}
