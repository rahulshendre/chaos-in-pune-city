import * as THREE from 'three';
import '../ui/ui.css';
import './stage.css';
import { h, setText, setClass, fmtInt } from '../ui/dom.js';
import { DISTRICTS } from './districts.js';
import { createDrain } from './drain.js';
import { createLive } from './live.js';

export const name = 'stage';

const NAMES = { hinjewadi: 'Hinjewadi', kothrud: 'Kothrud', 'koregaon-park': 'Koregaon Park' };
const RUSH_RPS = 160;
const RUSH_CARS = 1150;
const FLOW_CARS = 310; // around Hinjewadi on a normal morning; above about 420 the roads lock up
const WIDE = { x: -60, z: -120, distance: 780, yaw: -1.27, pitch: 0.5 };
const DIVE = { distance: 520, pitch: 0.489 };
export const views = { wide: WIDE, dive: DIVE };

let S = null;

const clock = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

const FACE = `<svg viewBox="0 0 100 100" aria-hidden="true"><rect x="6" y="8" width="88" height="86" rx="32" fill="#f2ede4"/>
  <g class="eyes"><rect x="30" y="34" width="12.5" height="28" rx="6.25" fill="#12110f"/><rect x="57.5" y="34" width="12.5" height="28" rx="6.25" fill="#12110f"/></g></svg>`;
const MOODS = { watching: 'on call', looking: 'looking', found: 'waiting for your GO', fixed: 'fixed it' };

function buildHud() {
  const users = h('b', ''), copies = h('b', ''), status = h('span', '');
  const copiesBox = h('div.num', copies, h('span', 'app copies running'));
  const title = h('div.title'), text = h('div.text'), timer = h('div.timer');
  const alert = h('div.card.alert', h('div', title, text), timer);
  const zenoName = h('span', ''), zenoText = h('div.text');
  const zeno = h('div.card.zeno', h('div.face', { html: FACE }), h('div', h('div.name', 'Zeno', zenoName), zenoText, h('div.go', 'GO', h('i'))));
  const dot = h('div.dot');
  const live = h('div.live', h('i'), status);
  const root = h('div.fc-hud#stage',
    h('div.top',
      h('div.card.city', h('b', 'Pune'), live),
      h('div.card.time', h('b', '09:00'), h('span', 'AM')),
      h('div.card.nums', h('div.num', users, h('span', 'users a second')), copiesBox)),
    alert, zeno, dot);
  return { root, users, copies, copiesBox, live, status, alert, title, text, timer, zeno, zenoName, zenoText, dot };
}

export async function init(ctx) {
  if (ctx.config.params.get('stage') !== '1') return;
  const hud = buildHud(), { root } = hud;
  root.hidden = true;
  document.body.append(root);
  const zoom = () => root.style.setProperty('--stage-zoom', Math.max(0.8, innerWidth / 1280));
  addEventListener('resize', zoom);
  zoom();
  const posts = DISTRICTS.map((d) => {
    const mem = h('div.mem'), post = h('div.tag', h('div.card', h('b', NAMES[d.id]), mem), h('div.stem'));
    root.append(post);
    return { d, en: NAMES[d.id], post, mem, top: 0, cars: 0 };
  });
  S = {
    ctx, root, hud, posts,
    live: createLive(ctx.config.params.get('preview')),
    drain: createDrain(ctx.engine, DISTRICTS),
    view: null, vel: { x: 0, z: 0, distance: 0, yaw: 0, pitch: 0 },
    manual: false, wasBad: false, forced: null, focus: null, hold: 0, v: new THREE.Vector3(),
  };
  ctx.world.time.secondsPerHour = 1e9;
  ctx.cameraController.enabled = false;
  ctx.cameraController.leftPan = true;
  ctx.cameraController.zoomSpeed = 0.0024;
  ctx.cameraController.smoothing = 16;
  const canvas = document.getElementById('game');
  canvas.addEventListener('wheel', () => takeOver(true), { passive: true });
  canvas.addEventListener('pointerdown', () => takeOver(true));
  addEventListener('keydown', (e) => {
    if (e.key.startsWith('Arrow')) takeOver(true);
    if (/^[0-4r]$/.test(e.key) && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) return press(e.key);
    if (!['c', 'h', 'a'].includes(e.key)) return;
    S.forced = { c: 'city', h: 'hinjewadi', a: null }[e.key];
    takeOver(false);
  });
  ctx.events.on('game:ready', () => {
    for (const p of posts) {
      let top = 0;
      for (const b of ctx.world.buildings.list) if (Math.hypot(b.x - p.d.x, b.z - p.d.z) < p.d.radius) top = Math.max(top, b.height || 0);
      p.top = ctx.world.terrain.getHeight(p.d.x, p.d.z) + top;
    }
    root.hidden = false;
  });
}

