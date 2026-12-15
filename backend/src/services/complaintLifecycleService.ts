import mongoose from 'mongoose';
import { Complaint, IComplaint } from '../models/Complaint';
import { ComplaintStatusHistory } from '../models/ComplaintStatusHistory';
import { IUser } from '../models/User';
import { ComplaintStatus, UserRole } from '../types';

export class LifecycleError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

/**
 * Canonical allowed state transitions for the CivicConnect complaint lifecycle.
 * Terminal states ('closed', 'rejected') cannot be transitioned out of via standard workflow.
 * 'resolved' can only move to 'closed' by admins.
 */
export const ALLOWED_STATUS_TRANSITIONS: Record<ComplaintStatus, ComplaintStatus[]> = {
  submitted: ['acknowledged', 'validated', 'routed', 'assigned', 'needs_manual_classification', 'rejected'],
  acknowledged: ['validated', 'routed', 'assigned', 'rejected'],
  needs_manual_classification: ['validated', 'routed', 'assigned', 'rejected'],
  validated: ['routed', 'assigned', 'rejected'],
  routed: ['assigned', 'reopened', 'rejected'],
  assigned: ['in_progress', 'assigned', 'reopened', 'rejected'],
  in_progress: ['in_progress', 'resolution_submitted', 'reopened'],
  resolution_submitted: ['verification_pending', 'resolved', 'reopened'],
  verification_pending: ['resolved', 'reopened'],
  reopened: ['assigned', 'in_progress', 'rejected'],
  resolved: ['closed'],
  closed: [],
  rejected: [],
};

export interface TransitionOptions {
  complaintId: mongoose.Types.ObjectId | string;
  toStatus: ComplaintStatus;
  actor: Pick<IUser, '_id' | 'role' | 'departmentId' | 'name'>;
  note?: string;
  milestone?: string;
  progressPercent?: number;
  evidencePhoto?: string;
  evidenceMedia?: string[];
  extraSet?: Record<string, any>;
  extraUnset?: Record<string, 1>;
  allowSameStatusProgress?: boolean;
}

const ADMIN_ROLES: UserRole[] = ['municipal_admin', 'super_admin'];
const DEPT_MANAGEMENT_ROLES: UserRole[] = ['department_officer', 'municipal_admin', 'super_admin'];
const WORKER_ROLES: UserRole[] = ['field_worker', 'field_officer'];

/**
 * Validates that the actor has permission to perform the requested status transition
 * on the given complaint, enforcing ownership and department scoping.
 */
export function assertTransitionAuthorization(
  complaint: IComplaint,
  toStatus: ComplaintStatus,
  actor: Pick<IUser, '_id' | 'role' | 'departmentId'>
): void {
  const role = actor.role;

  if (role === 'super_admin') {
    return;
  }

  // Citizens can only trigger 'resolved' or 'reopened' via citizen verification on their own complaint
  if (role === 'citizen') {
    if (!complaint.reportedBy.equals(actor._id)) {
      throw new LifecycleError(403, 'FORBIDDEN', 'Only the reporting citizen can verify or reopen this complaint.');
    }
    if (toStatus !== 'resolved' && toStatus !== 'reopened') {
      throw new LifecycleError(403, 'FORBIDDEN', 'Citizens cannot perform administrative status transitions.');
    }
    if (complaint.status !== 'resolution_submitted' && complaint.status !== 'verification_pending') {
      throw new LifecycleError(
        400,
        'VERIFICATION_NOT_READY',
        `Complaint cannot be verified while in '${complaint.status}' status. Resolution must be submitted first.`
      );
    }
    return;
  }

  // Field workers / field officers: strictly scoped to their own assigned complaints
  if (WORKER_ROLES.includes(role)) {
    const isAssigned = Boolean(complaint.assignedOfficerId && complaint.assignedOfficerId.equals(actor._id));
    if (!isAssigned) {
      throw new LifecycleError(403, 'FORBIDDEN_TASK_ACCESS', 'Access denied: You are not assigned to this complaint.');
    }
    if (toStatus !== 'in_progress' && toStatus !== 'resolution_submitted') {
      throw new LifecycleError(
        403,
        'FORBIDDEN_STATUS_TRANSITION',
        `Field workers cannot directly set complaint status to '${toStatus}'. Submit completion evidence for verification instead.`
      );
    }
    return;
  }

  // Department officers: scoped to their own department
  if (role === 'department_officer') {
    if (
      actor.departmentId &&
      complaint.departmentId &&
      !complaint.departmentId.equals(actor.departmentId)
    ) {
      throw new LifecycleError(
        403,
        'FORBIDDEN_DEPARTMENT_ACCESS',
        'You are not authorized to modify complaints outside your department.'
      );
    }
    // Department officers can assign, or move to verification_pending/reopened, but cannot bypass evidence for resolved
    if (toStatus === 'resolved') {
      throw new LifecycleError(
        403,
        'FORBIDDEN_STATUS_TRANSITION',
        'Department officers cannot directly resolve complaints without municipal/citizen verification.'
      );
    }
    return;
  }

  // Municipal admin
  if (ADMIN_ROLES.includes(role)) {
    return;
  }

  throw new LifecycleError(403, 'FORBIDDEN', `Role '${role}' is not authorized to update complaint status.`);
}

