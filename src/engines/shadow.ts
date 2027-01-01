/**
 * Shadow engine — given a terrace, the buildings around it, and the sun's
 * position, compute how much of the terrace's view of the sun is blocked.
 *
 * The original engine returned a binary `isInShadow` (true/false). With
 * many SW/W terraces sharing identical "not in shadow" outcomes at the
 * same hour, scores collapsed onto a handful of plateau values and
 * differentiation was poor. This version returns a continuous
 * `shadowCoverage` in [0, 1]:
 *   - 0.0  → nothing blocks the sun, full direct light
 *   - 1.0  → fully blocked
 *   - in between → partially blocked (e.g. building barely tall enough,
 *     or sitting just to the side of the sun direction)
 *
 * `isInShadow` is preserved as a thin wrapper that thresholds the
 * coverage at 0.5, so existing callers and tests still work.
 *
 * Geometry:
 *   1. For each candidate building, compute distance + bearing relative
 *      to the terrace.
 *   2. Reject buildings outside MAX_DISTANCE_M or inside MIN_DISTANCE_M.
 *   3. Height check: `atan(height / distance)` gives the building's
 *      apparent angular height. If below the sun's altitude (scaled by
 *      HEIGHT_RATIO_FLOOR), the building can't block the sun.
 *   4. Angular / directional check:
 *      – Buildings WITH poly data: compute the exact angular silhouette
 *        using all convex-hull vertex bearings. No artificial width padding.
 *        A PENUMBRA_DEG (1°) soft edge models the narrow transition zone.
 *        This correctly preserves gaps between adjacent buildings.
 *      – Buildings WITHOUT poly (centroid fallback): use centroid bearing +
 *        approximate half-width from `building.width`, capped at
 *        MAX_HALF_WIDTH_DEG, with SOFT_BUFFER_DEG (5°) tolerance.
 *   5. Final coverage = heightFactor × dirFactor.  Take maximum across
 *      all buildings (shadows don't stack — the sun is either visible or not).
 */

import type { Building, Tree } from './types';

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;
const AMSTERDAM_LAT = 52.3676;

const METRES_PER_DEG_LNG = 111320 * Math.cos(AMSTERDAM_LAT * DEG);
const METRES_PER_DEG_LAT = 110540;

/** Buildings further than this are ignored even if very tall. */
const MAX_DISTANCE_M = 200;
/**
 * Buildings closer than this are treated as part of the terrace's own
 * structure (its host café, an attached awning, the back wall behind
 * the seating). They shouldn't shade the seating area in front of
 * them. Empirically, OSM places per-block centroids that can land
 * <10m from a Marathonweg terrace.
 */
const MIN_DISTANCE_M = 8;
/**
 * Below this ratio of (apparent building height / sun altitude), the
 * building can't physically block the sun. Above 1.0 it's a full block.
 * Between HEIGHT_RATIO_FLOOR and 1.0 we ramp linearly — this narrow
 * band models the penumbra just as the sun crests the roofline.
 *
 * Physics: a building only blocks the sun when its apparent angular
 * height (atan(h/d)) >= the sun's altitude, i.e. heightRatio >= 1.0.
 * The OLD value of 0.8 allowed buildings with heightRatio ≈ 0.87 to
 * report ~35% coverage even when the sun was clearly above the roof
 * (F1b audit fixture: 20m building at 15m, summer noon alt 61° →
 * heightRatio ≈ 53°/61° ≈ 0.87 → falsely shaded). Raising the floor
 * to 0.95 keeps only the physically plausible near-transition zone.
 */
const HEIGHT_RATIO_FLOOR = 0.95;
/**
 * Soft penumbra width (degrees) applied at each edge of a polygon
 * building's silhouette. 1° ≈ 1.1 m at 60 m distance — models the narrow
 * transition zone where the building partially occludes the sun disc.
 * Much smaller than the old SOFT_BUFFER_DEG (5°) which was needed to
 * compensate for centroid inaccuracy; polygon edges are exact.
 */
