import { env } from '../config/env';
import { checkIsGibberish, fallbackClassify } from './fallbackClassifier';
import {
  createGroqChatCompletion,
  parseStructuredJson,
} from './groqClient';
import {
  buildIndependentEvidencePrompt,
  MULTIMODAL_SYSTEM_INSTRUCTION,
} from './multimodalPrompts';
import { normalizeProviderRawAnalysis } from './rawAnalysisNormalizer';
import { runCentralCrossValidation } from './crossValidationEngine';
import { inspectImageMetadata } from './imageAuthenticity';
import { AIAnalysisInput, AIAnalysisResult, RawMultimodalAnalysis } from './types';

/**
 * Invokes Groq (vision model when images are attached, text model otherwise)
 * on the original evidence and returns normalized RawMultimodalAnalysis.
 */
export async function analyzeRawWithGroq(input: AIAnalysisInput): Promise<{
  raw: RawMultimodalAnalysis;
  model: string;
}> {
  const promptText = buildIndependentEvidencePrompt(input);
  const systemMessage = {
    role: 'system' as const,
    content: MULTIMODAL_SYSTEM_INSTRUCTION,
  };

  const validPhotos = (input.photos || []).filter((p) => p.buffer && p.buffer.length > 0).slice(0, 3);
  const hasPhotos = validPhotos.length > 0;

  if (input.strictThreeWay && !hasPhotos) {
    throw new Error('Photographic evidence is required for strict three-way Groq Vision validation.');
  }

  let rawResponse: string;
  let usedModel: string;

  if (hasPhotos) {
    const visionModel = (process.env.GROQ_VISION_MODEL || env.GROQ_VISION_MODEL).trim();
    const contentParts: Array<any> = [{ type: 'text', text: promptText }];
    for (const photo of validPhotos) {
      contentParts.push({
        type: 'image_url',
        image_url: {
          url: `data:${photo.mimeType || 'image/jpeg'};base64,${photo.buffer!.toString('base64')}`,
        },
      });
    }

    rawResponse = await createGroqChatCompletion({
      model: visionModel,
      messages: [systemMessage, { role: 'user', content: contentParts }],
      temperature: 0.1,
      maxTokens: 1600,
      jsonMode: true,
    });
    usedModel = visionModel;
  } else {
    const textModel = (process.env.GROQ_MODEL || env.GROQ_MODEL || 'openai/gpt-oss-20b').trim();
    rawResponse = await createGroqChatCompletion({
      model: textModel,
      messages: [systemMessage, { role: 'user', content: promptText }],
      temperature: 0.1,
      maxTokens: 1600,
      jsonMode: true,
    });
    usedModel = textModel;
  }

  const parsedJson = parseStructuredJson(rawResponse);
  const raw = normalizeProviderRawAnalysis(parsedJson, input, 'Groq');
  return { raw, model: usedModel };
}

/**
 * Classifies and validates a citizen complaint using Groq + Central Cross-Validation Engine.
 */
