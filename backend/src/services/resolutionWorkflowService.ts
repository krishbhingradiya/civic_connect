import fs from 'fs';
import path from 'path';
import mongoose from 'mongoose';
import { Complaint, IComplaint, IResolutionEvidence } from '../models/Complaint';
import { IUser } from '../models/User';
import { aiService } from '../ai/aiService';
import { createNotification, emitToUser, emitToRole } from './notificationService';
import { transitionComplaintStatus, LifecycleError } from './complaintLifecycleService';
import { processCompletionMedia } from './completionEvidenceService';
import { logAuditAction } from '../middleware/audit';
import { Request } from 'express';

/**
 * Safely loads the original complaint photo buffer for visual before/after comparison.
 * Only reads from local /uploads/ directory or trusted Cloudinary HTTPS URLs.
 */
async function loadOriginalComplaintPhotoBuffer(
  photoUrl?: string
): Promise<{ buffer: Buffer; mimeType: string } | null> {
  if (!photoUrl || typeof photoUrl !== 'string') return null;
  const trimmed = photoUrl.trim();
  try {
    if (trimmed.startsWith('/uploads/')) {
      const uploadsRoot = path.resolve(__dirname, '../../uploads');
      const relative = trimmed.replace(/^\/uploads\/+/, '');
      const fullPath = path.resolve(uploadsRoot, relative);
      if (!fullPath.startsWith(uploadsRoot + path.sep)) return null;
      if (fs.existsSync(fullPath)) {
        const buffer = await fs.promises.readFile(fullPath);
        const ext = path.extname(fullPath).toLowerCase();
        const mimeType = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
        return { buffer, mimeType };
      }
      return null;
    }

    if (trimmed.startsWith('https://res.cloudinary.com/')) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      const res = await fetch(trimmed, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) return null;
      const arr = await res.arrayBuffer();
      if (arr.byteLength === 0 || arr.byteLength > 10 * 1024 * 1024) return null;
      const mimeType = res.headers.get('content-type') || 'image/jpeg';
      return { buffer: Buffer.from(arr), mimeType };
    }
  } catch {
    // Non-blocking fallback: continue with available completion evidence
  }
  return null;
}

/**
 * Resolves a Complaint by MongoDB ObjectId or complaintNumber.
 */
export async function findComplaintOrThrow(idOrNumber: string): Promise<IComplaint> {
  let complaint: IComplaint | null = null;
  if (mongoose.Types.ObjectId.isValid(idOrNumber)) {
    complaint = await Complaint.findById(idOrNumber);
  }
  if (!complaint) {
    complaint = await Complaint.findOne({ complaintNumber: idOrNumber.toUpperCase() });
  }
  if (!complaint) {
    throw new LifecycleError(404, 'COMPLAINT_NOT_FOUND', 'Complaint not found.');
  }
  return complaint;
}

/**
 * Worker starts work on an assigned or reopened complaint.
 */
export async function workerStartWork(input: {
  complaintId: string;
  actor: IUser;
  note?: string;
  req?: Request;
}): Promise<IComplaint> {
  const complaint = await findComplaintOrThrow(input.complaintId);
  const { complaint: updated } = await transitionComplaintStatus({
    complaintId: complaint._id,
    toStatus: 'in_progress',
    actor: input.actor,
    milestone: 'Work Started',
    progressPercent: 10,
    note: input.note || `Field Worker ${input.actor.name} started on-site remediation work.`,
  });

  await createNotification({
    userId: updated.reportedBy,
    type: 'complaint_in_progress',
    title: `Work Started: ${updated.complaintNumber}`,
    message: `Field Worker ${input.actor.name} has started work on your complaint.`,
    complaintId: updated._id,
    complaintNumber: updated.complaintNumber,
    actionUrl: `/issues/${updated._id}`,
  });

  emitToUser(updated.reportedBy, 'complaint:status_changed', {
    complaintId: updated._id,
    complaintNumber: updated.complaintNumber,
    status: 'in_progress',
    worker: input.actor.name,
  });

  emitToRole('municipal_admin', 'complaint:status_changed', {
    complaintId: updated._id,
    complaintNumber: updated.complaintNumber,
    status: 'in_progress',
    worker: input.actor.name,
  });

  if (input.req) {
    await logAuditAction({
      req: input.req,
      action: 'WORKER_STARTED_WORK',
      entityType: 'Complaint',
      entityId: updated._id.toString(),
      details: { complaintNumber: updated.complaintNumber, workerId: input.actor._id.toString() },
    });
  }

  return updated;
}

/**
 * Worker submits structured intermediate progress update.
 */
