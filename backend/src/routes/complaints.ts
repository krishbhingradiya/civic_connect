import { Router } from 'express';
import {
  createComplaint,
  getComplaints,
  getComplaintById,
  getPublicComplaintStatus,
  updateComplaintStatus,
  assignOfficer,
  addComment,
  verifyResolution,
  upvoteComplaint,
  manualClassifyComplaint,
  manualRouteComplaint,
  getDepartmentComplaints,
} from '../controllers/complaintController';
import { authenticate, optionalAuthenticate } from '../middleware/auth';
import { requireStaff, requireAdmin, requireDepartmentAdmin } from '../middleware/roles';
import { upload } from '../middleware/upload';

const router = Router();

// Create complaint (Authenticated citizens)
router.post('/', authenticate, upload.any(), createComplaint);

// List complaints (Filtered, paginated; sanitized when unauthenticated)
router.get('/', optionalAuthenticate, getComplaints);

// Sanitized public tracking endpoint (no PII)
router.get('/public/:complaintNumber', getPublicComplaintStatus);

// Department-specific queue & dashboard stats
router.get('/department/:department', authenticate, requireDepartmentAdmin, getDepartmentComplaints);

// Private Detail view (Strictly authenticated & role/ownership-scoped)
router.get('/:id', authenticate, getComplaintById);

// Update status (Enforced by centralized lifecycle service)
router.post('/:id/status', authenticate, requireStaff, updateComplaintStatus);
router.put('/:id/status', authenticate, requireStaff, updateComplaintStatus);

// Manual Issue Classification (Municipal Admin / Super Admin only)
router.post('/:id/classify', authenticate, requireAdmin, manualClassifyComplaint);

// Route complaint to department (Municipal Admin / Super Admin only)
router.post('/:id/route', authenticate, requireAdmin, manualRouteComplaint);

// Assign worker (Department Officer, Municipal Admin, Super Admin only)
router.post('/:id/assign', authenticate, requireDepartmentAdmin, assignOfficer);

// Comments
router.post('/:id/comments', authenticate, addComment);

// Citizen verification & satisfaction feedback
router.post('/:id/verify', authenticate, verifyResolution);

// Upvote / Support existing complaint
router.post('/:id/upvote', authenticate, upvoteComplaint);

export default router;
