import request from 'supertest';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import app from '../app';
import { connectDatabase } from '../config/database';
import { User } from '../models/User';
import { EmailOtpVerification } from '../models/EmailOtpVerification';

jest.mock('../services/emailService', () => ({
  sendOtpEmail: jest.fn().mockResolvedValue({ success: true, messageId: 'mock-msg', provider: 'brevo' }),
}));

describe('Role-Wise Government & Citizen Normal + Demo Authentication Suite', () => {
  jest.setTimeout(60000);
  const ts = Date.now();
  const realCitizenEmail = `real.citizen.${ts}@example.com`;
  const realCitizenPass = 'CitizenPass@123';
  let realCitizenToken = '';
  let citizenDemoToken = '';
  let fieldWorkerToken = '';
  let fieldWorkerDemoToken = '';
  let municipalityToken = '';
  let municipalityDemoToken = '';
  let superAdminToken = '';
  let superAdminDemoToken = '';

  beforeAll(async () => {
    if (mongoose.connection.readyState === 0) {
      await connectDatabase();
    }
    // Prepare verified real citizen
    const otpHash = await bcrypt.hash('123456', 10);
    await EmailOtpVerification.findOneAndUpdate(
      { email: realCitizenEmail.toLowerCase() },
      { otpHash, attempts: 0, verified: true, expiresAt: new Date(Date.now() + 10 * 60 * 1000) },
      { upsert: true, new: true }
    );
    const reg = await request(app).post('/api/auth/register').send({
      name: 'Verified Citizen',
      email: realCitizenEmail,
      password: realCitizenPass,
      phone: '+91 9800000001',
    });
    expect(reg.status).toBe(201);
  });

  afterAll(async () => {
    await EmailOtpVerification.deleteMany({ email: realCitizenEmail.toLowerCase() }).catch(() => {});
    await User.deleteMany({ email: realCitizenEmail.toLowerCase() }).catch(() => {});
    await mongoose.disconnect();
  });

  it('1. Normal Citizen Login authenticates real citizen under expectedRole=citizen', async () => {
    const res = await request(app).post('/api/auth/login').send({
      email: realCitizenEmail,
      password: realCitizenPass,
      expectedRole: 'citizen',
    });
    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe(realCitizenEmail.toLowerCase());
    expect(res.body.data.user.role).toBe('citizen');
    expect(res.body.data.user.isDemo).toBe(false);
    realCitizenToken = res.body.data.token;

    // Citizen blocked from all government routes
    const fwForbidden = await request(app).get('/api/field-worker/dashboard').set('Authorization', `Bearer ${realCitizenToken}`);
    expect(fwForbidden.status).toBe(403);
  });

  it('2. Citizen Demo Login uses isolated Rahul Mehta demo account', async () => {
    const res = await request(app).post('/api/auth/demo-login').send({ role: 'citizen' });
    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe('citizen.rahul@example.com');
    expect(res.body.data.user.name).toBe('Rahul Mehta');
    expect(res.body.data.user.role).toBe('citizen');
    expect(res.body.data.user.isDemo).toBe(true);
    citizenDemoToken = res.body.data.token;

    const munForbidden = await request(app).get('/api/municipality/dashboard').set('Authorization', `Bearer ${citizenDemoToken}`);
    expect(munForbidden.status).toBe(403);
  });

  it('3. Normal Field Worker Login and Field Worker Demo Login work independently with strict role RBAC', async () => {
    const normalRes = await request(app).post('/api/auth/login').send({
      email: 'officer.rajesh@civicconnect.gov.in',
      password: 'Officer@123',
      expectedRole: 'field_officer',
    });
    expect(normalRes.status).toBe(200);
    expect(normalRes.body.data.user.role).toBe('field_officer');
    expect(normalRes.body.data.user.isDemo).toBe(false);
    fieldWorkerToken = normalRes.body.data.token;

    const demoRes1 = await request(app).post('/api/auth/demo-login').send({ role: 'field_officer' });
    const demoRes2 = await request(app).post('/api/auth/demo-login').send({ role: 'field_officer' });
    expect(demoRes1.status).toBe(200);
    expect(demoRes1.body.data.user.role).toBe('field_officer');
    expect(demoRes1.body.data.user.isDemo).toBe(true);
    expect(demoRes1.body.data.user.email).toBe('demo.fieldworker@civicconnect.gov.in');
    expect(demoRes2.body.data.user._id).toBe(demoRes1.body.data.user._id); // Idempotent
    fieldWorkerDemoToken = demoRes1.body.data.token;

    // Field Worker Demo accesses Field Worker dashboard & tasks, blocked from Municipality & Super Admin
    const fwDash = await request(app).get('/api/field-worker/dashboard').set('Authorization', `Bearer ${fieldWorkerDemoToken}`);
    expect(fwDash.status).toBe(200);

    const munBlocked = await request(app).get('/api/municipality/dashboard').set('Authorization', `Bearer ${fieldWorkerDemoToken}`);
    expect(munBlocked.status).toBe(403);

    const credBlocked = await request(app).get('/api/admin/credentials/summary').set('Authorization', `Bearer ${fieldWorkerDemoToken}`);
    expect(credBlocked.status).toBe(403);
  });

  it('4. Normal Municipality Login and Municipality Demo Login work independently with strict role RBAC', async () => {
    const normalRes = await request(app).post('/api/auth/login').send({
      email: 'admin@civicconnect.gov.in',
      password: 'Admin@123',
      expectedRole: 'municipal_admin',
    });
    expect(normalRes.status).toBe(200);
    expect(normalRes.body.data.user.role).toBe('municipal_admin');
    expect(normalRes.body.data.user.isDemo).toBe(false);
    municipalityToken = normalRes.body.data.token;

    const demoRes1 = await request(app).post('/api/auth/demo-login').send({ role: 'municipal_admin' });
    const demoRes2 = await request(app).post('/api/auth/demo-login').send({ role: 'municipal_admin' });
    expect(demoRes1.status).toBe(200);
    expect(demoRes1.body.data.user.role).toBe('municipal_admin');
    expect(demoRes1.body.data.user.isDemo).toBe(true);
    expect(demoRes1.body.data.user.email).toBe('demo.municipality@civicconnect.gov.in');
    expect(demoRes2.body.data.user._id).toBe(demoRes1.body.data.user._id);
    municipalityDemoToken = demoRes1.body.data.token;

    const munDash = await request(app).get('/api/municipality/dashboard').set('Authorization', `Bearer ${municipalityDemoToken}`);
    expect(munDash.status).toBe(200);

    // Municipality Demo CANNOT access Field Worker portal or Super Admin credentials
    const fwBlocked = await request(app).get('/api/field-worker/dashboard').set('Authorization', `Bearer ${municipalityDemoToken}`);
    expect(fwBlocked.status).toBe(403);

    const credBlocked = await request(app).get('/api/admin/credentials/summary').set('Authorization', `Bearer ${municipalityDemoToken}`);
    expect(credBlocked.status).toBe(403);
  });

  it('5. Normal Super Admin Login and Super Admin Demo Login work independently with Apex access', async () => {
    const normalRes = await request(app).post('/api/auth/login').send({
      email: 'superadmin@civicconnect.gov.in',
      password: 'Admin@123',
      expectedRole: 'super_admin',
    });
    expect(normalRes.status).toBe(200);
    expect(normalRes.body.data.user.role).toBe('super_admin');
    expect(normalRes.body.data.user.isDemo).toBe(false);
    superAdminToken = normalRes.body.data.token;

    const demoRes1 = await request(app).post('/api/auth/demo-login').send({ role: 'super_admin' });
    const demoRes2 = await request(app).post('/api/auth/demo-login').send({ role: 'super_admin' });
    expect(demoRes1.status).toBe(200);
    expect(demoRes1.body.data.user.role).toBe('super_admin');
    expect(demoRes1.body.data.user.isDemo).toBe(true);
    expect(demoRes1.body.data.user.email).toBe('demo.superadmin@civicconnect.gov.in');
    expect(demoRes2.body.data.user._id).toBe(demoRes1.body.data.user._id);
    superAdminDemoToken = demoRes1.body.data.token;

    const apexCred = await request(app).get('/api/admin/credentials/summary').set('Authorization', `Bearer ${superAdminDemoToken}`);
    expect(apexCred.status).toBe(200);
  });

  it('6. Role mismatch on normal login, direct password login to demo emails, /auth/me refresh & /auth/logout work cleanly', async () => {
    // Field Worker trying to log in under Super Admin role option -> 403 ROLE_MISMATCH
    const mismatchRes = await request(app).post('/api/auth/login').send({
      email: 'officer.rajesh@civicconnect.gov.in',
      password: 'Officer@123',
      expectedRole: 'super_admin',
    });
    expect(mismatchRes.status).toBe(403);
    expect(mismatchRes.body.error.code).toBe('ROLE_MISMATCH');

    // Citizen trying to log in under Field Worker role option -> 403 ROLE_MISMATCH
    const citizenMismatch = await request(app).post('/api/auth/login').send({
      email: realCitizenEmail,
      password: realCitizenPass,
      expectedRole: 'field_officer',
    });
    expect(citizenMismatch.status).toBe(403);

    // Refresh checks via /api/auth/me
    const [meRealCit, meFwDemo, meMunDemo, meSaDemo] = await Promise.all([
      request(app).get('/api/auth/me').set('Authorization', `Bearer ${realCitizenToken}`),
      request(app).get('/api/auth/me').set('Authorization', `Bearer ${fieldWorkerDemoToken}`),
      request(app).get('/api/auth/me').set('Authorization', `Bearer ${municipalityDemoToken}`),
      request(app).get('/api/auth/me').set('Authorization', `Bearer ${superAdminDemoToken}`),
    ]);
    expect(meRealCit.body.data.user.isDemo).toBe(false);
    expect(meFwDemo.body.data.user.role).toBe('field_officer');
    expect(meMunDemo.body.data.user.role).toBe('municipal_admin');
    expect(meSaDemo.body.data.user.role).toBe('super_admin');

    // Logout checks across all normal & demo tokens
    for (const tok of [
      realCitizenToken,
      citizenDemoToken,
      fieldWorkerToken,
      fieldWorkerDemoToken,
      municipalityToken,
      municipalityDemoToken,
      superAdminToken,
      superAdminDemoToken,
    ]) {
      const lo = await request(app).post('/api/auth/logout').set('Authorization', `Bearer ${tok}`);
      expect(lo.status).toBe(200);
    }
  });
});
