import mongoose from 'mongoose';
import { Complaint, IComplaint } from '../models/Complaint';
import { ComplaintAssignment } from '../models/ComplaintAssignment';
import { Department } from '../models/Department';
import { User, IUser } from '../models/User';
import { createNotification, emitToUser, emitToRole } from './notificationService';
import { transitionComplaintStatus, LifecycleError } from './complaintLifecycleService';
import { resolveActiveDepartment } from './departmentRoutingService';
import { logAuditAction } from '../middleware/audit';
import { Request } from 'express';

const ASSIGNABLE_WORKER_ROLES = new Set(['field_worker', 'field_officer']);
const ASSIGNER_ROLES = new Set(['department_officer', 'municipal_admin', 'super_admin']);

export interface AssignWorkerInput {
  complaintId: string;
  workerId: string;
  actor: IUser;
  instructions?: string;
  departmentOverride?: string;
  req?: Request;
}

/**
 * Shared, authoritative worker assignment & reassignment service.
 * Enforces:
 *  - Caller role authorization & department scoping
 *  - Target worker existence, active status, valid worker role, and department membership
 *  - ComplaintAssignment history preservation (isCurrent tracking)
 *  - Valid status transition & ComplaintStatusHistory logging
 *  - Single notification delivery (no duplicate notification:new events)
 */
