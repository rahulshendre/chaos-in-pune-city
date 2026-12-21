#!/usr/bin/env bash
# Compact JSON per neighborhood: {"hinjewadi": {"healthy": true, "memory_pct": 23}, ...}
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
out="{}"
for ns in hinjewadi kothrud koregaon-park; do
  maxpct=0; bad=0
  pods=$($K -n "$ns" get pods -l app="$ns" -o json)
  ready=$(echo "$pods" | jq '[.items[] | select(.metadata.deletionTimestamp==null and .status.phase=="Running" and ([.status.containerStatuses[]?.ready] | all))] | length')
  [ "$ready" -lt 2 ] && bad=1
  for p in $(echo "$pods" | jq -r '.items[] | select(.metadata.deletionTimestamp==null and .status.phase=="Running") | .metadata.name'); do
    m=$($K -n "$ns" exec "$p" -- python -c "$METRICS" 2>/dev/null || echo "0 0")
    pct=$(( ${m% *} * 100 / 134217728 ))
    [ "$pct" -gt "$maxpct" ] && maxpct=$pct
  done
  [ "$maxpct" -ge 80 ] && bad=1
  notre=$(echo "$pods" | jq '[.items[] | select(.metadata.deletionTimestamp==null) | select(.status.phase!="Running" or ([.status.containerStatuses[]?.ready] | all | not))] | length')
  [ "$notre" -gt 0 ] && bad=1
  code=$($K -n "$ns" exec deploy/"$ns" -- python -c "import urllib.request as u
try: print(u.urlopen('http://$ns/', timeout=3).status)
except Exception as e: print(getattr(e, 'code', 0))" 2>/dev/null || echo 0)
  [ "$code" = 200 ] || bad=1
  healthy=true; [ "$bad" = 1 ] && healthy=false
  out=$(echo "$out" | jq -c --arg ns "$ns" --argjson h "$healthy" --argjson p "$maxpct" '.[$ns] = {healthy: $h, memory_pct: $p}')
done
echo "$out"
