import request from 'supertest';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import app from '../app';
import { env } from '../config/env';
import { User } from '../models/User';
import { Complaint } from '../models/Complaint';
import { ComplaintAssignment } from '../models/ComplaintAssignment';
import { ComplaintStatusHistory } from '../models/ComplaintStatusHistory';
import { Notification } from '../models/Notification';
import { AuditLog } from '../models/AuditLog';
import { UserRole } from '../types';

const createdComplaintIds: mongoose.Types.ObjectId[] = [];

beforeAll(async () => {
  if (mongoose.connection.readyState === 0) {
    await mongoose.connect(env.MONGODB_URI);
  }
});

afterAll(async () => {
  if (createdComplaintIds.length > 0) {
    await ComplaintAssignment.deleteMany({ complaintId: { $in: createdComplaintIds } });
    await ComplaintStatusHistory.deleteMany({ complaintId: { $in: createdComplaintIds } });
    await Notification.deleteMany({ complaintId: { $in: createdComplaintIds } });
    await AuditLog.deleteMany({
      entityId: { $in: createdComplaintIds.map((id) => id.toString()) },
    });
    await Complaint.deleteMany({ _id: { $in: createdComplaintIds } });
  }
  await mongoose.disconnect();
});

function signRoleToken(user: any): string {
  return jwt.sign(
    { userId: user._id.toString(), role: user.role, departmentId: user.departmentId?.toString() },
    env.JWT_SECRET,
    { expiresIn: '1h' }
  );
}

