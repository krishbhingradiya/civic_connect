import { z } from 'zod';
import { ComplaintCategory, ComplaintPriority } from '../types';

export type OverallDecisionStatus =
  | 'VERIFIED'
  | 'NEEDS_CORRECTION'
  | 'IMAGE_REVIEW'
  | 'IMAGE_AUTHENTICITY_REVIEW'
  | 'DESCRIPTION_REVIEW'
  | 'TITLE_MISMATCH'
  | 'CATEGORY_MISMATCH'
  | 'LOCATION_REVIEW'
  | 'MANUAL_REVIEW'
  | 'AI_UNAVAILABLE';

export type FactorStatus = 'PASS' | 'FAIL' | 'REVIEW' | 'UNAVAILABLE';
export type AuthenticityAssessment = 'likely_original' | 'suspicious' | 'inconclusive';
export type SeverityLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export const CorrectionItemSchema = z.object({
  step: z.number().int().min(1).max(5),
  field: z.string(),
  issue: z.string(),
  action: z.string(),
});

export type CorrectionItem = z.infer<typeof CorrectionItemSchema>;

export const DescriptionValidationSchema = z.object({
  valid: z.boolean(),
  reason: z.string(),
  suggestion: z.string().optional(),
});

export type DescriptionValidation = z.infer<typeof DescriptionValidationSchema>;

export const CategoryValidationSchema = z.object({
  matches: z.boolean(),
  confidence: z.number().min(0).max(1),
  reason: z.string(),
});

export type CategoryValidation = z.infer<typeof CategoryValidationSchema>;

export const EvidenceValidationSchema = z.object({
  relevant: z.boolean().default(true),
  quality: z.enum(['GOOD', 'ACCEPTABLE', 'POOR']).default('GOOD'),
  confidence: z.number().min(0).max(1).default(0.85),
  reason: z.string().default('Photographic evidence is relevant and authentic.'),
  // Compatibility fields
  overallStatus: z.enum(['valid', 'needs_attention', 'rejected']).default('valid'),
  isRelevant: z.boolean().default(true),
  isAcceptableQuality: z.boolean().default(true),
  syntheticRisk: z.enum(['low', 'medium', 'high']).default('low'),
  reasoning: z.string().default('Evidence verified as relevant photographic documentation.'),
  userMessage: z.string().default('Evidence verified successfully.'),
  allowSubmission: z.boolean().default(true),
});

export type EvidenceValidationParsed = z.infer<typeof EvidenceValidationSchema>;

export const LocationValidationSchema = z.object({
  gpsVerified: z.boolean().default(true),
  accuracy: z.number().default(10),
  reason: z.string().optional(),
});

export type LocationValidation = z.infer<typeof LocationValidationSchema>;

export const ImpactValidationSchema = z.object({
  consistent: z.boolean().default(true),
  reason: z.string().optional(),
});

export type ImpactValidation = z.infer<typeof ImpactValidationSchema>;

export const ProblemSinceValidationSchema = z.object({
  valid: z.boolean().default(true),
});

export type ProblemSinceValidation = z.infer<typeof ProblemSinceValidationSchema>;

/**
 * Raw provider multimodal extraction schema.
 * Providers analyze raw evidence independently and report structured observations;
 * final cross-validation decisions are enforced deterministically by CrossValidationEngine.
 */
