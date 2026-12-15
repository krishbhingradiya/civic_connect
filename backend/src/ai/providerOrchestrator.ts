import { env } from '../config/env';
import { metricsRegistry } from '../middleware/observability';
import { GeminiProvider } from './GeminiProvider';
import { getGeminiModelName, isGeminiConfigured } from './geminiClient';
import { GroqProvider } from './GroqProvider';
import { isGroqConfigured } from './groqClient';
import { inspectImageMetadata } from './imageAuthenticity';
import { runCentralCrossValidation } from './crossValidationEngine';
import { checkIsGibberish, fallbackClassify } from './fallbackClassifier';
import { detectLanguage, fallbackTranslate } from './fallbackTranslator';
import {
  AIAnalysisInput,
  AIAnalysisResult,
  ProviderAttemptError,
  RawMultimodalAnalysis,
  ResolutionVerificationInput,
  ResolutionVerificationResult,
} from './types';

export class AIUnavailableError extends Error {
  public readonly errors: ProviderAttemptError[];
  public readonly unavailableResult: AIAnalysisResult;

  constructor(message: string, errors: ProviderAttemptError[], unavailableResult: AIAnalysisResult) {
    super(message);
    this.name = 'AIUnavailableError';
    this.errors = errors;
    this.unavailableResult = unavailableResult;
  }
}

function sanitizeErrorMessage(err: any): string {
  const raw = String(err?.message || 'Provider request failed');
  // Never expose API keys or tokens in error records
  return raw
    .replace(/AIza[0-9A-Za-z\-_]{10,}/g, '[REDACTED_KEY]')
    .replace(/gsk_[0-9A-Za-z\-_]{10,}/g, '[REDACTED_KEY]')
    .slice(0, 300);
}

function toAttemptError(provider: 'gemini' | 'groq', err: any): ProviderAttemptError {
  const status = typeof err?.status === 'number' ? err.status : err?.response?.status;
  return {
    provider,
    code: err?.code ? String(err.code) : err?.name ? String(err.name) : undefined,
    message: sanitizeErrorMessage(err),
    status: typeof status === 'number' ? status : undefined,
    retryable: typeof err?.retryable === 'boolean' ? err.retryable : undefined,
    timestamp: new Date().toISOString(),
  };
}

/**
 * Determines whether a provider error represents a technical/API failure eligible for failover
 * (timeout, 429, 5xx, network failure, malformed/empty model response, or missing config),
 * as opposed to a valid negative/mismatch decision or client 400 validation error.
 */
export function isFailoverEligibleError(err: any): boolean {
  if (!err) return false;
  const status = typeof err?.status === 'number' ? err.status : err?.response?.status;
  if (status === 400 || status === 422) return false;
  return true;
}

