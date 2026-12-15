import {
  AuditHistoryEntry,
  ClarificationQuestionItem,
  FailedFactorDetail,
  OverallDecisionStatus,
} from './types';

export interface ClarificationEngineInput {
  overallDecision: OverallDecisionStatus;
  failedFactors: FailedFactorDetail[];
  selectedCategoryLabel?: string;
  imageVisibleIssue?: string;
  descriptionActualIssue?: string;
  imageClarity?: string;
  previousQuestions?: string[];
  previousAuditHistory?: AuditHistoryEntry[];
  clarificationAttempt?: number;
  provider: 'gemini' | 'groq' | 'none';
  model: string;
}

export interface ClarificationEngineOutput {
  questions: ClarificationQuestionItem[];
  questionNecessary: boolean;
  requiresClarification: boolean;
  primaryQuestion: string | null;
  auditHistory: AuditHistoryEntry[];
}

function normalizeQuestionKey(q: string): string {
  return q.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function buildTargetedQuestionForFactor(
  factor: FailedFactorDetail,
  ctx: ClarificationEngineInput
): ClarificationQuestionItem | null {
  switch (factor.factor) {
    case 'image': {
      if (ctx.imageClarity && ['BLURRY', 'DARK', 'OBSTRUCTED'].includes(ctx.imageClarity)) {
        return {
          id: 'q-image-clarity',
          factor: 'image',
          step: 2,
          question:
            'The uploaded photograph is too blurry, dark, or obstructed to verify the civic issue. Please upload a clearer photograph.',
          actionHint: 'Upload a well-lit, focused photograph clearly showing the issue.',
        };
      }
      if (factor.status === 'REVIEW' && factor.explanation.toLowerCase().includes('no visible')) {
        return {
          id: 'q-image-clarify',
          factor: 'image',
          step: 2,
          question: `Your image shows ${ctx.imageVisibleIssue || 'the reported site'}, but no visible damage is clear. What specific problem are you experiencing, or can you upload a closer photograph?`,
          actionHint: 'Explain the malfunction or upload a closer photograph showing the defect.',
        };
      }
      const descSnippet = ctx.descriptionActualIssue || 'the reported civic issue';
      return {
        id: 'q-image-mismatch',
        factor: 'image',
        step: 2,
        question: `Your description mentions ${descSnippet}, but the photograph does not clearly show it. Please upload a relevant photograph.`,
        actionHint: 'Upload a photograph directly showing the reported issue.',
      };
    }

    case 'authenticity':
      return {
        id: 'q-authenticity',
        factor: 'authenticity',
        step: 2,
        question:
          'We could not confidently verify this photograph. Please upload a clear, original photograph of the issue.',
        actionHint: 'Capture or upload an unedited original photograph taken on-site.',
      };

    case 'category': {
      const detected = ctx.imageVisibleIssue || ctx.descriptionActualIssue || 'a different civic issue';
      const selected = ctx.selectedCategoryLabel || 'an unrelated category';
      return {
        id: 'q-category',
        factor: 'category',
        step: 1,
        question: `The evidence appears to show ${detected}, but you selected ${selected}. Please confirm the correct category.`,
        actionHint: 'Select the category that accurately matches your photo and description.',
      };
    }

    case 'description':
      return {
        id: 'q-description',
        factor: 'description',
        step: 4,
        question: 'Please briefly explain what is damaged and where the problem is located.',
        actionHint: 'Provide a clear description of the damage and its exact location.',
      };

    case 'title':
      return {
        id: 'q-title',
        factor: 'title',
        step: 4,
        question:
          'Your complaint title does not match the description or photograph. Please update the title so it accurately summarizes the actual problem.',
        actionHint: 'Update the title to clearly reflect the reported issue.',
      };

    case 'location':
    case 'ward':
      return {
        id: 'q-location',
        factor: 'location',
        step: 3,
        question: 'The selected location does not match the reported area. Please verify your GPS location.',
        actionHint: 'Enable accurate GPS or select the exact location inside your municipal ward.',
      };

    case 'voice':
      return {
        id: 'q-voice',
        factor: 'voice',
        step: 4,
        question:
          'Your voice note and written details describe different issues. Please clarify which civic problem you are reporting.',
        actionHint: 'Ensure your voice transcript and written description refer to the same issue.',
      };

    default:
      return null;
  }
}

/**
 * Intelligent Clarification / Counter-Question Engine:
 * - Case A: All required factors pass -> 0 questions, eligible for submission.
 * - Case B/C: Only failed factors receive targeted questions; passed factors are never questioned.
 * - Never repeats the exact same previously asked question verbatim; refines or escalates cleanly.
 */
export function buildIntelligentClarification(
  input: ClarificationEngineInput
): ClarificationEngineOutput {
  const attempt = Number(input.clarificationAttempt || 0);
  const previousKeys = new Set((input.previousQuestions || []).map(normalizeQuestionKey));
  const previousHistory = Array.isArray(input.previousAuditHistory) ? [...input.previousAuditHistory] : [];

  // CASE A: Verified -> zero unnecessary questions
  if (input.overallDecision === 'VERIFIED' || input.failedFactors.length === 0) {
    const entry: AuditHistoryEntry = {
      timestamp: new Date().toISOString(),
      provider: input.provider,
      model: input.model,
      overallDecision: input.overallDecision,
      failedFactors: [],
      questionsAsked: [],
      attempt,
    };
    return {
      questions: [],
      questionNecessary: false,
      requiresClarification: false,
      primaryQuestion: null,
      auditHistory: [...previousHistory, entry],
    };
  }

  // AI Unavailable / Manual Review / Duplicate: no citizen clarification loop needed
  if (input.overallDecision === 'AI_UNAVAILABLE') {
    const entry: AuditHistoryEntry = {
      timestamp: new Date().toISOString(),
      provider: input.provider,
      model: input.model,
      overallDecision: 'AI_UNAVAILABLE',
      failedFactors: input.failedFactors.map((f) => f.factor),
      questionsAsked: [],
      attempt,
    };
    return {
      questions: [],
      questionNecessary: false,
      requiresClarification: false,
      primaryQuestion: null,
      auditHistory: [...previousHistory, entry],
    };
  }

  // CASE B & C: Build targeted questions ONLY for failed factors that need citizen action
  const questions: ClarificationQuestionItem[] = [];
  const seenFactors = new Set<string>();

  for (const factor of input.failedFactors) {
    if (!factor.questionNecessary) continue;
    if (seenFactors.has(factor.factor)) continue;
    seenFactors.add(factor.factor);

    const item = buildTargetedQuestionForFactor(factor, input);
    if (!item) continue;

    // Avoid repeating the exact same question verbatim across clarification rounds
    const qKey = normalizeQuestionKey(item.question);
    if (previousKeys.has(qKey)) {
      if (attempt >= 2) {
        continue;
      }
      item.question = `Follow-up (${factor.factor}): ${factor.recommendedCorrection}`;
    }

    questions.push(item);
  }

  const questionNecessary = questions.length > 0;
  const primaryQuestion = questions.length > 0 ? questions.map((q) => q.question).join(' ') : null;

  const entry: AuditHistoryEntry = {
    timestamp: new Date().toISOString(),
    provider: input.provider,
    model: input.model,
    overallDecision: input.overallDecision,
    failedFactors: input.failedFactors.map((f) => f.factor),
    questionsAsked: questions.map((q) => q.question),
    attempt,
  };

  return {
    questions,
    questionNecessary,
    requiresClarification: questionNecessary,
    primaryQuestion,
    auditHistory: [...previousHistory, entry],
  };
}
