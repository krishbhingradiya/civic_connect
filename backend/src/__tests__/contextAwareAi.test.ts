import request from 'supertest';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import app from '../app';
import { env } from '../config/env';
import { User } from '../models/User';
import { ValidationToken } from '../models/ValidationToken';
import * as groqClientModule from '../ai/groqClient';
import { classifyComplaintWithGroq } from '../ai/complaintClassification';

function makeValidJpegBuffer(): Buffer {
  const header = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
  const body = Buffer.alloc(240, 0x2a);
  const footer = Buffer.from([0xff, 0xd9]);
  return Buffer.concat([header, body, footer]);
}

function buildGroqPayload(overrides: Record<string, any> = {}): string {
  return JSON.stringify({
    overallStatus: 'PASS',
    categoryMatch: true,
    descriptionMatch: true,
    imageMatch: true,
    detectedIssue: 'Civic defect',
    confidence: 0.92,
    reason: 'Consistent civic issue.',
    problem_detected: true,
    problem_type: 'visible_damage',
    visible_objects: ['civic infrastructure'],
    location_context: 'public_road',
    detected_damage: 'Visible defect',
    safety_hazard: false,
    recommended_category: 'pothole',
    recommended_department: 'public_works',
    problem_confidence: 0.92,
    visual_evidence_confidence: 0.91,
    department_confidence: 0.93,
    requires_clarification: false,
    clarification_question: null,
    reasoning_summary: 'Defect confirmed visually and textually.',
    evidence_observations: ['Visible defect in photograph'],
    descriptionValidation: { valid: true, reason: 'Clear description.' },
    categoryValidation: { matches: true, confidence: 0.92, reason: 'Category aligns.' },
    evidenceValidation: { relevant: true, quality: 'GOOD', confidence: 0.91, reason: 'Clear photo.' },
    locationValidation: { gpsVerified: true, accuracy: 10 },
    impactValidation: { consistent: true },
    identifiedProblem: 'Civic defect',
    suggestedPriority: 'HIGH',
    severityScore: 7,
    targetDepartment: 'public_works',
    recommendedAction: 'Dispatch crew.',
    corrections: [],
    category: 'pothole',
    subcategory: 'General',
    summary: 'Civic issue confirmed.',
    hazards: [],
    reasoning: 'Evidence consistent.',
    detectedObjects: ['civic infrastructure'],
    ...overrides,
  });
}

