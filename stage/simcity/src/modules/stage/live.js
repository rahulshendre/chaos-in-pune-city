const URL_STATE = '/state';

/** Polls the cluster state served by stage/city/server.py. `?preview=ok|rush|down|back` fakes it. */
export function createLive(preview) {
  // One slow answer is not an outage, so wait a few seconds before the screen says so.
  const lost = () => performance.now() - live.at > 15000;
  const live = { ok: null, at: 0, areas: {}, zeno: null, action: null, preview };
  let shown = null, born = 0;

  function fake() {
    const pod = (mem, ready = true) => ({ id: `p${mem}`, ready, mem, restarts: ready ? 0 : 3 });
    if (shown !== live.preview) { shown = live.preview; born = performance.now(); }
    const t = (performance.now() - born) / 1000;
    const calm = { pods: [pod(0.21), pod(0.22)], up: 2, rps: 2, eps: 0, status: 'ok', incident: null };
    const hinjewadi = {
      ok: calm,
      rush: { ...calm, pods: [pod(0.68), pod(0.71)], rps: 160 },
      down: { ...calm, pods: [pod(0.97, false), pod(0.04, false)], up: 0, rps: 0, status: 'down', incident: { seconds: t, open: true, ago: 0 } },
      back: { ...calm, rps: 160, incident: { seconds: 94, open: false, ago: t } },
    }[live.preview] || calm;
    const said = {
      ok: ['watching', 'Watching Pune.'], rush: ['watching', 'Watching Pune.'],
      down: t < 6 ? ['watching', 'Watching Pune.'] : t < 14 ? ['looking', 'Hinjewadi just went down. Looking.']
        : ['found', 'Found it. The cache has no size limit, so both copies of the app ran out of memory. I want to put the limit back and restart the app. Say GO.'],
      back: ['fixed', 'Hinjewadi is back. Users are getting in again.'],
    }[live.preview];
    return { ok: true, areas: { kothrud: calm, hinjewadi, 'koregaon-park': calm }, zeno: said && { mood: said[0], text: said[1], at: 0 }, action: null };
  }

  async function pull() {
    try {
      const s = live.preview ? fake() : await (await fetch(URL_STATE, { signal: AbortSignal.timeout(2500) })).json();
      live.ok = s.ok || !lost();
      live.zeno = s.zeno || null;
      live.action = s.action || null;
      if (s.ok) { live.areas = s.areas; live.at = performance.now(); }
    } catch {
      if (lost()) live.ok = false;
    }
    setTimeout(pull, live.preview ? 250 : 1000);
  }
  pull();
  return live;
}
