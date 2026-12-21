"""Pune neighborhood service: tiny HTTP app with an in-memory LRU cache."""
import os, threading, time
from collections import OrderedDict
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler

NAME = os.environ.get("NEIGHBORHOOD", "pune")
MAX = int(os.environ.get("CACHE_MAX_ENTRIES", "1000"))
CHUNK = b"x" * (int(os.environ.get("CHUNK_KB", "16")) * 1024)

cache = OrderedDict()
lock = threading.Lock()
seq = 0
stats = {"requests": 0, "errors": 0}
started = time.time()


def mem_bytes():
    for p in ("/sys/fs/cgroup/memory.current", "/sys/fs/cgroup/memory/memory.usage_in_bytes"):
        try:
            return int(open(p).read())
        except OSError:
            pass
    return 0


def mem_limit():
    for p in ("/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes"):
        try:
            v = open(p).read().strip()
            return 0 if v == "max" else int(v)
        except (OSError, ValueError):
            pass
    return 0


LIMIT = mem_limit()
SICK_AT = 0.85 * LIMIT  # near the limit the service starts failing requests (5xx)


def remember():
    """Cache the request. Returns False if the cache can't take it (MemoryError)."""
    global seq
    with lock:
        seq += 1
        key = seq if MAX == 0 else seq % 1000003  # unbounded: always a new key
        try:
            cache[key] = bytearray(CHUNK)
        except MemoryError:
            return False
        cache.move_to_end(key)
        if MAX > 0:
            while len(cache) > MAX:
                cache.popitem(last=False)
    return True


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, body, ctype="text/plain"):
        data = body.encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/healthz":
            return self.send(200, "ok\n")
        if path == "/metrics":
            with lock:
                n = len(cache)
            body = (
                f'# TYPE pune_requests_total counter\npune_requests_total{{neighborhood="{NAME}"}} {stats["requests"]}\n'
                f'# TYPE pune_errors_total counter\npune_errors_total{{neighborhood="{NAME}"}} {stats["errors"]}\n'
                f'# TYPE pune_cache_entries gauge\npune_cache_entries{{neighborhood="{NAME}"}} {n}\n'
                f'# TYPE pune_cache_max_entries gauge\npune_cache_max_entries{{neighborhood="{NAME}"}} {MAX}\n'
                f'# TYPE pune_memory_bytes gauge\npune_memory_bytes{{neighborhood="{NAME}"}} {mem_bytes()}\n'
            )
            return self.send(200, body, "text/plain; version=0.0.4")
        if path == "/":
            stats["requests"] += 1
            if SICK_AT and mem_bytes() > SICK_AT:
                stats["errors"] += 1
                remember()
                return self.send(503, f"{NAME} is overloaded\n")
            if remember():
                return self.send(200, f"Namaskar from {NAME}! cache={len(cache)}\n")
            stats["errors"] += 1
            return self.send(500, "cache error: out of memory\n")
        self.send(404, "not found\n")


if __name__ == "__main__":
    print(f"{NAME} up: CACHE_MAX_ENTRIES={MAX}", flush=True)
    ThreadingHTTPServer(("0.0.0.0", 8080), H).serve_forever()