const PENUMBRA_DEG = 1;
/**
 * Angular tolerance applied OUTSIDE a centroid-based building's geometric
 * half-width before its blocking contribution falls to zero. Models penumbra
 * and seating-area spatial extent. Only used for buildings without poly data.
 */
const SOFT_BUFFER_DEG = 5;
/**
 * Cap the geometric half-width contribution of a centroid-based building.
 * Without this, a centroid 8 m away from a 14 m-wide block occupies 41° of
 * the terrace's horizon. Only used for buildings without poly data.
 */
const MAX_HALF_WIDTH_DEG = 15;

// ── Polygon silhouette helpers ────────────────────────────────────────────────

/**
 * Compute the angular span (clockwise arc) of a building's polygon footprint
 * as seen from `terrace`. Uses the maximum-gap algorithm: sort vertex bearings,
 * find the largest empty arc, the silhouette is its complement.
 *
 * Returns `null` for degenerate inputs (< 2 vertices, or observer inside the
 * building footprint where the max gap would be < 180°, or all vertices
 * collinear with observer giving a 360° gap).
 */
function polyAngularSpan(
  terrace: { lat: number; lng: number },
  poly: [number, number][],
): { start: number; end: number } | null {
  if (poly.length < 2) return null;

  // Bearing from terrace to each hull vertex (0 = N, 90 = E, clockwise).
  const bearings = poly
    .map(([lat, lng]) => {
      const dx = (lng - terrace.lng) * METRES_PER_DEG_LNG;
      const dy = (lat - terrace.lat) * METRES_PER_DEG_LAT;
      return (Math.atan2(dx, dy) * RAD + 360) % 360;
    })
    .sort((a, b) => a - b);

  // Find the maximum gap between consecutive sorted bearings (wraparound included).
  // The building's silhouette occupies the complement of the largest gap.
  let maxGap = 0;
  let maxGapAfterIdx = 0; // index of the first bearing AFTER the max gap

  for (let i = 0; i < bearings.length; i++) {
    const nextIdx = (i + 1) % bearings.length;
    const gap =
      nextIdx === 0
        ? bearings[0]! + 360 - bearings[bearings.length - 1]! // wrap-around gap
        : bearings[nextIdx]! - bearings[i]!;
    if (gap > maxGap) {
      maxGap = gap;
      maxGapAfterIdx = nextIdx;
    }
  }

  // max gap < 180° → observer is inside the building (shouldn't happen in practice).
  // max gap ≥ 359° → all vertices project to the same bearing (degenerate).
  if (maxGap < 180 || maxGap >= 359) return null;

  const start = bearings[maxGapAfterIdx]!;
  const end = bearings[(maxGapAfterIdx - 1 + bearings.length) % bearings.length]!;
  return { start, end };
}

/**
 * Signed angular margin of `azimuth` relative to the clockwise arc [start, end].
 * Negative → azimuth is INSIDE the arc (building fully covers the sun direction).
 * Positive → azimuth is OUTSIDE; magnitude = degrees to the nearest arc edge.
 */
function arcMargin(start: number, end: number, azimuth: number): number {
  const inside = arcContains(start, end, azimuth);
  const toStart = angularDiff(azimuth, start);
  const toEnd = angularDiff(azimuth, end);
  const nearEdge = Math.min(toStart, toEnd);
  return inside ? -nearEdge : nearEdge;
}

/** Minimum circular angular distance between two compass bearings (result 0–180°). */
function angularDiff(a: number, b: number): number {
  const diff = Math.abs(a - b) % 360;
  return diff > 180 ? 360 - diff : diff;
}

/** Is `azimuth` within the clockwise arc from `start` to `end`? */
function arcContains(start: number, end: number, azimuth: number): boolean {
  if (start <= end) return azimuth >= start && azimuth <= end;
  return azimuth >= start || azimuth <= end; // arc crosses the 0°/360° boundary
}

