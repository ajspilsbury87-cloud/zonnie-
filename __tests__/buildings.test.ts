import {
  _resetBuildingsCache,
  getBuildings,
  getBuildingsForTerrace,
  isUsingRealBuildingData,
} from '@/src/data/buildings';
import buildingsJson from '@/src/data/buildings.json';
import { TERRACES } from '@/src/data/terraces';

describe('getBuildings', () => {
  beforeEach(() => {
    _resetBuildingsCache();
  });

  test('returns a non-empty list', () => {
    expect(getBuildings().length).toBeGreaterThan(0);
  });

  test('cached on second call (returns the same array reference)', () => {
    const a = getBuildings();
    const b = getBuildings();
    expect(a).toBe(b);
  });

  test('every building has positive height and a width', () => {
    for (const b of getBuildings()) {
      // OSM occasionally has 1-storey buildings (sheds, garages).
      // Anything below 3m is unlikely to cast a meaningful shadow but
      // shouldn't be filtered out — leave the threshold permissive.
      expect(b.height).toBeGreaterThan(0);
      expect(b.width).toBeDefined();
      expect(b.width!).toBeGreaterThan(0);
    }
  });
});

describe('getBuildingsForTerrace', () => {
  beforeEach(() => {
    _resetBuildingsCache();
  });

  test('getBuildingsForTerrace returns an array for every terrace', () => {
    // Empty arrays are legitimate for open-air waterfront terraces
    // (Pllek, IJ-Kantine, Strandzuid, etc.) where the surrounding area
    // has no buildings within 200m — they face the IJ river. The shadow
    // engine handles missing buildings gracefully (zero coverage = full
    // sun, which is correct for open riverside terraces).
    //
    // We no longer assert length > 0 for non-All-facing terraces because:
    //   a) 3D BAG coverage doesn't extend over water / wharf areas.
    //   b) Empty = full sun is the physically correct fallback.
    //   c) The procedural fallback is only used on a fresh checkout
    //      before the fetcher runs; in prod buildings.json is populated.
    for (const t of TERRACES) {
      const nearby = getBuildingsForTerrace(t.id);
      expect(Array.isArray(nearby)).toBe(true);
      // All returned buildings must have valid geometry.
      for (const b of nearby) {
        expect(b.height).toBeGreaterThan(0);
        expect((b.width ?? 0)).toBeGreaterThan(0);
      }
    }
  });

  test('nearby buildings are within reasonable distance (200m)', () => {
    const M_PER_DEG_LAT = 110540;
    const M_PER_DEG_LNG = 111320 * Math.cos((52.37 * Math.PI) / 180);
    // Sample first 30 terraces — checking all 886 takes a while.
    for (const t of TERRACES.slice(0, 30)) {
      for (const b of getBuildingsForTerrace(t.id)) {
        const dy = (b.lat - t.lat) * M_PER_DEG_LAT;
        const dx = (b.lng - t.lng) * M_PER_DEG_LNG;
        const dist = Math.sqrt(dx * dx + dy * dy);
        expect(dist).toBeLessThan(220); // 200m + small slack for float drift
      }
    }
  });

  test('every terrace has been checked for buildings', () => {
    // An empty list is a real answer ("checked, open sky"). A MISSING key means
    // nobody looked, and the engine would score the terrace as never shaded.
    // The July 2026 sweeps shipped 1,055 terraces like that. After adding
    // terraces, run scripts/fetch-3dbag-missing.py.
    const checked = new Set(Object.keys(buildingsJson));
    const unchecked = TERRACES.filter((t) => !checked.has(String(t.id))).map((t) => t.name);
    expect(unchecked).toEqual([]);
  });

  test("buildings are where they really are (A'DAM Toren)", () => {
    // Guards the RD → WGS84 conversion in the fetch scripts. It was wrong from
    // May to December 2026 and put this tower, and everything else, ~350 m off.
    const TOWER = { lat: 52.38395, lng: 4.90215 };
    const near = getBuildings().filter((b) => {
      const dy = (b.lat - TOWER.lat) * 110540;
      const dx = (b.lng - TOWER.lng) * 111320 * Math.cos((52.37 * Math.PI) / 180);
      return b.height > 60 && Math.hypot(dx, dy) < 60;
    });
    expect(near.length).toBeGreaterThan(0);
  });

  test('unknown terrace id returns empty list', () => {
    expect(getBuildingsForTerrace(999999)).toEqual([]);
  });
});

describe('isUsingRealBuildingData', () => {
  test('reports whether OSM-sourced data is loaded', () => {
    // No assertion either way — depends on whether `npm run
    // fetch-osm-buildings -- --apply` has been run in this checkout.
    // Just exercising the function doesn't throw.
    const flag = isUsingRealBuildingData();
    expect(typeof flag).toBe('boolean');
  });
});
