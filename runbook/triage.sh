#!/usr/bin/env bash
# Prints everything needed to look at one neighborhood, in one go. Read-only.
# Usage: triage.sh [namespace, default hinjewadi]
NS="${1:-hinjewadi}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
k() { kubectl --kubeconfig "$ROOT/.kubeconfig" --context kind-pune --request-timeout=8s "$@" 2>&1; }
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
k -n "$NS" get deploy,rs,pods -o wide > "$T/1-workloads" &
k -n "$NS" get pods -o json | jq -r '.items[] | .metadata.name as $n | .status.containerStatuses[]? | "\($n) ready=\(.ready) restarts=\(.restartCount) state=\(.state|tojson) last=\(.lastState|tojson)"' > "$T/2-container-states" &
k -n "$NS" get deploy "$NS" -o json | jq '{replicas: .spec.replicas, strategy: .spec.strategy.type, containers: [.spec.template.spec.containers[] | {image, env, envFrom, resources, readinessProbe, livenessProbe, ports}], conditions: [.status.conditions[]? | {type, status, reason, message}]}' > "$T/3-deployment" &
k -n "$NS" get svc "$NS" -o json | jq '{selector: .spec.selector, ports: .spec.ports}' > "$T/4-service" &
k -n "$NS" get endpointslices -o json | jq -c '.items[] | {ports, endpoints: [.endpoints[]? | {addresses, ready: .conditions.ready, pod: .targetRef.name}]}' > "$T/5-endpoints" &
k -n "$NS" get configmaps -o json | jq '.items[] | select(.metadata.name != "kube-root-ca.crt") | {name: .metadata.name, data, last_applied: (.metadata.annotations["kubectl.kubernetes.io/last-applied-configuration"] // "{}" | fromjson | .data)}' > "$T/6-configmaps" &
k -n "$NS" get events --sort-by=.lastTimestamp | tail -15 > "$T/7-events" &
k -n "$NS" logs -l "app=$NS" --all-containers --prefix --tail=12 > "$T/8-logs" &
(for p in $(k -n "$NS" get pods -o name); do echo "== $p"; k -n "$NS" logs "$p" --previous --tail=8; done) > "$T/9-previous-logs" &
wait
for f in "$T"/*; do echo "### ${f##*/}"; cat "$f"; echo; done
