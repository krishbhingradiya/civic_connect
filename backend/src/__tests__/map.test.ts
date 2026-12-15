import request from 'supertest';
import mongoose from 'mongoose';
import app from '../app';
import { connectDatabase } from '../config/database';

describe('GIS Map API — Optimization, Filtering, Pagination & Geospatial BBox Suite', () => {
  beforeAll(async () => {
    if (mongoose.connection.readyState === 0) {
      await connectDatabase();
    }
  });

  afterAll(async () => {
    await mongoose.disconnect();
  });

  it('GET /api/map/complaints — returns valid GeoJSON FeatureCollection and pagination metadata', async () => {
    const res = await request(app).get('/api/map/complaints');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.type).toBe('FeatureCollection');
    expect(Array.isArray(res.body.data.features)).toBe(true);
    expect(typeof res.body.count).toBe('number');
    expect(res.body.count).toBe(res.body.data.features.length);
    expect(res.body.pagination).toEqual(
      expect.objectContaining({
        page: 1,
        limit: 200,
        returned: res.body.count,
      })
    );
  });

  it('GET /api/map/complaints — respects category/status filters and limit/page pagination', async () => {
    const res = await request(app).get('/api/map/complaints?limit=2&page=1');
    expect(res.status).toBe(200);
    expect(res.body.data.features.length).toBeLessThanOrEqual(2);
    expect(res.body.pagination.limit).toBe(2);
    expect(res.body.pagination.page).toBe(1);

    const filtered = await request(app).get('/api/map/complaints?category=pothole');
    expect(filtered.status).toBe(200);
    for (const f of filtered.body.data.features) {
      expect(f.properties.category).toBe('pothole');
    }
  });

  it('GET /api/map/complaints — supports valid geospatial bbox query and rejects malformed bbox (400)', async () => {
    // Broad Gujarat bounding box
    const validRes = await request(app).get('/api/map/complaints?bbox=68.0,20.0,75.0,25.0');
    expect(validRes.status).toBe(200);
    expect(validRes.body.data.type).toBe('FeatureCollection');

    // Ocean box with no city complaints
    const emptyRes = await request(app).get('/api/map/complaints?bbox=10.0,10.0,11.0,11.0');
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.body.count).toBe(0);
    expect(emptyRes.body.data.features).toEqual([]);

    // Inverted/malformed bbox
    const badRes = await request(app).get('/api/map/complaints?bbox=invalid,coords');
    expect(badRes.status).toBe(400);
    expect(badRes.body.success).toBe(false);
    expect(badRes.body.error.code).toBe('INVALID_BBOX');
  });

  it('GET /api/map/wards and /api/map/hotspots — remain functional and intact', async () => {
    const [wardsRes, hotspotsRes] = await Promise.all([
      request(app).get('/api/map/wards'),
      request(app).get('/api/map/hotspots'),
    ]);
    expect(wardsRes.status).toBe(200);
    expect(wardsRes.body.data.type).toBe('FeatureCollection');
    expect(hotspotsRes.status).toBe(200);
    expect(Array.isArray(hotspotsRes.body.data)).toBe(true);
  });
});
