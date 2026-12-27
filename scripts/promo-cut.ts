// Cuts the films from promo-record.ts into the Google Play promo video: clips, captions, end card, game sound.
//   npx tsx scripts/promo-cut.ts <folder> <cuts.json> <out.webm> [megabits per second]
// cuts.json: [{ "clip": "match", "from": 21.5, "to": 29, "caption": "Every shot is a duel" }, …]
// A clip that ends in .png is a still from the folder.
// The films are too heavy to play live, so it reads them at a third of the speed and encodes every frame
// at the moment it belongs to: about a minute of work for a 25 second video.

import { chromium } from '@playwright/test';
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

const [dir, cutsFile, out, mbps = '2.2'] = process.argv.slice(2);
interface Cut {
  clip: string;
  from: number;
  to: number;
  caption?: string;
}
const cuts = JSON.parse(readFileSync(cutsFile, 'utf8')) as Cut[];
const clips = [...new Set(cuts.map((c) => c.clip))];

const server = createServer((req, res) => {
  const name = (req.url ?? '/').slice(1);
  const file =
    name === 'end.png'
      ? 'store/google-play/feature-graphic.png'
      : clips.includes(name)
        ? join(dir, name.endsWith('.png') ? name : `${name}.webm`)
        : null;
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
  const download = page.waitForEvent('download', { timeout: 150_000 });
  // Passed as text: tsx wraps functions in helpers that don't exist in the page.
  const report = await page.evaluate(`(async () => {
    const cuts = ${JSON.stringify(cuts)}, END = 2.8, FADE = 0.25, SLOW = 0.34, W = 1920, H = 1080, RATE = 48000;
    const srcs = {}, sound = {};
    const offline = new OfflineAudioContext(2, 1, RATE);
    for (const c of ${JSON.stringify(clips)}) {
      const blob = await (await fetch('/' + c)).blob();
      srcs[c] = URL.createObjectURL(blob);
      if (!c.endsWith('.png')) sound[c] = await offline.decodeAudioData(await blob.arrayBuffer());
    }
    const picture = async (u) => { const i = new Image(); i.src = u; await i.decode(); return i; };
    const end = await picture('/end.png');
    const canvas = new OffscreenCanvas(W, H), g = canvas.getContext('2d');
    g.imageSmoothingQuality = 'high';
    const ease = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
    const dim = (a) => { if (a > 0) { g.fillStyle = 'rgba(5, 9, 20,' + Math.min(1, a) + ')'; g.fillRect(0, 0, W, H); } };
    const caption = (text, t, len) => {
      const a = ease(t / 0.35) * ease((len - t) / 0.25);
      g.save(); g.globalAlpha = a; g.font = 'italic 900 64px "Segoe UI", sans-serif';
      const w = g.measureText(text).width, x = 100, y = H - 70 + (1 - a) * 30;
      g.fillStyle = 'rgba(5, 9, 20, 0.82)'; g.beginPath(); g.roundRect(x - 44, y - 74, w + 88, 106, 53); g.fill();
      g.fillStyle = '#c6ff00'; g.fillText(text, x, y); g.restore();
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
    const paint = (img, iw, ih, cut, local, first) => {
      const k = Math.min(W / iw, H / ih);
      g.fillStyle = '#050914'; g.fillRect(0, 0, W, H);
      g.drawImage(img, (W - iw * k) / 2, (H - ih * k) / 2, iw * k, ih * k);
      if (cut.caption) caption(cut.caption, local, cut.to - cut.from);
      if (!first) dim(1 - local / FADE);
    };
    let at = 0;
    const starts = [];
    for (const [i, cut] of cuts.entries()) {
      starts.push(at);
      const len = cut.to - cut.from;
      if (cut.clip.endsWith('.png')) {
        const img = await picture(srcs[cut.clip]);
        for (let t = 0; t < len; t += 1 / 30) { paint(img, img.width, img.height, cut, t, !i); await emit(at + t); }
      } else {
        const v = document.createElement('video');
        v.muted = true; v.src = srcs[cut.clip];
        await new Promise((r) => (v.onloadeddata = r));
        await new Promise((r) => { v.onseeked = r; v.currentTime = cut.from; });
        v.playbackRate = SLOW;
        await new Promise((done, fail) => {
          const next = async (now, meta) => {
            try {
              const local = meta.mediaTime - cut.from;
              if (local >= len || v.ended) return done();
              if (local >= 0 && at + local - last > 0.03) { paint(v, v.videoWidth, v.videoHeight, cut, local, !i); await emit(at + local); }
              v.requestVideoFrameCallback(next);
            } catch (e) { fail(e); }
          };
          v.requestVideoFrameCallback(next);
          v.play();
        });
        v.pause(); v.src = '';
      }
      at += len;
    }
    for (let t = 0; t < END; t += 1 / 30) {
      const k = 1 + 0.03 * ease(t / END), w = W * k, h = w * (end.height / end.width);
      g.fillStyle = '#050914'; g.fillRect(0, 0, W, H);
      g.drawImage(end, (W - w) / 2, (H - h) / 2, w, h);
      dim(Math.max(1 - t / FADE, (t - END + 0.4) / 0.4));
      await emit(at + t);
    }
    await video.flush();
    const total = at + END;

    // ---- sound: each clip's own, faded at the joins; the last one rings on under the end card
    const mix = new OfflineAudioContext(2, Math.ceil(total * RATE), RATE);
    cuts.forEach((cut, i) => {
      if (!sound[cut.clip]) return;
      const tail = cuts.slice(i + 1).every((c) => !sound[c.clip]) ? 2 : 0.15;
      const n = mix.createBufferSource(), v = mix.createGain(), t = starts[i], len = cut.to - cut.from;
      n.buffer = sound[cut.clip]; n.connect(v).connect(mix.destination);
      v.gain.setValueAtTime(0, t); v.gain.linearRampToValueAtTime(1, t + 0.08);
      v.gain.setValueAtTime(1, t + len); v.gain.linearRampToValueAtTime(0, t + len + tail);
      n.start(t, cut.from, len + tail);
    });
    const pcm = await mix.startRendering();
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
        el(0x1549a966, el(0x2ad7b1, uint(1000000)), el(0x4489, float(total * 1000)), el(0x4d80, text('spot-kick')), el(0x5741, text('spot-kick'))),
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
