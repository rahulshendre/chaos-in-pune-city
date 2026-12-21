#!/bin/bash
# Prints one JSON line with the state of each area.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
k get pods -A -o json | python3 -I -c '
import json, sys
areas = {a: {"ready": 0, "pods": 0, "restarts": 0, "reason": ""} for a in ("hinjewadi", "kothrud", "koregaon-park")}
for p in json.load(sys.stdin)["items"]:
    a = areas.get(p["metadata"]["namespace"])
    if a is None or p["metadata"].get("deletionTimestamp"): continue
    a["pods"] += 1
    for c in p["status"].get("containerStatuses", []):
        a["ready"] += c["ready"]; a["restarts"] += c["restartCount"]
        s = c["state"].get("waiting") or c["state"].get("terminated") or c.get("lastState", {}).get("terminated") or {}
        a["reason"] = s.get("reason", "") or a["reason"]
for a in areas.values(): a["healthy"] = a["ready"] == a["pods"] > 0
print(json.dumps(areas))
'
