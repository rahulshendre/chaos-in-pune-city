#!/usr/bin/env bash
# Installs Prometheus, Alertmanager, kube-state-metrics and blackbox exporter.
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

# Make sure images are on the kind node (cluster DNS can't reach some registries)
for img in prom/prometheus:v3.5.0 prom/alertmanager:v0.28.1 curlimages/curl:8.14.1 registry.k8s.io/kube-state-metrics/kube-state-metrics:v2.15.0 prom/blackbox-exporter:v0.26.0; do
  if docker exec pune-control-plane crictl inspecti "$img" >/dev/null 2>&1; then continue; fi
  docker image inspect "$img" >/dev/null 2>&1 || docker pull -q "$img" >/dev/null
  # "kind load docker-image" fails here: Docker Desktop keeps only this machine's platform of a multi-platform image
  docker save --platform "linux/$(docker version -f '{{.Server.Arch}}')" "$img" | docker exec -i pune-control-plane ctr --namespace=k8s.io images import --digests --snapshotter=overlayfs - >/dev/null
done

# Everything except Alertmanager first (this also creates the monitoring namespace)
$K apply -f "$HERE/prometheus.yaml" -f "$HERE/kube-state-metrics.yaml" -f "$HERE/blackbox.yaml"

# Alertmanager mounts Secret alert-webhook, so it must exist before Alertmanager is applied
if ! $K -n monitoring get secret alert-webhook >/dev/null 2>&1; then
  echo "ERROR: Secret monitoring/alert-webhook is missing. Run ./set-webhook.sh first, then re-run ./setup-monitoring.sh." >&2
  exit 1
fi
for key in url token; do
  if [ -z "$($K -n monitoring get secret alert-webhook -o jsonpath="{.data.$key}")" ]; then
    echo "ERROR: Secret monitoring/alert-webhook has no '$key' key. Run ./set-webhook.sh again." >&2
    exit 1
  fi
done

$K apply -f "$HERE/alertmanager.yaml"
$K -n monitoring rollout status deploy/prometheus --timeout=120s
$K -n monitoring rollout status deploy/alertmanager --timeout=120s

$K -n monitoring get pods