export async function workerSubmitProgress(input: {
  complaintId: string;
  actor: IUser;
  description: string;
  milestone?: string;
  progressPercent?: number;
  files?: Express.Multer.File[];
  bodyPhotos?: any;
  req?: Request;
}): Promise<{ complaint: IComplaint; historyEntry: any }> {
  const complaint = await findComplaintOrThrow(input.complaintId);

  if (!input.description || !input.description.trim()) {
    throw new LifecycleError(400, 'PROGRESS_DESCRIPTION_REQUIRED', 'Progress description is required.');
  }

  if (!['assigned', 'in_progress', 'reopened'].includes(complaint.status)) {
    throw new LifecycleError(
      400,
      'INVALID_PROGRESS_STATE',
      `Cannot submit work progress while complaint is in '${complaint.status}' status.`
    );
  }

  let uploadedUrls: string[] = [];
  if ((input.files && input.files.length > 0) || input.bodyPhotos) {
    const media = await processCompletionMedia({
      files: input.files,
      bodyPhotos: input.bodyPhotos,
    });
    uploadedUrls = [...media.photos, ...media.videos];
  }

  const pct =
    input.progressPercent !== undefined
      ? Math.max(0, Math.min(99, Number(input.progressPercent)))
      : Math.min(90, Math.max(25, (complaint.latestProgressPercent || 10) + 25));

  const milestone = input.milestone || 'Work In Progress';

  const { complaint: updated, historyEntry } = await transitionComplaintStatus({
    complaintId: complaint._id,
    toStatus: 'in_progress',
    actor: input.actor,
    milestone,
    progressPercent: pct,
    note: input.description.trim(),
    evidenceMedia: uploadedUrls.length > 0 ? uploadedUrls : undefined,
    allowSameStatusProgress: true,
  });

  await createNotification({
    userId: updated.reportedBy,
    type: 'work_progress_updated',
    title: `Work Progress Update: ${updated.complaintNumber}`,
    message: `${milestone} (${pct}%): ${input.description.trim().slice(0, 120)}`,
    complaintId: updated._id,
    complaintNumber: updated.complaintNumber,
    actionUrl: `/issues/${updated._id}`,
  });

  emitToUser(updated.reportedBy, 'complaint:progress_updated', {
    complaintId: updated._id,
    complaintNumber: updated.complaintNumber,
    status: updated.status,
    milestone,
    progressPercent: pct,
    note: input.description.trim(),
  });

  emitToRole('municipal_admin', 'complaint:progress_updated', {
    complaintId: updated._id,
    complaintNumber: updated.complaintNumber,
    milestone,
    progressPercent: pct,
  });

  if (input.req) {
    await logAuditAction({
      req: input.req,
      action: 'WORKER_PROGRESS_UPDATED',
      entityType: 'Complaint',
      entityId: updated._id.toString(),
      details: { complaintNumber: updated.complaintNumber, milestone, progressPercent: pct },
    });
  }

  return { complaint: updated, historyEntry };
}

/**
 * Unified completion evidence submission for Field Workers / Field Officers.
 * Preserves previous attempts on rework and transitions to 'resolution_submitted'.
 */