export function buildAIUnavailableResult(
  input: AIAnalysisInput,
  errors: ProviderAttemptError[],
  retryCount: number
): AIAnalysisResult {
  const desc = String(input.description || '').trim();
  const base = fallbackClassify(desc, input.category, input.problemImpact, input.problemSince, input);
  const now = new Date().toISOString();
  const message =
    'Automated AI verification providers are temporarily unavailable. Complaint routed for manual review without approval.';

  return {
    ...base,
    provider: 'none',
    model: 'unavailable',
    providerMetadata: {
      provider: 'none',
      model: 'unavailable',
      primaryProvider: env.AI_PROVIDER,
      fallbackUsed: errors.length > 1,
      fallbackReason: errors.map((e) => `${e.provider}: ${e.message}`).join(' | '),
      errors,
      retryCount,
      timestamp: now,
    },
    image: {
      status: 'UNAVAILABLE',
      category: base.category,
      subcategory: base.subcategory,
      visibleIssue: 'Pending manual review (AI unavailable)',
      visibleDamage: null,
      civicRelevance: false,
      clarity: 'ACCEPTABLE',
      quality: 'ACCEPTABLE',
      isUnrelated: false,
      isDuplicate: false,
      multipleIssuesDetected: false,
      detectedIssues: [],
      supportsDescription: false,
      contradictsDescription: false,
      confidence: 0,
      evidence: [],
      reason: message,
    },
    description: {
      status: 'UNAVAILABLE',
      originalDescription: desc,
      language: detectLanguage(desc),
      actualIssue: 'Pending manual review',
      category: base.category,
      subcategory: base.subcategory,
      severity: 'MEDIUM',
      locationReferences: [],
      contradictions: [],
      isIrrelevant: false,
      isGibberishOrSpam: false,
      missingInformation: [],
      confidence: 0,
      evidence: [],
      reason: message,
    },
    title: {
      status: 'UNAVAILABLE',
      providedTitle: input.title || '',
      wasProvided: Boolean(input.title),
      describesProblem: false,
      matchesDescription: false,
      matchesPhoto: false,
      predictedCategory: base.category,
      isMisleadingOrVague: false,
      confidence: 0,
      reason: message,
    },
    categoryMatchAssessment: {
      status: 'UNAVAILABLE',
      selectedCategory: input.category || 'other',
      selectedSubcategory: input.subcategory,
      imagePredictedCategory: base.category,
      descriptionPredictedCategory: base.category,
      mismatches: [],
      confidence: 0,
      reason: message,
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
      reason: message,
    },
    authenticity: {
      status: 'INCONCLUSIVE',
      authenticityAssessment: 'inconclusive',
      indicators: [],
      metadataAvailability: 'unavailable',
      confidence: 0,
      limitations: ['Automated AI visual forensics unavailable; manual inspection required.'],
      provenanceVerified: false,
      hasEditingSoftware: false,
    },
    severityAssessment: {
      level: 'MEDIUM',
      score: 5,
      supportingEvidence: [],
      safetyHazard: false,
      publicSafetyImplication: 'Pending manual triage.',
      consistent: true,
    },
    overallDecision: 'AI_UNAVAILABLE',
    failedFactors: [
      {
        factor: 'ai_service',
        status: 'UNAVAILABLE',
        evidence: errors.map((e) => `${e.provider}: ${e.message}`),
        explanation: message,
        confidence: 0,
        recommendedCorrection: 'Retry verification shortly or route for manual municipal review.',
        questionNecessary: false,
      },
    ],
    questions: [],
    questionNecessary: false,
    auditHistory: [
      ...(input.previousAuditHistory || []),
      {
        timestamp: now,
        provider: 'none',
        model: 'unavailable',
        overallDecision: 'AI_UNAVAILABLE',
        failedFactors: ['ai_service'],
        questionsAsked: [],
        attempt: Number(input.clarificationAttempt || 0),
      },
    ],
    overallStatus: 'REVIEW',
    threeWayStatus: 'REVIEW',
    categoryMatch: false,
    descriptionMatch: false,
    imageMatch: false,
    reason: message,
    recommendedAction: 'MANUAL_REVIEW',
    evidenceValidation: {
      ...base.evidenceValidation,
      relevant: false,
      confidence: 0,
      overallStatus: 'needs_attention',
      allowSubmission: false,
      userMessage: message,
      reason: message,
    },
    requires_clarification: false,
    clarification_question: null,
    analysisMethod: 'AI Unavailable — Routed for Manual Review',
  };
}

export class AIProviderOrchestrator {
  private getPrimaryProviderOrder(): Array<'gemini' | 'groq'> {
    const configuredPrimary = (process.env.AI_PROVIDER || env.AI_PROVIDER || 'gemini').toLowerCase();
    const fallbackEnabled = process.env.AI_FALLBACK_ENABLED !== 'false' && env.AI_FALLBACK_ENABLED !== false;

    if (configuredPrimary === 'fallback') {
      return [];
    }
    if (configuredPrimary === 'groq') {
      return fallbackEnabled && isGeminiConfigured() ? ['groq', 'gemini'] : ['groq'];
    }
    return fallbackEnabled ? ['gemini', 'groq'] : ['gemini'];
  }

  private async runPreGuardIfInvalid(input: AIAnalysisInput): Promise<AIAnalysisResult | null> {
    const trimmedDesc = String(input.description || '').trim();
    const wordCount = trimmedDesc.split(/\s+/).filter(Boolean).length;
    const gibberishCheck = checkIsGibberish(trimmedDesc);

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
          primaryProvider: env.AI_PROVIDER,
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
          language: detectLanguage(trimmedDesc),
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
          suggestion: 'Please briefly explain what is damaged and where the problem is located.',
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
          selectedSubcategory: input.subcategory,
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
          ...(input.previousAuditHistory || []),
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
    return null;
  }