/**
 * Metres from the terrace to a footprint's wall in the direction of the sun.
 * When the sun only grazes the building (penumbra), the nearest corner.
 */
function wallDistance(
  terrace: { lat: number; lng: number },
  poly: [number, number][],
  azimuth: number,
): number {
  const sx = Math.sin(azimuth * DEG);
  const sy = Math.cos(azimuth * DEG);
  let hit = Infinity;
  let corner = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [aLat, aLng] = poly[i]!;
    const [bLat, bLng] = poly[(i + 1) % poly.length]!;
    const ax = (aLng - terrace.lng) * METRES_PER_DEG_LNG;
    const ay = (aLat - terrace.lat) * METRES_PER_DEG_LAT;
    const ex = (bLng - terrace.lng) * METRES_PER_DEG_LNG - ax;
    const ey = (bLat - terrace.lat) * METRES_PER_DEG_LAT - ay;
    corner = Math.min(corner, Math.hypot(ax, ay));
    const det = sx * ey - sy * ex;
    if (Math.abs(det) < 1e-9) continue;
    const along = (ax * ey - ay * ex) / det;
    const edge = (ax * sy - ay * sx) / det;
    if (along > 0 && edge >= 0 && edge <= 1) hit = Math.min(hit, along);
  }
  return hit < Infinity ? hit : corner;
}

// ── Public API ────────────────────────────────────────────────────────────────

export function shadowLength(buildingHeight: number, sunAltitude: number): number {
  if (sunAltitude <= 0) return Infinity;
  return buildingHeight / Math.tan(sunAltitude * DEG);
}

export function shadowDirection(sunAzimuth: number): number {
  return (sunAzimuth + 180) % 360;
}

/**
 * Return [0, 1] — fraction of the sun's silhouette obstructed from the
 * terrace's vantage by the most-blocking nearby building. Caller
 * multiplies the sun score by `1 - k * coverage` for whatever
 * `k` matches their dynamic-range needs (we use 0.85 in scoring.ts).
 *
 * `atSeat`: the position is where the tables are (see Terrace.seat), not a map
 * pin inside the building. Then the venue's own building shades it too, and
 * heights are measured from the wall facing the sun instead of the centroid.
 */
export function shadowCoverage(
  terrace: { lat: number; lng: number },
  buildings: Building[],
  sunAltitude: number,
  sunAzimuth: number,
  atSeat = false,
): number {
  if (sunAltitude <= 0) return 1;
  if (buildings.length === 0) return 0;

  let maxCoverage = 0;

  for (const building of buildings) {
    const dx = (building.lng - terrace.lng) * METRES_PER_DEG_LNG;
    const dy = (building.lat - terrace.lat) * METRES_PER_DEG_LAT;
    const distance = Math.sqrt(dx * dx + dy * dy);
    const exact = atSeat && building.poly != null && building.poly.length >= 3;
    if (distance > MAX_DISTANCE_M || (!exact && distance < MIN_DISTANCE_M)) continue;

    // Apparent height of the building's roofline as seen from the terrace.
    const toWall = exact ? wallDistance(terrace, building.poly!, sunAzimuth) : distance;
    const angularHeight = Math.atan2(building.height, toWall) * RAD;
    const heightRatio = angularHeight / sunAltitude;
    if (heightRatio < HEIGHT_RATIO_FLOOR) continue;

    // Smooth ramp from 0 (at heightRatio = HEIGHT_RATIO_FLOOR) to 1 (at >= 1).
    const heightFactor =
      heightRatio >= 1
        ? 1
        : (heightRatio - HEIGHT_RATIO_FLOOR) / (1 - HEIGHT_RATIO_FLOOR);

    let dirFactor: number;

    if (building.poly && building.poly.length >= 3) {
      // ── Polygon path: exact angular silhouette from convex-hull vertices ──
      // No SOFT_BUFFER padding — polygon edges are exact. A 1° penumbra
      // models the soft transition at building edges.
      const span = polyAngularSpan(terrace, building.poly);
      if (span === null) continue;

      const margin = arcMargin(span.start, span.end, sunAzimuth);
      // margin ≤ 0: sun is inside the building silhouette → fully blocked.
      // margin in (0, PENUMBRA_DEG]: penumbra zone → linear ramp to 0.
      // margin > PENUMBRA_DEG: sun is clear of the building → skip.
      if (margin > PENUMBRA_DEG) continue;
      dirFactor = margin <= 0 ? 1 : 1 - margin / PENUMBRA_DEG;
    } else {
      // ── Centroid fallback: approximate angular half-width from building.width ──
      // Used when poly data is absent (legacy buildings.json or generated fallback).
      const angleToBuilding = (Math.atan2(dx, dy) * RAD + 360) % 360;
      const angleDiff = Math.abs(angleToBuilding - sunAzimuth);
      const normalizedDiff = Math.min(angleDiff, 360 - angleDiff);

      const buildingWidth = building.width ?? 15;
      const angularHalfWidth = Math.min(
        MAX_HALF_WIDTH_DEG,
        Math.atan2(buildingWidth / 2, distance) * RAD,
      );

      if (normalizedDiff > angularHalfWidth + SOFT_BUFFER_DEG) continue;

      dirFactor =
        normalizedDiff <= angularHalfWidth
          ? 1
          : 1 - (normalizedDiff - angularHalfWidth) / SOFT_BUFFER_DEG;
    }

    const coverage = heightFactor * dirFactor;
    if (coverage > maxCoverage) maxCoverage = coverage;
    if (maxCoverage >= 1) break; // can't get more shadowed than fully shadowed
  }

  return maxCoverage;
}

