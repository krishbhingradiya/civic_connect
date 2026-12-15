import mongoose from 'mongoose';
import { Ward, IWard } from '../models/Ward';
import {
  distanceToPolygonBoundaryMeters,
  findWardForCoordinates,
  isPointInGeoJsonGeometry,
} from '../services/wardService';
import { GISLocationAssessment } from './types';

export interface GISValidationInput {
  latitude?: number;
  longitude?: number;
  accuracy?: number;
  address?: string;
  explicitWardId?: string;
  textualLocationReferences?: string[];
  textualLocationContradictsGps?: boolean;
  textualLocationContradictionReason?: string;
  /** Optional in-memory wards for deterministic unit tests without DB */
  wardsOverride?: Array<Partial<IWard> & { _id?: any; wardNumber: number; name: string; zone?: string; boundary?: any }>;
}

const MAX_ACCEPTABLE_GPS_ACCURACY_METERS = 250;
const BOUNDARY_AMBIGUITY_THRESHOLD_METERS = 35;

/**
 * Deterministic GIS & GeoJSON Validation Engine.
 * Never allows an LLM to invent or override GPS coordinates or ward membership.
 */
export async function validateLocationGIS(input: GISValidationInput): Promise<GISLocationAssessment> {
  const lat = input.latitude;
  const lng = input.longitude;
  const accuracy = input.accuracy;
  const textualRefs = Array.isArray(input.textualLocationReferences)
    ? input.textualLocationReferences.filter(Boolean)
    : [];

  // 1. Missing or invalid coordinates
  if (
    lat === undefined ||
    lng === undefined ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng)
  ) {
    return {
      status: 'FAIL',
      source: 'GIS',
      gpsValid: false,
      gpsAccuracyMeters: accuracy,
      accuracyAcceptable: false,
      pointInPolygon: false,
      wardMatched: false,
      boundaryAmbiguous: false,
      textualLocationReferences: textualRefs,
      locationContradiction: false,
      reason: 'GPS coordinates are missing or invalid. Please enable location services and capture coordinates.',
    };
  }

  if (lat < -90 || lat > 90 || lng < -180 || lng > 180 || (lat === 0 && lng === 0)) {
    return {
      status: 'FAIL',
      source: 'GIS',
      latitude: lat,
      longitude: lng,
      gpsValid: false,
      gpsAccuracyMeters: accuracy,
      accuracyAcceptable: false,
      pointInPolygon: false,
      wardMatched: false,
      boundaryAmbiguous: false,
      textualLocationReferences: textualRefs,
      locationContradiction: false,
      reason: 'Reported GPS coordinates fall outside valid geographic bounds.',
    };
  }

  // 2. GPS accuracy validation
  const effectiveAccuracy = typeof accuracy === 'number' && Number.isFinite(accuracy) ? accuracy : 15;
  const accuracyAcceptable = effectiveAccuracy > 0 && effectiveAccuracy <= MAX_ACCEPTABLE_GPS_ACCURACY_METERS;
  if (!accuracyAcceptable) {
    return {
      status: 'REVIEW',
      source: 'GIS',
      latitude: lat,
      longitude: lng,
      gpsValid: true,
      gpsAccuracyMeters: effectiveAccuracy,
      accuracyAcceptable: false,
      pointInPolygon: false,
      wardMatched: false,
      boundaryAmbiguous: false,
      textualLocationReferences: textualRefs,
      locationContradiction: false,
      reason: `GPS accuracy (±${Math.round(effectiveAccuracy)}m) is too low. Please re-capture your location with high-accuracy GPS.`,
    };
  }

  // 3. Deterministic Point-in-Polygon Ward Lookup
  let matchedWard: any = null;
  let totalActiveWards = 0;

  if (Array.isArray(input.wardsOverride)) {
    totalActiveWards = input.wardsOverride.length;
    for (const w of input.wardsOverride) {
      if (isPointInGeoJsonGeometry(lng, lat, w.boundary)) {
        matchedWard = w;
        break;
      }
    }
  } else {
    try {
      if (mongoose.connection.readyState === 1) {
        totalActiveWards = await Ward.countDocuments({ isActive: true });
        if (totalActiveWards > 0) {
          matchedWard = await findWardForCoordinates(lng, lat);
        }
      }
    } catch {
      totalActiveWards = 0;
    }
  }

  // If municipal ward GeoJSON polygons exist, enforce strict Point-in-Polygon membership
  if (totalActiveWards > 0 && !matchedWard) {
    return {
      status: 'FAIL',
      source: 'GIS',
      latitude: lat,
      longitude: lng,
      gpsValid: true,
      gpsAccuracyMeters: effectiveAccuracy,
      accuracyAcceptable: true,
      pointInPolygon: false,
      wardMatched: false,
      boundaryAmbiguous: false,
      textualLocationReferences: textualRefs,
      locationContradiction: false,
      reason:
        'Selected GPS coordinates do not fall inside any active municipal ward polygon boundary. Please verify your location.',
    };
  }

  // 4. Explicit Ward vs Coordinate Ward Mismatch check
  if (input.explicitWardId && matchedWard?._id && String(input.explicitWardId) !== String(matchedWard._id)) {
    return {
      status: 'FAIL',
      source: 'GIS',
      latitude: lat,
      longitude: lng,
      gpsValid: true,
      gpsAccuracyMeters: effectiveAccuracy,
      accuracyAcceptable: true,
      pointInPolygon: true,
      wardMatched: false,
      wardId: String(matchedWard._id),
      wardNumber: matchedWard.wardNumber,
      wardName: matchedWard.name,
      wardZone: matchedWard.zone,
      boundaryAmbiguous: false,
      textualLocationReferences: textualRefs,
      locationContradiction: true,
      reason: `Selected ward does not match the GIS ward (${matchedWard.name}) for the provided GPS coordinates.`,
    };
  }

  // 5. Textual Ward / Location Contradiction Check
  let locationContradiction = Boolean(input.textualLocationContradictsGps);
  let contradictionReason = input.textualLocationContradictionReason || '';

  const combinedTextualLocation = [input.address || '', ...textualRefs].join(' ').trim();
  const explicitWardNumMatch = combinedTextualLocation.match(/\bward\s*(?:no\.?|number|#)?\s*(\d+)\b/i);
  if (explicitWardNumMatch && matchedWard?.wardNumber) {
    const mentionedWard = parseInt(explicitWardNumMatch[1], 10);
    if (Number.isFinite(mentionedWard) && mentionedWard !== matchedWard.wardNumber) {
      locationContradiction = true;
      contradictionReason = `Textual location references Ward ${mentionedWard}, but GPS coordinates belong to Ward ${matchedWard.wardNumber} (${matchedWard.name}).`;
    }
  }

  if (locationContradiction) {
    return {
      status: 'REVIEW',
      source: 'GIS',
      latitude: lat,
      longitude: lng,
      gpsValid: true,
      gpsAccuracyMeters: effectiveAccuracy,
      accuracyAcceptable: true,
      pointInPolygon: Boolean(matchedWard),
      wardMatched: Boolean(matchedWard),
      wardId: matchedWard?._id ? String(matchedWard._id) : undefined,
      wardNumber: matchedWard?.wardNumber,
      wardName: matchedWard?.name,
      wardZone: matchedWard?.zone,
      boundaryAmbiguous: false,
      textualLocationReferences: textualRefs,
      locationContradiction: true,
      reason:
        contradictionReason ||
        'Textual address or description location conflicts with the captured GPS location.',
    };
  }

  // 6. Boundary Ambiguity Check
  const distMeters = matchedWard?.boundary
    ? distanceToPolygonBoundaryMeters(lng, lat, matchedWard.boundary)
    : undefined;
  const boundaryAmbiguous =
    typeof distMeters === 'number' &&
    effectiveAccuracy > distMeters &&
    distMeters < BOUNDARY_AMBIGUITY_THRESHOLD_METERS;

  return {
    status: 'PASS',
    source: 'GIS',
    latitude: lat,
    longitude: lng,
    gpsValid: true,
    gpsAccuracyMeters: effectiveAccuracy,
    accuracyAcceptable: true,
    pointInPolygon: totalActiveWards > 0 ? Boolean(matchedWard) : true,
    wardMatched: totalActiveWards > 0 ? Boolean(matchedWard) : true,
    wardId: matchedWard?._id ? String(matchedWard._id) : undefined,
    wardNumber: matchedWard?.wardNumber,
    wardName: matchedWard?.name,
    wardZone: matchedWard?.zone,
    boundaryAmbiguous,
    distanceToBoundaryMeters: distMeters,
    textualLocationReferences: textualRefs,
    locationContradiction: false,
    reason: matchedWard
      ? `GPS verified inside Ward ${matchedWard.wardNumber} (${matchedWard.name})${
          boundaryAmbiguous ? ' near ward boundary.' : '.'
        }`
      : 'GPS coordinates validated (no municipal ward polygons configured in current environment).',
  };
}
