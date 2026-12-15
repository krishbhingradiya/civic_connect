import { Ward, IWard } from '../models/Ward';

export interface PureGeoWardMatch {
  ward: IWard | null;
  pointInPolygon: boolean;
  boundaryAmbiguous: boolean;
  distanceToBoundaryMeters?: number;
}

/**
 * Ray-casting Point-in-Polygon check for GeoJSON Polygon or MultiPolygon.
 */
export function isPointInGeoJsonGeometry(
  longitude: number,
  latitude: number,
  geometry?: { type?: string; coordinates?: any } | null
): boolean {
  if (!geometry || !geometry.coordinates) return false;

  const pointInRing = (lng: number, lat: number, ring: number[][]): boolean => {
    if (!Array.isArray(ring) || ring.length < 3) return false;
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0];
      const yi = ring[i][1];
      const xj = ring[j][0];
      const yj = ring[j][1];
      const intersect =
        yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-15) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  };

  const pointInPolygonCoords = (lng: number, lat: number, rings: number[][][]): boolean => {
    if (!Array.isArray(rings) || rings.length === 0) return false;
    if (!pointInRing(lng, lat, rings[0])) return false;
    // Exclude holes if present
    for (let h = 1; h < rings.length; h++) {
      if (pointInRing(lng, lat, rings[h])) return false;
    }
    return true;
  };

  if (geometry.type === 'Polygon') {
    return pointInPolygonCoords(longitude, latitude, geometry.coordinates);
  }
  if (geometry.type === 'MultiPolygon' && Array.isArray(geometry.coordinates)) {
    return geometry.coordinates.some((poly: number[][][]) => pointInPolygonCoords(longitude, latitude, poly));
  }
  return false;
}

/**
 * Computes approximate minimum distance in meters from a point to polygon outer boundary edges.
 */
export function distanceToPolygonBoundaryMeters(
  longitude: number,
  latitude: number,
  geometry?: { type?: string; coordinates?: any } | null
): number | undefined {
  if (!geometry || !geometry.coordinates) return undefined;

  const rings: number[][][] =
    geometry.type === 'Polygon'
      ? [geometry.coordinates[0]]
      : geometry.type === 'MultiPolygon'
      ? geometry.coordinates.map((p: number[][][]) => p[0])
      : [];

  if (rings.length === 0) return undefined;

  const metersPerDegLat = 111_320;
  const metersPerDegLng = 111_320 * Math.cos((latitude * Math.PI) / 180);

  let minDist = Infinity;
  for (const ring of rings) {
    if (!Array.isArray(ring) || ring.length < 2) continue;
    for (let i = 0; i < ring.length - 1; i++) {
      const [ax, ay] = ring[i];
      const [bx, by] = ring[i + 1];
      const px = (longitude - ax) * metersPerDegLng;
      const py = (latitude - ay) * metersPerDegLat;
      const dx = (bx - ax) * metersPerDegLng;
      const dy = (by - ay) * metersPerDegLat;
      const lenSq = dx * dx + dy * dy;
      const t = lenSq > 0 ? Math.max(0, Math.min(1, (px * dx + py * dy) / lenSq)) : 0;
      const projX = t * dx;
      const projY = t * dy;
      const dist = Math.hypot(px - projX, py - projY);
      if (dist < minDist) minDist = dist;
    }
  }

  return Number.isFinite(minDist) ? Math.round(minDist * 10) / 10 : undefined;
}

/**
 * Strict deterministic Point-in-Polygon ward lookup.
 * NEVER fabricates or guesses a ward outside polygon boundaries.
 */
export async function findWardForCoordinates(
  longitude: number,
  latitude: number
): Promise<IWard | null> {
  if (
    !Number.isFinite(longitude) ||
    !Number.isFinite(latitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180 ||
    (latitude === 0 && longitude === 0)
  ) {
    return null;
  }

  try {
    const matchingWard = await Ward.findOne({
      isActive: true,
      boundary: {
        $geoIntersects: {
          $geometry: {
            type: 'Point',
            coordinates: [longitude, latitude],
          },
        },
      },
    });

    if (matchingWard) {
      return matchingWard;
    }

    // Secondary pure-JS GeoJSON polygon scan in case spatial index is warming up
    const activeWards = await Ward.find({ isActive: true });
    for (const w of activeWards) {
      if (isPointInGeoJsonGeometry(longitude, latitude, w.boundary as any)) {
        return w;
      }
    }

    return null;
  } catch (error) {
    console.warn('Ward lookup error:', error);
    return null;
  }
}

export async function getAllWards(): Promise<IWard[]> {
  return Ward.find({ isActive: true }).sort({ wardNumber: 1 });
}
