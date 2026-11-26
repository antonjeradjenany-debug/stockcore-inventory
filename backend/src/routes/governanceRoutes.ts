import { Router } from 'express';
import { authenticate } from '../middleware/authMiddleware';
import { authorizeRoles } from '../middleware/rbacMiddleware';
import {
  createManagedUser,
  listAuditLogs,
  listUsers,
  updateUserRole,
  updateUserStatus,
} from '../controllers/governanceController';

// Router for governance endpoints covering user administration and audit logs
const router = Router();

// Require authentication and restrict all governance routes to SUPER_ADMIN
router.use(authenticate, authorizeRoles('SUPER_ADMIN'));

// User management routes
router.get('/users', listUsers);
router.post('/users', createManagedUser);
router.patch('/users/:id/role', updateUserRole);
router.patch('/users/:id/status', updateUserStatus);

// Audit log inspection route
router.get('/audit-logs', listAuditLogs);

export default router;