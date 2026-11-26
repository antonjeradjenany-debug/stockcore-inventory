import { PoolClient } from 'pg';
import { query } from '../config/db';

// Structured audit event payload recorded across authentication, catalog, and stock mutations
export interface AuditLogInput {
  actorUserId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  summary: string;
  metadata?: Record<string, unknown>;
}

/**
 * Inserts an immutable audit log entry into PostgreSQL, participating in an
 * existing transaction when a `PoolClient` is provided or running standalone otherwise.
 */
export async function recordAuditLog(
  input: AuditLogInput,
  client?: PoolClient
): Promise<void> {
  const sql = `
    INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, summary, metadata)
    VALUES ($1, $2, $3, $4, $5, $6::jsonb)
  `;

  // Normalize optional fields and serialize metadata into JSONB
  const params = [
    input.actorUserId ?? null,
    input.action,
    input.entityType,
    input.entityId ?? null,
    input.summary,
    JSON.stringify(input.metadata ?? {}),
  ];

  // Use the supplied transactional client so audit writes commit or roll back atomically
  if (client) {
    await client.query(sql, params);
  } else {
    await query(sql, params);
  }
}