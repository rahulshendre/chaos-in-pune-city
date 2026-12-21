# Chaos in Pune City

![Me on stage next to Zeno's eyes](docs/img/rahul-zeno-eyes.jpg)

I gave this talk at the Grok Bot Meetup in Pune on 19 December 2026, at Kraken Habitat. Ten minutes, one laptop, a real Kubernetes cluster, and a room full of people who got to break it.

I wrote about it on X: [the post](https://x.com/shendreee/status/2134701751106429299).

## The idea

Most people never see what an SRE does all day, so I drew my servers as Pune. Three areas, three apps: Hinjewadi, Kothrud and Koregaon Park. The cars are users. When an app is in trouble, the traffic in that area stops.

Zeno, a Grok Bot, was on call with me. When an alert fired, it read the cluster, told me the cause in plain words and proposed one fix. It didn't change anything until I typed GO.

## How it went

1. Rush hour. I sent about 160 users a second to Hinjewadi. The app keeps a cache in memory, somebody had set its limit to 0, and both copies of the app ran out of memory and crashed.
2. Zeno's card came up about 10 seconds after the city showed trouble: "The cache limit is set to 0, so both copies of the app run out of memory and crash. I want to restore the 1000 limit and restart. Say GO." I typed GO and the traffic moved again.
3. Then the room picked one of four failures: a typo in the settings, a wrong address, a broken update or a faulty health check. They picked the wrong address, and I didn't tell Zeno. Twelve seconds after Hinjewadi went down it said: "The Hinjewadi service points at the wrong address, port 8081, while both copies of the app listen on 8080. I want to point it back to 8080. Say GO."

Zeno's own notes from both rounds are in [`notes/live-demo-log.md`](notes/live-demo-log.md).

## What the city looks like

I took these after the event, on the same setup.

![Pune with all six copies of the app running](docs/img/city-healthy.jpg)

All green. Each area runs two copies of its app, and each bar is how full one copy's memory is.

![Rush hour, 164 users a second, Hinjewadi's memory filling up](docs/img/city-rush.jpg)

Rush hour. Hinjewadi's bars fill up while the other two areas stay calm.

![Hinjewadi is down, the cars stop and a red card counts the time](docs/img/city-down.jpg)

The crash. The camera flies in, the cars stop and the timer runs until somebody fixes it.

## What I wanted people to take home

1. An SRE keeps the app up, and gets the call when it goes down.
2. Kubernetes keeps copies of the app running, but it can't tell you why a copy died.
3. An alert says that something is wrong. Finding out why is the job.
4. A restart doesn't fix the reason.
5. Most outages start with a change somebody made. Google's SRE book puts it at roughly 70%.

## Me

![Me pointing at the "Who's on call?" slide](docs/img/rahul-on-call-slide.jpg)

I'm Rahul Shendre. I'm getting into SRE, and I join Red Hat as an SRE intern in January 2027. I'm [@shendreee](https://x.com/shendreee) on X.

The city is built on the open source project Fable Cities. I made the stage version with Claude. The cluster, the alerts and the on-call part are Zeno and me.

## Run it yourself

### What is where

| Path | Content |
| --- | --- |
| `SCRIPT.html` | What to press and say, minute by minute |
| `deck/` | Slides. `chaos-in-pune-city.html` is the final version |
| `stage/` | Scripts that start, break and reset the show, the server behind the city, and the city itself in `stage/simcity/` |
| `app-repo/` | The small app and its Kubernetes files |
| `breaks/` | The four failures the audience can vote for |
| `monitoring/` | Prometheus, Alertmanager and the script that waits for an alert |
| `runbook/` | What Zeno reads and runs |
| `vote-design/` | Design of the voting app |
| `notes/live-demo-log.md` | What Zeno saw and proposed during the two rounds on stage |
| `docs/img/` | Photos and screenshots used in this README |

### Run the show

```bash
bash stage/start.sh
```

The script checks everything and then opens the slides and the city.

### Set it up on another Mac

You need Docker Desktop, `kind`, `kubectl`, `jq`, Node.js, Python 3 and Google Chrome. Clone the project into `~/pune-chaos-demo`, because the scripts and Zeno's runbook use that path.

```bash
git clone https://github.com/rahulshendre/chaos-in-pune-city ~/pune-chaos-demo
```

1. Build the city.

   ```bash
   cd ~/pune-chaos-demo/stage/simcity
   npm ci
   npx vite build --base=/sim/
   ```

1. Create the cluster and load the app.

   ```bash
   cd ~/pune-chaos-demo
   kind create cluster --name pune --kubeconfig .kubeconfig
   docker build -t pune-app:demo app-repo/app
   kind load docker-image pune-app:demo --name pune
   kubectl --kubeconfig .kubeconfig --context kind-pune apply -k app-repo/k8s
   ```

1. Install the monitoring. Alertmanager also needs the Secret that `monitoring/set-webhook.sh` creates. The show works without it.

   ```bash
   bash monitoring/setup-monitoring.sh --kubeconfig .kubeconfig
   ```

1. Check the result.

   ```bash
   bash stage/start.sh --check
   ```

These steps have not been run from start to finish on a second machine.

### Not in this repository

- `.kubeconfig`, because it holds the key to the cluster.
- The code of the voting app, which lives in Grok Bot.
- Built files and `node_modules`, which the steps above create again.

## Credits

The city is based on [Fable Cities](https://github.com/rawprogress/fable-cities) (MIT), commit `aea8b10`.