/**
 * Backwards-compatible binary check. Treats >= 0.5 coverage as "in
 * shadow". Existing callers (scoring engine + tests) keep working.
 */
export function isInShadow(
  terrace: { lat: number; lng: number },
  buildings: Building[],
  sunAltitude: number,
  sunAzimuth: number,
): boolean {
  if (sunAltitude <= 2) return true;
  return shadowCoverage(terrace, buildings, sunAltitude, sunAzimuth) >= 0.5;
}

/**
 * Share of direct sun a bare deciduous crown still blocks. Measured leafless
 * crowns let through 51–52% (lime, birch, horse chestnut: Larsson 2011, SLU)
 * and 47% (horse chestnut: Takács et al. 2016).
 */
const BARE_CROWN_OPACITY = 0.5;
// Leaf calendar as month + day / 31. City-wide estimate: Flemish oaks start
// around mid-April; Dutch limes and planes are mostly bare by early November,
// oaks and beeches during November. Real years shift by a week or two.
const LEAF_OUT_START = 4 + 10 / 31;
const LEAF_OUT_END = 5 + 5 / 31;
const LEAF_FALL_START = 10 + 15 / 31;
const LEAF_FALL_END = 11 + 15 / 31;

/**
 * How much direct sun a deciduous crown blocks on a date ('YYYY-MM-DD'):
 * 1 in full leaf, BARE_CROWN_OPACITY in winter, a straight ramp in between.
 */
export function deciduousOpacity(dateStr: string): number {
  const t = Number(dateStr.slice(5, 7)) + Number(dateStr.slice(8, 10)) / 31;
  if (!Number.isFinite(t)) return 1;
  let leaf = 1;
  if (t <= LEAF_OUT_START || t >= LEAF_FALL_END) leaf = 0;
  else if (t < LEAF_OUT_END) leaf = (t - LEAF_OUT_START) / (LEAF_OUT_END - LEAF_OUT_START);
  else if (t > LEAF_FALL_START) leaf = (LEAF_FALL_END - t) / (LEAF_FALL_END - LEAF_FALL_START);
  return BARE_CROWN_OPACITY + (1 - BARE_CROWN_OPACITY) * leaf;
}

