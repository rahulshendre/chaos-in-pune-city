"""Serves the city screen and the live state of the pune cluster on http://127.0.0.1:8088."""
import json, os, signal, subprocess, sys, threading, time, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
PORT, PROXY = 8088, 8089
TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json", ".css": "text/css",
         ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml", ".wasm": "application/wasm"}
# The built city asks for its pictures under /assets/, whatever folder it is served from.
STATIC = {"/3d/": "../city3d", "/sim/": "../simcity/dist", "/assets/": "../simcity/dist/assets"}
AREAS = ("kothrud", "hinjewadi", "koregaon-park")
# The keys of the city screen. Every one runs a fixed script, nothing from the request is passed on.
ACTIONS = {"r": "stage/rush.sh", "1": "breaks/bad-config.sh", "2": "breaks/bad-service-port.sh", "3": "breaks/bad-image.sh",
           "4": "breaks/bad-probe.sh", "0": "stage/reset.sh"}
PAGES = ("http://127.0.0.1:8088", "http://127.0.0.1:5180", "http://127.0.0.1:5183")

pool = ThreadPoolExecutor(12)
state = {"ok": False, "areas": {}}
seen, unready_since, probe_fails, incidents, good_since, wanted = {}, {}, {}, {}, {}, {}


def get(path, timeout=1.5):
    with urllib.request.urlopen(f"http://127.0.0.1:{PROXY}{path}", timeout=timeout) as r:
        return r.read().decode()


def metrics(ns, pod):
    try:
        text = get(f"/api/v1/namespaces/{ns}/pods/{pod}:8080/proxy/metrics")
    except (OSError, urllib.error.URLError):
        return {}
    return {l.split("{")[0]: float(l.split()[-1]) for l in text.splitlines() if l and l[0] != "#"}


def probe(ns):
    try:
        get(f"/api/v1/namespaces/{ns}/services/{ns}:80/proxy/")
        return True
    except (OSError, urllib.error.URLError):
        return False


def replicas():
    """How many copies each area should have."""
    try:
        items = json.loads(get("/apis/apps/v1/deployments"))["items"]
    except (OSError, urllib.error.URLError):
        return {}
    return {d["metadata"]["namespace"]: d["spec"].get("replicas", 1) for d in items if d["metadata"]["name"] == d["metadata"]["namespace"]}


def to_bytes(q):
    units = {"Ki": 2**10, "Mi": 2**20, "Gi": 2**30}
    return float(q[:-2]) * units[q[-2:]] if q[-2:] in units else float(q or 0)


def poll():
    now = time.time()
    counted = pool.submit(replicas)
    items = [p for p in json.loads(get("/api/v1/pods", 6))["items"]
             if p["metadata"]["namespace"] in AREAS and not p["metadata"].get("deletionTimestamp")]
    probes = {a: pool.submit(probe, a) for a in AREAS}
    stats = {p["metadata"]["uid"]: pool.submit(metrics, p["metadata"]["namespace"], p["metadata"]["name"]) for p in items}
    wanted.update(counted.result())
    areas = {}
    for a in AREAS:
        pods, rps, eps, trouble = [], 0.0, 0.0, False
        for p in sorted((p for p in items if p["metadata"]["namespace"] == a), key=lambda p: p["metadata"]["creationTimestamp"] + p["metadata"]["name"]):
            uid, m = p["metadata"]["uid"], stats[p["metadata"]["uid"]].result()
            cs = (p["status"].get("containerStatuses") or [{}])[0]
            ready = bool(cs.get("ready"))
            limit = to_bytes(p["spec"]["containers"][0].get("resources", {}).get("limits", {}).get("memory", "0"))
            mem = m.get("pune_memory_bytes", 0) / limit if limit else 0
            if m:
                t, req, err = seen.get(uid, (now, m["pune_requests_total"], m["pune_errors_total"]))
                if now > t and m["pune_requests_total"] >= req:
                    rps += (m["pune_requests_total"] - req) / (now - t)
                    eps += (m["pune_errors_total"] - err) / (now - t)
                seen[uid] = (now, m["pune_requests_total"], m["pune_errors_total"])
            if ready:
                unready_since.pop(uid, None)
            else:
                unready_since.setdefault(uid, now)
            died = cs.get("lastState", {}).get("terminated", {}).get("finishedAt")
            recent_crash = bool(died) and now - datetime.fromisoformat(died).timestamp() < 120
            trouble |= recent_crash or mem > 0.85 or (not ready and now - unready_since[uid] > 8)
            pods.append({"id": uid, "ready": ready, "mem": round(min(mem, 1), 3), "restarts": cs.get("restartCount", 0)})
        probe_fails[a] = 0 if probes[a].result() else probe_fails.get(a, 0) + 1
        # While copies are being replaced there are more or fewer pods than copies. Show one bar per copy, newest ready pods first.
        want = wanted.get(a, len(pods))
        best = [i for _, i in sorted(((p["ready"], i) for i, p in enumerate(pods)), reverse=True)[:want]]
        pods = [pods[i] for i in sorted(best)]
        pods += [{"id": f"{a}-{i}", "ready": False, "mem": 0, "restarts": 0} for i in range(len(pods), want)]
        up = sum(p["ready"] for p in pods)
        down = up == 0 or probe_fails[a] >= 2
        trouble |= down or eps > 1
        inc = incidents.get(a)
        if trouble:
            good_since.pop(a, None)
            if not inc or inc["ended"]:
                incidents[a] = {"started": now, "ended": None}
        elif inc and not inc["ended"]:
            if now - good_since.setdefault(a, now) > 4:
                inc["ended"] = good_since[a]
        inc = incidents.get(a)
        areas[a] = {"pods": pods, "up": up, "rps": round(rps, 1), "eps": round(eps, 1),
                    "status": "down" if down else "trouble" if inc and not inc["ended"] else "ok",
                    "incident": inc and {"seconds": (inc["ended"] or now) - inc["started"], "open": not inc["ended"],
                                         "ago": now - inc["ended"] if inc["ended"] else 0}}
    return {"ok": True, "areas": areas}


