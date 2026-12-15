import { Router } from 'express';
import {
  getCredentialSummary,
  getCredentials,
  createAdminCredential,
  updateAdminCredential,
  toggleAdminStatus,
  resetAdminCredentials,
  getCredentialAuditLogs,
} from '../controllers/credentialController';
import { authenticate } from '../middleware/auth';
import { requireRole } from '../middleware/roles';

const router = Router();
const requireSuperAdmin = requireRole('super_admin');

// All Apex credential endpoints are restricted strictly to Government Super Admin
router.get('/summary', authenticate, requireSuperAdmin, getCredentialSummary);
router.get('/', authenticate, requireSuperAdmin, getCredentials);
router.post('/', authenticate, requireSuperAdmin, createAdminCredential);
router.put('/:id', authenticate, requireSuperAdmin, updateAdminCredential);
router.patch('/:id/status', authenticate, requireSuperAdmin, toggleAdminStatus);
router.post('/:id/reset', authenticate, requireSuperAdmin, resetAdminCredentials);
router.get('/audit-logs', authenticate, requireSuperAdmin, getCredentialAuditLogs);

export default router;
