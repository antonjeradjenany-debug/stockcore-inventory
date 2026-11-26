import { Request, Response, NextFunction } from 'express';
import { pool } from '../config/db';
import { addSseClient, removeSseClient } from '../services/notificationStreamService';

// Regex to validate standard UUID v1–v5 identifiers
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * GET /notifications
 * Retrieves recent notifications for the authenticated user along with their unread count.
 */
export async function listNotifications(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    // Ensure a valid authenticated user ID is present
    const userId = String(req.user?.id ?? '').trim();
    if (!UUID_REGEX.test(userId)) {
      res.status(401).json({ message: 'Unauthorized user context' });
      return;
    }

    // Parse pagination limit and cap it between 1 and 100
    const limitRaw = Number(req.query.limit || 30);
    const limit =
      Number.isInteger(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 100) : 30;

    // Fetch the user's most recent notifications
    const listRes = await pool.query(
      `SELECT
         n.id,
         n.recipient_user_id,
         n.type,
         n.title,
         n.message,
         n.entity_type,
         n.entity_id,
         n.is_read,
         n.read_at,
         n.created_at
       FROM notifications n
       WHERE n.recipient_user_id = $1
       ORDER BY n.created_at DESC
       LIMIT $2`,
      [userId, limit]
    );

    // Count total unread notifications for badge display
    const unreadRes = await pool.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count
       FROM notifications n
       WHERE n.recipient_user_id = $1 AND n.is_read = FALSE`,
      [userId]
    );

    res.status(200).json({
      notifications: listRes.rows,
      unreadCount: Number(unreadRes.rows[0]?.count ?? 0),
    });
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /notifications/:id/read
 * Marks a single notification belonging to the current user as read.
 */
export async function markNotificationAsRead(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = String(req.user?.id ?? '').trim();
    const notificationId = String(req.params.id ?? '').trim();

    if (!UUID_REGEX.test(userId)) {
      res.status(401).json({ message: 'Unauthorized user context' });
      return;
    }

    if (!UUID_REGEX.test(notificationId)) {
      res.status(400).json({ message: 'Valid notification ID is required' });
      return;
    }

    // Scope the update to both notification ID and recipient_user_id for ownership safety
    const updated = await pool.query(
      `UPDATE notifications
       SET is_read = TRUE,
           read_at = COALESCE(read_at, NOW())
       WHERE id = $1 AND recipient_user_id = $2
       RETURNING id, recipient_user_id, is_read, read_at`,
      [notificationId, userId]
    );

    if (updated.rows.length === 0) {
      res.status(404).json({ message: 'Notification not found' });
      return;
    }

    res.status(200).json({
      message: 'Notification marked as read',
      notification: updated.rows[0],
    });
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /notifications/read-all
 * Marks all unread notifications for the authenticated user as read.
 */
export async function markAllNotificationsAsRead(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = String(req.user?.id ?? '').trim();
    if (!UUID_REGEX.test(userId)) {
      res.status(401).json({ message: 'Unauthorized user context' });
      return;
    }

    await pool.query(
      `UPDATE notifications
       SET is_read = TRUE,
           read_at = COALESCE(read_at, NOW())
       WHERE recipient_user_id = $1 AND is_read = FALSE`,
      [userId]
    );

    res.status(200).json({ message: 'All notifications marked as read' });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /notifications/stream
 * Opens a Server-Sent Events (SSE) stream to push real-time notifications to the user.
 */
export async function streamNotifications(
  req: Request,
  res: Response
): Promise<void> {
  const userId = String(req.user?.id ?? '').trim();
  if (!UUID_REGEX.test(userId)) {
    res.status(401).json({ message: 'Unauthorized user context' });
    return;
  }

  // Configure SSE headers and flush immediately
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  // Send initial connection event and register the client stream
  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
  addSseClient(userId, res);

  // Send periodic heartbeat comments to keep proxies and connections alive
  const keepAlive = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(keepAlive);
    }
  }, 25000);

  // Clean up timer and SSE client registry when the connection closes
  req.on('close', () => {
    clearInterval(keepAlive);
    removeSseClient(userId, res);
  });
}