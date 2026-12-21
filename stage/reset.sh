#!/bin/bash
# Puts the city back to healthy. Safe to run any time.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
k -n commuters delete pod morning-rush --ignore-not-found --grace-period=0 --force >/dev/null 2>&1 || true
k delete namespace commuters --ignore-not-found --wait=false >/dev/null 2>&1
k apply -k "$ROOT/app-repo/k8s" >/dev/null
# apply leaves fields alone that the manifest does not mention, and some failures change the strategy
k -n hinjewadi patch deploy/hinjewadi -p '{"spec":{"strategy":{"type":"RollingUpdate","rollingUpdate":{"maxSurge":"25%","maxUnavailable":"25%"}}}}' >/dev/null
set_cache 1000
k wait --for=delete namespace/commuters --timeout=60s >/dev/null 2>&1 || true
echo "Pune is healthy."
