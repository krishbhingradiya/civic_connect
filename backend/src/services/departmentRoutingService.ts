import mongoose from 'mongoose';
import { Department, IDepartment } from '../models/Department';
import { Complaint, IComplaint } from '../models/Complaint';
import { User, IUser } from '../models/User';
import { createNotification, emitToDepartment, emitToUser, emitToRole } from './notificationService';
import { transitionComplaintStatus, LifecycleError } from './complaintLifecycleService';
import { logAuditAction } from '../middleware/audit';
import { Request } from 'express';

const DEPARTMENT_DISPLAY_ALIASES: Record<string, string> = {
  'water & sanitation': 'SANITATION',
  'solid waste management & sanitation': 'SANITATION',
  'solid waste management': 'SANITATION',
  'sanitation': 'SANITATION',
  'roads & infrastructure': 'PUBLIC_WORKS',
  'roads & buildings / pwd': 'PUBLIC_WORKS',
  'public works': 'PUBLIC_WORKS',
  'public works department': 'PUBLIC_WORKS',
  'electrical & street lighting': 'STREET_LIGHTING',
  'street lighting': 'STREET_LIGHTING',
  'electrical': 'STREET_LIGHTING',
  'water supply': 'WATER_SUPPLY',
  'water supply department': 'WATER_SUPPLY',
  'drainage & sewerage': 'SEWERAGE',
  'drainage & sewerage department': 'SEWERAGE',
  'drainage & stormwater': 'SEWERAGE',
  'sewerage': 'SEWERAGE',
  'drainage': 'SEWERAGE',
  'parks, gardens & environment': 'PARKS_AND_GARDENS',
  'parks & gardens': 'PARKS_AND_GARDENS',
  'environment & parks': 'PARKS_AND_GARDENS',
  'traffic & road safety department': 'TRAFFIC_AND_ROADS',
  'traffic & road safety': 'TRAFFIC_AND_ROADS',
  'traffic & roads': 'TRAFFIC_AND_ROADS',
  'nodal / general grievance pool': 'OTHER',
  'other': 'OTHER',
};

/**
 * Resolves an active Department document from an ObjectId, code, slug, or display name.
 */
export async function resolveActiveDepartment(identifier: string): Promise<IDepartment> {
  const raw = (identifier || '').trim();
  if (!raw) {
    throw new LifecycleError(400, 'DEPARTMENT_REQUIRED', 'A valid department identifier is required.');
  }

  const orClauses: any[] = [
    { code: raw.toUpperCase() },
    { slug: raw.toLowerCase() },
    { name: new RegExp(`^${raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') },
  ];

  if (mongoose.Types.ObjectId.isValid(raw)) {
    orClauses.unshift({ _id: new mongoose.Types.ObjectId(raw) });
  }

  const aliasCode = DEPARTMENT_DISPLAY_ALIASES[raw.toLowerCase()];
  if (aliasCode) {
    orClauses.push({ code: aliasCode });
  }

  let dept = await Department.findOne({ $or: orClauses, isActive: true });
  if (!dept) {
    // Fallback: partial case-insensitive match on department name (e.g. "Solid Waste Management" -> "Solid Waste Management & Sanitation")
    const escaped = raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    dept = await Department.findOne({ name: new RegExp(escaped, 'i'), isActive: true });
  }
  if (!dept) {
    throw new LifecycleError(400, 'DEPARTMENT_NOT_FOUND', `Active department '${raw}' was not found.`);
  }
  return dept;
}

/**
 * Routes a complaint to a verified active Department, persists both departmentId and department code,
 * records history and audit log, and notifies ONLY the target department's officers after persistence.
 */
export async function routeComplaintToDepartment(input: {
  complaintId: string;
  departmentIdentifier: string;
  actor: IUser;
  note?: string;
  targetStatus?: 'validated' | 'routed';
  req?: Request;
}): Promise<{ complaint: IComplaint; department: IDepartment }> {
  const { complaintId, departmentIdentifier, actor, note, targetStatus = 'routed', req } = input;

  if (actor.role !== 'municipal_admin' && actor.role !== 'super_admin') {
    throw new LifecycleError(
      403,
      'FORBIDDEN_ROUTING',
      'Only Municipal Admins or Super Admins can route complaints to departments.'
    );
  }

  const dept = await resolveActiveDepartment(departmentIdentifier);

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

  const { complaint: updatedComplaint } = await transitionComplaintStatus({
    complaintId: complaint._id,
    toStatus: targetStatus,
    actor,
    note: note || `Routed to ${dept.name} (${dept.code})`,
    milestone: 'Department Assigned',
    extraSet: {
      departmentId: dept._id,
      department: dept.code,
      classificationStatus: 'MANUALLY_CLASSIFIED',
    },
    allowSameStatusProgress: complaint.status === targetStatus,
  });

  // Notify department officers of the assigned department AFTER persistence
  const deptOfficers = await User.find({
    departmentId: dept._id,
    isActive: true,
    role: 'department_officer',
  }).select('_id');

  await Promise.all(
    deptOfficers.map((officer) =>
      createNotification({
        userId: officer._id,
        type: 'department_assigned',
        title: `New ${dept.name} Complaint: ${updatedComplaint.complaintNumber}`,
        message: `Complaint ${updatedComplaint.complaintNumber} (${updatedComplaint.title}) has been routed to ${dept.name}.`,
        complaintId: updatedComplaint._id,
        complaintNumber: updatedComplaint.complaintNumber,
        actionUrl: `/admin/issues/${updatedComplaint._id}`,
      })
    )
  );

  emitToDepartment(dept._id.toString(), 'department:new_complaint', {
    complaintId: updatedComplaint._id,
    complaintNumber: updatedComplaint.complaintNumber,
    title: updatedComplaint.title,
    departmentCode: dept.code,
    departmentId: dept._id,
    priority: updatedComplaint.priority,
  });

  // Notify citizen
  if (updatedComplaint.reportedBy) {
    await createNotification({
      userId: updatedComplaint.reportedBy,
      type: 'department_assigned',
      title: `Department Assigned: ${updatedComplaint.complaintNumber}`,
      message: `Your complaint has been routed to ${dept.name}.`,
      complaintId: updatedComplaint._id,
      complaintNumber: updatedComplaint.complaintNumber,
      actionUrl: `/issues/${updatedComplaint._id}`,
    });

    emitToUser(updatedComplaint.reportedBy, 'complaint:status_changed', {
      complaintId: updatedComplaint._id,
      complaintNumber: updatedComplaint.complaintNumber,
      status: updatedComplaint.status,
      department: dept.name,
    });
  }

  emitToRole('municipal_admin', 'complaint:status_changed', {
    complaintId: updatedComplaint._id,
    complaintNumber: updatedComplaint.complaintNumber,
    status: updatedComplaint.status,
    department: dept.name,
  });

  if (req) {
    await logAuditAction({
      req,
      action: 'COMPLAINT_ROUTED_TO_DEPARTMENT',
      entityType: 'Complaint',
      entityId: updatedComplaint._id.toString(),
      details: {
        complaintNumber: updatedComplaint.complaintNumber,
        departmentId: dept._id.toString(),
        departmentCode: dept.code,
        departmentName: dept.name,
      },
    });
  }

  return { complaint: updatedComplaint, department: dept };
}
