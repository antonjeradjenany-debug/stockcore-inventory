import { Router } from 'express';
import { authenticate } from '../middleware/authMiddleware';
import { authorizeRoles } from '../middleware/rbacMiddleware';
import {
  index,
  show,
  create,
  update,
  toggleActive,
} from '../controllers/supplierController';

const router = Router();

router.use(authenticate);

router.get('/', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'STAFF'), index);
router.get('/:id', authorizeRoles('SUPER_ADMIN', 'ADMIN', 'STAFF'), show);
router.post('/', authorizeRoles('SUPER_ADMIN', 'ADMIN'), create);
router.put('/:id', authorizeRoles('SUPER_ADMIN', 'ADMIN'), update);
router.patch('/:id/status', authorizeRoles('SUPER_ADMIN', 'ADMIN'), toggleActive);

export default router;