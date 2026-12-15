import { env, validateAIConfiguration } from '../config/env';
import * as geminiClientModule from '../ai/geminiClient';
import * as groqClientModule from '../ai/groqClient';
import { GeminiProvider } from '../ai/GeminiProvider';
import { GroqProvider } from '../ai/GroqProvider';
import { AIProviderOrchestrator, AIUnavailableError } from '../ai/providerOrchestrator';
import { runCentralCrossValidation } from '../ai/crossValidationEngine';
import { validateLocationGIS } from '../ai/gisValidator';
import { inspectImageMetadata } from '../ai/imageAuthenticity';
import { verifyResolution } from '../controllers/complaintController';
import * as lifecycleService from '../services/complaintLifecycleService';
import { CitizenVerification } from '../models/CitizenVerification';
import { Complaint } from '../models/Complaint';
import { AuditLog } from '../models/AuditLog';
import { RawMultimodalAnalysis } from '../ai/types';

function makeJpegBuffer(seed = 1, extraText = ''): Buffer {
  const header = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
  const textBuf = extraText ? Buffer.from(extraText, 'latin1') : Buffer.alloc(0);
  const body = Buffer.alloc(128, seed & 0xff);
  const footer = Buffer.from([0xff, 0xd9]);
  return Buffer.concat([header, textBuf, body, footer]);
}

function buildWardPolygons() {
  return [
    {
      _id: 'ward-4-id',
      wardNumber: 4,
      name: 'Ward 4 (Maninagar)',
      zone: 'Central Zone',
      boundary: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [72.5564, 23.0075],
            [72.5864, 23.0075],
            [72.5864, 23.0375],
            [72.5564, 23.0375],
            [72.5564, 23.0075],
          ],
        ],
      },
    },
    {
      _id: 'ward-5-id',
      wardNumber: 5,
      name: 'Ward 5 (Vastrapur)',
      zone: 'West Zone',
      boundary: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [72.50, 23.02],
            [72.54, 23.02],
            [72.54, 23.06],
            [72.50, 23.06],
            [72.50, 23.02],
          ],
        ],
      },
    },
  ];
}

function makeRawAnalysis(overrides: Partial<RawMultimodalAnalysis> = {}): RawMultimodalAnalysis {
  return {
    imageRelevant: true,
    imageVisibleIssue: 'Deep asphalt pothole on road',
    imageCategory: 'pothole',
    imageSubcategory: 'Road Pothole',
    imageVisibleDamage: 'Asphalt crater ~60cm wide',
    imageCivicRelevance: true,
    imageClarity: 'CLEAR',
    imageQuality: 'GOOD',
    imageUnrelated: false,
    imageMultipleIssues: false,
    imageDetectedIssues: ['Deep asphalt pothole'],
    imageSupportsDescription: true,
    imageContradictsDescription: false,
    imageConfidence: 0.94,
    imageEvidence: ['Cratered asphalt visible in roadway'],
    imageReason: 'Photo clearly depicts a road pothole.',

    authenticityAssessment: 'likely_original',
    authenticityIndicators: [],
    authenticityConfidence: 0.9,
    inconsistentLightingOrShadows: false,
    unnaturalTexturesOrBoundaries: false,
    repeatedOrDistortedStructures: false,
    unusualVisualArtifacts: false,
    syntheticOrEditedSuspected: false,

    descriptionValid: true,
    descriptionLanguage: 'en',
    descriptionActualIssue: 'Large pothole on main road',
    descriptionCategory: 'pothole',
    descriptionSubcategory: 'Road Pothole',
    descriptionSeverity: 'HIGH',
    descriptionLocationReferences: ['Maninagar'],
    descriptionContradictions: [],
    descriptionIrrelevant: false,
    descriptionGibberishOrSpam: false,
    descriptionMissingInfo: [],
    descriptionConfidence: 0.92,
    descriptionEvidence: ['Citizen describes road pothole'],
    descriptionReason: 'Clear civic pothole description.',

    titleValid: true,
    titleDescribesProblem: true,
    titleMatchesDescription: true,
    titleMatchesPhoto: true,
    titlePredictedCategory: 'pothole',
    titleMisleadingOrVague: false,
    titleConfidence: 0.92,
    titleReason: 'Title accurately matches pothole issue.',

    categoryMatchesSelected: true,
    categoryConfidence: 0.94,
    categoryReason: 'Selected category aligns with image and description.',
    recommendedCategory: 'pothole',
    recommendedDepartment: 'public_works',
    departmentConfidence: 0.94,

    suggestedPriority: 'HIGH',
    severityScore: 7,
    safetyHazard: true,
    publicSafetyImplication: 'Two-wheeler skid hazard',
    severitySupportingEvidence: ['Deep crater on active traffic lane'],

    problemDetected: true,
    problemType: 'visible_damage',
    visibleObjects: ['asphalt road', 'pothole'],
    locationContext: 'public_road',
    detectedDamage: 'Deep pothole',
    summary: 'Deep road pothole reported with matching photo and description.',
    hazards: ['Two-wheeler skid risk'],
    reasoning: 'All independent signals match.',
    recommendedAction: 'Dispatch asphalt patching crew.',
    textualLocationContradictsGps: false,
    ...overrides,
  };
}

