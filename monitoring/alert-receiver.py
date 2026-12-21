#!/usr/bin/env python3
"""Local alert webhook receiver: appends each POST body as one JSON line to alerts.log."""
import json, os, time
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler

LOG = os.environ.get("ALERTS_LOG") or os.path.join(os.path.expanduser("~"), "pune-chaos-demo", "monitoring", "alerts.log")

class H(BaseHTTPRequestHandler):
    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        try:
            payload = json.loads(body)
        except ValueError:
            payload = {"raw": body.decode(errors="replace")}
        with open(LOG, "a") as f:
            f.write(json.dumps({"received_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "payload": payload}) + "\n")
        names = [a.get("labels", {}).get("alertname") + ":" + a.get("status", "") for a in payload.get("alerts", [])] if isinstance(payload, dict) else []
        print(time.strftime("%H:%M:%S"), "received", names, flush=True)
        self.send_response(200); self.end_headers()

    def do_GET(self):
        self.send_response(200); self.end_headers(); self.wfile.write(b"ok\n")

    def log_message(self, *a):
        pass

if __name__ == "__main__":
    print("alert receiver on 0.0.0.0:9099 ->", LOG, flush=True)
    ThreadingHTTPServer(("0.0.0.0", 9099), H).serve_forever()