describe('Security Hardening, RBAC & Persistent Dispatch Suite', () => {
  it('Unauthenticated requests to protected portal and telemetry endpoints should return 401', async () => {
    const protectedEndpoints = [
      '/api/auth/me',
      '/api/metrics',
      '/api/notifications',
      '/api/municipality/dashboard',
      '/api/field-worker/dashboard',
      '/api/admin/overview',
      '/api/admin/credentials/summary',
      '/api/university/dashboard',
      '/api/faculty/dashboard',
      '/api/student-lead/dashboard',
      '/api/industry-admin/dashboard',
      '/api/csr/dashboard',
      '/api/corporate-partner/dashboard',
    ];

    for (const endpoint of protectedEndpoints) {
      const res = await request(app).get(endpoint);
      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
    }
  });

  it('GET /api/metrics — should reject citizen & field_officer (403) and allow municipal_admin & super_admin (200)', async () => {
    const [citizen, officer, munAdmin, superAdmin] = await Promise.all([
      User.findOne({ email: 'citizen.rahul@example.com' }).lean(),
      User.findOne({ email: 'officer.rajesh@civicconnect.gov.in' }).lean(),
      User.findOne({ email: 'admin@civicconnect.gov.in' }).lean(),
      User.findOne({ email: 'superadmin@civicconnect.gov.in' }).lean(),
    ]);

    if (citizen) {
      const r = await request(app).get('/api/metrics').set('Authorization', `Bearer ${signRoleToken(citizen)}`);
      expect(r.status).toBe(403);
    }
    if (officer) {
      const r = await request(app).get('/api/metrics').set('Authorization', `Bearer ${signRoleToken(officer)}`);
      expect(r.status).toBe(403);
    }
    if (munAdmin) {
      const r = await request(app).get('/api/metrics').set('Authorization', `Bearer ${signRoleToken(munAdmin)}`);
      expect(r.status).toBe(200);
      expect(r.body.success).toBe(true);
    }
    if (superAdmin) {
      const r = await request(app).get('/api/metrics').set('Authorization', `Bearer ${signRoleToken(superAdmin)}`);
      expect(r.status).toBe(200);
      expect(r.body.success).toBe(true);
    }
  });

  it('/api/admin/credentials/summary — should restrict Apex credential management strictly to super_admin', async () => {
    const [citizen, officer, munAdmin, superAdmin] = await Promise.all([
      User.findOne({ email: 'citizen.rahul@example.com' }).lean(),
      User.findOne({ email: 'officer.rajesh@civicconnect.gov.in' }).lean(),
      User.findOne({ email: 'admin@civicconnect.gov.in' }).lean(),
      User.findOne({ email: 'superadmin@civicconnect.gov.in' }).lean(),
    ]);

    for (const nonSuper of [citizen, officer, munAdmin]) {
      if (!nonSuper) continue;
      const r = await request(app)
        .get('/api/admin/credentials/summary')
        .set('Authorization', `Bearer ${signRoleToken(nonSuper)}`);
      expect(r.status).toBe(403);
    }

    if (superAdmin) {
      const r = await request(app)
        .get('/api/admin/credentials/summary')
        .set('Authorization', `Bearer ${signRoleToken(superAdmin)}`);
      expect(r.status).toBe(200);
      expect(r.body.success).toBe(true);
    }
  });

  it('GET /api/complaints — should safely escape regex metacharacters in search query (ReDoS guard)', async () => {
    const res = await request(app).get('/api/complaints?search=([*+?%5C');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(Array.isArray(res.body.data)).toBe(true);
  });

  it('POST /api/evidence/verify — should reject unsupported executable MIME uploads', async () => {
    const res = await request(app)
      .post('/api/evidence/verify')
      .attach('photo', Buffer.from('MZ-fake-binary'), {
        filename: 'payload.exe',
        contentType: 'application/x-msdownload',
      });

    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.body.success).toBe(false);
  });

  it('RBAC enforcement — should allow authorized role portals and reject cross-role escalation (403) across all 10 roles', async () => {
    const seededRoleChecks: Array<{
      role: UserRole;
      email: string;
      allowedPath: string;
      forbiddenPath?: string;
    }> = [
      { role: 'citizen', email: 'citizen.rahul@example.com', allowedPath: '/api/complaints?my=true', forbiddenPath: '/api/municipality/dashboard' },
      { role: 'municipal_admin', email: 'admin@civicconnect.gov.in', allowedPath: '/api/municipality/dashboard', forbiddenPath: '/api/field-worker/dashboard' },
      { role: 'field_officer', email: 'officer.rajesh@civicconnect.gov.in', allowedPath: '/api/field-worker/dashboard', forbiddenPath: '/api/municipality/dashboard' },
      { role: 'university_admin', email: 'univ.admin@nitjsr.ac.in', allowedPath: '/api/university/dashboard', forbiddenPath: '/api/municipality/dashboard' },
      { role: 'faculty_mentor', email: 'faculty.mentor@bitmesra.ac.in', allowedPath: '/api/faculty/dashboard', forbiddenPath: '/api/university/credentials' },
      { role: 'student_lead', email: 'student.lead@iitism.ac.in', allowedPath: '/api/student-lead/dashboard', forbiddenPath: '/api/university/credentials' },
      { role: 'industry_admin', email: 'industry.admin@tatasteel.com', allowedPath: '/api/industry-admin/dashboard', forbiddenPath: '/api/csr/dashboard' },
      { role: 'csr_lead', email: 'csr.lead@tata.com', allowedPath: '/api/csr/dashboard', forbiddenPath: '/api/municipality/dashboard' },
      { role: 'corporate_partner', email: 'partner.lead@jindalsteel.com', allowedPath: '/api/corporate-partner/dashboard', forbiddenPath: '/api/csr/dashboard' },
      { role: 'super_admin', email: 'superadmin@civicconnect.gov.in', allowedPath: '/api/admin/overview' },
    ];

    for (const check of seededRoleChecks) {
      const user = await User.findOne({ email: check.email }).lean();
      if (!user) continue;

      const token = signRoleToken(user);
      const okRes = await request(app)
        .get(check.allowedPath)
        .set('Authorization', `Bearer ${token}`);
      expect(okRes.status).toBe(200);
      expect(okRes.body.success).toBe(true);

      if (check.forbiddenPath) {
        const denyRes = await request(app)
          .get(check.forbiddenPath)
          .set('Authorization', `Bearer ${token}`);
        expect(denyRes.status).toBe(403);
      }
    }
  });

  it('POST /api/officers/:id/dispatch — should persist dispatch in MongoDB, log audit & assignment, and block duplicates/unauthorized roles', async () => {
    const [citizen, officer, superAdmin] = await Promise.all([
      User.findOne({ email: 'citizen.rahul@example.com' }).lean(),
      User.findOne({ email: 'officer.rajesh@civicconnect.gov.in' }).lean(),
      User.findOne({ email: 'superadmin@civicconnect.gov.in' }).lean(),
    ]);

    expect(citizen).toBeTruthy();
    expect(officer).toBeTruthy();
    expect(superAdmin).toBeTruthy();

    const adminToken = signRoleToken(superAdmin);
    const citizenToken = signRoleToken(citizen);

    // 1. Reject citizen dispatch (403)
    const forbRes = await request(app)
      .post(`/api/officers/${officer!._id}/dispatch`)
      .set('Authorization', `Bearer ${citizenToken}`)
      .send({ title: 'Unauthorized attempt' });
    expect(forbRes.status).toBe(403);

    // 2. Reject simulated non-ObjectId roster IDs (400)
    const badIdRes = await request(app)
      .post('/api/officers/fo-pwd-101/dispatch')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ title: 'Preview ID check' });
    expect(badIdRes.status).toBe(400);
    expect(badIdRes.body.error.code).toBe('INVALID_OFFICER_ID');

    // 3. Create real persisted Command Work Order + Assignment + AuditLog
    const uniqueTitle = `Automated Dispatch Safety Check ${Date.now()}`;
    const createRes = await request(app)
      .post(`/api/officers/${officer!._id}/dispatch`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        title: uniqueTitle,
        priority: 'Critical',
        ward: 'Ward 1 (Navrangpura)',
        notes: 'Immediate asphalt safety barricade test.',
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.success).toBe(true);
    const createdComplaint = createRes.body.data.complaint;
    createdComplaintIds.push(new mongoose.Types.ObjectId(createdComplaint._id));

    expect(createdComplaint.status).toBe('assigned');
    expect(createdComplaint.assignedOfficerId.toString()).toBe(officer!._id.toString());

    const assignmentDoc = await ComplaintAssignment.findOne({
      complaintId: createdComplaint._id,
      isCurrent: true,
    }).lean();
    expect(assignmentDoc).toBeTruthy();
    expect(assignmentDoc!.officerId.toString()).toBe(officer!._id.toString());

    const auditDoc = await AuditLog.findOne({
      entityId: createdComplaint._id.toString(),
      action: 'COMMAND_WORK_ORDER_DISPATCHED',
    }).lean();
    expect(auditDoc).toBeTruthy();

    // 4. Reject duplicate dispatch of same complaint to same officer (409)
    const dupRes = await request(app)
      .post(`/api/officers/${officer!._id}/dispatch`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ complaintId: createdComplaint._id.toString() });
    expect(dupRes.status).toBe(409);
    expect(dupRes.body.error.code).toBe('DUPLICATE_DISPATCH');
  });
});
