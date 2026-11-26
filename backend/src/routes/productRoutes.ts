import { Router } from 'express';
import {
  create,
  getProduct,
  listProducts,
  remove,
  update,
} from '../controllers/productController';
import { authenticate } from '../middleware/authMiddleware';
import { authorizeRoles } from '../middleware/rbacMiddleware';

// Router for product catalog endpoints
const router = Router();

// Require a valid authenticated user for all product routes
router.use(authenticate);

// Read access for authenticated users
router.get('/', listProducts);
router.get('/:id', getProduct);

// Create and update access restricted to SUPER_ADMIN and ADMIN roles
router.post('/', authorizeRoles('SUPER_ADMIN', 'ADMIN'), create);
router.patch('/:id', authorizeRoles('SUPER_ADMIN', 'ADMIN'), update);

// Delete access restricted to SUPER_ADMIN only
router.delete('/:id', authorizeRoles('SUPER_ADMIN'), remove);

export default router;