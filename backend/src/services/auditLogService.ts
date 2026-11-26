import { query } from '../config/db';

// Represents a single persisted audit log entry enriched with actor details
export interface AuditLogRecord {
  id: string;
  actor_user_id: string | null;
  actor_name: string | null;
  actor_email: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  summary: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

// Optional filter criteria and pagination bounds for querying audit logs
export interface AuditLogFilters {
  action?: string;
  entityType?: string;
  actorUserId?: string;
  search?: string;
  limit?: number;
  offset?: number;
}

// Paginated response payload returned by listAuditLogs
export interface PaginatedAuditLogs {
  logs: AuditLogRecord[];
  total: number;
  limit: number;
  offset: number;
}

/**
 * Queries audit log entries with optional filtering by action, entity type,
 * actor user ID, or free-text search, returning paginated results ordered newest first.
 */
export async function listAuditLogs(
  filters: AuditLogFilters = {}
): Promise<PaginatedAuditLogs> {
  // Build parameterized WHERE clauses dynamically from provided filters
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (filters.action) {
    params.push(filters.action.trim().toUpperCase());
    conditions.push(`UPPER(al.action) = $${params.length}`);
  }

  if (filters.entityType) {
    params.push(filters.entityType.trim().toUpperCase());
    conditions.push(`UPPER(al.entity_type) = $${params.length}`);
  }

  if (filters.actorUserId) {
    params.push(filters.actorUserId.trim());
    conditions.push(`al.actor_user_id = $${params.length}`);
  }

  if (filters.search) {
    params.push(`%${filters.search.trim()}%`);
    conditions.push(
      `(al.summary ILIKE $${params.length} OR al.action ILIKE $${params.length} OR al.entity_type ILIKE $${params.length} OR COALESCE(al.entity_id, '') ILIKE $${params.length})`
    );
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  // Retrieve total matching row count before applying pagination limits
  const countRes = await query<{ count: string }>(
    `SELECT COUNT(*)::text AS count
     FROM audit_logs al
     ${whereClause}`,
    params
  );
  const total = Number(countRes.rows[0]?.count ?? 0);

  // Clamp pagination parameters to safe defaults and bounds
  const limit =
    filters.limit && filters.limit > 0 && filters.limit <= 200
      ? filters.limit
      : 50;
  const offset =
    filters.offset && filters.offset >= 0 ? filters.offset : 0;

  const dataParams = [...params, limit, offset];

  // Fetch paginated log entries joined with user profile information for actor display
  const rowsRes = await query<{
    id: string;
    actor_user_id: string | null;
    actor_name: string | null;
    actor_email: string | null;
    action: string;
    entity_type: string;
    entity_id: string | null;
    summary: string;
    metadata: Record<string, unknown> | null;
    created_at: string;
  }>(
    `SELECT
       al.id,
       al.actor_user_id,
       u.full_name AS actor_name,
       u.email AS actor_email,
       al.action,
       al.entity_type,
       al.entity_id,
       al.summary,
       al.metadata,
       al.created_at
     FROM audit_logs al
     LEFT JOIN users u ON u.id = al.actor_user_id
     ${whereClause}
     ORDER BY al.created_at DESC
     LIMIT $${params.length + 1}
     OFFSET $${params.length + 2}`,
    dataParams
  );

  // Normalize null metadata fields to empty objects for consistent consumer handling
  return {
    logs: rowsRes.rows.map((row) => ({
      ...row,
      metadata: row.metadata ?? {},
    })),
    total,
    limit,
    offset,
  };
}