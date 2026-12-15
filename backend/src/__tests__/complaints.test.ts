import path from 'path';
import request from 'supertest';
import mongoose from 'mongoose';
import app from '../app';
import { env } from '../config/env';
import { User } from '../models/User';
import { Complaint } from '../models/Complaint';
import { ValidationToken } from '../models/ValidationToken';
import * as groqClientModule from '../ai/groqClient';

let citizenToken: string;
let officerToken: string;
let adminToken: string;
let citizenId: string;
let officerId: string;
let createdComplaintIdForCleanup: string | undefined;

beforeAll(async () => {
  if (mongoose.connection.readyState === 0) {
    await mongoose.connect(env.MONGODB_URI);
  }

  // Ensure logins auto-provision baseline test users if needed
  const cLogin = await request(app).post('/api/auth/demo-login').send({});
  citizenToken = cLogin.body.data.token;

  const oLogin = await request(app).post('/api/auth/login').send({ email: 'officer.rajesh@civicconnect.gov.in', password: 'Officer@123' });
  officerToken = oLogin.body.data.token;

  const aLogin = await request(app).post('/api/auth/login').send({ email: 'admin@civicconnect.gov.in', password: 'Admin@123' });
  adminToken = aLogin.body.data.token;

  const c = await User.findOne({ email: 'citizen.rahul@example.com' });
  const o = await User.findOne({ email: 'officer.rajesh@civicconnect.gov.in' });

  citizenId = c!._id.toString();
  officerId = o!._id.toString();
});

afterAll(async () => {
  jest.restoreAllMocks();
  if (createdComplaintIdForCleanup) {
    await Complaint.findByIdAndDelete(createdComplaintIdForCleanup).catch(() => {});
  }
  if (citizenId) {
    await ValidationToken.deleteMany({ userId: citizenId }).catch(() => {});
  }
  await mongoose.disconnect();
});

