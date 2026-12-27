// Draws the app icon, the Android launcher and splash images, and the Google Play feature graphic
// (npm run store-art). Everything comes from the shapes below, so there are no source images to keep.

import { chromium, type Browser } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const RES = 'android/app/src/main/res';
const FONT = `font-family: 'Segoe UI', system-ui, sans-serif`;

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

/** The fireball: the ball flying up and to the right with flames behind it. */
function fireball(r: number): string {
  const flame = (len: number, w: number, fill: string) =>
    `<path fill="${fill}" d="M${-0.8 * r} ${-0.6 * r} C${-1.04 * w * r} ${-0.2 * r} ${-w * r} ${0.2 * r} ${-0.93 * w * r} ${0.5 * r} C${-0.86 * w * r} ${0.8 * r} ${-0.62 * w * r} ${0.95 * r} ${-0.72 * w * r} ${len * 0.72 * r}
      Q${-0.34 * w * r} ${len * 0.6 * r} ${-0.2 * w * r} ${len * r} Q${0.08 * w * r} ${len * 0.66 * r} ${0.34 * w * r} ${len * 0.84 * r}
      Q${0.36 * w * r} ${len * 0.62 * r} ${0.74 * w * r} ${len * 0.6 * r} C${0.7 * w * r} ${0.9 * r} ${0.86 * w * r} ${0.8 * r} ${0.93 * w * r} ${0.5 * r} C${w * r} ${0.2 * r} ${1.04 * w * r} ${-0.2 * r} ${0.8 * r} ${-0.6 * r}Z"/>`;
  return `
    <g transform="rotate(45)">
      ${flame(2.75, 1.2, 'url(#fireOut)')}
      ${flame(2.15, 1.08, 'url(#fireMid)')}
      ${flame(1.7, 0.9, '#fff3b0')}
    </g>
    ${ball(r)}`;
}

const DEFS = `
  <defs>
    <radialGradient id="leather" cx="0.38" cy="0.3" r="0.85"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#cfdcf2"/></radialGradient>
    <radialGradient id="shade" cx="0.38" cy="0.3" r="0.8"><stop offset="0.6" stop-color="#0b1430" stop-opacity="0"/><stop offset="1" stop-color="#0b1430" stop-opacity="0.45"/></radialGradient>
    <linearGradient id="fireOut" x1="0" y1="0" x2="0" y2="1"><stop offset="0.3" stop-color="#ff7a1a"/><stop offset="1" stop-color="#ff2e4d"/></linearGradient>
    <linearGradient id="fireMid" x1="0" y1="0" x2="0" y2="1"><stop offset="0.3" stop-color="#ffe066"/><stop offset="1" stop-color="#ff8c1a"/></linearGradient>
    <radialGradient id="glow"><stop offset="0" stop-color="#ffb347" stop-opacity="0.55"/><stop offset="1" stop-color="#ffb347" stop-opacity="0"/></radialGradient>
    <linearGradient id="grass" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#18b46b"/><stop offset="1" stop-color="#06603f"/></linearGradient>
  </defs>`;

/** Mown grass with the penalty spot's arc, filling a w × h area. */
function grass(w: number, h: number): string {
  const n = 8;
  const band = Math.max(w, h) / n;
  const stripes = Array.from({ length: n }, (_, i) =>
    i % 2 ? `<rect x="${i * band}" y="0" width="${band}" height="${h}" fill="#fff" opacity="0.055"/>` : '',
  );
  return `<rect width="${w}" height="${h}" fill="url(#grass)"/>${stripes.join('')}`;
}

const svg = (w: number, h: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${DEFS}${body}</svg>`;

/** The ball and its flames, centred as a whole in a square of the given size. `k` is the ball's radius against that size. */
const mark = (size: number, k: number) => {
  const r = size * k;
  return `<g transform="translate(${size / 2 + r * 0.62} ${size / 2 - r * 0.62})"><circle r="${r * 2.1}" fill="url(#glow)"/>${fireball(r)}</g>`;
};

const lines = (s: number) =>
  `<g fill="none" stroke="#fff" stroke-opacity="0.38" stroke-width="${s * 0.016}"><circle cx="${s * 0.12}" cy="${s * 0.88}" r="${s * 0.42}"/><path d="M0 ${s * 0.88}H${s}M${s * 0.12} 0V${s}"/></g>`;

const icon = (s: number) => svg(s, s, grass(s, s) + lines(s) + mark(s, 0.205));
// Adaptive icons: only the middle 66 of 108 units is always visible, whatever shape the phone cuts.
const adaptiveFront = (s: number) => svg(s, s, mark(s, 0.135));
const adaptiveBack = (s: number) => svg(s, s, grass(s, s) + lines(s));
const cut = (s: number, radius: number) =>
  svg(
    s,
    s,
    `<clipPath id="cut"><rect x="${s * 0.04}" y="${s * 0.04}" width="${s * 0.92}" height="${s * 0.92}" rx="${s * radius}"/></clipPath><g clip-path="url(#cut)">${grass(s, s)}${lines(s)}${mark(s, 0.19)}</g>`,
  );
const splash = (w: number, h: number) => {
  const s = Math.min(w, h) * 0.5;
  return svg(
    w,
    h,
    `<rect width="${w}" height="${h}" fill="#050914"/><g transform="translate(${(w - s) / 2} ${(h - s) / 2})">${mark(s, 0.2)}</g>`,
  );
};

function feature(): string {
  const [w, h] = [1024, 500];
  const pitch = `<g fill="none" stroke="#fff" stroke-opacity="0.3" stroke-width="5"><path d="M700 -10V510"/><circle cx="700" cy="250" r="150"/><path d="M1034 80H905V420H1034"/></g>`;
  return svg(
    w,
    h,
    `${grass(w, h)}${pitch}
     <linearGradient id="dark" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#050914" stop-opacity="0.92"/><stop offset="0.75" stop-color="#050914" stop-opacity="0"/></linearGradient>
     <rect width="${w}" height="${h}" fill="url(#dark)"/>
     <g transform="translate(775 205)"><circle r="270" fill="url(#glow)"/>${fireball(118)}</g>
     <g style="${FONT}; font-weight: 900; font-style: italic" fill="#fff">
       <text x="70" y="215" font-size="124">SPOT</text><text x="70" y="325" font-size="124">KICK</text>
       <text x="74" y="385" font-size="36" fill="#c6ff00" style="font-weight: 700">7v7 football. Your tactics.</text>
     </g>`,
  );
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
  draw(browser, 'store/google-play/icon-512.png', icon(512), 512, 512),
  draw(browser, 'store/google-play/feature-graphic.png', feature(), 1024, 500),
  draw(browser, `${RES}/drawable/splash.png`, splash(480, 320), 480, 320),
];
for (const [name, k] of Object.entries({ mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 })) {
  const dir = `${RES}/mipmap-${name}`;
  const [legacy, layer] = [48 * k, 108 * k];
  jobs.push(
    draw(browser, `${dir}/ic_launcher.png`, cut(legacy, 0.2), legacy, legacy, true),
    draw(browser, `${dir}/ic_launcher_round.png`, cut(legacy, 0.5), legacy, legacy, true),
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