/**
 * Tree-canopy counterpart to `shadowCoverage`. Models each tree as a vertical
 * cylinder: the crown subtends a circular arc as seen from the terrace, and
 * blocks the sun if the sun azimuth falls inside that arc and the crown is
 * tall enough relative to the sun's altitude.
 *
 * Height check: the crown occupies an ELEVATED band from `trunkHeight` up to
 * `height`, so it blocks only when the sun's altitude falls INSIDE that band —
 * [atan(trunkHeight/d), atan(height/d)]. High sun clears the crown top; low sun
 * passes UNDER the crown through the transparent trunk. (The old model treated
 * the crown as a ground block of height (height − trunkHeight), which let high
 * sun through — "full sun" while sitting in tree shade — and wrongly blocked
 * low sun in the trunk gap.) If trunkHeight is absent, the band starts at the
 * ground (full height, conservative).
 *
 * Angular check: half-span = atan(crownRadius / distance). Same PENUMBRA_DEG
 * soft edge as the polygon building path.
 *
 * Season: `leafOpacity` (see `deciduousOpacity`) is how much a deciduous crown
 * blocks. Evergreens always block fully. Full crowns don't stack, but bare ones
 * do: each lets part of the sun through, so two in line block more than one.
 *
 * Returns [0, 1] — same contract as `shadowCoverage`. Combine the two results
 * with `Math.max` in the scoring engine.
 */
export function treeShadowCoverage(
  terrace: { lat: number; lng: number },
  trees: Tree[],
  sunAltitude: number,
  sunAzimuth: number,
  leafOpacity = 1,
): number {
  if (sunAltitude <= 0) return 1;
  if (trees.length === 0) return 0;

  let maxCoverage = 0;
  let throughBare = 1; // share of sun left after the see-through crowns

  for (const tree of trees) {
    const dx = (tree.lng - terrace.lng) * METRES_PER_DEG_LNG;
    const dy = (tree.lat - terrace.lat) * METRES_PER_DEG_LAT;
    const distance = Math.sqrt(dx * dx + dy * dy);
    if (distance > MAX_DISTANCE_M || distance < MIN_DISTANCE_M) continue;

    // The crown is an ELEVATED band [trunkHeight, height]. Block only when the
    // sun's altitude is inside that band; soft-edge each boundary with the same
    // HEIGHT_RATIO_FLOOR ramp used for buildings.
    if (tree.height <= 0) continue;

    // Top edge: sun clears the crown top (uses the FULL height — the crown
    // really extends to `height`, not height − trunkHeight).
    const angularTop = Math.atan2(tree.height, distance) * RAD;
    const topRatio = angularTop / sunAltitude;
    if (topRatio < HEIGHT_RATIO_FLOOR) continue; // sun above the crown → no block
    const topFactor =
      topRatio >= 1 ? 1 : (topRatio - HEIGHT_RATIO_FLOOR) / (1 - HEIGHT_RATIO_FLOOR);

    // Bottom edge: sun passing UNDER the crown goes through the transparent
    // trunk. Symmetric ramp — factor 1 at/above the crown bottom, → 0 below it.
    let bottomFactor = 1;
    if (tree.trunkHeight != null && tree.trunkHeight > 0) {
      const angularBottom = Math.atan2(tree.trunkHeight, distance) * RAD;
      const bottomRatio = sunAltitude / angularBottom;
      if (bottomRatio < HEIGHT_RATIO_FLOOR) continue; // sun under the crown → no block
      bottomFactor =
        bottomRatio >= 1 ? 1 : (bottomRatio - HEIGHT_RATIO_FLOOR) / (1 - HEIGHT_RATIO_FLOOR);
    }

    const heightFactor = Math.min(topFactor, bottomFactor);

    // Circular arc silhouette: half-span = atan(crownRadius / distance).
    const bearing = (Math.atan2(dx, dy) * RAD + 360) % 360;
    const halfSpan = Math.atan2(tree.crownRadius, distance) * RAD;
    const start = (bearing - halfSpan + 360) % 360;
    const end = (bearing + halfSpan) % 360;

    const margin = arcMargin(start, end, sunAzimuth);
    if (margin > PENUMBRA_DEG) continue;
    const dirFactor = margin <= 0 ? 1 : 1 - margin / PENUMBRA_DEG;

    const coverage = heightFactor * dirFactor;
    if (leafOpacity < 1 && !tree.evergreen) {
      throughBare *= 1 - leafOpacity * coverage;
      continue;
    }
    if (coverage > maxCoverage) maxCoverage = coverage;
    if (maxCoverage >= 1) break;
  }

  return 1 - (1 - maxCoverage) * throughBare;
}

