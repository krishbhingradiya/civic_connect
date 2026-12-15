import mongoose from 'mongoose';
import {
  DEPARTMENTS_SEED,
  buildWardsSeed,
  buildSlaSeedRules,
  seedMunicipalData,
} from '../seed/seed';
import { Department } from '../models/Department';
import { Ward } from '../models/Ward';
import { SLAConfiguration } from '../models/SLAConfiguration';
import { Complaint } from '../models/Complaint';
import { ComplaintStatusHistory } from '../models/ComplaintStatusHistory';
import { ComplaintComment } from '../models/ComplaintComment';
import { Notification } from '../models/Notification';
import { AIAnalysis } from '../models/AIAnalysis';
import { AuditLog } from '../models/AuditLog';
import { User } from '../models/User';
import { env, isAllowedCorsOrigin } from '../config/env';

describe('Seed Safety, Schema Integrity & Production CORS Tests', () => {
  const originalSnapshot = {
    NODE_ENV: env.NODE_ENV,
    ENABLE_DEMO_DATA: env.ENABLE_DEMO_DATA,
    FRONTEND_URL: env.FRONTEND_URL,
    ALLOWED_ORIGINS: env.ALLOWED_ORIGINS,
  };

  afterEach(() => {
    Object.assign(env, originalSnapshot);
    jest.restoreAllMocks();
  });

  it('validates all 8 departments against Department schema with unique codes and slugs', () => {
    expect(DEPARTMENTS_SEED).toHaveLength(8);
    const codes = new Set(DEPARTMENTS_SEED.map((d) => d.code));
    const slugs = new Set(DEPARTMENTS_SEED.map((d) => d.slug));
    expect(codes.size).toBe(8);
    expect(slugs.size).toBe(8);

    for (const dept of DEPARTMENTS_SEED) {
      const err = new Department(dept).validateSync();
      expect(err).toBeUndefined();
    }
  });

  it('validates all 10 wards have closed GeoJSON Polygon rings and valid Point coordinates', () => {
    const wards = buildWardsSeed();
    expect(wards).toHaveLength(10);

    for (const w of wards) {
      const ring = w.boundary.coordinates[0];
      expect(ring.length).toBeGreaterThanOrEqual(4);
      expect(ring[0]).toEqual(ring[ring.length - 1]);
      expect(w.centerPoint.type).toBe('Point');
      const err = new Ward(w).validateSync();
      expect(err).toBeUndefined();
    }
  });

  it('validates all 44 SLA rules against SLAConfiguration schema', () => {
    const rules = buildSlaSeedRules();
    expect(rules).toHaveLength(44);
    for (const rule of rules) {
      const err = new SLAConfiguration(rule).validateSync();
      expect(err).toBeUndefined();
    }
  });

  it('skips demo users and sample complaints in production while preserving existing records without deleteMany', async () => {
    env.NODE_ENV = 'production';
    env.ENABLE_DEMO_DATA = false;

    const delUser = jest.spyOn(User, 'deleteMany');
    const delComplaint = jest.spyOn(Complaint, 'deleteMany');
    const delDept = jest.spyOn(Department, 'deleteMany');
    const delWard = jest.spyOn(Ward, 'deleteMany');

    jest.spyOn(Department, 'findOneAndUpdate').mockImplementation(
      (async (_q: any, update: any) => ({
        _id: new mongoose.Types.ObjectId(),
        ...update.$setOnInsert,
      })) as any
    );
    jest.spyOn(Ward, 'findOneAndUpdate').mockImplementation(
      (async (_q: any, update: any) => ({
        _id: new mongoose.Types.ObjectId(),
        ...update.$setOnInsert,
      })) as any
    );
    jest.spyOn(SLAConfiguration, 'findOneAndUpdate').mockResolvedValue({} as any);
    jest.spyOn(AuditLog, 'findOne').mockReturnValue({ lean: async () => ({ _id: 'exists' }) } as any);
    const userCreateSpy = jest.spyOn(User, 'create');
    const complaintCreateSpy = jest.spyOn(Complaint, 'create');

    const result = await seedMunicipalData({ skipConnect: true });

    expect(result.departments).toBe(8);
    expect(result.wards).toBe(10);
    expect(result.slaRules).toBe(44);
    expect(result.demoSeeded).toBe(false);
    expect(delUser).not.toHaveBeenCalled();
    expect(delComplaint).not.toHaveBeenCalled();
    expect(delDept).not.toHaveBeenCalled();
    expect(delWard).not.toHaveBeenCalled();
    expect(userCreateSpy).not.toHaveBeenCalled();
    expect(complaintCreateSpy).not.toHaveBeenCalled();
  });

  it('preserves existing users and complaints idempotently when re-run in dev mode', async () => {
    env.NODE_ENV = 'development';
    env.ENABLE_DEMO_DATA = true;

    jest.spyOn(Department, 'findOneAndUpdate').mockImplementation(
      (async (_q: any, update: any) => ({
        _id: new mongoose.Types.ObjectId(),
        ...update.$setOnInsert,
      })) as any
    );
    jest.spyOn(Ward, 'findOneAndUpdate').mockImplementation(
      (async (_q: any, update: any) => ({
        _id: new mongoose.Types.ObjectId(),
        ...update.$setOnInsert,
      })) as any
    );
    jest.spyOn(SLAConfiguration, 'findOneAndUpdate').mockResolvedValue({} as any);
    jest.spyOn(AuditLog, 'findOne').mockReturnValue({ lean: async () => ({ _id: 'exists' }) } as any);

    const existingId = new mongoose.Types.ObjectId();
    jest.spyOn(User, 'findOne').mockResolvedValue({ _id: existingId } as any);
    jest.spyOn(Complaint, 'findOne').mockReturnValue({ lean: async () => ({ _id: existingId }) } as any);
    jest.spyOn(Notification, 'findOne').mockReturnValue({ lean: async () => ({ _id: existingId }) } as any);

    const userCreateSpy = jest.spyOn(User, 'create');
    const complaintCreateSpy = jest.spyOn(Complaint, 'create');
    const aiSpy = jest.spyOn(AIAnalysis, 'create');
    const historySpy = jest.spyOn(ComplaintStatusHistory, 'create');
    const commentSpy = jest.spyOn(ComplaintComment, 'create');

    const result = await seedMunicipalData({ skipConnect: true });

    expect(result.demoSeeded).toBe(true);
    expect(result.createdUsersCount).toBe(0);
    expect(result.createdComplaintsCount).toBe(0);
    expect(userCreateSpy).not.toHaveBeenCalled();
    expect(complaintCreateSpy).not.toHaveBeenCalled();
    expect(aiSpy).not.toHaveBeenCalled();
    expect(historySpy).not.toHaveBeenCalled();
    expect(commentSpy).not.toHaveBeenCalled();
  });

  it('enforces ALLOWED_ORIGINS and FRONTEND_URL consistently in production CORS check', () => {
    env.NODE_ENV = 'production';
    env.FRONTEND_URL = 'https://citysync.example.com/';
    env.ALLOWED_ORIGINS = 'https://admin.citysync.example.com, https://citysync.example.com';

    expect(isAllowedCorsOrigin(undefined)).toBe(true);
    expect(isAllowedCorsOrigin('https://citysync.example.com')).toBe(true);
    expect(isAllowedCorsOrigin('https://admin.citysync.example.com/')).toBe(true);
    expect(isAllowedCorsOrigin('https://preview.vercel.app')).toBe(true);
    expect(isAllowedCorsOrigin('https://evil-phishing.example.net')).toBe(false);
  });
});
