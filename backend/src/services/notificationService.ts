import { pool } from '../config/db';
import { sendNotificationEmailAlert } from './emailAlertService';
import { pushNotificationToUser } from './notificationStreamService';

// Supported notification event types across inventory and account workflows
export type NotificationType =
  | 'LOW_STOCK'
  | 'OUT_OF_STOCK'
  | 'PRODUCT_CREATED'
  | 'PRODUCT_UPDATED'
  | 'STOCK_ADJUSTED'
  | 'ACCOUNT_ADMIN';

// Target audience scopes used when broadcasting notifications without a single recipient ID
export type RecipientScope = 'ALL_ACTIVE' | 'ADMIN_AND_ABOVE' | 'SUPER_ADMIN_ONLY';

// Derived inventory health state based on current quantity vs. low-stock threshold
type StockHealthState = 'HEALTHY' | 'LOW_STOCK' | 'OUT_OF_STOCK';

// Minimal query interface satisfied by both the connection pool and transactional clients
type Queryable = {
  query: (
    sql: string,
    params?: unknown[]
  ) => Promise<{ rows: Record<string, unknown>[] }>;
};

// Input contract for creating in-app, real-time, and email notifications
export interface CreateNotificationInput {
  type: NotificationType;
  title: string;
  message: string;
  recipientUserId?: string | null;
  recipientScope?: RecipientScope;
  entityType?: string | null;
  entityId?: string | null;
  dedupeUnread?: boolean;
}

// Parameters required to synchronize stock-level alerts for a product
export interface SyncStockNotificationsParams {
  productId: string;
  productName: string;
  sku: string;
  previousQuantity?: number;
  newQuantity: number;
  lowStockThreshold: number;
}

// Resolved recipient user record containing ID and optional email address
interface RecipientUser {
  id: string;
  email: string | null;
}

// Classify stock quantity into healthy, low-stock, or out-of-stock states
function classifyStockState(
  quantity: number,
  lowStockThreshold: number
): StockHealthState {
  if (quantity <= 0) return 'OUT_OF_STOCK';
  if (quantity <= lowStockThreshold) return 'LOW_STOCK';
  return 'HEALTHY';
}

/**
 * Resolves active target recipients either by explicit user ID or by role scope
 * (`ALL_ACTIVE`, `ADMIN_AND_ABOVE`, or `SUPER_ADMIN_ONLY`).
 */
async function resolveRecipients(
  input: CreateNotificationInput,
  db: Queryable
): Promise<RecipientUser[]> {
  if (input.recipientUserId) {
    const res = await db.query(
      `SELECT id, email FROM users WHERE id = $1 AND is_active = TRUE LIMIT 1`,
      [input.recipientUserId]
    );
    return res.rows.map((row) => ({
      id: String(row.id ?? ''),
      email: row.email ? String(row.email) : null,
    }));
  }

  const scope = input.recipientScope ?? 'ALL_ACTIVE';
  let sql = `
    SELECT u.id, u.email
    FROM users u
    LEFT JOIN roles r ON r.id = u.role_id
    WHERE u.is_active = TRUE
  `;

  if (scope === 'SUPER_ADMIN_ONLY') {
    sql += ` AND (UPPER(COALESCE(r.name, '')) = 'SUPER_ADMIN' OR u.role_id = 1)`;
  } else if (scope === 'ADMIN_AND_ABOVE') {
    sql += ` AND (UPPER(COALESCE(r.name, '')) IN ('SUPER_ADMIN', 'ADMIN') OR u.role_id IN (1, 2))`;
  }

  const res = await db.query(sql);
  return res.rows
    .map((row) => ({
      id: String(row.id ?? ''),
      email: row.email ? String(row.email) : null,
    }))
    .filter((r) => r.id.length > 0);
}

// Check whether an unread notification already exists for this recipient, type, and entity
async function hasUnreadDuplicate(
  db: Queryable,
  recipientUserId: string,
  type: NotificationType,
  entityType: string,
  entityId: string
): Promise<boolean> {
  const existing = await db.query(
    `SELECT 1
     FROM notifications
     WHERE recipient_user_id = $1
       AND type = $2
       AND entity_type = $3
       AND entity_id = $4
       AND is_read = FALSE
     LIMIT 1`,
    [recipientUserId, type, entityType, entityId]
  );
  return existing.rows.length > 0;
}

