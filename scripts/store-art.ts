// Draws the logo, the app icon, the Android and iOS icons and splash images, and the Google Play
// feature graphic (npm run store-art). Everything comes from the shapes below, so there are no
// source images to keep.

import { chromium, type Browser } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const RES = 'android/app/src/main/res';
const IOS = 'ios/App/App/Assets.xcassets';
const HEAVY = `font-family: 'Segoe UI Black', 'Segoe UI', system-ui, sans-serif; font-weight: 900; font-style: italic`;
const NAVY = '#0a1033';

/** A football of radius r around (0, 0): a pentagon in the middle and the seams running off it. */
function ball(r: number): string {
  const at = (d: number, deg: number) => [Math.sin((deg * Math.PI) / 180) * d * r, -Math.cos((deg * Math.PI) / 180) * d * r];
  const poly = (pts: number[][]) => pts.map((p) => p.map((n) => n.toFixed(2)).join(',')).join(' ');
  const five = [0, 72, 144, 216, 288];
  const patches = five.map((a) => poly([at(0.7, a - 13), at(0.7, a + 13), at(1.05, a + 24), at(1.2, a), at(1.05, a - 24)]));
  const seams = five.map((a) => {
    const [x1, y1] = at(0.34, a);
    const [x2, y2] = at(0.72, a);
    return `M${x1} ${y1}L${x2} ${y2}`;
  });
  const between = five.map((a) => {
    const [x1, y1] = at(0.7, a + 13);
    const [x2, y2] = at(0.7, a + 59);
    const [cx, cy] = at(0.62, a + 36);
    return `M${x1} ${y1}Q${cx} ${cy} ${x2} ${y2}`;
  });
  return `
    <clipPath id="ball"><circle r="${r}"/></clipPath>
    <circle r="${r}" fill="url(#leather)"/>
    <g clip-path="url(#ball)">
      <path d="${[...seams, ...between].join('')}" stroke="#0b1430" stroke-width="${r * 0.05}" fill="none" stroke-linecap="round"/>
      ${[poly(five.map((a) => at(0.36, a))), ...patches].map((p) => `<polygon points="${p}" fill="#0b1430" stroke="#0b1430" stroke-width="${r * 0.05}" stroke-linejoin="round"/>`).join('')}
      <circle r="${r}" fill="url(#shade)"/>
    </g>`;
}

/** The ball flying up with flames below it, tilted by `turn` degrees and outlined so it stands out on anything. */
function fireball(r: number, turn: number): string {
  const flame = (len: number, w: number, look: string) =>
    `<path ${look} d="M${-0.8 * r} ${-0.6 * r} C${-1.04 * w * r} ${-0.2 * r} ${-w * r} ${0.2 * r} ${-0.93 * w * r} ${0.5 * r} C${-0.86 * w * r} ${0.8 * r} ${-0.62 * w * r} ${0.95 * r} ${-0.72 * w * r} ${len * 0.72 * r}
      Q${-0.34 * w * r} ${len * 0.6 * r} ${-0.2 * w * r} ${len * r} Q${0.08 * w * r} ${len * 0.66 * r} ${0.34 * w * r} ${len * 0.84 * r}
      Q${0.36 * w * r} ${len * 0.62 * r} ${0.74 * w * r} ${len * 0.6 * r} C${0.7 * w * r} ${0.9 * r} ${0.86 * w * r} ${0.8 * r} ${0.93 * w * r} ${0.5 * r} C${w * r} ${0.2 * r} ${1.04 * w * r} ${-0.2 * r} ${0.8 * r} ${-0.6 * r}Z"/>`;
  return `
    <g transform="rotate(${turn})">
      ${flame(3, 1.26, `fill="${NAVY}" stroke="${NAVY}" stroke-width="${r * 0.2}" stroke-linejoin="round"`)}
      ${flame(3, 1.26, 'fill="url(#fireOut)"')}
      ${flame(2.4, 1.1, 'fill="url(#fireMid)"')}
      ${flame(1.86, 0.92, 'fill="#fff6c4"')}
    </g>
    ${ball(r)}
    <circle r="${r}" fill="none" stroke="${NAVY}" stroke-width="${r * 0.07}"/>`;
}

const down = (id: string, ...stops: [number, string][]) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">${stops.map(([at, c]) => `<stop offset="${at}" stop-color="${c}"/>`).join('')}</linearGradient>`;