describe('CitySync Complete Multimodal AI Upgrade — 28 Required Verification Scenarios', () => {
  const originalEnv = { ...process.env };
  const originalConfig = {
    AI_PROVIDER: env.AI_PROVIDER,
    GEMINI_API_KEY: env.GEMINI_API_KEY,
    GEMINI_MODEL: env.GEMINI_MODEL,
    GROQ_API_KEY: env.GROQ_API_KEY,
    GROQ_VISION_MODEL: env.GROQ_VISION_MODEL,
    GROQ_TRANSCRIPTION_MODEL: env.GROQ_TRANSCRIPTION_MODEL,
    AI_FALLBACK_ENABLED: env.AI_FALLBACK_ENABLED,
    AI_MAX_RETRIES: env.AI_MAX_RETRIES,
    AI_TIMEOUT_MS: env.AI_TIMEOUT_MS,
  };

  beforeEach(() => {
    process.env.AI_PROVIDER = 'gemini';
    process.env.GEMINI_API_KEY = 'AIza_test_gemini_key';
    process.env.GEMINI_MODEL = 'gemini-3.5-flash';
    process.env.GROQ_API_KEY = 'gsk_test_groq_key';
    process.env.GROQ_VISION_MODEL = 'qwen/qwen3.8-27b';
    process.env.GROQ_TRANSCRIPTION_MODEL = 'whisper-large-v3';
    process.env.AI_FALLBACK_ENABLED = 'true';
    process.env.AI_MAX_RETRIES = '1';
    process.env.AI_TIMEOUT_MS = '5000';

    env.AI_PROVIDER = 'gemini';
    env.GEMINI_API_KEY = 'AIza_test_gemini_key';
    env.GEMINI_MODEL = 'gemini-3.5-flash';
    env.GROQ_API_KEY = 'gsk_test_groq_key';
    env.GROQ_VISION_MODEL = 'qwen/qwen3.8-27b';
    env.GROQ_TRANSCRIPTION_MODEL = 'whisper-large-v3';
    env.AI_FALLBACK_ENABLED = true;
    env.AI_MAX_RETRIES = 1;
    env.AI_TIMEOUT_MS = 5000;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    Object.assign(env, originalConfig);
    geminiClientModule.resetGeminiClientForTests();
    groqClientModule.resetGroqClientForTests();
    jest.restoreAllMocks();
  });

  const wards = buildWardPolygons();
  const baseInput = {
    title: 'Deep road pothole near Maninagar junction',
    description: 'Deep dangerous pothole on main road near Maninagar causing two-wheeler accidents.',
    category: 'pothole',
    latitude: 23.0225,
    longitude: 72.5714,
    accuracy: 10,
    address: 'Maninagar Main Road, Ward 4',
    photos: [{ buffer: makeJpegBuffer(1, 'Apple iPhone 15 2026:12:01 10:00:00'), mimeType: 'image/jpeg' }],
  };

  it('1. Everything correct -> VERIFIED, PASS, no unnecessary questions', async () => {
    jest.spyOn(geminiClientModule, 'generateGeminiContent').mockResolvedValue({
      text: JSON.stringify(makeRawAnalysis()),
      model: 'gemini-3.5-flash',
      retryCount: 0,
    });

    const orchestrator = new AIProviderOrchestrator();
    const res = await orchestrator.validateComplaint(baseInput, { wardsOverride: wards });

    expect(res.provider).toBe('gemini');
    expect(res.model).toBe('gemini-3.5-flash');
    expect(res.overallDecision).toBe('VERIFIED');
    expect(res.overallStatus).toBe('PASS');
    expect(res.failedFactors).toHaveLength(0);
    expect(res.questions).toHaveLength(0);
    expect(res.questionNecessary).toBe(false);
    expect(res.location.wardNumber).toBe(4);
    expect(res.location.pointInPolygon).toBe(true);
  });

  it('2. Fake or unrelated photo, correct description -> IMAGE_REVIEW / REJECT (GPS & description do NOT compensate)', async () => {
    jest.spyOn(geminiClientModule, 'generateGeminiContent').mockResolvedValue({
      text: JSON.stringify(
        makeRawAnalysis({
          imageRelevant: false,
          imageUnrelated: true,
          imageVisibleIssue: 'Indoor pet cat',
          imageCategory: 'other',
          imageCivicRelevance: false,
          imageSupportsDescription: false,
          imageContradictsDescription: true,
          imageReason: 'Photo shows a pet cat indoors, unrelated to a road pothole.',
        })
      ),
      model: 'gemini-3.5-flash',
      retryCount: 0,
    });

    const orchestrator = new AIProviderOrchestrator();
    const res = await orchestrator.validateComplaint(baseInput, { wardsOverride: wards });

    expect(res.overallDecision).toBe('IMAGE_REVIEW');
    expect(res.overallStatus).toBe('REJECT');
    expect(res.imageMatch).toBe(false);
    expect(res.descriptionMatch).toBe(true);
    expect(res.location.status).toBe('PASS');
  });

  it('3. Correct photo, wrong description -> DESCRIPTION_REVIEW / REJECT', async () => {
    jest.spyOn(geminiClientModule, 'generateGeminiContent').mockResolvedValue({
      text: JSON.stringify(
        makeRawAnalysis({
          descriptionValid: false,
          descriptionIrrelevant: true,
          descriptionReason: 'Description discusses unrelated personal movie review, not a road pothole.',
        })
      ),
      model: 'gemini-3.5-flash',
      retryCount: 0,
    });

    const orchestrator = new AIProviderOrchestrator();
    const res = await orchestrator.validateComplaint(
      {
        ...baseInput,
        description: 'Watched a great comedy film yesterday evening at the theater.',
      },
      { wardsOverride: wards }
    );

    expect(res.overallDecision).toBe('DESCRIPTION_REVIEW');
    expect(res.overallStatus).toBe('REJECT');
    expect(res.description.status).toBe('FAIL');
    expect(res.image.status).toBe('PASS');
  });

  it('4. Correct photo, wrong category -> CATEGORY_MISMATCH (never silently changes selected category)', async () => {
    jest.spyOn(geminiClientModule, 'generateGeminiContent').mockResolvedValue({
      text: JSON.stringify(
        makeRawAnalysis({
          imageCategory: 'streetlight',
          imageVisibleIssue: 'Damaged streetlight pole',
          descriptionCategory: 'streetlight',
          titlePredictedCategory: 'streetlight',
          categoryMatchesSelected: false,
          categoryReason: 'Evidence shows a damaged streetlight, not Education.',
          recommendedCategory: 'streetlight',
          recommendedDepartment: 'electrical',
        })
      ),
      model: 'gemini-3.5-flash',
      retryCount: 0,
    });

    const orchestrator = new AIProviderOrchestrator();
    const res = await orchestrator.validateComplaint(
      {
        ...baseInput,
        category: 'education',
        mainCategoryLabel: 'Education',
        title: 'Broken streetlight near junction',
        description: 'The streetlight pole is damaged and completely dark at night.',
      },
      { wardsOverride: wards }
    );

    expect(res.overallDecision).toBe('CATEGORY_MISMATCH');
    expect(res.categoryMatchAssessment.selectedCategory).toBe('education');
    expect(res.categoryMatchAssessment.status).toBe('FAIL');
    expect(res.recommended_category).toBe('streetlight');
  });

  it('5. Correct photo, wrong/misleading title -> TITLE_MISMATCH (correct description does NOT hide wrong title)', async () => {
    jest.spyOn(geminiClientModule, 'generateGeminiContent').mockResolvedValue({
      text: JSON.stringify(
        makeRawAnalysis({
          titleValid: false,
          titleDescribesProblem: false,
          titleMatchesDescription: false,
          titleMatchesPhoto: false,
          titlePredictedCategory: 'garbage',
          titleMisleadingOrVague: true,
          titleReason: 'Title claims garbage overflow, while description and photo depict a road pothole.',
        })
      ),
      model: 'gemini-3.5-flash',
      retryCount: 0,
    });

    const orchestrator = new AIProviderOrchestrator();
    const res = await orchestrator.validateComplaint(
      {
        ...baseInput,
        title: 'Overflowing garbage dumpsters everywhere',
      },
      { wardsOverride: wards }
    );

    expect(res.overallDecision).toBe('TITLE_MISMATCH');
    expect(res.title.status).toBe('FAIL');
    expect(res.image.status).toBe('PASS');
    expect(res.description.status).toBe('PASS');
  });

  it('6. Correct information, wrong GPS -> LOCATION_REVIEW (deterministic GIS rejects out-of-bounds/missing GPS)', async () => {
    jest.spyOn(geminiClientModule, 'generateGeminiContent').mockResolvedValue({
      text: JSON.stringify(makeRawAnalysis()),
      model: 'gemini-3.5-flash',
      retryCount: 0,
    });

    const orchestrator = new AIProviderOrchestrator();
    const res = await orchestrator.validateComplaint(
      {
        ...baseInput,
        latitude: 0,
        longitude: 0,
      },
      { wardsOverride: wards }
    );

    expect(res.overallDecision).toBe('LOCATION_REVIEW');
    expect(res.location.source).toBe('GIS');
    expect(res.location.gpsValid).toBe(false);
    expect(res.location.status).toBe('FAIL');
  });

  it('7. Correct information, wrong ward -> LOCATION_REVIEW (point outside polygon or wrong wardId)', async () => {
    const gisOutside = await validateLocationGIS({
      latitude: 23.95,
      longitude: 73.55,
      accuracy: 10,
      wardsOverride: wards as any,
    });
    expect(gisOutside.status).toBe('FAIL');
    expect(gisOutside.pointInPolygon).toBe(false);

    jest.spyOn(geminiClientModule, 'generateGeminiContent').mockResolvedValue({
      text: JSON.stringify(makeRawAnalysis()),
      model: 'gemini-3.5-flash',
      retryCount: 0,
    });

    const orchestrator = new AIProviderOrchestrator();
    const res = await orchestrator.validateComplaint(
      {
        ...baseInput,
        wardId: 'ward-5-id', // Coordinates are in Ward 4, but wardId claims Ward 5
      },
      { wardsOverride: wards }
    );

    expect(res.overallDecision).toBe('LOCATION_REVIEW');
    expect(res.location.wardMatched).toBe(false);
    expect(res.location.status).toBe('FAIL');
  });

  it('8. AI-generated-looking image -> IMAGE_AUTHENTICITY_REVIEW with honest limitations', async () => {
    jest.spyOn(geminiClientModule, 'generateGeminiContent').mockResolvedValue({
      text: JSON.stringify(
        makeRawAnalysis({
          authenticityAssessment: 'suspicious',
          authenticityIndicators: ['Over-smoothed asphalt texture', 'Inconsistent shadow angles'],
          inconsistentLightingOrShadows: true,
          unnaturalTexturesOrBoundaries: true,
          syntheticOrEditedSuspected: true,
        })
      ),
      model: 'gemini-3.5-flash',
      retryCount: 0,
    });

    const orchestrator = new AIProviderOrchestrator();
    const res = await orchestrator.validateComplaint(baseInput, { wardsOverride: wards });

    expect(res.overallDecision).toBe('IMAGE_AUTHENTICITY_REVIEW');
    expect(res.authenticity.authenticityAssessment).toBe('suspicious');
    expect(res.authenticity.provenanceVerified).toBe(false);
    expect(res.authenticity.limitations.length).toBeGreaterThan(0);
    expect(res.questions[0]?.question).toContain('original photograph');
  });

  it('9. Edited or manipulated image indicators (Photoshop/Midjourney EXIF tag) -> IMAGE_AUTHENTICITY_REVIEW', async () => {
    jest.spyOn(geminiClientModule, 'generateGeminiContent').mockResolvedValue({
      text: JSON.stringify(makeRawAnalysis()),
      model: 'gemini-3.5-flash',
      retryCount: 0,
    });

    const editedBuf = makeJpegBuffer(9, 'Adobe Photoshop 2025 Editing Software');
    const orchestrator = new AIProviderOrchestrator();
    const res = await orchestrator.validateComplaint(
      {
        ...baseInput,
        photos: [{ buffer: editedBuf, mimeType: 'image/jpeg' }],
      },
      { wardsOverride: wards }
    );

    expect(res.authenticity.hasEditingSoftware).toBe(true);
    expect(res.authenticity.authenticityAssessment).toBe('suspicious');
    expect(res.overallDecision).toBe('IMAGE_AUTHENTICITY_REVIEW');
  });

  it('10. Original photograph with missing EXIF -> NOT flagged fake; remains VERIFIED when visual evidence passes', async () => {
    jest.spyOn(geminiClientModule, 'generateGeminiContent').mockResolvedValue({
      text: JSON.stringify(makeRawAnalysis({ authenticityAssessment: 'likely_original' })),
      model: 'gemini-3.5-flash',
      retryCount: 0,
    });

    const strippedBuf = makeJpegBuffer(10); // Zero EXIF metadata
    const meta = inspectImageMetadata(strippedBuf, 'image/jpeg');
    expect(meta.metadataAvailability).toBe('unavailable');

    const orchestrator = new AIProviderOrchestrator();
    const res = await orchestrator.validateComplaint(
      {
        ...baseInput,
        photos: [{ buffer: strippedBuf, mimeType: 'image/jpeg' }],
      },
      { wardsOverride: wards }
    );

    expect(res.authenticity.metadataAvailability).toBe('unavailable');
    expect(res.authenticity.authenticityAssessment).toBe('likely_original');
    expect(res.overallDecision).toBe('VERIFIED');
  });

  it('11. Blurry photo -> IMAGE_REVIEW requesting clearer photograph', async () => {
    jest.spyOn(geminiClientModule, 'generateGeminiContent').mockResolvedValue({
      text: JSON.stringify(
        makeRawAnalysis({
          imageClarity: 'BLURRY',
          imageQuality: 'POOR',
          imageConfidence: 0.45,
          imageReason: 'Severe motion blur makes defect boundaries unreadable.',
        })
      ),
      model: 'gemini-3.5-flash',
      retryCount: 0,
    });

    const orchestrator = new AIProviderOrchestrator();
    const res = await orchestrator.validateComplaint(baseInput, { wardsOverride: wards });

    expect(res.overallDecision).toBe('IMAGE_REVIEW');
    expect(res.image.clarity).toBe('BLURRY');
    expect(res.questions[0]?.question).toContain('clearer photograph');
  });

  it('12. Multiple issues in one photo -> captures multipleIssuesDetected and detectedIssues cleanly', async () => {
    jest.spyOn(geminiClientModule, 'generateGeminiContent').mockResolvedValue({
      text: JSON.stringify(
        makeRawAnalysis({
          imageMultipleIssues: true,
          imageDetectedIssues: ['Road pothole', 'Overflowing roadside garbage'],
          imageVisibleIssue: 'Road pothole alongside roadside garbage pile',
        })
      ),
      model: 'gemini-3.5-flash',
      retryCount: 0,
    });

    const orchestrator = new AIProviderOrchestrator();
    const res = await orchestrator.validateComplaint(baseInput, { wardsOverride: wards });

    expect(res.image.multipleIssuesDetected).toBe(true);
    expect(res.image.detectedIssues).toEqual(['Road pothole', 'Overflowing roadside garbage']);
    expect(res.overallDecision).toBe('VERIFIED');
  });

  it('13. Gujarati description -> preserves original Gujarati text and verifies', async () => {
    const gujaratiDesc = 'મણિનગર મુખ્ય રસ્તા પર મોટો ખાડો પડ્યો છે જેનાથી વાહનોને અકસ્માતનો ભય છે.';
    jest.spyOn(geminiClientModule, 'generateGeminiContent').mockResolvedValue({
      text: JSON.stringify(
        makeRawAnalysis({
          descriptionLanguage: 'gu',
          descriptionActualIssue: 'Large pothole on Maninagar main road',
        })
      ),
      model: 'gemini-3.5-flash',
      retryCount: 0,
    });

    const orchestrator = new AIProviderOrchestrator();
    const res = await orchestrator.validateComplaint(
      {
        ...baseInput,
        title: 'રસ્તા પર મોટો ખાડો',
        description: gujaratiDesc,
      },
      { wardsOverride: wards }
    );

    expect(res.description.language).toBe('gu');
    expect(res.description.originalDescription).toBe(gujaratiDesc);
    expect(res.overallDecision).toBe('VERIFIED');
  });

  it('14. Hindi description -> preserves original Hindi text and verifies', async () => {
    const hindiDesc = 'मणिनगर मुख्य सड़क पर बहुत बड़ा गड्ढा है जिससे दोपहिया वाहन फिसल रहे हैं।';
    jest.spyOn(geminiClientModule, 'generateGeminiContent').mockResolvedValue({
      text: JSON.stringify(
        makeRawAnalysis({
          descriptionLanguage: 'hi',
          descriptionActualIssue: 'Large road pothole causing two-wheeler slips',
        })
      ),
      model: 'gemini-3.5-flash',
      retryCount: 0,
    });

    const orchestrator = new AIProviderOrchestrator();
    const res = await orchestrator.validateComplaint(
      {
        ...baseInput,
        title: 'सड़क पर गहरा गड्ढा',
        description: hindiDesc,
      },
      { wardsOverride: wards }
    );

    expect(res.description.language).toBe('hi');
    expect(res.description.originalDescription).toBe(hindiDesc);
    expect(res.overallDecision).toBe('VERIFIED');
  });

  it('15. English description -> verifies cleanly with original description preserved', async () => {
    jest.spyOn(geminiClientModule, 'generateGeminiContent').mockResolvedValue({
      text: JSON.stringify(makeRawAnalysis({ descriptionLanguage: 'en' })),
      model: 'gemini-3.5-flash',
      retryCount: 0,
    });

    const orchestrator = new AIProviderOrchestrator();
    const res = await orchestrator.validateComplaint(baseInput, { wardsOverride: wards });

    expect(res.description.language).toBe('en');
    expect(res.description.originalDescription).toBe(baseInput.description);
    expect(res.overallDecision).toBe('VERIFIED');
  });

  it('16. Gemini timeout -> automatically retries with Groq using original evidence', async () => {
    jest
      .spyOn(geminiClientModule, 'generateGeminiContent')
      .mockRejectedValue(new geminiClientModule.GeminiAIError('Gemini AI request timed out after 5000ms', 504, true));
    const groqSpy = jest
      .spyOn(groqClientModule, 'createGroqChatCompletion')
      .mockResolvedValue(JSON.stringify(makeRawAnalysis()));

    const orchestrator = new AIProviderOrchestrator();
    const res = await orchestrator.validateComplaint(baseInput, { wardsOverride: wards });

    expect(groqSpy).toHaveBeenCalledTimes(1);
    expect(res.provider).toBe('groq');
    expect(res.model).toBe('qwen/qwen3.8-27b');
    expect(res.providerMetadata.fallbackUsed).toBe(true);
    expect(res.providerMetadata.errors[0]?.status).toBe(504);
    expect(res.overallDecision).toBe('VERIFIED');
  });

  it('17. Gemini 429 response -> automatically fails over to Groq', async () => {
    jest
      .spyOn(geminiClientModule, 'generateGeminiContent')
      .mockRejectedValue(new geminiClientModule.GeminiAIError('Rate limit exceeded', 429, true));
    jest
      .spyOn(groqClientModule, 'createGroqChatCompletion')
      .mockResolvedValue(JSON.stringify(makeRawAnalysis()));

    const orchestrator = new AIProviderOrchestrator();
    const res = await orchestrator.validateComplaint(baseInput, { wardsOverride: wards });

    expect(res.provider).toBe('groq');
    expect(res.providerMetadata.fallbackUsed).toBe(true);
    expect(res.providerMetadata.errors[0]?.status).toBe(429);
  });

  it('18. Gemini malformed response -> automatically fails over to Groq', async () => {
    jest
      .spyOn(geminiClientModule, 'generateGeminiContent')
      .mockResolvedValue({ text: 'NOT VALID JSON {{{', model: 'gemini-3.5-flash', retryCount: 1 });
    jest
      .spyOn(groqClientModule, 'createGroqChatCompletion')
      .mockResolvedValue(JSON.stringify(makeRawAnalysis()));

    const orchestrator = new AIProviderOrchestrator();
    const res = await orchestrator.validateComplaint(baseInput, { wardsOverride: wards });

    expect(res.provider).toBe('groq');
    expect(res.providerMetadata.fallbackUsed).toBe(true);
    expect(res.overallDecision).toBe('VERIFIED');
  });

  it('19. Automatic Groq fallback receives original image + description + category, and NEVER runs when Gemini gives valid negative', async () => {
    jest.spyOn(geminiClientModule, 'generateGeminiContent').mockResolvedValue({
      text: JSON.stringify(
        makeRawAnalysis({
          imageRelevant: false,
          imageUnrelated: true,
          imageSupportsDescription: false,
          imageContradictsDescription: true,
          imageReason: 'Photo does not show a pothole.',
        })
      ),
      model: 'gemini-3.5-flash',
      retryCount: 0,
    });
    const groqSpy = jest.spyOn(groqClientModule, 'createGroqChatCompletion');

    const orchestrator = new AIProviderOrchestrator();
    const res = await orchestrator.validateComplaint(baseInput, { wardsOverride: wards });

    expect(groqSpy).not.toHaveBeenCalled();
    expect(res.provider).toBe('gemini');
    expect(res.overallDecision).toBe('IMAGE_REVIEW');
  });

  it('20. Both providers unavailable -> returns AI_UNAVAILABLE / MANUAL_REVIEW (never silently approves)', async () => {
    jest
      .spyOn(geminiClientModule, 'generateGeminiContent')
      .mockRejectedValue(new geminiClientModule.GeminiAIError('Gemini 503', 503, true));
    jest
      .spyOn(groqClientModule, 'createGroqChatCompletion')
      .mockRejectedValue(new groqClientModule.GroqAIError('Groq 503', 503, true));

    const orchestrator = new AIProviderOrchestrator();
    const res = await orchestrator.validateComplaint(baseInput, { wardsOverride: wards, throwOnUnavailable: false });

    expect(res.overallDecision).toBe('AI_UNAVAILABLE');
    expect(res.recommendedAction).toBe('MANUAL_REVIEW');
    expect(res.evidenceValidation.allowSubmission).toBe(false);
    expect(res.providerMetadata.errors.length).toBe(2);

    await expect(
      orchestrator.validateComplaint(baseInput, { wardsOverride: wards, throwOnUnavailable: true })
    ).rejects.toThrow(AIUnavailableError);
  });

  it('21. Gemini and Groq disagree -> records actual executing provider cleanly without fabricating consensus or switching after valid Gemini result', async () => {
    // When Gemini succeeds with a negative mismatch, Groq is NOT invoked for a second favourable opinion.
    // When Gemini fails and Groq executes, Groq's independent decision governs.
    jest
      .spyOn(geminiClientModule, 'generateGeminiContent')
      .mockRejectedValueOnce(new geminiClientModule.GeminiAIError('Network error', 502, true));
    jest.spyOn(groqClientModule, 'createGroqChatCompletion').mockResolvedValueOnce(
      JSON.stringify(
        makeRawAnalysis({
          categoryMatchesSelected: false,
          categoryReason: 'Groq independently identified garbage rather than pothole.',
          imageCategory: 'garbage',
          descriptionCategory: 'garbage',
        })
      )
    );

    const orchestrator = new AIProviderOrchestrator();
    const res = await orchestrator.validateComplaint(baseInput, { wardsOverride: wards });

    expect(res.provider).toBe('groq');
    expect(res.overallDecision).toBe('CATEGORY_MISMATCH');
    expect(res.providerMetadata.fallbackUsed).toBe(true);
  });

  it('22. All factors correct -> zero unnecessary questions', async () => {
    const res = await runCentralCrossValidation({
      input: baseInput,
      rawAi: makeRawAnalysis(),
      imageMetadata: inspectImageMetadata(baseInput.photos[0].buffer, 'image/jpeg'),
      wardsOverride: wards,
      providerMetadata: {
        provider: 'gemini',
        model: 'gemini-3.5-flash',
        primaryProvider: 'gemini',
        fallbackUsed: false,
        errors: [],
        retryCount: 0,
        timestamp: new Date().toISOString(),
      },
    });

    expect(res.overallDecision).toBe('VERIFIED');
    expect(res.questionNecessary).toBe(false);
    expect(res.questions).toEqual([]);
    expect(res.requires_clarification).toBe(false);
  });

  it('23. Only image wrong -> asks ONLY image-related question', async () => {
    const res = await runCentralCrossValidation({
      input: baseInput,
      rawAi: makeRawAnalysis({
        imageRelevant: false,
        imageUnrelated: true,
        imageSupportsDescription: false,
        imageContradictsDescription: true,
        imageReason: 'Photo shows a clean park bench instead of a pothole.',
      }),
      imageMetadata: inspectImageMetadata(baseInput.photos[0].buffer, 'image/jpeg'),
      wardsOverride: wards,
      providerMetadata: {
        provider: 'gemini',
        model: 'gemini-3.5-flash',
        primaryProvider: 'gemini',
        fallbackUsed: false,
        errors: [],
        retryCount: 0,
        timestamp: new Date().toISOString(),
      },
    });

    expect(res.overallDecision).toBe('IMAGE_REVIEW');
    expect(res.questions).toHaveLength(1);
    expect(res.questions[0]?.factor).toBe('image');
    expect(res.questions[0]?.question).toContain('photograph');
  });

  it('24. Only description wrong -> asks ONLY description-related question', async () => {
    const res = await runCentralCrossValidation({
      input: baseInput,
      rawAi: makeRawAnalysis({
        descriptionValid: false,
        descriptionIrrelevant: true,
        descriptionReason: 'Description does not specify what is damaged.',
      }),
      imageMetadata: inspectImageMetadata(baseInput.photos[0].buffer, 'image/jpeg'),
      wardsOverride: wards,
      providerMetadata: {
        provider: 'gemini',
        model: 'gemini-3.5-flash',
        primaryProvider: 'gemini',
        fallbackUsed: false,
        errors: [],
        retryCount: 0,
        timestamp: new Date().toISOString(),
      },
    });

    expect(res.overallDecision).toBe('DESCRIPTION_REVIEW');
    expect(res.questions).toHaveLength(1);
    expect(res.questions[0]?.factor).toBe('description');
  });

  it('25. Multiple factors wrong -> asks targeted questions ONLY for failed factors and preserves audit history', async () => {
    const res = await runCentralCrossValidation({
      input: {
        ...baseInput,
        latitude: 0,
        longitude: 0,
      },
      rawAi: makeRawAnalysis({
        imageRelevant: false,
        imageUnrelated: true,
        imageSupportsDescription: false,
        categoryMatchesSelected: false,
        imageCategory: 'streetlight',
      }),
      imageMetadata: inspectImageMetadata(baseInput.photos[0].buffer, 'image/jpeg'),
      wardsOverride: wards,
      providerMetadata: {
        provider: 'gemini',
        model: 'gemini-3.5-flash',
        primaryProvider: 'gemini',
        fallbackUsed: false,
        errors: [],
        retryCount: 0,
        timestamp: new Date().toISOString(),
      },
    });

    expect(res.overallDecision).toBe('NEEDS_CORRECTION');
    const questionFactors = res.questions.map((q) => q.factor);
    expect(questionFactors).toContain('image');
    expect(questionFactors).toContain('category');
    expect(questionFactors).toContain('location');
    expect(questionFactors).not.toContain('description');
    expect(questionFactors).not.toContain('title');
    expect(res.auditHistory.length).toBe(1);
  });

  it('26. Resolution photo still shows damage -> likely_not_resolved with rework_required', async () => {
    jest.spyOn(geminiClientModule, 'generateGeminiContent').mockResolvedValue({
      text: JSON.stringify({
        status: 'likely_not_resolved',
        confidence: 0.92,
        reasoning: 'Deep pothole crater is still open and unfilled in the completion photo.',
        detectedChanges: [],
        remainingProblems: ['Open asphalt pothole remains unrepaired'],
        supportingEvidence: ['Visible pothole edges match original defect'],
        recommendedAction: 'rework_required',
        recommendation: 'rework_required',
      }),
      model: 'gemini-3.5-flash',
      retryCount: 0,
    });

    const orchestrator = new AIProviderOrchestrator();
    const res = await orchestrator.verifyResolution({
      initialPhotoBuffer: makeJpegBuffer(1),
      resolutionPhotoBuffer: makeJpegBuffer(2),
      category: 'pothole',
      description: 'Deep pothole on main road',
      officerRemarks: 'Claimed repaired',
    });

    expect(res.status).toBe('likely_not_resolved');
    expect(res.remainingProblems.length).toBeGreaterThan(0);
    expect(res.recommendedAction).toBe('rework_required');
  });

  it('27. Resolution photo demonstrates repair -> likely_resolved advisory pending citizen confirmation', async () => {
    jest.spyOn(geminiClientModule, 'generateGeminiContent').mockResolvedValue({
      text: JSON.stringify({
        status: 'likely_resolved',
        confidence: 0.93,
        reasoning: 'Pothole has been filled and compacted with fresh asphalt.',
        detectedChanges: ['Road surface leveled with hot-mix asphalt patch'],
        remainingProblems: [],
        supportingEvidence: ['Continuous paved surface at original defect site'],
        recommendedAction: 'citizen_verification',
        recommendation: 'citizen_verification',
      }),
      model: 'gemini-3.5-flash',
      retryCount: 0,
    });

    const orchestrator = new AIProviderOrchestrator();
    const res = await orchestrator.verifyResolution({
      initialPhotoBuffer: makeJpegBuffer(1),
      resolutionPhotoBuffer: makeJpegBuffer(3),
      category: 'pothole',
      description: 'Deep pothole on main road',
      officerRemarks: 'Filled and compacted with hot-mix asphalt',
    });

    expect(res.status).toBe('likely_resolved');
    expect(res.detectedChanges.length).toBeGreaterThan(0);
    expect(res.recommendedAction).toBe('citizen_verification');
  });

  it('28. Citizen rejects AI resolution recommendation -> complaint reopens even if AI recommended likely_resolved', async () => {
    const fakeComplaintId = '507f1f77bcf86cd799439011';
    const fakeUserId = '507f1f77bcf86cd799439022';

    jest.spyOn(Complaint, 'findById').mockReturnValue({
      select: jest.fn().mockResolvedValue({ priorityScore: 60 }),
    } as any);

    const transitionSpy = jest.spyOn(lifecycleService, 'transitionComplaintStatus').mockResolvedValue({
      complaint: {
        _id: fakeComplaintId,
        complaintNumber: 'CC-2026-000999',
        status: 'reopened',
        reportedBy: fakeUserId,
        assignedOfficerId: undefined,
      } as any,
      fromStatus: 'resolution_submitted',
      toStatus: 'reopened',
      historyEntry: {} as any,
    });

    jest.spyOn(CitizenVerification, 'findOne').mockResolvedValue(null as any);
    jest.spyOn(CitizenVerification, 'create').mockResolvedValue({} as any);
    jest.spyOn(AuditLog, 'create').mockResolvedValue({} as any);

    const req: any = {
      params: { id: fakeComplaintId },
      body: { isVerified: false, feedback: 'Patch already broke open, pothole still exists' },
      headers: { 'user-agent': 'jest-test' },
      ip: '127.0.0.1',
      user: { _id: fakeUserId, role: 'citizen', name: 'Test Citizen' },
    };
    const jsonMock = jest.fn();
    const res: any = { status: jest.fn().mockReturnValue({ json: jsonMock }), json: jsonMock };

    await verifyResolution(req, res);

    expect(transitionSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        complaintId: fakeComplaintId,
        toStatus: 'reopened',
      })
    );
    expect(jsonMock).toHaveBeenCalledWith(
      expect.objectContaining({
        success: true,
        data: expect.objectContaining({
          isVerified: false,
          complaint: expect.objectContaining({ status: 'reopened' }),
        }),
      })
    );
  });

  it('29. Voice-to-text preserves original Gujarati/Hindi/English transcript and falls back from Whisper to Gemini', async () => {
    const gujaratiVoice = 'અમારી શેરીમાં ગટરનું પાણી ઉભરાય છે.';
    jest
      .spyOn(groqClientModule, 'createGroqAudioTranscription')
      .mockRejectedValue(new groqClientModule.GroqAIError('Whisper timeout', 504, true));
    jest.spyOn(geminiClientModule, 'generateGeminiContent').mockResolvedValue({
      text: JSON.stringify({
        transcript: gujaratiVoice,
        detectedLanguage: 'gu',
        englishOrTargetTranslation: 'Sewage water is overflowing in our street.',
      }),
      model: 'gemini-3.5-flash',
      retryCount: 0,
    });

    const orchestrator = new AIProviderOrchestrator();
    const voiceRes = await orchestrator.transcribeAudio(Buffer.from('audio-bytes'), 'audio/webm', 'en');

    expect(voiceRes.provider).toBe('gemini');
    expect(voiceRes.fallbackUsed).toBe(true);
    expect(voiceRes.originalTranscript).toBe(gujaratiVoice);
    expect(voiceRes.transcript).toBe(gujaratiVoice);
    expect(voiceRes.detectedLanguage).toBe('gu');
    expect(voiceRes.translatedText).toContain('Sewage');
  });

  it('30. CRITICAL severity without supporting hazard evidence is downgraded to HIGH', async () => {
    const res = await runCentralCrossValidation({
      input: baseInput,
      rawAi: makeRawAnalysis({
        suggestedPriority: 'CRITICAL',
        severityScore: 10,
        safetyHazard: false,
        hazards: [],
        severitySupportingEvidence: [],
      }),
      imageMetadata: inspectImageMetadata(baseInput.photos[0].buffer, 'image/jpeg'),
      wardsOverride: wards,
      providerMetadata: {
        provider: 'gemini',
        model: 'gemini-3.5-flash',
        primaryProvider: 'gemini',
        fallbackUsed: false,
        errors: [],
        retryCount: 0,
        timestamp: new Date().toISOString(),
      },
    });

    expect(res.severityAssessment.downgradedFromCritical).toBe(true);
    expect(res.severityAssessment.level).toBe('HIGH');
    expect(res.suggestedPriority).toBe('HIGH');
  });

  it('31. Clarification engine does not repeat identical questions across rounds and preserves audit history', async () => {
    const first = await runCentralCrossValidation({
      input: baseInput,
      rawAi: makeRawAnalysis({
        imageRelevant: false,
        imageUnrelated: true,
        imageSupportsDescription: false,
      }),
      imageMetadata: inspectImageMetadata(baseInput.photos[0].buffer, 'image/jpeg'),
      wardsOverride: wards,
      providerMetadata: {
        provider: 'gemini',
        model: 'gemini-3.5-flash',
        primaryProvider: 'gemini',
        fallbackUsed: false,
        errors: [],
        retryCount: 0,
        timestamp: new Date().toISOString(),
      },
    });

    const firstQuestion = first.questions[0]!.question;

    const second = await runCentralCrossValidation({
      input: {
        ...baseInput,
        clarificationAttempt: 1,
        previousQuestions: [firstQuestion],
        previousAuditHistory: first.auditHistory,
      },
      rawAi: makeRawAnalysis({
        imageRelevant: false,
        imageUnrelated: true,
        imageSupportsDescription: false,
      }),
      imageMetadata: inspectImageMetadata(baseInput.photos[0].buffer, 'image/jpeg'),
      wardsOverride: wards,
      providerMetadata: {
        provider: 'gemini',
        model: 'gemini-3.5-flash',
        primaryProvider: 'gemini',
        fallbackUsed: false,
        errors: [],
        retryCount: 0,
        timestamp: new Date().toISOString(),
      },
    });

    expect(second.auditHistory.length).toBe(2);
    expect(second.questions[0]?.question).not.toBe(firstQuestion);
  });

  it('32. Resolution verification when both Gemini and Groq fail returns uncertain (never likely_resolved)', async () => {
    jest
      .spyOn(geminiClientModule, 'generateGeminiContent')
      .mockRejectedValue(new geminiClientModule.GeminiAIError('Gemini down', 503, true));
    jest
      .spyOn(groqClientModule, 'createGroqChatCompletion')
      .mockRejectedValue(new groqClientModule.GroqAIError('Groq down', 503, true));

    const orchestrator = new AIProviderOrchestrator();
    const res = await orchestrator.verifyResolution({
      initialPhotoBuffer: makeJpegBuffer(1),
      resolutionPhotoBuffer: makeJpegBuffer(2),
      category: 'pothole',
      description: 'Deep pothole',
      officerRemarks: 'Repaired',
    });

    expect(res.status).toBe('uncertain');
    expect(res.aiUnavailable).toBe(true);
    expect(res.recommendation).toBe('admin_inspection');
    expect(res.recommendedAction).toBe('human_review');
  });

  it('33. Environment & provider initialization checks handle missing keys safely and validate primary/fallback config', () => {
    const validCheck = validateAIConfiguration();
    expect(validCheck.valid).toBe(true);
    expect(validCheck.primaryProvider).toBe('gemini');
    expect(validCheck.fallbackEnabled).toBe(true);
    expect(validCheck.geminiConfigured).toBe(true);
    expect(validCheck.groqConfigured).toBe(true);

    env.GEMINI_API_KEY = '';
    process.env.GEMINI_API_KEY = '';
    expect(() => new GeminiProvider()).toThrow(/GEMINI_API_KEY/i);
    const missingGeminiCheck = validateAIConfiguration();
    expect(missingGeminiCheck.valid).toBe(false);
    expect(missingGeminiCheck.warnings.some((w) => w.includes('GEMINI_API_KEY'))).toBe(true);

    env.GROQ_API_KEY = '';
    process.env.GROQ_API_KEY = '';
    expect(() => new GroqProvider()).toThrow(/GROQ_API_KEY/i);
    const bothMissingCheck = validateAIConfiguration();
    expect(bothMissingCheck.valid).toBe(false);
    expect(bothMissingCheck.groqConfigured).toBe(false);
  });
});