// Mark unread stock alerts of the specified types as read when stock recovers or transitions
async function resolveStockAlerts(
  productId: string,
  alertTypes: Array<'LOW_STOCK' | 'OUT_OF_STOCK'>,
  db: Queryable
): Promise<void> {
  if (alertTypes.length === 0) return;

  await db.query(
    `UPDATE notifications
     SET is_read = TRUE,
         read_at = COALESCE(read_at, NOW())
     WHERE entity_type = 'PRODUCT'
       AND entity_id = $1
       AND type = ANY($2::text[])
       AND is_read = FALSE`,
    [productId, alertTypes]
  );
}

/**
 * Persists notifications for resolved active recipients, optionally skipping unread
 * duplicates for the same entity, pushes live updates to connected streams, and
 * dispatches eligible email alerts asynchronously.
 */
export async function createNotification(
  input: CreateNotificationInput,
  db: Queryable = pool
): Promise<void> {
  const recipients = await resolveRecipients(input, db);
  if (recipients.length === 0) return;

  for (const recipient of recipients) {
    // Avoid creating duplicate unread alerts for the same entity when deduplication is requested
    if (input.dedupeUnread && input.entityType && input.entityId) {
      const duplicate = await hasUnreadDuplicate(
        db,
        recipient.id,
        input.type,
        input.entityType,
        input.entityId
      );
      if (duplicate) continue;
    }

    const inserted = await db.query(
      `INSERT INTO notifications (
         recipient_user_id,
         type,
         title,
         message,
         entity_type,
         entity_id,
         is_read,
         created_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, FALSE, NOW())
       RETURNING *`,
      [
        recipient.id,
        input.type,
        input.title,
        input.message,
        input.entityType ?? null,
        input.entityId ?? null,
      ]
    );

    const createdRow = inserted.rows[0];

    // Push real-time notification payload to any active SSE connection for this user
    if (createdRow) {
      pushNotificationToUser(recipient.id, createdRow);
    }

    // Trigger outbound email alert without blocking notification creation
    void sendNotificationEmailAlert({
      recipientEmail: recipient.email,
      recipientUserId: recipient.id,
      type: input.type,
      title: input.title,
      message: input.message,
      entityType: input.entityType,
      entityId: input.entityId,
    });
  }
}

/**
 * Synchronizes `LOW_STOCK` and `OUT_OF_STOCK` notifications across stock state
 * transitions: resolves unread alerts when stock returns above threshold,
 * clears stale opposite alerts on state transitions, and creates/deduplicates
 * active alerts when stock is low or depleted.
 */
export async function syncStockNotifications(
  params: SyncStockNotificationsParams,
  db: Queryable = pool
): Promise<void> {
  const nextState = classifyStockState(
    params.newQuantity,
    params.lowStockThreshold
  );

  // Stock restored above threshold: resolve any open low/out-of-stock alerts
  if (nextState === 'HEALTHY') {
    await resolveStockAlerts(
      params.productId,
      ['LOW_STOCK', 'OUT_OF_STOCK'],
      db
    );
    return;
  }

  const prevState =
    typeof params.previousQuantity === 'number'
      ? classifyStockState(params.previousQuantity, params.lowStockThreshold)
      : 'HEALTHY';

  // Bypass unread deduplication when transitioning into a new alert state
  const enteredNewAlertState = prevState !== nextState;

  if (nextState === 'OUT_OF_STOCK') {
    if (prevState === 'LOW_STOCK') {
      await resolveStockAlerts(params.productId, ['LOW_STOCK'], db);
    }

    await createNotification(
      {
        type: 'OUT_OF_STOCK',
        title: `Out of Stock: ${params.productName}`,
        message: `"${params.productName}" (${params.sku}) is now out of stock (0 units remaining).`,
        recipientScope: 'ALL_ACTIVE',
        entityType: 'PRODUCT',
        entityId: params.productId,
        dedupeUnread: !enteredNewAlertState,
      },
      db
    );
    return;
  }

  // Stock is positive but at or below low-stock threshold
  if (prevState === 'OUT_OF_STOCK') {
    await resolveStockAlerts(params.productId, ['OUT_OF_STOCK'], db);
  }

  await createNotification(
    {
      type: 'LOW_STOCK',
      title: `Low Stock Alert: ${params.productName}`,
      message: `"${params.productName}" (${params.sku}) is at ${params.newQuantity} units (threshold: ${params.lowStockThreshold}).`,
      recipientScope: 'ALL_ACTIVE',
      entityType: 'PRODUCT',
      entityId: params.productId,
      dedupeUnread: !enteredNewAlertState,
    },
    db
  );
}

/**
 * Backward-compatible alias for `syncStockNotifications`.
 */
export async function emitStockLevelNotifications(
  params: SyncStockNotificationsParams,
  db: Queryable = pool
): Promise<void> {
  return syncStockNotifications(params, db);
}