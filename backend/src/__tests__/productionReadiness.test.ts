import request from 'supertest';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { v2 as cloudinary } from 'cloudinary';
import app from '../app';
import { env, validateProductionConfig } from '../config/env';
import { connectDatabase } from '../config/database';
import { CloudinaryProvider } from '../services/storage/CloudinaryProvider';
import { StorageService } from '../services/storage/storageService';
import { AIService, aiService } from '../ai/aiService';
import { GroqProvider } from '../ai/GroqProvider';
import { executeWithRetry, getGroqQueueState, resetGroqClientForTests } from '../ai/groqClient';
import { metricsRegistry } from '../middleware/observability';
import { User } from '../models/User';

function signAdminToken(user: any): string {
  return jwt.sign(
    { userId: user._id.toString(), role: user.role, departmentId: user.departmentId?.toString() },
    env.JWT_SECRET,
    { expiresIn: '1h' }
  );
}

describe('Phase 4 Production Readiness, Storage, Demo Isolation & Groq Queue Suite', () => {
  const originalProcessEnv = { ...process.env };
  const originalEnvSnapshot = {
    NODE_ENV: env.NODE_ENV,
    JWT_SECRET: env.JWT_SECRET,
    JWT_REFRESH_SECRET: env.JWT_REFRESH_SECRET,
    ENABLE_DEMO_DATA: env.ENABLE_DEMO_DATA,
    STORAGE_PROVIDER: env.STORAGE_PROVIDER,
    CLOUDINARY_CLOUD_NAME: env.CLOUDINARY_CLOUD_NAME,
    CLOUDINARY_API_KEY: env.CLOUDINARY_API_KEY,
    CLOUDINARY_API_SECRET: env.CLOUDINARY_API_SECRET,
    AI_PROVIDER: env.AI_PROVIDER,
    GROQ_API_KEY: env.GROQ_API_KEY,
    AI_CONCURRENCY_LIMIT: env.AI_CONCURRENCY_LIMIT,
    ALLOWED_ORIGINS: env.ALLOWED_ORIGINS,
  };

  beforeAll(async () => {
    if (mongoose.connection.readyState === 0) {
      await connectDatabase();
    }
  });

  afterEach(() => {
    process.env = { ...originalProcessEnv };
    Object.assign(env, originalEnvSnapshot);
    aiService.clearCaches();
    resetGroqClientForTests();
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await mongoose.disconnect();
  });

  describe('1. Production Environment Validation', () => {
    it('rejects default development JWT_SECRET when NODE_ENV is production', () => {
      env.NODE_ENV = 'production';
      env.JWT_SECRET = 'civicconnect-super-secret-jwt-key-2026';

      expect(() => validateProductionConfig()).toThrow(/JWT_SECRET must be set/i);
    });

    it('passes cleanly with strong production secrets without throwing on optional warnings', () => {
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
      env.NODE_ENV = 'production';
      env.JWT_SECRET = 'a'.repeat(48);
      env.JWT_REFRESH_SECRET = 'b'.repeat(48);
      env.STORAGE_PROVIDER = 'cloudinary';
      env.CLOUDINARY_CLOUD_NAME = 'demo-cloud';
      env.CLOUDINARY_API_KEY = 'demo-key';
      env.CLOUDINARY_API_SECRET = 'demo-secret';
      env.ALLOWED_ORIGINS = 'https://app.civicconnect.example.com';

      const res = validateProductionConfig();
      expect(Array.isArray(res.warnings)).toBe(true);
      warnSpy.mockRestore();
    });
  });

  describe('2. Persistent Cloudinary Storage & Media Support', () => {
    it('accepts video uploads up to MAX_VIDEO_SIZE_MB and uploads video/* with resource_type "video"', async () => {
      const provider = new CloudinaryProvider();
      const videoBuf = Buffer.alloc(12 * 1024 * 1024); // 12MB (> 10MB image limit, < 50MB video limit)

      const validation = provider.validateFile({
        buffer: videoBuf,
        originalname: 'evidence.webm',
        mimetype: 'video/webm',
        size: videoBuf.length,
      });
      expect(validation.valid).toBe(true);

      const uploadOptionsUsed: any[] = [];
      jest.spyOn(cloudinary.uploader, 'upload_stream').mockImplementation(((opts: any, cb: any) => {
        uploadOptionsUsed.push(opts);
        return {
          end: () => {
            cb(null, {
              secure_url: 'https://res.cloudinary.com/demo/video/upload/v1/civicconnect/ev.webm',
              public_id: 'civicconnect/ev',
              bytes: 1024,
              original_filename: 'ev',
            });
          },
        } as any;
      }) as any);

      const res = await provider.uploadFile({
        buffer: Buffer.from('mock-video-bytes'),
        originalname: 'evidence.webm',
        mimetype: 'video/webm',
        size: 16,
      });

      expect(uploadOptionsUsed[0]?.resource_type).toBe('video');
      expect(res.provider).toBe('cloudinary');
      expect(res.url).toContain('https://res.cloudinary.com/');
    });

    it('rejects empty buffers and unsupported mime types', () => {
      const provider = new CloudinaryProvider();
      expect(
        provider.validateFile({
          buffer: Buffer.alloc(0),
          originalname: 'empty.jpg',
          mimetype: 'image/jpeg',
          size: 0,
        }).valid
      ).toBe(false);

      expect(
        provider.validateFile({
          buffer: Buffer.from('abc'),
          originalname: 'script.sh',
          mimetype: 'application/x-sh',
          size: 3,
        }).valid
      ).toBe(false);
    });

    it('requires CLOUDINARY_API_SECRET before enabling Cloudinary in StorageService', () => {
      env.STORAGE_PROVIDER = 'cloudinary';
      env.CLOUDINARY_CLOUD_NAME = 'cloud';
      env.CLOUDINARY_API_KEY = 'key';
      env.CLOUDINARY_API_SECRET = '';

      const svcMissingSecret = new StorageService();
      expect(svcMissingSecret.getProviderName()).toBe('local');

      env.CLOUDINARY_API_SECRET = 'secret';
      const svcComplete = new StorageService();
      expect(svcComplete.getProviderName()).toBe('cloudinary');
    });

    it('parses base64 data URIs with codec parameters such as video/webm;codecs=vp8,opus', () => {
      const sample = 'data:video/webm;codecs=vp8,opus;base64,GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibQ==';
      const matches = sample.match(/^data:([^;]+)(?:;[^;]*)*?;base64,(.+)$/i);
      expect(matches).not.toBeNull();
      expect(matches?.[1].trim().toLowerCase()).toBe('video/webm');
    });
  });

  describe('3. Demo Data Isolation (Production Mode)', () => {
    it('excludes all in-memory demo datasets when ENABLE_DEMO_DATA is false', async () => {
      const admin = await User.findOne({ email: 'admin@civicconnect.gov.in' }).lean();
      if (!admin) return;

      env.ENABLE_DEMO_DATA = false;
      const token = signAdminToken(admin);

      const [challengesRes, projectsRes, reportsRes, uniRes, indRes, mapRes, analyticsRes, notifRes] =
        await Promise.all([
          request(app).get('/api/municipality/challenges').set('Authorization', `Bearer ${token}`),
          request(app).get('/api/municipality/projects').set('Authorization', `Bearer ${token}`),
          request(app).get('/api/municipality/reports').set('Authorization', `Bearer ${token}`),
          request(app).get('/api/municipality/universities').set('Authorization', `Bearer ${token}`),
          request(app).get('/api/municipality/industry').set('Authorization', `Bearer ${token}`),
          request(app).get('/api/municipality/map').set('Authorization', `Bearer ${token}`),
          request(app).get('/api/municipality/analytics').set('Authorization', `Bearer ${token}`),
          request(app).get('/api/municipality/notifications').set('Authorization', `Bearer ${token}`),
        ]);

      expect(challengesRes.status).toBe(200);
      const challengeList = challengesRes.body.data?.challenges || [];
      const challengeIds = challengeList.map((c: any) => c.challengeId);
      expect(challengeIds).not.toContain('CH-2026-089');
      expect(challengeList.every((c: any) => c.isDbRecord === true)).toBe(true);

      expect(projectsRes.status).toBe(200);
      expect(projectsRes.body.data.projects).toEqual([]);

      expect(reportsRes.status).toBe(200);
      expect(reportsRes.body.data).toEqual([]);

      expect(uniRes.status).toBe(200);
      expect(uniRes.body.data.universities).toEqual([]);

      expect(indRes.status).toBe(200);
      expect(indRes.body.data.industryPartners).toEqual([]);

      expect(mapRes.status).toBe(200);
      const demoMapMarkers = (mapRes.body.data.mapMarkers || []).filter((m: any) => m.properties?.isDemoData);
      expect(demoMapMarkers.length).toBe(0);

      expect(analyticsRes.status).toBe(200);
      expect(analyticsRes.body.data.isDemoData).toBeUndefined();

      expect(notifRes.status).toBe(200);
      const notifIds = (notifRes.body.data || []).map((n: any) => n.id);
      expect(notifIds).not.toContain('NOTIF-01');
    });
  });

  describe('4. Groq Concurrency Queue, Deduplication & Response Caching', () => {
    it('enforces bounded concurrency across parallel Groq executions', async () => {
      process.env.AI_CONCURRENCY_LIMIT = '2';
      resetGroqClientForTests();

      let maxObservedConcurrent = 0;
      let currentConcurrent = 0;

      const makeOp = () =>
        executeWithRetry(async () => {
          currentConcurrent++;
          maxObservedConcurrent = Math.max(maxObservedConcurrent, currentConcurrent);
          await new Promise((r) => setTimeout(r, 25));
          currentConcurrent--;
          return 'ok';
        });

      const results = await Promise.all([makeOp(), makeOp(), makeOp(), makeOp(), makeOp()]);
      expect(results).toEqual(['ok', 'ok', 'ok', 'ok', 'ok']);
      expect(maxObservedConcurrent).toBeLessThanOrEqual(2);
      expect(getGroqQueueState().activeInFlight).toBe(0);
      expect(getGroqQueueState().queued).toBe(0);
    });

    it('deduplicates concurrent identical requests with dedupeKey', async () => {
      let executions = 0;
      const runShared = () =>
        executeWithRetry(
          async () => {
            executions++;
            await new Promise((r) => setTimeout(r, 25));
            return 'shared-result';
          },
          { dedupeKey: 'test-dedupe-key' }
        );

      const [r1, r2, r3] = await Promise.all([runShared(), runShared(), runShared()]);
      expect(executions).toBe(1);
      expect(r1).toBe('shared-result');
      expect(r2).toBe('shared-result');
      expect(r3).toBe('shared-result');
    });

    it('caches repeated translateText calls and exposes Groq cache/fallback metrics', async () => {
      env.AI_PROVIDER = 'groq';
      env.GROQ_API_KEY = 'gsk_test_cache_key';
      process.env.GROQ_API_KEY = 'gsk_test_cache_key';

      const translateSpy = jest
        .spyOn(GroqProvider.prototype, 'translateText')
        .mockResolvedValue('અમારી શેરીમાં મોટો ખાડો છે.');

      const service = new AIService();
      service.clearCaches();

      const first = await service.translateText('There is a large pothole on our street.', 'gu');
      const second = await service.translateText('There is a large pothole on our street.', 'gu');

      expect(first).toBe('અમારી શેરીમાં મોટો ખાડો છે.');
      expect(second).toBe('અમારી શેરીમાં મોટો ખાડો છે.');
      expect(translateSpy).toHaveBeenCalledTimes(1);

      const snapshot = metricsRegistry.getSnapshot();
      expect(snapshot.groqAi).toHaveProperty('cacheHits');
      expect(snapshot.groqAi).toHaveProperty('deduplicated');
      expect(snapshot.groqAi).toHaveProperty('fallbacks');
      expect(snapshot.groqAi).toHaveProperty('activeInFlight');
      expect(snapshot.groqAi).toHaveProperty('queued');
      expect(snapshot.groqAi.cacheHits).toBeGreaterThanOrEqual(1);
    });
  });
});