export async function assignWorkerToComplaint(input: AssignWorkerInput): Promise<{
  complaint: IComplaint;
  worker: IUser;
  assignment: any;
  isReassignment: boolean;
}> {
  const { complaintId, workerId, actor, instructions, departmentOverride, req } = input;

  if (!ASSIGNER_ROLES.has(actor.role)) {
    throw new LifecycleError(
      403,
      'FORBIDDEN_ASSIGNMENT',
      'Only authorized Department Officers, Municipal Admins, or Super Admins can assign workers.'
    );
  }

  let complaint: IComplaint | null = null;
  if (mongoose.Types.ObjectId.isValid(complaintId)) {
    complaint = await Complaint.findById(complaintId);
  }
  if (!complaint) {
    complaint = await Complaint.findOne({ complaintNumber: complaintId.toUpperCase() });
  }
  if (!complaint) {
    throw new LifecycleError(404, 'COMPLAINT_NOT_FOUND', 'Complaint not found.');
  }

  if (['resolved', 'closed', 'rejected'].includes(complaint.status)) {
    throw new LifecycleError(
      400,
      'INVALID_COMPLAINT_STATE',
      `Cannot assign a worker to a complaint that is '${complaint.status}'.`
    );
  }

  // Department Officer scoping: can only assign complaints in their own department
  if (actor.role === 'department_officer' && actor.departmentId) {
    if (complaint.departmentId && !complaint.departmentId.equals(actor.departmentId)) {
      throw new LifecycleError(
        403,
        'FORBIDDEN_DEPARTMENT_ACCESS',
        'Department officers can only assign workers to complaints within their own department.'
      );
    }
  }

  // Resolve target worker
  if (!mongoose.Types.ObjectId.isValid(workerId)) {
    throw new LifecycleError(400, 'INVALID_WORKER_ID', 'A valid field worker ObjectId is required.');
  }
  const worker = await User.findById(workerId);
  if (!worker) {
    throw new LifecycleError(404, 'WORKER_NOT_FOUND', 'Target field worker account not found.');
  }
  if (!ASSIGNABLE_WORKER_ROLES.has(worker.role)) {
    throw new LifecycleError(
      400,
      'INVALID_WORKER_ROLE',
      `User '${worker.name}' has role '${worker.role}' and cannot be assigned as a field worker.`
    );
  }
  if (!worker.isActive) {
    throw new LifecycleError(400, 'WORKER_INACTIVE', `Cannot assign tasks to inactive worker '${worker.name}'.`);
  }

  // Resolve department consistency
  let targetDepartmentId = complaint.departmentId;
  let targetDepartmentCode = complaint.department;

  if (departmentOverride) {
    const deptDoc = await resolveActiveDepartment(departmentOverride);
    targetDepartmentId = deptDoc._id;
    targetDepartmentCode = deptDoc.code;
  }

  // Enforce department membership match when complaint already has a departmentId
  if (targetDepartmentId) {
    if (!worker.departmentId || !worker.departmentId.equals(targetDepartmentId)) {
      throw new LifecycleError(
        400,
        'WORKER_DEPARTMENT_MISMATCH',
        `Field worker '${worker.name}' does not belong to the complaint's assigned department.`
      );
    }
  } else if (worker.departmentId) {
    const workerDept = await Department.findById(worker.departmentId);
    if (workerDept) {
      targetDepartmentId = workerDept._id;
      targetDepartmentCode = workerDept.code;
    }
  }

  const isReassignment = Boolean(complaint.assignedOfficerId && !complaint.assignedOfficerId.equals(worker._id));
  const assignmentReason = (instructions || '').trim() || (isReassignment ? 'Worker reassigned' : 'Administrative dispatch');

  const extraSet: Record<string, any> = {
    assignedOfficerId: worker._id,
  };
  if (targetDepartmentId) extraSet.departmentId = targetDepartmentId;
  if (targetDepartmentCode) extraSet.department = targetDepartmentCode;

  const { complaint: updatedComplaint } = await transitionComplaintStatus({
    complaintId: complaint._id,
    toStatus: 'assigned',
    actor,
    note: `${isReassignment ? 'Reassigned' : 'Assigned'} to Field Worker ${worker.name} (${worker.badgeNumber || 'Badge N/A'}). ${assignmentReason}`,
    milestone: isReassignment ? 'Work Reassigned' : 'Assigned',
    extraSet,
    allowSameStatusProgress: complaint.status === 'assigned',
  });

  // Preserve assignment history
  await ComplaintAssignment.updateMany(
    { complaintId: complaint._id, isCurrent: true },
    { $set: { isCurrent: false } }
  );

  const assignment = await ComplaintAssignment.create({
    complaintId: complaint._id,
    departmentId: targetDepartmentId || worker.departmentId,
    officerId: worker._id,
    assignedBy: actor._id,
    assignmentReason,
    isCurrent: true,
  });

  // Single notification to worker (createNotification already emits notification:new)
  await createNotification({
    userId: worker._id,
    type: 'complaint_assigned',
    title: `Task Assigned: ${updatedComplaint.complaintNumber}`,
    message: `${updatedComplaint.title} has been assigned to you. ${assignmentReason}`,
    complaintId: updatedComplaint._id,
    complaintNumber: updatedComplaint.complaintNumber,
    actionUrl: `/field-worker/challenges/${updatedComplaint._id}`,
  });

  emitToUser(worker._id, 'complaint:assigned', {
    complaintId: updatedComplaint._id,
    complaintNumber: updatedComplaint.complaintNumber,
    title: updatedComplaint.title,
    category: updatedComplaint.category,
    priority: updatedComplaint.priority,
    location: updatedComplaint.location,
    assignedBy: actor.name,
  });

  // Notify reporting citizen
  if (updatedComplaint.reportedBy && !updatedComplaint.reportedBy.equals(actor._id)) {
    await createNotification({
      userId: updatedComplaint.reportedBy,
      type: 'complaint_assigned',
      title: `Field Worker Assigned: ${updatedComplaint.complaintNumber}`,
      message: `${worker.name} (${worker.badgeNumber || 'Field Officer'}) has been assigned to resolve your complaint.`,
      complaintId: updatedComplaint._id,
      complaintNumber: updatedComplaint.complaintNumber,
      actionUrl: `/issues/${updatedComplaint._id}`,
    });

    emitToUser(updatedComplaint.reportedBy, 'complaint:status_changed', {
      complaintId: updatedComplaint._id,
      complaintNumber: updatedComplaint.complaintNumber,
      status: 'assigned',
      officer: worker.name,
    });
  }

  emitToRole('municipal_admin', 'complaint:status_changed', {
    complaintId: updatedComplaint._id,
    complaintNumber: updatedComplaint.complaintNumber,
    status: 'assigned',
    officer: worker.name,
  });

  if (req) {
    await logAuditAction({
      req,
      action: isReassignment ? 'WORKER_REASSIGNED' : 'WORKER_ASSIGNED',
      entityType: 'Complaint',
      entityId: updatedComplaint._id.toString(),
      details: {
        complaintNumber: updatedComplaint.complaintNumber,
        workerId: worker._id.toString(),
        workerName: worker.name,
        departmentId: targetDepartmentId?.toString(),
        assignmentReason,
      },
    });
  }

  return {
    complaint: updatedComplaint,
    worker,
    assignment,
    isReassignment,
  };
}
