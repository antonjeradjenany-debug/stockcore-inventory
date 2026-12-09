import { Router } from 'express';
import { authenticate } from '../middleware/authMiddleware';
import { authorizeRoles } from '../middleware/rbacMiddleware';
import { create, index } from '../controllers/stockAdjustmentController';

// Router for stock adjustment listing and creation endpoints
const router = Router();

// Require a valid authenticated user for all stock adjustment routes
router.use(authenticate);

// Allow all RBAC roles to view stock adjustment history, but restrict creation to admins
router.get('/', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'STAFF'), index);
router.post('/', authorizeRoles('SUPER_ADMIN', 'ADMIN'), create);

export default router;