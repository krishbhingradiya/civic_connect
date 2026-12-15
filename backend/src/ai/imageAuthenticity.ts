import { AuthenticityAssessment, AuthenticityAssessmentResult, RawMultimodalAnalysis } from './types';

export interface ExtractedImageMetadata {
  available: boolean;
  metadataAvailability: 'available' | 'partial' | 'unavailable';
  cameraMake?: string;
  cameraModel?: string;
  software?: string;
  hasEditingSoftware: boolean;
  hasSyntheticSoftwareTag: boolean;
  hasC2PAMarker: boolean;
  provenanceVerified: boolean;
  captureTimestamp?: Date;
  fileSizeBytes: number;
  mimeType: string;
  findings: string[];
}

const CAMERA_MAKE_REGEX = /(Apple|Samsung|Xiaomi|Google|OnePlus|Sony|Nikon|Canon|Motorola|Realme|Oppo|Vivo|Redmi|POCO|Nothing)/i;
const EDITING_SOFTWARE_REGEX = /(Photoshop|Adobe\s*Lightroom|Lightroom|GIMP|Canva|PicsArt|Snapseed|FaceTune|Remini)/i;
const SYNTHETIC_GENERATOR_REGEX = /(Midjourney|DALL-E|DALL·E|Stable\s*Diffusion|StableDiffusion|ComfyUI|Automatic1111|NovelAI|Adobe\s*Firefly|Firefly|Imagen|Flux)/i;

/**
 * Inspects image container bytes for EXIF, XMP, editing software, and content credential markers.
 * Missing EXIF is treated as neutral/standard for web/messaging uploads, never as proof of fakery.
 */
