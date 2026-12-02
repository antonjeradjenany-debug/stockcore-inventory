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
  dedupeActiveAlert?: boolean;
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

// Check whether an alert of this type already exists for the recipient and entity
async function hasExistingAlertForEntity(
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
     LIMIT 1`,
    [recipientUserId, type, entityType, entityId]
  );
  return existing.rows.length > 0;
}

/**
 * Persists notifications for resolved active recipients, optionally skipping unread
 * duplicates or ongoing alert duplicates for the same entity, pushes live updates to
 * connected streams, and dispatches eligible email alerts asynchronously.
 */
export async function createNotification(
  input: CreateNotificationInput,
  db: Queryable = pool
): Promise<void> {
  const recipients = await resolveRecipients(input, db);
  if (recipients.length === 0) return;

  for (const recipient of recipients) {
    if (input.entityType && input.entityId) {
      if (input.dedupeActiveAlert) {
        const alreadyAlerted = await hasExistingAlertForEntity(
          db,
          recipient.id,
          input.type,
          input.entityType,
          input.entityId
        );
        if (alreadyAlerted) continue;
      } else if (input.dedupeUnread) {
        const duplicate = await hasUnreadDuplicate(
          db,
          recipient.id,
          input.type,
          input.entityType,
          input.entityId
        );
        if (duplicate) continue;
      }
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

    if (createdRow) {
      pushNotificationToUser(recipient.id, createdRow);
    }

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
 * Evaluates a product's updated stock level against its low-stock threshold and emits
 * `OUT_OF_STOCK` or `LOW_STOCK` notifications when entering a low/depleted state,
 * while suppressing duplicate alerts while already in that state.
 */
export async function emitStockLevelNotifications(
  params: {
    productId: string;
    productName: string;
    sku: string;
    previousQuantity?: number;
    newQuantity: number;
    lowStockThreshold: number;
  },
  db: Queryable = pool
): Promise<void> {
  const nextState = classifyStockState(
    params.newQuantity,
    params.lowStockThreshold
  );
  if (nextState === 'HEALTHY') return;

  const prevState =
    typeof params.previousQuantity === 'number'
      ? classifyStockState(params.previousQuantity, params.lowStockThreshold)
      : undefined;

  // Do not re-emit if already in the exact same alert state and quantity did not improve into a new state
  const isNewStateTransition = prevState !== undefined && prevState !== nextState;
  const shouldDedupeActive = !isNewStateTransition;

  if (nextState === 'OUT_OF_STOCK') {
    await createNotification(
      {
        type: 'OUT_OF_STOCK',
        title: `Out of Stock: ${params.productName}`,
        message: `"${params.productName}" (${params.sku}) is now out of stock (0 units remaining).`,
        recipientScope: 'ALL_ACTIVE',
        entityType: 'PRODUCT',
        entityId: params.productId,
        dedupeUnread: true,
        dedupeActiveAlert: shouldDedupeActive,
      },
      db
    );
    return;
  }

  await createNotification(
    {
      type: 'LOW_STOCK',
      title: `Low Stock Alert: ${params.productName}`,
      message: `"${params.productName}" (${params.sku}) is at ${params.newQuantity} units (threshold: ${params.lowStockThreshold}).`,
      recipientScope: 'ALL_ACTIVE',
      entityType: 'PRODUCT',
      entityId: params.productId,
      dedupeUnread: true,
      dedupeActiveAlert: shouldDedupeActive,
    },
    db
  );
}