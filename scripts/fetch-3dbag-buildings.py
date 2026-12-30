"""
ZONNIE — 3D BAG Building Fetcher
Real Amsterdam buildings, LIDAR-derived heights from the Dutch
government's 3D Basisregistratie Adressen en Gebouwen.

Pipeline:
  1. Tile the bbox around terraces in RD New metres (~2km tiles).
  2. For each tile, page through the OGC Features API. The API caps
     at ~100 features per page regardless of `limit`, so follow the
     `next` link until exhausted.
  3. Parse each CityJSON feature: vertices are scaled integers, real
     RD coordinates = vertex * transform.scale + transform.translate.
     The transform lives at the RESPONSE level (data["metadata"]
     ["transform"]), not on each feature.
  4. Take the building's median roof height (b3_h_dak_50p) as the
     real height — accurate to ~0.5m via LIDAR.
  5. Convert RD → WGS84, dedup, filter to within 200m of any terrace.
  6. Pre-compute per-terrace nearest 30 buildings; write
     src/data/buildings.json keyed by terrace id.

API notes (discovered via diagnostic):
  - storageCrs: EPSG:7415 (3D RD New). bbox must be in RD metres.
  - f=json causes HTTP 400 — use Accept header, never the f param.
  - Response format is CityJSON Features (not GeoJSON).

USAGE (PowerShell from the SunBae folder):
    python -X utf8 scripts/fetch-3dbag-buildings.py --debug   # one-feature probe
    python -u -X utf8 scripts/fetch-3dbag-buildings.py --dry-run
    python -u -X utf8 scripts/fetch-3dbag-buildings.py

OUTPUT:
    src/data/buildings.json   — { "<terraceId>": [{lat,lng,height,width,poly}, ...] }

COST: Free. 3D BAG is a public Dutch government dataset, no API key needed.
"""

import json, math, time, sys, argparse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from threading import Lock

# ── Paths ─────────────────────────────────────────────────────────────────────
TERRACES_PATH = "src/data/terraces.json"
OUTPUT_PATH   = "src/data/buildings.json"

# ── 3D BAG OGC API ────────────────────────────────────────────────────────────
API_BASE = "https://api.3dbag.nl/collections/pand/items"

# Shadow engine checks up to 200m; fetch 220m for margin.
FETCH_RADIUS_M = 220

# Tile size in RD metres (~2 km × 2 km, well under the API's feature limit).
TILE_SIZE_M = 2000

REQUEST_DELAY = 0.1   # seconds between requests
MAX_RETRIES   = 3
PARALLEL_TILES = 4    # tiles fetched concurrently

# Approximate scale factors at Amsterdam latitude (for dist_m filter only)
M_PER_DEG_LAT = 110540
M_PER_DEG_LNG = 111320 * math.cos(52.37 * math.pi / 180)   # ≈ 67 672


# ── WGS84 ↔ RD New (EPSG:28992) conversion ───────────────────────────────────
# RDNAPTRANS polynomial, accurate to ~1 m.
# Source: Dutch Kadaster documentation.

_PHI0, _LAM0 = 52.15517440, 5.38720621
_X0,   _Y0   = 155000.0,    463000.0

# Term tables: (power of d-lat, power of d-lng, coefficient). Each coefficient is
# kept next to its powers on purpose: an earlier version stored them in separate
# lists that had slipped out of step, which put every building ~350 m off.
_X_TERMS = [(0, 1, 190094.945), (1, 1, -11832.228), (2, 1, -114.221),
            (0, 3, -32.391), (1, 0, -0.705), (3, 1, -2.340),
            (1, 3, -0.608), (0, 2, -0.008), (2, 3, 0.148)]
_Y_TERMS = [(1, 0, 309056.544), (0, 2, 3638.893), (2, 0, 73.077),
            (1, 2, -157.984), (3, 0, 59.788), (0, 1, 0.433),
            (2, 2, -6.439), (1, 1, -0.032), (0, 4, 0.092), (1, 4, -0.054)]

def wgs84_to_rd(lat: float, lng: float) -> tuple[float, float]:
    dphi = 0.36 * (lat - _PHI0)
    dlam = 0.36 * (lng - _LAM0)
    x = _X0 + sum(k * dphi**p * dlam**q for p, q, k in _X_TERMS)
    y = _Y0 + sum(k * dphi**p * dlam**q for p, q, k in _Y_TERMS)
    return x, y

