import request from 'supertest';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import app from '../app';
import { env } from '../config/env';
import { User } from '../models/User';
import { Complaint } from '../models/Complaint';
import { AIAnalysis } from '../models/AIAnalysis';
import { EvidenceVerification } from '../models/EvidenceVerification';
import { ValidationToken } from '../models/ValidationToken';
import * as groqClientModule from '../ai/groqClient';

function makeJpegBuffer(seed = 1): Buffer {
  const header = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
  const body = Buffer.alloc(128, seed & 0xff);
  const footer = Buffer.from([0xff, 0xd9]);
  return Buffer.concat([header, body, footer]);
}

function makePngBuffer(seed = 2): Buffer {
  const header = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const body = Buffer.alloc(128, seed & 0xff);
  return Buffer.concat([header, body]);
}

function buildGroqThreeWayJson(overrides: Record<string, any> = {}): string {
  return JSON.stringify({
    overallStatus: 'PASS',
    detectedIssue: 'Overflowing garbage pile blocking residential street',
    category: 'garbage',
    subcategory: 'Overflowing Dustbin',
    categoryMatch: true,
    descriptionMatch: true,
    imageMatch: true,
    descriptionValidation: {
      valid: true,
      reason: 'Description clearly describes garbage accumulation.',
    },
    categoryValidation: {
      matches: true,
      confidence: 0.93,
      reason: 'Selected waste category matches uncollected garbage.',
    },
    evidenceValidation: {
      relevant: true,
      quality: 'GOOD',
      confidence: 0.93,
      reason: 'Uploaded photograph visibly depicts uncollected garbage.',
    },
    locationValidation: { gpsVerified: true, accuracy: 10 },
    impactValidation: { consistent: true },
    identifiedProblem: 'Overflowing garbage pile blocking residential street',
    suggestedPriority: 'HIGH',
    severityScore: 7,
    targetDepartment: 'sanitation',
    recommendedAction: 'Dispatch waste collection vehicle.',
    corrections: [],
    confidence: 0.93,
    summary: 'Overflowing garbage reported with matching description and image.',
    reasoning: 'All three inputs depict a waste management issue.',
    reason: 'Category, description, and photograph consistently represent a waste management issue.',
    hazards: ['Sanitation hazard'],
    detectedObjects: ['garbage', 'trash bags'],
    ...overrides,
  });
}