const DEFS = `
  <defs>
    <radialGradient id="leather" cx="0.38" cy="0.3" r="0.85"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#cfdcf2"/></radialGradient>
    <radialGradient id="shade" cx="0.38" cy="0.3" r="0.8"><stop offset="0.6" stop-color="#0b1430" stop-opacity="0"/><stop offset="1" stop-color="#0b1430" stop-opacity="0.45"/></radialGradient>
    ${down('fireOut', [0.25, '#ff8a1a'], [1, '#ff1f4b'])}
    ${down('fireMid', [0.25, '#ffe066'], [1, '#ff8c1a'])}
    ${down('gold', [0, '#fffbd1'], [0.28, '#ffe14a'], [0.62, '#ffb01f'], [1, '#ff6a13'])}
    ${down('white', [0.25, '#ffffff'], [0.95, '#bcd6ff'])}
    ${down('side', [0, '#5b7fd6'], [1, '#233a8a'])}
    <radialGradient id="glow"><stop offset="0" stop-color="#fff2b0" stop-opacity="0.75"/><stop offset="1" stop-color="#ffd24a" stop-opacity="0"/></radialGradient>
    <radialGradient id="grass" cx="0.5" cy="0.4" r="0.8"><stop offset="0" stop-color="#27d885"/><stop offset="0.55" stop-color="#0b8a55"/><stop offset="1" stop-color="#04412c"/></radialGradient>
  </defs>`;

