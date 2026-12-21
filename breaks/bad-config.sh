#!/usr/bin/env bash
# Hinjewadi gets a config value the app cannot parse -> crash on startup.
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
$K -n hinjewadi create configmap cache-config --from-literal=CACHE_MAX_ENTRIES=1O00 --dry-run=client -o yaml | $K apply -f - >/dev/null
$K -n hinjewadi rollout restart deploy/hinjewadi >/dev/null
$K -n hinjewadi patch deploy/hinjewadi -p '{"spec":{"strategy":{"type":"Recreate","rollingUpdate":null}}}' >/dev/null
echo "break: applied to hinjewadi"