/** One sample of the sun's path. */
export interface SunSample {
  altitude: number;
  azimuth: number;
}

/**
 * Shade at every sample of a day's sun path: the same answer as calling
 * `shadowCoverage` and `treeShadowCoverage` per sample and taking the larger,
 * but each building and tree is measured once instead of once per sample.
 * That makes a 15-minute day affordable for the whole city on a phone.
 *
 * Every sample must have the sun up (altitude > 0).
 */
export function coverageAlongPath(
  terrace: { lat: number; lng: number },
  buildings: Building[],
  trees: Tree[],
  path: readonly SunSample[],
  leafOpacity: number,
  atSeat: boolean,
): number[] {
  const built = new Array<number>(path.length).fill(0);
  let lowest = Infinity;
  for (const s of path) lowest = Math.min(lowest, s.altitude);

  for (const building of buildings) {
    if (building.poly == null || building.poly.length < 3) {
      // No footprint: rare, so use the exact single-sample path.
      path.forEach((s, i) => {
        built[i] = Math.max(
          built[i]!,
          shadowCoverage(terrace, [building], s.altitude, s.azimuth, atSeat),
        );
      });
      continue;
    }
    const dx = (building.lng - terrace.lng) * METRES_PER_DEG_LNG;
    const dy = (building.lat - terrace.lat) * METRES_PER_DEG_LAT;
    const distance = Math.sqrt(dx * dx + dy * dy);
    if (distance > MAX_DISTANCE_M || (!atSeat && distance < MIN_DISTANCE_M)) continue;
    const span = polyAngularSpan(terrace, building.poly);
    if (span === null) continue;

    for (let i = 0; i < path.length; i++) {
      if (built[i]! >= 1) continue;
      const { altitude, azimuth } = path[i]!;
      const margin = arcMargin(span.start, span.end, azimuth);
      if (margin > PENUMBRA_DEG) continue;
      const toWall = atSeat ? wallDistance(terrace, building.poly, azimuth) : distance;
      const ratio = (Math.atan2(building.height, toWall) * RAD) / altitude;
      if (ratio < HEIGHT_RATIO_FLOOR) continue;
      const heightFactor = ratio >= 1 ? 1 : (ratio - HEIGHT_RATIO_FLOOR) / (1 - HEIGHT_RATIO_FLOOR);
      const dirFactor = margin <= 0 ? 1 : 1 - margin / PENUMBRA_DEG;
      built[i] = Math.max(built[i]!, heightFactor * dirFactor);
    }
  }

  const solid = new Array<number>(path.length).fill(0);
  const throughBare = new Array<number>(path.length).fill(1);
  for (const tree of trees) {
    const dx = (tree.lng - terrace.lng) * METRES_PER_DEG_LNG;
    const dy = (tree.lat - terrace.lat) * METRES_PER_DEG_LAT;
    const distance = Math.sqrt(dx * dx + dy * dy);
    if (distance > MAX_DISTANCE_M || distance < MIN_DISTANCE_M || tree.height <= 0) continue;
    const top = Math.atan2(tree.height, distance) * RAD;
    if (top / lowest < HEIGHT_RATIO_FLOOR) continue; // never tall enough today
    const bottom =
      tree.trunkHeight != null && tree.trunkHeight > 0
        ? Math.atan2(tree.trunkHeight, distance) * RAD
        : null;
    const bearing = (Math.atan2(dx, dy) * RAD + 360) % 360;
    const halfSpan = Math.atan2(tree.crownRadius, distance) * RAD;

    for (let i = 0; i < path.length; i++) {
      const { altitude, azimuth } = path[i]!;
      const margin = angularDiff(azimuth, bearing) - halfSpan;
      if (margin > PENUMBRA_DEG) continue;
      const topRatio = top / altitude;
      if (topRatio < HEIGHT_RATIO_FLOOR) continue;
      let heightFactor =
        topRatio >= 1 ? 1 : (topRatio - HEIGHT_RATIO_FLOOR) / (1 - HEIGHT_RATIO_FLOOR);
      if (bottom != null) {
        const bottomRatio = altitude / bottom;
        if (bottomRatio < HEIGHT_RATIO_FLOOR) continue;
        if (bottomRatio < 1) {
          heightFactor = Math.min(
            heightFactor,
            (bottomRatio - HEIGHT_RATIO_FLOOR) / (1 - HEIGHT_RATIO_FLOOR),
          );
        }
      }
      const coverage = heightFactor * (margin <= 0 ? 1 : 1 - margin / PENUMBRA_DEG);
      if (leafOpacity < 1 && !tree.evergreen) throughBare[i]! *= 1 - leafOpacity * coverage;
      else solid[i] = Math.max(solid[i]!, coverage);
    }
  }

  return built.map((b, i) => Math.max(b, 1 - (1 - solid[i]!) * throughBare[i]!));
}

