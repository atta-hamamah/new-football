// Films the game for the Google Play promo video: a real Chrome tab, with the game's own sound, while a
// little autopilot plays with the same keys a player would. Needs Chrome, and `npm run build` first.
//   npx tsx scripts/promo-record.ts <out folder> curve=4 tactics=6   (scene=seconds, or how many tries)
// It takes over the screen while it films: tab capture needs a visible window. Writes <scene>.webm and
// <scene>.json (when things happened, in seconds into the film). `phones` also needs `npm run lan-dev`.

import { chromium, type Frame, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { preview } from 'vite';
import { newSeason, record as playRound, type Season } from '../src/season/season';

const SCENES: Record<string, number> = {
  through: 4,
  curve: 4,
  tackle: 4,
  fever: 3,
  tactics: 6,
  season: 7,
  champions: 8,
  penalties: 24,
  phones: 12,
};

const [out, ...wanted] = process.argv.slice(2);
if (!out) throw new Error('Say which folder the films go to (not test-results/: Playwright empties it).');
const scenes = (wanted.length ? wanted : Object.keys(SCENES)).map((w) => w.split('='));
mkdirSync(out, { recursive: true });

const server = await preview({ preview: { port: 0, host: '127.0.0.1' }, logLevel: 'silent' });
const url = server.resolvedUrls!.local[0];

const browser = await chromium.launch({
  channel: 'chrome',
  headless: false,
  args: ['--kiosk', '--auto-accept-this-tab-capture', '--autoplay-policy=no-user-gesture-required', '--force-device-scale-factor=2'],
  ignoreDefaultArgs: ['--mute-audio', '--enable-automation'],
});
const context = await browser.newContext({ viewport: null, acceptDownloads: true });

// Everything that runs in the page is passed as text: tsx wraps functions in helpers that don't exist there.

/** F9 starts filming this tab. */
const CAMERA = `(() => {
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
})()`;

/** Plays for the human in slot \`__slot\` while \`__on\`, and writes down what happens. It only looks at the picture, so it works on a joined phone too. */
const PILOT = `(() => {
  window.__mark ??= () => {};
  const send = (type, key) => dispatchEvent(new KeyboardEvent(type, { key }));
  const held = new Set();
  const hold = (keys) => {
    for (const k of held) if (!keys.includes(k)) { held.delete(k); send('keyup', k); }
    for (const k of keys) if (!held.has(k)) { held.add(k); send('keydown', k); }
  };
  const tap = (k) => { send('keydown', k); setTimeout(() => send('keyup', k), 70); };
  window.__tap = tap; window.__hold = hold;
  window.__on = false; window.__slot = 0;
  let shooting = 0, side = 'w', last = 0, goals = [0, 0], state = '', kick = '', slid = 0;
  setInterval(() => {
    const v = window.__match && window.__match.view;
    if (!v) return;
    const now = performance.now();
    if (v.state !== state) { state = v.state; window.__mark('state ' + state); }
    if (v.score[0] !== goals[0] || v.score[1] !== goals[1]) { goals = [...v.score]; window.__mark('goal ' + goals.join('-')); }
    if (v.shootout) {
      const s = v.shootout, k = s.kick + ' ' + s.phase + ' team' + s.team + ' ' + (s.outcome ?? '');
      if (k !== kick) { kick = k; window.__mark('pen ' + k); }
      return;
    }
    if (!window.__on) return;
    const i = v.players.findIndex((p) => p.human === window.__slot);
    if (i < 0) return hold([]);
    const me = v.players[i], f = me.team === 0 ? 1 : -1;
    // Screen right is their goal, screen down is pitch +x (the other way round for red).
    const steer = (dx, dy) => {
      const l = Math.hypot(dx, dy) || 1, r = (dy / l) * f, d = (dx / l) * f;
      return [...(r > 0.35 ? ['d'] : r < -0.35 ? ['a'] : []), ...(d > 0.35 ? ['s'] : d < -0.35 ? ['w'] : [])];
    };
    if (v.state === 'kickoff') { hold([]); if (now - last > 500) { last = now; tap('j'); } return; }
    if (v.state === 'duel') {
      if (v.duel && v.duel.team !== me.team) { hold(['w']); if (now - last > 250) { last = now; tap('j'); } } else if (!shooting) hold([]);
      return;
    }
    if (v.state !== 'play') { shooting = 0; return hold([]); }
    if (window.__fever) { window.__fever = false; tap('f'); window.__mark('fever'); }
    if (v.ball.owner !== i) {
      shooting = 0;
      const o = v.ball.owner, dx = v.ball.x - me.x, dy = v.ball.y - me.y;
      if (o >= 0 && v.players[o].team === me.team) return hold(['d']);
      if (window.__slides && o >= 0 && Math.hypot(dx, dy) < 2.6 && now - slid > 2500) { slid = now; tap('l'); window.__mark('slide'); }
      return hold([...steer(dx, dy), 'j', 'Shift']);
    }
    const toGoal = 41 - me.y * f;
    if (shooting) {
      if (now - shooting > 960) { shooting = 0; window.__mark('shot'); hold([side]); } else hold([side, 'k']);
      return;
    }
    if (toGoal < 18 && Math.abs(me.x) < 13) { shooting = now; side = me.x * f > 0 ? 'w' : 's'; return hold([side, 'k']); }
    const foes = v.players.filter((p) => p.team !== me.team);
    const foe = Math.min(...foes.map((p) => (p.y * f > me.y * f - 1 ? Math.hypot(p.x - me.x, p.y - me.y) : 99)));
    if (now - last > 1100 && foe < 4.5) {
      last = now;
      const ahead = v.players.some((p, k) => k !== i && p.team === me.team && p.role !== 0 && (p.y - me.y) * f > 4);
      const how = ahead && Math.random() < 0.6 ? 'i' : 'j';
      hold(['d']); tap(how); window.__mark(how === 'i' ? 'through' : 'pass');
      return;
    }
    hold([...steer(-me.x, 34 * f - me.y), ...(foe > 5 ? ['Shift'] : [])]);
  }, 40);

  // Brings the game's camera closer: the film is watched small.
  window.__closer = (k) => {
    const c = window.__match.scene, step = c.update.bind(c);
    let zoom = c.zoom, moved = true;
    c.update = (...a) => { moved = false; return step(...a); };
    Object.defineProperty(c, 'zoom', { get: () => (moved ? zoom * k : zoom), set: (z) => { zoom = z; moved = true; } });
  };

  // Sets up a moment: everybody where it says, the ball at the feet of \`owner\`.
  window.__put = (spots, owner, guard) => {
    const s = window.__match.session.sim;
    hold([]); shooting = 0; last = performance.now();
    s.state = 'play'; s.duel = null; s.passTo = null; s.flight = null;
    for (const [i, x, y, fy] of spots) Object.assign(s.players[i], { x, y, vx: 0, vy: 0, fx: 0, fy: fy ?? (i < 7 ? 1 : -1), protect: 0, stun: 0 });
    const p = s.players[owner];
    p.protect = guard;
    Object.assign(s.ball, { owner, lastTouch: owner, passTarget: -1, x: p.x, y: p.y + p.fy * 0.9, z: 0, vz: 0, vx: 0, vy: 0, flying: false });
    s.assignControl(true);
  };
})()`;

/** A season under way: your results so far, the rest of the league plays itself. */
function season(division: 1 | 2 | 3, number: number, seed: number, results: [number, number][]): Season {
  const s = { ...newSeason('Blue Stars', seed), division, number };
  for (const [mine, theirs] of results) playRound(s, mine, theirs, true);
  return s;
}

async function record(scene: string, amount: number): Promise<void> {
  const page = await context.newPage();
  // Full screen: 960x540 at 2x is exactly 1920x1080, with no browser bars.
  const cdp = await context.newCDPSession(page);
  const { windowId } = (await cdp.send('Browser.getWindowForTarget')) as { windowId: number };
  // A window that has only just opened can ignore the request: ask until it is really full screen.
  for (let tries = 0; ((await page.evaluate('innerHeight')) as number) < 540; tries++) {
    if (tries === 10) throw new Error('Chrome would not go full screen.');
    await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
    await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'fullscreen' } });
    await page.waitForTimeout(700);
  }
  page.on('pageerror', (e) => console.error('page error:', e.message));

  const wait = (ms: number) => page.waitForTimeout(ms);
  const film = async () => {
    await page.keyboard.press('F9');
    await page.waitForFunction('window.__recording === true');
    await page.waitForTimeout(2500); // the capture shows a still picture at first
  };
  const mark = (what: string) => page.evaluate(`window.__mark(${JSON.stringify(what)})`);
  /** Opens the game with this season saved, or none. */
  const open = async (s: Season | null) => {
    await page.goto(url);
    await page.evaluate((v) => localStorage.setItem('spot-kick:v1', JSON.stringify(v ? { season: v } : {})), s as unknown);
    await page.reload();
    await page.waitForSelector('#play-cpu');
    await page.evaluate(CAMERA);
    await page.evaluate(PILOT);
  };
  /** Into a match of the lowest division, a few seconds in. `played` picks the opponent. */
  const kickOff = async (played: number) => {
    await open(season(3, 1, 7, Array<[number, number]>(played).fill([2, 1])));
    await page.click('#season');
    await page.click('#play-season');
    await page.waitForFunction(`window.__match?.view?.state === 'kickoff'`);
    await page.evaluate('window.__closer(1.38)');
    await wait(900);
    await page.evaluate(`window.__tap('j')`);
    await wait(6500); // what they play is up on the screen for a while
  };
  /** Presses a button and draws a curve from it: to (dx, dy), bowing \`side\` pixels out. */
  const draw = async (btn: string, dx: number, dy: number, side: number, holdFor: number) => {
    const r = (await page.locator(`.act.${btn}`).boundingBox())!;
    const [x0, y0] = [r.x + r.width / 2, r.y + r.height / 2];
    const l = Math.hypot(dx, dy);
    await page.mouse.move(x0, y0);
    await page.mouse.down();
    for (let i = 1; i <= 16; i++) {
      const k = i / 16;
      const o = side * 4 * k * (1 - k);
      await page.mouse.move(x0 + dx * k - (dy / l) * o, y0 + dy * k + (dx / l) * o);
      await wait(16);
    }
    await wait(holdFor);
    await page.mouse.up();
  };

  if (scene === 'through') {
    await kickOff(0);
    await film();
    for (let k = 0; k < amount; k++) {
      const f = k % 2 ? -1 : 1;
      const x = [6, 6, 3, 9][k % 4];
      await mark(`try ${k}`);
      await page.evaluate(`window.__on = false; window.__put([[2, -12 * ${f}, -12], [3, 5 * ${f}, -13], [4, -2 * ${f}, -3], [5, ${x * f}, 7], [6, -12 * ${f}, 7],
        [8, ${(x + 7) * f}, 12], [9, ${(x - 8) * f}, 12], [10, -13 * ${f}, 11], [11, -7 * ${f}, 1], [12, ${(x + 6) * f}, 2], [13, -4 * ${f}, -9]], 4, 1.6); window.__hold(['d'])`);
      await wait(700);
      await page.evaluate(`window.__mark('through'); window.__tap('i')`);
      await wait(300);
      await page.evaluate('window.__on = true');
      await wait(6000);
    }
  } else if (scene === 'fever') {
    await kickOff(3);
    await film();
    for (let k = 0; k < amount; k++) {
      const f = k % 2 ? -1 : 1;
      await mark(`try ${k}`);
      await page.evaluate(`window.__on = false; window.__match.session.sim.fever.meter[0] = 1;
        window.__put([[2, -12 * ${f}, -8], [3, 8 * ${f}, -9], [4, 9 * ${f}, 2], [5, 12 * ${f}, 12], [6, -4 * ${f}, 6],
        [8, 4 * ${f}, 24], [9, -13 * ${f}, 21], [10, 8 * ${f}, 11], [11, -12 * ${f}, 8], [12, 2 * ${f}, 0], [13, -7 * ${f}, -1]], 6, 2.5); window.__hold(['d', 'Shift'])`);
      await wait(500);
      await page.evaluate(`window.__mark('fever'); window.__tap('f')`);
      await wait(350);
      await page.evaluate('window.__on = true');
      await wait(5600);
    }
  } else if (scene === 'curve') {
    await kickOff(1);
    await film();
    for (let k = 0; k < amount; k++) {
      const f = k % 2 ? -1 : 1;
      const x = [5, 7, 9, 3][(k >> 1) % 4];
      await mark(`try ${k}`);
      await page.evaluate(`window.__put([[2, -12 * ${f}, 2], [3, 14 * ${f}, 12], [4, -3 * ${f}, 10], [5, -9 * ${f}, 24], [6, ${x * f}, 21],
        [8, ${x * f + 4 * f}, 25], [9, ${x * f * 0.72}, 29], [10, -7 * ${f}, 27], [11, -2 * ${f}, 21], [12, 9 * ${f}, 16], [13, -8 * ${f}, 14]], 6, 3); window.__hold(['d'])`);
      await wait(200);
      // Out round the defender and back in at the far or the near post.
      await draw('shoot', 84, (k >> 1) % 2 ? 10 * f : -14 * f, 26 * f * ((k >> 2) % 2 ? -1 : 1), 640);
      await mark('curve');
      await page.evaluate('window.__hold([])');
      await wait(4200);
    }
  } else if (scene === 'tackle') {
    await kickOff(2);
    await film();
    for (let k = 0; k < amount; k++) {
      const f = k % 2 ? -1 : 1;
      await mark(`try ${k}`);
      await page.evaluate(`window.__on = false; window.__put([[2, -10 * ${f}, -20], [3, 6 * ${f}, -19], [4, -5 * ${f}, -9], [5, 9 * ${f}, 4], [6, -8 * ${f}, 8],
        [8, 8 * ${f}, 14], [9, -9 * ${f}, 12], [10, 0, 6], [11, 10 * ${f}, -4], [12, 1 * ${f}, -1, -1], [13, -12 * ${f}, -6]], 12, 0)`);
      await wait(250);
      await page.waitForFunction(
        `(() => { const v = window.__match.view, i = v.players.findIndex((p) => p.human === 0), p = v.players[i], b = v.ball;
          const d = Math.hypot(b.x - p.x, b.y - p.y);
          window.__hold([...(b.y > p.y + 0.4 ? ['d'] : b.y < p.y - 0.4 ? ['a'] : []), ...(b.x > p.x + 0.4 ? ['s'] : b.x < p.x - 0.4 ? ['w'] : []), 'j', 'Shift']);
          return d < 2.7; })()`,
        undefined,
        { polling: 30, timeout: 6000 },
      );
      await page.evaluate(`window.__mark('slide'); window.__tap('l')`);
      await wait(450);
      await page.evaluate('window.__on = true');
      await wait(3800);
    }
  } else if (scene === 'tactics') {
    await open(null);
    await page.click('#edit-tactics');
    await film();
    for (const id of ['#attack-wings', '#defence-press', '#attack-onetwo']) {
      await mark(id);
      await page.locator(id).first().click({ timeout: 2000 });
      await wait((amount * 1000) / 3);
    }
  } else if (scene === 'season') {
    // Third of the way up Division 2, then straight into the next match.
    await open(
      season(2, 2, 11, [
        [3, 1],
        [2, 2],
        [4, 2],
        [2, 0],
      ]),
    );
    await wait(1500);
    await film();
    await mark('home');
    await wait(1500);
    await page.click('#season');
    await mark('table');
    await wait(3200);
    await page.click('#play-season');
    await mark('play');
    await page.waitForFunction(`window.__match?.view`);
    await page.evaluate('window.__closer(1.38); window.__on = true');
    await wait((amount - 5) * 1000);
  } else if (scene === 'champions') {
    const s = season(1, 6, 5, [
      [2, 1],
      [3, 0],
      [2, 2],
      [3, 2],
      [4, 1],
      [2, 1],
    ]);
    s.titles = { 1: 0, 2: 1, 3: 1 };
    await open(s);
    await page.click('#season');
    await page.click('#play-season');
    await page.waitForFunction(`window.__match?.view?.state === 'kickoff'`);
    await film();
    await page.evaluate(`Object.assign(window.__match.session.sim, { state: 'play', clock: 0.6, score: [3, 1] })`);
    await page.waitForSelector('#leave');
    await mark('full time');
    await wait(1800);
    await page.click('#leave');
    await mark('champions');
    await wait((amount - 2) * 1000);
  } else if (scene === 'penalties') {
    await kickOff(4);
    await page.evaluate(`Object.assign(window.__match.session.sim, { state: 'play', clock: 0.02 })`);
    await page.waitForFunction(`window.__match.penaltyTurn === 'aim'`, undefined, { timeout: 60_000 });
    await film();
    const end = Date.now() + amount * 1000;
    const size = (await page.evaluate('({ w: innerWidth, h: innerHeight })')) as { w: number; h: number };
    for (let k = 0; Date.now() < end; k++) {
      const turn = await page.evaluate('window.__match?.penaltyTurn');
      if (turn === 'aim') {
        await wait(450);
        const x = size.w / 2;
        const y = size.h * 0.78;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + (k % 2 ? -1 : 1) * size.w * 0.098, y - size.h * 0.06, { steps: 14 });
        await wait(250);
        await mark('penalty');
        await page.mouse.up();
        await wait(600);
      } else if (turn === 'save') {
        // He reads it well: this is the trailer.
        await page.waitForFunction(`window.__match.session.sim.shootout?.phase !== 'aim'`);
        const shot = (await page.evaluate(
          `(() => { const s = window.__match.session.sim.shootout?.shot; return s ? (s.target ?? s.aim ?? s) : null; })()`,
        )) as { x: number; y: number } | null;
        await wait(500);
        if (shot)
          await page.keyboard.press((shot.y > 1.22 ? ['q', 'w', 'e'] : ['a', 's', 'd'])[shot.x < -1.2 ? 0 : shot.x > 1.2 ? 2 : 1], {
            delay: 60,
          });
        await wait(700);
      } else await wait(60);
    }
  } else if (scene === 'phones') {
    // Two phones on one table: blue hosts, red joins, and both show the same match. Two addresses, so that
    // each has a save file of its own.
    const phone = (id: string, at: string, style: string) =>
      `<div style="position:absolute;${style};width:844px;height:390px;transform-origin:0 0;border:14px solid #10131f;border-radius:58px;overflow:hidden;box-shadow:0 0 0 3px #4a5170,0 40px 90px #000c"><iframe id="${id}" src="${at}" allow="autoplay" style="width:844px;height:390px;border:0;display:block"></iframe></div>`;
    await context.route('**/two-phones', (r) =>
      r.fulfill({
        contentType: 'text/html',
        body: `<body style="margin:0;height:100vh;overflow:hidden;background:radial-gradient(circle at 50% 40%,#14a566,#04412c)">${phone('blue', url, 'left:26px;top:22px;transform:scale(.66)')}${phone('red', url.replace('127.0.0.1', 'localhost'), 'left:352px;top:254px;transform:scale(.66)')}</body>`,
      }),
    );
    await page.goto(`${url}two-phones`);
    await page.evaluate(CAMERA);
    const frame = async (id: string): Promise<Frame> => (await (await page.waitForSelector(`#${id}`)).contentFrame())!;
    const [blue, red] = [await frame('blue'), await frame('red')];
    const join = async (f: Frame, name: string, button: string) => {
      await f.waitForSelector('#play-cpu');
      await f.click(button);
      await f.fill('#name', name);
      await f.click('#name-ok');
    };
    await Promise.all([blue.waitForSelector('#play-cpu'), red.waitForSelector('#play-cpu')]);
    await join(blue, 'Alex', '#host-wifi');
    await join(red, 'Sam', '#join-wifi');
    await red.locator('.game', { hasText: 'Alex' }).click();
    await blue.locator('.lobby-player', { hasText: 'Sam' }).waitFor();
    await film();
    await mark('lobby');
    await wait(1200);
    await blue.click('#start-match');
    await mark('start');
    for (const [f, slot] of [
      [blue, 0],
      [red, 1],
    ] as const) {
      await f.evaluate(PILOT);
      await f.waitForFunction('window.__match?.view');
      await f.evaluate(`window.__closer(1.3); window.__slot = ${slot}; window.__on = true`);
    }
    await wait((amount - 1) * 1000);
  } else throw new Error(`No scene called ${scene}.`);

  const info = (await page.evaluate(
    '({ log: window.__log, size: window.__size, audio: window.__audio, dpr: devicePixelRatio, w: innerWidth, h: innerHeight })',
  )) as {
    log: { t: number; what: string }[];
  };
  const download = (page as Page).waitForEvent('download');
  await page.evaluate('window.__stop()');
  await (await download).saveAs(join(out, `${scene}.webm`));
  writeFileSync(join(out, `${scene}.json`), JSON.stringify(info, null, 1));
  console.log(scene, JSON.stringify({ ...info, log: info.log.map((l) => `${l.t.toFixed(1)} ${l.what}`) }));
  await page.close();
}

try {
  for (const [scene, amount] of scenes) {
    try {
      await record(scene, Number(amount ?? SCENES[scene]));
    } catch (e) {
      console.error(scene, 'failed:', (e as Error).message.split('\n')[0]);
    }
  }
} finally {
  await browser.close();
  await server.close();
}
