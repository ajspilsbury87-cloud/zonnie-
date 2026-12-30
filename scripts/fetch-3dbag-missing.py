"""
Targeted 3D BAG fetch — fill building data ONLY for terraces that currently
lack it, and MERGE into the existing src/data/buildings.json. Terraces that
already have buildings are only touched with --all.

How it works: the 520 m boxes around all missing terraces are covered by shared
500 m grid cells, so dense neighbourhoods are downloaded once instead of once
per terrace. Each finished cell is cached in audit-output/3dbag-cells/ (git-
ignored), so an interrupted run resumes where it stopped.

FAIL-SAFE: an empty list in buildings.json means "checked, genuinely open sky".
A terrace is therefore only written when EVERY cell it depends on downloaded
completely. If any page fails, the terrace stays missing, is listed at the end,
and the script exits 1. Re-run to retry just those cells.

Reuses the parsing/conversion helpers from fetch-3dbag-buildings.py via
importlib (hyphenated filename; its main() is __main__-guarded).

Run:  python -u -X utf8 scripts/fetch-3dbag-missing.py          (fill gaps)
      python -u -X utf8 scripts/fetch-3dbag-missing.py --all    (rebuild every terrace;
                                                                 writes nothing if any cell fails)
Then: npx tsx scripts/compute-openness.ts
"""
import importlib.util
import json
import math
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

_spec = importlib.util.spec_from_file_location("f3dbag", "scripts/fetch-3dbag-buildings.py")
_m = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_m)

TERRACES_PATH = "src/data/terraces.json"
OUTPUT_PATH = "src/data/buildings.json"
CACHE_DIR = "audit-output/3dbag-cells"
NEARBY_RADIUS_M = 200  # same as the full fetcher's per-terrace assignment radius
MAX_NEARBY = 30
BBOX_MARGIN_M = 260  # a little wider than NEARBY_RADIUS so edge buildings are caught
CELL_M = 500
WORKERS = 4


def cells_for(t):
    cx, cy = _m.wgs84_to_rd(t["lat"], t["lng"])
    lo = lambda v: math.floor((v - BBOX_MARGIN_M) / CELL_M)
    hi = lambda v: math.floor((v + BBOX_MARGIN_M) / CELL_M)
    return [(i, j) for i in range(lo(cx), hi(cx) + 1) for j in range(lo(cy), hi(cy) + 1)]


def dedupe_ring(poly):
    """Drop repeated hull corners (5-decimal rounding creates many). Same shape, smaller file."""
    out = []
    for p in poly:
        if p not in out:
            out.append(p)
    return out


def fetch_cell(cell):
    """Every building in one grid cell. Raises if any page fails, so gaps are never silent."""
    path = os.path.join(CACHE_DIR, f"{cell[0]}_{cell[1]}.json")
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    x, y = cell[0] * CELL_M, cell[1] * CELL_M
    url = f"{_m.API_BASE}?bbox={x},{y},{x + CELL_M},{y + CELL_M}&limit=500"
    found = []
    while url:
        data = _m._fetch_page(url)
        if data is None:
            raise RuntimeError(f"page failed: {url}")
        transform = (data.get("metadata") or {}).get("transform") or {}
        for feat in data.get("features") or []:
            b = _m.extract_building(feat, transform)
            if b:
                b["poly"] = dedupe_ring(b["poly"])
                found.append(b)
        url = next(
            (l["href"] for l in data.get("links") or [] if l.get("rel") == "next" and l.get("href")),
            None,
        )
        if url:
            time.sleep(_m.REQUEST_DELAY)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(found, f)
    os.replace(tmp, path)
    return found


def main():
    os.makedirs(CACHE_DIR, exist_ok=True)
    with open(TERRACES_PATH, encoding="utf-8") as f:
        terraces = json.load(f)
    with open(OUTPUT_PATH, encoding="utf-8") as f:
        buildings = json.load(f)

    rebuild = "--all" in sys.argv
    missing = terraces if rebuild else [t for t in terraces if not buildings.get(str(t["id"]))]
    print(f"{len(terraces)} terraces, {len(missing)} to fetch.")
    if not missing:
        print("Nothing to fetch.")
        return 0

    need = {t["id"]: cells_for(t) for t in missing}
    cells = sorted({c for cs in need.values() for c in cs})
    print(f"Fetching {len(cells)} grid cells ({WORKERS} workers)...", flush=True)

    got, failed, start = {}, [], time.time()
    with ThreadPoolExecutor(max_workers=WORKERS) as ex:
        futs = {ex.submit(fetch_cell, c): c for c in cells}
        for n, fut in enumerate(as_completed(futs), 1):
            c = futs[fut]
            try:
                got[c] = fut.result()
            except Exception as e:
                failed.append(c)
                print(f"  FAILED cell {c}: {e}", flush=True)
            if n % 10 == 0 or n == len(cells):
                left = (time.time() - start) / n * (len(cells) - n) / 60
                print(f"  [{n}/{len(cells)}] failed {len(failed)}, about {left:.0f} min left", flush=True)

    if rebuild and failed:
        print("Rebuild incomplete, nothing written. Re-run to retry the failed cells.")
        return 1
    if rebuild:
        buildings = {}

    updated, still_missing, open_sky = 0, [], []
    for t in missing:
        if any(c not in got for c in need[t["id"]]):
            still_missing.append(t)
            continue
        near = {}
        for c in need[t["id"]]:
            for b in got[c]:
                d = _m.dist_m(b["lat"], b["lng"], t["lat"], t["lng"])
                if d <= NEARBY_RADIUS_M:
                    near[(b["lat"], b["lng"])] = (d, b)
        chosen = [b for _, b in sorted(near.values(), key=lambda p: p[0])[:MAX_NEARBY]]
        buildings[str(t["id"])] = chosen
        updated += 1
        if not chosen:
            open_sky.append(t["name"])

    tmp = OUTPUT_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="\n") as f:
        json.dump(buildings, f, ensure_ascii=False)
        f.write("\n")
    os.replace(tmp, OUTPUT_PATH)

    print(f"\nMERGED: {updated} terraces checked, {len(open_sky)} with open sky: {', '.join(open_sky)}")
    if still_missing:
        print(f"NOT WRITTEN ({len(still_missing)}): " + ", ".join(f"#{t['id']} {t['name']}" for t in still_missing))
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
