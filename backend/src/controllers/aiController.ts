import crypto from 'crypto';
import { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { aiService, AIUnavailableError } from '../ai/aiService';
import { AIAnalysisResult } from '../ai/types';
import { checkIsGibberish, fallbackClassify } from '../ai/fallbackClassifier';
import { env } from '../config/env';
import { ValidationToken } from '../models/ValidationToken';
import { checkForDuplicates } from '../services/duplicateService';
import { ComplaintCategory } from '../types';
import {
  computeDescriptionHash,
  computeEvidenceHash,
  computeLocationHash,
  computeTitleHash,
  computeTokenHash,
  MAX_IMAGE_SIZE_BYTES,
  validateImageBufferSignature,
} from '../utils/mediaValidator';

const inFlightThreeWayValidations = new Map<string, Promise<AIAnalysisResult>>();

export async function classifyComplaint(req: Request, res: Response) {
  try {
    const {
      title,
      description,
      category,
      subcategory,
      mainCategoryLabel,
      otherCategoryText,
      voiceTranscript,
      problemImpact,
      problemSince,
      latitude,
      longitude,
      accuracy,
      address,
      wardId,
      evidenceMetadata,
      photoBase64,
      photos: bodyPhotos,
      clarificationResponse,
      clarificationAttempt,
      previousQuestions,
      previousAuditHistory,
    } = req.body;

    const effectiveText = String(description || voiceTranscript || '').trim();
    if (effectiveText.length > 5000) {
      return res.status(400).json({
        success: false,
        error: { code: 'PAYLOAD_TOO_LARGE', message: 'Description exceeds the 5,000 character limit.' },
      });
    }

    if (!effectiveText) {
      return res.status(400).json({
        success: false,
        error: { code: 'MISSING_DESCRIPTION', message: 'Please provide a complaint description before validating.' },
        data: {
          overallStatus: 'REJECT',
          threeWayStatus: 'REJECT',
          categoryMatch: false,
          descriptionMatch: false,
          imageMatch: false,
          reason: 'Description is required.',
          assessmentToken: null,
        },
      });
    }

    if (!req.user?._id) {
      return res.status(401).json({
        success: false,
        error: {
          code: 'AUTHENTICATION_REQUIRED',
          message: 'Please sign in to validate and submit a civic complaint.',
        },
      });
    }

    let parsedImpact: string[] = [];
    if (Array.isArray(problemImpact)) {
      parsedImpact = problemImpact;
    } else if (typeof problemImpact === 'string') {
      try {
        const p = JSON.parse(problemImpact);
        if (Array.isArray(p)) parsedImpact = p;
      } catch {
        if (problemImpact.trim()) parsedImpact = problemImpact.split(',').map((s) => s.trim()).filter(Boolean);
      }
    }

    let parsedEvidenceMeta: any = evidenceMetadata;
    if (typeof evidenceMetadata === 'string') {
      try {
        parsedEvidenceMeta = JSON.parse(evidenceMetadata);
      } catch {
        parsedEvidenceMeta = null;
      }
    }

    // Extract image buffers from multipart files or explicit base64 fields (never trust filenames)
    const photoBuffers: Array<{ buffer: Buffer; mimeType: string }> = [];
    let hasVideoOnlyUpload = false;

    if (req.files && Array.isArray(req.files) && req.files.length > 0) {
      for (const f of req.files) {
        const mime = String(f.mimetype || '').toLowerCase();
        if (mime.startsWith('video/')) {
          hasVideoOnlyUpload = true;
          continue;
        }
        if (mime.startsWith('audio/')) {
          continue;
        }
        if (!f.buffer || f.buffer.length === 0) {
          return res.status(400).json({
            success: false,
            error: { code: 'INVALID_IMAGE_EVIDENCE', message: 'Uploaded image file is empty.' },
            data: {
              overallStatus: 'REJECT',
              threeWayStatus: 'REJECT',
              categoryMatch: false,
              descriptionMatch: false,
              imageMatch: false,
              reason: 'Uploaded image file is empty.',
              assessmentToken: null,
            },
          });
        }
        if (f.buffer.length > MAX_IMAGE_SIZE_BYTES) {
          return res.status(400).json({
            success: false,
            error: { code: 'FILE_TOO_LARGE', message: 'Uploaded image exceeds the 10MB size limit.' },
            data: {
              overallStatus: 'REJECT',
              threeWayStatus: 'REJECT',
              categoryMatch: false,
              descriptionMatch: false,
              imageMatch: false,
              reason: 'Uploaded image exceeds 10MB limit.',
              assessmentToken: null,
            },
          });
        }
        const sigCheck = validateImageBufferSignature(f.buffer, mime);
        if (!sigCheck.valid || !sigCheck.detectedMime) {
          return res.status(400).json({
            success: false,
            error: {
              code: 'INVALID_IMAGE_EVIDENCE',
              message: sigCheck.reason || 'Uploaded file is not a valid photograph.',
            },
            data: {
              overallStatus: 'REJECT',
              threeWayStatus: 'REJECT',
              categoryMatch: false,
              descriptionMatch: false,
              imageMatch: false,
              reason: sigCheck.reason || 'Uploaded file is invalid or corrupted.',
              assessmentToken: null,
            },
          });
        }
        photoBuffers.push({ buffer: f.buffer, mimeType: sigCheck.detectedMime });
      }
    } else {
      const base64List: string[] = [];
      if (photoBase64 && typeof photoBase64 === 'string') {
        base64List.push(photoBase64);
      } else if (Array.isArray(bodyPhotos)) {
        for (const p of bodyPhotos) {
          if (typeof p === 'string') base64List.push(p);
        }
      }

      for (const rawItem of base64List) {
        let claimedMime: string | undefined;
        let b64Payload = rawItem;
        const match = rawItem.match(/^data:([^;]+)(?:;[^;]*)*?;base64,(.+)$/i);
        if (match) {
          claimedMime = match[1].trim().toLowerCase();
          b64Payload = match[2];
        }
        const buf = Buffer.from(b64Payload, 'base64');
        if (buf.length > MAX_IMAGE_SIZE_BYTES) {
          return res.status(400).json({
            success: false,
            error: { code: 'FILE_TOO_LARGE', message: 'Uploaded image exceeds the 10MB size limit.' },
            data: {
              overallStatus: 'REJECT',
              threeWayStatus: 'REJECT',
              imageMatch: false,
              assessmentToken: null,
            },
          });
        }
        const sigCheck = validateImageBufferSignature(buf, claimedMime);
        if (!sigCheck.valid || !sigCheck.detectedMime) {
          return res.status(400).json({
            success: false,
            error: {
              code: 'INVALID_IMAGE_EVIDENCE',
              message: sigCheck.reason || 'Uploaded image is invalid or corrupted.',
            },
            data: {
              overallStatus: 'REJECT',
              threeWayStatus: 'REJECT',
              categoryMatch: false,
              descriptionMatch: false,
              imageMatch: false,
              reason: sigCheck.reason || 'Uploaded image is invalid or corrupted.',
              assessmentToken: null,
            },
          });
        }
        photoBuffers.push({ buffer: buf, mimeType: sigCheck.detectedMime });
      }
    }

    // Reject missing photo (and never pretend image vision verified a video-only upload)
    if (photoBuffers.length === 0) {
      const msg = hasVideoOnlyUpload
        ? 'Photographic evidence (JPEG, PNG, or WebP) is required alongside video for automated AI visual verification.'
        : 'Please upload at least one clear photograph showing the reported civic issue.';
      return res.status(200).json({
        success: true,
        data: {
          overallStatus: hasVideoOnlyUpload ? 'REVIEW' : 'REJECT',
          threeWayStatus: hasVideoOnlyUpload ? 'REVIEW' : 'REJECT',
          categoryMatch: false,
          descriptionMatch: false,
          imageMatch: false,
          reason: msg,
          descriptionValidation: { valid: true, reason: 'Description provided.' },
          categoryValidation: { matches: false, confidence: 0, reason: 'Pending visual photo confirmation.' },
          evidenceValidation: {
            relevant: false,
            quality: 'POOR',
            confidence: 0,
            reason: msg,
            overallStatus: hasVideoOnlyUpload ? 'needs_attention' : 'rejected',
            allowSubmission: false,
          },
          corrections: [{ step: 2, field: 'evidence', issue: 'Photo Required', action: msg }],
          assessmentToken: null,
        },
      });
    }

    // Immediate pre-guard for gibberish or severely insufficient descriptions
    const wordCount = effectiveText.split(/\s+/).filter(Boolean).length;
    const gibberish = checkIsGibberish(effectiveText);
    if (gibberish.isGibberish || effectiveText.length < 8 || wordCount < 2) {
      const msg =
        gibberish.reason ||
        'Please write a meaningful description (at least 8 characters and 2 words) matching the civic issue.';
      return res.status(200).json({
        success: true,
        data: {
          overallStatus: 'REJECT',
          threeWayStatus: 'REJECT',
          categoryMatch: false,
          descriptionMatch: false,
          imageMatch: false,
          detectedIssue: 'invalid_description',
          confidence: 0,
          reason: msg,
          descriptionValidation: { valid: false, reason: msg, suggestion: 'Describe the issue and location clearly.' },
          categoryValidation: { matches: false, confidence: 0, reason: msg },
          evidenceValidation: {
            relevant: false,
            quality: 'POOR',
            confidence: 0,
            reason: 'Description is invalid or insufficient to verify against photographic evidence.',
            overallStatus: 'rejected',
            allowSubmission: false,
          },
          corrections: [{ step: 4, field: 'description', issue: 'Invalid Description', action: msg }],
          assessmentToken: null,
        },
      });
    }

    const latNum = latitude !== undefined && latitude !== null && latitude !== '' ? parseFloat(String(latitude)) : undefined;
    const lngNum = longitude !== undefined && longitude !== null && longitude !== '' ? parseFloat(String(longitude)) : undefined;
    const accNum = accuracy !== undefined && accuracy !== null && accuracy !== '' ? parseFloat(String(accuracy)) : undefined;

    const normalizedCategory = String(category || 'other').trim().toLowerCase();
    const cleanTitle = typeof title === 'string' ? title.trim().slice(0, 300) : '';
    const clarificationText = typeof clarificationResponse === 'string' ? clarificationResponse.trim() : '';
    const clarificationAttemptNum = Number(clarificationAttempt || 0) || 0;

    let parsedPrevQuestions: string[] = [];
    if (Array.isArray(previousQuestions)) {
      parsedPrevQuestions = previousQuestions.map(String);
    } else if (typeof previousQuestions === 'string' && previousQuestions.trim()) {
      try {
        const p = JSON.parse(previousQuestions);
        if (Array.isArray(p)) parsedPrevQuestions = p.map(String);
      } catch {
        parsedPrevQuestions = [];
      }
    }

    let parsedPrevHistory: any[] = [];
    if (Array.isArray(previousAuditHistory)) {
      parsedPrevHistory = previousAuditHistory;
    } else if (typeof previousAuditHistory === 'string' && previousAuditHistory.trim()) {
      try {
        const p = JSON.parse(previousAuditHistory);
        if (Array.isArray(p)) parsedPrevHistory = p;
      } catch {
        parsedPrevHistory = [];
      }
    }

    const descriptionHash = computeDescriptionHash(effectiveText);
    const titleHash = computeTitleHash(cleanTitle);
    const locationHash = computeLocationHash(
      !isNaN(latNum!) ? latNum : undefined,
      !isNaN(lngNum!) ? lngNum : undefined
    );
    const evidenceHash = computeEvidenceHash(photoBuffers.map((p) => p.buffer));
    const inFlightKey = `${req.user._id.toString()}:${normalizedCategory}:${titleHash}:${descriptionHash}:${locationHash}:${evidenceHash}:${clarificationText}`;

    let result: AIAnalysisResult;
    try {
      const existingPromise = inFlightThreeWayValidations.get(inFlightKey);
      if (existingPromise) {
        result = await existingPromise;
      } else {
        const validationPromise = aiService
          .validateSubmissionThreeWay({
            title: cleanTitle || undefined,
            description: effectiveText,
            category: normalizedCategory,
            subcategory,
            mainCategoryLabel,
            otherCategoryText,
            voiceTranscript,
            problemImpact: parsedImpact,
            problemSince: typeof problemSince === 'string' ? problemSince : undefined,
            latitude: !isNaN(latNum!) ? latNum : undefined,
            longitude: !isNaN(lngNum!) ? lngNum : undefined,
            accuracy: !isNaN(accNum!) ? accNum : undefined,
            address,
            wardId: typeof wardId === 'string' ? wardId : undefined,
            evidenceMetadata: parsedEvidenceMeta,
            photos: photoBuffers,
            strictThreeWay: true,
            clarificationResponse: clarificationText || undefined,
            clarificationAttempt: clarificationAttemptNum,
            previousQuestions: parsedPrevQuestions,
            previousAuditHistory: parsedPrevHistory,
          })
          .finally(() => {
            inFlightThreeWayValidations.delete(inFlightKey);
          });

        inFlightThreeWayValidations.set(inFlightKey, validationPromise);
        result = await validationPromise;
      }
    } catch (err: any) {
      // FAIL-CLOSED: AI outage, rate-limit, timeout, or schema error must NEVER grant an approval token
      const unavailableData =
        err instanceof AIUnavailableError
          ? { ...err.unavailableResult, assessmentToken: null }
          : {
              overallDecision: 'AI_UNAVAILABLE',
              recommendedAction: 'MANUAL_REVIEW',
              overallStatus: 'REVIEW',
              threeWayStatus: 'REVIEW',
              categoryMatch: false,
              descriptionMatch: false,
              imageMatch: false,
              reason: 'Verification service temporarily unavailable. Routed for manual review.',
              assessmentToken: null,
            };

      return res.status(503).json({
        success: false,
        error: {
          code: 'AI_VALIDATION_UNAVAILABLE',
          message:
            'Automated AI evidence validation is temporarily unavailable. Your complaint cannot be automatically approved until verification succeeds.',
        },
        data: unavailableData,
      });
    }

    // Proximity duplicate check if lat/lng coordinates are available
    let duplicateInfo: any = undefined;
    if (latNum !== undefined && lngNum !== undefined && !isNaN(latNum) && !isNaN(lngNum)) {
      const dupCheck = await checkForDuplicates(
        [lngNum, latNum],
        (normalizedCategory as ComplaintCategory) || 'other',
        req.user?._id,
        150,
        subcategory
      );
      if (dupCheck.isDuplicate && dupCheck.masterComplaintNumber) {
        duplicateInfo = {
          isDuplicate: true,
          masterComplaintId: dupCheck.masterComplaintId,
          masterComplaintNumber: dupCheck.masterComplaintNumber,
          masterComplaintTitle: dupCheck.masterComplaintTitle,
          masterComplaintStatus: dupCheck.masterComplaintStatus,
          masterComplaintDate: dupCheck.masterComplaintDate,
          nearbyCount: dupCheck.nearbyCount,
        };
      }
    }

    const strictThreeWayPass =
      result.overallDecision === 'VERIFIED' &&
      result.threeWayStatus === 'PASS' &&
      result.categoryMatch === true &&
      result.descriptionMatch === true &&
      result.imageMatch === true &&
      !result.requires_clarification &&
      !duplicateInfo?.isDuplicate;

    let assessmentToken: string | null = null;

    if (strictThreeWayPass) {
      const jti = crypto.randomUUID();
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000); // 15-minute short-lived single-use token

      assessmentToken = jwt.sign(
        {
          jti,
          userId: req.user._id.toString(),
          category: normalizedCategory,
          titleHash,
          locationHash,
          descriptionHash,
          evidenceHash,
          overallStatus: 'PASS',
        },
        env.JWT_SECRET,
        { expiresIn: '15m' }
      );

      await ValidationToken.create({
        jti,
        tokenHash: computeTokenHash(assessmentToken),
        userId: req.user._id,
        category: normalizedCategory,
        subcategory: typeof subcategory === 'string' ? subcategory.trim() : undefined,
        titleHash,
        locationHash,
        descriptionHash,
        evidenceHash,
        validationStatus: 'PASS',
        detectedIssue: result.detectedIssue || result.identifiedProblem,
        confidence: result.confidence,
        aiSnapshot: result,
        usedAt: null,
        expiresAt,
      });
    }

    const returnedStatus: 'PASS' | 'REJECT' | 'REVIEW' = duplicateInfo?.isDuplicate
      ? 'REJECT'
      : result.threeWayStatus || (result.overallStatus === 'PASS' ? 'PASS' : 'REVIEW');

    res.json({
      success: true,
      data: {
        ...result,
        overallStatus: returnedStatus,
        threeWayStatus: returnedStatus,
        duplicateInfo,
        analysis: result,
        assessmentToken,
        disclaimer: 'CivicConnect Strict Three-Way AI Consistency Gate.',
      },
    });
  } catch (error: any) {
    console.error('AI classification controller error:', error?.message);
    res.status(503).json({
      success: false,
      error: { code: 'AI_CLASSIFICATION_FAILED', message: 'AI validation could not be completed. Please retry.' },
      data: {
        overallStatus: 'REVIEW',
        threeWayStatus: 'REVIEW',
        assessmentToken: null,
      },
    });
  }
}

