"""
Work out where each terrace's tables really are, and which way it faces.

Map pins come from Google and mostly sit INSIDE the venue's building, so scoring
from the pin gives the wrong shade. This writes three fields to terraces.json:

  seat        { lat, lng } the spot the scoring engine measures shade from
  seatSource  permit  centre of the largest terrace outline on the city permit
              street  just outside the building, on the side of its address street
              manual  placed by hand from an aerial photo (see MANUAL)
  facing      the side of the building the terrace is on ("All" is left alone)

The pin (lat/lng) never changes: the map and directions still use it. Terraces
that cannot be placed keep their old facing and get no seat.

Sources:
  Terrace outlines: Gemeente Amsterdam, exploitatievergunningen horeca (CC BY 4.0).
    They cover permitted terraces, so large private or waterside ones can be missing.
  Street names: Nationaal Wegenbestand (Rijkswaterstaat, via PDOK).

FAIL-SAFE: a failed or short download aborts before terraces.json is written.

Run:  python -u -X utf8 scripts/place-terraces.py [--dry-run]
Then: npx tsx scripts/compute-openness.ts
"""
import importlib.util
import json
import math
import os
import re
import sys
import unicodedata
import urllib.parse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from difflib import SequenceMatcher

_spec = importlib.util.spec_from_file_location("bomen", "scripts/fetch-bomenkaart-trees.py")
_t = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_t)

TERRACES, BUILDINGS = "src/data/terraces.json", "src/data/buildings.json"
CACHE = "audit-output"  # git-ignored; delete permits.json / nwb.json to refresh
REPORT = f"{CACHE}/place-terraces.json"
LA, LN = _t.M_PER_DEG_LAT, _t.M_PER_DEG_LNG
D8 = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"]
MIN_HOST_HEIGHT_M = 2.5
STREET_GAP_M = 3.0    # how far outside the wall to put a street-side seat
MAX_OUTLINE_M = 75    # a few permits have their outline drawn in the wrong part of town
ROOFTOP = re.compile(r"roof|sky|dakterras|\bfloor\b", re.I)

# id: (metres east, metres north of the permit's address point, facing)
MANUAL = {
    2: (19.3, -19.3, "SE"),  # Café de Jaren: the permit only shows the strip in front
}


# ── Downloads ─────────────────────────────────────────────────────────────────

def cached(name, load):
    path = f"{CACHE}/{name}"
    if not os.path.exists(path):
        os.makedirs(CACHE, exist_ok=True)
        data = load()
        with open(path, "w", encoding="utf-8") as f:
            json.dump(data, f)
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def need(url):
    data = _t._fetch_json(url)
    if data is None:
        raise SystemExit(f"ABORT: download failed, nothing written: {url}")
    return data


def load_permits():
    out, page = [], 1
    while True:
        d = need("https://api.data.amsterdam.nl/v1/horeca/exploitatievergunning/?" + urllib.parse.urlencode(
            {"_format": "json", "_pageSize": 1000, "_count": "true", "page": page}))
        out += d["_embedded"]["exploitatievergunning"]
        if not d["_links"].get("next"):
            break
        page += 1
    if len(out) != d["page"]["totalElements"]:
        raise SystemExit("ABORT: permit download is incomplete, nothing written.")
    return out


def load_roads():
    def tile(xy):
        x, y = xy
        f = need("https://service.pdok.nl/rws/nationaal-wegenbestand-wegen/wfs/v1_0?service=WFS&version=2.0.0"
                 "&request=GetFeature&typeNames=nwbwegen:wegvakken&outputFormat=application/json"
                 f"&srsName=EPSG:28992&bbox={x},{y},{x + 1000},{y + 1000},EPSG:28992&count=1000")["features"]
        if len(f) >= 1000:
            raise SystemExit(f"ABORT: road tile {xy} is full, use smaller tiles.")
        return f
    seen = {}
    with ThreadPoolExecutor(6) as pool:
        for feats in pool.map(tile, [(x, y) for x in range(110000, 132000, 1000) for y in range(476000, 495000, 1000)]):
            for q in feats:
                seen[q["id"]] = (q["properties"].get("sttNaam"), q["geometry"])
    return list(seen.values())


# ── Text matching ─────────────────────────────────────────────────────────────

def norm(s):
    s = unicodedata.normalize("NFD", (s or "").lower()).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9 ]", "", s)


