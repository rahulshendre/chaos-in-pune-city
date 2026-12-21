# Live demo log

These are Zeno's own notes from the two rounds on stage, Grok Bot Meetup Pune, 19 December 2026. Times are IST. Zeno wrote them during the talk. Apart from the headings and this introduction, they're unedited.

In both rounds Zeno only got one signal: the alert "Hinjewadi is unhealthy". It found the cause by reading the cluster, proposed one fix and waited. I typed GO in Grok Bot, and only then did it run the fix.

## Round 1: rush hour

Live stage alert, after "zeno, go live" (13:02 IST). No fix applied; waiting for Rahul's own GO.
- At 13:03:30 IST the watcher (pid 12233) was running, all areas ok, no alerts.
- City showed Hinjewadi "trouble" at 13:16:01 IST (incident just opened). Prometheus had HinjewadiUnhealthy pending since 13:16:03 IST; the watcher had not returned yet.
- "looking" posted 13:16:06 IST. Cause known 13:16:06 IST. "found" posted 13:16:11 IST.
- Cause: memory leak. cache-config CACHE_MAX_ENTRIES is "0" (last applied "1000"). Logs of both copies: "hinjewadi up: CACHE_MAX_ENTRIES=0". At 13:16:11 memory was at 0.947 and 0.939 of the 128Mi limit, and Hinjewadi showed "down". Image pune-app:demo, service targetPort 8080, probe /healthz all correct.
- Found card: "The cache limit is set to 0, so both copies of the app run out of memory and crash. I want to restore the 1000 limit and restart. Say GO."
- Proposed fix (not applied):
  KUBECONFIG=~/pune-chaos-demo/.kubeconfig kubectl --context kind-pune -n hinjewadi patch configmap cache-config --type merge -p '{"data":{"CACHE_MAX_ENTRIES":"1000"}}'
  KUBECONFIG=~/pune-chaos-demo/.kubeconfig kubectl --context kind-pune -n hinjewadi rollout restart deployment/hinjewadi

## Round 2: the room picks a failure

The room picked number 2, a wrong address. Zeno wasn't told.

Audience blind break on stage. No fix applied; waiting for Rahul's own GO.
- Old rush alert still firing at 13:17:34 IST while the city was healthy. It cleared 13:18:30 IST. Re-armed 13:18:35 IST (pid 31812), "Watching Pune." on screen.
- City showed Hinjewadi down at 13:20:29 IST (2 up, incident just opened). Prometheus had HinjewadiUnhealthy pending since 13:20:33 IST; the watcher had not returned yet.
- "looking" posted 13:20:37 IST. Cause known 13:20:38 IST. "found" posted 13:20:41 IST.
- Cause: wrong address. Service hinjewadi targetPort is 8081, but the app listens on 8080. Both copies of the app are 1/1 Running and ready, deployment 2/2, endpoints listed on 8081, city rps 0.0. Image pune-app:demo, probe /healthz, cache-config "1000" all correct.
- Found card: "The Hinjewadi service points at the wrong address, port 8081, while both copies of the app listen on 8080. I want to point it back to 8080. Say GO."
- Proposed fix (not applied):
  KUBECONFIG=~/pune-chaos-demo/.kubeconfig kubectl --context kind-pune -n hinjewadi patch svc/hinjewadi --type=json -p '[{"op":"replace","path":"/spec/ports/0/targetPort","value":8080}]'
