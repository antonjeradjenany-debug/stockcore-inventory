import { Request, Response, NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import { pool } from '../config/db';

// Regex to validate standard UUID v1–v5 identifiers
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Allowed application role names
const VALID_ROLES = ['SUPER_ADMIN', 'ADMIN', 'STAFF'] as const;
type RoleName = (typeof VALID_ROLES)[number];

/**
 * Type guard that checks whether a string is a valid RoleName.
 */
function isValidRole(role: string): role is RoleName {
  return (VALID_ROLES as readonly string[]).includes(role);
}

/**
 * Fallback mapping from role name to numeric role ID.
 */
function roleIdFromName(roleName: RoleName): number {
  switch (roleName) {
    case 'SUPER_ADMIN':
      return 1;
    case 'ADMIN':
      return 2;
    case 'STAFF':
    default:
      return 3;
  }
}

/**
 * Inserts an audit trail record using the active database client/transaction.
 */
async function writeAuditLog(
  client: { query: (sql: string, params?: unknown[]) => Promise<unknown> },
  params: {
    actorUserId: string | null;
    action: string;
    entityType: string;
    entityId: string;
    summary: string;
    metadata?: Record<string, unknown>;
  }
): Promise<void> {
  await client.query(
    `INSERT INTO audit_logs (
       actor_user_id,
       action,
       entity_type,
       entity_id,
       summary,
       metadata,
       created_at
     )
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, NOW())`,
    [
      params.actorUserId,
      params.action,
      params.entityType,
      params.entityId,
      params.summary,
      JSON.stringify(params.metadata ?? {}),
    ]
  );
}

/**
 * GET /users
 * Retrieves all users ordered by creation date, resolving role names with a fallback.
 */
export async function listUsers(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await pool.query(
      `SELECT
         u.id,
         u.full_name,
         u.email,
         u.auth_provider,
         u.role_id,
         COALESCE(
           UPPER(r.name),
           CASE u.role_id
             WHEN 1 THEN 'SUPER_ADMIN'
             WHEN 2 THEN 'ADMIN'
             ELSE 'STAFF'
           END
         ) AS role,
         u.is_active,
         u.last_login_at,
         u.created_at,
         u.updated_at
       FROM users u
       LEFT JOIN roles r ON r.id = u.role_id
       ORDER BY u.created_at DESC`
    );

    res.status(200).json({ users: result.rows });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /users
 * Creates a new local user with an assigned role and logs the action atomically.
 */
export async function createManagedUser(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const client = await pool.connect();

  try {
    // Normalize and validate incoming user fields
    const fullName = String(req.body.fullName ?? req.body.full_name ?? '').trim();
    const email = String(req.body.email ?? '').trim().toLowerCase();
    const password = String(req.body.password ?? '');
    const roleName = String(req.body.role ?? 'STAFF').trim().toUpperCase();

    if (fullName.length < 2) {
      res.status(400).json({ message: 'Full name must be at least 2 characters' });
      return;
    }

    if (!email || !email.includes('@')) {
      res.status(400).json({ message: 'Valid email is required' });
      return;
    }

    if (password.length < 8) {
      res.status(400).json({ message: 'Password must be at least 8 characters' });
      return;
    }

    if (!isValidRole(roleName)) {
      res.status(400).json({ message: 'Role must be SUPER_ADMIN, ADMIN, or STAFF' });
      return;
    }

    await client.query('BEGIN');

    // Reject duplicate email addresses
    const existing = await client.query(
      `SELECT id FROM users WHERE LOWER(email) = LOWER($1)`,
      [email]
    );
    if (existing.rows.length > 0) {
      await client.query('ROLLBACK');
      res.status(409).json({ message: 'A user with this email already exists' });
      return;
    }

    // Resolve role ID from the roles table or fallback mapping
    const roleRes = await client.query<{ id: number }>(
      `SELECT id FROM roles WHERE UPPER(name) = $1 LIMIT 1`,
      [roleName]
    );
    const roleId = roleRes.rows[0]?.id ?? roleIdFromName(roleName);

    const passwordHash = await bcrypt.hash(password, 12);

    // Insert the new user record
    const createdRes = await client.query(
      `INSERT INTO users (
         full_name,
         email,
         password_hash,
         auth_provider,
         role_id,
         is_active,
         created_at,
         updated_at
       )
       VALUES ($1, $2, $3, 'LOCAL', $4, TRUE, NOW(), NOW())
       RETURNING id, full_name, email, auth_provider, role_id, is_active, last_login_at, created_at, updated_at`,
      [fullName, email, passwordHash, roleId]
    );

    const createdUser = createdRes.rows[0];
    const actorId = req.user?.id ?? null;

    // Record user creation in the audit log
    await writeAuditLog(client, {
      actorUserId: actorId,
      action: 'USER_CREATED',
      entityType: 'USER',
      entityId: createdUser.id,
      summary: `Created user "${createdUser.email}" with role ${roleName}`,
      metadata: {
        email: createdUser.email,
        fullName: createdUser.full_name,
        role: roleName,
        roleId,
      },
    });

    await client.query('COMMIT');

    res.status(201).json({
      message: 'User account created successfully',
      user: { ...createdUser, role: roleName },
    });
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
}

/**
 * PATCH /users/:id/role
 * Updates a user's assigned role within a transaction and writes an audit entry.
 */
export async function updateUserRole(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const client = await pool.connect();

  try {
    const userId = String(req.params.id ?? '').trim();
    const roleName = String(req.body.role ?? '').trim().toUpperCase();

    if (!UUID_REGEX.test(userId)) {
      res.status(400).json({ message: 'Valid user ID is required' });
      return;
    }

    if (!isValidRole(roleName)) {
      res.status(400).json({ message: 'Role must be SUPER_ADMIN, ADMIN, or STAFF' });
      return;
    }

    await client.query('BEGIN');

    // Lock the target user row to prevent concurrent role modifications
    const userRes = await client.query<{
      id: string;
      email: string;
      full_name: string;
      role_id: number;
    }>(
      `SELECT id, email, full_name, role_id FROM users WHERE id = $1 FOR UPDATE`,
      [userId]
    );

    const target = userRes.rows[0];
    if (!target) {
      await client.query('ROLLBACK');
      res.status(404).json({ message: 'User not found' });
      return;
    }

    const roleRes = await client.query<{ id: number }>(
      `SELECT id FROM roles WHERE UPPER(name) = $1 LIMIT 1`,
      [roleName]
    );
    const newRoleId = roleRes.rows[0]?.id ?? roleIdFromName(roleName);

    const updatedRes = await client.query(
      `UPDATE users
       SET role_id = $1, updated_at = NOW()
       WHERE id = $2
       RETURNING id, full_name, email, auth_provider, role_id, is_active, last_login_at, created_at, updated_at`,
      [newRoleId, userId]
    );

    const actorId = req.user?.id ?? null;

    // Record the role change in the audit log
    await writeAuditLog(client, {
      actorUserId: actorId,
      action: 'USER_ROLE_UPDATED',
      entityType: 'USER',
      entityId: target.id,
      summary: `Updated role for "${target.email}" to ${roleName}`,
      metadata: {
        email: target.email,
        previousRoleId: target.role_id,
        newRole: roleName,
        newRoleId,
      },
    });

    await client.query('COMMIT');

    res.status(200).json({
      message: `Role updated to ${roleName}`,
      user: { ...updatedRes.rows[0], role: roleName },
    });
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
}

/**
 * PATCH /users/:id/status
 * Activates or deactivates a user account and logs the status change.
 */
export async function updateUserStatus(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const client = await pool.connect();

  try {
    const userId = String(req.params.id ?? '').trim();
    const isActive = Boolean(req.body.isActive ?? req.body.is_active);

    if (!UUID_REGEX.test(userId)) {
      res.status(400).json({ message: 'Valid user ID is required' });
      return;
    }

    // Prevent administrators from deactivating their own account
    if (req.user?.id && req.user.id === userId && !isActive) {
      res.status(400).json({ message: 'You cannot deactivate your own account' });
      return;
    }

    await client.query('BEGIN');

    // Lock the target user row before updating status
    const userRes = await client.query<{
      id: string;
      email: string;
      full_name: string;
      is_active: boolean;
    }>(
      `SELECT id, email, full_name, is_active FROM users WHERE id = $1 FOR UPDATE`,
      [userId]
    );

    const target = userRes.rows[0];
    if (!target) {
      await client.query('ROLLBACK');
      res.status(404).json({ message: 'User not found' });
      return;
    }

    const updatedRes = await client.query(
      `UPDATE users
       SET is_active = $1, updated_at = NOW()
       WHERE id = $2
       RETURNING id, full_name, email, auth_provider, role_id, is_active, last_login_at, created_at, updated_at`,
      [isActive, userId]
    );

    const actorId = req.user?.id ?? null;

    // Record the activation or deactivation in the audit log
    await writeAuditLog(client, {
      actorUserId: actorId,
      action: 'USER_STATUS_UPDATED',
      entityType: 'USER',
      entityId: target.id,
      summary: `${isActive ? 'Activated' : 'Deactivated'} user "${target.email}"`,
      metadata: {
        email: target.email,
        previousIsActive: target.is_active,
        newIsActive: isActive,
      },
    });

    await client.query('COMMIT');

    res.status(200).json({
      message: isActive ? 'User account activated' : 'User account deactivated',
      user: updatedRes.rows[0],
    });
  } catch (err) {
    await client.query('ROLLBACK');
    next(err);
  } finally {
    client.release();
  }
}

/**
 * GET /audit-logs
 * Retrieves recent audit logs with actor details, capped at 150 entries.
 */
export async function listAuditLogs(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    // Default to 40 logs and enforce a maximum cap of 150
    const limitRaw = Number(req.query.limit || 40);
    const limit =
      Number.isInteger(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 150) : 40;

    const result = await pool.query(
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
       ORDER BY al.created_at DESC
       LIMIT $1`,
      [limit]
    );

    res.status(200).json({ logs: result.rows });
  } catch (err) {
    next(err);
  }
}