def address(s):
    """'Amstelveenseweg 226HS, 1075 ...' → ('amstelveenseweg', 226)"""
    s = norm((s or "").split(",")[0]).replace("1e ", "eerste ").replace("2e ", "tweede ")
    m = re.match(r"\s*(.+?)\s+(\d+)", s)
    return (re.sub(r"\b(st|str)\b", "straat", m[1]).replace(" ", ""), int(m[2])) if m else None


GENERIC = {"cafe", "restaurant", "bar", "de", "het", "t", "the", "amsterdam", "bv", "and", "en",
           "eetcafe", "brasserie", "coffee", "lunchroom"}


def similarity(a, b):
    a, b = (" ".join(w for w in norm(x).split() if w not in GENERIC) or norm(x) for x in (a, b))
    contained = len(a) > 3 and len(b) > 3 and (a in b or b in a)
    return max(SequenceMatcher(None, a, b).ratio(), 0.9 if contained else 0)


# ── Geometry (metres, x east / y north of the map pin) ────────────────────────

def area_centre(ring):
    a = cx = cy = 0.0
    for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
        c = x1 * y2 - x2 * y1
        a, cx, cy = a + c, cx + (x1 + x2) * c, cy + (y1 + y2) * c
    if abs(a) < 0.2:
        return 0.5, sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring)
    return max(abs(a) / 2, 0.5), cx / (3 * a), cy / (3 * a)


def nearest(poly, x, y):
    """(is inside, distance to the wall, wall x, wall y) for a convex footprint."""
    best, inside, side = (1e9, 0.0, 0.0), True, 0
    for (x1, y1), (x2, y2) in zip(poly, poly[1:] + poly[:1]):
        ex, ey = x2 - x1, y2 - y1
        length2 = ex * ex + ey * ey
        if length2 < 0.01:
            continue
        cross = ex * (y - y1) - ey * (x - x1)
        s = (cross > 1e-6) - (cross < -1e-6)
        if s:
            inside = inside and side in (0, s)
            side = side or s
        u = max(0.0, min(1.0, ((x - x1) * ex + (y - y1) * ey) / length2))
        d = math.hypot(x1 + u * ex - x, y1 + u * ey - y)
        if d < best[0]:
            best = (d, x1 + u * ex, y1 + u * ey)
    return (inside, *best)


def host_of(polys, x, y):
    def gap(p):
        inside, d, _, _ = nearest(p, x, y)
        return 0 if inside else d
    return min(polys, key=gap)


def compass(dx, dy):
    return D8[round((math.degrees(math.atan2(dx, dy)) % 360) / 45) % 8]


# ── Placement ─────────────────────────────────────────────────────────────────

