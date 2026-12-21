#!/usr/bin/env node
/**
 * Frame-rate check for the stage screen.
 *
 *   node tools/stage-perf.mjs                                  # ?stage=1 on port 5181, headless
 *   node tools/stage-perf.mjs --headed                         # same, in a real window
 *   node tools/stage-perf.mjs --url "http://127.0.0.1:5181/?menu=0&demo=1&time=16.78&perfguard=0" --shots shots/before
 *
 * Options: --seconds 10 --w 1920 --h 1080 --views wide,hinjewadi --cars 1600 --shots <dir> --json <file> --chrome <path>
 *
 * With the stage overlay loaded (add &preview=down to the URL for the full jam without a cluster) the
 * overlay moves the camera and the tool presses its keys. Without it the tool drives the same two views.
 *
 * `--cars` raises the traffic to that many vehicles, as many as possible of them in Hinjewadi.
 *
 * Every view is measured twice while the camera moves: the frame times the page really shows
 * (capped by the display), and the cost of one frame when the GPU is forced to finish it
 * (uncapped, so it shows how much room is left).
 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const args = parseArgs(process.argv.slice(2));
const width = +args.w || 1920;
const height = +args.h || 1080;
const seconds = Math.max(8, +args.seconds || 10);
const views = String(args.views || 'wide,hinjewadi').split(',');
const url = args.url || 'http://127.0.0.1:5181/?stage=1&menu=0&demo=1&time=16.78';
const executablePath = args.chrome || process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (args.shots) fs.mkdirSync(args.shots, { recursive: true });

const browser = await puppeteer.launch({
  executablePath,
  headless: !args.headed,
  defaultViewport: args.headed ? null : { width, height, deviceScaleFactor: 1 },
  args: [`--window-size=${width},${height}`, '--use-angle=metal', '--ignore-gpu-blocklist', '--mute-audio', '--no-first-run',
    '--hide-scrollbars', '--force-device-scale-factor=1', '--autoplay-policy=no-user-gesture-required',
    ...(args.headed ? ['--start-fullscreen'] : [])],
});

const result = { url, headed: !!args.headed, views: {} };
try {
  const page = (await browser.pages())[0] || await browser.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });

  const t0 = Date.now();
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 150000 });
  await page.waitForFunction('window.__game && window.__game.ready === true', { timeout: 90000, polling: 50 }).catch(async (err) => {
    console.error('page not ready:', await page.evaluate(() => JSON.stringify(window.__game?.stats?.().moduleStatus ?? document.body.innerText.slice(0, 400))), problems.slice(0, 8));
    throw err;
  });
  result.loadSeconds = +((Date.now() - t0) / 1000).toFixed(1);

  Object.assign(result, await page.evaluate(() => {
    const gl = window.__game.engine.renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return {
      renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      browser: navigator.userAgent.match(/Chrome\/[\d.]+/)?.[0],
      canvas: `${gl.drawingBufferWidth}x${gl.drawingBufferHeight}`,
      devicePixelRatio: window.devicePixelRatio,
    };
  }));
  console.log(`${result.browser}  ${result.renderer}`);
  console.log(`canvas ${result.canvas}  dpr ${result.devicePixelRatio}  load ${result.loadSeconds} s`);
  if (/swiftshader|llvmpipe|software/i.test(result.renderer)) console.log('WARNING: software rendering, the numbers below are not real');

  await page.evaluate(installPaths);
  if (args.cars) console.log('traffic', JSON.stringify(result.traffic = await page.evaluate((n) => window.__stagePerf.fill(n), +args.cars)));
  for (const view of views) {
    const r = await page.evaluate((v, s) => window.__stagePerf.run(v, s), view, seconds);
    result.views[view] = r;
    console.log(`${view.padEnd(9)} average ${r.averageFps} fps  slowest 1% ${r.low1Fps} fps  median ${r.medianFps} fps  worst 5% ${r.worst5Ms} ms (p95 ${r.p95Ms} ms, max ${r.maxMs} ms)  ` +
      `forced frame ${r.forcedMs} ms  script ${r.scriptMs} ms  draw calls ${r.drawCalls}  triangles ${(r.triangles / 1e6).toFixed(2)} M  cars ${r.vehicles} (${r.inDistrict} in Hinjewadi)`);
    if (args.shots) {
      for (const at of [0, 0.5]) {
        await page.evaluate((v, a) => window.__stagePerf.hold(v, a), view, at);
        await page.screenshot({ path: path.join(args.shots, `${view}${at ? '_b' : '_a'}.png`) });
      }
    }
    await page.evaluate(() => window.__stagePerf.release());
  }
  result.problems = [...new Set(problems)];
  if (result.problems.length) console.log('page problems:\n  ' + result.problems.slice(0, 10).join('\n  '));
  if (args.json) fs.writeFileSync(args.json, JSON.stringify(result, null, 2));
} finally {
  await browser.close();
}

function installPaths() {
  const g = window.__game, e = g.engine, gl = e.renderer.getContext();
  const district = { x: -93, z: -161, radius: 212 };
  const wave = (t, period) => Math.sin((t / period) * Math.PI * 2);
  const paths = {
    wide: (t) => ({ target: { x: -60, z: -120 }, distance: 780, yaw: -1.27 + 0.1 * wave(t, 24), pitch: 0.5 }),
    hinjewadi: (t) => ({ target: { x: district.x, z: district.z }, distance: 520, yaw: -1.27 + 0.22 * wave(t, 24), pitch: 0.489 }),
  };
  let current = null, clock = null;
  const overlay = !!document.getElementById('stage');
  const key = { wide: 'c', hinjewadi: 'h' };
  const drive = () => {
    if (!current || overlay) return;
    g.setCamera({ ...paths[current](clock()) }, true);
  };
  e._updateCallbacks.unshift(drive);
  const pixel = new Uint8Array(4);
  const finish = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const round = (v, d = 1) => +v.toFixed(d);

  const inDistrict = () => g.world.traffic.list.filter((v) => Math.hypot(v.x - district.x, v.z - district.z) < district.radius).length;

  window.__stagePerf = {
    async fill(cars) {
      const { api } = g.world.traffic;
      if (overlay || api.setZones) {
        if (!overlay) api.setZones([{ ...district, extra: Math.round(cars * 0.58), speed: 0.25 }]);
        const until = performance.now() + 45000;
        while (performance.now() < until && (g.world.traffic.list.length < cars * 0.97 || inDistrict() < cars * 0.5)) await wait(200);
      } else {
        api.setDensity(2);
        g.setCamera({ target: { x: district.x, z: district.z }, distance: 60, yaw: -1.27, pitch: 1.2 }, true);
        for (let i = 0; i < 200 && g.world.traffic.list.length < cars; i++) {
          api.spawnBurst(Math.min(40, cars - g.world.traffic.list.length));
          await wait(50);
        }
      }
      return { vehicles: g.world.traffic.list.length, inDistrict: inDistrict() };
    },
    async run(view, seconds) {
      current = view;
      let t0 = performance.now();
      clock = () => (performance.now() - t0) / 1000;
      if (overlay) window.dispatchEvent(new KeyboardEvent('keydown', { key: key[view] }));
      await wait(overlay ? 6000 : 2500);
      t0 = performance.now();

      const times = [], calls = [], tris = [];
      const start = performance.now();
      let last = start, frame = e.frame;
      while (performance.now() - start < seconds * 1000) {
        const now = await new Promise((r) => requestAnimationFrame(() => r(performance.now())));
        if (e.frame !== frame) {
          times.push(now - last);
          last = now;
          frame = e.frame;
          calls.push(e.renderer.info.render.calls);
          tris.push(e.renderer.info.render.triangles);
        }
      }
      const mid = (a) => [...a].sort((p, q) => p - q)[Math.floor(a.length / 2)];
      const sorted = times.slice(1).sort((p, q) => p - q);
      const tail = sorted.slice(Math.floor(sorted.length * 0.95));
      const slowest = sorted.slice(-Math.max(1, Math.round(sorted.length * 0.01)));
      const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;

      e.stop();
      await wait(100);
      let f = 0;
      clock = () => f / 60;
      const forced = [], script = [];
      const until = performance.now() + 6000;
      for (; f < 60 && performance.now() < until; f++) {
        const a = performance.now();
        e._lastTime = a - 16.7;
        e._tick();
        script.push(performance.now() - a);
        finish();
        forced.push(performance.now() - a);
        if (f % 10 === 9) await wait(0);
      }
      e.start();
      return {
        frames: sorted.length,
        averageFps: round(1000 / mean(sorted)),
        low1Fps: round(1000 / mean(slowest)),
        medianFps: round(1000 / mid(sorted)),
        worst5Ms: round(mean(tail)),
        p95Ms: round(tail[0]),
        maxMs: round(sorted[sorted.length - 1]),
        forcedMs: round(mid(forced.slice(5))),
        scriptMs: round(mid(script.slice(5))),
        drawCalls: mid(calls),
        triangles: mid(tris),
        vehicles: g.world.traffic.vehicles,
        inDistrict: inDistrict(),
      };
    },
    async hold(view, at) {
      current = view;
      const t = at * 12;
      clock = () => t;
      await g.waitStable(45);
    },
    release() { current = null; },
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
