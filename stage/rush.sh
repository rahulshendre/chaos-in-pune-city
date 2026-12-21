#!/bin/bash
# Breaks Hinjewadi: ships a bad config, then sends the morning rush.
# Usage: rush.sh [requests per second, default 160]
set -euo pipefail
source "$(dirname "$0")/lib.sh"
RPS="${1:-160}"
set_cache 0
k create namespace commuters --dry-run=client -o yaml | k apply -f - >/dev/null
k -n commuters delete pod morning-rush --ignore-not-found --grace-period=0 --force >/dev/null 2>&1
k -n commuters run morning-rush --image=pune-app:demo --image-pull-policy=IfNotPresent --restart=Never \
  --env="RPS=$RPS" --command -- python -u -c '
import os, threading, time, urllib.request
rps = float(os.environ["RPS"]); workers = 16
def drive():
    while True:
        t = time.time()
        try: urllib.request.urlopen("http://hinjewadi.hinjewadi/", timeout=2).read()
        except Exception: pass
        time.sleep(max(0, workers / rps - (time.time() - t)))
for _ in range(workers): threading.Thread(target=drive).start()
' >/dev/null
echo "Rush hour started in Hinjewadi at $RPS users per second."