describe('Strict Three-Way AI Complaint Consistency Validation Suite (24 Scenarios)', () => {
  let citizenToken = '';
  let citizenId = '';
  const createdComplaintIds: string[] = [];
  const originalEnvKey = process.env.GROQ_API_KEY;
  const originalConfigKey = env.GROQ_API_KEY;
  let coordSeq = 0;

  // Deterministic unique coordinates per test far from other suites unless testing duplicates
  const nextCoords = () => {
    coordSeq += 1;
    return {
      lat: +(23.41 + coordSeq * 0.015).toFixed(5),
      lng: +(72.81 + coordSeq * 0.015).toFixed(5),
    };
  };

  beforeAll(async () => {
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(env.MONGODB_URI);
    }

    const loginRes = await request(app).post('/api/auth/demo-login').send({});

    citizenToken = loginRes.body.data.token;
    const citizen = await User.findOne({ email: 'citizen.rahul@example.com' });
    citizenId = citizen!._id.toString();
  });

  beforeEach(() => {
    process.env.GROQ_API_KEY = originalEnvKey || 'gsk_test_strict_three_way_key';
    env.GROQ_API_KEY = process.env.GROQ_API_KEY;
    groqClientModule.resetGroqClientForTests();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    process.env.GROQ_API_KEY = originalEnvKey;
    env.GROQ_API_KEY = originalConfigKey;
    groqClientModule.resetGroqClientForTests();
  });

  afterAll(async () => {
    if (createdComplaintIds.length > 0) {
      await Complaint.deleteMany({ _id: { $in: createdComplaintIds } }).catch(() => {});
      await AIAnalysis.deleteMany({ complaintId: { $in: createdComplaintIds } }).catch(() => {});
      await EvidenceVerification.deleteMany({ complaintId: { $in: createdComplaintIds } }).catch(() => {});
    }
    if (citizenId) {
      await ValidationToken.deleteMany({ userId: citizenId }).catch(() => {});
    }
    await mongoose.disconnect();
  });

  it('1. PASS: Matching category + matching description + matching photo allows classification and submission', async () => {
    jest.spyOn(groqClientModule, 'createGroqChatCompletion').mockResolvedValue(buildGroqThreeWayJson());
    const { lat, lng } = nextCoords();
    const img = makeJpegBuffer(10);
    const description = 'Garbage bins overflowing near residential block 4 causing foul odor.';

    const aiRes = await request(app)
      .post('/api/ai/classify-complaint')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'waste')
      .field('description', description)
      .field('latitude', String(lat))
      .field('longitude', String(lng))
      .attach('photos', img, { filename: 'garbage.jpg', contentType: 'image/jpeg' });

    expect(aiRes.status).toBe(200);
    expect(aiRes.body.data.threeWayStatus).toBe('PASS');
    expect(aiRes.body.data.evidenceValidation.allowSubmission).toBe(true);
    expect(aiRes.body.data.assessmentToken).toEqual(expect.any(String));

    const submitRes = await request(app)
      .post('/api/complaints')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'waste')
      .field('description', description)
      .field('latitude', String(lat))
      .field('longitude', String(lng))
      .field('address', 'Block 4, Ward 2')
      .field('aiAssessmentToken', aiRes.body.data.assessmentToken)
      .attach('photos', img, { filename: 'garbage.jpg', contentType: 'image/jpeg' });

    expect(submitRes.status).toBe(201);
    expect(submitRes.body.data.complaint._id).toBeDefined();
    createdComplaintIds.push(submitRes.body.data.complaint._id);
  });

  it('2. REJECT: Waste category + garbage description + pothole image fails image consistency', async () => {
    jest.spyOn(groqClientModule, 'createGroqChatCompletion').mockResolvedValue(
      buildGroqThreeWayJson({
        overallStatus: 'REJECT',
        detectedIssue: 'Asphalt road pothole',
        category: 'pothole',
        categoryMatch: true,
        descriptionMatch: true,
        imageMatch: false,
        evidenceValidation: {
          relevant: false,
          quality: 'GOOD',
          confidence: 0.95,
          reason: 'The uploaded image depicts a road pothole, not waste or garbage.',
        },
        confidence: 0.95,
        reason: 'The uploaded image shows a road pothole instead of the described garbage issue.',
      })
    );
    const { lat, lng } = nextCoords();

    const aiRes = await request(app)
      .post('/api/ai/classify-complaint')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'waste')
      .field('description', 'Garbage is piled up outside our residential gate for three days.')
      .field('latitude', String(lat))
      .field('longitude', String(lng))
      .attach('photos', makeJpegBuffer(11), { filename: 'pothole.jpg', contentType: 'image/jpeg' });

    expect(aiRes.status).toBe(200);
    expect(aiRes.body.data.threeWayStatus).toBe('REJECT');
    expect(aiRes.body.data.imageMatch).toBe(false);
    expect(aiRes.body.data.evidenceValidation.allowSubmission).toBe(false);
    expect(aiRes.body.data.assessmentToken).toBeNull();
  });

  it('3. REJECT: Waste category + streetlight outage description + garbage photo fails description consistency', async () => {
    jest.spyOn(groqClientModule, 'createGroqChatCompletion').mockResolvedValue(
      buildGroqThreeWayJson({
        overallStatus: 'REJECT',
        detectedIssue: 'Garbage pile vs broken streetlight text mismatch',
        categoryMatch: true,
        descriptionMatch: false,
        descriptionValidation: {
          valid: false,
          reason: 'The written description complains about a non-working streetlight, not waste.',
        },
        imageMatch: true,
        confidence: 0.91,
        reason: 'Description discusses broken street lighting while category and image represent waste.',
      })
    );
    const { lat, lng } = nextCoords();

    const aiRes = await request(app)
      .post('/api/ai/classify-complaint')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'waste')
      .field('description', 'The streetlight pole near our lane has been completely dark since yesterday.')
      .field('latitude', String(lat))
      .field('longitude', String(lng))
      .attach('photos', makeJpegBuffer(12), { filename: 'trash.jpg', contentType: 'image/jpeg' });

    expect(aiRes.status).toBe(200);
    expect(aiRes.body.data.threeWayStatus).toBe('REJECT');
    expect(aiRes.body.data.descriptionMatch).toBe(false);
    expect(aiRes.body.data.evidenceValidation.allowSubmission).toBe(false);
    expect(aiRes.body.data.assessmentToken).toBeNull();
  });

  it('4. REJECT: Streetlight category + water leak description + water leak image fails category consistency', async () => {
    jest.spyOn(groqClientModule, 'createGroqChatCompletion').mockResolvedValue(
      buildGroqThreeWayJson({
        overallStatus: 'REJECT',
        detectedIssue: 'Burst drinking water pipeline leaking on road',
        category: 'water',
        categoryMatch: false,
        categoryValidation: {
          matches: false,
          confidence: 0.92,
          reason: 'Selected streetlight category conflicts with the water pipeline leak.',
        },
        descriptionMatch: true,
        imageMatch: true,
        confidence: 0.92,
        reason: 'Complaint describes and shows a water pipe leak, which does not match Streetlight.',
      })
    );
    const { lat, lng } = nextCoords();

    const aiRes = await request(app)
      .post('/api/ai/classify-complaint')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'streetlight')
      .field('description', 'Main water pipeline is leaking heavily and flooding the junction.')
      .field('latitude', String(lat))
      .field('longitude', String(lng))
      .attach('photos', makeJpegBuffer(13), { filename: 'waterleak.jpg', contentType: 'image/jpeg' });

    expect(aiRes.status).toBe(200);
    expect(aiRes.body.data.threeWayStatus).toBe('REJECT');
    expect(aiRes.body.data.categoryMatch).toBe(false);
    expect(aiRes.body.data.evidenceValidation.allowSubmission).toBe(false);
    expect(aiRes.body.data.assessmentToken).toBeNull();
  });

  it('5. REJECT: All three inputs unrelated fails all checks and issues no token', async () => {
    jest.spyOn(groqClientModule, 'createGroqChatCompletion').mockResolvedValue(
      buildGroqThreeWayJson({
        overallStatus: 'REJECT',
        detectedIssue: 'Fallen electric pole',
        category: 'other',
        categoryMatch: false,
        categoryValidation: { matches: false, confidence: 0.96, reason: 'Category does not match electric pole or sewage.' },
        descriptionMatch: false,
        descriptionValidation: { valid: false, reason: 'Description does not match category or image.' },
        imageMatch: false,
        evidenceValidation: { relevant: false, quality: 'GOOD', confidence: 0.96, reason: 'Image depicts unrelated asset.' },
        confidence: 0.96,
        reason: 'Selected category, complaint text, and uploaded image depict three completely different issues.',
      })
    );
    const { lat, lng } = nextCoords();

    const aiRes = await request(app)
      .post('/api/ai/classify-complaint')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'pothole')
      .field('description', 'Open manhole overflowing with sewage near the primary school.')
      .field('latitude', String(lat))
      .field('longitude', String(lng))
      .attach('photos', makeJpegBuffer(14), { filename: 'pole.jpg', contentType: 'image/jpeg' });

    expect(aiRes.status).toBe(200);
    expect(aiRes.body.data.threeWayStatus).toBe('REJECT');
    expect(aiRes.body.data.categoryMatch).toBe(false);
    expect(aiRes.body.data.descriptionMatch).toBe(false);
    expect(aiRes.body.data.imageMatch).toBe(false);
    expect(aiRes.body.data.evidenceValidation.allowSubmission).toBe(false);
    expect(aiRes.body.data.assessmentToken).toBeNull();
  });

  it('6. Reject empty description with HTTP 400 MISSING_DESCRIPTION', async () => {
    const aiRes = await request(app)
      .post('/api/ai/classify-complaint')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'waste')
      .field('description', '   ')
      .attach('photos', makeJpegBuffer(15), { filename: 'trash.jpg', contentType: 'image/jpeg' });

    expect(aiRes.status).toBe(400);
    expect(aiRes.body.error.code).toBe('MISSING_DESCRIPTION');
  });

  it('7. Reject gibberish description before allowing submission and issue no token', async () => {
    const groqSpy = jest.spyOn(groqClientModule, 'createGroqChatCompletion');
    const { lat, lng } = nextCoords();

    const aiRes = await request(app)
      .post('/api/ai/classify-complaint')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'waste')
      .field('description', 'asdfghjkl qwertzxcv 123456')
      .field('latitude', String(lat))
      .field('longitude', String(lng))
      .attach('photos', makeJpegBuffer(16), { filename: 'trash.jpg', contentType: 'image/jpeg' });

    expect(aiRes.status).toBe(200);
    expect(aiRes.body.data.threeWayStatus).toBe('REJECT');
    expect(aiRes.body.data.descriptionValidation.valid).toBe(false);
    expect(aiRes.body.data.evidenceValidation.allowSubmission).toBe(false);
    expect(aiRes.body.data.assessmentToken).toBeNull();
    expect(groqSpy).not.toHaveBeenCalled();
  });

  it('8. Reject invalid/unsupported MIME file upload with HTTP 400', async () => {
    const aiRes = await request(app)
      .post('/api/ai/classify-complaint')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'waste')
      .field('description', 'Garbage is piled up on the corner sidewalk.')
      .attach('photos', Buffer.from('plain text masquerading as upload '.repeat(5)), {
        filename: 'notes.txt',
        contentType: 'text/plain',
      });

    expect(aiRes.status).toBe(400);
    expect(aiRes.body.success).toBe(false);
  });

  it('9. Reject corrupted tiny or spoofed-magic JPEG image with HTTP 400 INVALID_IMAGE_EVIDENCE', async () => {
    const tinyBuf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x01, 0x02]);
    const aiTiny = await request(app)
      .post('/api/ai/classify-complaint')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'pothole')
      .field('description', 'Road pothole right outside apartment gate.')
      .attach('photos', tinyBuf, { filename: 'tiny.jpg', contentType: 'image/jpeg' });

    expect(aiTiny.status).toBe(400);
    expect(aiTiny.body.error.code).toBe('INVALID_IMAGE_EVIDENCE');

    const fakeJpg = Buffer.from('NOT_A_JPEG_HEADER_' + 'A'.repeat(120), 'utf-8');
    const aiFake = await request(app)
      .post('/api/ai/classify-complaint')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'pothole')
      .field('description', 'Road pothole right outside apartment gate.')
      .attach('photos', fakeJpg, { filename: 'spoof.jpg', contentType: 'image/jpeg' });

    expect(aiFake.status).toBe(400);
    expect(aiFake.body.error.code).toBe('INVALID_IMAGE_EVIDENCE');
  });

  it('10. REVIEW: Ambiguous or poor quality image returns REVIEW and blocks submission', async () => {
    jest.spyOn(groqClientModule, 'createGroqChatCompletion').mockResolvedValue(
      buildGroqThreeWayJson({
        overallStatus: 'REVIEW',
        categoryMatch: true,
        descriptionMatch: true,
        imageMatch: false,
        evidenceValidation: {
          relevant: false,
          quality: 'POOR',
          confidence: 0.48,
          reason: 'Image is too dark and motion-blurred to confirm garbage.',
        },
        confidence: 0.48,
        reason: 'Photo quality is too poor/ambiguous to verify the civic issue.',
      })
    );
    const { lat, lng } = nextCoords();

    const aiRes = await request(app)
      .post('/api/ai/classify-complaint')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'waste')
      .field('description', 'Garbage dump near back alley causing bad smell.')
      .field('latitude', String(lat))
      .field('longitude', String(lng))
      .attach('photos', makeJpegBuffer(20), { filename: 'blurry.jpg', contentType: 'image/jpeg' });

    expect(aiRes.status).toBe(200);
    expect(aiRes.body.data.threeWayStatus).toBe('REVIEW');
    expect(aiRes.body.data.evidenceValidation.allowSubmission).toBe(false);
    expect(aiRes.body.data.assessmentToken).toBeNull();
  });

  it('11. REVIEW: Confidence below 0.70 returns REVIEW and blocks submission even if booleans are true', async () => {
    jest.spyOn(groqClientModule, 'createGroqChatCompletion').mockResolvedValue(
      buildGroqThreeWayJson({
        overallStatus: 'PASS', // Deliberately optimistic status from LLM; backend must override to REVIEW
        categoryMatch: true,
        descriptionMatch: true,
        imageMatch: true,
        evidenceValidation: {
          relevant: true,
          quality: 'ACCEPTABLE',
          confidence: 0.52,
          reason: 'Tentative visual match with low certainty.',
        },
        confidence: 0.52,
        reason: 'Tentative match with low visual certainty.',
      })
    );
    const { lat, lng } = nextCoords();

    const aiRes = await request(app)
      .post('/api/ai/classify-complaint')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'waste')
      .field('description', 'Garbage scattered behind the market lane.')
      .field('latitude', String(lat))
      .field('longitude', String(lng))
      .attach('photos', makePngBuffer(21), { filename: 'unclear.png', contentType: 'image/png' });

    expect(aiRes.status).toBe(200);
    expect(aiRes.body.data.threeWayStatus).toBe('REVIEW');
    expect(aiRes.body.data.evidenceValidation.allowSubmission).toBe(false);
    expect(aiRes.body.data.assessmentToken).toBeNull();
  });

  it('12. Fail-closed on Groq API timeout (HTTP 503 AI_VALIDATION_UNAVAILABLE, no token)', async () => {
    jest
      .spyOn(groqClientModule, 'createGroqChatCompletion')
      .mockRejectedValue(new groqClientModule.GroqAIError('Groq request timed out', undefined, true));

    const aiRes = await request(app)
      .post('/api/ai/classify-complaint')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'waste')
      .field('description', 'Overflowing dustbin beside metro pillar.')
      .attach('photos', makeJpegBuffer(22), { filename: 'bin.jpg', contentType: 'image/jpeg' });

    expect(aiRes.status).toBe(503);
    expect(aiRes.body.error.code).toBe('AI_VALIDATION_UNAVAILABLE');
    expect(aiRes.body.data?.assessmentToken ?? null).toBeNull();
  });

  it('13. Fail-closed on Groq API 429 rate limit (HTTP 503 AI_VALIDATION_UNAVAILABLE)', async () => {
    jest
      .spyOn(groqClientModule, 'createGroqChatCompletion')
      .mockRejectedValue(new groqClientModule.GroqAIError('Rate limit exceeded', 429, true));

    const aiRes = await request(app)
      .post('/api/ai/classify-complaint')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'waste')
      .field('description', 'Overflowing dustbin beside metro pillar.')
      .attach('photos', makeJpegBuffer(23), { filename: 'bin.jpg', contentType: 'image/jpeg' });

    expect(aiRes.status).toBe(503);
    expect(aiRes.body.error.code).toBe('AI_VALIDATION_UNAVAILABLE');
  });

  it('14. Fail-closed on Groq API 500 error (HTTP 503 AI_VALIDATION_UNAVAILABLE)', async () => {
    jest
      .spyOn(groqClientModule, 'createGroqChatCompletion')
      .mockRejectedValue(new groqClientModule.GroqAIError('Upstream server failure', 500, true));

    const aiRes = await request(app)
      .post('/api/ai/classify-complaint')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'waste')
      .field('description', 'Overflowing dustbin beside metro pillar.')
      .attach('photos', makeJpegBuffer(24), { filename: 'bin.jpg', contentType: 'image/jpeg' });

    expect(aiRes.status).toBe(503);
    expect(aiRes.body.error.code).toBe('AI_VALIDATION_UNAVAILABLE');
  });

  it('15. Fail-closed when GROQ_API_KEY is missing (HTTP 503, never fallback-approved)', async () => {
    delete process.env.GROQ_API_KEY;
    env.GROQ_API_KEY = '';
    groqClientModule.resetGroqClientForTests();

    const aiRes = await request(app)
      .post('/api/ai/classify-complaint')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'waste')
      .field('description', 'Garbage overflowing near school compound wall.')
      .attach('photos', makeJpegBuffer(25), { filename: 'bin.jpg', contentType: 'image/jpeg' });

    expect(aiRes.status).toBe(503);
    expect(aiRes.body.error.code).toBe('AI_VALIDATION_UNAVAILABLE');
  });

  it('16. Expired validation token is rejected at POST /api/complaints', async () => {
    jest.spyOn(groqClientModule, 'createGroqChatCompletion').mockResolvedValue(buildGroqThreeWayJson());
    const { lat, lng } = nextCoords();
    const img = makeJpegBuffer(26);
    const description = 'Uncollected garbage bags piled on main residential street.';

    const aiRes = await request(app)
      .post('/api/ai/classify-complaint')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'waste')
      .field('description', description)
      .field('latitude', String(lat))
      .field('longitude', String(lng))
      .attach('photos', img, { filename: 'garbage.jpg', contentType: 'image/jpeg' });

    const token = aiRes.body.data.assessmentToken as string;
    const decoded = jwt.decode(token) as { jti: string };
    await ValidationToken.updateOne(
      { jti: decoded.jti },
      { $set: { expiresAt: new Date(Date.now() - 60_000) } }
    );

    const submitRes = await request(app)
      .post('/api/complaints')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'waste')
      .field('description', description)
      .field('latitude', String(lat))
      .field('longitude', String(lng))
      .field('address', 'Ward 3')
      .field('aiAssessmentToken', token)
      .attach('photos', img, { filename: 'garbage.jpg', contentType: 'image/jpeg' });

    expect(submitRes.status).toBe(400);
    expect(submitRes.body.error.code).toBe('VALIDATION_TOKEN_EXPIRED');
  });

  it('17. Sequential reuse of same single-use validation token fails with VALIDATION_TOKEN_ALREADY_USED', async () => {
    jest.spyOn(groqClientModule, 'createGroqChatCompletion').mockResolvedValue(buildGroqThreeWayJson());
    const { lat, lng } = nextCoords();
    const img = makeJpegBuffer(27);
    const description = 'Overflowing community dumpster beside market road.';

    const aiRes = await request(app)
      .post('/api/ai/classify-complaint')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'waste')
      .field('description', description)
      .field('latitude', String(lat))
      .field('longitude', String(lng))
      .attach('photos', img, { filename: 'dumpster.jpg', contentType: 'image/jpeg' });

    const token = aiRes.body.data.assessmentToken as string;

    const first = await request(app)
      .post('/api/complaints')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'waste')
      .field('description', description)
      .field('latitude', String(lat))
      .field('longitude', String(lng))
      .field('address', 'Market Road')
      .field('aiAssessmentToken', token)
      .attach('photos', img, { filename: 'dumpster.jpg', contentType: 'image/jpeg' });

    expect(first.status).toBe(201);
    createdComplaintIds.push(first.body.data.complaint._id);

    const { lat: lat2, lng: lng2 } = nextCoords();
    const second = await request(app)
      .post('/api/complaints')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'waste')
      .field('description', description)
      .field('latitude', String(lat2))
      .field('longitude', String(lng2))
      .field('address', 'Market Road')
      .field('aiAssessmentToken', token)
      .attach('photos', img, { filename: 'dumpster.jpg', contentType: 'image/jpeg' });

    expect(second.status).toBe(400);
    expect(second.body.error.code).toBe('VALIDATION_TOKEN_ALREADY_USED');
  });

  it('18. Mutating complaint description after PASS validation rejects with VALIDATION_MISMATCH', async () => {
    jest.spyOn(groqClientModule, 'createGroqChatCompletion').mockResolvedValue(buildGroqThreeWayJson());
    const { lat, lng } = nextCoords();
    const img = makeJpegBuffer(28);

    const aiRes = await request(app)
      .post('/api/ai/classify-complaint')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'waste')
      .field('description', 'Garbage dump blocking footpath near bus stop.')
      .field('latitude', String(lat))
      .field('longitude', String(lng))
      .attach('photos', img, { filename: 'garbage.jpg', contentType: 'image/jpeg' });

    const submitRes = await request(app)
      .post('/api/complaints')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'waste')
      .field('description', 'Actually this is a broken streetlight far down the road.')
      .field('latitude', String(lat))
      .field('longitude', String(lng))
      .field('address', 'Bus Stop')
      .field('aiAssessmentToken', aiRes.body.data.assessmentToken)
      .attach('photos', img, { filename: 'garbage.jpg', contentType: 'image/jpeg' });

    expect(submitRes.status).toBe(400);
    expect(submitRes.body.error.code).toBe('VALIDATION_MISMATCH');
  });

  it('19. Mutating complaint category after PASS validation rejects with VALIDATION_MISMATCH', async () => {
    jest.spyOn(groqClientModule, 'createGroqChatCompletion').mockResolvedValue(buildGroqThreeWayJson());
    const { lat, lng } = nextCoords();
    const img = makeJpegBuffer(29);
    const description = 'Garbage dump blocking footpath near east plaza.';

    const aiRes = await request(app)
      .post('/api/ai/classify-complaint')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'waste')
      .field('description', description)
      .field('latitude', String(lat))
      .field('longitude', String(lng))
      .attach('photos', img, { filename: 'garbage.jpg', contentType: 'image/jpeg' });

    const submitRes = await request(app)
      .post('/api/complaints')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'pothole')
      .field('description', description)
      .field('latitude', String(lat))
      .field('longitude', String(lng))
      .field('address', 'East Plaza')
      .field('aiAssessmentToken', aiRes.body.data.assessmentToken)
      .attach('photos', img, { filename: 'garbage.jpg', contentType: 'image/jpeg' });

    expect(submitRes.status).toBe(400);
    expect(submitRes.body.error.code).toBe('VALIDATION_MISMATCH');
  });

  it('20. Swapping uploaded image after PASS validation rejects with VALIDATION_MISMATCH', async () => {
    jest.spyOn(groqClientModule, 'createGroqChatCompletion').mockResolvedValue(buildGroqThreeWayJson());
    const { lat, lng } = nextCoords();
    const description = 'Garbage overflowing outside community park entrance.';

    const aiRes = await request(app)
      .post('/api/ai/classify-complaint')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'waste')
      .field('description', description)
      .field('latitude', String(lat))
      .field('longitude', String(lng))
      .attach('photos', makeJpegBuffer(30), { filename: 'garbage.jpg', contentType: 'image/jpeg' });

    const submitRes = await request(app)
      .post('/api/complaints')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'waste')
      .field('description', description)
      .field('latitude', String(lat))
      .field('longitude', String(lng))
      .field('address', 'Park Gate')
      .field('aiAssessmentToken', aiRes.body.data.assessmentToken)
      .attach('photos', makeJpegBuffer(99), { filename: 'different.jpg', contentType: 'image/jpeg' });

    expect(submitRes.status).toBe(400);
    expect(submitRes.body.error.code).toBe('VALIDATION_MISMATCH');
  });

  it('21. Unauthenticated requests to classify-complaint and complaints are rejected with 401', async () => {
    const aiUnauth = await request(app)
      .post('/api/ai/classify-complaint')
      .field('category', 'waste')
      .field('description', 'Garbage dump near library')
      .attach('photos', makeJpegBuffer(31), { filename: 'g.jpg', contentType: 'image/jpeg' });

    expect(aiUnauth.status).toBe(401);
    expect(aiUnauth.body.error.code).toBe('AUTHENTICATION_REQUIRED');

    const submitUnauth = await request(app)
      .post('/api/complaints')
      .field('category', 'waste')
      .field('description', 'Garbage dump near library');

    expect(submitUnauth.status).toBe(401);
  });

  it('22. Direct POST /api/complaints bypass (forged JWT or missing token) is rejected', async () => {
    const forgedToken = jwt.sign({ type: 'ai_assessment', jti: 'forged-jti' }, 'wrong-secret');

    const forgedRes = await request(app)
      .post('/api/complaints')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'waste')
      .field('description', 'Garbage dump bypass attempt')
      .field('latitude', '23.9001')
      .field('longitude', '72.9001')
      .field('address', 'Bypass Ave')
      .field('aiAssessmentToken', forgedToken)
      .attach('photos', makeJpegBuffer(32), { filename: 'g.jpg', contentType: 'image/jpeg' });

    expect(forgedRes.status).toBe(400);
    expect(forgedRes.body.error.code).toBe('INVALID_AI_ASSESSMENT');

    const noTokenRes = await request(app)
      .post('/api/complaints')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'waste')
      .field('description', 'Garbage dump without assessment token')
      .field('latitude', '23.9002')
      .field('longitude', '72.9002')
      .field('address', 'Bypass Ave')
      .attach('photos', makeJpegBuffer(33), { filename: 'g.jpg', contentType: 'image/jpeg' });

    expect(noTokenRes.status).toBe(400);
    expect(noTokenRes.body.error.code).toBe('AI_ASSESSMENT_REQUIRED');
  });

  it('23. Concurrent token reuse via Promise.all allows strictly ONE submission', async () => {
    jest.spyOn(groqClientModule, 'createGroqChatCompletion').mockResolvedValue(buildGroqThreeWayJson());
    const { lat, lng } = nextCoords();
    const img = makeJpegBuffer(34);
    const description = 'Overflowing municipal waste bin near railway crossing.';

    const aiRes = await request(app)
      .post('/api/ai/classify-complaint')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'waste')
      .field('description', description)
      .field('latitude', String(lat))
      .field('longitude', String(lng))
      .attach('photos', img, { filename: 'bin.jpg', contentType: 'image/jpeg' });

    const token = aiRes.body.data.assessmentToken as string;

    const sendSubmit = () =>
      request(app)
        .post('/api/complaints')
        .set('Authorization', `Bearer ${citizenToken}`)
        .field('category', 'waste')
        .field('description', description)
        .field('latitude', String(lat))
        .field('longitude', String(lng))
        .field('address', 'Railway Crossing')
        .field('aiAssessmentToken', token)
        .attach('photos', img, { filename: 'bin.jpg', contentType: 'image/jpeg' });

    const [r1, r2] = await Promise.all([sendSubmit(), sendSubmit()]);
    const statuses = [r1.status, r2.status].sort((a, b) => a - b);

    expect(statuses).toEqual([201, 400]);

    const winner = r1.status === 201 ? r1 : r2;
    const loser = r1.status === 201 ? r2 : r1;
    createdComplaintIds.push(winner.body.data.complaint._id);
    expect(loser.body.error.code).toBe('VALIDATION_TOKEN_ALREADY_USED');
  });

  it('24. Duplicate complaint within 150m blocks both AI approval token issuance and direct submission', async () => {
    jest.spyOn(groqClientModule, 'createGroqChatCompletion').mockResolvedValue(buildGroqThreeWayJson());
    const { lat, lng } = nextCoords();
    const img = makeJpegBuffer(35);
    const description = 'Uncollected garbage heap blocking drainage grate on Canal Street.';

    // Issue two valid tokens BEFORE creating the first complaint so we can test BOTH /classify-complaint and /complaints duplicate gates
    const firstAiRes = await request(app)
      .post('/api/ai/classify-complaint')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'garbage')
      .field('description', description)
      .field('latitude', String(lat))
      .field('longitude', String(lng))
      .attach('photos', img, { filename: 'canal.jpg', contentType: 'image/jpeg' });

    const preMintedToken = await request(app)
      .post('/api/ai/classify-complaint')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'garbage')
      .field('description', description)
      .field('latitude', String(lat))
      .field('longitude', String(lng))
      .attach('photos', img, { filename: 'canal.jpg', contentType: 'image/jpeg' });

    const firstSubmit = await request(app)
      .post('/api/complaints')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'garbage')
      .field('description', description)
      .field('latitude', String(lat))
      .field('longitude', String(lng))
      .field('address', 'Canal Street')
      .field('aiAssessmentToken', firstAiRes.body.data.assessmentToken)
      .attach('photos', img, { filename: 'canal.jpg', contentType: 'image/jpeg' });

    expect(firstSubmit.status).toBe(201);
    createdComplaintIds.push(firstSubmit.body.data.complaint._id);

    // A) Subsequent classify-complaint within 150m flags duplicateInfo & issues NO token
    const dupAiRes = await request(app)
      .post('/api/ai/classify-complaint')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'garbage')
      .field('description', description)
      .field('latitude', String(lat))
      .field('longitude', String(lng))
      .attach('photos', img, { filename: 'canal.jpg', contentType: 'image/jpeg' });

    expect(dupAiRes.status).toBe(200);
    expect(dupAiRes.body.data.duplicateInfo?.isDuplicate).toBe(true);
    expect(dupAiRes.body.data.assessmentToken).toBeNull();
    expect(dupAiRes.body.data.threeWayStatus).toBe('REJECT');

    // B) Pre-minted token submitted at the same coordinates is blocked by 150m duplicate guard (409)
    const dupSubmitRes = await request(app)
      .post('/api/complaints')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'garbage')
      .field('description', description)
      .field('latitude', String(lat))
      .field('longitude', String(lng))
      .field('address', 'Canal Street')
      .field('aiAssessmentToken', preMintedToken.body.data.assessmentToken)
      .attach('photos', img, { filename: 'canal.jpg', contentType: 'image/jpeg' });

    expect(dupSubmitRes.status).toBe(409);
    expect(dupSubmitRes.body.error.code).toBe('DUPLICATE_REPORT_BLOCKED');
  });
});
