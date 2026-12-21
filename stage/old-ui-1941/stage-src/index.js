import * as THREE from 'three';
import '../ui/ui.css';
import './stage.css';
import { h, svg, setText, setClass, fmtInt } from '../ui/dom.js';
import { icon, ICONS } from '../ui/icons.js';
import { DISTRICTS } from './districts.js';
import { createDrain } from './drain.js';
import { createLive } from './live.js';

export const name = 'stage';

const NAMES = { hinjewadi: 'Hinjewadi', kothrud: 'Kothrud', 'koregaon-park': 'Koregaon Park' };
const RUSH_RPS = 160;
const RUSH_CARS = 1150;
const WIDE = { x: -60, z: -120, distance: 780, yaw: -1.27, pitch: 0.5 };
const DIVE = { distance: 520, pitch: 0.489 };
export const views = { wide: WIDE, dive: DIVE };

let S = null;

const clock = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

const DIAL = `<svg viewBox="0 0 44 44" class="fc-dial-svg"><defs>
  <linearGradient id="fc-dayGrad" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ff9d5c"/><stop offset="0.5" stop-color="#cfefff"/><stop offset="1" stop-color="#ff9d5c"/></linearGradient>
  <radialGradient id="fc-sunGlow"><stop offset="0" stop-color="#ffe9a8"/><stop offset="0.55" stop-color="#ffd66b"/><stop offset="1" stop-color="#ff9d5c"/></radialGradient></defs>
  <circle class="ring-night" cx="22" cy="22" r="10.5"/><path class="arc-day" d="M11.5 22 A10.5 10.5 0 0 1 32.5 22"/>
  <g transform="rotate(-45 22 22)"><circle class="sun-glow" cx="22" cy="6.5" r="4.8"/><circle class="sun-disc" cx="22" cy="6.5" r="3"/></g></svg>`;

const FACE = `<svg viewBox="0 0 100 100" aria-hidden="true"><rect x="6" y="8" width="88" height="86" rx="32" fill="#f2ede4"/>
  <g class="eyes"><rect x="30" y="34" width="12.5" height="28" rx="6.25" fill="#12110f"/><rect x="57.5" y="34" width="12.5" height="28" rx="6.25" fill="#12110f"/></g></svg>`;
const MOODS = { watching: 'on call', looking: 'looking', found: 'waiting for your GO', fixed: 'fixed it' };

function stat(cls, ic, label) {
  const value = h('div.fc-stat-value', '');
  return { value, node: h(`div.fc-stat.${cls}`, h('div.fc-stat-icon', svg(icon(ic))), h('div.fc-stat-body', value, h('div.fc-stat-sub', label))) };
}

function buildHud() {
  const users = stat('pop', 'people', 'users a second'), copies = stat('happy', 'services', 'app copies running');
  const status = h('b', '');
  const alertIcon = h('div.fc-stat-icon'), title = h('div.title'), text = h('div.text'), timer = h('div.timer');
  const alert = h('div.fc-panel.alert', alertIcon, h('div', title, text), timer);
  const zenoName = h('span', ''), zenoText = h('div.text');
  const zeno = h('div.fc-panel.zeno', h('div.face', { html: FACE }), h('div', h('div.name', 'Zeno', zenoName), zenoText));
  const dot = h('div.dot');
  const root = h('div.fc-hud#stage',
    h('div.fc-top',
      h('div.fc-panel.fc-top-left', h('div.fc-brand', h('div.fc-crest', { html: ICONS.crest }),
        h('div.fc-brand-text', h('div.fc-brand-city', 'Pune'), h('div.fc-brand-sub', h('span.fc-ms-badge', status))))),
      h('div.fc-panel.fc-time', h('div.fc-clock', h('div.fc-dial', { html: DIAL }),
        h('div.fc-clock-text', h('div.fc-clock-digits', '09:00'), h('div.fc-clock-phase', 'Morning')))),
      h('div.fc-panel.fc-top-right', users.node, h('div.fc-divider'), copies.node)),
    alert, zeno, dot);
  return { root, users, copies, status, alert, alertIcon, title, text, timer, zeno, zenoName, zenoText, dot };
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
    const mem = h('div.mem'), post = h('div.tag', h('div.fc-panel', svg(icon('pin')), h('div', h('b', NAMES[d.id]), mem)), h('div.stem'));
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
  setText(hud.users.value, fmtInt(areas.reduce((n, a) => n + a.rps, 0)));
  setText(hud.copies.value, `${up} of ${all}`);
  setClass(hud.copies.node, 'is-bad', up < all);
  setText(hud.status, live.preview ? 'Preview, not live' : live.ok === false ? 'No signal' : 'Live');
  let title = '', text = '', timer = '', ic = 'warning';
  if (live.ok === false) { title = 'No signal'; text = 'The screen can\u2019t reach the cluster'; }
  else if (bad) {
    const a = live.areas[bad.d.id];
    title = `${bad.en} is ${a.status === 'down' ? 'down' : 'in trouble'}`;
    text = a.status === 'down' ? 'Users can\u2019t get in'
      : a.up === a.pods.length && a.pods.some((pod) => pod.restarts) ? 'It crashed and restarted' : `${a.up} of ${a.pods.length} copies running`;
    timer = clock(a.incident.seconds + (now - live.at) / 1000);
  } else if (back) {
    title = `${back.en} is back`; text = `It took ${clock(live.areas[back.d.id].incident.seconds)}`; ic = 'happiness';
  }
  if (title) {
    if (hud.alertIcon.dataset.ic !== ic) { hud.alertIcon.dataset.ic = ic; hud.alertIcon.replaceChildren(svg(icon(ic))); }
    setText(hud.title, title); setText(hud.text, text); setText(hud.timer, timer);
    hud.timer.hidden = !timer;
    setClass(hud.alert, 'good', !bad && live.ok !== false);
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
  if (bad) { S.focus = bad.d.id; S.hold = 12; }
  else if ((S.hold -= step) < 0) S.focus = null;
  moveCamera(step, elapsed);

  const zones = [];
  for (const p of S.posts) {
    const a = live.areas[p.d.id];
    if (!a) continue;
    // A crashed app restarts and looks fine for a minute, so it stays grey until the incident is over.
    p.struck = a.status === 'down' || (!!p.struck && !!a.incident?.open);
    const down = p.struck, hurt = a.status === 'trouble' && a.up < a.pods.length;
    S.drain(p.d.id, down ? 1 : hurt ? 0.5 : 0, step);
    const want = down ? RUSH_CARS : Math.min(1, a.rps / RUSH_RPS) * RUSH_CARS * 0.7;
    p.cars += Math.sign(want - p.cars) * Math.min(Math.abs(want - p.cars), Math.min(0.3, dt) * (want > p.cars ? 45 : 16));
    zones.push({ x: p.d.x, z: p.d.z, radius: p.d.radius, extra: Math.round(p.cars), speed: down || hurt ? 0.45 : 1 - 0.45 * Math.min(1, a.rps / RUSH_RPS), hold: down });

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
    const px = (S.v.x + 1) / 2 * innerWidth / z, py = Math.max((1 - S.v.y) / 2 * innerHeight / z, 76 + p.post.offsetHeight);
    p.post.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px) translate(-50%, -100%)`;
  }
  ctx.world.traffic.api?.setZones?.(zones);
}