export async function analyzeResolution(req: Request, res: Response) {
  try {
    const {
      initialPhotoUrl,
      initialPhotoBase64,
      resolutionPhotoUrl,
      resolutionPhotoBase64,
      category,
      description,
      officerRemarks,
    } = req.body;

    const decodeBase64Photo = (raw?: string): Buffer | undefined => {
      if (!raw || typeof raw !== 'string') return undefined;
      const m = raw.match(/^data:([^;]+);base64,(.+)$/i);
      const payload = m ? m[2] : raw;
      const buf = Buffer.from(payload, 'base64');
      return buf.length > 0 && buf.length <= MAX_IMAGE_SIZE_BYTES ? buf : undefined;
    };

    const result = await aiService.verifyResolution({
      initialPhotoUrl,
      initialPhotoBuffer: decodeBase64Photo(initialPhotoBase64),
      resolutionPhotoUrl,
      resolutionPhotoBuffer: decodeBase64Photo(resolutionPhotoBase64),
      category: category || 'pothole',
      description: description || '',
      officerRemarks,
    });

    res.json({
      success: true,
      data: {
        verification: result,
        disclaimer: 'AI Advisory Verification — Subject to final citizen confirmation.',
      },
    });
  } catch (error: any) {
    console.error('AI resolution verification controller error:', error?.message);
    res.status(500).json({
      success: false,
      error: { code: 'AI_VERIFICATION_FAILED', message: 'AI resolution verification failed.' },
    });
  }
}

