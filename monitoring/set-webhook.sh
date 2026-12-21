#!/usr/bin/env bash
# Usage: set-webhook.sh   Prompts for the webhook URL and token and saves them in Secret alert-webhook.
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
# Reads the webhook URL and token without echoing them, stores them only in
# Secret monitoring/alert-webhook (keys: url, token), then reloads Alertmanager if it exists.
printf 'Webhook URL: ' >&2
IFS= read -rs WEBHOOK_URL
echo >&2
printf 'Webhook token: ' >&2
IFS= read -rs WEBHOOK_TOKEN
echo >&2
if [ -z "$WEBHOOK_URL" ] || [ -z "$WEBHOOK_TOKEN" ]; then
  echo "ERROR: URL and token must both be non-empty; nothing saved." >&2
  exit 1
fi
$K create namespace monitoring --dry-run=client -o yaml | $K apply -f - >/dev/null
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
chmod 700 "$TMP"
printf '%s' "$WEBHOOK_URL" > "$TMP/url"
printf '%s' "$WEBHOOK_TOKEN" > "$TMP/token"
unset WEBHOOK_URL WEBHOOK_TOKEN
$K -n monitoring create secret generic alert-webhook --from-file=url="$TMP/url" --from-file=token="$TMP/token" --dry-run=client -o yaml | $K apply -f - >/dev/null
rm -rf "$TMP"
if $K -n monitoring get deploy alertmanager >/dev/null 2>&1; then
  $K -n monitoring rollout restart deploy/alertmanager >/dev/null
  $K -n monitoring rollout status deploy/alertmanager --timeout=90s >/dev/null
fi
echo "saved"