/** Maximum projected shadow length for map overlay rendering (metres).
 * At very low sun altitudes (< 3°) shadow lengths exceed city blocks.
 * Capping at 150 m keeps the overlay readable at neighbourhood zoom
 * without distorting the visual at higher altitudes where the cap never
 * activates (e.g. at 10°, a 10 m building casts a 57 m shadow). */
const MAX_SHADOW_OVERLAY_M = 150;

// ── Shadow polygon helpers ────────────────────────────────────────────────────

type Pt = { lat: number; lng: number };

/**
 * Z-component of the cross product (O→A) × (O→B).
 * Negative  → B is clockwise of A relative to O (right turn).
 * Positive  → B is counter-clockwise of A relative to O (left turn).
 * Zero      → collinear.
 */
function crossZ(O: Pt, A: Pt, B: Pt): number {
  return (A.lng - O.lng) * (B.lat - O.lat) - (A.lat - O.lat) * (B.lng - O.lng);
}

/**
 * Convex hull of a point set — Jarvis march (gift wrapping).
 *
 * Why convex hull for shadow polygons:
 *   The ground shadow of a building is the Minkowski sum of the building's
 *   footprint and the shadow-direction line segment. For a convex footprint
 *   that sum is also convex, so the convex hull of
 *   {original_vertices ∪ shadow_offset_vertices} is the exact shadow boundary.
 *
 *   The previous [original…, shadow.reverse()] approach relied on the input
 *   winding order being consistent and the footprint being strictly convex.
 *   3D BAG data has near-duplicate vertices (float rounding) and occasional
 *   micro-concavities, which caused self-intersecting polygons. iOS renders
 *   those with the even-odd fill rule, producing "holes" in the fill area.
 *
 * O(n²) — negligible for n ≤ 30 (deduped hull vertices × 2).
 */
function convexHull(pts: Pt[]): Pt[] {
  const n = pts.length;
  if (n < 3) return pts;

  // Start with the leftmost point (min-lng), break ties by min-lat.
  let start = 0;
  for (let i = 1; i < n; i++) {
    if (
      pts[i]!.lng < pts[start]!.lng ||
      (pts[i]!.lng === pts[start]!.lng && pts[i]!.lat < pts[start]!.lat)
    ) {
      start = i;
    }
  }

  const hull: Pt[] = [];
  let cur = start;

  for (let step = 0; step <= n; step++) {
    hull.push(pts[cur]!);
    let next = (cur + 1) % n;
    for (let i = 0; i < n; i++) {
      if (crossZ(pts[cur]!, pts[next]!, pts[i]!) < 0) {
        next = i;
      }
    }
    cur = next;
    if (cur === start) break;
  }

  return hull;
}

