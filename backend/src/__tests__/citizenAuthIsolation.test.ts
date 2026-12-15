import request from 'supertest';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import app from '../app';
import { env } from '../config/env';
import { User } from '../models/User';
import { EmailOtpVerification } from '../models/EmailOtpVerification';
import { Complaint } from '../models/Complaint';
import { connectDatabase } from '../config/database';

jest.mock('../services/emailService', () => ({
  sendOtpEmail: jest.fn().mockResolvedValue({ success: true, messageId: 'test-otp-msg', provider: 'brevo' }),
}));

describe('CitySync Citizen Registration, Login & Demo Account Isolation — 10 Mandatory Scenarios', () => {
  const ts = Date.now();
  const citizen1Email = `citizen.one.${ts}@example.com`;
  const citizen1Pass = 'CitizenOne@123';
  const citizen2Email = `citizen.two.${ts}@example.com`;
  const citizen2Pass = 'CitizenTwo@456';
  const unverifiedEmail = `unverified.${ts}@example.com`;
  const unverifiedPass = 'Unverified@123';

  let citizen1Token = '';
  let citizen1Id = '';
  let citizen2Token = '';
  let citizen2Id = '';
  let demoToken = '';
  let demoUserId = '';

  const cleanupEmails = [citizen1Email, citizen2Email, unverifiedEmail];
  const createdComplaintIds: string[] = [];

  jest.setTimeout(60000);

  beforeAll(async () => {
    if (mongoose.connection.readyState === 0) {
      await connectDatabase();
    }
  });

  afterAll(async () => {
    if (createdComplaintIds.length > 0) {
      await Complaint.deleteMany({ _id: { $in: createdComplaintIds } }).catch(() => {});
    }
    await EmailOtpVerification.deleteMany({ email: { $in: cleanupEmails } }).catch(() => {});
    await User.deleteMany({ email: { $in: cleanupEmails } }).catch(() => {});
    await mongoose.disconnect();
  });

  async function registerVerifiedCitizen(name: string, email: string, password: string, phone: string) {
    const otpCode = '739204';
    const otpHash = await bcrypt.hash(otpCode, 10);
    await EmailOtpVerification.findOneAndUpdate(
      { email: email.toLowerCase() },
      {
        otpHash,
        attempts: 0,
        verified: false,
        expiresAt: new Date(Date.now() + 5 * 60 * 1000),
        lastSentAt: new Date(Date.now() - 120 * 1000),
      },
      { upsert: true, new: true }
    );

    const verifyRes = await request(app)
      .post('/api/auth/email/verify-otp')
      .send({ email, otp: otpCode });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.verified).toBe(true);

    return request(app)
      .post('/api/auth/register')
      .send({ name, email, password, phone, role: 'super_admin' }); // Attempt role escalation to test hardening
  }

  it('1. Newly registered citizen logs in successfully with own unique ID, citizen role, and non-Rahul profile', async () => {
    const regRes = await registerVerifiedCitizen('Aarav Patel', citizen1Email, citizen1Pass, '+91 9811111111');
    expect(regRes.status).toBe(201);
    expect(regRes.body.success).toBe(true);
    expect(regRes.body.data.user.name).toBe('Aarav Patel');
    expect(regRes.body.data.user.email).toBe(citizen1Email.toLowerCase());
    expect(regRes.body.data.user.role).toBe('citizen'); // Role escalation blocked
    expect(regRes.body.data.user.isDemo).toBe(false);

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: citizen1Email, password: citizen1Pass });

    expect(loginRes.status).toBe(200);
    expect(loginRes.body.success).toBe(true);
    expect(loginRes.body.data.token).toBeDefined();
    expect(loginRes.body.data.user.name).toBe('Aarav Patel');
    expect(loginRes.body.data.user.email).toBe(citizen1Email.toLowerCase());
    expect(loginRes.body.data.user.isDemo).toBe(false);

    citizen1Token = loginRes.body.data.token;
    citizen1Id = loginRes.body.data.user._id;
    expect(citizen1Token).toBeTruthy();
    expect(citizen1Id).toBeTruthy();
  });

  it('2. Second citizen can register and log in independently with distinct user ID', async () => {
    const regRes = await registerVerifiedCitizen('Priya Desai', citizen2Email, citizen2Pass, '+91 9822222222');
    expect(regRes.status).toBe(201);

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: citizen2Email, password: citizen2Pass });

    expect(loginRes.status).toBe(200);
    expect(loginRes.body.data.user.name).toBe('Priya Desai');
    expect(loginRes.body.data.user.email).toBe(citizen2Email.toLowerCase());
    expect(loginRes.body.data.user._id).not.toBe(citizen1Id);

    citizen2Token = loginRes.body.data.token;
    citizen2Id = loginRes.body.data.user._id;
  });

  it('3. Each citizen sees ONLY their own profile and their own complaints', async () => {
    const c1Complaint = await Complaint.create({
      complaintNumber: `CC-TEST-1-${ts}`,
      title: 'Citizen One Broken Streetlight',
      description: 'Streetlight pole damaged outside Citizen One lane.',
      category: 'streetlight',
      status: 'submitted',
      priority: 'medium',
      reportedBy: citizen1Id,
      location: { type: 'Point', coordinates: [72.5714, 23.0225], address: 'Citizen 1 Street' },
      slaDeadline: new Date(Date.now() + 24 * 3600 * 1000),
    });
    createdComplaintIds.push(c1Complaint._id.toString());

    const myRes1 = await request(app)
      .get('/api/complaints?my=true')
      .set('Authorization', `Bearer ${citizen1Token}`);
    expect(myRes1.status).toBe(200);
    expect(myRes1.body.data.some((c: any) => c._id === c1Complaint._id.toString())).toBe(true);
    expect(myRes1.body.data.every((c: any) => String(c.reportedBy?._id || c.reportedBy) === citizen1Id)).toBe(true);

    const myRes2 = await request(app)
      .get('/api/complaints?my=true')
      .set('Authorization', `Bearer ${citizen2Token}`);
    expect(myRes2.status).toBe(200);
    expect(myRes2.body.data.length).toBe(0);
  });

  it('4. Invalid credentials, unverified accounts, and direct /login with Rahul demo email are rejected', async () => {
    const wrongPassRes = await request(app)
      .post('/api/auth/login')
      .send({ email: citizen1Email, password: 'WrongPassword!99' });
    expect(wrongPassRes.status).toBe(401);

    const unknownRes = await request(app)
      .post('/api/auth/login')
      .send({ email: `nobody.${ts}@example.com`, password: 'SomePassword@123' });
    expect(unknownRes.status).toBe(401);

    await User.create({
      name: 'Pending Verify',
      email: unverifiedEmail,
      password: unverifiedPass,
      role: 'citizen',
      isEmailVerified: false,
      isDemo: false,
    });
    const unverifiedRes = await request(app)
      .post('/api/auth/login')
      .send({ email: unverifiedEmail, password: unverifiedPass });
    expect(unverifiedRes.status).toBe(403);
    expect(unverifiedRes.body.error.code).toBe('EMAIL_NOT_VERIFIED');

    const rahulDirectRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'citizen.rahul@example.com', password: 'Citizen@123' });
    expect(rahulDirectRes.status).toBe(403);
    expect(rahulDirectRes.body.error.code).toBe('DEMO_LOGIN_REQUIRED');
  });

  it('5. Rahul Mehta demo login works via POST /api/auth/demo-login without duplicating demo account', async () => {
    const res1 = await request(app).post('/api/auth/demo-login').send({});
    expect(res1.status).toBe(200);
    expect(res1.body.success).toBe(true);
    expect(res1.body.data.user.email).toBe('citizen.rahul@example.com');
    expect(res1.body.data.user.name).toBe('Rahul Mehta');
    expect(res1.body.data.user.role).toBe('citizen');
    expect(res1.body.data.user.isDemo).toBe(true);

    const res2 = await request(app).post('/api/auth/demo-login').send({});
    expect(res2.status).toBe(200);
    expect(res2.body.data.user._id).toBe(res1.body.data.user._id);

    demoToken = res1.body.data.token;
    demoUserId = res1.body.data.user._id;
    expect(demoUserId).not.toBe(citizen1Id);
    expect(demoUserId).not.toBe(citizen2Id);
  });

  it('6. Demo login accesses Rahul demo complaints & strictly cannot access admin/government dashboards', async () => {
    const demoComplaints = await request(app)
      .get('/api/complaints?my=true')
      .set('Authorization', `Bearer ${demoToken}`);
    expect(demoComplaints.status).toBe(200);
    expect(demoComplaints.body.data.every((c: any) => String(c.reportedBy?._id || c.reportedBy) === demoUserId)).toBe(true);

    const adminForbidden = await request(app)
      .get('/api/admin/overview')
      .set('Authorization', `Bearer ${demoToken}`);
    expect(adminForbidden.status).toBe(403);

    const muniForbidden = await request(app)
      .get('/api/municipality/dashboard')
      .set('Authorization', `Bearer ${demoToken}`);
    expect(muniForbidden.status).toBe(403);
  });

  it('7. Demo login does NOT overwrite or affect real citizen accounts in DB', async () => {
    const [real1, real2] = await Promise.all([
      User.findById(citizen1Id).lean(),
      User.findById(citizen2Id).lean(),
    ]);
    expect(real1?.name).toBe('Aarav Patel');
    expect(real1?.email).toBe(citizen1Email.toLowerCase());
    expect(real1?.isDemo).toBe(false);

    expect(real2?.name).toBe('Priya Desai');
    expect(real2?.email).toBe(citizen2Email.toLowerCase());
    expect(real2?.isDemo).toBe(false);
  });

  it('8. Existing government-role logins continue working via /api/auth/login', async () => {
    const officerRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'officer.rajesh@civicconnect.gov.in', password: 'Officer@123' });
    expect(officerRes.status).toBe(200);
    expect(officerRes.body.data.user.role).toBe('field_officer');
    expect(officerRes.body.data.token).toBeDefined();

    const adminRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'admin@civicconnect.gov.in', password: 'Admin@123' });
    expect(adminRes.status).toBe(200);
    expect(adminRes.body.data.user.role).toBe('municipal_admin');
  });

  it('9. Page refresh equivalent (GET /api/auth/me) preserves exact authenticated real and demo users', async () => {
    const meCitizen1 = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${citizen1Token}`);
    expect(meCitizen1.status).toBe(200);
    expect(meCitizen1.body.data.user.email).toBe(citizen1Email.toLowerCase());
    expect(meCitizen1.body.data.user.name).toBe('Aarav Patel');
    expect(meCitizen1.body.data.user.isDemo).toBe(false);

    const meDemo = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${demoToken}`);
    expect(meDemo.status).toBe(200);
    expect(meDemo.body.data.user.email).toBe('citizen.rahul@example.com');
    expect(meDemo.body.data.user.name).toBe('Rahul Mehta');
    expect(meDemo.body.data.user.isDemo).toBe(true);
  });

  it('10. Logout endpoint succeeds cleanly for both real and demo users', async () => {
    const logoutReal = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${citizen1Token}`);
    expect(logoutReal.status).toBe(200);
    expect(logoutReal.body.success).toBe(true);

    const logoutDemo = await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${demoToken}`);
    expect(logoutDemo.status).toBe(200);
    expect(logoutDemo.body.success).toBe(true);
  });
});
