#!/usr/bin/env bash
# Shows Zeno's words on the city screen. It changes nothing in the cluster.
# Usage: say.sh <watching|looking|found|fixed> "text"      say.sh clear
set -euo pipefail
FILE="$(cd "$(dirname "$0")/.." && pwd)/stage/zeno.json"
case "${1:-}" in
  clear) rm -f "$FILE"; echo "cleared"; exit 0 ;;
  watching|looking|found|fixed) ;;
  *) echo 'Usage: say.sh <watching|looking|found|fixed> "text", or: say.sh clear' >&2; exit 2 ;;
esac
[ -n "${2:-}" ] || { echo "Missing text." >&2; exit 2; }
jq -n --arg mood "$1" --arg text "$2" '{mood: $mood, text: $text[0:260], at: now}' > "$FILE.tmp"
mv "$FILE.tmp" "$FILE"
echo "on screen"
