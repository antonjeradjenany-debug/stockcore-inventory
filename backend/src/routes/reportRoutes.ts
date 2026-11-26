import { Router } from 'express';
import { authenticate } from '../middleware/authMiddleware';
import { authorizeRoles } from '../middleware/rbacMiddleware';
import { summary } from '../controllers/reportController';

// Router for inventory and operational reporting endpoints
const router = Router();

// Require a valid authenticated user for all report routes
router.use(authenticate);

// Allow summary access across all authenticated RBAC roles
router.get('/summary', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'STAFF'), summary);

export default router;