describe('Complaints & Grievance Lifecycle Suite', () => {
  let createdComplaintId: string;
  let createdComplaintNumber: string;
  const uniqueOffset = ((Date.now() % 10000) / 10000) * 0.05;
  const testLat = +(23.0225 + uniqueOffset).toFixed(5);
  const testLng = +(72.5714 + uniqueOffset).toFixed(5);

  it('POST /api/complaints — should reject submission when AI assessment token is missing', async () => {
    const res = await request(app)
      .post('/api/complaints')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('description', 'Deep dangerous pothole near university circle causing vehicle swerves')
      .field('category', 'pothole')
      .field('latitude', String(testLat))
      .field('longitude', String(testLng))
      .field('address', 'University Circle, Ward 1');

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('AI_ASSESSMENT_REQUIRED');
  });

  it('POST /api/complaints — should allow citizen to file an unassigned complaint with AI assessment token', async () => {
    const potholeImgPath = path.resolve(__dirname, '../../../frontend/public/assets/civic/pothole-road.jpg');
    const prevKey = env.GROQ_API_KEY;
    if (!env.GROQ_API_KEY) env.GROQ_API_KEY = 'gsk_test_complaints_suite';

    const groqSpy = jest.spyOn(groqClientModule, 'createGroqChatCompletion').mockResolvedValue(
      JSON.stringify({
        overallStatus: 'PASS',
        detectedIssue: 'Deep road pothole posing traffic hazard',
        category: 'pothole',
        subcategory: 'Road Pothole',
        categoryMatch: true,
        descriptionMatch: true,
        imageMatch: true,
        descriptionValidation: {
          valid: true,
          reason: 'Description accurately describes the road pothole.',
        },
        categoryValidation: {
          matches: true,
          confidence: 0.94,
          reason: 'Selected pothole category matches deep road cavity.',
        },
        evidenceValidation: {
          relevant: true,
          quality: 'GOOD',
          confidence: 0.94,
          reason: 'Uploaded photograph depicts a real road pothole.',
        },
        locationValidation: { gpsVerified: true, accuracy: 10 },
        impactValidation: { consistent: true },
        identifiedProblem: 'Deep road pothole posing traffic hazard',
        suggestedPriority: 'HIGH',
        severityScore: 8,
        targetDepartment: 'public_works',
        recommendedAction: 'Dispatch asphalt patching crew.',
        corrections: [],
        confidence: 0.94,
        summary: 'Deep road pothole reported with matching photo and description.',
        reasoning: 'Road cavity matches pothole category and citizen text.',
        reason: 'Selected category, complaint description, and uploaded photo all confirm a road pothole.',
        hazards: ['Vehicle swerve risk'],
        detectedObjects: ['asphalt', 'pothole'],
      })
    );

    const exactDescription = 'Deep dangerous pothole near university circle causing vehicle swerves';

    try {
      // 1. Run strict three-way AI Assessment with exact pothole photo + description
      const aiRes = await request(app)
        .post('/api/ai/classify-complaint')
        .set('Authorization', `Bearer ${citizenToken}`)
        .field('description', exactDescription)
        .field('category', 'pothole')
        .field('subcategory', 'Road Pothole')
        .field('problemImpact', JSON.stringify(['Residents', 'Public Safety']))
        .field('problemSince', 'Within 1 week')
        .field('latitude', String(testLat))
        .field('longitude', String(testLng))
        .field('evidenceMetadata', JSON.stringify([{ latitude: testLat, longitude: testLng }]))
        .attach('photos', potholeImgPath);

      expect(aiRes.status).toBe(200);
      expect(aiRes.body.data.assessmentToken).toBeDefined();
      const token = aiRes.body.data.assessmentToken;

      // 2. Submit Complaint with IDENTICAL description, category, and photo binary
      const res = await request(app)
        .post('/api/complaints')
        .set('Authorization', `Bearer ${citizenToken}`)
        .field('description', exactDescription)
        .field('category', 'pothole')
        .field('latitude', String(testLat))
        .field('longitude', String(testLng))
        .field('address', 'University Circle, Ward 1')
        .field('aiAssessmentToken', token)
        .attach('photos', potholeImgPath);

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.complaint).toBeDefined();
      expect(res.body.data.complaint.complaintNumber).toMatch(/^CC-2026-\d{6}$/);
      expect(res.body.data.complaint.priority).toBeDefined();
      expect(res.body.data.complaint.status).toBe('submitted');
      expect(res.body.data.complaint.departmentId).toBeUndefined();
      expect(res.body.data.complaint.assignedOfficerId).toBeUndefined();

      createdComplaintId = res.body.data.complaint._id;
      createdComplaintNumber = res.body.data.complaint.complaintNumber;
      createdComplaintIdForCleanup = createdComplaintId;
    } finally {
      groqSpy.mockRestore();
      env.GROQ_API_KEY = prevKey;
    }
  });

  it('GET /api/complaints — should list complaints with filtering', async () => {
    const res = await request(app)
      .get('/api/complaints?category=pothole')
      .set('Authorization', `Bearer ${citizenToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(Array.isArray(res.body.data)).toBe(true);
    expect(res.body.pagination).toBeDefined();
  });

  it('GET /api/complaints/:id — should retrieve full complaint detail with timeline and comments', async () => {
    const res = await request(app)
      .get(`/api/complaints/${createdComplaintId}`)
      .set('Authorization', `Bearer ${citizenToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.complaintNumber).toBe(createdComplaintNumber);
    expect(Array.isArray(res.body.data.statusHistory)).toBe(true);
  });

  it('POST /api/complaints/:id/comments — should allow citizen and staff communication', async () => {
    const res = await request(app)
      .post(`/api/complaints/${createdComplaintId}/comments`)
      .set('Authorization', `Bearer ${citizenToken}`)
      .send({
        message: 'Could you please fix this before the monsoon downpour tomorrow?',
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.comment.message).toContain('monsoon');
  });

  it('POST /api/municipality/challenges/:id/validate & /allocate — should assign department and field officer at Municipal Admin stage', async () => {
    const valRes = await request(app)
      .post(`/api/municipality/challenges/${createdComplaintId}/validate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        decision: 'Department Assigned',
        department: 'PUBLIC_WORKS',
        remarks: 'Verified pothole defect and routed to Public Works Department.',
      });

    expect(valRes.status).toBe(200);
    expect(valRes.body.success).toBe(true);
    expect(valRes.body.data.status).toBe('validated');

    const afterDept = await Complaint.findById(createdComplaintId).lean();
    expect(afterDept?.department).toBe('PUBLIC_WORKS');

    const allocRes = await request(app)
      .post(`/api/municipality/challenges/${createdComplaintId}/allocate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        workerId: officerId,
        department: 'PUBLIC_WORKS',
        instructions: 'Inspect and patch pothole immediately.',
      });

    expect(allocRes.status).toBe(200);
    expect(allocRes.body.success).toBe(true);

    const afterAlloc = await Complaint.findById(createdComplaintId).lean();
    expect(afterAlloc?.status).toBe('assigned');
    expect(afterAlloc?.assignedOfficerId?.toString()).toBe(officerId);
  });

  it('POST /api/officers/tasks/:id/start — should allow assigned field officer to mark work in progress', async () => {
    const res = await request(app)
      .post(`/api/officers/tasks/${createdComplaintId}/start`)
      .set('Authorization', `Bearer ${officerToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.complaint.status).toBe('in_progress');
  });

  it('POST /api/officers/tasks/:id/resolve — should allow officer to submit resolution evidence', async () => {
    const potholeImgPath = path.resolve(__dirname, '../../../frontend/public/assets/civic/pothole-road.jpg');
    const resolutionPhoto = require('fs').readFileSync(potholeImgPath);
    const res = await request(app)
      .post(`/api/officers/tasks/${createdComplaintId}/resolve`)
      .set('Authorization', `Bearer ${officerToken}`)
      .field('description', 'Pothole excavated, base stabilized, and asphalt hot mix compacted.')
      .attach('photos', resolutionPhoto, 'resolution_proof.jpg');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.complaint.status).toBe('resolution_submitted');
    expect(res.body.data.aiVerification).toBeDefined();
  });

  it('POST /api/complaints/:id/verify — should allow citizen to confirm resolution and close complaint', async () => {
    const res = await request(app)
      .post(`/api/complaints/${createdComplaintId}/verify`)
      .set('Authorization', `Bearer ${citizenToken}`)
      .send({
        isVerified: true,
        rating: 5,
        feedback: 'Excellent work by the municipal repair crew!',
      });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.complaint.status).toBe('resolved');
    expect(res.body.data.complaint.satisfactionRating).toBe(5);
  });
});
