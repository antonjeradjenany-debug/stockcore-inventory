import { Router } from 'express';
import {
  create,
  getCategory,
  listCategories,
  remove,
  update,
} from '../controllers/categoryController';
import { authenticate } from '../middleware/authMiddleware';
import { authorizeRoles } from '../middleware/rbacMiddleware';

// Router for category CRUD endpoints
const router = Router();

// Require a valid authenticated user for all category routes
router.use(authenticate);

// Read access for authenticated users
router.get('/', listCategories);
router.get('/:id', getCategory);

// Write and delete access restricted to SUPER_ADMIN and ADMIN roles
router.post('/', authorizeRoles('SUPER_ADMIN', 'ADMIN'), create);
router.patch('/:id', authorizeRoles('SUPER_ADMIN', 'ADMIN'), update);
router.delete('/:id', authorizeRoles('SUPER_ADMIN', 'ADMIN'), remove);

export default router;