export const RawMultimodalAnalysisSchema = z.object({
  // Image analysis
  imageRelevant: z.boolean(),
  imageVisibleIssue: z.string().min(1),
  imageCategory: z.string().min(1),
  imageSubcategory: z.string().optional().default('General civic issue'),
  imageVisibleDamage: z.string().nullable().optional(),
  imageCivicRelevance: z.boolean().optional(),
  imageClarity: z.enum(['CLEAR', 'ACCEPTABLE', 'BLURRY', 'DARK', 'OBSTRUCTED']).optional(),
  imageQuality: z.enum(['GOOD', 'ACCEPTABLE', 'POOR']).default('GOOD'),
  imageUnrelated: z.boolean().optional().default(false),
  imageMultipleIssues: z.boolean().optional().default(false),
  imageDetectedIssues: z.array(z.string()).optional().default([]),
  imageSupportsDescription: z.boolean().optional(),
  imageContradictsDescription: z.boolean().optional().default(false),
  imageConfidence: z.number().min(0).max(1),
  imageEvidence: z.array(z.string()).optional().default([]),
  imageReason: z.string().min(1),

  // Image authenticity indicators (advisory only)
  authenticityAssessment: z.enum(['likely_original', 'suspicious', 'inconclusive']).default('inconclusive'),
  authenticityIndicators: z.array(z.string()).optional().default([]),
  authenticityConfidence: z.number().min(0).max(1).optional().default(0.7),
  inconsistentLightingOrShadows: z.boolean().optional().default(false),
  unnaturalTexturesOrBoundaries: z.boolean().optional().default(false),
  repeatedOrDistortedStructures: z.boolean().optional().default(false),
  unusualVisualArtifacts: z.boolean().optional().default(false),
  syntheticOrEditedSuspected: z.boolean().optional().default(false),

  // Description analysis (supports Gujarati, Hindi, English)
  descriptionValid: z.boolean(),
  descriptionLanguage: z.enum(['en', 'hi', 'gu', 'mixed', 'unknown']).optional().default('en'),
  descriptionActualIssue: z.string().min(1),
  descriptionCategory: z.string().min(1),
  descriptionSubcategory: z.string().optional().default('General civic issue'),
  descriptionSeverity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).optional(),
  descriptionLocationReferences: z.array(z.string()).optional().default([]),
  descriptionContradictions: z.array(z.string()).optional().default([]),
  descriptionIrrelevant: z.boolean().optional().default(false),
  descriptionGibberishOrSpam: z.boolean().optional().default(false),
  descriptionMissingInfo: z.array(z.string()).optional().default([]),
  descriptionConfidence: z.number().min(0).max(1),
  descriptionEvidence: z.array(z.string()).optional().default([]),
  descriptionReason: z.string().min(1),
  descriptionSuggestion: z.string().optional(),

  // Title analysis
  titleValid: z.boolean().optional(),
  titleDescribesProblem: z.boolean().optional(),
  titleMatchesDescription: z.boolean().optional(),
  titleMatchesPhoto: z.boolean().optional(),
  titlePredictedCategory: z.string().optional(),
  titleMisleadingOrVague: z.boolean().optional().default(false),
  titleConfidence: z.number().min(0).max(1).optional().default(0.85),
  titleReason: z.string().optional(),

  // Category assessment
  categoryMatchesSelected: z.boolean(),
  categoryConfidence: z.number().min(0).max(1),
  categoryReason: z.string().min(1),
  recommendedCategory: z.string().optional(),
  recommendedDepartment: z.string().optional(),
  departmentConfidence: z.number().min(0).max(1).optional(),

  // Severity & Context-Aware Routing
  suggestedPriority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  severityScore: z.number().int().min(1).max(10),
  safetyHazard: z.boolean().optional().default(false),
  publicSafetyImplication: z.string().optional(),
  severitySupportingEvidence: z.array(z.string()).optional().default([]),

  // Context-aware 4-dimension fields
  problemDetected: z.boolean().optional(),
  problemType: z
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
  visibleObjects: z.array(z.string()).optional().default([]),
  locationContext: z.string().optional().default('unknown'),
  detectedDamage: z.string().nullable().optional(),
  summary: z.string().min(1),
  hazards: z.array(z.string()).optional().default([]),
  reasoning: z.string().min(1),
  recommendedAction: z.string().optional(),
  textualLocationContradictsGps: z.boolean().optional().default(false),
  textualLocationContradictionReason: z.string().optional(),
});

export type RawMultimodalAnalysis = z.infer<typeof RawMultimodalAnalysisSchema>;

export interface ProviderAttemptError {
  provider: 'gemini' | 'groq';
  code?: string;
  message: string;
  status?: number;
  retryable?: boolean;
  timestamp: string;
}

export interface ProviderMetadata {
  provider: 'gemini' | 'groq' | 'none';
  model: string;
  primaryProvider: 'gemini' | 'groq' | 'fallback';
  fallbackUsed: boolean;
  fallbackReason?: string;
  errors: ProviderAttemptError[];
  retryCount: number;
  timestamp: string;
}

export interface ImageAssessmentResult {
  status: FactorStatus;
  category: ComplaintCategory;
  subcategory: string;
  visibleIssue: string;
  visibleDamage: string | null;
  civicRelevance: boolean;
  clarity: 'CLEAR' | 'ACCEPTABLE' | 'BLURRY' | 'DARK' | 'OBSTRUCTED';
  quality: 'GOOD' | 'ACCEPTABLE' | 'POOR';
  isUnrelated: boolean;
  isDuplicate: boolean;
  duplicateComplaintNumber?: string;
  multipleIssuesDetected: boolean;
  detectedIssues: string[];
  supportsDescription: boolean;
  contradictsDescription: boolean;
  confidence: number;
  evidence: string[];
  reason: string;
}