/**
 * Validates preconditions such as required completion evidence before resolution_submitted or resolved.
 */
export function assertTransitionPreconditions(
  complaint: IComplaint,
  toStatus: ComplaintStatus,
  extraSet?: Record<string, any>
): void {
  const currentStatus = complaint.status as ComplaintStatus;
  const allowed = ALLOWED_STATUS_TRANSITIONS[currentStatus] || [];

  if (!allowed.includes(toStatus)) {
    throw new LifecycleError(
      400,
      'INVALID_STATUS_TRANSITION',
      `Invalid status transition from '${currentStatus}' to '${toStatus}'.`
    );
  }

  // Completion evidence must exist before resolution_submitted or resolved
  if (toStatus === 'resolution_submitted' || toStatus === 'resolved') {
    const incomingEvidence = extraSet?.resolutionEvidence;
    const existingEvidence = complaint.resolutionEvidence;
    const evidence = incomingEvidence || existingEvidence;

    const hasMedia =
      Boolean(evidence?.photos && evidence.photos.length > 0) ||
      Boolean(evidence?.videos && evidence.videos.length > 0);

    if (!hasMedia) {
      throw new LifecycleError(
        400,
        'EVIDENCE_REQUIRED',
        `Cannot transition to '${toStatus}' without completion photo or video evidence.`
      );
    }
  }
}

/**
 * Atomically transitions a complaint's status using optimistic concurrency (matching current status),
 * records a chronological ComplaintStatusHistory entry, and manages resolution/reopen timestamps.
 */
export async function transitionComplaintStatus(options: TransitionOptions): Promise<{
  complaint: IComplaint;
  fromStatus: ComplaintStatus;
  toStatus: ComplaintStatus;
  historyEntry: any;
}> {
  const {
    complaintId,
    toStatus,
    actor,
    note,
    milestone,
    progressPercent,
    evidencePhoto,
    evidenceMedia,
    extraSet = {},
    extraUnset = {},
    allowSameStatusProgress = false,
  } = options;

  const complaint = await Complaint.findById(complaintId);
  if (!complaint) {
    throw new LifecycleError(404, 'COMPLAINT_NOT_FOUND', 'Complaint not found.');
  }

  const fromStatus = complaint.status as ComplaintStatus;

  assertTransitionAuthorization(complaint, toStatus, actor);

  if (!(allowSameStatusProgress && fromStatus === toStatus)) {
    assertTransitionPreconditions(complaint, toStatus, extraSet);
  }

  const now = new Date();
  const setFields: Record<string, any> = {
    status: toStatus,
    ...extraSet,
  };
  const unsetFields: Record<string, 1> = { ...extraUnset };

  if (toStatus === 'in_progress' && !complaint.workStartedAt) {
    setFields.workStartedAt = now;
  }
  if (progressPercent !== undefined) {
    setFields.latestProgressPercent = progressPercent;
  }
  if (toStatus === 'resolved') {
    setFields.resolvedAt = setFields.resolvedAt || now;
    setFields.latestProgressPercent = 100;
  }
  if (toStatus === 'closed') {
    setFields.closedAt = setFields.closedAt || now;
  }
  if (toStatus === 'reopened') {
    unsetFields.resolvedAt = 1;
    unsetFields.closedAt = 1;
  }

  const updateQuery: Record<string, any> = { $set: setFields };
  if (Object.keys(unsetFields).length > 0) {
    updateQuery.$unset = unsetFields;
  }

  // Atomic conditional update prevents concurrent transition race conditions
  const updatedComplaint = await Complaint.findOneAndUpdate(
    { _id: complaint._id, status: fromStatus },
    updateQuery,
    { new: true }
  );

  if (!updatedComplaint) {
    throw new LifecycleError(
      409,
      'CONCURRENT_STATUS_CONFLICT',
      `Complaint status was modified concurrently. Please refresh and retry.`
    );
  }

  const historyEntry = await ComplaintStatusHistory.create({
    complaintId: complaint._id,
    fromStatus,
    toStatus,
    changedBy: actor._id,
    note: note || `Status updated from ${fromStatus} to ${toStatus}`,
    evidencePhoto: evidencePhoto || (evidenceMedia && evidenceMedia[0]),
    evidenceMedia,
    milestone,
    progressPercent,
  });

  return {
    complaint: updatedComplaint,
    fromStatus,
    toStatus,
    historyEntry,
  };
}

export function isDepartmentManagementRole(role: UserRole): boolean {
  return DEPT_MANAGEMENT_ROLES.includes(role);
}
