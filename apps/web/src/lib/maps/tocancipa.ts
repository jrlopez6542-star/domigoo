export type MapPoint = { lat: number; lng: number };

// Extensión visual con margen; el polígono PostGIS sigue autorizando la zona real.
// Base: apps/api/src/geo/tocancipa-25817.geojson (OSM 1346513).
export const TOCANCIPA_BOUNDS: [number, number, number, number] = [-73.994, 4.912, -73.871, 5.036];
export const TOCANCIPA_CENTER: MapPoint = { lat: 4.9701, lng: -73.918 };

export function isInsideBounds(point: MapPoint): boolean {
  const [west, south, east, north] = TOCANCIPA_BOUNDS;
  return point.lng >= west && point.lng <= east && point.lat >= south && point.lat <= north;
}

export function clampToBounds(point: MapPoint): MapPoint {
  const [west, south, east, north] = TOCANCIPA_BOUNDS;
  return {
    lng: Number.isFinite(point.lng)
      ? Math.min(east, Math.max(west, point.lng))
      : TOCANCIPA_CENTER.lng,
    lat: Number.isFinite(point.lat)
      ? Math.min(north, Math.max(south, point.lat))
      : TOCANCIPA_CENTER.lat,
  };
}

export function parseManualPoint(lat: string, lng: string): MapPoint | null {
  const parse = (value: string) => {
    const clean = value.trim().replace(",", ".");
    return /^-?\d+(\.\d+)?$/.test(clean) ? Number(clean) : Number.NaN;
  };
  const point = { lat: parse(lat), lng: parse(lng) };
  return isInsideBounds(point) ? point : null;
}
