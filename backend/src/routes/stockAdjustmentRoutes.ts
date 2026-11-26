import { Router } from 'express';
import { authenticate } from '../middleware/authMiddleware';
import { authorizeRoles } from '../middleware/rbacMiddleware';
import { create, index } from '../controllers/stockAdjustmentController';

// Router for stock adjustment listing and creation endpoints
const router = Router();

// Require a valid authenticated user for all stock adjustment routes
router.use(authenticate);

// Allow stock adjustment read and create access across all RBAC roles
router.get('/', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'STAFF'), index);
router.post('/', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'STAFF'), create);

export default router;