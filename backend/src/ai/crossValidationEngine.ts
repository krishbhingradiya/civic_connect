import { ComplaintCategory, ComplaintPriority } from '../types';
import { checkIsGibberish } from './fallbackClassifier';
import { detectLanguage } from './fallbackTranslator';
import { assessImageAuthenticity, ExtractedImageMetadata } from './imageAuthenticity';
import { validateLocationGIS } from './gisValidator';
import { normalizeCategory, resolveContextAwareRouting } from './multimodalPrompts';
import { buildIntelligentClarification } from './clarificationEngine';
import {
  AIAnalysisInput,
  AIAnalysisResult,
  AuthenticityAssessmentResult,
  CategoryMatchAssessment,
  CorrectionItem,
  DescriptionAssessmentResult,
  FailedFactorDetail,
  GISLocationAssessment,
  ImageAssessmentResult,
  OverallDecisionStatus,
  ProviderMetadata,
  RawMultimodalAnalysis,
  SeverityAssessmentResult,
  SeverityLevel,
  TitleAssessmentResult,
} from './types';

export interface CrossValidationParams {
  input: AIAnalysisInput;
  rawAi: RawMultimodalAnalysis;
  providerMetadata: ProviderMetadata;
  imageMetadata: ExtractedImageMetadata | null;
  isDuplicateImage?: boolean;
  duplicateImageComplaintNumber?: string;
  gisOverride?: GISLocationAssessment;
  wardsOverride?: any[];
}

function clampConfidence(val: unknown, fallback = 0.7): number {
  const num = typeof val === 'number' && Number.isFinite(val) ? val : fallback;
  return Math.round(Math.min(1, Math.max(0, num)) * 100) / 100;
}

const CATEGORY_EQUIVALENTS: Record<string, string[]> = {
  garbage: ['garbage', 'sanitation_waste', 'waste', 'illegal_dumping'],
  illegal_dumping: ['illegal_dumping', 'garbage', 'sanitation_waste', 'waste'],
  water: ['water', 'water_management'],
  drainage: ['drainage', 'sanitation_waste', 'sewage'],
  pothole: ['pothole', 'road_damage', 'urban_infrastructure'],
  road_damage: ['road_damage', 'pothole', 'urban_infrastructure', 'accessibility'],
  streetlight: ['streetlight', 'energy', 'urban_infrastructure'],
  fallen_tree: ['fallen_tree', 'environment'],
  traffic: ['traffic', 'urban_infrastructure'],
  public_property: ['public_property', 'urban_infrastructure', 'education', 'healthcare', 'public_administration', 'public_service_delivery'],
  other: ['other', 'education', 'healthcare', 'agriculture', 'rural_livelihoods', 'public_administration', 'public_service_delivery', 'accessibility', 'environment'],
};

function areCategoriesCompatible(selectedRaw: string, predicted: ComplaintCategory): boolean {
  const sel = (selectedRaw || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!sel || sel === 'other') return true; // 'other' can legitimately contain specialized issues
  if (sel === predicted) return true;
  const equivalents = CATEGORY_EQUIVALENTS[predicted] || [predicted];
  return equivalents.includes(sel);
}

/**
 * Central Cross-Validation Engine:
 * Evaluates EVERY factor independently (photo, authenticity, description, title, category, GPS, ward, severity, voice).
 * CRITICAL RULE: A correct factor NEVER compensates for a failed mandatory factor.
 */
