/** Which terraces lie in the part of the map the user can see. */

/** Zoomed out past this (about 5 km top to bottom), the map shows the city. */
export const WHOLE_CITY_DELTA = 0.04;

/** Share of the screen above the bottom sheet at its usual height. */
export const MAP_CLEAR_SHARE = 0.4;

export interface MapArea {
  latitude: number;
  longitude: number;
  latitudeDelta: number;
  longitudeDelta: number;
}

interface Spot {
  lat: number;
  lng: number;
}

export function isWholeCity(area: MapArea): boolean {
  return area.latitudeDelta > WHOLE_CITY_DELTA;
}

/**
 * The items whose tables are on the map above the bottom sheet, in the order
 * given. The sheet hides the rest, so the list leaves those out too.
 */
export function inMapArea<T extends { terrace: Spot & { seat?: Spot } }>(
  items: readonly T[],
  area: MapArea,
): T[] {
  const top = area.latitude + area.latitudeDelta / 2;
  const bottom = top - area.latitudeDelta * MAP_CLEAR_SHARE;
  const left = area.longitude - area.longitudeDelta / 2;
  const right = area.longitude + area.longitudeDelta / 2;
  return items.filter(({ terrace }) => {
    const { lat, lng } = terrace.seat ?? terrace;
    return lat >= bottom && lat <= top && lng >= left && lng <= right;
  });
}