# Term tables: (power of dx, power of dy, coefficient).
_LAT_TERMS = [(0, 1, 3235.65389), (2, 0, -32.58297), (0, 2, -0.24750),
              (2, 1, -0.84978), (0, 3, -0.06550), (2, 2, -0.01709),
              (1, 0, -0.00738), (4, 0, 0.00530), (2, 3, -0.00039),
              (4, 1, 0.00033), (1, 1, -0.00012)]
_LNG_TERMS = [(1, 0, 5260.52916), (1, 1, 105.94684), (1, 2, 2.45656),
              (3, 0, -0.81885), (1, 3, 0.05594), (3, 1, -0.05607),
              (0, 1, 0.01199), (3, 2, -0.00256), (1, 4, 0.00128),
              (0, 2, 0.00022), (2, 0, -0.00022), (5, 0, 0.00026)]

def rd_to_wgs84(x: float, y: float) -> tuple[float, float]:
    dx = (x - _X0) * 1e-5
    dy = (y - _Y0) * 1e-5
    dphi = sum(k * dx**p * dy**q for p, q, k in _LAT_TERMS) / 3600
    dlam = sum(k * dx**p * dy**q for p, q, k in _LNG_TERMS) / 3600
    return _PHI0 + dphi, _LAM0 + dlam

# Guard: the Westertoren, a published RD reference point. Refuse to run if we
# cannot place it within a few metres.
_lat, _lng = rd_to_wgs84(120700.723, 487525.502)
assert abs(_lat - 52.37453) < 3e-5 and abs(_lng - 4.88353) < 3e-5, "RD conversion is wrong"
_x, _y = wgs84_to_rd(_lat, _lng)
assert abs(_x - 120700.723) < 2 and abs(_y - 487525.502) < 2, "RD conversion is wrong"


# ── Distance helper ───────────────────────────────────────────────────────────

def dist_m(lat1, lng1, lat2, lng2) -> float:
    dx = (lng2 - lng1) * M_PER_DEG_LNG
    dy = (lat2 - lat1) * M_PER_DEG_LAT
    return math.sqrt(dx * dx + dy * dy)


# ── 2D convex hull (Andrew's monotone chain) ─────────────────────────────────

def convex_hull_2d(points: list) -> list:
    """
    Compute the 2D convex hull of a point set using Andrew's monotone chain.
    Returns hull vertices in counter-clockwise order.
    `points` is a list of (x, y) tuples (duplicates are handled gracefully).
    """
    pts = sorted(set(map(tuple, points)))   # dedup + sort by (x, y)
    if len(pts) < 2:
        return list(pts)

    def cross(O, A, B):
        return (A[0] - O[0]) * (B[1] - O[1]) - (A[1] - O[1]) * (B[0] - O[0])

    # Build lower hull (left → right)
    lower: list = []
    for p in pts:
        while len(lower) >= 2 and cross(lower[-2], lower[-1], p) <= 0:
            lower.pop()
        lower.append(p)

    # Build upper hull (right → left)
    upper: list = []
    for p in reversed(pts):
        while len(upper) >= 2 and cross(upper[-2], upper[-1], p) <= 0:
            upper.pop()
        upper.append(p)

    # Last point of each half is the first of the other — omit it.
    return lower[:-1] + upper[:-1]


# ── CityJSON vertex index collector ──────────────────────────────────────────

def _collect_indices(boundaries, out: set) -> None:
    """Recursively walk CityJSON boundaries and collect all vertex indices."""
    if isinstance(boundaries, int):
        out.add(boundaries)
    elif isinstance(boundaries, list):
        for item in boundaries:
            _collect_indices(item, out)


# ── 3D BAG fetcher ────────────────────────────────────────────────────────────

def _fetch_page(url: str) -> dict | None:
    """Fetch a single page, with retry. Returns the parsed JSON dict or None."""
    for attempt in range(1, MAX_RETRIES + 1):
        try:
            req = urllib.request.Request(
                url,
                headers={"Accept": "application/geo+json"},
            )
            with urllib.request.urlopen(req, timeout=60) as resp:
                return json.loads(resp.read().decode())
        except urllib.error.HTTPError as e:
            body = e.read().decode(errors="replace")[:300]
            print(f"\n  HTTP {e.code} on attempt {attempt}: {body}")
            if attempt < MAX_RETRIES:
                time.sleep(2 ** attempt)
        except Exception as e:
            print(f"\n  Error on attempt {attempt}: {e}")
            if attempt < MAX_RETRIES:
                time.sleep(2 ** attempt)
    return None