export async function transcribeVoiceAudio(req: Request, res: Response) {
  try {
    let audioBuffer: Buffer | null = null;
    let mimeType = 'audio/webm';

    if (req.file) {
      audioBuffer = req.file.buffer;
      mimeType = req.file.mimetype || 'audio/webm';
    } else if (req.body.audioBase64) {
      if (typeof req.body.audioBase64 !== 'string' || req.body.audioBase64.length > 15_000_000) {
        return res.status(400).json({
          success: false,
          error: { code: 'AUDIO_TOO_LARGE', message: 'Audio payload exceeds maximum allowed size.' },
        });
      }
      audioBuffer = Buffer.from(req.body.audioBase64, 'base64');
      mimeType = req.body.mimeType || 'audio/webm';
    }

    if (!audioBuffer || audioBuffer.length === 0) {
      return res.status(400).json({
        success: false,
        error: { code: 'MISSING_AUDIO', message: 'No audio stream or file provided.' },
      });
    }

    const rawLang = String(req.body.targetLanguage || req.body.language || 'en').trim().toLowerCase();
    const targetLanguage = ['en', 'hi', 'gu'].includes(rawLang) ? rawLang : 'en';

    const result = await aiService.transcribeAudio(
      audioBuffer,
      mimeType,
      targetLanguage
    );

    // Pass transcript through description & category validation preview without altering citizen's spoken words
    let voiceValidation: any = null;
    if (result.originalTranscript) {
      const catHint = typeof req.body.category === 'string' ? req.body.category : undefined;
      const preview = fallbackClassify(result.originalTranscript, catHint);
      voiceValidation = {
        descriptionValid: preview.descriptionValidation.valid,
        categoryMatches: preview.categoryValidation.matches,
        predictedCategory: preview.category,
        reason: preview.descriptionValidation.reason,
      };
    }

    res.json({
      success: true,
      data: {
        originalTranscript: result.originalTranscript,
        transcript: result.originalTranscript || result.transcript,
        translatedText: result.translatedText,
        detectedLanguage: result.detectedLanguage,
        voiceValidation,
        provider: result.provider,
        model: result.model,
        fallbackUsed: result.fallbackUsed,
      },
    });
  } catch (error: any) {
    console.error('Audio transcription controller error:', error?.message);
    res.status(500).json({
      success: false,
      error: { code: 'TRANSCRIPTION_FAILED', message: 'Voice transcription failed. Please type your description manually.' },
    });
  }
}

export async function translateComplaintText(req: Request, res: Response) {
  try {
    const { text, targetLanguage } = req.body;
    if (!text || typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({
        success: false,
        error: { code: 'MISSING_TEXT', message: 'Text to translate is required.' },
      });
    }
    if (text.length > 5000) {
      return res.status(400).json({
        success: false,
        error: { code: 'TEXT_TOO_LONG', message: 'Text to translate exceeds 5,000 characters.' },
      });
    }

    const safeLang = (['en', 'hi', 'gu'].includes(String(targetLanguage)) ? targetLanguage : 'en') as 'en' | 'hi' | 'gu';

    const translated = await aiService.translateText(
      text,
      safeLang
    );

    res.json({
      success: true,
      data: {
        translatedText: translated,
        targetLanguage: safeLang,
      },
    });
  } catch (error: any) {
    console.error('Translation controller error:', error?.message);
    res.status(500).json({
      success: false,
      error: { code: 'TRANSLATION_FAILED', message: 'Translation service is temporarily unavailable.' },
    });
  }
}