describe('Deep 4-Dimension Visual Understanding & Context-Aware Routing Suite', () => {
  const prevApiKey = env.GROQ_API_KEY;
  let citizenUser: any;
  let citizenToken: string;

  beforeAll(async () => {
    if (mongoose.connection.readyState === 0) {
      await mongoose.connect(env.MONGODB_URI);
    }
    env.GROQ_API_KEY = 'gsk_test_context_aware_ai';
    citizenUser = await User.findOne({ email: 'citizen.rahul@example.com' }).lean();
    citizenToken = jwt.sign(
      { userId: citizenUser._id.toString(), role: citizenUser.role },
      env.JWT_SECRET,
      { expiresIn: '1h' }
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    env.GROQ_API_KEY = prevApiKey;
    if (citizenUser?._id) {
      await ValidationToken.deleteMany({ userId: citizenUser._id }).catch(() => {});
    }
    await mongoose.disconnect();
  });

  const baseInput = {
    description: 'Reporting an issue observed at the municipal school campus.',
    category: 'education',
    photos: [{ buffer: makeValidJpegBuffer(), mimeType: 'image/jpeg' }],
  };

  it('1. Normal switchboard inside school -> no visible issue, requests clarification, no false hazard or rejection', async () => {
    jest.spyOn(groqClientModule, 'createGroqChatCompletion').mockResolvedValue(
      buildGroqPayload({
        overallStatus: 'REVIEW',
        problem_detected: false,
        problem_type: 'normal_object',
        visible_objects: ['electrical switchboard', 'school wall'],
        location_context: 'school',
        safety_hazard: true, // even if raw model sets true, code guard must clear false hazard
        requires_clarification: true,
        clarification_question: 'Your image shows an electrical switchboard, but I cannot identify any visible damage. What problem are you experiencing?',
      })
    );

    const res = await classifyComplaintWithGroq({
      ...baseInput,
      description: 'Switchboard in school classroom has an issue.',
    });

    expect(res.overallStatus).toBe('REVIEW');
    expect(res.problem_detected).toBe(false);
    expect(res.problem_type).toBe('normal_object');
    expect(res.safety_hazard).toBe(false);
    expect(res.requires_clarification).toBe(true);
    expect(res.clarification_question).toContain('switchboard');
  });

  it('2. Broken switchboard inside school -> routes to electrical department (Problem > Location Context)', async () => {
    jest.spyOn(groqClientModule, 'createGroqChatCompletion').mockResolvedValue(
      buildGroqPayload({
        overallStatus: 'PASS',
        problem_detected: true,
        problem_type: 'visible_damage',
        visible_objects: ['broken electrical switchboard', 'classroom wall'],
        location_context: 'school',
        identifiedProblem: 'Broken electrical switchboard in school',
        recommended_department: 'public_works', // even if model hints wrong dept, context-aware resolver routes electrical!
        category: 'public_property',
      })
    );

    const res = await classifyComplaintWithGroq({
      ...baseInput,
      description: 'Broken electrical switchboard inside government school classroom.',
    });

    expect(res.overallStatus).toBe('PASS');
    expect(res.recommended_department).toBe('electrical');
    expect(res.targetDepartment).toBe('electrical');
    expect(res.recommended_category).toBe('streetlight');
  });

  it('3. Exposed electrical wiring inside school -> electrical safety hazard', async () => {
    jest.spyOn(groqClientModule, 'createGroqChatCompletion').mockResolvedValue(
      buildGroqPayload({
        overallStatus: 'PASS',
        problem_detected: true,
        problem_type: 'safety_hazard',
        safety_hazard: true,
        visible_objects: ['exposed electrical wiring', 'school corridor'],
        location_context: 'school',
        identifiedProblem: 'Exposed electrical wiring hazard',
        suggestedPriority: 'CRITICAL',
        severityScore: 9,
      })
    );

    const res = await classifyComplaintWithGroq({
      ...baseInput,
      description: 'Exposed electrical wiring hanging near school corridor.',
    });

    expect(res.safety_hazard).toBe(true);
    expect(res.recommended_department).toBe('electrical');
  });

  it('4. Damaged classroom wall -> public_works / public_property maintenance', async () => {
    jest.spyOn(groqClientModule, 'createGroqChatCompletion').mockResolvedValue(
      buildGroqPayload({
        overallStatus: 'PASS',
        problem_detected: true,
        problem_type: 'visible_damage',
        visible_objects: ['cracked classroom wall', 'school room'],
        location_context: 'school',
        identifiedProblem: 'Damaged classroom wall',
        recommended_category: 'public_property',
        recommended_department: 'public_works',
        category: 'public_property',
      })
    );

    const res = await classifyComplaintWithGroq({
      ...baseInput,
      description: 'Cracked and damaged classroom wall in primary school.',
    });

    expect(res.recommended_category).toBe('public_property');
    expect(res.recommended_department).toBe('public_works');
  });

  it('5. Broken playground equipment -> public_property maintenance', async () => {
    jest.spyOn(groqClientModule, 'createGroqChatCompletion').mockResolvedValue(
      buildGroqPayload({
        overallStatus: 'PASS',
        problem_detected: true,
        problem_type: 'safety_hazard',
        visible_objects: ['broken playground swing', 'school ground'],
        location_context: 'school',
        identifiedProblem: 'Broken playground equipment',
        recommended_category: 'public_property',
        recommended_department: 'public_works',
        category: 'public_property',
      })
    );

    const res = await classifyComplaintWithGroq({
      ...baseInput,
      description: 'Broken swing in school playground posing injury risk.',
    });

    expect(res.recommended_category).toBe('public_property');
    expect(res.recommended_department).toBe('public_works');
  });

  it('6. Water leakage inside school -> water_supply department', async () => {
    jest.spyOn(groqClientModule, 'createGroqChatCompletion').mockResolvedValue(
      buildGroqPayload({
        overallStatus: 'PASS',
        problem_detected: true,
        problem_type: 'visible_damage',
        visible_objects: ['leaking water pipe', 'school courtyard'],
        location_context: 'school',
        identifiedProblem: 'Water leakage from school pipeline',
      })
    );

    const res = await classifyComplaintWithGroq({
      ...baseInput,
      description: 'Drinking water pipe leaking continuously inside the school.',
    });

    expect(res.recommended_department).toBe('water_supply');
    expect(res.recommended_category).toBe('water');
  });

  it('7. Blocked drainage inside school -> drainage department', async () => {
    jest.spyOn(groqClientModule, 'createGroqChatCompletion').mockResolvedValue(
      buildGroqPayload({
        overallStatus: 'PASS',
        problem_detected: true,
        problem_type: 'poor_maintenance',
        visible_objects: ['blocked drain', 'school yard'],
        location_context: 'school',
        identifiedProblem: 'Blocked drainage inside school',
      })
    );

    const res = await classifyComplaintWithGroq({
      ...baseInput,
      description: 'Blocked drainage overflowing near school entrance.',
    });

    expect(res.recommended_department).toBe('drainage');
    expect(res.recommended_category).toBe('drainage');
  });

  it('8. Normal water tank -> no visible issue, requests clarification', async () => {
    jest.spyOn(groqClientModule, 'createGroqChatCompletion').mockResolvedValue(
      buildGroqPayload({
        overallStatus: 'REVIEW',
        problem_detected: false,
        problem_type: 'no_visible_issue',
        visible_objects: ['water tank'],
        location_context: 'residential_area',
        requires_clarification: true,
        clarification_question: 'I can see a water tank, but no visible defect. Is there contamination, leakage, or supply failure?',
      })
    );

    const res = await classifyComplaintWithGroq({
      ...baseInput,
      description: 'Issue with the community water tank.',
    });

    expect(res.overallStatus).toBe('REVIEW');
    expect(res.problem_detected).toBe(false);
    expect(res.requires_clarification).toBe(true);
  });

  it('9. Garbage in school ground -> sanitation department', async () => {
    jest.spyOn(groqClientModule, 'createGroqChatCompletion').mockResolvedValue(
      buildGroqPayload({
        overallStatus: 'PASS',
        problem_detected: true,
        problem_type: 'poor_maintenance',
        visible_objects: ['garbage pile', 'school ground'],
        location_context: 'school',
        identifiedProblem: 'Garbage accumulation on school ground',
      })
    );

    const res = await classifyComplaintWithGroq({
      ...baseInput,
      description: 'Garbage dumped in the school ground for several days.',
    });

    expect(res.recommended_department).toBe('sanitation');
    expect(res.recommended_category).toBe('garbage');
  });

  it('10. Unclear photograph -> REVIEW and asks for clearer photo', async () => {
    jest.spyOn(groqClientModule, 'createGroqChatCompletion').mockResolvedValue(
      buildGroqPayload({
        overallStatus: 'REVIEW',
        problem_type: 'unclear_evidence',
        evidenceValidation: { relevant: true, quality: 'POOR', confidence: 0.4, reason: 'Image is too blurry.' },
        confidence: 0.4,
      })
    );

    const res = await classifyComplaintWithGroq({
      ...baseInput,
      description: 'Damaged road near school gate.',
    });

    expect(res.overallStatus).toBe('REVIEW');
    expect(res.requires_clarification).toBe(true);
  });

  it('11. Citizen reports fault on normal-looking image -> clarifies first, then passes when clarified', async () => {
    jest.spyOn(groqClientModule, 'createGroqChatCompletion').mockResolvedValueOnce(
      buildGroqPayload({
        overallStatus: 'REVIEW',
        problem_detected: false,
        problem_type: 'normal_object',
        visible_objects: ['electrical switchboard'],
      })
    );

    const firstPass = await classifyComplaintWithGroq({
      ...baseInput,
      description: 'Problem with switchboard in school.',
    });
    expect(firstPass.overallStatus).toBe('REVIEW');
    expect(firstPass.requires_clarification).toBe(true);

    jest.spyOn(groqClientModule, 'createGroqChatCompletion').mockResolvedValueOnce(
      buildGroqPayload({
        overallStatus: 'PASS',
        problem_detected: true,
        problem_type: 'possible_malfunction',
        visible_objects: ['electrical switchboard'],
        identifiedProblem: 'Non-working sparking switchboard',
      })
    );

    const afterClarification = await classifyComplaintWithGroq({
      ...baseInput,
      description: 'Problem with switchboard in school.',
      clarificationResponse: 'It is sparking internally and has no power supply.',
      clarificationAttempt: 1,
    });
    expect(afterClarification.overallStatus).toBe('PASS');
    expect(afterClarification.recommended_department).toBe('electrical');
  });

  it('12. Image shows different issue from selected category -> REJECT with recommended category', async () => {
    jest.spyOn(groqClientModule, 'createGroqChatCompletion').mockResolvedValue(
      buildGroqPayload({
        overallStatus: 'REJECT',
        categoryMatch: false,
        imageMatch: false,
        category: 'pothole',
        recommended_category: 'pothole',
        recommended_department: 'public_works',
        categoryValidation: { matches: false, confidence: 0.9, reason: 'Photo shows a road pothole, not waste.' },
      })
    );

    const res = await classifyComplaintWithGroq({
      ...baseInput,
      category: 'garbage',
      description: 'Overflowing garbage bin on street.',
    });

    expect(res.overallStatus).toBe('REJECT');
    expect(res.categoryMatch).toBe(false);
    expect(res.recommended_category).toBe('pothole');
  });

  it('13. Insufficient department confidence (< 0.70) -> REVIEW and routes to other for manual review', async () => {
    jest.spyOn(groqClientModule, 'createGroqChatCompletion').mockResolvedValue(
      buildGroqPayload({
        overallStatus: 'PASS',
        department_confidence: 0.45,
        recommended_department: 'public_works',
      })
    );

    const res = await classifyComplaintWithGroq({
      ...baseInput,
      description: 'Complex multi-department issue at community center.',
    });

    expect(res.overallStatus).toBe('REVIEW');
    expect(res.recommended_department).toBe('other');
    expect(res.requires_clarification).toBe(true);
  });

  it('14. AI timeout or invalid response -> fail-closed HTTP 503 on /api/ai/classify-complaint', async () => {
    jest.spyOn(groqClientModule, 'createGroqChatCompletion').mockRejectedValue(new Error('Request timed out'));

    const res = await request(app)
      .post('/api/ai/classify-complaint')
      .set('Authorization', `Bearer ${citizenToken}`)
      .field('category', 'pothole')
      .field('description', 'Deep pothole near school gate causing traffic issues.')
      .attach('photos', makeValidJpegBuffer(), { filename: 'pothole.jpg', contentType: 'image/jpeg' });

    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('AI_VALIDATION_UNAVAILABLE');
    expect(res.body.data.assessmentToken).toBeNull();
  });
});