const svg = (w: number, h: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${DEFS}${body}</svg>`;

// ---- the logo, drawn in a 1024 × 1024 square ----

const CREST = 'M512 40C620 92 760 110 880 96C900 330 880 640 512 900C144 640 124 330 144 96C264 110 404 92 512 40Z';
const SEVEN = 'M12 6L99 6L94 31Q72 58 63 95L29 95Q37 62 60 35L36 35L33.5 47L5 47Z';

/** The club crest: blue stripes in a gold frame. */
function crest(): string {
  const stripes = [160, 360, 560, 760].map((x) => `<rect x="${x}" width="100" height="1024" fill="#2440d8"/>`).join('');
  return `
    <path d="${CREST}" transform="translate(0 16)" fill="${NAVY}" stroke="${NAVY}" stroke-width="66" stroke-linejoin="round"/>
    <path d="${CREST}" fill="url(#gold)" stroke="url(#gold)" stroke-width="38" stroke-linejoin="round"/>
    <path d="${CREST}" fill="${NAVY}" stroke="${NAVY}" stroke-width="8"/>
    <clipPath id="crest"><path d="${CREST}" transform="translate(20 18) scale(0.96)"/></clipPath>
    <g clip-path="url(#crest)"><rect width="1024" height="1024" fill="#1b2fae"/>${stripes}<circle cx="512" cy="380" r="420" fill="url(#glow)" opacity="0.55"/></g>`;
}

/** The big shirt number, with its thickness going down and to the right. */
function seven(x: number, y: number, k: number): string {
  const at = (step: number) => `transform="translate(${x + step * 2.6} ${y + step * 3}) scale(${k})"`;
  const steps = Array.from({ length: 12 }, (_, i) => 11 - i);
  const solid = (fill: string, line: number) =>
    steps
      .map((i) => `<path d="${SEVEN}" ${at(i)} fill="${fill}" stroke="${fill}" stroke-width="${line}" stroke-linejoin="round"/>`)
      .join('');
  return `
    ${solid(NAVY, 13)}${solid('url(#side)', 3)}
    <path d="${SEVEN}" ${at(0)} fill="url(#white)" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/>`;
}

/** A word of the name, `width` wide and centred on x, with a thick dark edge. */
function word(text: string, x: number, y: number, size: number, width: number, fill: string): string {
  const look = `text-anchor="middle" font-size="${size}" textLength="${width}" lengthAdjust="spacingAndGlyphs" style="${HEAVY}"`;
  const edge = Array.from(
    { length: 9 },
    (_, i) =>
      `<text x="${x + i * 1.4}" y="${y + i * 2.4}" ${look} fill="${NAVY}" stroke="${NAVY}" stroke-width="${size * 0.17}" stroke-linejoin="round">${text}</text>`,
  );
  return `${edge.join('')}<text x="${x}" y="${y}" ${look} fill="url(#${fill})">${text}</text>`;
}

const LOGO = `${crest()}${seven(170, 110, 5.5)}<g transform="translate(775 245)">${fireball(132, 16)}</g>${word('SUPER', 512, 752, 170, 470, 'white')}${word('SEVENS', 505, 945, 240, 870, 'gold')}`;

/** The logo `size` big with its middle at (x, y). */
const logo = (x: number, y: number, size: number) =>
  `<g transform="translate(${x - size / 2} ${y - size * 0.496}) scale(${size / 1024})">${LOGO}</g>`;

/** Grass with light fanning out from behind the logo at (x, y). */
function pitch(w: number, h: number, x: number, y: number): string {
  const [n, far] = [14, w + h];
  const edge = (i: number) => `${x + Math.cos((i * Math.PI) / n) * far} ${y + Math.sin((i * Math.PI) / n) * far}`;
  const rays = Array.from({ length: n }, (_, i) => `<path d="M${x} ${y}L${edge(2 * i)}L${edge(2 * i + 1)}Z" fill="#fff" opacity="0.07"/>`);
  return `<rect width="${w}" height="${h}" fill="url(#grass)"/>${rays.join('')}<circle cx="${x}" cy="${y}" r="${h * 0.46}" fill="url(#glow)" opacity="0.7"/>`;
}

// ---- the pictures ----

const square = (s: number, size: number) => pitch(s, s, s / 2, s * 0.42) + logo(s / 2, s / 2, s * size);
const icon = (s: number) => svg(s, s, square(s, 1));
/** The logo alone, for the home screen. */
const bare = (s: number) => svg(s, s, logo(s / 2, s / 2, s));
// Adaptive icons: only the middle 66 of 108 units is always visible, whatever shape the phone cuts.
const adaptiveFront = (s: number) => svg(s, s, logo(s / 2, s / 2, s * 0.55));
const adaptiveBack = (s: number) => svg(s, s, pitch(s, s, s / 2, s * 0.45));
const cut = (s: number, radius: number, size: number) =>
  svg(
    s,
    s,
    `<clipPath id="cut"><rect x="${s * 0.04}" y="${s * 0.04}" width="${s * 0.92}" height="${s * 0.92}" rx="${s * radius}"/></clipPath><g clip-path="url(#cut)">${square(s, size)}</g>`,
  );
const splash = (w: number, h: number) =>
  svg(w, h, `<rect width="${w}" height="${h}" fill="#050914"/>${logo(w / 2, h / 2, Math.min(w, h) * 0.62)}`);

/** iPhones cut the middle out of one big square, so the logo has to stay small in it. */
const iosSplash = (s: number) => svg(s, s, `<rect width="${s}" height="${s}" fill="#050914"/>${logo(s / 2, s / 2, s * 0.24)}`);

function feature(): string {
  const [w, h] = [1024, 500];
  const lines = `<g fill="none" stroke="#fff" stroke-opacity="0.22" stroke-width="5"><path d="M700 -10V510"/><circle cx="700" cy="250" r="150"/><path d="M1034 80H905V420H1034"/></g>`;
  const says = ['Your team.', 'Your tactics.', 'Your season.'].map(
    (t, i) =>
      `<text x="548" y="${190 + i * 78}" font-size="66" fill="${i === 2 ? '#ffe14a' : '#fff'}" stroke="${NAVY}" stroke-width="14" stroke-linejoin="round" paint-order="stroke">${t}</text>`,
  );
  return svg(w, h, `${pitch(w, h, 280, 220)}${lines}${logo(280, 250, 452)}<g style="${HEAVY}">${says.join('')}</g>`);
}

async function draw(browser: Browser, file: string, source: string, w: number, h: number, transparent = false): Promise<void> {
  mkdirSync(dirname(file), { recursive: true });
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  await page.setContent(`<style>body{margin:0;${transparent ? '' : 'background:#050914'}}svg{display:block}</style>${source}`);
  await page.screenshot({ path: file, omitBackground: transparent });
  await page.close();
}

const browser = await chromium.launch();
const jobs: Promise<void>[] = [
  draw(browser, 'public/icon.png', icon(1024), 1024, 1024),
  draw(browser, 'public/icon-192.png', icon(192), 192, 192),
  draw(browser, 'public/logo.png', bare(720), 720, 720, true),
  draw(browser, 'store/google-play/icon-512.png', icon(512), 512, 512),
  draw(browser, 'store/google-play/feature-graphic.png', feature(), 1024, 500),
  draw(browser, `${IOS}/AppIcon.appiconset/AppIcon-512@2x.png`, icon(1024), 1024, 1024),
  ...['', '-1', '-2'].map((n) => draw(browser, `${IOS}/Splash.imageset/splash-2732x2732${n}.png`, iosSplash(2732), 2732, 2732)),
  draw(browser, `${RES}/drawable/splash.png`, splash(480, 320), 480, 320),
];
for (const [name, k] of Object.entries({ mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 })) {
  const dir = `${RES}/mipmap-${name}`;
  const [legacy, layer] = [48 * k, 108 * k];
  jobs.push(
    draw(browser, `${dir}/ic_launcher.png`, cut(legacy, 0.2, 0.92), legacy, legacy, true),
    draw(browser, `${dir}/ic_launcher_round.png`, cut(legacy, 0.5, 0.76), legacy, legacy, true),
    draw(browser, `${dir}/ic_launcher_foreground.png`, adaptiveFront(layer), layer, layer, true),
    draw(browser, `${dir}/ic_launcher_background.png`, adaptiveBack(layer), layer, layer),
  );
}
const SPLASH: Record<string, [number, number]> = {
  mdpi: [480, 320],
  hdpi: [800, 480],
  xhdpi: [1280, 720],
  xxhdpi: [1600, 960],
  xxxhdpi: [1920, 1280],
};
for (const [name, [w, h]] of Object.entries(SPLASH)) {
  jobs.push(
    draw(browser, `${RES}/drawable-land-${name}/splash.png`, splash(w, h), w, h),
    draw(browser, `${RES}/drawable-port-${name}/splash.png`, splash(h, w), h, w),
  );
}
await Promise.all(jobs);
await browser.close();
console.log(`Drew ${jobs.length} images.`);