def fetch_tile_rd(min_x: float, min_y: float, max_x: float, max_y: float):
    """
    Fetch pand features for an RD New bounding box, following pagination.
    Yields (features, transform) per page so the caller can stream-process
    tiles with hundreds of thousands of features without memory blowing up.

    Pagination: 3D BAG OGC API caps response size at ~100 features per
    page regardless of the requested `limit`. The next page is reachable
    via the `next` link in `data["links"]`. Central Amsterdam tiles
    routinely have 20k+ buildings (200+ pages).

    Transform: lives at response level under `data["metadata"]["transform"]`,
    not per-feature. CityJSON 2.0 stores vertices as compressed integers.
    Same transform applies to all features in this response page.
    """
    url = (
        f"{API_BASE}"
        f"?bbox={min_x:.0f},{min_y:.0f},{max_x:.0f},{max_y:.0f}"
        f"&limit=500"  # API ignores anything above ~100, but we ask politely
    )

    while url:
        data = _fetch_page(url)
        if data is None:
            return
        features = data.get("features") or []
        metadata = data.get("metadata") or {}
        transform = metadata.get("transform") or {}
        yield features, transform

        # Find next-page link
        next_url = None
        for link in data.get("links") or []:
            if link.get("rel") == "next" and link.get("href"):
                next_url = link["href"]
                break
        url = next_url
        if url:
            time.sleep(REQUEST_DELAY)


def extract_building(feature: dict, transform: dict) -> dict | None:
    """
    Parse a 3D BAG CityJSON Feature → { lat, lng, height, width } or None.

    The API returns CityJSON Features format (not GeoJSON). Each feature has:
      feature["CityObjects"]  — dict of building objects keyed by BAG id
      feature["vertices"]     — [[x, y, z], ...] integers, scaled
      `transform` (passed in) — { scale, translate } from the response-level
        metadata. Vertices need: real = vertex * scale + translate.

    Geometry boundaries contain integer indices into feature["vertices"].
    """
    city_objects = feature.get("CityObjects") or {}
    raw_vertices = feature.get("vertices") or []

    if not city_objects or not raw_vertices:
        return None

    # Apply CityJSON transform from the response metadata.
    scale     = transform.get("scale",     [1.0, 1.0, 1.0])
    translate = transform.get("translate", [0.0, 0.0, 0.0])

    def to_rd(v):
        return (v[0] * scale[0] + translate[0],
                v[1] * scale[1] + translate[1])

    vertices_rd = [to_rd(v) for v in raw_vertices]

    # Find the root building object (no "parents" key = top-level building)
    main_obj = None
    for obj in city_objects.values():
        if not obj.get("parents"):
            main_obj = obj
            break
    if main_obj is None:
        main_obj = next(iter(city_objects.values()))

    # Height: 50th-percentile roof height above NAP
    attrs  = main_obj.get("attributes") or {}
    height = attrs.get("b3_h_dak_50p") or attrs.get("h_dak_50p")
    if not height or float(height) <= 0:
        return None

    # Collect all vertex indices used by this object's geometries
    idx_set: set[int] = set()
    for geom in (main_obj.get("geometry") or []):
        _collect_indices(geom.get("boundaries") or [], idx_set)

    if not idx_set:
        return None

    # Look up RD coordinates for those indices
    coords = [vertices_rd[i] for i in idx_set if i < len(vertices_rd)]
    if not coords:
        return None

    # Centroid in RD → WGS84
    cx = sum(c[0] for c in coords) / len(coords)
    cy = sum(c[1] for c in coords) / len(coords)
    lat, lng = rd_to_wgs84(cx, cy)

    # Footprint width: shorter axis of bounding box (metres, RD is metric)
    xs = [c[0] for c in coords]
    ys = [c[1] for c in coords]
    width = max(5.0, min(60.0, min(max(xs) - min(xs), max(ys) - min(ys))))

    # Convex hull of footprint vertices → store as WGS84 polygon.
    # The shadow engine uses these exact corner bearings to compute the
    # building's angular silhouette, preserving real gaps between buildings.
    hull_rd = convex_hull_2d(coords)
    poly_wgs84: list[list[float]] = []
    for (hx, hy) in hull_rd:
        hlat, hlng = rd_to_wgs84(hx, hy)
        poly_wgs84.append([round(hlat, 5), round(hlng, 5)])

    return {
        "lat":    round(lat, 6),
        "lng":    round(lng, 6),
        "height": round(float(height), 1),
        "width":  round(width, 1),
        "poly":   poly_wgs84,
    }


