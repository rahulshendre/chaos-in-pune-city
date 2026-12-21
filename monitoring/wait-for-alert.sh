#!/usr/bin/env bash
# Waits until HinjewadiUnhealthy fires, prints the alert, and exits 0. Read-only.
# Usage: wait-for-alert.sh [seconds, default 50]
# While it runs it refreshes stage/.armed, so the city screen knows that somebody is watching.
# Exit 3: no alert in that time, so run it again. Exit 1: Prometheus did not answer.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LIMIT="${1:-50}"
URL=/api/v1/namespaces/monitoring/services/prometheus:9090/proxy/api/v1/alerts
ARMED="$ROOT/stage/.armed"
trap 'rm -f "$ARMED"' EXIT
trap 'exit 1' TERM INT HUP
end=$(( $(date +%s) + LIMIT )); answered=0
while [ "$(date +%s)" -lt "$end" ]; do
  touch "$ARMED"
  if out=$(kubectl --kubeconfig "$ROOT/.kubeconfig" --context kind-pune --request-timeout=4s get --raw "$URL" 2>/dev/null); then
    answered=1
    hit=$(printf '%s' "$out" | jq -r '.data.alerts[] | select(.labels.alertname=="HinjewadiUnhealthy" and .state=="firing") | "FIRING since \(.activeAt): \(.annotations.description)"')
    if [ -n "$hit" ]; then echo "$hit"; exit 0; fi
  fi
  sleep 1
done
[ "$answered" = 1 ] || { echo "Prometheus did not answer." >&2; exit 1; }
echo "No alert in ${LIMIT}s."; exit 3
