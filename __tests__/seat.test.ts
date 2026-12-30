/**
 * Terrace.seat — shade is measured from where the tables are, so the venue's
 * own building shades a terrace on its north side.
 */
import { computeSunScore } from '@/src/engines/scoring';
import { shadowCoverage } from '@/src/engines/shadow';
import type { Building, Facing } from '@/src/engines/types';
import { getBuildingsForTerrace } from '@/src/data/buildings';
import { TERRACES } from '@/src/data/terraces';
import { getTreesForTerrace } from '@/src/data/trees';

const M_LAT = 110540;
const M_LNG = 111320 * Math.cos((52.3676 * Math.PI) / 180);
const PIN = { lat: 52.36, lng: 4.9 };
const at = (east: number, north: number) => ({ lat: PIN.lat + north / M_LAT, lng: PIN.lng + east / M_LNG });
const corner = (e: number, n: number): [number, number] => [at(e, n).lat, at(e, n).lng];
/** The venue: 10 × 10 m and 15 m high, centred on the pin. */
const HOST: Building = {
  ...PIN, height: 15, width: 10,
  poly: [corner(-5, -5), corner(5, -5), corner(5, 5), corner(-5, 5)],
};
const NORTH = at(0, 8); // 3 m from the north wall
const SOUTH = at(0, -8);

describe('shade at the seat', () => {
  test("the venue's own building shades its north side, not its south side", () => {
    expect(shadowCoverage(NORTH, [HOST], 50, 180, true)).toBe(1);
    expect(shadowCoverage(SOUTH, [HOST], 50, 180, true)).toBe(0);
  });

  test('height is measured from the wall: 15 m high at 3 m hides the sun up to 78.7°', () => {
    expect(shadowCoverage(NORTH, [HOST], 78, 180, true)).toBe(1);
    expect(shadowCoverage(NORTH, [HOST], 84, 180, true)).toBe(0);
  });

  test('without a seat the pin still ignores its own building', () => {
    expect(shadowCoverage(PIN, [HOST], 50, 180)).toBe(0);
  });

  test('a north terrace far enough from the wall gets midday sun, with no facing penalty', () => {
    const t = { ...PIN, facing: 'N' as Facing };
    const far = computeSunScore({ ...t, seat: at(0, 30) }, 13.7, '2026-06-21', 'sunny', undefined, [HOST]);
    const near = computeSunScore({ ...t, seat: NORTH }, 13.7, '2026-06-21', 'sunny', undefined, [HOST]);
    expect(far.shadow).toBe(0);
    expect(near.shadow).toBe(1);
    expect(far.score).toBeGreaterThan(0.5);
    expect(near.score).toBeLessThan(0.15);
  });
});

describe('seat data', () => {
  const byName = (n: string) => TERRACES.find((t) => t.name === n)!;

  test('most terraces have a seat, close to their pin', () => {
    const seated = TERRACES.filter((t) => t.seat);
    expect(seated.length / TERRACES.length).toBeGreaterThan(0.9);
    for (const t of seated) {
      const d = Math.hypot((t.seat!.lat - t.lat) * M_LAT, (t.seat!.lng - t.lng) * M_LNG);
      expect(d).toBeLessThan(80);
    }
  });

  test('facings checked on aerial photos', () => {
    expect(byName('Café Mulder').facing).toBe('S');
    expect(byName('Café Het Schuim').facing).toBe('W');
    expect(byName('Café de Jaren').facing).toBe('SE');
  });

  test('Café Lomans has afternoon sun in June (its pin says shade)', () => {
    const t = byName('Café Lomans');
    const shade = computeSunScore(t, 15, '2026-06-21', 'sunny', undefined,
      getBuildingsForTerrace(t.id), getTreesForTerrace(t.id)).shadow;
    expect(shade).toBeLessThan(0.1);
  });
});