export interface AuthenticityAssessmentResult {
  status: 'LIKELY_ORIGINAL' | 'SUSPICIOUS' | 'INCONCLUSIVE';
  authenticityAssessment: AuthenticityAssessment;
  indicators: string[];
  metadataAvailability: 'available' | 'partial' | 'unavailable';
  confidence: number;
  limitations: string[];
  provenanceVerified: boolean;
  editingSoftwareDetected?: string;
  hasEditingSoftware: boolean;
}

export interface DescriptionAssessmentResult {
  status: FactorStatus;
  originalDescription: string;
  language: 'en' | 'hi' | 'gu' | 'mixed' | 'unknown';
  actualIssue: string;
  category: ComplaintCategory;
  subcategory: string;
  severity: SeverityLevel;
  locationReferences: string[];
  contradictions: string[];
  isIrrelevant: boolean;
  isGibberishOrSpam: boolean;
  missingInformation: string[];
  confidence: number;
  evidence: string[];
  reason: string;
  suggestion?: string;
}

export interface TitleAssessmentResult {
  status: FactorStatus;
  providedTitle: string;
  wasProvided: boolean;
  describesProblem: boolean;
  matchesDescription: boolean;
  matchesPhoto: boolean;
  predictedCategory: ComplaintCategory;
  isMisleadingOrVague: boolean;
  confidence: number;
  reason: string;
}

export interface CategoryMatchAssessment {
  status: FactorStatus;
  selectedCategory: string;
  selectedSubcategory?: string;
  imagePredictedCategory: ComplaintCategory;
  descriptionPredictedCategory: ComplaintCategory;
  titlePredictedCategory?: ComplaintCategory;
  mismatches: string[];
  confidence: number;
  reason: string;
}

export interface GISLocationAssessment {
  status: FactorStatus;
  source: 'GIS';
  latitude?: number;
  longitude?: number;
  gpsValid: boolean;
  gpsAccuracyMeters?: number;
  accuracyAcceptable: boolean;
  pointInPolygon: boolean;
  wardMatched: boolean;
  wardId?: string;
  wardNumber?: number;
  wardName?: string;
  wardZone?: string;
  boundaryAmbiguous: boolean;
  distanceToBoundaryMeters?: number;
  textualLocationReferences: string[];
  locationContradiction: boolean;
  reason: string;
}

export interface SeverityAssessmentResult {
  level: SeverityLevel;
  score: number;
  supportingEvidence: string[];
  safetyHazard: boolean;
  publicSafetyImplication: string;
  consistent: boolean;
  downgradedFromCritical?: boolean;
}

export interface FailedFactorDetail {
  factor:
    | 'image'
    | 'authenticity'
    | 'description'
    | 'title'
    | 'category'
    | 'location'
    | 'ward'
    | 'severity'
    | 'voice'
    | 'duplicate'
    | 'ai_service';
  status: FactorStatus;
  evidence: string[];
  explanation: string;
  confidence: number;
  recommendedCorrection: string;
  questionNecessary: boolean;
}

export interface ClarificationQuestionItem {
  id: string;
  factor: FailedFactorDetail['factor'];
  question: string;
  actionHint: string;
  step: number;
}

export interface AuditHistoryEntry {
  timestamp: string;
  provider: 'gemini' | 'groq' | 'none';
  model: string;
  overallDecision: OverallDecisionStatus;
  failedFactors: string[];
  questionsAsked: string[];
  attempt: number;
}

export interface AIAnalysisInput {
  title?: string;
  description: string;
  category?: string;
  subcategory?: string;
  mainCategoryLabel?: string;
  otherCategoryText?: string;
  voiceTranscript?: string;
  problemImpact?: string[];
  problemSince?: string;
  latitude?: number;
  longitude?: number;
  accuracy?: number;
  address?: string;
  wardId?: string;
  evidenceMetadata?: any;
  strictThreeWay?: boolean;
  clarificationResponse?: string;
  clarificationAttempt?: number;
  previousQuestions?: string[];
  previousAuditHistory?: AuditHistoryEntry[];
  skipDuplicateCheck?: boolean;
  photos?: Array<{
    url?: string;
    buffer?: Buffer;
    mimeType?: string;
    originalName?: string;
  }>;
}

