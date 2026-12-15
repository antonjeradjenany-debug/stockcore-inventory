import { Router } from 'express';
import { authenticate } from '../middleware/authMiddleware';
import { authorizeRoles } from '../middleware/rbacMiddleware';
import {
  create,
  index,
  patchStatus,
  receive,
  show,
  summary,
} from '../controllers/purchaseOrderController';

const router = Router();

router.use(authenticate);

router.get('/summary', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'STAFF'), summary);
router.get('/', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'STAFF'), index);
router.get('/:id', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'STAFF'), show);

router.post('/', authorizeRoles('SUPER_ADMIN', 'ADMIN'), create);
router.patch('/:id/status', authorizeRoles('SUPER_ADMIN', 'ADMIN'), patchStatus);
router.post('/:id/receive', authorizeRoles('SUPER_ADMIN', 'ADMIN'), receive);

export default router;