let zeroAt = -1e9;
/** r starts the rush, 1 to 4 the failure the crowd picked, 0 pressed twice puts everything back. */
function press(key) {
  takeOver(false);
  if (S.live.preview) return;
  const now = performance.now();
  if (key === '0' && now - zeroAt > 1500) { zeroAt = now; return; }
  zeroAt = -1e9;
  fetch(`/do/${key}`, { method: 'POST', headers: { 'X-Stage': '1' } }).catch(() => {});
}

/** Hands the camera to the mouse, or back to the show. */
function takeOver(manual) {
  if (S.manual === manual) return;
  S.manual = manual;
  const cam = S.ctx.cameraController, { target, ...rest } = cam.getView();
  cam.enabled = manual;
  if (!manual) {
    S.view = { x: target.x, z: target.z, ...rest };
    for (const k in S.vel) S.vel[k] = 0;
  }
}

/** Rehearsal helper: 'ok', 'rush', 'down', 'back', or null for the real cluster. */
export function setPreview(mode) { S.live.preview = mode; }

function headline(now) {
  const { live, posts } = S;
  const hit = posts.filter((p) => live.areas[p.d.id]?.incident);
  const bad = hit.filter((p) => live.areas[p.d.id].incident.open)
    .sort((a, b) => live.areas[b.d.id].incident.seconds - live.areas[a.d.id].incident.seconds)[0];
  const back = hit.find((p) => !live.areas[p.d.id].incident.open && live.areas[p.d.id].incident.ago < 45);
  const areas = posts.map((p) => live.areas[p.d.id]).filter(Boolean), { hud } = S;
  const up = areas.reduce((n, a) => n + a.up, 0), all = areas.reduce((n, a) => n + a.pods.length, 0);
  setText(hud.users, fmtInt(areas.reduce((n, a) => n + a.rps, 0)));
  setText(hud.copies, `${up} of ${all}`);
  setClass(hud.copiesBox, 'bad', up < all);
  setText(hud.status, live.preview ? 'Preview, not live' : live.ok === false ? 'No signal' : 'Live');
  setClass(hud.live, 'off', !!live.preview || live.ok === false);
  let title = '', text = '', timer = '';
  if (live.ok === false) { title = 'No signal'; text = 'The screen can\u2019t reach the cluster'; }
  else if (bad) {
    const a = live.areas[bad.d.id];
    title = `${bad.en} is ${a.status === 'down' ? 'down' : 'in trouble'}`;
    text = a.status === 'down' ? 'Users can\u2019t get in'
      : a.up === a.pods.length && a.pods.some((pod) => pod.restarts) ? 'It crashed and restarted' : `${a.up} of ${a.pods.length} copies running`;
    timer = clock(a.incident.seconds + (now - live.at) / 1000);
  } else if (back) {
    title = `${back.en} is back`; text = `It took ${clock(live.areas[back.d.id].incident.seconds)}`;
  }
  if (title) {
    setText(hud.title, title); setText(hud.text, text); setText(hud.timer, timer);
    hud.timer.hidden = !timer;
    setClass(hud.alert, 'good', !bad && live.ok !== false);
    setClass(hud.alert, 'lost', live.ok === false);
  }
  setClass(hud.alert, 'on', !!title);
  const { zeno: said, action } = live;
  if (said) {
    setText(hud.zenoText, said.text);
    setText(hud.zenoName, MOODS[said.mood] || '');
    if (hud.zeno.dataset.mood !== said.mood) hud.zeno.dataset.mood = said.mood;
  }
  setClass(hud.zeno, 'on', !!said);
  // only for the presenter: small dot while a key is being carried out, red if it failed
  const shown = action && action.key && (action.status !== 'done' || Date.now() / 1000 - action.at < 2) ? action.status : '';
  if (hud.dot.dataset.status !== shown) hud.dot.dataset.status = shown;
  return bad;
}

