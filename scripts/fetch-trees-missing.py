"""
Fill tree data ONLY for terraces that have no entry in src/data/trees.json, and
MERGE. Terraces that already have trees are only touched with --all.

Differs from fetch-bomenkaart-trees.py in two ways:
  - The API serves at most 100 pages per query, so that script stops at 200K of
    the ~324K records. This one queries each height class separately, which
    keeps every query under the limit, and checks the count it was promised.
  - Only records with a known height class are used. Records without one include
    felled stumps ("Stobbe"), which the older script modelled as 9 m trees.

FAIL-SAFE: any failed or short download aborts before trees.json is written.

Run:  python -u -X utf8 scripts/fetch-trees-missing.py          (fill gaps)
      python -u -X utf8 scripts/fetch-trees-missing.py --all    (rebuild every terrace)
"""
import importlib.util
import json
import math
import os
import sys
import urllib.parse
from collections import Counter, defaultdict

_spec = importlib.util.spec_from_file_location("bomen", "scripts/fetch-bomenkaart-trees.py")
_t = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_t)

CELL_DEG_LAT = _t.MATCH_RADIUS_M / _t.M_PER_DEG_LAT
CELL_DEG_LNG = _t.MATCH_RADIUS_M / _t.M_PER_DEG_LNG


def fetch_class(label):
    trees, page, expected = [], 1, None
    while True:
        query = {"_format": "json", "_count": "true", "page_size": _t.PAGE_SIZE,
                 "page": page, "boomhoogteklasseActueel": label}
        data = _t._fetch_json(_t.REST_BASE + "?" + urllib.parse.urlencode(query))
        if data is None:
            raise SystemExit(f"ABORT: page {page} of '{label}' failed. Nothing written.")
        if expected is None:
            expected = data["page"]["totalElements"]
        records = (data.get("_embedded") or {}).get("stamgegevens") or []
        trees.extend(records)
        if not (data.get("_links") or {}).get("next"):
            break
        page += 1
    if len(trees) < expected * 0.999:
        raise SystemExit(f"ABORT: '{label}' returned {len(trees)} of {expected}. Nothing written.")
    print(f"  {label:20} {len(trees):6}", flush=True)
    return trees


def main():
    with open(_t.TERRACES_PATH, encoding="utf-8") as f:
        terraces = json.load(f)
    with open(_t.OUTPUT_PATH, encoding="utf-8") as f:
        existing = {} if "--all" in sys.argv else json.load(f)
    missing = [t for t in terraces if str(t["id"]) not in existing]
    print(f"{len(terraces)} terraces, {len(missing)} without trees.")

    grid = defaultdict(list)
    species = {True: Counter(), False: Counter()}
    for label in _t.HEIGHT_CLASSES:
        for rec in fetch_class(label):
            geom = rec.get("geometrie") or {}
            if geom.get("type") != "Point" or rec.get("typeObject") == "Stobbe":
                continue
            lat, lng = _t.rd_to_wgs84(*map(float, geom["coordinates"][:2]))
            evergreen = _t.is_evergreen(rec)
            species[evergreen][rec.get("soortnaamKort") or "unknown"] += 1
            grid[(math.floor(lat / CELL_DEG_LAT), math.floor(lng / CELL_DEG_LNG))].append({
                "lat": round(lat, 6), "lng": round(lng, 6),
                "height": _t.HEIGHT_CLASSES[label],
                "crownRadius": _t.CROWN_RADIUS_BY_CLASS[label],
                "trunkHeight": _t.DEFAULT_TRUNK_HEIGHT_M,
                **({"evergreen": True} if evergreen else {}),
            })
    for kind, counts in species.items():
        print("Evergreen:" if kind else "Loses leaves:", sum(counts.values()), dict(counts.most_common()))

    added = 0
    for t in missing:
        ci, cj = math.floor(t["lat"] / CELL_DEG_LAT), math.floor(t["lng"] / CELL_DEG_LNG)
        near = []
        for i in (ci - 1, ci, ci + 1):
            for j in (cj - 1, cj, cj + 1):
                for tree in grid.get((i, j), ()):
                    d = _t.dist_m(t["lat"], t["lng"], tree["lat"], tree["lng"])
                    if d <= _t.MATCH_RADIUS_M:
                        near.append((d, tree))
        near.sort(key=lambda p: p[0])
        if near:
            existing[str(t["id"])] = [tree for _, tree in near[:_t.MAX_TREES_PER_TERRACE]]
            added += 1

    tmp = _t.OUTPUT_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="\n") as f:
        json.dump(existing, f, separators=(",", ":"), ensure_ascii=False)
    os.replace(tmp, _t.OUTPUT_PATH)
    print(f"MERGED: trees added for {added} terraces; {len(missing) - added} have none within {_t.MATCH_RADIUS_M} m.")


if __name__ == "__main__":
    main()
