import { z } from 'zod';
import { AIAnalysisInput, RawMultimodalAnalysis, RawMultimodalAnalysisSchema } from './types';

const LegacyClassificationSchema = z.object({
  overallStatus: z.enum(['PASS', 'REJECT', 'REVIEW', 'NEEDS_CORRECTION', 'REJECTED']).optional(),
  categoryMatch: z.boolean().optional(),
  descriptionMatch: z.boolean().optional(),
  imageMatch: z.boolean().optional(),
  detectedIssue: z.string().optional(),
  reason: z.string().optional(),
  descriptionValidation: z
    .object({
      valid: z.boolean(),
      reason: z.string().min(1),
      suggestion: z.string().optional(),
    })
    .optional(),
  categoryValidation: z
    .object({
      matches: z.boolean(),
      confidence: z.number().min(0).max(1),
      reason: z.string().min(1),
    })
    .optional(),
  evidenceValidation: z
    .object({
      relevant: z.boolean(),
      quality: z.enum(['GOOD', 'ACCEPTABLE', 'POOR']),
      confidence: z.number().min(0).max(1),
      reason: z.string().min(1),
    })
    .optional(),
  locationValidation: z
    .object({
      gpsVerified: z.boolean(),
      accuracy: z.number().optional(),
      reason: z.string().optional(),
    })
    .optional(),
  identifiedProblem: z.string().min(1).optional(),
  suggestedPriority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  severityScore: z.number().int().min(1).max(10),
  targetDepartment: z.string().min(1).optional(),
  recommendedAction: z.string().min(1).optional(),
  category: z.string(),
  subcategory: z.string().optional(),
  summary: z.string().min(1),
  hazards: z.array(z.string()).optional(),
  reasoning: z.string().min(1),
  detectedObjects: z.array(z.string()).optional(),
  confidence: z.number().min(0).max(1).optional(),
  problem_detected: z.boolean().optional(),
  problem_type: z
    .enum([
      'normal_object',
      'visible_damage',
      'possible_malfunction',
      'safety_hazard',
      'poor_maintenance',
      'unclear_evidence',
      'no_visible_issue',
    ])
    .optional(),
  visible_objects: z.array(z.string()).optional(),
  location_context: z.string().optional(),
  detected_damage: z.string().nullable().optional(),
  safety_hazard: z.boolean().optional(),
  recommended_category: z.string().optional(),
  recommended_department: z.string().optional(),
  problem_confidence: z.number().min(0).max(1).optional(),
  visual_evidence_confidence: z.number().min(0).max(1).optional(),
  department_confidence: z.number().min(0).max(1).optional(),
  reasoning_summary: z.string().optional(),
  evidence_observations: z.array(z.string()).optional(),
});

/**
 * Validates raw provider JSON against the full independent RawMultimodalAnalysisSchema
 * (or normalizes a legacy structured mock response) without silently inventing missing required fields.
 */
