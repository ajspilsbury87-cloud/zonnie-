/**
 * treeShadowCoverage — the crown is an ELEVATED band [trunkHeight, height],
 * so it blocks only when the sun's altitude falls inside that band: high sun
 * clears the crown top, low sun passes under through the transparent trunk.
 */
import { computeSunScore } from '@/src/engines/scoring';
import { deciduousOpacity, treeShadowCoverage } from '@/src/engines/shadow';
import type { Tree } from '@/src/engines/types';
import treesJson from '@/src/data/trees.json';

const M_LAT = 110540;
const TERRACE = { lat: 52.36, lng: 4.9 };

/** A tree `d` metres due SOUTH of the terrace (azimuth 180°). */
function treeSouth(d: number, height: number, trunkHeight?: number): Tree {
  return { lat: TERRACE.lat - d / M_LAT, lng: TERRACE.lng, height, crownRadius: 4, trunkHeight };
}

const SOUTH = 180;
// Tree 20 m away, 12 m tall, 2.5 m trunk → crown band spans
// atan(2.5/20)=7.1° … atan(12/20)=31.0°.
const TREE = treeSouth(20, 12, 2.5);

describe('treeShadowCoverage — elevated crown band', () => {
  test('mid-altitude sun inside the band is blocked', () => {
    // 20° is between 7.1° and 31° → fully blocked.
    expect(treeShadowCoverage(TERRACE, [TREE], 20, SOUTH)).toBeGreaterThan(0.9);
  });

  test('high sun clears the crown top (old model wrongly let this through)', () => {
    // 45° is above the 31° crown top → sun clears it → not blocked.
    expect(treeShadowCoverage(TERRACE, [TREE], 45, SOUTH)).toBeLessThan(0.1);
  });

  test('low sun passes under the crown through the transparent trunk', () => {
    // 4° is below the 7.1° crown bottom → passes under → not blocked
    // (the old model blocked this, treating the crown as a ground block).
    expect(treeShadowCoverage(TERRACE, [TREE], 4, SOUTH)).toBeLessThan(0.1);
  });

  test('sun below the horizon is fully blocked (night)', () => {
    expect(treeShadowCoverage(TERRACE, [TREE], -2, SOUTH)).toBe(1);
  });

  test('no trees → no coverage', () => {
    expect(treeShadowCoverage(TERRACE, [], 20, SOUTH)).toBe(0);
  });

  test('sun on the opposite side (azimuth) is not blocked', () => {
    // Tree is due south; sun due north (0°) can't be behind it.
    expect(treeShadowCoverage(TERRACE, [TREE], 20, 0)).toBeLessThan(0.1);
  });

  test('trunkHeight absent → band starts at the ground (blocks low sun too)', () => {
    const noTrunk = treeSouth(20, 12); // no trunkHeight
    // At 4° a trunkless tree still blocks (no transparent gap).
    expect(treeShadowCoverage(TERRACE, [noTrunk], 4, SOUTH)).toBeGreaterThan(0.9);
  });
});

describe('trees lose their leaves in winter', () => {
  const evergreen: Tree = { ...TREE, evergreen: true };

  test('leaf calendar: full in summer, half in winter, in between in spring and autumn', () => {
    for (const d of ['2027-05-05', '2027-07-15', '2027-10-15']) expect(deciduousOpacity(d)).toBe(1);
    for (const d of ['2026-11-15', '2026-12-31', '2027-01-01', '2027-04-10']) expect(deciduousOpacity(d)).toBe(0.5);
    for (const d of ['2027-04-27', '2027-10-31']) {
      expect(deciduousOpacity(d)).toBeGreaterThan(0.5);
      expect(deciduousOpacity(d)).toBeLessThan(1);
    }
  });

  test('a bare tree blocks half the sun, two in line block more', () => {
    expect(treeShadowCoverage(TERRACE, [TREE], 20, SOUTH, 0.5)).toBeCloseTo(0.5);
    expect(treeShadowCoverage(TERRACE, [TREE, treeSouth(28, 14, 2.5)], 20, SOUTH, 0.5)).toBeCloseTo(0.75);
  });

  test('an evergreen blocks fully all year', () => {
    expect(treeShadowCoverage(TERRACE, [evergreen], 20, SOUTH, 0.5)).toBe(1);
    expect(treeShadowCoverage(TERRACE, [TREE, evergreen], 20, SOUTH, 0.5)).toBe(1);
  });

  test('the score uses the date: December sun gets through a bare tree', () => {
    const t = { ...TERRACE, facing: 'S' as const };
    const shade = (tree: Tree, date: string, hour: number) =>
      computeSunScore(t, hour, date, 'sunny', undefined, [], [tree]).shadow;
    const near = { ...treeSouth(10, 28, 2.5), crownRadius: 7 };
    expect(shade(TREE, '2026-12-21', 12.7)).toBeCloseTo(0.5);
    expect(shade(evergreen, '2026-12-21', 12.7)).toBe(1);
    expect(shade(near, '2026-06-21', 13.7)).toBe(1);
  });

  test('the tree data marks evergreens', () => {
    const all = Object.values(treesJson as Record<string, Tree[]>).flat();
    const share = all.filter((x) => x.evergreen).length / all.length;
    expect(share).toBeGreaterThan(0.002);
    expect(share).toBeLessThan(0.1);
  });
});