  /**
   * Executes multimodal complaint verification with Gemini primary and automatic Groq failover.
   * Failover ONLY happens on provider API/format failures, never on valid negative/mismatch decisions.
   * If both providers fail, throws AIUnavailableError (never silently approves).
   */
  async validateComplaint(
    input: AIAnalysisInput,
    options?: { throwOnUnavailable?: boolean; wardsOverride?: any[] }
  ): Promise<AIAnalysisResult> {
    const preGuard = await this.runPreGuardIfInvalid(input);
    if (preGuard) return preGuard;

    const order = this.getPrimaryProviderOrder();
    const errors: ProviderAttemptError[] = [];
    let totalRetries = 0;

    let selectedProvider: 'gemini' | 'groq' | null = null;
    let selectedModel = '';
    let rawAnalysis: RawMultimodalAnalysis | null = null;
    let fallbackUsed = false;
    let fallbackReason: string | undefined;

    for (let idx = 0; idx < order.length; idx++) {
      const candidate = order[idx]!;
      try {
        if (candidate === 'gemini') {
          if (!isGeminiConfigured()) {
            throw new Error('GEMINI_API_KEY is not configured');
          }
          const provider = new GeminiProvider(getGeminiModelName());
          const out = await provider.analyzeRaw(input);
          rawAnalysis = out.raw;
          selectedModel = out.model;
          totalRetries += out.retryCount;
          selectedProvider = 'gemini';
          break;
        } else {
          if (!isGroqConfigured()) {
            throw new Error('GROQ_API_KEY is not configured');
          }
          const provider = new GroqProvider();
          const out = await provider.analyzeRaw(input);
          rawAnalysis = out.raw;
          selectedModel = out.model;
          totalRetries += out.retryCount;
          selectedProvider = 'groq';
          if (idx > 0) {
            fallbackUsed = true;
            metricsRegistry.recordAiFallback();
          }
          break;
        }
      } catch (err: any) {
        const attemptErr = toAttemptError(candidate, err);
        errors.push(attemptErr);
        fallbackReason = attemptErr.message;

        if (!isFailoverEligibleError(err)) {
          break;
        }
      }
    }

    if (!rawAnalysis || !selectedProvider) {
      const unavailable = buildAIUnavailableResult(input, errors, totalRetries);
      if (options?.throwOnUnavailable) {
        throw new AIUnavailableError(
          'Automated AI verification is temporarily unavailable. Routed for manual review.',
          errors,
          unavailable
        );
      }
      return unavailable;
    }

    const firstPhoto = (input.photos || []).find((p) => p.buffer && p.buffer.length > 0);
    const imageMetadata = firstPhoto?.buffer
      ? inspectImageMetadata(firstPhoto.buffer, firstPhoto.mimeType || 'image/jpeg', firstPhoto.originalName)
      : null;

    return await runCentralCrossValidation({
      input,
      rawAi: rawAnalysis,
      imageMetadata,
      wardsOverride: options?.wardsOverride,
      providerMetadata: {
        provider: selectedProvider,
        model: selectedModel,
        primaryProvider: order[0] || env.AI_PROVIDER,
        fallbackUsed,
        fallbackReason: fallbackUsed ? fallbackReason : undefined,
        errors,
        retryCount: totalRetries,
        timestamp: new Date().toISOString(),
      },
    });
  }