class Placer:
    def __init__(self, permits, roads, buildings):
        self.permits, self.buildings = permits, buildings
        self.by_address = defaultdict(list)
        for p in permits:
            loc = p.get("locatie")
            p["_ll"] = _t.rd_to_wgs84(*loc["coordinates"][:2]) if loc else None
            if address(p["adres"]):
                self.by_address[address(p["adres"])].append(p)
        self.roads = defaultdict(list)
        for name, geom in roads:
            lines = [geom["coordinates"]] if geom["type"] == "LineString" else geom["coordinates"]
            for line in lines:
                self.roads[norm(name).replace(" ", "")].append([_t.rd_to_wgs84(*q[:2]) for q in line])

    def local(self, t, lat, lng):
        return (lng - t["lng"]) * LN, (lat - t["lat"]) * LA

    def polys(self, t):
        return [[self.local(t, *q) for q in b["poly"]] for b in self.buildings.get(str(t["id"]), [])
                if len(b.get("poly") or []) > 2 and b["height"] > MIN_HOST_HEIGHT_M]

    def permit_for(self, t):
        def dist(p):
            return math.hypot(*self.local(t, *p["_ll"])) if p["_ll"] else 1e9
        found = [(p, 0.5) for p in self.by_address.get(address(t["address"]), []) if dist(p) < 80]
        found += [(p, 0.0) for p in self.permits if dist(p) < 60 and similarity(t["name"], p["zaaknaam"]) > 0.72]
        if not found:
            return None
        return max(found, key=lambda f: similarity(t["name"], f[0]["zaaknaam"]) + f[1]
                   + (0.2 if f[0]["terrasgeometrie"] else 0))[0]

    def from_permit(self, t, polys):
        p = self.permit_for(t)
        if not p or not p["terrasgeometrie"] or not p["_ll"] or not polys:
            return None
        host = host_of(polys, *self.local(t, *p["_ll"]))
        geom = p["terrasgeometrie"]
        rings = geom["coordinates"] if geom["type"] == "MultiPolygon" else [geom["coordinates"]]
        parts, vx, vy = [], 0.0, 0.0
        for ring in rings:
            a, x, y = area_centre([self.local(t, *_t.rd_to_wgs84(*q[:2])) for q in ring[0][:-1]])
            inside, d, wx, wy = nearest(host, x, y)
            k = (-1 if inside else 1) / (d or 1)
            ux, uy = k * (x - wx), k * (y - wy)
            parts.append((a, x, y, ux, uy))
            vx, vy = vx + a * ux, vy + a * uy
        total = sum(q[0] for q in parts)
        _, x, y, ux, uy = max(parts)
        ax, ay = self.local(t, *p["_ll"])
        if math.hypot(x - ax, y - ay) > MAX_OUTLINE_M or math.hypot(x, y) > MAX_OUTLINE_M:
            return None
        if math.hypot(vx, vy) / total > 0.6:  # parts agree on a side; otherwise use the largest
            ux, uy = vx, vy
        for poly in polys:  # outline drawn slightly over a wall: step back out
            inside, d, wx, wy = nearest(poly, x, y)
            if inside and d < 3:
                n = d or 1
                x, y = wx + (wx - x) / n, wy + (wy - y) / n
        return {"x": x, "y": y, "facing": compass(ux, uy), "permit": p["zaaknaam"], "area": round(total, 1)}

    def from_street(self, t, polys):
        a = address(t["address"])
        lines = self.roads.get(a[0]) if a else None
        if not lines or not polys:
            return None
        best = (1e9, 0.0, 0.0)
        for line in lines:
            pts = [self.local(t, *q) for q in line]
            for (x1, y1), (x2, y2) in zip(pts, pts[1:]):
                ex, ey = x2 - x1, y2 - y1
                u = max(0.0, min(1.0, -(x1 * ex + y1 * ey) / ((ex * ex + ey * ey) or 1)))
                qx, qy = x1 + u * ex, y1 + u * ey
                best = min(best, (math.hypot(qx, qy), qx, qy))
        d, qx, qy = best
        if d > 60 or d < 1:
            return None
        ux, uy = qx / d, qy / d
        for step in range(0, 120):  # walk towards the street until clear of every building
            m = step / 4
            if not any(nearest(p, ux * m, uy * m)[0] for p in polys):
                m = min(m + STREET_GAP_M, max(d, m + 1))
                return {"x": ux * m, "y": uy * m, "facing": compass(ux, uy)}
        return None

    def manual(self, t):
        if t["id"] not in MANUAL:
            return None
        east, north, facing = MANUAL[t["id"]]
        x, y = self.local(t, *self.permit_for(t)["_ll"])
        return {"x": x + east, "y": y + north, "facing": facing}


def main():
    permits, roads = cached("permits.json", load_permits), cached("nwb.json", load_roads)
    with open(TERRACES, encoding="utf-8") as f:
        terraces = json.load(f)
    with open(BUILDINGS, encoding="utf-8") as f:
        placer = Placer(permits, roads, json.load(f))

    counts, turned, report = Counter(), 0, {}
    for t in terraces:
        for key in ("seat", "seatSource"):
            t.pop(key, None)
        polys = placer.polys(t)
        options = {"manual": placer.manual(t), "permit": placer.from_permit(t, polys), "street": placer.from_street(t, polys)}
        if ROOFTOP.search(t["name"]):
            options = {}
        source = next((s for s, v in options.items() if v), None)
        report[t["id"]] = {"name": t["name"], "was": t["facing"], "source": source, **options}
        counts[source or "not placed"] += 1
        if not source:
            continue
        s = options[source]
        t["seat"] = {"lat": round(t["lat"] + s["y"] / LA, 6), "lng": round(t["lng"] + s["x"] / LN, 6)}
        t["seatSource"] = source
        if t["facing"] != "All":
            turned += t["facing"] != s["facing"]
            t["facing"] = s["facing"]

    print(f"{len(terraces)} terraces:", dict(counts), f"| facing changed for {turned}")
    print("facing now:", dict(Counter(t["facing"] for t in terraces).most_common()))
    with open(REPORT, "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False)
    if "--dry-run" in sys.argv:
        return
    tmp = TERRACES + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="\n") as f:
        f.write(json.dumps(terraces, indent=2, ensure_ascii=False) + "\n")
    os.replace(tmp, TERRACES)


if __name__ == "__main__":
    main()