export interface AIAnalysisResult {
  // Standardized Section 9 Structured Output
  provider: 'gemini' | 'groq' | 'none';
  model: string;
  providerMetadata: ProviderMetadata;
  image: ImageAssessmentResult;
  description: DescriptionAssessmentResult;
  title: TitleAssessmentResult;
  categoryMatchAssessment: CategoryMatchAssessment;
  location: GISLocationAssessment;
  authenticity: AuthenticityAssessmentResult;
  severityAssessment: SeverityAssessmentResult;
  voice?: {
    provided: boolean;
    originalTranscript?: string;
    detectedLanguage?: 'en' | 'hi' | 'gu' | 'unknown';
    consistentWithDescription?: boolean;
    consistentWithCategory?: boolean;
  };
  overallDecision: OverallDecisionStatus;
  failedFactors: FailedFactorDetail[];
  questions: ClarificationQuestionItem[];
  questionNecessary: boolean;
  auditHistory: AuditHistoryEntry[];

  // Compatibility fields used across existing CitySync controllers, models, tests, and frontend
  overallStatus: 'PASS' | 'REJECT' | 'REVIEW' | 'NEEDS_CORRECTION' | 'REJECTED';
  threeWayStatus?: 'PASS' | 'REJECT' | 'REVIEW';
  categoryMatch?: boolean;
  descriptionMatch?: boolean;
  imageMatch?: boolean;
  detectedIssue?: string;
  reason?: string;
  descriptionValidation: {
    valid: boolean;
    reason: string;
    suggestion?: string;
  };
  categoryValidation: {
    matches: boolean;
    confidence: number;
    reason: string;
  };
  evidenceValidation: {
    relevant: boolean;
    quality: 'GOOD' | 'ACCEPTABLE' | 'POOR';
    confidence: number;
    reason: string;
    overallStatus?: 'valid' | 'needs_attention' | 'rejected';
    isRelevant?: boolean;
    isAcceptableQuality?: boolean;
    syntheticRisk?: 'low' | 'medium' | 'high';
    reasoning?: string;
    userMessage?: string;
    allowSubmission?: boolean;
  };
  locationValidation: {
    gpsVerified: boolean;
    accuracy: number;
    reason?: string;
  };
  impactValidation: {
    consistent: boolean;
    reason?: string;
  };
  problemSinceValidation: {
    valid: boolean;
  };
  identifiedProblem: string;
  suggestedPriority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  severityScore: number;
  targetDepartment: string;
  recommendedAction: string;
  corrections: CorrectionItem[];
  duplicateInfo?: {
    isDuplicate: boolean;
    masterComplaintId?: any;
    masterComplaintNumber?: string;
    masterComplaintTitle?: string;
    masterComplaintStatus?: string;
    masterComplaintDate?: Date;
    nearbyCount?: number;
  };

  // Legacy mappings
  category: ComplaintCategory;
  subcategory: string;
  severity: number;
  priority: ComplaintPriority;
  departmentSlug: string;
  summary: string;
  hazards: string[];
  confidence: number;
  reasoning: string;
  analysisMethod: string;
  detectedObjects: string[];

  // Deep 4-Dimension Visual & Context-Aware Analysis
  problem_detected: boolean;
  problem_type:
    | 'normal_object'
    | 'visible_damage'
    | 'possible_malfunction'
    | 'safety_hazard'
    | 'poor_maintenance'
    | 'unclear_evidence'
    | 'no_visible_issue';
  visible_objects: string[];
  location_context: string;
  detected_damage: string | null;
  safety_hazard: boolean;
  recommended_category: ComplaintCategory;
  recommended_department: string;
  problem_confidence: number;
  visual_evidence_confidence: number;
  department_confidence: number;
  requires_clarification: boolean;
  clarification_question: string | null;
  reasoning_summary: string;
  evidence_observations: string[];
}

export interface ResolutionVerificationInput {
  initialPhotoUrl?: string;
  initialPhotoBuffer?: Buffer;
  initialPhotoMimeType?: string;
  resolutionPhotoUrl?: string;
  resolutionPhotoBuffer?: Buffer;
  resolutionPhotoMimeType?: string;
  category: string;
  description: string;
  officerRemarks?: string;
}

export interface ResolutionVerificationResult {
  status: 'likely_resolved' | 'likely_not_resolved' | 'uncertain';
  confidence: number;
  reasoning: string;
  detectedChanges: string[];
  remainingProblems: string[];
  supportingEvidence: string[];
  recommendedAction: 'citizen_verification' | 'request_additional_evidence' | 'human_review' | 'rework_required';
  recommendation: 'citizen_verification' | 'admin_inspection' | 'rework_required';
  provider: 'gemini' | 'groq' | 'none';
  model: string;
  fallbackUsed: boolean;
  aiUnavailable?: boolean;
  errors?: ProviderAttemptError[];
}
