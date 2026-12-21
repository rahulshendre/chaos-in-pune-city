#!/usr/bin/env bash
# Starts the Hinjewadi incident: unbounded cache (leak) + traffic. Prints progress until sick.
set -euo pipefail
CONTEXT="${CONTEXT:-kind-pune}"
KCFG="${KUBECONFIG:-}"
args=()
while [ $# -gt 0 ]; do
  case "$1" in
    --context) CONTEXT="$2"; shift 2 ;;
    --context=*) CONTEXT="${1#*=}"; shift ;;
    --kubeconfig) KCFG="$2"; shift 2 ;;
    --kubeconfig=*) KCFG="${1#*=}"; shift ;;
    *) args+=("$1"); shift ;;
  esac
done
set -- ${args[@]+"${args[@]}"}
K="kubectl --context $CONTEXT"
[ -n "$KCFG" ] && K="kubectl --kubeconfig $KCFG --context $CONTEXT"
METRICS='import urllib.request as u
d=u.urlopen("http://localhost:8080/metrics").read().decode().splitlines()
g=lambda k: [l.split()[-1] for l in d if l.startswith(k)][0]
print(g("pune_memory_bytes"), g("pune_errors_total"))'

echo "break: setting hinjewadi CACHE_MAX_ENTRIES=0 and rolling"
$K -n hinjewadi create configmap cache-config --from-literal=CACHE_MAX_ENTRIES=0 --dry-run=client -o yaml | $K apply -f - >/dev/null
$K -n hinjewadi rollout restart deploy/hinjewadi >/dev/null
$K -n hinjewadi rollout status deploy/hinjewadi --timeout=90s >/dev/null

echo "break: starting traffic (load pod hinjewadi-load)"
$K -n hinjewadi delete pod hinjewadi-load --ignore-not-found --wait=true >/dev/null
$K -n hinjewadi run hinjewadi-load --image=curlimages/curl:8.14.1 --image-pull-policy=IfNotPresent --restart=Never \
  --command -- sh -c 'while true; do for i in 1 2 3 4; do curl -s -o /dev/null -m 2 http://hinjewadi/ & done; wait; done' >/dev/null

start=$(date +%s)
while true; do
  t=$(( $(date +%s) - start ))
  line=""; sick=0
  for p in $($K -n hinjewadi get pods -l app=hinjewadi -o json | jq -r '.items[] | select(.metadata.deletionTimestamp==null and .status.phase=="Running") | .metadata.name'); do
    m=$($K -n hinjewadi exec "$p" -- python -c "$METRICS" 2>/dev/null || echo "0 0")
    mem=${m% *}; err=${m#* }
    pct=$(( ${mem%.*} * 100 / 134217728 ))
    line="$line  ${p##*-}=${pct}%"
    if [ "$pct" -ge 80 ] || [ "${err%.*}" -gt 0 ]; then sick=1; fi
  done
  restarts=$($K -n hinjewadi get pods -l app=hinjewadi -o json | jq -r '.items[] | select(.metadata.deletionTimestamp==null) | .status.containerStatuses[]?.restartCount' | tr ' ' '\n' | awk '{s+=$1} END{print s+0}')
  [ "$restarts" -gt 0 ] && sick=1
  echo "t+$(printf %3d $t)s hinjewadi memory:$line restarts=$restarts"
  if [ "$sick" = 1 ]; then echo "break: Hinjewadi is sick after ${t}s of load"; break; fi
  if [ "$t" -ge 180 ]; then echo "break: timeout, Hinjewadi never got sick"; exit 1; fi
  sleep 5
done
