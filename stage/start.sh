#!/bin/bash
# Checks everything the show needs, starts the city server and opens the slides and the city.
# Usage: start.sh [--check]      --check only checks and opens nothing.
source "$(dirname "$0")/lib.sh"
URL="http://127.0.0.1:8088"
CITY="$URL/sim/?stage=1&menu=0&time=16.78&quality=high&perfguard=0"
bad=0
ok()   { printf '  ok    %s\n' "$1"; }
fail() { printf '  FIX   %s\n' "$1"; bad=1; }

lim() { perl -e '$t=shift; $p=fork; if(!$p){exec @ARGV} $SIG{ALRM}=sub{kill 9,$p; exit 124}; alarm $t; waitpid $p,0; exit($?>>8)' "$@"; }
dok() { lim 8 docker info >/dev/null 2>&1; }
wdok() { local end=$(( $(date +%s) + $1 )); while [ "$(date +%s)" -lt "$end" ]; do dok && return 0; sleep 2; done; return 1; }
if ! dok; then
  echo "  ..    Docker is off, starting it"
  open -a Docker
  wdok 60
fi
if ! dok; then
  echo "  ..    Docker does not answer, restarting it"
  lim 200 docker desktop restart >/dev/null 2>&1
  wdok 90
fi
if dok; then ok "Docker is running"; else fail "Docker is not running. Open Docker Desktop, wait a minute, run this again."; exit 1; fi
lim 30 docker start pune-control-plane >/dev/null 2>&1
for i in $(seq 1 45); do k get --raw /readyz --request-timeout=3s >/dev/null 2>&1 && break; sleep 2; done
if k get --raw /readyz --request-timeout=5s >/dev/null 2>&1; then ok "The cluster answers"; else fail "The cluster does not answer. Wait a minute and run this again."; exit 1; fi
k wait --for=condition=available deploy --all -n hinjewadi --timeout=60s >/dev/null 2>&1
k wait --for=condition=available deploy --all -n kothrud --timeout=60s >/dev/null 2>&1
k wait --for=condition=available deploy --all -n koregaon-park --timeout=60s >/dev/null 2>&1
k wait --for=condition=available deploy --all -n monitoring --timeout=90s >/dev/null 2>&1
for i in $(seq 1 20); do curl -s -m 3 -o /dev/null http://127.0.0.1:8088/ && k -n monitoring get --raw "/api/v1/namespaces/monitoring/services/prometheus:9090/proxy/-/ready" >/dev/null 2>&1 && break; sleep 3; done

up=$(k get deploy -A --request-timeout=5s -o json | jq '[.items[] | select(.metadata.namespace | IN("hinjewadi","kothrud","koregaon-park")) | .status.availableReplicas // 0] | add')
if [ "$up" = 6 ]; then ok "6 of 6 app copies are running"; else fail "$up of 6 app copies are running. Run: bash $ROOT/stage/reset.sh"; fi
cache=$(k -n hinjewadi get configmap cache-config -o jsonpath='{.data.CACHE_MAX_ENTRIES}')
if [ "$cache" = 1000 ]; then ok "The cache limit is 1000"; else fail "The cache limit is $cache. Run: bash $ROOT/stage/reset.sh"; fi
setup=$(k -n hinjewadi get deploy hinjewadi -o jsonpath='{.spec.template.spec.containers[0].image} {.spec.strategy.type} {.spec.template.spec.containers[0].readinessProbe.httpGet.path}' 2>/dev/null)
port=$(k -n hinjewadi get svc hinjewadi -o jsonpath='{.spec.ports[0].targetPort}' 2>/dev/null)
if [ "$setup $port" = "pune-app:demo RollingUpdate /healthz 8080" ]; then ok "Hinjewadi has no leftovers from practice"; else fail "Hinjewadi still has a practice break in it ($setup $port). Run: bash $ROOT/stage/reset.sh"; fi
if k -n commuters get pod morning-rush >/dev/null 2>&1; then fail "The rush is still running. Run: bash $ROOT/stage/reset.sh"; else ok "No rush is running"; fi
alerts=$(k get --raw /api/v1/namespaces/monitoring/services/prometheus:9090/proxy/api/v1/alerts --request-timeout=5s 2>/dev/null | jq '.data.alerts | length')
if [ "$alerts" = 0 ]; then ok "Prometheus answers and no alert is active"; else fail "Prometheus: ${alerts:-no answer}. Wait a minute after a reset, then run this again."; fi

if [ "$1" != "--check" ] && ! curl -sf -m 3 "$URL/state" >/dev/null; then
  nohup python3 "$ROOT/stage/city/server.py" >"$ROOT/stage/server.log" 2>&1 &
  sleep 5
fi
if [ "$(curl -s -m 3 "$URL/state" | jq -r .ok 2>/dev/null)" = true ]; then ok "The city server sees the cluster"; else fail "The city server does not answer. Run this without --check."; fi
if curl -sf -m 3 -o /dev/null "$URL/sim/"; then ok "The 3D city is there"; else fail "The 3D city is missing. Backup: $URL/3d/"; fi

if curl -s -m 6 -o /dev/null https://www.apple.com/library/test/success.html; then ok "The internet works"; else fail "No internet. Zeno needs it. Connect to your phone's hotspot."; fi
if pmset -g batt | grep -q "AC Power"; then ok "The charger is in"; else fail "Plug in the charger."; fi
free=$(df -g /System/Volumes/Data | awk 'END{print $4}')
if [ "$free" -ge 8 ]; then ok "$free GB of disk free"; else fail "Only $free GB of disk free. Restart the Mac."; fi
if pgrep -xq "Brave Browser"; then fail "Brave is open and slows the city down. Quit Brave."; else ok "Brave is closed"; fi
load=$(sysctl -n vm.loadavg | awk '{print int($2)}')
if [ "$load" -lt 12 ]; then ok "The Mac is not busy"; else fail "The Mac is busy (load $load). Close other apps."; fi

if [ "$1" != "--check" ]; then
  "$ROOT/runbook/say.sh" clear >/dev/null
  nohup caffeinate -dis -t 21600 >/dev/null 2>&1 &
  # The show has its own Chrome profile: no extensions, no toolbar, and never two city windows.
  PROFILE="$ROOT/stage/.chrome"
  pkill -f -- "--user-data-dir=$PROFILE" && sleep 3
  show() { open -na "Google Chrome" --args --user-data-dir="$PROFILE" --no-first-run --no-default-browser-check --hide-crash-restore-bubble --remote-debugging-port=9333 --app="$1"; }
  opened() { for _ in $(seq 40); do curl -s -m 2 http://127.0.0.1:9333/json/list | jq -e --arg u "$1" 'any(.[]; .type == "page" and (.url | contains($u)) and .title != "")' >/dev/null 2>&1 && return 0; sleep 1; done; return 1; }
  show "file://$ROOT/deck/chaos-in-pune-city.html"
  if opened chaos-in-pune-city.html; then ok "The slides are open"; else fail "The slides did not open. Run this again."; fi
  show "$CITY"
  if opened 8088/sim; then ok "The city is open"; else fail "The city did not open. Run this again."; fi
fi
echo
if [ "$bad" = 0 ]; then echo "Ready. In Grok Bot, type: Zeno, go live."; else echo "Fix the lines marked FIX, then run this again."; fi
exit $bad