/**
 * Strip consecutive duplicate (or near-duplicate) vertices.
 * 3D BAG data has runs of identical coordinates (float rounding artefacts)
 * that create zero-length edges. iOS (MKPolygon) can silently drop the fill
 * for polygons with degenerate edges.
 *
 * Threshold: 1e-5° ≈ 1 m.
 */
function dedupPoly(poly: [number, number][]): [number, number][] {
  const T = 1e-5;
  if (poly.length === 0) return poly;
  const out: [number, number][] = [poly[0]!];
  for (let i = 1; i < poly.length; i++) {
    const [plat, plng] = poly[i]!;
    const [llat, llng] = out[out.length - 1]!;
    if (Math.abs(plat - llat) > T || Math.abs(plng - llng) > T) {
      out.push(poly[i]!);
    }
  }
  // Remove last vertex if it duplicates first (closed-ring redundancy).
  if (out.length > 1) {
    const [flat, flng] = out[0]!;
    const [llat, llng] = out[out.length - 1]!;
    if (Math.abs(flat - llat) <= T && Math.abs(flng - llng) <= T) out.pop();
  }
  return out;
}

/**
 * Compute the ground-projected shadow polygon for a building.
 *
 * Returns the convex hull of {footprint vertices ∪ shadow-offset vertices}.
 * This is the correct outer boundary of the shadow volume for a convex
 * building footprint, and degrades gracefully (slightly over-fills) for
 * non-convex input. Always produces a simple, non-self-intersecting polygon.
 *
 * Returns `null` when the sun is below the horizon, the building has no
 * polygon data, or fewer than 3 unique vertices remain after deduplication.
 */
export function computeShadowPolygon(
  building: Building,
  sunAltitude: number,
  sunAzimuth: number,
): { latitude: number; longitude: number }[] | null {
  if (sunAltitude <= 0) return null;
  if (!building.poly || building.poly.length < 3) return null;

  const shadowDirRad = ((sunAzimuth + 180) % 360) * DEG;
  const rawLen = building.height / Math.tan(sunAltitude * DEG);
  const shadowLen = Math.min(rawLen, MAX_SHADOW_OVERLAY_M);

  const dLng = (shadowLen * Math.sin(shadowDirRad)) / METRES_PER_DEG_LNG;
  const dLat = (shadowLen * Math.cos(shadowDirRad)) / METRES_PER_DEG_LAT;

  const poly = dedupPoly(building.poly);
  if (poly.length < 3) return null;

  // Combine original + shadow-offset vertices, then take convex hull.
  const combined: Pt[] = [
    ...poly.map(([lat, lng]) => ({ lat, lng })),
    ...poly.map(([lat, lng]) => ({ lat: lat + dLat, lng: lng + dLng })),
  ];

  const hull = convexHull(combined);
  if (hull.length < 3) return null;

  return hull.map(({ lat, lng }) => ({ latitude: lat, longitude: lng }));
}

/**
 * Procedurally generate buildings around a neighbourhood centroid.
 * Used as a last-resort fallback if no real building data is available
 * AND the per-terrace data is empty.
 */
export function generateBuildingsForArea(
  area: { lat: number; lng: number; density: number; avgHeight: number; radius?: number },
  rng: () => number,
): Building[] {
  const buildings: Building[] = [];
  const count = Math.floor(20 * area.density) + 6;
  const radius = area.radius ?? 0.006;

  for (let i = 0; i < count; i++) {
    const angle = rng() * Math.PI * 2;
    const dist = rng() * radius;
    buildings.push({
      lat: area.lat + Math.sin(angle) * dist,
      lng: area.lng + Math.cos(angle) * dist,
      height: Math.max(5, area.avgHeight + (rng() - 0.5) * 14),
      width: 8 + rng() * 20,
    });
  }

  return buildings;
}
