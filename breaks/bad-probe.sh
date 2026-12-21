#!/usr/bin/env bash
# Hinjewadi readiness probe checks a path that does not exist -> pods never Ready.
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
$K -n hinjewadi patch deploy/hinjewadi --type=json -p '[{"op":"replace","path":"/spec/template/spec/containers/0/readinessProbe/httpGet/path","value":"/ready"}]' >/dev/null
$K -n hinjewadi patch deploy/hinjewadi -p '{"spec":{"strategy":{"type":"Recreate","rollingUpdate":null}}}' >/dev/null
echo "break: applied to hinjewadi"