export async function runCentralCrossValidation(
  params: CrossValidationParams
): Promise<AIAnalysisResult> {
  const { input, rawAi, providerMetadata, imageMetadata } = params;
  const originalDescription = String(input.description || '').trim();
  const hasPhotos = Array.isArray(input.photos) && input.photos.length > 0;
  const selectedCategoryRaw = String(input.category || input.mainCategoryLabel || 'other').trim().toLowerCase();
  const selectedCategoryLabel = input.mainCategoryLabel || input.category || 'selected category';

  // ------------------------------------------------------------------
  // 1. PHOTO ANALYSIS (Independent)
  // ------------------------------------------------------------------
  const imgCategory = normalizeCategory(rawAi.imageCategory);
  const imgClarity =
    rawAi.imageClarity ||
    (rawAi.imageQuality === 'POOR' ? 'BLURRY' : rawAi.imageQuality === 'ACCEPTABLE' ? 'ACCEPTABLE' : 'CLEAR');
  const isNormalOrNoVisible =
    rawAi.problemDetected === false ||
    rawAi.problemType === 'normal_object' ||
    rawAi.problemType === 'no_visible_issue';

  const imageCivicRelevance = rawAi.imageCivicRelevance ?? !rawAi.imageUnrelated;
  const imageSupportsDescription = rawAi.imageSupportsDescription ?? (rawAi.imageRelevant && !rawAi.imageContradictsDescription);
  const imageConfidence = clampConfidence(rawAi.imageConfidence, 0.75);

  let imageStatus: ImageAssessmentResult['status'] = 'PASS';
  if (!hasPhotos) {
    imageStatus = 'FAIL';
  } else if (rawAi.imageUnrelated || !rawAi.imageRelevant || !imageCivicRelevance || rawAi.imageContradictsDescription || !imageSupportsDescription) {
    imageStatus = 'FAIL';
  } else if (
    rawAi.imageQuality === 'POOR' ||
    ['BLURRY', 'DARK', 'OBSTRUCTED'].includes(imgClarity) ||
    isNormalOrNoVisible ||
    imageConfidence < 0.65 ||
    params.isDuplicateImage
  ) {
    imageStatus = 'REVIEW';
  }

  const imageAssessment: ImageAssessmentResult = {
    status: imageStatus,
    category: imgCategory,
    subcategory: rawAi.imageSubcategory || 'General civic issue',
    visibleIssue: rawAi.imageVisibleIssue || imgCategory,
    visibleDamage: isNormalOrNoVisible ? null : (rawAi.imageVisibleDamage ?? rawAi.detectedDamage ?? null),
    civicRelevance: Boolean(imageCivicRelevance),
    clarity: imgClarity,
    quality: rawAi.imageQuality,
    isUnrelated: Boolean(rawAi.imageUnrelated),
    isDuplicate: Boolean(params.isDuplicateImage),
    duplicateComplaintNumber: params.duplicateImageComplaintNumber,
    multipleIssuesDetected: Boolean(rawAi.imageMultipleIssues),
    detectedIssues: rawAi.imageDetectedIssues?.length ? rawAi.imageDetectedIssues : [rawAi.imageVisibleIssue],
    supportsDescription: Boolean(imageSupportsDescription),
    contradictsDescription: Boolean(rawAi.imageContradictsDescription),
    confidence: imageConfidence,
    evidence: rawAi.imageEvidence?.length ? rawAi.imageEvidence : [rawAi.imageReason],
    reason: params.isDuplicateImage
      ? `Similar photograph was already submitted (${params.duplicateImageComplaintNumber || 'prior report'}).`
      : rawAi.imageReason,
  };

  // ------------------------------------------------------------------
  // 2. IMAGE AUTHENTICITY CHECKS (Independent, non-overclaiming)
  // ------------------------------------------------------------------
  const authenticity: AuthenticityAssessmentResult = assessImageAuthenticity({
    metadata: imageMetadata,
    rawAi,
  });

  // ------------------------------------------------------------------
  // 3. DESCRIPTION ANALYSIS (Independent; supports Gujarati, Hindi, English)
  // ------------------------------------------------------------------
  const detectedScriptLang = detectLanguage(originalDescription);
  const gibberishCheck = checkIsGibberish(originalDescription);
  const descCategory = normalizeCategory(rawAi.descriptionCategory);
  const descConfidence = clampConfidence(rawAi.descriptionConfidence, 0.75);
  const isDescGibberishOrSpam = Boolean(gibberishCheck.isGibberish || rawAi.descriptionGibberishOrSpam);
  const hasDescContradictions = (rawAi.descriptionContradictions?.length || 0) > 0;

  let descStatus: DescriptionAssessmentResult['status'] = 'PASS';
  if (
    isDescGibberishOrSpam ||
    rawAi.descriptionIrrelevant ||
    !rawAi.descriptionValid ||
    originalDescription.length < 8
  ) {
    descStatus = 'FAIL';
  } else if (hasDescContradictions || descConfidence < 0.65) {
    descStatus = 'REVIEW';
  }

  const descriptionAssessment: DescriptionAssessmentResult = {
    status: descStatus,
    originalDescription,
    language: rawAi.descriptionLanguage || detectedScriptLang,
    actualIssue: rawAi.descriptionActualIssue || originalDescription.slice(0, 120),
    category: descCategory,
    subcategory: rawAi.descriptionSubcategory || 'General civic issue',
    severity: rawAi.descriptionSeverity || rawAi.suggestedPriority || 'MEDIUM',
    locationReferences: rawAi.descriptionLocationReferences || [],
    contradictions: rawAi.descriptionContradictions || [],
    isIrrelevant: Boolean(rawAi.descriptionIrrelevant),
    isGibberishOrSpam: isDescGibberishOrSpam,
    missingInformation: rawAi.descriptionMissingInfo || [],
    confidence: descConfidence,
    evidence: rawAi.descriptionEvidence?.length ? rawAi.descriptionEvidence : [rawAi.descriptionReason],
    reason: gibberishCheck.isGibberish
      ? gibberishCheck.reason || rawAi.descriptionReason
      : rawAi.descriptionReason,
    suggestion: rawAi.descriptionSuggestion,
  };

  // ------------------------------------------------------------------
  // 4. TITLE ANALYSIS (Independent)
  // ------------------------------------------------------------------
  const providedTitle = String(input.title || '').trim();
  const titleWasProvided = providedTitle.length > 0;
  const titlePredictedCat = normalizeCategory(rawAi.titlePredictedCategory || descCategory);
  const titleConfidence = clampConfidence(rawAi.titleConfidence, 0.85);

  let titleStatus: TitleAssessmentResult['status'] = 'PASS';
  let titleDescribesProblem = rawAi.titleDescribesProblem ?? true;
  let titleMatchesDescription = rawAi.titleMatchesDescription ?? true;
  let titleMatchesPhoto = rawAi.titleMatchesPhoto ?? true;
  let titleMisleadingOrVague = Boolean(rawAi.titleMisleadingOrVague);
  let titleReason = rawAi.titleReason || 'Title aligns with description and photographic evidence.';

  if (titleWasProvided) {
    const titleGibberish = checkIsGibberish(providedTitle);
    if (titleGibberish.isGibberish || providedTitle.length < 4) {
      titleStatus = 'FAIL';
      titleDescribesProblem = false;
      titleMisleadingOrVague = true;
      titleReason = 'Provided title is too short or unreadable to describe a civic problem.';
    } else if (
      rawAi.titleValid === false ||
      rawAi.titleDescribesProblem === false ||
      rawAi.titleMatchesDescription === false ||
      rawAi.titleMatchesPhoto === false ||
      rawAi.titleMisleadingOrVague === true
    ) {
      titleStatus = 'FAIL';
      titleDescribesProblem = rawAi.titleDescribesProblem ?? false;
      titleMatchesDescription = rawAi.titleMatchesDescription ?? false;
      titleMatchesPhoto = rawAi.titleMatchesPhoto ?? false;
      titleMisleadingOrVague = Boolean(rawAi.titleMisleadingOrVague || !titleDescribesProblem);
      titleReason =
        rawAi.titleReason || 'Provided title does not match the complaint description or uploaded photograph.';
    }
  } else {
    titleReason = 'Title not separately supplied by citizen; derived from verified category and description.';
  }

  const titleAssessment: TitleAssessmentResult = {
    status: titleStatus,
    providedTitle,
    wasProvided: titleWasProvided,
    describesProblem: titleDescribesProblem,
    matchesDescription: titleMatchesDescription,
    matchesPhoto: titleMatchesPhoto,
    predictedCategory: titlePredictedCat,
    isMisleadingOrVague: titleMisleadingOrVague,
    confidence: titleConfidence,
    reason: titleReason,
  };

  // ------------------------------------------------------------------
  // 5. CATEGORY ANALYSIS (Never silently mutate citizen's category)
  // ------------------------------------------------------------------
  const mismatches: string[] = [];
  const imageMatchesSelected = areCategoriesCompatible(selectedCategoryRaw, imgCategory);
  const descMatchesSelected = areCategoriesCompatible(selectedCategoryRaw, descCategory);
  const imageMatchesDescCats = areCategoriesCompatible(imgCategory, descCategory);

  if (!rawAi.categoryMatchesSelected) {
    mismatches.push(`Selected category (${selectedCategoryLabel}) conflicts with evidence (${imgCategory}).`);
  }
  if (!imageMatchesSelected && imageAssessment.status !== 'FAIL') {
    mismatches.push(`Photo category (${imgCategory}) differs from selected category (${selectedCategoryLabel}).`);
  }
  if (!descMatchesSelected && descriptionAssessment.status === 'PASS') {
    mismatches.push(`Description category (${descCategory}) differs from selected category (${selectedCategoryLabel}).`);
  }
  if (!imageMatchesDescCats && imageAssessment.status === 'PASS' && descriptionAssessment.status === 'PASS') {
    mismatches.push(`Photo depicts '${imgCategory}' while description describes '${descCategory}'.`);
  }

  const categoryConfidence = clampConfidence(rawAi.categoryConfidence, 0.8);
  const categoryMatches = rawAi.categoryMatchesSelected && mismatches.length === 0;
  const categoryStatus: CategoryMatchAssessment['status'] = !categoryMatches
    ? 'FAIL'
    : categoryConfidence < 0.7
    ? 'REVIEW'
    : 'PASS';

  const categoryMatchAssessment: CategoryMatchAssessment = {
    status: categoryStatus,
    selectedCategory: selectedCategoryRaw,
    selectedSubcategory: input.subcategory,
    imagePredictedCategory: imgCategory,
    descriptionPredictedCategory: descCategory,
    titlePredictedCategory: titleWasProvided ? titlePredictedCat : undefined,
    mismatches,
    confidence: categoryConfidence,
    reason:
      mismatches.length > 0
        ? rawAi.categoryReason || mismatches[0]
        : rawAi.categoryReason || 'Selected category matches visual and textual evidence.',
  };

  // ------------------------------------------------------------------
  // 6. LOCATION & GIS (Strictly Deterministic — LLM NEVER overrides GPS/ward)
  // ------------------------------------------------------------------
  const locationAssessment: GISLocationAssessment =
    params.gisOverride ||
    (await validateLocationGIS({
      latitude: input.latitude,
      longitude: input.longitude,
      accuracy: input.accuracy,
      address: input.address,
      explicitWardId: input.wardId,
      textualLocationReferences: rawAi.descriptionLocationReferences || [],
      textualLocationContradictsGps: rawAi.textualLocationContradictsGps,
      textualLocationContradictionReason: rawAi.textualLocationContradictionReason,
      wardsOverride: params.wardsOverride,
    }));

  // ------------------------------------------------------------------
  // 7. VOICE TRANSCRIPT CONSISTENCY (if provided)
  // ------------------------------------------------------------------
  let voiceResult: AIAnalysisResult['voice'] | undefined;
  let voiceMismatch = false;
  if (input.voiceTranscript && input.voiceTranscript.trim().length > 0) {
    const voiceLang = detectLanguage(input.voiceTranscript);
    const voiceGibberish = checkIsGibberish(input.voiceTranscript);
    voiceMismatch = voiceGibberish.isGibberish;
    voiceResult = {
      provided: true,
      originalTranscript: input.voiceTranscript,
      detectedLanguage: voiceLang,
      consistentWithDescription: !voiceGibberish.isGibberish && descriptionAssessment.status === 'PASS',
      consistentWithCategory: categoryStatus === 'PASS',
    };
  }

  // ------------------------------------------------------------------
  // 8. SEVERITY & PRIORITY (No CRITICAL without supporting evidence)
  // ------------------------------------------------------------------
  const supportingEvidence = Array.isArray(rawAi.severitySupportingEvidence)
    ? rawAi.severitySupportingEvidence.filter(Boolean)
    : [];
  const hazards = Array.isArray(rawAi.hazards) ? rawAi.hazards.filter(Boolean) : [];
  let severityLevel: SeverityLevel = rawAi.suggestedPriority || 'MEDIUM';
  let severityScore = Math.max(1, Math.min(10, Math.round(rawAi.severityScore || 5)));
  let downgradedFromCritical = false;

  const hasCriticalEvidence =
    Boolean(rawAi.safetyHazard) &&
    (supportingEvidence.length > 0 || hazards.length > 0 || Boolean(rawAi.detectedDamage));

  if (severityLevel === 'CRITICAL' && (!hasCriticalEvidence || isNormalOrNoVisible)) {
    severityLevel = 'HIGH';
    severityScore = Math.min(8, severityScore);
    downgradedFromCritical = true;
  }

  const severityAssessment: SeverityAssessmentResult = {
    level: severityLevel,
    score: severityScore,
    supportingEvidence: supportingEvidence.length > 0 ? supportingEvidence : hazards,
    safetyHazard: isNormalOrNoVisible ? false : Boolean(rawAi.safetyHazard),
    publicSafetyImplication:
      rawAi.publicSafetyImplication ||
      (hazards.length > 0 ? hazards.join('; ') : 'Standard municipal maintenance attention advised.'),
    consistent: !downgradedFromCritical,
    downgradedFromCritical,
  };

  // ------------------------------------------------------------------
  // 9. ROUTING (Context-Aware: Problem Type > Location Context)
  // ------------------------------------------------------------------
  const visibleObjects = rawAi.visibleObjects || [];
  const routingProblemText =
    imageStatus !== 'PASS' || categoryStatus !== 'PASS'
      ? `${rawAi.imageVisibleIssue || ''} ${rawAi.detectedDamage || ''}`
      : `${rawAi.imageVisibleIssue || ''} ${rawAi.descriptionActualIssue || ''} ${rawAi.detectedDamage || ''} ${originalDescription} ${input.clarificationResponse || ''}`;

  const routing = resolveContextAwareRouting({
    rawCategory: imgCategory,
    rawRecommendedCategory: rawAi.recommendedCategory,
    rawDepartment: rawAi.recommendedDepartment,
    problemText: routingProblemText,
    visibleObjects,
  });

  const departmentConfidence = clampConfidence(rawAi.departmentConfidence, categoryConfidence);

  // ------------------------------------------------------------------
  // 10. COLLECT FAILED FACTORS INDEPENDENTLY (NO COMPENSATION!)
  // ------------------------------------------------------------------
  const failedFactors: FailedFactorDetail[] = [];

  if (authenticity.status === 'SUSPICIOUS') {
    failedFactors.push({
      factor: 'authenticity',
      status: 'REVIEW',
      evidence: authenticity.indicators,
      explanation:
        authenticity.indicators.length > 0
          ? `Suspicious visual/metadata indicators detected: ${authenticity.indicators.join('; ')}.`
          : 'Image authenticity indicators warrant verification.',
      confidence: authenticity.confidence,
      recommendedCorrection: 'Upload a clear, unedited original photograph taken on-site.',
      questionNecessary: true,
    });
  }

  if (imageStatus !== 'PASS') {
    failedFactors.push({
      factor: 'image',
      status: imageStatus,
      evidence: imageAssessment.evidence,
      explanation: imageAssessment.reason,
      confidence: imageAssessment.confidence,
      recommendedCorrection:
        imgClarity === 'BLURRY' || imgClarity === 'DARK' || imgClarity === 'OBSTRUCTED'
          ? 'Upload a clearer, well-lit photograph of the issue.'
          : 'Upload a photograph directly showing the reported civic issue.',
      questionNecessary: !imageAssessment.isDuplicate,
    });
  }

  if (descriptionAssessment.status !== 'PASS') {
    failedFactors.push({
      factor: 'description',
      status: descriptionAssessment.status,
      evidence: descriptionAssessment.evidence,
      explanation: descriptionAssessment.reason,
      confidence: descriptionAssessment.confidence,
      recommendedCorrection:
        descriptionAssessment.suggestion || 'Explain clearly what is damaged and where it is located.',
      questionNecessary: true,
    });
  }

  if (titleAssessment.status !== 'PASS') {
    failedFactors.push({
      factor: 'title',
      status: titleAssessment.status,
      evidence: [titleAssessment.providedTitle],
      explanation: titleAssessment.reason,
      confidence: titleAssessment.confidence,
      recommendedCorrection: 'Update the title so it accurately matches the problem and photograph.',
      questionNecessary: true,
    });
  }

  if (categoryMatchAssessment.status !== 'PASS') {
    failedFactors.push({
      factor: 'category',
      status: categoryMatchAssessment.status,
      evidence: categoryMatchAssessment.mismatches,
      explanation: categoryMatchAssessment.reason,
      confidence: categoryMatchAssessment.confidence,
      recommendedCorrection: `Confirm the correct category (evidence suggests ${routing.category}).`,
      questionNecessary: true,
    });
  }

  if (locationAssessment.status !== 'PASS') {
    failedFactors.push({
      factor: locationAssessment.wardMatched === false && locationAssessment.gpsValid ? 'ward' : 'location',
      status: locationAssessment.status,
      evidence: locationAssessment.textualLocationReferences,
      explanation: locationAssessment.reason,
      confidence: 1.0,
      recommendedCorrection: 'Verify GPS coordinates and ensure the location is inside your municipal ward.',
      questionNecessary: true,
    });
  }

  if (voiceMismatch) {
    failedFactors.push({
      factor: 'voice',
      status: 'FAIL',
      evidence: [input.voiceTranscript || ''],
      explanation: 'Voice transcript is unreadable or inconsistent with the complaint description.',
      confidence: 0.9,
      recommendedCorrection: 'Re-record your voice note or clarify the written description.',
      questionNecessary: true,
    });
  }

  // ------------------------------------------------------------------
  // 11. FINAL DECISION STATUS (Section 6)
  // ------------------------------------------------------------------
  let overallDecision: OverallDecisionStatus = 'VERIFIED';

  if (failedFactors.length === 0) {
    overallDecision = 'VERIFIED';
  } else if (failedFactors.length > 1) {
    // Multiple independent failures -> NEEDS_CORRECTION (unless authenticity is sole/primary concern? Still NEEDS_CORRECTION with all targeted questions)
    const nonAuthFactors = failedFactors.filter((f) => f.factor !== 'authenticity');
    if (nonAuthFactors.length === 0) {
      overallDecision = 'IMAGE_AUTHENTICITY_REVIEW';
    } else {
      overallDecision = 'NEEDS_CORRECTION';
    }
  } else {
    const sole = failedFactors[0]!;
    switch (sole.factor) {
      case 'authenticity':
        overallDecision = 'IMAGE_AUTHENTICITY_REVIEW';
        break;
      case 'image':
        overallDecision = 'IMAGE_REVIEW';
        break;
      case 'description':
        overallDecision = 'DESCRIPTION_REVIEW';
        break;
      case 'title':
        overallDecision = 'TITLE_MISMATCH';
        break;
      case 'category':
        overallDecision = 'CATEGORY_MISMATCH';
        break;
      case 'location':
      case 'ward':
        overallDecision = 'LOCATION_REVIEW';
        break;
      default:
        overallDecision = 'NEEDS_CORRECTION';
    }
  }

  if (
    overallDecision !== 'VERIFIED' &&
    (input.clarificationAttempt || 0) >= 2 &&
    failedFactors.every((f) => f.status === 'REVIEW')
  ) {
    overallDecision = 'MANUAL_REVIEW';
  }

  // ------------------------------------------------------------------
  // 12. INTELLIGENT COUNTER-QUESTION ENGINE
  // ------------------------------------------------------------------
  const clarificationOut = buildIntelligentClarification({
    overallDecision,
    failedFactors,
    selectedCategoryLabel,
    imageVisibleIssue: imageAssessment.visibleIssue,
    descriptionActualIssue: descriptionAssessment.actualIssue,
    imageClarity: imageAssessment.clarity,
    previousQuestions: input.previousQuestions,
    previousAuditHistory: input.previousAuditHistory,
    clarificationAttempt: input.clarificationAttempt,
    provider: providerMetadata.provider,
    model: providerMetadata.model,
  });

  // ------------------------------------------------------------------
  // 13. LEGACY COMPATIBILITY MAPPINGS
  // ------------------------------------------------------------------
  const isVerified = overallDecision === 'VERIFIED';
  const hasHardReject = failedFactors.some((f) => f.status === 'FAIL');
  const threeWayStatus: 'PASS' | 'REJECT' | 'REVIEW' = isVerified
    ? 'PASS'
    : hasHardReject && !isNormalOrNoVisible
    ? 'REJECT'
    : 'REVIEW';

  const overallStatus: AIAnalysisResult['overallStatus'] =
    input.strictThreeWay || hasPhotos
      ? threeWayStatus
      : threeWayStatus === 'PASS'
      ? 'PASS'
      : threeWayStatus === 'REJECT'
      ? 'REJECTED'
      : 'NEEDS_CORRECTION';

  const corrections: CorrectionItem[] = failedFactors.map((f) => ({
    step: f.factor === 'category' ? 1 : f.factor === 'image' || f.factor === 'authenticity' ? 2 : f.factor === 'location' || f.factor === 'ward' ? 3 : 4,
    field: f.factor,
    issue: f.explanation,
    action: f.recommendedCorrection,
  }));

  const overallConfidence = clampConfidence(
    isVerified
      ? Math.min(imageAssessment.confidence, descriptionAssessment.confidence, categoryMatchAssessment.confidence)
      : hasPhotos
      ? Math.min(...failedFactors.map((f) => f.confidence))
      : categoryMatchAssessment.confidence,
    0.85
  );

  const primaryReason = isVerified
    ? 'All verification checks passed: photograph, description, category, and GIS location are consistent.'
    : failedFactors.map((f) => f.explanation).join(' ');

  const resolvedDepartment =
    departmentConfidence < 0.7 && !isVerified ? 'other' : routing.department;

  const recommendedAction = isVerified
    ? 'CONTINUE'
    : overallDecision === 'IMAGE_AUTHENTICITY_REVIEW'
    ? 'UPLOAD_ORIGINAL_IMAGE'
    : overallDecision === 'IMAGE_REVIEW'
    ? 'CORRECT_IMAGE'
    : overallDecision === 'DESCRIPTION_REVIEW'
    ? 'CORRECT_DESCRIPTION'
    : overallDecision === 'TITLE_MISMATCH'
    ? 'CORRECT_TITLE'
    : overallDecision === 'CATEGORY_MISMATCH'
    ? 'CONFIRM_CATEGORY'
    : overallDecision === 'LOCATION_REVIEW'
    ? 'VERIFY_LOCATION'
    : overallDecision === 'MANUAL_REVIEW'
    ? 'MANUAL_REVIEW'
    : 'CLARIFY';

  return {
    provider: providerMetadata.provider,
    model: providerMetadata.model,
    providerMetadata,
    image: imageAssessment,
    description: descriptionAssessment,
    title: titleAssessment,
    categoryMatchAssessment,
    location: locationAssessment,
    authenticity,
    severityAssessment,
    voice: voiceResult,
    overallDecision,
    failedFactors,
    questions: clarificationOut.questions,
    questionNecessary: clarificationOut.questionNecessary,
    auditHistory: clarificationOut.auditHistory,

    // Compatibility fields
    overallStatus,
    threeWayStatus,
    categoryMatch: categoryMatchAssessment.status === 'PASS',
    descriptionMatch: descriptionAssessment.status === 'PASS' && titleAssessment.status === 'PASS',
    imageMatch: imageAssessment.status === 'PASS' && authenticity.status !== 'SUSPICIOUS',
    detectedIssue: imageAssessment.visibleIssue || rawAi.detectedDamage || routing.category,
    reason: primaryReason,
    descriptionValidation: {
      valid: descriptionAssessment.status === 'PASS',
      reason: descriptionAssessment.reason,
      suggestion: descriptionAssessment.suggestion,
    },
    categoryValidation: {
      matches: categoryMatchAssessment.status === 'PASS',
      confidence: categoryMatchAssessment.confidence,
      reason: categoryMatchAssessment.reason,
    },
    evidenceValidation: {
      relevant: imageAssessment.status === 'PASS',
      quality: imageAssessment.quality,
      confidence: imageAssessment.confidence,
      reason: imageAssessment.reason,
      overallStatus: isVerified ? 'valid' : threeWayStatus === 'REJECT' ? 'rejected' : 'needs_attention',
      isRelevant: imageAssessment.status === 'PASS',
      isAcceptableQuality: imageAssessment.quality !== 'POOR',
      syntheticRisk:
        authenticity.status === 'SUSPICIOUS' ? 'high' : authenticity.status === 'INCONCLUSIVE' ? 'medium' : 'low',
      reasoning: imageAssessment.reason,
      userMessage: isVerified
        ? '✓ Evidence verified successfully.'
        : clarificationOut.primaryQuestion || primaryReason,
      allowSubmission: isVerified,
    },
    locationValidation: {
      gpsVerified: locationAssessment.status === 'PASS',
      accuracy: locationAssessment.gpsAccuracyMeters ?? 15,
      reason: locationAssessment.reason,
    },
    impactValidation: {
      consistent: true,
      reason:
        Array.isArray(input.problemImpact) && input.problemImpact.length > 0
          ? `Impact recorded: ${input.problemImpact.join(', ')}`
          : undefined,
    },
    problemSinceValidation: {
      valid: Boolean(input.problemSince),
    },
    identifiedProblem: imageAssessment.visibleIssue || descriptionAssessment.actualIssue || 'Civic Grievance',
    suggestedPriority: severityAssessment.level,
    severityScore: severityAssessment.score,
    targetDepartment: resolvedDepartment,
    recommendedAction,
    corrections,

    category: routing.category,
    subcategory: imageAssessment.subcategory || descriptionAssessment.subcategory || 'General civic issue',
    severity: severityAssessment.score,
    priority: severityAssessment.level.toLowerCase() as ComplaintPriority,
    departmentSlug: resolvedDepartment,
    summary: rawAi.summary,
    hazards: isNormalOrNoVisible ? [] : hazards,
    confidence: overallConfidence,
    reasoning: rawAi.reasoning,
    analysisMethod: `${
      providerMetadata.provider === 'gemini' ? 'Google Gemini' : 'Groq AI'
    } (${providerMetadata.model})${providerMetadata.fallbackUsed ? ' [Failover]' : ''}`,
    detectedObjects: visibleObjects,

    problem_detected: rawAi.problemDetected ?? !isNormalOrNoVisible,
    problem_type:
      rawAi.problemType ||
      (imageAssessment.quality === 'POOR'
        ? 'unclear_evidence'
        : isNormalOrNoVisible
        ? 'normal_object'
        : 'visible_damage'),
    visible_objects: visibleObjects,
    location_context: rawAi.locationContext || 'unknown',
    detected_damage: isNormalOrNoVisible ? null : (rawAi.detectedDamage ?? imageAssessment.visibleDamage ?? null),
    safety_hazard: severityAssessment.safetyHazard,
    recommended_category: routing.category,
    recommended_department: resolvedDepartment,
    problem_confidence: imageAssessment.confidence,
    visual_evidence_confidence: imageAssessment.confidence,
    department_confidence: departmentConfidence,
    requires_clarification: clarificationOut.requiresClarification,
    clarification_question: clarificationOut.primaryQuestion,
    reasoning_summary: primaryReason,
    evidence_observations: imageAssessment.evidence,
  };
}