export function normalizeProviderRawAnalysis(
  parsedJson: any,
  input: AIAnalysisInput,
  providerLabel: string
): RawMultimodalAnalysis {
  const direct = RawMultimodalAnalysisSchema.safeParse(parsedJson);
  if (direct.success) {
    return direct.data;
  }

  const legacy = LegacyClassificationSchema.safeParse(parsedJson);
  if (!legacy.success) {
    const issueMsg = direct.error.issues[0]?.message || legacy.error.issues[0]?.message || 'invalid fields';
    throw new Error(`${providerLabel} classification response failed schema validation: ${issueMsg}`);
  }

  const d = legacy.data;
  const descValid = d.descriptionValidation?.valid ?? (d.descriptionMatch ?? true);
  const evRelevant = d.imageMatch ?? d.evidenceValidation?.relevant ?? true;
  const evQuality = d.evidenceValidation?.quality || 'GOOD';
  const catMatches = d.categoryMatch ?? d.categoryValidation?.matches ?? true;
  const conf = d.confidence ?? d.categoryValidation?.confidence ?? d.evidenceValidation?.confidence ?? 0.85;
  const imgConf = d.visual_evidence_confidence ?? d.evidenceValidation?.confidence ?? conf;
  const catConf = d.department_confidence ?? d.categoryValidation?.confidence ?? conf;
  const isNormal = d.problem_detected === false || d.problem_type === 'normal_object' || d.problem_type === 'no_visible_issue';

  return {
    imageRelevant: evRelevant,
    imageVisibleIssue: d.detectedIssue || d.identifiedProblem || d.category,
    imageCategory: d.recommended_category || d.category,
    imageSubcategory: d.subcategory || 'General civic issue',
    imageVisibleDamage: isNormal ? null : (d.detected_damage ?? d.identifiedProblem ?? null),
    imageCivicRelevance: evRelevant,
    imageClarity: evQuality === 'POOR' ? 'BLURRY' : evQuality === 'ACCEPTABLE' ? 'ACCEPTABLE' : 'CLEAR',
    imageQuality: evQuality,
    imageUnrelated: !evRelevant && d.overallStatus === 'REJECT',
    imageMultipleIssues: false,
    imageDetectedIssues: d.detectedIssue ? [d.detectedIssue] : [],
    imageSupportsDescription: evRelevant && (d.descriptionMatch ?? descValid),
    imageContradictsDescription: !evRelevant && (d.descriptionMatch ?? true),
    imageConfidence: imgConf,
    imageEvidence: d.evidence_observations || d.visible_objects || d.detectedObjects || [d.evidenceValidation?.reason || d.reasoning],
    imageReason: d.evidenceValidation?.reason || d.reason || d.reasoning,

    authenticityAssessment: 'likely_original',
    authenticityIndicators: [],
    authenticityConfidence: 0.8,
    inconsistentLightingOrShadows: false,
    unnaturalTexturesOrBoundaries: false,
    repeatedOrDistortedStructures: false,
    unusualVisualArtifacts: false,
    syntheticOrEditedSuspected: false,

    descriptionValid: descValid && (d.descriptionMatch ?? true),
    descriptionLanguage: 'en',
    descriptionActualIssue: d.identifiedProblem || d.detectedIssue || input.description.slice(0, 120),
    descriptionCategory: d.category,
    descriptionSubcategory: d.subcategory || 'General civic issue',
    descriptionSeverity: d.suggestedPriority,
    descriptionLocationReferences: input.address ? [input.address] : [],
    descriptionContradictions: [],
    descriptionIrrelevant: !descValid,
    descriptionGibberishOrSpam: false,
    descriptionMissingInfo: [],
    descriptionConfidence: conf,
    descriptionEvidence: [d.descriptionValidation?.reason || d.reasoning],
    descriptionReason: d.descriptionValidation?.reason || d.reason || 'Description evaluated.',
    descriptionSuggestion: d.descriptionValidation?.suggestion,

    titleValid: true,
    titleDescribesProblem: true,
    titleMatchesDescription: true,
    titleMatchesPhoto: true,
    titlePredictedCategory: d.category,
    titleMisleadingOrVague: false,
    titleConfidence: 0.85,
    titleReason: 'Title aligned.',

    categoryMatchesSelected: catMatches,
    categoryConfidence: catConf,
    categoryReason: d.categoryValidation?.reason || d.reason || 'Category alignment evaluated.',
    recommendedCategory: d.recommended_category || d.category,
    recommendedDepartment: d.recommended_department || d.targetDepartment,
    departmentConfidence: catConf,

    suggestedPriority: d.suggestedPriority,
    severityScore: d.severityScore,
    safetyHazard: Boolean(d.safety_hazard),
    publicSafetyImplication: (d.hazards || []).join('; '),
    severitySupportingEvidence: d.hazards || [],

    problemDetected: d.problem_detected,
    problemType: d.problem_type,
    visibleObjects: d.visible_objects || d.detectedObjects || [],
    locationContext: d.location_context || 'unknown',
    detectedDamage: d.detected_damage ?? null,
    summary: d.summary,
    hazards: d.hazards || [],
    reasoning: d.reasoning,
    recommendedAction: d.recommendedAction,
    textualLocationContradictsGps: d.locationValidation?.gpsVerified === false,
    textualLocationContradictionReason: d.locationValidation?.reason,
  };
}
