import { Router } from 'express';
import { authenticate } from '../middleware/authMiddleware';
import { authorizeRoles } from '../middleware/rbacMiddleware';
import {
  listInventoryTransactions,
  recordInventoryTransaction,
} from '../controllers/inventoryController';

// Router for inventory transaction history and stock movement endpoints
const router = Router();

// Require authentication and restrict inventory transaction routes to SUPER_ADMIN and ADMIN
router.use(authenticate, authorizeRoles('SUPER_ADMIN', 'ADMIN'));

// Inventory transaction list and recording routes
router.get('/transactions', listInventoryTransactions);
router.post('/transactions', recordInventoryTransaction);

export default router;