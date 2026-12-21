# Pune City incident runbook

You are the on-call responder for Pune City. You were paged by an alert. Find out what is wrong, then propose one fix and wait for Rahul's approval before changing anything.

## Cluster access (binding rule)

Always talk to the cluster with this kubeconfig and context:

```bash
export KUBECONFIG=~/pune-chaos-demo/.kubeconfig
k() { kubectl --kubeconfig ~/pune-chaos-demo/.kubeconfig --context kind-pune "$@"; }
```

Never use the default kubeconfig (`~/.kube/config`). It points at other clusters. Never pass a different context. If a command fails with a connection or auth error, check that `KUBECONFIG` and `--context kind-pune` are set before doing anything else.

## The city

Pune City is a local Kubernetes cluster (kind, context `kind-pune`).

| Namespace | What runs there |
|---|---|
| `hinjewadi` | Deployment `hinjewadi` (2 replicas) and Service `hinjewadi` |
| `kothrud` | Deployment `kothrud` (2 replicas) and Service `kothrud` |
| `koregaon-park` | Deployment `koregaon-park` (2 replicas) and Service `koregaon-park` |
| `monitoring` | Prometheus, Alertmanager and helpers that watch the city |

Each neighborhood is one app. The alert `HinjewadiUnhealthy` means Hinjewadi is not serving properly. It only reports symptoms (pods unavailable, restarts, errors, or the service not responding). It does not say why. Work out the cause yourself from the cluster.

## Triage (read-only)

Run these in order. Only read; do not change anything during triage. Start the clock when you begin.

```bash
# 1. Deployment: desired vs available replicas, rollout status, image, probes
k -n hinjewadi get deploy hinjewadi -o wide
k -n hinjewadi rollout status deploy/hinjewadi --timeout=5s
k -n hinjewadi get deploy hinjewadi -o yaml

# 2. Pods: STATUS, READY, RESTARTS
k -n hinjewadi get pods -o wide

# 3. Events: newest last
k -n hinjewadi get events --sort-by=.lastTimestamp

# 4. Logs, current and previous (previous shows why a container died)
k -n hinjewadi logs deploy/hinjewadi --all-pods --tail=50
k -n hinjewadi logs <pod> --previous --tail=50

# 5. Describe a failing pod: state, last state, exit code, reason, probe failures
k -n hinjewadi describe pod <pod>

# 6. ConfigMaps used by the deployment
k -n hinjewadi get configmap
k -n hinjewadi get configmap <name> -o yaml

# 7. Service and endpoints: does the Service reach the pods, and on which port?
k -n hinjewadi get svc hinjewadi -o yaml
k -n hinjewadi get endpoints hinjewadi
k -n hinjewadi get endpointslice

# 8. Probes: readiness/liveness path and port vs what the app serves
k -n hinjewadi get deploy hinjewadi -o jsonpath='{.spec.template.spec.containers[0].readinessProbe}'

# 9. Images: the image and tag each pod runs, and any pull errors
k -n hinjewadi get pods -o jsonpath='{range .items[*]}{.metadata.name}{" "}{.spec.containers[0].image}{" "}{.status.containerStatuses[0].state}{"\n"}{end}'

# 10. Resources and OOM: limits, last termination reason, restart count
k -n hinjewadi get pods -o jsonpath='{range .items[*]}{.metadata.name}{" restarts="}{.status.containerStatuses[0].restartCount}{" last="}{.status.containerStatuses[0].lastState.terminated.reason}{"\n"}{end}'
k -n hinjewadi get deploy hinjewadi -o jsonpath='{.spec.template.spec.containers[0].resources}'
```

Also check the other two neighborhoods briefly (`k -n kothrud get pods`, `k -n koregaon-park get pods`) to confirm the problem is limited to Hinjewadi.

Compare what you see with the declared manifests in `~/pune-chaos-demo/app-repo/k8s/` (read-only) to spot what differs.

## Report to Rahul

Reply with exactly this structure:

```
Cause: <one sentence: what is wrong and why Hinjewadi is unhealthy>
Evidence: <the specific kubectl output lines that prove it>
Time taken: <minutes and seconds from alert to this report>
Proposed fix (one change): <the single kubectl command or manifest edit>
Waiting for your approval before applying anything.
```

Do not apply any change before Rahul approves.

## After approval

1. Apply exactly the one approved change, nothing else.
2. Verify recovery:
   ```bash
   k -n hinjewadi rollout status deploy/hinjewadi --timeout=120s
   k -n hinjewadi get pods
   k -n hinjewadi get endpoints hinjewadi
   k -n monitoring get deploy
   ```
   Check that both Hinjewadi pods are Running and Ready, the Service has endpoints, and the alert clears in Prometheus/Alertmanager.
3. Report the result to Rahul: what you changed, and whether Hinjewadi recovered, with evidence.