function moveCamera(dt, t) {
  if (S.manual) {
    const { desired } = S.ctx.cameraController;
    desired.distance = Math.min(900, Math.max(110, desired.distance));
    desired.pitch = Math.min(1.2, Math.max(0.3, desired.pitch));
    desired.target.x = Math.min(330, Math.max(-420, desired.target.x));
    desired.target.z = Math.min(240, Math.max(-330, desired.target.z));
    return;
  }
  const p = S.posts.find((q) => q.d.id === (S.forced && S.forced !== 'city' ? S.forced : S.forced ? null : S.focus));
  const goal = p
    ? { x: p.d.view?.x ?? p.d.x, z: p.d.view?.z ?? p.d.z, distance: p.d.view?.distance ?? DIVE.distance, pitch: p.d.view?.pitch ?? DIVE.pitch, yaw: (p.d.view?.yaw ?? WIDE.yaw) + Math.sin(t * 0.06) * (p.d.view?.sway ?? 0.22) }
    : { ...WIDE, yaw: WIDE.yaw + Math.sin(t * 0.045) * 0.1 };
  if (!S.view) S.view = { ...goal };
  for (const k in S.view) {
    S.vel[k] += ((goal[k] - S.view[k]) * 2.4 - S.vel[k] * 3.1) * dt;
    S.view[k] += S.vel[k] * dt;
  }
  const { x, z, distance, yaw, pitch } = S.view;
  S.ctx.cameraController.setView({ target: { x, z }, distance, yaw, pitch }, true);
}

export function update(dt, elapsed) {
  if (!S || S.root.hidden) return;
  const step = Math.min(0.05, dt), { live, ctx } = S, now = performance.now();
  const bad = headline(now);
  if (bad && !S.wasBad) { S.forced = null; takeOver(false); }
  S.wasBad = !!bad;
  if (bad) { S.focus = bad.d.id; S.hold = 24; }
  else if ((S.hold -= step) < 0) S.focus = null;
  moveCamera(step, elapsed);

  const zones = [];
  for (const p of S.posts) {
    const a = live.areas[p.d.id];
    if (!a) continue;
    // A crashed app restarts and looks fine for a minute, so it stays grey until the incident is over.
    p.struck = a.status === 'down' || (!!p.struck && !!a.incident?.open);
    const down = p.struck, hurt = a.status === 'trouble' && a.up < a.pods.length;
    const wave = S.drain(p.d.id, down ? 1 : hurt ? 0.5 : 0, step);
    if (wave > (p.wave || 0)) ctx.world.traffic.api?.sweep?.(p.d.x, p.d.z, p.wave || 0, wave, 0.55); // makes room for the rest
    p.wave = wave;
    // Traffic gets slower as the memory fills up, and drives again as soon as the app is back.
    const load = Math.min(1, a.rps / RUSH_RPS) * Math.min(1, Math.max(0, ...a.pods.map((pod) => pod.mem)) / 0.6);
    const cap = Math.round(FLOW_CARS + 90 * load), want = down ? RUSH_CARS : load * cap;
    p.cars = want < p.cars ? want : Math.min(want, Math.max(p.cars, down ? cap : 0) + Math.min(0.3, dt) * 45);
    zones.push({ x: p.d.x, z: p.d.z, radius: p.d.radius, extra: Math.round(p.cars), cap, speed: down || hurt ? 0.45 : 1 - 0.4 * load, hold: down });

    p.post.classList.toggle('bad', a.status !== 'ok');
    while (p.mem.childElementCount < a.pods.length) p.mem.append(document.createElement('i'));
    while (p.mem.childElementCount > a.pods.length) p.mem.lastChild.remove();
    a.pods.forEach((pod, i) => {
      const bar = p.mem.children[i], cls = !pod.ready ? 'dead' : pod.mem > 0.6 ? 'hot' : '';
      if (bar.className !== cls) bar.className = cls;
      bar.style.setProperty('--mem', pod.mem);
    });
    S.v.set(p.d.x, p.top + 12, p.d.z).project(ctx.camera);
    p.post.style.opacity = S.v.z < 1 && (!S.focus || S.manual || S.focus === p.d.id || S.forced === 'city') ? 1 : 0;
    const z = Math.max(0.8, innerWidth / 1280);
    const w = p.post.offsetWidth / 2 + 16, W = innerWidth / z, H = innerHeight / z;
    const px = Math.min(W - w, Math.max(w, (S.v.x + 1) / 2 * W));
    const py = Math.min(H - 12, Math.max(84 + p.post.offsetHeight, (1 - S.v.y) / 2 * H));
    p.post.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px) translate(-50%, -100%)`;
  }
  ctx.world.traffic.api?.setZones?.(zones);
}
