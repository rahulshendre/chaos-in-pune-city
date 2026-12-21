ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# On the Mac the cluster has its own kubeconfig, so other clusters stay out of reach.
if [ -f "$ROOT/.kubeconfig" ]; then export KUBECONFIG="$ROOT/.kubeconfig"; fi
k() { kubectl --context kind-pune "$@"; }
set_cache() {
  k -n hinjewadi patch configmap cache-config --type merge -p "{\"data\":{\"CACHE_MAX_ENTRIES\":\"$1\"}}" >/dev/null
  # Kubernetes refuses a second restart within the same second.
  k -n hinjewadi rollout restart deploy/hinjewadi >/dev/null 2>&1 || { sleep 2; k -n hinjewadi rollout restart deploy/hinjewadi >/dev/null; }
  k -n hinjewadi rollout status deploy/hinjewadi --timeout=90s >/dev/null
}