export async function classifyComplaintWithGroq(input: AIAnalysisInput): Promise<AIAnalysisResult> {
  const trimmedDesc = (input.description || '').trim();
  const wordCount = trimmedDesc.split(/\s+/).filter(Boolean).length;
  const gibberishCheck = checkIsGibberish(trimmedDesc);

  // Pre-guard: Reject empty, gibberish, or severely insufficient descriptions before calling external API
  if (gibberishCheck.isGibberish || (input.strictThreeWay && (trimmedDesc.length < 8 || wordCount < 2))) {
    const reason =
      gibberishCheck.reason ||
      'Please provide a clear description (at least 8 characters and 2 words) explaining the civic issue.';
    const res = fallbackClassify(trimmedDesc, input.category, input.problemImpact, input.problemSince, input);
    return {
      ...res,
      provider: 'none',
      model: 'input-pre-guard',
      providerMetadata: {
        provider: 'none',
        model: 'input-pre-guard',
        primaryProvider: 'groq',
        fallbackUsed: false,
        errors: [],
        retryCount: 0,
        timestamp: new Date().toISOString(),
      },
      image: {
        status: 'FAIL',
        category: res.category,
        subcategory: res.subcategory,
        visibleIssue: 'Unverified',
        visibleDamage: null,
        civicRelevance: false,
        clarity: 'ACCEPTABLE',
        quality: 'POOR',
        isUnrelated: false,
        isDuplicate: false,
        multipleIssuesDetected: false,
        detectedIssues: [],
        supportsDescription: false,
        contradictsDescription: false,
        confidence: 0,
        evidence: [],
        reason: 'Description is invalid or insufficient to verify against photographic evidence.',
      },
      description: {
        status: 'FAIL',
        originalDescription: trimmedDesc,
        language: 'unknown',
        actualIssue: 'Invalid / insufficient description',
        category: 'other',
        subcategory: 'General',
        severity: 'LOW',
        locationReferences: [],
        contradictions: [],
        isIrrelevant: true,
        isGibberishOrSpam: gibberishCheck.isGibberish,
        missingInformation: ['Clear explanation of the damage and location'],
        confidence: 0.95,
        evidence: [],
        reason,
        suggestion: 'Describe what is damaged and where it is located.',
      },
      title: {
        status: 'PASS',
        providedTitle: input.title || '',
        wasProvided: Boolean(input.title),
        describesProblem: !input.title,
        matchesDescription: true,
        matchesPhoto: true,
        predictedCategory: 'other',
        isMisleadingOrVague: false,
        confidence: 0.5,
        reason: 'Pending valid description.',
      },
      categoryMatchAssessment: {
        status: 'FAIL',
        selectedCategory: input.category || 'other',
        imagePredictedCategory: 'other',
        descriptionPredictedCategory: 'other',
        mismatches: ['Description is invalid or insufficient to verify selected category.'],
        confidence: 0,
        reason,
      },
      location: {
        status: input.latitude !== undefined && input.longitude !== undefined ? 'PASS' : 'FAIL',
        source: 'GIS',
        latitude: input.latitude,
        longitude: input.longitude,
        gpsValid: input.latitude !== undefined && input.longitude !== undefined,
        accuracyAcceptable: true,
        pointInPolygon: true,
        wardMatched: true,
        boundaryAmbiguous: false,
        textualLocationReferences: [],
        locationContradiction: false,
        reason: 'Location evaluated.',
      },
      authenticity: {
        status: 'INCONCLUSIVE',
        authenticityAssessment: 'inconclusive',
        indicators: [],
        metadataAvailability: 'unavailable',
        confidence: 0.5,
        limitations: ['Authenticity check skipped due to invalid description pre-guard.'],
        provenanceVerified: false,
        hasEditingSoftware: false,
      },
      severityAssessment: {
        level: 'LOW',
        score: 2,
        supportingEvidence: [],
        safetyHazard: false,
        publicSafetyImplication: 'Pending valid report details.',
        consistent: true,
      },
      overallDecision: 'DESCRIPTION_REVIEW',
      failedFactors: [
        {
          factor: 'description',
          status: 'FAIL',
          evidence: [],
          explanation: reason,
          confidence: 0.95,
          recommendedCorrection: 'Please briefly explain what is damaged and where the problem is located.',
          questionNecessary: true,
        },
      ],
      questions: [
        {
          id: 'q-description',
          factor: 'description',
          step: 4,
          question: 'Please briefly explain what is damaged and where the problem is located.',
          actionHint: 'Provide a clear description of the civic issue.',
        },
      ],
      questionNecessary: true,
      auditHistory: [
        {
          timestamp: new Date().toISOString(),
          provider: 'none',
          model: 'input-pre-guard',
          overallDecision: 'DESCRIPTION_REVIEW',
          failedFactors: ['description'],
          questionsAsked: ['Please briefly explain what is damaged and where the problem is located.'],
          attempt: Number(input.clarificationAttempt || 0),
        },
      ],
      overallStatus: input.strictThreeWay ? 'REJECT' : 'NEEDS_CORRECTION',
      threeWayStatus: 'REJECT',
      categoryMatch: false,
      descriptionMatch: false,
      imageMatch: false,
      detectedIssue: 'invalid_description',
      reason,
      descriptionValidation: { valid: false, reason, suggestion: 'Describe the civic defect clearly.' },
      evidenceValidation: {
        ...res.evidenceValidation,
        allowSubmission: false,
        overallStatus: 'rejected',
      },
      analysisMethod: 'CivicConnect Input Quality Pre-Guard',
      requires_clarification: true,
      clarification_question: 'Please briefly explain what is damaged and where the problem is located.',
    };
  }

  const { raw, model } = await analyzeRawWithGroq(input);
  const firstPhoto = (input.photos || []).find((p) => p.buffer && p.buffer.length > 0);
  const imageMetadata = firstPhoto?.buffer
    ? inspectImageMetadata(firstPhoto.buffer, firstPhoto.mimeType || 'image/jpeg', firstPhoto.originalName)
    : null;

  return await runCentralCrossValidation({
    input,
    rawAi: raw,
    imageMetadata,
    providerMetadata: {
      provider: 'groq',
      model,
      primaryProvider: 'groq',
      fallbackUsed: false,
      errors: [],
      retryCount: 0,
      timestamp: new Date().toISOString(),
    },
  });
}
