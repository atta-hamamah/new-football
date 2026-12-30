// Cuts the films from promo-record.ts into the Google Play promo video: a logo opening, clips cut to the beat with
// captions, an end card, and the game's own sound over music that is made up here, note by note.
//   npx tsx scripts/promo-cut.ts <folder> <cuts.json> <out.webm> [megabits per second]
// cuts.json: [{ "clip": "match", "from": 21.5, "beats": 8, "caption": "Every shot is a *duel*" }, …], see Cut below.
// The films are too heavy to play live, so it reads them at a third of the speed and encodes every frame
// at the moment it belongs to: a minute or two of work for a 30 second video.

import { chromium } from '@playwright/test';
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

const [dir, cutsFile, out, mbps = '2.2'] = process.argv.slice(2);
/** Beats a minute: everything is cut to it. */
const BPM = 128;
/** Beats the logo opens and closes with. */
const OPEN = 4;
const CLOSE = 8;
interface Cut {
  clip: string;
  /** Seconds into the film, and how many beats of the video it fills. */
  from: number;
  beats: number;
  /** 0.5 = half speed. */
  speed?: number;
  /** Words in *stars* are gold. */
  caption?: string;
  /** How far in it starts and ends (1 = the whole picture), and the point it closes in on (0..1). */
  zoom?: [number, number];
  at?: [number, number];
  /** A new chapter: gold and blue sweep across the picture first. */
  wipe?: boolean;
  /** How loud the game is (1 = as filmed). */
  sound?: number;
}
const cuts = JSON.parse(readFileSync(cutsFile, 'utf8')) as Cut[];
const clips = [...new Set(cuts.map((c) => c.clip))];