export async function workerSubmitCompletionEvidence(input: {
  complaintId: string;
  actor: IUser;
  description: string;
  files?: Express.Multer.File[];
  bodyPhotos?: any;
  bodyVideos?: any;
  evidenceType?: 'LIVE_PHOTO' | 'LIVE_VIDEO';
  capturedLocation?: {
    latitude: number;
    longitude: number;
    accuracy?: number;
    address?: string;
    ward?: string;
  };
  req?: Request;
}): Promise<{ complaint: IComplaint; aiVerification: any }> {
  const complaint = await findComplaintOrThrow(input.complaintId);

  if (!['in_progress', 'assigned', 'reopened'].includes(complaint.status)) {
    throw new LifecycleError(
      400,
      'INVALID_STATUS_TRANSITION',
      `Cannot submit completion evidence while complaint is in '${complaint.status}' status.`
    );
  }

  const media = await processCompletionMedia({
    files: input.files,
    bodyPhotos: input.bodyPhotos,
    bodyVideos: input.bodyVideos,
  });

  if (media.photos.length === 0 && media.videos.length === 0) {
    throw new LifecycleError(
      400,
      'EVIDENCE_REQUIRED',
      'Live photo or video completion evidence is required.'
    );
  }

  const initialPhoto = await loadOriginalComplaintPhotoBuffer(complaint.photos?.[0]);

  let aiVerification: any = {
    confidence: 0,
    status: 'uncertain',
    reasoning: 'Pending human verification.',
    detectedChanges: [],
    remainingProblems: [],
    supportingEvidence: [],
    recommendedAction: 'human_review',
    recommendation: 'admin_inspection',
    provider: 'none',
    model: 'unavailable',
    fallbackUsed: false,
  };
  try {
    aiVerification = await aiService.verifyResolution({
      initialPhotoUrl: complaint.photos?.[0],
      initialPhotoBuffer: initialPhoto?.buffer,
      initialPhotoMimeType: initialPhoto?.mimeType,
      resolutionPhotoUrl: media.photos[0],
      resolutionPhotoBuffer: media.firstPhotoBuffer,
      category: complaint.category,
      description: complaint.description,
      officerRemarks: input.description,
    });
  } catch (err) {
    console.warn('AI resolution verification warning:', err);
  }

  const evidenceType =
    media.videos.length > 0 || input.evidenceType === 'LIVE_VIDEO' ? 'LIVE_VIDEO' : 'LIVE_PHOTO';

  const newEvidence: IResolutionEvidence = {
    photos: media.photos,
    videos: media.videos,
    evidenceType,
    description: input.description.trim() || 'Remediation completed on-site.',
    resolvedBy: input.actor._id,
    resolvedAt: new Date(),
    aiVerificationScore: aiVerification.confidence,
    aiVerificationStatus: aiVerification.status,
    aiVerificationReason: aiVerification.reasoning,
    capturedLocation: input.capturedLocation,
  };

  const nextAttemptNumber = (complaint.resolutionAttempts?.length || 0) + 1;
  const updatedAttempts = [
    ...(complaint.resolutionAttempts || []),
    { ...newEvidence, attemptNumber: nextAttemptNumber },
  ];

  const { complaint: updated } = await transitionComplaintStatus({
    complaintId: complaint._id,
    toStatus: 'resolution_submitted',
    actor: input.actor,
    milestone: 'Resolution Submitted',
    progressPercent: 95,
    note: `Completion evidence (Attempt #${nextAttemptNumber}) submitted by ${input.actor.name}: "${newEvidence.description}"`,
    evidencePhoto: media.photos[0] || media.videos[0],
    evidenceMedia: [...media.photos, ...media.videos],
    extraSet: {
      resolutionEvidence: newEvidence,
      resolutionAttempts: updatedAttempts,
    },
  });

  // Notify reporting citizen
  await createNotification({
    userId: updated.reportedBy,
    type: 'resolution_submitted',
    title: `Resolution Submitted: ${updated.complaintNumber}`,
    message: `Field Worker ${input.actor.name} submitted completion evidence. Awaiting verification.`,
    complaintId: updated._id,
    complaintNumber: updated.complaintNumber,
    actionUrl: `/issues/${updated._id}`,
  });

  emitToUser(updated.reportedBy, 'complaint:status_changed', {
    complaintId: updated._id,
    complaintNumber: updated.complaintNumber,
    status: 'resolution_submitted',
    resolutionEvidence: updated.resolutionEvidence,
  });

  emitToRole('municipal_admin', 'complaint:resolution_submitted', {
    complaintId: updated._id,
    complaintNumber: updated.complaintNumber,
    resolutionEvidence: updated.resolutionEvidence,
    aiVerification,
  });

  if (input.req) {
    await logAuditAction({
      req: input.req,
      action: 'RESOLUTION_EVIDENCE_SUBMITTED',
      entityType: 'Complaint',
      entityId: updated._id.toString(),
      details: {
        complaintNumber: updated.complaintNumber,
        attemptNumber: nextAttemptNumber,
        aiVerification: aiVerification.status,
      },
    });
  }

  return { complaint: updated, aiVerification };
}

/**
 * Municipal Admin reviews completion evidence:
 *  - 'approve' -> transitions to 'resolved' (requires completion evidence)
 *  - 'reject' / 'rework' -> preserves old evidence, records rejectionReason, transitions to 'reopened', notifies worker
 *  - 'request_more_info' -> transitions to 'verification_pending' or 'reopened' with reason
 */