export function inspectImageMetadata(
  buffer: Buffer,
  mimeType: string,
  _originalName?: string
): ExtractedImageMetadata {
  const findings: string[] = [];
  let cameraMake: string | undefined;
  let software: string | undefined;
  let hasEditingSoftware = false;
  let hasSyntheticSoftwareTag = false;
  let hasC2PAMarker = false;
  let captureTimestamp: Date | undefined;
  let signalCount = 0;

  try {
    const scanWindow = buffer.subarray(0, Math.min(buffer.length, 131_072)).toString('latin1');

    const makeMatch = scanWindow.match(CAMERA_MAKE_REGEX);
    if (makeMatch) {
      cameraMake = makeMatch[1];
      signalCount++;
      findings.push(`Camera metadata detected (${cameraMake}).`);
    }

    const synthMatch = scanWindow.match(SYNTHETIC_GENERATOR_REGEX);
    if (synthMatch) {
      software = synthMatch[1];
      hasEditingSoftware = true;
      hasSyntheticSoftwareTag = true;
      signalCount++;
      findings.push(`Synthetic generation tool signature detected in metadata (${software}).`);
    } else {
      const editMatch = scanWindow.match(EDITING_SOFTWARE_REGEX);
      if (editMatch) {
        software = editMatch[1];
        hasEditingSoftware = true;
        signalCount++;
        findings.push(`Image editing software tag detected (${software}).`);
      }
    }

    const dateMatch = scanWindow.match(/(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/);
    if (dateMatch) {
      const year = parseInt(dateMatch[1], 10);
      const month = parseInt(dateMatch[2], 10) - 1;
      const day = parseInt(dateMatch[3], 10);
      const hour = parseInt(dateMatch[4], 10);
      const min = parseInt(dateMatch[5], 10);
      const sec = parseInt(dateMatch[6], 10);
      if (year >= 2000 && year <= 2100) {
        captureTimestamp = new Date(Date.UTC(year, month, day, hour, min, sec));
        signalCount++;
        findings.push(`EXIF capture timestamp found (${captureTimestamp.toISOString()}).`);
      }
    }

    // Check for C2PA / Content Credentials JUMBF container signature (detection only, NOT cryptographic signature verification)
    if (scanWindow.includes('c2pa') || scanWindow.includes('jumb')) {
      hasC2PAMarker = true;
      signalCount++;
      findings.push('Content credentials / C2PA marker bytes found (cryptographic chain not verified offline).');
    }

    if (signalCount === 0) {
      findings.push('EXIF metadata is unavailable or stripped (standard for web and messaging uploads).');
    }
  } catch {
    findings.push('Image metadata header could not be parsed.');
  }

  const metadataAvailability: 'available' | 'partial' | 'unavailable' =
    signalCount >= 2 ? 'available' : signalCount === 1 ? 'partial' : 'unavailable';

  return {
    available: signalCount > 0,
    metadataAvailability,
    cameraMake,
    software,
    hasEditingSoftware,
    hasSyntheticSoftwareTag,
    hasC2PAMarker,
    provenanceVerified: false, // Never claim cryptographic verification without full signature chain verification
    captureTimestamp,
    fileSizeBytes: buffer.length,
    mimeType,
    findings,
  };
}

/**
 * Combines file metadata and multimodal visual forensics into an honest, non-overclaiming authenticity assessment.
 * IMPORTANT:
 * - Missing EXIF alone NEVER flags a photo as suspicious.
 * - Suspicious indicators trigger IMAGE_AUTHENTICITY_REVIEW / human review, never automatic false accusations.
 */
export function assessImageAuthenticity(params: {
  metadata: ExtractedImageMetadata | null;
  rawAi: Pick<
    RawMultimodalAnalysis,
    | 'authenticityAssessment'
    | 'authenticityIndicators'
    | 'authenticityConfidence'
    | 'inconsistentLightingOrShadows'
    | 'unnaturalTexturesOrBoundaries'
    | 'repeatedOrDistortedStructures'
    | 'unusualVisualArtifacts'
    | 'syntheticOrEditedSuspected'
  >;
}): AuthenticityAssessmentResult {
  const { metadata, rawAi } = params;
  const indicators: string[] = [];

  if (rawAi.inconsistentLightingOrShadows) indicators.push('Inconsistent lighting or shadows observed');
  if (rawAi.unnaturalTexturesOrBoundaries) indicators.push('Unnatural textures or object boundaries observed');
  if (rawAi.repeatedOrDistortedStructures) indicators.push('Repeated or distorted structural patterns observed');
  if (rawAi.unusualVisualArtifacts) indicators.push('Unusual visual artifacts detected');
  if (Array.isArray(rawAi.authenticityIndicators)) {
    for (const ind of rawAi.authenticityIndicators) {
      if (ind && !indicators.includes(ind)) indicators.push(ind);
    }
  }

  if (metadata?.hasSyntheticSoftwareTag) {
    indicators.push(`Metadata contains synthetic generator tag: ${metadata.software}`);
  } else if (metadata?.hasEditingSoftware) {
    indicators.push(`Metadata contains image editing software tag: ${metadata.software}`);
  }

  const limitations: string[] = [
    'No automated detector can guarantee whether a photograph is genuine or AI-generated.',
  ];
  if (!metadata || metadata.metadataAvailability === 'unavailable') {
    limitations.push('EXIF metadata is unavailable or stripped; absence of metadata does not indicate manipulation.');
  }
  if (!metadata?.provenanceVerified) {
    limitations.push('Cryptographic provenance credentials (C2PA) were not cryptographically verified.');
  }

  // Determine honest assessment
  const visualSuspicionCount =
    (rawAi.inconsistentLightingOrShadows ? 1 : 0) +
    (rawAi.unnaturalTexturesOrBoundaries ? 1 : 0) +
    (rawAi.repeatedOrDistortedStructures ? 1 : 0) +
    (rawAi.unusualVisualArtifacts ? 1 : 0);

  let assessment: AuthenticityAssessment = rawAi.authenticityAssessment || 'inconclusive';

  if (metadata?.hasSyntheticSoftwareTag || rawAi.syntheticOrEditedSuspected || visualSuspicionCount >= 2) {
    assessment = 'suspicious';
  } else if (metadata?.hasEditingSoftware && assessment === 'likely_original') {
    assessment = 'suspicious';
  } else if (assessment === 'suspicious' && indicators.length === 0) {
    indicators.push('Visual authenticity cues warrant additional review or re-capture.');
  }

  // Missing metadata must NOT turn likely_original into suspicious
  if (
    assessment === 'likely_original' &&
    (!metadata || metadata.metadataAvailability === 'unavailable') &&
    indicators.length === 0
  ) {
    assessment = 'likely_original';
  }

  const status: AuthenticityAssessmentResult['status'] =
    assessment === 'suspicious'
      ? 'SUSPICIOUS'
      : assessment === 'likely_original'
      ? 'LIKELY_ORIGINAL'
      : 'INCONCLUSIVE';

  const confidence = Math.round(Math.min(1, Math.max(0, rawAi.authenticityConfidence ?? 0.7)) * 100) / 100;

  return {
    status,
    authenticityAssessment: assessment,
    indicators,
    metadataAvailability: metadata?.metadataAvailability || 'unavailable',
    confidence,
    limitations,
    provenanceVerified: false,
    editingSoftwareDetected: metadata?.software,
    hasEditingSoftware: Boolean(metadata?.hasEditingSoftware),
  };
}
