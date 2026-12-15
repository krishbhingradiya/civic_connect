import { Request, Response } from 'express';
import { Complaint } from '../models/Complaint';
import { Ward } from '../models/Ward';
import { getReferenceData } from '../utils/refCache';

const DEFAULT_MAP_LIMIT = 200;
const MAX_MAP_LIMIT = 300;

export async function getMapComplaints(req: Request, res: Response) {
  try {
    const { category, status, priority, wardId, departmentId, slaState, bbox, page, limit } = req.query;

    const parsedLimit = Math.min(
      MAX_MAP_LIMIT,
      Math.max(1, parseInt(String(limit || DEFAULT_MAP_LIMIT), 10) || DEFAULT_MAP_LIMIT)
    );
    const parsedPage = Math.max(1, parseInt(String(page || '1'), 10) || 1);
    const skip = (parsedPage - 1) * parsedLimit;

    const query: any = {
      'location.coordinates.0': { $exists: true },
    };

    if (category) query.category = category;
    if (status) query.status = status;
    if (priority) query.priority = priority;
    if (wardId) query.wardId = wardId;
    if (departmentId) query.departmentId = departmentId;
    if (slaState) query.slaState = slaState;

    // Optional viewport bounding-box filter: bbox=minLng,minLat,maxLng,maxLat (uses 2dsphere index)
    if (bbox !== undefined && String(bbox).trim() !== '') {
      const parts = String(bbox)
        .split(',')
        .map((n) => parseFloat(n.trim()));
      if (
        parts.length !== 4 ||
        parts.some((n) => !Number.isFinite(n)) ||
        parts[0] >= parts[2] ||
        parts[1] >= parts[3] ||
        parts[0] < -180 ||
        parts[2] > 180 ||
        parts[1] < -90 ||
        parts[3] > 90
      ) {
        return res.status(400).json({
          success: false,
          error: {
            code: 'INVALID_BBOX',
            message: 'bbox must be formatted as minLng,minLat,maxLng,maxLat with valid coordinates.',
          },
        });
      }

      const [minLng, minLat, maxLng, maxLat] = parts;
      query.location = {
        $geoWithin: {
          $box: [
            [minLng, minLat],
            [maxLng, maxLat],
          ],
        },
      };
    }

    const [rawComplaints, refs] = await Promise.all([
      Complaint.find(query)
        .select({
          complaintNumber: 1,
          title: 1,
          category: 1,
          status: 1,
          priority: 1,
          slaState: 1,
          location: 1,
          wardId: 1,
          departmentId: 1,
          createdAt: 1,
          photos: { $slice: 1 },
        })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parsedLimit + 1)
        .lean(),
      getReferenceData(),
    ]);

    const hasMore = rawComplaints.length > parsedLimit;
    const complaints = hasMore ? rawComplaints.slice(0, parsedLimit) : rawComplaints;

    const geojson = {
      type: 'FeatureCollection',
      features: complaints.map((c) => {
        const deptObj = c.departmentId ? refs.deptsById.get(c.departmentId.toString()) : null;
        const wardObj = c.wardId ? refs.wardsById.get(c.wardId.toString()) : null;
        return {
          type: 'Feature',
          geometry: c.location,
          properties: {
            id: c._id,
            complaintNumber: c.complaintNumber,
            title: c.title,
            category: c.category,
            status: c.status,
            priority: c.priority,
            slaState: c.slaState,
            department: deptObj?.name,
            ward: wardObj?.name,
            wardNumber: wardObj?.wardNumber,
            photo: c.photos?.[0],
            createdAt: c.createdAt,
          },
        };
      }),
    };

    res.json({
      success: true,
      data: geojson,
      count: complaints.length,
      pagination: {
        page: parsedPage,
        limit: parsedLimit,
        returned: complaints.length,
        hasMore,
      },
    });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: { code: 'MAP_FETCH_FAILED', message: error.message },
    });
  }
}