  /**
   * Executes resolution verification (before vs after evidence) with Gemini primary and Groq failover.
   * Never returns likely_resolved when AI providers fail!
   */
  async verifyResolution(input: ResolutionVerificationInput): Promise<ResolutionVerificationResult> {
    const order = this.getPrimaryProviderOrder();
    const errors: ProviderAttemptError[] = [];

    for (let idx = 0; idx < order.length; idx++) {
      const candidate = order[idx]!;
      try {
        if (candidate === 'gemini') {
          if (!isGeminiConfigured()) throw new Error('GEMINI_API_KEY is not configured');
          const provider = new GeminiProvider(getGeminiModelName());
          const res = await provider.verifyResolution(input);
          return { ...res, errors };
        } else {
          if (!isGroqConfigured()) throw new Error('GROQ_API_KEY is not configured');
          const provider = new GroqProvider();
          const res = await provider.verifyResolution(input);
          const isFallback = idx > 0;
          if (isFallback) metricsRegistry.recordAiFallback();
          return { ...res, fallbackUsed: isFallback, errors };
        }
      } catch (err: any) {
        errors.push(toAttemptError(candidate, err));
      }
    }

    // Fail-safe advisory result when both providers fail: NEVER falsely mark likely_resolved
    metricsRegistry.recordAiFallback();
    return {
      status: 'uncertain',
      confidence: 0,
      reasoning:
        'Automated AI resolution verification is currently unavailable. Please review the before/after photographs manually or request citizen confirmation.',
      detectedChanges: [],
      remainingProblems: ['Automated visual comparison could not be completed'],
      supportingEvidence: [],
      recommendedAction: 'human_review',
      recommendation: 'admin_inspection',
      provider: 'none',
      model: 'unavailable',
      fallbackUsed: errors.length > 1,
      aiUnavailable: true,
      errors,
    };
  }

  /**
   * Transcribes citizen voice notes (Gujarati, Hindi, English) using Groq Whisper Large V3 primary
   * with Gemini multimodal audio failover (or Gemini first if Groq is unconfigured).
   * Always preserves originalTranscript separately from translatedText.
   */
  async transcribeAudio(
    audioBuffer: Buffer,
    mimeType = 'audio/webm',
    targetLanguage = 'en'
  ): Promise<{
    originalTranscript: string;
    transcript: string;
    translatedText?: string;
    detectedLanguage?: string;
    provider: 'gemini' | 'groq' | 'none';
    model: string;
    fallbackUsed: boolean;
  }> {
    const fallbackEnabled = process.env.AI_FALLBACK_ENABLED !== 'false' && env.AI_FALLBACK_ENABLED !== false;

    // Groq Whisper Large V3 is specifically configured for STT, with Gemini audio fallback
    if (isGroqConfigured()) {
      try {
        const groq = new GroqProvider();
        const res = await groq.transcribeAudio(audioBuffer, mimeType, targetLanguage);
        return {
          ...res,
          provider: 'groq',
          fallbackUsed: false,
        };
      } catch (err: any) {
        console.warn(`⚠️ Groq Whisper transcription failed (${sanitizeErrorMessage(err)}).`);
      }
    }

    if ((fallbackEnabled || !isGroqConfigured()) && isGeminiConfigured()) {
      try {
        const gemini = new GeminiProvider(getGeminiModelName());
        const res = await gemini.transcribeAudio(audioBuffer, mimeType, targetLanguage);
        if (isGroqConfigured()) metricsRegistry.recordAiFallback();
        return {
          ...res,
          provider: 'gemini',
          fallbackUsed: isGroqConfigured(),
        };
      } catch (err: any) {
        console.warn(`⚠️ Gemini audio transcription failed (${sanitizeErrorMessage(err)}).`);
      }
    }

    metricsRegistry.recordAiFallback();
    return {
      originalTranscript: '',
      transcript: '',
      provider: 'none',
      model: 'unavailable',
      fallbackUsed: false,
    };
  }

  async translateText(text: string, targetLanguage: 'en' | 'hi' | 'gu'): Promise<string> {
    const order = this.getPrimaryProviderOrder();
    for (const candidate of order) {
      try {
        if (candidate === 'gemini' && isGeminiConfigured()) {
          const gemini = new GeminiProvider(getGeminiModelName());
          return await gemini.translateText(text, targetLanguage);
        }
        if (candidate === 'groq' && isGroqConfigured()) {
          const groq = new GroqProvider();
          return await groq.translateText(text, targetLanguage);
        }
      } catch {
        // Fail over to next provider
      }
    }
    metricsRegistry.recordAiFallback();
    return await fallbackTranslate(text, targetLanguage);
  }
}

export const aiOrchestrator = new AIProviderOrchestrator();
