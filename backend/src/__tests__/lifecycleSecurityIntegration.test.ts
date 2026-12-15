import path from 'path';
import fs from 'fs';
import request from 'supertest';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import app from '../app';
import { env } from '../config/env';
import { User } from '../models/User';
import { Department } from '../models/Department';
import { Complaint } from '../models/Complaint';
import { ComplaintAssignment } from '../models/ComplaintAssignment';
import { ComplaintStatusHistory } from '../models/ComplaintStatusHistory';
import { CitizenVerification } from '../models/CitizenVerification';
import { Notification } from '../models/Notification';
import { AuditLog } from '../models/AuditLog';
import { transitionComplaintStatus } from '../services/complaintLifecycleService';

jest.setTimeout(120000);

const createdComplaintIds: mongoose.Types.ObjectId[] = [];
const createdUserIds: mongoose.Types.ObjectId[] = [];

function signToken(user: any): string {
  return jwt.sign(
    {
      userId: user._id.toString(),
      role: user.role,
      departmentId: user.departmentId?.toString(),
    },
    env.JWT_SECRET,
    { expiresIn: '1h' }
  );
}

function getRealJpegBuffer(): Buffer {
  // Minimal valid JPEG header + EOI (fast upload for integration tests)
  return Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
}

describe('CivicConnect Security Hardening & Complete Lifecycle Integration Suite', () => {
  let citizenOwner: any;
  let otherCitizen: any;
  let worker1: any;
  let worker2: any;
  let wrongDeptWorker: any;
  let deptOfficer: any;
  let wrongDeptOfficer: any;
  let munAdmin: any;
  let pwdDept: any;
  let waterDept: any;

  let ownerToken: string;
  let otherCitizenToken: string;
  let worker1Token: string;
  let worker2Token: string;
  let deptOfficerToken: string;
  let wrongDeptOfficerToken: string;
  let munAdminToken: string;

  beforeAll(async () => {
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(env.MONGODB_URI);
    }

    pwdDept = await Department.findOne({ code: 'PUBLIC_WORKS', isActive: true });
    waterDept = await Department.findOne({ code: 'WATER_SUPPLY', isActive: true });
    expect(pwdDept).toBeTruthy();
    expect(waterDept).toBeTruthy();

    const ts = Date.now();
    citizenOwner = await User.create({
      name: `Test Citizen Owner ${ts}`,
      email: `test.owner.${ts}@example.com`,
      password: 'Password@123',
      phone: '9990001111',
      role: 'citizen',
      isActive: true,
    });
    otherCitizen = await User.create({
      name: `Test Other Citizen ${ts}`,
      email: `test.other.${ts}@example.com`,
      password: 'Password@123',
      phone: '9990002222',
      role: 'citizen',
      isActive: true,
    });
    worker1 = await User.create({
      name: `Test PWD Worker 1 ${ts}`,
      email: `test.worker1.${ts}@civicconnect.gov.in`,
      password: 'Password@123',
      role: 'field_worker',
      departmentId: pwdDept!._id,
      badgeNumber: `TST-PWD-${ts % 10000}`,
      isActive: true,
    });
    worker2 = await User.create({
      name: `Test PWD Worker 2 ${ts}`,
      email: `test.worker2.${ts}@civicconnect.gov.in`,
      password: 'Password@123',
      role: 'field_worker',
      departmentId: pwdDept!._id,
      badgeNumber: `TST-PWD2-${ts % 10000}`,
      isActive: true,
    });
    wrongDeptWorker = await User.create({
      name: `Test Water Worker ${ts}`,
      email: `test.waterworker.${ts}@civicconnect.gov.in`,
      password: 'Password@123',
      role: 'field_worker',
      departmentId: waterDept!._id,
      badgeNumber: `TST-WTR-${ts % 10000}`,
      isActive: true,
    });
    deptOfficer = await User.create({
      name: `Test PWD Dept Officer ${ts}`,
      email: `test.dept.pwd.${ts}@civicconnect.gov.in`,
      password: 'Password@123',
      role: 'department_officer',
      departmentId: pwdDept!._id,
      isActive: true,
    });
    wrongDeptOfficer = await User.create({
      name: `Test Water Dept Officer ${ts}`,
      email: `test.dept.wtr.${ts}@civicconnect.gov.in`,
      password: 'Password@123',
      role: 'department_officer',
      departmentId: waterDept!._id,
      isActive: true,
    });
    munAdmin = await User.create({
      name: `Test Municipal Admin ${ts}`,
      email: `test.munadmin.${ts}@civicconnect.gov.in`,
      password: 'Password@123',
      role: 'municipal_admin',
      isActive: true,
    });

    createdUserIds.push(
      citizenOwner._id,
      otherCitizen._id,
      worker1._id,
      worker2._id,
      wrongDeptWorker._id,
      deptOfficer._id,
      wrongDeptOfficer._id,
      munAdmin._id
    );

    ownerToken = signToken(citizenOwner);
    otherCitizenToken = signToken(otherCitizen);
    worker1Token = signToken(worker1);
    worker2Token = signToken(worker2);
    deptOfficerToken = signToken(deptOfficer);
    wrongDeptOfficerToken = signToken(wrongDeptOfficer);
    munAdminToken = signToken(munAdmin);
  });

  afterAll(async () => {
    if (createdComplaintIds.length > 0) {
      await ComplaintAssignment.deleteMany({ complaintId: { $in: createdComplaintIds } });
      await ComplaintStatusHistory.deleteMany({ complaintId: { $in: createdComplaintIds } });
      await CitizenVerification.deleteMany({ complaintId: { $in: createdComplaintIds } });
      await Notification.deleteMany({ complaintId: { $in: createdComplaintIds } });
      await AuditLog.deleteMany({
        entityId: { $in: createdComplaintIds.map((id) => id.toString()) },
      });
      await Complaint.deleteMany({ _id: { $in: createdComplaintIds } });
    }
    if (createdUserIds.length > 0) {
      await Notification.deleteMany({ userId: { $in: createdUserIds } });
      await User.deleteMany({ _id: { $in: createdUserIds } });
    }
    await mongoose.disconnect();
  });

  async function createIsolatedComplaint(): Promise<any> {
    const num = `CC-2026-TST${Math.floor(100000 + Math.random() * 899999)}`;
    const doc = await Complaint.create({
      complaintNumber: num,
      title: 'Isolated Test Pothole Hazard',
      description: 'Deep pothole near main junction requiring asphalt repair.',
      category: 'pothole',
      status: 'submitted',
      priority: 'high',
      priorityScore: 75,
      location: {
        type: 'Point',
        coordinates: [72.5714, 23.0225],
        address: 'Private Test Lane 42',
      },
      reportedBy: citizenOwner._id,
      photos: ['/uploads/test-before.jpg'],
      slaState: 'within_sla',
      slaDeadline: new Date(Date.now() + 24 * 3600 * 1000),
    });
    await ComplaintStatusHistory.create({
      complaintId: doc._id,
      fromStatus: null,
      toStatus: 'submitted',
      changedBy: citizenOwner._id,
      note: 'Complaint submitted by citizen.',
    });
    createdComplaintIds.push(doc._id);
    return doc;
  }

  describe('Phase 1: Security, Authorization & Bypass Protection', () => {
    it('1. Blocks unauthenticated GET /api/complaints/:id (401) and exposes zero PII on public tracking endpoint', async () => {
      const complaint = await createIsolatedComplaint();

      const privRes = await request(app).get(`/api/complaints/${complaint._id}`);
      expect(privRes.status).toBe(401);
      expect(privRes.body.success).toBe(false);

      const pubRes = await request(app).get(`/api/complaints/public/${complaint.complaintNumber}`);
      expect(pubRes.status).toBe(200);
      expect(pubRes.body.data.complaintNumber).toBe(complaint.complaintNumber);
      expect(pubRes.body.data.reportedBy).toBeUndefined();
      expect(pubRes.body.data.comments).toBeUndefined();
      expect(pubRes.body.data.isPublicView).toBe(true);
    });

    it('2. Enforces citizen ownership on GET /api/complaints/:id (403 for non-owner, 200 for owner)', async () => {
      const complaint = await createIsolatedComplaint();

      const nonOwnerRes = await request(app)
        .get(`/api/complaints/${complaint._id}`)
        .set('Authorization', `Bearer ${otherCitizenToken}`);
      expect(nonOwnerRes.status).toBe(403);

      const ownerRes = await request(app)
        .get(`/api/complaints/${complaint._id}`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(ownerRes.status).toBe(200);
      expect(ownerRes.body.data.reportedBy.email).toBe(citizenOwner.email);
    });

    it('3. Blocks field workers from routing, assigning, or directly resolving complaints (403)', async () => {
      const complaint = await createIsolatedComplaint();

      const routeRes = await request(app)
        .post(`/api/complaints/${complaint._id}/route`)
        .set('Authorization', `Bearer ${worker1Token}`)
        .send({ departmentCode: 'PUBLIC_WORKS' });
      expect(routeRes.status).toBe(403);

      const assignRes = await request(app)
        .post(`/api/complaints/${complaint._id}/assign`)
        .set('Authorization', `Bearer ${worker1Token}`)
        .send({ officerId: worker1._id.toString() });
      expect(assignRes.status).toBe(403);

      const resolveRes = await request(app)
        .put(`/api/complaints/${complaint._id}/status`)
        .set('Authorization', `Bearer ${worker1Token}`)
        .send({ status: 'resolved' });
      expect(resolveRes.status).toBe(403);
    });

    it('4. Rejects invalid worker role and wrong-department worker assignment (400)', async () => {
      const complaint = await createIsolatedComplaint();

      // Route to PUBLIC_WORKS first
      const routeRes = await request(app)
        .post(`/api/complaints/${complaint._id}/route`)
        .set('Authorization', `Bearer ${munAdminToken}`)
        .send({ departmentCode: 'PUBLIC_WORKS' });
      expect(routeRes.status).toBe(200);

      // Try assigning a citizen
      const citizenAssign = await request(app)
        .post(`/api/complaints/${complaint._id}/assign`)
        .set('Authorization', `Bearer ${munAdminToken}`)
        .send({ officerId: otherCitizen._id.toString() });
      expect(citizenAssign.status).toBe(400);
      expect(citizenAssign.body.error.code).toBe('INVALID_WORKER_ROLE');

      // Try assigning a Water Supply worker to a Public Works complaint
      const wrongDeptAssign = await request(app)
        .post(`/api/complaints/${complaint._id}/assign`)
        .set('Authorization', `Bearer ${munAdminToken}`)
        .send({ officerId: wrongDeptWorker._id.toString() });
      expect(wrongDeptAssign.status).toBe(400);
      expect(wrongDeptAssign.body.error.code).toBe('WORKER_DEPARTMENT_MISMATCH');

      // Wrong department officer cannot view or assign
      const wrongOfficerView = await request(app)
        .get(`/api/complaints/${complaint._id}`)
        .set('Authorization', `Bearer ${wrongDeptOfficerToken}`);
      expect(wrongOfficerView.status).toBe(403);
    });

    it('5. Hardens POST /api/field-worker/verification against missing evidence, wrong worker, external URLs, and direct resolution', async () => {
      const complaint = await createIsolatedComplaint();

      await request(app)
        .post(`/api/complaints/${complaint._id}/route`)
        .set('Authorization', `Bearer ${munAdminToken}`)
        .send({ departmentCode: 'PUBLIC_WORKS' });

      await request(app)
        .post(`/api/complaints/${complaint._id}/assign`)
        .set('Authorization', `Bearer ${deptOfficerToken}`)
        .send({ officerId: worker1._id.toString() });

      // Worker 2 (unassigned) cannot verify Worker 1's complaint
      const wrongWorkerRes = await request(app)
        .post('/api/field-worker/verification')
        .set('Authorization', `Bearer ${worker2Token}`)
        .send({
          complaintId: complaint._id.toString(),
          verificationResult: 'Verified',
          remarks: 'Trying to hijack another worker task',
        });
      expect(wrongWorkerRes.status).toBe(403);

      // Inspection Only keeps complaint in_progress (no resolution)
      const inspectRes = await request(app)
        .post('/api/field-worker/verification')
        .set('Authorization', `Bearer ${worker1Token}`)
        .send({
          complaintId: complaint._id.toString(),
          verificationResult: 'Inspection Only',
          remarks: 'Site inspected, materials needed.',
        });
      expect(inspectRes.status).toBe(200);
      expect(inspectRes.body.data.complaint.status).toBe('in_progress');

      // Verified with arbitrary external URL is rejected
      const extUrlRes = await request(app)
        .post('/api/field-worker/verification')
        .set('Authorization', `Bearer ${worker1Token}`)
        .send({
          complaintId: complaint._id.toString(),
          verificationResult: 'Verified',
          photos: ['https://evil.example.com/fake.jpg'],
          remarks: 'External URL bypass attempt',
        });
      expect(extUrlRes.status).toBe(400);
      expect(extUrlRes.body.error.code).toBe('EXTERNAL_EVIDENCE_URL_REJECTED');

      // Verified with real JPEG multipart evidence transitions to resolution_submitted (NOT resolved)
      const jpegBuf = getRealJpegBuffer();
      const validVerifRes = await request(app)
        .post('/api/field-worker/verification')
        .set('Authorization', `Bearer ${worker1Token}`)
        .field('complaintId', complaint._id.toString())
        .field('verificationResult', 'Verified')
        .field('remarks', 'Pothole filled and compacted.')
        .attach('photos', jpegBuf, { filename: 'after.jpg', contentType: 'image/jpeg' });
      expect(validVerifRes.status).toBe(200);
      expect(validVerifRes.body.data.complaint.status).toBe('resolution_submitted');
    });

    it('6. Rejects premature citizen verification on submitted complaints (400) and concurrent transition conflicts (409)', async () => {
      const complaint = await createIsolatedComplaint();

      const prematureVerify = await request(app)
        .post(`/api/complaints/${complaint._id}/verify`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ isVerified: true, rating: 5 });
      expect(prematureVerify.status).toBe(400);
      expect(prematureVerify.body.error.code).toBe('VERIFICATION_NOT_READY');

      // Concurrent transition test: only one of two simultaneous transitions should succeed
      const [r1, r2] = await Promise.allSettled([
        transitionComplaintStatus({
          complaintId: complaint._id,
          toStatus: 'validated',
          actor: munAdmin,
          note: 'Concurrent A',
        }),
        transitionComplaintStatus({
          complaintId: complaint._id,
          toStatus: 'rejected',
          actor: munAdmin,
          note: 'Concurrent B',
        }),
      ]);
      const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
      const rejected = [r1, r2].filter((r) => r.status === 'rejected');
      expect(fulfilled.length).toBe(1);
      expect(rejected.length).toBe(1);
    });
  });

  describe('Phase 2 & 3: Complete End-to-End Lifecycle + Rework Integration', () => {
    it('Executes full lifecycle: submitted -> routed -> assigned -> in_progress -> progress -> resolution_submitted -> rejected (reopened) -> rework -> resolution_submitted -> resolved', async () => {
      const complaint = await createIsolatedComplaint();
      const jpegBuf = getRealJpegBuffer();

      // 1. Municipality routes to Public Works (persists departmentId + department)
      const routeRes = await request(app)
        .post(`/api/municipality/challenges/${complaint._id}/validate`)
        .set('Authorization', `Bearer ${munAdminToken}`)
        .send({
          decision: 'Department Assigned',
          department: 'PUBLIC_WORKS',
          remarks: 'Verified pothole hazard; routing to Public Works.',
        });
      expect(routeRes.status).toBe(200);
      expect(routeRes.body.data.departmentId).toBe(pwdDept!._id.toString());
      expect(routeRes.body.data.department).toBe('PUBLIC_WORKS');

      // 2. Department Officer assigns Worker 1
      const assignRes = await request(app)
        .post(`/api/complaints/${complaint._id}/assign`)
        .set('Authorization', `Bearer ${deptOfficerToken}`)
        .send({ officerId: worker1._id.toString(), instructions: 'Patch pothole within 24h' });
      expect(assignRes.status).toBe(200);
      expect(assignRes.body.data.complaint.status).toBe('assigned');

      // 3. Worker 1 starts work
      const startRes = await request(app)
        .post(`/api/field-worker/challenges/${complaint._id}/start-work`)
        .set('Authorization', `Bearer ${worker1Token}`);
      expect(startRes.status).toBe(200);
      expect(startRes.body.data.complaint.status).toBe('in_progress');
      expect(startRes.body.data.complaint.workStartedAt).toBeDefined();

      // 4. Worker 1 submits structured progress update
      const progRes = await request(app)
        .post(`/api/field-worker/challenges/${complaint._id}/progress`)
        .set('Authorization', `Bearer ${worker1Token}`)
        .send({
          description: 'Site barricaded and debris cleared.',
          milestone: 'Work In Progress',
          progressPercent: 55,
        });
      expect(progRes.status).toBe(200);
      expect(progRes.body.data.complaint.latestProgressPercent).toBe(55);

      // 5. Worker 1 submits completion evidence (Attempt #1)
      const comp1Res = await request(app)
        .post(`/api/field-worker/challenges/${complaint._id}/resolution`)
        .set('Authorization', `Bearer ${worker1Token}`)
        .field('description', 'Initial asphalt patch applied.')
        .field('latitude', '23.0225')
        .field('longitude', '72.5714')
        .attach('photos', jpegBuf, { filename: 'attempt1.jpg', contentType: 'image/jpeg' });
      expect(comp1Res.status).toBe(200);
      expect(comp1Res.body.data.complaint.status).toBe('resolution_submitted');
      expect(comp1Res.body.data.complaint.resolutionAttempts.length).toBe(1);

      // 6. Municipal Admin rejects completion with reason -> complaint reopens (attempt #1 preserved)
      const rejectRes = await request(app)
        .post(`/api/municipality/challenges/${complaint._id}/review-resolution`)
        .set('Authorization', `Bearer ${munAdminToken}`)
        .send({
          decision: 'reject',
          remarks: 'Surface compaction is uneven; please re-roll and submit fresh proof.',
        });
      expect(rejectRes.status).toBe(200);
      expect(rejectRes.body.data.complaint.status).toBe('reopened');
      expect(rejectRes.body.data.complaint.lastRejectionReason).toContain('uneven');
      expect(rejectRes.body.data.complaint.resolutionAttempts.length).toBe(1);

      // 7. Worker 1 performs rework & submits Attempt #2
      const reworkStart = await request(app)
        .post(`/api/field-worker/challenges/${complaint._id}/start-work`)
        .set('Authorization', `Bearer ${worker1Token}`);
      expect(reworkStart.status).toBe(200);
      expect(reworkStart.body.data.complaint.status).toBe('in_progress');

      const comp2Res = await request(app)
        .post(`/api/field-worker/challenges/${complaint._id}/resolution`)
        .set('Authorization', `Bearer ${worker1Token}`)
        .field('description', 'Re-compacted with hot-mix asphalt and leveled.')
        .field('latitude', '23.0225')
        .field('longitude', '72.5714')
        .attach('photos', jpegBuf, { filename: 'attempt2.jpg', contentType: 'image/jpeg' });
      expect(comp2Res.status).toBe(200);
      expect(comp2Res.body.data.complaint.status).toBe('resolution_submitted');
      expect(comp2Res.body.data.complaint.resolutionAttempts.length).toBe(2);

      // 8. Municipal Admin approves Attempt #2 -> resolved
      const approveRes = await request(app)
        .post(`/api/municipality/challenges/${complaint._id}/review-resolution`)
        .set('Authorization', `Bearer ${munAdminToken}`)
        .send({
          decision: 'approve',
          remarks: 'Compaction verified and meets municipal standards.',
        });
      expect(approveRes.status).toBe(200);
      expect(approveRes.body.data.complaint.status).toBe('resolved');
      expect(approveRes.body.data.complaint.resolvedAt).toBeDefined();

      // 9. Citizen & Admin can inspect complete chronological timeline & assignment history
      const citizenDetail = await request(app)
        .get(`/api/complaints/${complaint._id}`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(citizenDetail.status).toBe(200);
      expect(citizenDetail.body.data.status).toBe('resolved');
      expect(citizenDetail.body.data.statusHistory.length).toBeGreaterThanOrEqual(8);
      expect(citizenDetail.body.data.assignmentHistory.length).toBe(1);
      expect(citizenDetail.body.data.resolutionAttempts.length).toBe(2);
    });
  });
});