# ── Main ──────────────────────────────────────────────────────────────────────

def debug_feature_structure():
    """Fetch one feature and print its raw structure so we can verify parsing."""
    print("── Debug: fetching 1 feature to inspect structure ──")
    # Leidseplein area in RD metres
    url = f"{API_BASE}?bbox=119000,487000,120000,488000&limit=1"
    req = urllib.request.Request(url, headers={"Accept": "application/geo+json"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        data = json.loads(resp.read().decode())

    features = data.get("features") or []
    if not features:
        print("  No features returned.")
        return

    feat = features[0]
    print(f"\nFeature top-level keys: {list(feat.keys())}")
    print(f"Transform:              {feat.get('transform')}")
    verts = feat.get("vertices") or []
    print(f"Vertex count:           {len(verts)}")
    print(f"First 3 vertices:       {verts[:3]}")

    city_objects = feat.get("CityObjects") or {}
    print(f"\nCityObjects count:      {len(city_objects)}")
    for obj_id, obj in city_objects.items():
        print(f"\n  Object: {obj_id}")
        print(f"  Keys:   {list(obj.keys())}")
        print(f"  Parents: {obj.get('parents')}")
        attrs = obj.get("attributes") or {}
        print(f"  b3_h_dak_50p: {attrs.get('b3_h_dak_50p')}")
        geoms = obj.get("geometry") or []
        print(f"  Geometry count: {len(geoms)}")
        for g in geoms[:2]:
            b = g.get("boundaries") or []
            print(f"    lod={g.get('lod')}  type={g.get('type')}  boundaries[:1]={str(b)[:80]}")

    # Attempt to parse the building and show result
    metadata_dbg = data.get("metadata") or {}
    transform_dbg = metadata_dbg.get("transform") or {}
    b = extract_building(feat, transform_dbg)
    print(f"\nParsed building: {b}")
    if b:
        print(f"  → RD centroid approx: {wgs84_to_rd(b['lat'], b['lng'])}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run",  action="store_true")
    parser.add_argument("--debug",    action="store_true", help="Inspect raw API response for one feature and exit")
    parser.add_argument("--max-dist", type=float, default=FETCH_RADIUS_M)
    args = parser.parse_args()
    radius = args.max_dist

    if args.debug:
        debug_feature_structure()
        return

    # Defaults for runtime tuning (used by per-terrace pre-compute below).
    NEARBY_RADIUS_M = 200
    MAX_NEARBY = 30

    print(f"📂 Reading {TERRACES_PATH}...")
    try:
        with open(TERRACES_PATH, encoding="utf-8") as f:
            terraces = json.load(f)
    except FileNotFoundError:
        print("  ✗ terraces.json not found — run from the SunBae project root.")
        sys.exit(1)
    print(f"  {len(terraces)} terraces loaded.")

    # Build tile grid in RD metres
    tile_set: set[tuple[float, float]] = set()
    for t in terraces:
        cx, cy = wgs84_to_rd(t["lat"], t["lng"])
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                tx = math.floor((cx + dx * radius) / TILE_SIZE_M) * TILE_SIZE_M
                ty = math.floor((cy + dy * radius) / TILE_SIZE_M) * TILE_SIZE_M
                tile_set.add((tx, ty))

    tiles = sorted(tile_set)
    print(f"  {len(tiles)} tiles to fetch ({TILE_SIZE_M:.0f}m × {TILE_SIZE_M:.0f}m each).")

    if args.dry_run:
        print("\nDRY-RUN — would fetch the above tiles, no file written.")
        print("Remove --dry-run to proceed.")
        return

    # Fetch all tiles. Tiles are independent, so we run them in a small
    # thread pool. The 3DBAG API tolerates a handful of concurrent
    # connections fine; we keep PARALLEL_TILES modest to be polite.
    all_buildings: dict[tuple, dict] = {}
    buildings_lock = Lock()
    completed = 0
    completed_lock = Lock()

    def process_tile(idx: int, tx: float, ty: float) -> tuple[int, int, int]:
        page_count = 0
        feature_count = 0
        added = 0
        for features, transform in fetch_tile_rd(tx, ty, tx + TILE_SIZE_M, ty + TILE_SIZE_M):
            page_count += 1
            feature_count += len(features)
            local_new: list[tuple] = []
            for feat in features:
                b = extract_building(feat, transform)
                if b is None:
                    continue
                local_new.append((b["lat"], b["lng"], b))
            with buildings_lock:
                for lat, lng, b in local_new:
                    key = (lat, lng)
                    if key not in all_buildings:
                        all_buildings[key] = b
                        added += 1
        return page_count, feature_count, added

    print(f"\nFetching {len(tiles)} tiles with {PARALLEL_TILES} workers...")
    start = time.time()
    with ThreadPoolExecutor(max_workers=PARALLEL_TILES) as ex:
        futures = {
            ex.submit(process_tile, i, tx, ty): (i, tx, ty)
            for i, (tx, ty) in enumerate(tiles)
        }
        for fut in as_completed(futures):
            i, tx, ty = futures[fut]
            try:
                pages, feats, added = fut.result()
            except Exception as e:
                print(f"  [{i+1:2}/{len(tiles)}] ERROR: {e}", flush=True)
                continue
            with completed_lock:
                completed += 1
                done = completed
            elapsed = time.time() - start
            rate = done / elapsed if elapsed > 0 else 0
            remaining = (len(tiles) - done) / rate if rate > 0 else 0
            lat_sw, lng_sw = rd_to_wgs84(tx, ty)
            print(
                f"  [{done:2}/{len(tiles)}] {lat_sw:.3f},{lng_sw:.3f}: "
                f"{pages} pages -> {added:5} new buildings (total {len(all_buildings)}, ETA {remaining/60:.1f}m)",
                flush=True,
            )

    print(f"\n  {len(all_buildings)} unique buildings from 3D BAG.")

    # Filter to buildings within radius of at least one terrace
    terrace_pts = [(t["lat"], t["lng"]) for t in terraces]
    nearby = [
        b for b in all_buildings.values()
        if any(dist_m(b["lat"], b["lng"], tl, tg) <= radius for tl, tg in terrace_pts)
    ]
    print(f"  {len(nearby)} buildings within {radius:.0f}m of a terrace.")

    if nearby:
        heights = sorted(b["height"] for b in nearby)
        n = len(heights)
        print(f"\n  Height stats: min={heights[0]:.1f}m  median={heights[n//2]:.1f}m  max={heights[-1]:.1f}m  mean={sum(heights)/n:.1f}m")

    # ── Per-terrace pre-compute (top-N nearest within NEARBY_RADIUS_M) ────────
    # The shadow engine reads buildings.json keyed by terrace id; on each
    # score recompute it scans only ~30 nearby buildings rather than all
    # 200k+ in central Amsterdam. Done at build time so the app boots cheap.
    print(f"\nPre-computing per-terrace nearby (top {MAX_NEARBY} within {NEARBY_RADIUS_M}m)...")
    by_terrace: dict[str, list] = {}
    total_entries = 0
    zero_count = 0
    for t in terraces:
        candidates = []
        for b in nearby:
            d = dist_m(b["lat"], b["lng"], t["lat"], t["lng"])
            if d <= NEARBY_RADIUS_M:
                candidates.append((d, b))
        candidates.sort(key=lambda c: c[0])
        chosen = [c[1] for c in candidates[:MAX_NEARBY]]
        if not chosen:
            zero_count += 1
        by_terrace[str(t["id"])] = chosen
        total_entries += len(chosen)
    print(f"  Avg nearby per terrace:  {total_entries / len(terraces):.1f}")
    print(f"  Terraces with 0 nearby:  {zero_count}")

    with open(OUTPUT_PATH, "w", encoding="utf-8") as f:
        json.dump(by_terrace, f, ensure_ascii=False)
        f.write("\n")

    size_mb = len(json.dumps(by_terrace)) / (1024 * 1024)
    print(f"\nWritten {total_entries} per-terrace entries to {OUTPUT_PATH} ({size_mb:.1f} MB)")
    print("The shadow engine will pick this up on next app start.")


if __name__ == "__main__":
    main()
