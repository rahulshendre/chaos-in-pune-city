#!/usr/bin/env node
/**
 * Frame rate over the whole show: wide view, rush, crash, recovery and a steered camera.
 *
 *   node tools/show-perf.mjs
 *   node tools/show-perf.mjs --url "http://127.0.0.1:5182/?stage=1&menu=0&time=16.78&preview=ok" --json before.json
 *   node tools/show-perf.mjs --shots shots/show          # pictures of the same moments instead of numbers
 *
 * Options: --headed --w 1920 --h 1080 --only A,C --json <file> --shots <dir>
 * It fakes the cluster with the stage module's setPreview(), so no cluster is needed.
 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const args = parseArgs(process.argv.slice(2));
const width = +args.w || 1920, height = +args.h || 1080;
const url = args.url || 'http://127.0.0.1:5181/?stage=1&menu=0&time=16.78&preview=ok';
const only = args.only ? String(args.only).split(',') : null;
if (args.shots) fs.mkdirSync(args.shots, { recursive: true });

// wait: seconds between the switch and the first counted frame. shots: seconds after the switch.
const SCENES = [
  { id: 'A', name: 'wide, calm', mode: 'ok', wait: 4, seconds: 10, shots: [6], forced: true },
  { id: 'B', name: 'wide, rush', mode: 'rush', wait: 20, seconds: 10, shots: [26], forced: true },
  { id: 'C', name: 'crash', mode: 'down', wait: 0, seconds: 25, shots: [2, 6, 24] },
  { id: 'D', name: 'recovery', mode: 'back', wait: 0, seconds: 10, shots: [3, 9] },
  { id: 'E', name: 'steered, jam', mode: 'down', wait: 26, seconds: 10, shots: [28], forced: true, camera: { target: { x: -79, z: -145 }, distance: 160, yaw: -0.62, pitch: 0.5 } },
];

const browser = await puppeteer.launch({
  executablePath: args.chrome || process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: !args.headed,
  defaultViewport: args.headed ? null : { width, height, deviceScaleFactor: 1 },
  args: [`--window-size=${width},${height}`, '--use-angle=metal', '--ignore-gpu-blocklist', '--mute-audio', '--no-first-run', '--hide-scrollbars',
    '--force-device-scale-factor=1', ...(args.headed ? ['--start-fullscreen'] : [])],
});
const result = { url, headed: !!args.headed, scenes: {} };
try {
  const page = (await browser.pages())[0] || await browser.newPage();
  const problems = new Set();
  page.on('pageerror', (e) => problems.add('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') problems.add(m.text().slice(0, 300)); });
  const t0 = Date.now();
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForFunction('window.__game && window.__game.ready === true', { timeout: 150000, polling: 100 });
  result.loadSeconds = +((Date.now() - t0) / 1000).toFixed(1);
  console.log(`load ${result.loadSeconds} s`);
  await page.evaluate(installRecorder);

  for (const scene of SCENES) {
    if (only && !only.includes(scene.id)) continue;
    await page.evaluate((s) => window.__show.enter(s), scene);
    if (args.shots) {
      for (const at of scene.shots) {
        await page.evaluate((t) => window.__show.until(t), at);
        await page.screenshot({ path: path.join(args.shots, `${scene.id}_${at}.png`) });
      }
      continue;
    }
    const r = await page.evaluate((s) => window.__show.record(s), scene);
    result.scenes[scene.id] = r;
    console.log(`${scene.id} ${scene.name.padEnd(13)} average ${r.average} fps  slowest 1% ${r.low1} fps  worst second ${r.worstSecond} fps (at ${r.worstSecondAt} s)  longest frame ${r.longest} ms` +
      `${r.forced ? `  GPU-complete frame ${r.forced} ms` : ''}  script ${r.script} ms  draws ${r.draws}  triangles ${(r.triangles / 1e6).toFixed(2)} M  cars ${r.cars} (${r.inJam} in Hinjewadi, ${r.standing} standing)`);
  }
  result.problems = [...problems];
  if (problems.size) console.log('page problems:\n  ' + result.problems.slice(0, 8).join('\n  '));
  if (args.json) fs.writeFileSync(args.json, JSON.stringify(result, null, 2));
} finally {
  await browser.close();
}

function installRecorder() {
  const g = window.__game, e = g.engine, gl = e.renderer.getContext(), pixel = new Uint8Array(4);
  const round = (v, d = 1) => +v.toFixed(d);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const tick = e._tick;
  let began = 0, script = [];
  e._tick = (...a) => { const t = performance.now(); tick.apply(e, a); script.push(performance.now() - t); };
  window.__show = {
    async enter(scene) {
      g.modules.stage.setPreview(scene.mode);
      began = performance.now();
      if (!scene.camera) return;
      // a wheel event of size zero hands the camera to the mouse, the way a person would
      await wait(1500);
      document.getElementById('game').dispatchEvent(new WheelEvent('wheel', { deltaY: 0 }));
      g.setCamera({ ...scene.camera }, true);
    },
    until: (seconds) => wait(Math.max(0, began + seconds * 1000 - performance.now())),
    async record(scene) {
      await this.until(scene.wait);
      script = [];
      const times = [], calls = [], tris = [], start = performance.now();
      let last = start, frame = e.frame;
      while (performance.now() - start < scene.seconds * 1000) {
        const now = await new Promise((r) => requestAnimationFrame(() => r(performance.now())));
        if (e.frame === frame) continue;
        frame = e.frame;
        times.push({ at: now - start, ms: now - last });
        last = now;
        calls.push(e.renderer.info.render.calls);
        tris.push(e.renderer.info.render.triangles);
      }
      const sorted = times.slice(1).map((t) => t.ms).sort((a, b) => a - b);
      const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length, mid = (a) => [...a].sort((p, q) => p - q)[a.length >> 1] ?? 0;
      let worst = Infinity, worstAt = 0;
      for (const { at } of times) {
        if (at + 1000 > scene.seconds * 1000) break;
        const n = times.reduce((c, t) => c + (t.at >= at && t.at < at + 1000 ? 1 : 0), 0);
        if (n < worst) { worst = n; worstAt = at / 1000; }
      }
      const cars = g.world.traffic.list, near = cars.filter((v) => Math.hypot(v.x + 93, v.z + 161) < 212);
      const r = {
        average: round(1000 / mean(sorted)), low1: round(1000 / mean(sorted.slice(-Math.max(1, Math.round(sorted.length * 0.01))))),
        worstSecond: worst, worstSecondAt: round(worstAt), longest: round(sorted[sorted.length - 1]), median: round(1000 / mid(sorted)),
        script: round(mid(script)), draws: mid(calls), triangles: mid(tris),
        cars: cars.length, inJam: near.length, standing: near.filter((v) => v.v < 0.1).length,
      };
      if (scene.forced) {
        e.stop();
        await wait(100);
        const forced = [], until = performance.now() + 4000;
        for (let i = 0; i < 40 && performance.now() < until; i++) {
          const a = performance.now();
          e._lastTime = a - 16.7;
          tick.call(e);
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
          forced.push(performance.now() - a);
          if (i % 10 === 9) await wait(0);
        }
        e.start();
        r.forced = round(mid(forced.slice(5)));
      }
      return r;
    },
  };
}

function parseArgs(list) {
  const out = {};
  for (let i = 0; i < list.length; i++) {
    if (!list[i].startsWith('--')) continue;
    const key = list[i].slice(2);
    out[key] = list[i + 1] && !list[i + 1].startsWith('--') ? list[++i] : true;
  }
  return out;
}
