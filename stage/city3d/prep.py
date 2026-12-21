"""Turns raw OpenStreetMap JSON into the files the 3D city loads. Usage: prep.py <raw-folder>"""
import array, glob, json, math, os, re, sys

RAW, OUT = sys.argv[1], os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")
LAT0, LON0 = 18.54, 73.815
KX, KY = 111320 * math.cos(math.radians(LAT0)), 110574
FOCUS = {"kothrud": (18.490, 73.795, 18.520, 73.830), "hinjewadi": (18.570, 73.680, 18.615, 73.750), "koregaon-park": (18.530, 73.880, 18.548, 73.910)}
KEYS = list(FOCUS)
os.makedirs(OUT, exist_ok=True)


def xz(p):
    return (p["lon"] - LON0) * KX, -(p["lat"] - LAT0) * KY


def load(name):
    return json.load(open(f"{RAW}/{name}.json"))["elements"]


def number(s):
    m = re.match(r"\s*(\d+(\.\d+)?)", s or "")
    return float(m.group(1)) if m else 0


def height(tags, size, key, seed):
    """Uses the mapped height or floor count. Estimates from footprint size when neither exists."""
    h = number(tags.get("height")) or number(tags.get("building:levels")) * 3.3
    if h:
        return min(h, 150), True
    r = (seed * 2654435761 % 2**32) / 2**32
    if size < 90:
        h = 3.5 + 4 * r
    elif size < 300:
        h = 6 + 11 * r
    elif size < 1500:
        h = 10 + 26 * r * r + (28 if r > .93 else 0)
    else:
        h = 9 + 22 * r + (30 if key == "hinjewadi" and r > .6 else 0)
    return h, False


far, near, seen, known = array.array("f"), {k: [] for k in KEYS}, set(), 0
for f in sorted(glob.glob(f"{RAW}/b_*.json")):
    for e in json.load(open(f))["elements"]:
        if e["id"] in seen or len(e.get("geometry", [])) < 4:
            continue
        seen.add(e["id"])
        ring = e["geometry"][:-1]
        lat, lon = sum(p["lat"] for p in ring) / len(ring), sum(p["lon"] for p in ring) / len(ring)
        key = next((k for k, (s, w, n, o) in FOCUS.items() if s <= lat <= n and w <= lon <= o), None)
        pts = [xz(p) for p in ring]
        size = abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(pts, pts[1:] + pts[:1]))) / 2
        if size < (12 if key else 30):
            continue
        h, real = height(e.get("tags", {}), size, key, e["id"])
        known += real
        if key:
            near[key].append([round(h, 1), [round(v, 1) for p in pts for v in p]])
            continue
        a, b = max(zip(pts, pts[1:] + pts[:1]), key=lambda s: math.dist(*s))
        t = math.atan2(b[1] - a[1], b[0] - a[0])
        c, s = math.cos(t), math.sin(t)
        u, v = [p[0] * c + p[1] * s for p in pts], [-p[0] * s + p[1] * c for p in pts]
        mu, mv = (min(u) + max(u)) / 2, (min(v) + max(v)) / 2
        far.extend((mu * c - mv * s, mu * s + mv * c, (max(u) - min(u)) / 2, (max(v) - min(v)) / 2, t, h))
far.tofile(open(f"{OUT}/far.bin", "wb"))
json.dump(near, open(f"{OUT}/near.json", "w"), separators=(",", ":"))

RANK = {"motorway": 3, "trunk": 3, "primary": 2, "secondary": 1.5, "tertiary": 1}
roads = []
for name in ["roads"] + [os.path.basename(f)[:-5] for f in glob.glob(f"{RAW}/streets_*.json")]:
    for e in load(name):
        t = e.get("tags", {})
        roads.append([RANK.get(t.get("highway", "").replace("_link", ""), .5), 1 if t.get("oneway") == "yes" else 0,
                      [round(v, 1) for p in e.get("geometry", []) for v in xz(p)]])
json.dump(roads, open(f"{OUT}/roads.json", "w"), separators=(",", ":"))

water = []
for e in load("water"):
    if e["type"] == "relation":
        lines = [m["geometry"] for m in e.get("members", []) if m.get("role") == "outer" and m.get("geometry")]
        ring = lines.pop(0) if lines else []
        while lines and ring[0] != ring[-1]:
            i = next((i for i, l in enumerate(lines) if ring[-1] in (l[0], l[-1])), None)
            if i is None:
                break
            l = lines.pop(i)
            ring = ring + (l[1:] if l[0] == ring[-1] else l[::-1][1:])
        rings = [ring] + [l for l in lines if l[0] == l[-1]]
    elif e.get("tags", {}).get("natural") == "water":
        rings = [e.get("geometry", [])]
    else:
        continue
    water += [[round(v, 1) for p in r for v in xz(p)] for r in rings if len(r) > 3 and r[0] == r[-1]]
json.dump(water, open(f"{OUT}/water.json", "w"), separators=(",", ":"))
print(f"far={len(far) // 6} near={ {k: len(v) for k, v in near.items()} } mapped_heights={known} roads={len(roads)} water={len(water)}")
for f in sorted(os.listdir(OUT)):
    print(f, f"{os.path.getsize(os.path.join(OUT, f)) / 1e6:.1f} MB")
