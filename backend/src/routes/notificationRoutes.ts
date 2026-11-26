import { Router } from 'express';
import { authenticate } from '../middleware/authMiddleware';
import {
  listNotifications,
  markAllNotificationsAsRead,
  markNotificationAsRead,
  streamNotifications,
} from '../controllers/notificationController';

// Router for notification listing, read-state updates, and real-time SSE streaming
const router = Router();

// Require a valid authenticated user for all notification routes
router.use(authenticate);

// Notification retrieval and read-status endpoints
router.get('/', listNotifications);
router.patch('/read-all', markAllNotificationsAsRead);
router.patch('/:id/read', markNotificationAsRead);

// Real-time Server-Sent Events (SSE) stream endpoint
router.get('/stream', streamNotifications);

export default router;