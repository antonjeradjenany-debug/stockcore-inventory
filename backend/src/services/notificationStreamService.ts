import { Response } from 'express';

// Registry of active Server-Sent Events (SSE) response streams keyed by user ID
const clientsByUser = new Map<string, Set<Response>>();

/**
 * Registers an open SSE response stream for a user so live notification
 * events can be pushed to all of their active connections.
 */
export function addSseClient(userId: string, res: Response): void {
  let set = clientsByUser.get(userId);
  if (!set) {
    set = new Set<Response>();
    clientsByUser.set(userId, set);
  }
  set.add(res);
}

/**
 * Unregisters an SSE response stream for a user and cleans up empty user sets
 * to prevent memory leaks after disconnects or write failures.
 */
export function removeSseClient(userId: string, res: Response): void {
  const set = clientsByUser.get(userId);
  if (!set) return;

  set.delete(res);

  // Remove map entry once no active streams remain for the user
  if (set.size === 0) {
    clientsByUser.delete(userId);
  }
}

/**
 * Broadcasts a serialized notification event to every active SSE stream
 * associated with the target user, pruning any closed or broken connections.
 */
export function pushNotificationToUser(
  userId: string,
  payload: Record<string, unknown>
): void {
  const set = clientsByUser.get(userId);
  if (!set || set.size === 0) return;

  // Format payload according to the SSE wire protocol
  const data = `event: notification\ndata: ${JSON.stringify(payload)}\n\n`;

  for (const res of set) {
    try {
      res.write(data);
    } catch {
      // Prune stale streams that throw on write
      removeSseClient(userId, res);
    }
  }
}