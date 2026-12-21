#!/usr/bin/env bash
# Back to healthy: restores every neighborhood to the git baseline in app-repo. Idempotent.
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
HERE="$(cd "$(dirname "$0")" && pwd)"
if [ -n "${APP_REPO:-}" ]; then
  DIR="$APP_REPO"
elif [ -d "$HERE/../app-repo/k8s" ]; then
  DIR="$(cd "$HERE/../app-repo" && pwd)"          # layout: pune-chaos-demo/{breaks,app-repo}
else
  DIR="$(cd "$HERE/../.." && pwd)/app-repo"        # layout: pune-chaos-demo/handoff/breaks
fi

$K -n hinjewadi delete pod hinjewadi-load --ignore-not-found --wait=true >/dev/null
$K apply -k "$DIR/k8s" >/dev/null
# kubectl apply does not remove fields missing from the manifest, so restore these explicitly
$K -n hinjewadi patch deploy/hinjewadi --type=strategic -p '{"spec":{"strategy":{"type":"RollingUpdate","rollingUpdate":{"maxSurge":"25%","maxUnavailable":"25%"}}}}' >/dev/null
$K -n hinjewadi patch deploy/hinjewadi --type=json -p '[{"op":"replace","path":"/spec/template/spec/containers/0/readinessProbe/httpGet/path","value":"/healthz"},{"op":"replace","path":"/spec/template/spec/containers/0/image","value":"pune-app:demo"}]' >/dev/null
$K -n hinjewadi patch svc/hinjewadi --type=json -p '[{"op":"replace","path":"/spec/ports/0/targetPort","value":8080}]' >/dev/null
for ns in hinjewadi kothrud koregaon-park; do
  $K -n "$ns" create configmap cache-config --from-literal=CACHE_MAX_ENTRIES=1000 --dry-run=client -o yaml | $K apply -f - >/dev/null
  $K -n "$ns" rollout restart deploy/"$ns" >/dev/null
done
for ns in hinjewadi kothrud koregaon-park; do
  $K -n "$ns" rollout status deploy/"$ns" --timeout=90s >/dev/null
  for i in $(seq 1 60); do
    n=$($K -n "$ns" get pods -l app="$ns" -o json | jq '[.items[] | select(.metadata.deletionTimestamp!=null)] | length')
    [ "$n" = 0 ] && break
    sleep 1
  done
done
# wait for Prometheus to clear HinjewadiUnhealthy
st="?"
for i in $(seq 1 45); do
  st=$($K -n monitoring exec deploy/prometheus -- wget -qO- http://localhost:9090/api/v1/alerts 2>/dev/null | jq -r '[.data.alerts[] | select(.labels.alertname=="HinjewadiUnhealthy")] | length' 2>/dev/null || echo 1)
  [ "$st" = "0" ] && break
  sleep 2
done
echo "reset: all neighborhoods restored (HinjewadiUnhealthy active=$st)"