const server = createServer((req, res) => {
  const name = (req.url ?? '/').slice(1);
  const file = name === 'logo.png' ? 'public/logo.png' : clips.includes(name) ? join(dir, `${name}.webm`) : null;
  if (!file) {
    res.setHeader('content-type', 'text/html');
    res.end('<body style="margin:0;background:#000"></body>');
    return;
  }
  res.writeHead(200, { 'content-type': file.endsWith('png') ? 'image/png' : 'video/webm', 'content-length': statSync(file).size });
  createReadStream(file).pipe(res);
}).listen(0);

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--use-angle=d3d11'],
});
try {
  const page = await (await browser.newContext({ acceptDownloads: true })).newPage();
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`http://localhost:${(server.address() as AddressInfo).port}/`);
  const download = page.waitForEvent('download', { timeout: 400_000 });
  // Passed as text: tsx wraps functions in helpers that don't exist in the page.
  const report = await page.evaluate(`(async () => {
    const cuts = ${JSON.stringify(cuts)}, BEAT = 60 / ${BPM}, OPEN = ${OPEN} * BEAT, CLOSE = ${CLOSE} * BEAT;
    const SLOW = 0.34, W = 1920, H = 1080, RATE = 48000, NAVY = '#0a1033';
    const srcs = {}, sound = {};
    const offline = new OfflineAudioContext(2, 1, RATE);
    for (const c of ${JSON.stringify(clips)}) {
      const blob = await (await fetch('/' + c)).blob();
      srcs[c] = URL.createObjectURL(blob);
      sound[c] = await offline.decodeAudioData(await blob.arrayBuffer());
    }
    const logo = new Image(); logo.src = '/logo.png'; await logo.decode();
    const canvas = new OffscreenCanvas(W, H), g = canvas.getContext('2d');
    g.imageSmoothingQuality = 'high';
    const unit = (x) => Math.min(1, Math.max(0, x));
    const ease = (x) => 1 - Math.pow(1 - unit(x), 3);
    /** Lands a little too far and comes back. */
    const slam = (x) => { const k = unit(x) - 1; return 1 + 2.7 * k * k * k + 1.7 * k * k; };
    const down = (y0, y1, ...stops) => { const d = g.createLinearGradient(0, y0, 0, y1); stops.forEach(([at, c]) => d.addColorStop(at, c)); return d; };
    const GOLD = [[0, '#ffe96b'], [0.55, '#ffc02e'], [1, '#ff8a1a']], ICE = [[0.2, '#ffffff'], [1, '#c3daff']];
    const FONT = 'italic 900 SIZEpx "Segoe UI Black", "Segoe UI", sans-serif';

    /** Words with a thick dark edge, like the logo. *Stars* turn gold. Returns the width. */
    const words = (text, x, y, size, centred) => {
      g.font = FONT.replace('SIZE', size); g.lineJoin = 'round'; g.textBaseline = 'alphabetic';
      const parts = text.split('*').map((t, i) => ({ t, gold: i % 2 === 1, w: g.measureText(t).width }));
      const width = parts.reduce((n, p) => n + p.w, 0);
      let at = centred ? x - width / 2 : x;
      const each = (draw) => { let p0 = at; for (const p of parts) { draw(p, p0); p0 += p.w; } };
      g.strokeStyle = g.fillStyle = NAVY; g.lineWidth = size * 0.24;
      each((p, px) => { for (let d = 0; d < 4; d++) g.strokeText(p.t, px + d * 1.2, y + d * size * 0.022); });
      each((p, px) => { g.fillStyle = down(y - size * 0.75, y, ...(p.gold ? GOLD : ICE)); g.fillText(p.t, px, y); });
      return width;
    };
    const caption = (text, t, len) => {
      const a = slam(t / 0.3), z = ease((t - len + 0.16) / 0.16);
      g.save(); g.globalAlpha = unit(t / 0.1) * (1 - z);
      g.translate(96 - (1 - a) * 260, H - 92); g.scale(1 + (1 - ease(t / 0.3)) * 0.25, 1);
      words(text, 0, 0, 96, false); g.restore();
    };
    /** Gold and blue bands crossing the picture: \`k\` 0..1 covers it, 1..2 uncovers it again. */
    const sweep = (k) => {
      if (k <= 0 || k >= 2) return;
      const band = (x0, x1, fill) => { g.fillStyle = fill; g.beginPath(); g.moveTo(x0 + 260, -5); g.lineTo(x1 + 260, -5); g.lineTo(x1 - 260, H + 5); g.lineTo(x0 - 260, H + 5); g.fill(); };
      const x = (n) => -340 + n * (W + 680);
      const lead = k <= 1 ? k : 1, tail = k <= 1 ? 0 : k - 1;
      band(x(tail), x(lead), '#ffb92b'); band(x(Math.min(1, tail + 0.05)), x(Math.max(0, lead - 0.05)), '#2440d8'); band(x(Math.min(1, tail + 0.13)), x(Math.max(0, lead - 0.13)), NAVY);
    };
    /** The logo on grass with turning rays, \`t\` seconds after it lands. */
    const card = (t, lines) => {
      const shake = t < 0.35 ? (1 - t / 0.35) * 16 : 0;
      const cx = W / 2 + Math.sin(t * 90) * shake, cy = (lines ? 430 : 540) + Math.cos(t * 77) * shake;
      const d = g.createRadialGradient(cx, cy, 60, cx, cy, 1150);
      d.addColorStop(0, '#27d885'); d.addColorStop(0.5, '#0b8a55'); d.addColorStop(1, '#04412c');
      g.fillStyle = d; g.fillRect(0, 0, W, H);
      g.fillStyle = 'rgba(255, 255, 255, 0.075)';
      for (let i = 0; i < 14; i++) { const a = (i * Math.PI) / 7 + t * 0.12; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a) * 2400, cy + Math.sin(a) * 2400); g.lineTo(cx + Math.cos(a + Math.PI / 14) * 2400, cy + Math.sin(a + Math.PI / 14) * 2400); g.fill(); }
      const size = (lines ? 780 : 960) * (1 + (1 - ease(t / 0.22)) * 1.3) * (1 + 0.012 * t);
      g.globalAlpha = unit(t / 0.08); g.drawImage(logo, cx - size / 2, cy - size / 2, size, size); g.globalAlpha = 1;
      if (t > 0.1 && t < 0.4) { g.strokeStyle = 'rgba(255, 246, 196, ' + (0.4 - t) * 2.2 + ')'; g.lineWidth = 26; g.beginPath(); g.arc(cx, cy, 380 + (t - 0.1) * 2600, 0, 7); g.stroke(); }
      lines?.forEach((l, i) => {
        const s = t - (2 + i) * BEAT * 0.5; if (s <= 0) return;
        g.save(); g.globalAlpha = unit(s / 0.08); g.translate(W / 2 + (i - 1) * 545, 965); const k = 1 + (1 - ease(s / 0.2)) * 0.6; g.scale(k, k);
        words(l, 0, 0, 72, true); g.restore();
      });
    };

    // ---- pictures
    const blocks = [];
    const keep = (track) => (chunk) => {
      const data = new Uint8Array(chunk.byteLength); chunk.copyTo(data);
      blocks.push({ track, ms: Math.max(0, Math.round(chunk.timestamp / 1000)), key: chunk.type === 'key', data });
    };
    let failed = null;
    const video = new VideoEncoder({ output: keep(1), error: (e) => (failed = e) });
    video.configure({ codec: 'vp09.00.40.08', width: W, height: H, bitrate: ${Number(mbps) * 1e6}, framerate: 30, latencyMode: 'quality' });
    let frames = 0, last = -1, lastKey = -9;
    const emit = async (t) => {
      const key = t - lastKey >= 2; if (key) lastKey = t;
      const frame = new VideoFrame(canvas, { timestamp: Math.round(t * 1e6) });
      video.encode(frame, { keyFrame: key }); frame.close();
      frames++; last = t;
      while (video.encodeQueueSize > 4) await new Promise((r) => setTimeout(r, 4));
      if (failed) throw failed;
    };
    const IN = 0.13, OUT = 0.24;
    /** The end of a shot, just before a new chapter. */
    const leave = (left, next) => { if (next && left < IN) sweep(1 - left / IN); };
    const paint = (img, iw, ih, cut, local, len, next) => {
      const [z0, z1] = cut.zoom ?? [1, 1.05], [ax, ay] = cut.at ?? [0.5, 0.5];
      // Every cut lands with a little punch.
      const z = Math.max(1, (z0 + (z1 - z0) * (local / len)) * (1 + 0.07 * (1 - ease(local / 0.28))));
      const k = Math.max(W / iw, H / ih) * z;
      const x = Math.min(0, Math.max(W - iw * k, W / 2 - ax * iw * k)), y = Math.min(0, Math.max(H - ih * k, H / 2 - ay * ih * k));
      g.drawImage(img, x, y, iw * k, ih * k);
      if (cut.caption) caption(cut.caption, local, len);
      if (cut.wipe) sweep(1 + local / OUT);
      else if (local < 0.12) { g.fillStyle = 'rgba(255, 255, 255, ' + 0.4 * (1 - local / 0.12) + ')'; g.fillRect(0, 0, W, H); }
      leave(len - local, next);
    };
    for (let t = 0; t < OPEN - 0.001; t += 1 / 30) { card(t); leave(OPEN - t, true); await emit(t); }
    let at = OPEN;
    const starts = [];
    for (const [i, cut] of cuts.entries()) {
      starts.push(at);
      const len = cut.beats * BEAT, speed = cut.speed ?? 1;
      const v = document.createElement('video');
      v.muted = true; v.src = srcs[cut.clip];
      await new Promise((r) => (v.onloadeddata = r));
      await new Promise((r) => { v.onseeked = r; v.currentTime = cut.from; });
      v.playbackRate = SLOW * speed;
      await new Promise((done, fail) => {
        const frame = async (now, meta) => {
          try {
            const local = (meta.mediaTime - cut.from) / speed;
            if (local >= len || v.ended) return done();
            if (local >= 0 && at + local - last > 0.03) { paint(v, v.videoWidth, v.videoHeight, cut, local, len, i + 1 < cuts.length ? cuts[i + 1].wipe : true); await emit(at + local); }
            v.requestVideoFrameCallback(frame);
          } catch (e) { fail(e); }
        };
        v.requestVideoFrameCallback(frame);
        v.play();
      });
      v.pause(); v.src = '';
      at += len;
    }
    const end = at;
    for (let t = 0; t < CLOSE; t += 1 / 30) {
      card(t, ['Your *team.*', 'Your *tactics.*', 'Your *season.*']);
      const dark = (t - CLOSE + 0.35) / 0.35;
      if (dark > 0) { g.fillStyle = 'rgba(5, 9, 20, ' + dark + ')'; g.fillRect(0, 0, W, H); }
      await emit(at + t);
    }
    await video.flush();
    const total = at + CLOSE;

    // ---- sound
    const mix = new OfflineAudioContext(2, Math.ceil(total * RATE), RATE);
    const master = mix.createDynamicsCompressor();
    Object.entries({ threshold: -9, knee: 6, ratio: 8, attack: 0.003, release: 0.16 }).forEach(([k, n]) => (master[k].value = n));
    master.connect(mix.destination);
    // The game: each clip's own, faded at the joins; the last one rings on under the end card.
    cuts.forEach((cut, i) => {
      const speed = cut.speed ?? 1, tail = i === cuts.length - 1 ? 1.6 : 0.12, loud = cut.sound ?? 1;
      const n = mix.createBufferSource(), v = mix.createGain(), t = starts[i], len = cut.beats * BEAT;
      n.buffer = sound[cut.clip]; n.playbackRate.value = speed; n.connect(v).connect(master);
      v.gain.setValueAtTime(0, t); v.gain.linearRampToValueAtTime(loud, t + 0.05);
      v.gain.setValueAtTime(loud, t + len); v.gain.linearRampToValueAtTime(0, t + len + tail);
      n.start(t, cut.from, (len + tail) * speed);
    });
    // The music: A minor, F, C, G, over a four on the floor beat.
    const music = mix.createGain(), pump = mix.createGain();
    music.gain.value = 0.62; music.connect(master); pump.connect(music);
    const hiss = mix.createBuffer(1, RATE * 2, RATE), hd = hiss.getChannelData(0);
    for (let i = 0, r = 1; i < hd.length; i++) { r = (r * 16807) % 2147483647; hd[i] = r / 1073741823.5 - 1; }
    const voice = (type, f, t, len, vol, cut, to = music, slide = 0) => {
      const o = mix.createOscillator(), v = mix.createGain(), q = mix.createBiquadFilter();
      o.type = type; o.frequency.setValueAtTime(f, t); if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + len);
      q.type = 'lowpass'; q.frequency.setValueAtTime(cut, t); q.frequency.exponentialRampToValueAtTime(Math.max(120, cut * 0.35), t + len); q.Q.value = 1.5;
      v.gain.setValueAtTime(0, t); v.gain.linearRampToValueAtTime(vol, t + 0.006); v.gain.setValueAtTime(vol, t + len * 0.55); v.gain.exponentialRampToValueAtTime(0.0008, t + len);
      o.connect(q).connect(v).connect(to); o.start(t); o.stop(t + len + 0.02);
    };
    const noise = (t, len, vol, type, f, f2, rise) => {
      const n = mix.createBufferSource(), q = mix.createBiquadFilter(), v = mix.createGain();
      n.buffer = hiss; n.loop = true; q.type = type; q.frequency.setValueAtTime(f, t); if (f2) q.frequency.exponentialRampToValueAtTime(f2, t + len); q.Q.value = 0.8;
      if (rise) { v.gain.setValueAtTime(0.0008, t); v.gain.exponentialRampToValueAtTime(vol, t + len); v.gain.linearRampToValueAtTime(0, t + len + 0.03); }
      else { v.gain.setValueAtTime(vol, t); v.gain.exponentialRampToValueAtTime(0.0008, t + len); }
      n.connect(q).connect(v).connect(music); n.start(t, (t * 0.37) % 1.5); n.stop(t + len + 0.05);
    };
    const hz = (n) => 440 * Math.pow(2, (n - 69) / 12);
    const kick = (t) => { voice('sine', 150, t, 0.26, 0.95, 4000, music, 42); noise(t, 0.02, 0.25, 'highpass', 3000); pump.gain.setValueAtTime(0.25, t); pump.gain.linearRampToValueAtTime(1, t + BEAT * 0.7); };
    const clap = (t, vol = 0.42) => { noise(t, 0.16, vol, 'bandpass', 1900); noise(t + 0.012, 0.1, vol * 0.7, 'bandpass', 2600); };
    const boom = (t) => { voice('sine', 95, t, 1.5, 1.1, 2000, music, 30); noise(t, 1.3, 0.5, 'lowpass', 5200, 200); noise(t, 0.9, 0.16, 'highpass', 6000); };
    const CHORDS = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];
    const stab = (t, c, len, vol) => c.forEach((n, i) => [-0.06, 0.06].forEach((d) => voice('sawtooth', hz(n + 12 + d), t, len, vol, 2600 + i * 300, pump)));
    boom(0); stab(0, CHORDS[0], OPEN * 0.9, 0.06); noise(OPEN * 0.25, OPEN * 0.75, 0.3, 'bandpass', 500, 7000, true);
    for (let i = 0; i < 4; i++) clap(OPEN - BEAT + (i * BEAT) / 4, 0.16 + i * 0.07);
    const beats = Math.round((end - OPEN) / BEAT);
    for (let b = 0; b < beats; b++) {
      const t = OPEN + b * BEAT, c = CHORDS[(b >> 2) % 4], left = beats - b;
      // The last two beats hold their breath before the logo.
      if (left > 2) { kick(t); noise(t + BEAT / 2, 0.07, 0.15, 'highpass', 8000); noise(t + BEAT / 4, 0.03, 0.06, 'highpass', 9000); noise(t + (BEAT * 3) / 4, 0.03, 0.06, 'highpass', 9000); }
      if (left > 2 && b % 2) clap(t);
      if (left > 2) [0.5, 0.75].forEach((o) => voice('sawtooth', hz(c[0] - 24), t + o * BEAT, BEAT * 0.24, 0.34, 900, pump));
      voice('sine', hz(c[0] - 24), t, BEAT * 0.95, 0.3, 500, pump);
      if (b % 4 === 0) stab(t, c, BEAT * 0.7, 0.075); if (b % 4 === 1) stab(t + BEAT / 2, c, BEAT * 0.4, 0.06); if (b % 4 === 3) stab(t, c, BEAT * 0.45, 0.06);
      // A bright little run on top, from the second time round.
      if (b >= 16) for (let k = 0; k < 4; k++) voice('square', hz(c[(b * 4 + k) % 3] + 24 + (k === 3 ? 12 : 0)), t + (k * BEAT) / 4, BEAT * 0.2, 0.026, 5000, pump);
      if (b % 16 === 0) noise(t, 1.4, 0.13, 'highpass', 5000);
    }
    noise(end - 4 * BEAT, 4 * BEAT, 0.34, 'bandpass', 400, 8000, true);
    for (let k = 0; k < 8; k++) clap(end - 2 * BEAT + (k * BEAT) / 4, 0.12 + k * 0.04);
    cuts.forEach((c, i) => { if (c.wipe && i) noise(starts[i] - 0.16, 0.3, 0.2, 'bandpass', 900, 5000, true); });
    boom(end); stab(end, [57, 64, 69, 72], CLOSE * 0.95, 0.07); voice('sine', hz(33), end, CLOSE * 0.8, 0.4, 500);
    [1, 1.5, 2].forEach((b) => { kick(end + b * BEAT); stab(end + b * BEAT, [57, 60, 64], BEAT * 0.4, 0.05); });
    const pcm = await mix.startRendering();
    // As loud as it goes without clipping.
    let top = 0;
    for (const c of [0, 1]) for (const x of pcm.getChannelData(c)) top = Math.max(top, Math.abs(x));
    for (const c of [0, 1]) { const d = pcm.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] *= 0.93 / top; }
    let opus = null;
    const audio = new AudioEncoder({ output: (c, m) => { opus ??= m.decoderConfig?.description; keep(2)(c); }, error: (e) => (failed = e) });
    audio.configure({ codec: 'opus', sampleRate: RATE, numberOfChannels: 2, bitrate: 128000 });
    for (let i = 0; i < pcm.length; i += 960) {
      const n = Math.min(960, pcm.length - i), data = new Float32Array(n * 2);
      data.set(pcm.getChannelData(0).subarray(i, i + n), 0); data.set(pcm.getChannelData(1).subarray(i, i + n), n);
      const d = new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: n, numberOfChannels: 2, timestamp: (i / RATE) * 1e6, data });
      audio.encode(d); d.close();
    }
    await audio.flush();
    if (failed) throw failed;

    // ---- a small WebM (Matroska) file around the encoded blocks
    const bytes = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
    const id = (n) => { const o = []; for (; n; n = Math.floor(n / 256)) o.unshift(n % 256); return o; };
    const uint = (n) => { const o = id(n); return o.length ? o : [0]; };
    const float = (n) => { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, n); return b; };
    const text = (t) => new TextEncoder().encode(t);
    const el = (code, ...data) => {
      const body = bytes(...data.map((d) => (d instanceof Uint8Array ? d : Uint8Array.from(d)))), size = new Uint8Array(8);
      new DataView(size.buffer).setUint32(4, body.length); size[0] = 1;
      return bytes(id(code), size, body);
    };
    blocks.sort((a, b) => a.ms - b.ms || a.track - b.track);
    const clusters = [];
    let open = null;
    for (const b of blocks) {
      if (!open || (b.track === 1 && b.key) || b.ms - open.ms > 30000) clusters.push((open = { ms: b.ms, blocks: [] }));
      const rel = b.ms - open.ms;
      open.blocks.push(el(0xa3, [0x80 | b.track, rel >> 8, rel & 255, b.key || b.track === 2 ? 0x80 : 0], b.data));
    }
    const file = bytes(
      el(0x1a45dfa3, el(0x4286, [1]), el(0x42f7, [1]), el(0x42f2, [4]), el(0x42f3, [8]), el(0x4282, text('webm')), el(0x4287, [4]), el(0x4285, [2])),
      el(0x18538067,
        el(0x1549a966, el(0x2ad7b1, uint(1000000)), el(0x4489, float(total * 1000)), el(0x4d80, text('super-sevens')), el(0x5741, text('super-sevens'))),
        el(0x1654ae6b,
          el(0xae, el(0xd7, [1]), el(0x73c5, [1]), el(0x83, [1]), el(0x86, text('V_VP9')), el(0xe0, el(0xb0, uint(W)), el(0xba, uint(H)))),
          el(0xae, el(0xd7, [2]), el(0x73c5, [2]), el(0x83, [2]), el(0x86, text('A_OPUS')), el(0x63a2, new Uint8Array(opus)), el(0x56aa, uint(6500000)), el(0x56bb, uint(80000000)),
            el(0xe1, el(0xb5, float(RATE)), el(0x9f, [2])))),
        ...clusters.map((c) => el(0x1f43b675, el(0xe7, uint(c.ms)), ...c.blocks))));
    const peak = pcm.getChannelData(0).reduce((m, x) => Math.max(m, Math.abs(x)), 0);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([file], { type: 'video/webm' })); a.download = 'promo.webm'; a.click();
    return { seconds: total, fps: frames / total, loudest: peak };
  })()`);
  await (await download).saveAs(out);
  console.log(JSON.stringify(report), `${(statSync(out).size / 1e6).toFixed(2)} MB`);
} finally {
  await browser.close();
  server.close();
}