export async function municipalReviewCompletion(input: {
  complaintId: string;
  actor: IUser;
  decision: 'approve' | 'reject' | 'request_more_info';
  remarks: string;
  req?: Request;
}): Promise<IComplaint> {
  const complaint = await findComplaintOrThrow(input.complaintId);

  if (input.actor.role !== 'municipal_admin' && input.actor.role !== 'super_admin') {
    throw new LifecycleError(
      403,
      'FORBIDDEN_VERIFICATION',
      'Only Municipal Admins or Super Admins can approve or reject completion evidence.'
    );
  }

  const cleanRemarks = (input.remarks || '').trim();
  if ((input.decision === 'reject' || input.decision === 'request_more_info') && cleanRemarks.length < 5) {
    throw new LifecycleError(
      400,
      'REJECTION_REASON_REQUIRED',
      'A clear rejection/rework reason (at least 5 characters) is mandatory.'
    );
  }

  const now = new Date();
  const attempts = [...(complaint.resolutionAttempts || [])];
  if (attempts.length > 0) {
    const lastIdx = attempts.length - 1;
    attempts[lastIdx] = {
      ...attempts[lastIdx],
      decision:
        input.decision === 'approve'
          ? 'approved'
          : input.decision === 'reject'
          ? 'rejected'
          : 'more_info_requested',
      reviewedBy: input.actor._id,
      reviewedAt: now,
      rejectionReason: input.decision === 'approve' ? undefined : cleanRemarks,
    };
  }

  if (input.decision === 'approve') {
    const { complaint: updated } = await transitionComplaintStatus({
      complaintId: complaint._id,
      toStatus: 'resolved',
      actor: input.actor,
      milestone: 'Resolved',
      progressPercent: 100,
      note: cleanRemarks || 'Completion evidence verified and approved by Municipal Administration.',
      extraSet: {
        resolutionAttempts: attempts,
      },
    });

    await createNotification({
      userId: updated.reportedBy,
      type: 'complaint_resolved',
      title: `Complaint Resolved: ${updated.complaintNumber}`,
      message: `Your complaint ${updated.complaintNumber} has been verified and resolved.`,
      complaintId: updated._id,
      complaintNumber: updated.complaintNumber,
      actionUrl: `/issues/${updated._id}`,
    });

    if (updated.assignedOfficerId) {
      await createNotification({
        userId: updated.assignedOfficerId,
        type: 'completion_verified',
        title: `Resolution Approved: ${updated.complaintNumber}`,
        message: `Municipal Administration approved your completion evidence for ${updated.complaintNumber}.`,
        complaintId: updated._id,
        complaintNumber: updated.complaintNumber,
        actionUrl: `/field-worker/challenges/${updated._id}`,
      });
    }

    emitToUser(updated.reportedBy, 'complaint:status_changed', {
      complaintId: updated._id,
      complaintNumber: updated.complaintNumber,
      status: 'resolved',
    });
    emitToRole('municipal_admin', 'complaint:resolved', {
      complaintId: updated._id,
      complaintNumber: updated.complaintNumber,
    });

    if (input.req) {
      await logAuditAction({
        req: input.req,
        action: 'RESOLUTION_APPROVED',
        entityType: 'Complaint',
        entityId: updated._id.toString(),
        details: { complaintNumber: updated.complaintNumber, remarks: cleanRemarks },
      });
    }

    return updated;
  }

  // Reject or Request More Info -> Reopen for rework (preserve old evidence!)
  const { complaint: updated } = await transitionComplaintStatus({
    complaintId: complaint._id,
    toStatus: 'reopened',
    actor: input.actor,
    milestone: input.decision === 'reject' ? 'Resolution Rejected - Rework Required' : 'More Information Requested',
    progressPercent: 50,
    note: `${input.decision === 'reject' ? 'Resolution rejected' : 'More info requested'}: ${cleanRemarks}`,
    extraSet: {
      resolutionAttempts: attempts,
      lastRejectionReason: cleanRemarks,
      lastRejectedAt: now,
      lastRejectedBy: input.actor._id,
    },
  });

  if (updated.assignedOfficerId) {
    await createNotification({
      userId: updated.assignedOfficerId,
      type: 'resolution_rejected',
      title: `Rework Required: ${updated.complaintNumber}`,
      message: `Completion evidence was returned for rework: "${cleanRemarks}"`,
      complaintId: updated._id,
      complaintNumber: updated.complaintNumber,
      actionUrl: `/field-worker/challenges/${updated._id}`,
    });
    emitToUser(updated.assignedOfficerId, 'complaint:reopened', {
      complaintId: updated._id,
      complaintNumber: updated.complaintNumber,
      reason: cleanRemarks,
    });
  }

  await createNotification({
    userId: updated.reportedBy,
    type: 'complaint_reopened',
    title: `Rework Initiated: ${updated.complaintNumber}`,
    message: `Municipal review requested rework on ${updated.complaintNumber}: "${cleanRemarks}"`,
    complaintId: updated._id,
    complaintNumber: updated.complaintNumber,
    actionUrl: `/issues/${updated._id}`,
  });

  emitToUser(updated.reportedBy, 'complaint:status_changed', {
    complaintId: updated._id,
    complaintNumber: updated.complaintNumber,
    status: 'reopened',
    reason: cleanRemarks,
  });

  if (input.req) {
    await logAuditAction({
      req: input.req,
      action: 'RESOLUTION_REJECTED_FOR_REWORK',
      entityType: 'Complaint',
      entityId: updated._id.toString(),
      details: { complaintNumber: updated.complaintNumber, reason: cleanRemarks },
    });
  }

  return updated;
}
