import { Router } from 'express';
import { authenticate } from '../middleware/authMiddleware';
import { authorizeRoles } from '../middleware/rbacMiddleware';
import { index } from '../controllers/auditLogController';

// Router for audit log retrieval endpoints
const router = Router();

// Require a valid authenticated user for all audit log routes
router.use(authenticate);

// Restrict audit log listing to SUPER_ADMIN and ADMIN roles
router.get('/', authorizeRoles('SUPER_ADMIN', 'ADMIN'), index);

export default router;