def loop():
    global state
    while True:
        t = time.time()
        try:
            state = poll()
        except Exception as e:
            state = {"ok": False, "areas": {}, "error": str(e)}
        time.sleep(max(0.2, 1 - (time.time() - t)))


def zeno():
    """What Zeno last said with runbook/say.sh, or None."""
    try:
        said = json.load(open(os.path.join(ROOT, "stage", "zeno.json")))
        if said["mood"] == "watching" and time.time() - os.path.getmtime(os.path.join(ROOT, "stage", ".armed")) > 10:
            return None  # wait-for-alert.sh is not running, so nobody is watching
        return {"mood": said["mood"], "text": said["text"], "at": said["at"]} if time.time() - said["at"] < 3600 else None
    except (OSError, ValueError, KeyError):
        return None


action = {"key": None, "status": "idle", "at": 0}
action_lock = threading.Lock()


def act(key):
    """Runs one stage script in the background. Only one at a time."""
    with action_lock:
        if action["status"] == "running":
            return False
        action.update(key=key, status="running", at=time.time())

    def work():
        env = {**os.environ, "KUBECONFIG": os.path.join(ROOT, ".kubeconfig")}
        with open(os.path.join(ROOT, "stage", "last-run.log"), "a") as log:
            log.write(f"{datetime.now():%H:%M:%S} key {key}: {ACTIONS[key]}\n")
            log.flush()
            try:
                code = subprocess.run(["bash", os.path.join(ROOT, ACTIONS[key])], env=env, stdout=log, stderr=log, timeout=150).returncode
            except subprocess.TimeoutExpired:
                code = -1
        action.update(status="done" if code == 0 else "failed", at=time.time())

    threading.Thread(target=work, daemon=True).start()
    return True


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        if self.path == "/state":
            body, kind = json.dumps({**state, "zeno": zeno(), "action": action}).encode(), "application/json"
        elif self.path == "/":
            body, kind = open(os.path.join(HERE, "index.html"), "rb").read(), "text/html; charset=utf-8"
        elif (route := next((r for r in STATIC if self.path.startswith(r)), None)):
            base = os.path.realpath(os.path.join(HERE, STATIC[route]))
            path = os.path.realpath(os.path.join(base, unquote(self.path.split("?")[0][len(route):]) or "index.html"))
            if not path.startswith(base + os.sep) or not os.path.isfile(path):
                return self.send_error(404)
            body, kind = open(path, "rb").read(), TYPES.get(os.path.splitext(path)[1].lower(), "application/octet-stream")
        else:
            return self.send_error(404)
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


    def do_POST(self):
        key = self.path.removeprefix("/do/")
        # A web page from anywhere else cannot send this header without a preflight, which is never answered here.
        if key not in ACTIONS or self.headers.get("Origin") not in PAGES or self.headers.get("X-Stage") != "1":
            return self.send_error(403)
        self.send_response(202 if act(key) else 409)
        self.send_header("Content-Length", "0")
        self.end_headers()


def keep_proxy():
    """Runs kubectl proxy and starts it again if it dies, for example after a cluster restart."""
    while not stopping.is_set():
        procs[:] = [subprocess.Popen(["kubectl", "--kubeconfig", os.path.join(ROOT, ".kubeconfig"), "--context", "kind-pune",
                                      "proxy", "--port", str(PROXY)], stdout=subprocess.DEVNULL)]
        procs[0].wait()
        stopping.wait(1)


if __name__ == "__main__":
    stopping, procs = threading.Event(), []
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    try:
        threading.Thread(target=keep_proxy, daemon=True).start()
        threading.Thread(target=loop, daemon=True).start()
        print(f"City screen: http://127.0.0.1:{PORT}", flush=True)
        ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
    finally:
        stopping.set()
        for p in procs:
            p.terminate()