export async function getMapHotspots(_req: Request, res: Response) {
  try {
    // Spatial grid aggregation (approx 200m grid cell clustering)
    // Round lat/lng to 3 decimal places (~110 meters)
    const hotspots = await Complaint.aggregate([
      {
        $match: {
          status: { $nin: ['resolved', 'closed', 'rejected'] },
          'location.coordinates': { $exists: true },
        },
      },
      {
        $project: {
          category: 1,
          priority: 1,
          gridLng: {
            $divide: [
              { $round: [{ $multiply: [{ $arrayElemAt: ['$location.coordinates', 0] }, 1000] }] },
              1000,
            ],
          },
          gridLat: {
            $divide: [
              { $round: [{ $multiply: [{ $arrayElemAt: ['$location.coordinates', 1] }, 1000] }] },
              1000,
            ],
          },
        },
      },
      {
        $group: {
          _id: { lng: '$gridLng', lat: '$gridLat' },
          count: { $sum: 1 },
          criticalCount: {
            $sum: { $cond: [{ $eq: ['$priority', 'critical'] }, 1, 0] },
          },
          categories: { $addToSet: '$category' },
        },
      },
      { $sort: { count: -1 } },
      { $limit: 50 },
    ]);

    const formatted = hotspots.map((h) => {
      let densityLevel: 'low' | 'medium' | 'high' | 'critical' = 'low';
      if (h.count >= 6 || h.criticalCount >= 2) densityLevel = 'critical';
      else if (h.count >= 4) densityLevel = 'high';
      else if (h.count >= 2) densityLevel = 'medium';

      return {
        coordinates: [h._id.lng, h._id.lat] as [number, number],
        count: h.count,
        criticalCount: h.criticalCount,
        densityLevel,
        topCategories: h.categories.slice(0, 3),
      };
    });

    res.json({ success: true, data: formatted });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: { code: 'HOTSPOTS_FAILED', message: error.message },
    });
  }
}

export async function getMapWards(_req: Request, res: Response) {
  try {
    const [refs, activeComplaintCounts] = await Promise.all([
      getReferenceData(),
      Complaint.aggregate([
        {
          $match: {
            status: { $nin: ['resolved', 'closed', 'rejected'] },
          },
        },
        {
          $group: {
            _id: '$wardId',
            count: { $sum: 1 },
          },
        },
      ]),
    ]);

    const wards = refs.wards.filter((w: any) => w.isActive !== false);
    const countMap = new Map(activeComplaintCounts.map((c) => [c._id ? c._id.toString() : '', c.count]));

    const geojson = {
      type: 'FeatureCollection',
      features: wards.map((w) => ({
        type: 'Feature',
        geometry: w.boundary,
        properties: {
          id: w._id,
          wardNumber: w.wardNumber,
          name: w.name,
          zone: w.zone,
          population: w.population,
          activeComplaints: countMap.get(w._id.toString()) || 0,
          center: w.centerPoint?.coordinates,
        },
      })),
    };

    res.json({ success: true, data: geojson });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      error: { code: 'WARDS_MAP_FAILED', message: error.message },
    });
  }
}

export async function geocodeLocation(req: Request, res: Response) {
  try {
    const query = req.query.q as string;
    if (!query || query.trim().length < 2) {
      return res.json({ success: true, data: [] });
    }

    const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(
      query.trim()
    )}&countrycodes=in&limit=6&addressdetails=1`;

    const response = await fetch(url, {
      headers: {
        'User-Agent': 'CivicConnect-National-Grievance-Platform/1.0 (civicconnect.gov.in)',
      },
    });

    if (!response.ok) {
      return res.json({ success: true, data: [] });
    }

    const data: any = await response.json();
    const suggestions = (Array.isArray(data) ? data : []).map((item: any) => ({
      displayName: item.display_name,
      lat: parseFloat(item.lat),
      lng: parseFloat(item.lon),
      address: item.address || {},
      type: item.type,
    }));

    res.json({ success: true, data: suggestions });
  } catch (error: any) {
    res.json({ success: true, data: [] });
  }
}

// In-memory cache for reverse geocoding to speed up repeated lookups and prevent slow request warnings
const geocodeCache = new Map<string, { displayName: string; address: any }>();
const MAX_GEOCODE_CACHE = 1000;

export async function reverseGeocodeLocation(req: Request, res: Response) {
  try {
    const lat = parseFloat(req.query.lat as string);
    const lng = parseFloat(req.query.lng as string);

    if (isNaN(lat) || isNaN(lng)) {
      return res.status(400).json({
        success: false,
        error: { code: 'INVALID_COORDINATES', message: 'Valid lat and lng required.' },
      });
    }

    // Cache key rounded to 4 decimals (~11m precision)
    const cacheKey = `${lat.toFixed(4)},${lng.toFixed(4)}`;
    const cached = geocodeCache.get(cacheKey);
    if (cached) {
      return res.json({
        success: true,
        data: cached,
      });
    }

    const url = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);

    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'CivicConnect-National-Grievance-Platform/1.0 (civicconnect.gov.in)',
      },
    });
    clearTimeout(timeout);

    if (!response.ok) {
      return res.json({
        success: true,
        data: { address: `Coordinates: ${lat.toFixed(5)}, ${lng.toFixed(5)}` },
      });
    }

    const data: any = await response.json();
    const result = {
      displayName: data.display_name || `Coordinates: ${lat.toFixed(5)}, ${lng.toFixed(5)}`,
      address: data.address || {},
    };

    if (geocodeCache.size >= MAX_GEOCODE_CACHE) {
      const first = geocodeCache.keys().next().value;
      if (first) geocodeCache.delete(first);
    }
    geocodeCache.set(cacheKey, result);

    res.json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    res.json({
      success: true,
      data: { address: 'Captured via Map Location' },
    });
  }
}
