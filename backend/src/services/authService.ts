import { OAuth2Client } from 'google-auth-library';
import { pool, query } from '../config/db';
import { env } from '../config/env';
import {
  comparePassword,
  hashPassword,
  hashToken,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../utils/auth';
import { recordAuditLog } from '../utils/audit';

// Google OAuth client configured with the application's client ID
const googleClient = new OAuth2Client(env.googleClientId);

// Optional request metadata captured when creating or rotating user sessions
export interface SessionMeta {
  userAgent?: string;
  ipAddress?: string;
}

// Authentication payload returned upon successful sign-in, registration, or token refresh
export interface AuthResponse {
  accessToken: string;
  refreshToken: string;
  user: {
    id: string;
    fullName: string;
    email: string;
    role: string;
    authProvider: string;
  };
}

/**
 * Domain error carrying an HTTP status code so route controllers can map
 * authentication and authorization failures cleanly.
 */
export class AuthError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

// Compute refresh token expiration timestamp from configured day count
function getRefreshExpiryDate(): Date {
  const days = parseInt(env.jwt.refreshExpiresIn, 10) || 7;
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
}

/**
 * Issues a new access and refresh token pair, persists the hashed refresh token
 * session in PostgreSQL, updates the user's last login timestamp, and returns the auth payload.
 */
async function createSessionAndTokens(
  user: {
    id: string;
    full_name: string;
    email: string;
    role_name: string;
    auth_provider: string;
  },
  meta: SessionMeta
): Promise<AuthResponse> {
  const payload = {
    userId: user.id,
    email: user.email,
    role: user.role_name,
  };

  // Sign short-lived access token and longer-lived refresh token
  const accessToken = signAccessToken(payload);
  const refreshToken = signRefreshToken(payload);
  const refreshTokenHash = hashToken(refreshToken);
  const expiresAt = getRefreshExpiryDate();

  // Store only the SHA-256 hash of the refresh token in the session table
  await query(
    `INSERT INTO user_sessions (user_id, refresh_token_hash, user_agent, ip_address, expires_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [
      user.id,
      refreshTokenHash,
      meta.userAgent || null,
      meta.ipAddress || null,
      expiresAt,
    ]
  );

  // Record latest sign-in time on the user account
  await query(`UPDATE users SET last_login_at = NOW(), updated_at = NOW() WHERE id = $1`, [
    user.id,
  ]);

  return {
    accessToken,
    refreshToken,
    user: {
      id: user.id,
      fullName: user.full_name,
      email: user.email,
      role: user.role_name,
      authProvider: user.auth_provider,
    },
  };
}

/**
 * Registers a new local email/password user account inside a database transaction,
 * assigning SUPER_ADMIN to the very first user and STAFF to subsequent accounts.
 */
export async function registerLocalUser(
  data: { fullName: string; email: string; password: string },
  meta: SessionMeta
): Promise<AuthResponse> {
  const email = data.email.toLowerCase();

  // Prevent duplicate accounts with the same email address
  const existing = await query<{ id: string }>(
    `SELECT id FROM users WHERE LOWER(email) = $1`,
    [email]
  );
  if (existing.rows.length > 0) {
    throw new AuthError('An account with this email already exists', 409);
  }

  // First user registered automatically becomes SUPER_ADMIN; subsequent users default to STAFF
  const userCountRes = await query<{ count: string }>(`SELECT COUNT(*) AS count FROM users`);
  const isFirstUser = Number(userCountRes.rows[0].count) === 0;
  const assignedRole = isFirstUser ? 'SUPER_ADMIN' : 'STAFF';

  // Resolve the target role ID from the roles lookup table
  const roleRes = await query<{ id: number; name: string }>(
    `SELECT id, name FROM roles WHERE name = $1`,
    [assignedRole]
  );
  if (!roleRes.rows[0]) {
    throw new AuthError('Default role not configured in database', 500);
  }

  const passwordHash = await hashPassword(data.password);

  // Execute user creation and audit logging atomically
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const inserted = await client.query<{
      id: string;
      full_name: string;
      email: string;
      auth_provider: string;
    }>(
      `INSERT INTO users (full_name, email, password_hash, auth_provider, role_id)
       VALUES ($1, $2, $3, 'LOCAL', $4)
       RETURNING id, full_name, email, auth_provider`,
      [data.fullName, email, passwordHash, roleRes.rows[0].id]
    );

    const newUser = inserted.rows[0];

    await recordAuditLog(
      {
        actorUserId: newUser.id,
        action: 'USER_REGISTERED',
        entityType: 'USER',
        entityId: newUser.id,
        summary: `New user ${newUser.email} registered with role ${assignedRole}`,
        metadata: { role: assignedRole, provider: 'LOCAL' },
      },
      client
    );

    await client.query('COMMIT');

    return createSessionAndTokens(
      { ...newUser, role_name: roleRes.rows[0].name },
      meta
    );
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Authenticates a user with email and password, verifies account status,
 * records a login audit event, and issues a new session token pair.
 */
export async function loginLocalUser(
  data: { email: string; password: string },
  meta: SessionMeta
): Promise<AuthResponse> {
  const email = data.email.toLowerCase();

  // Fetch user credentials and active role name
  const res = await query<{
    id: string;
    full_name: string;
    email: string;
    password_hash: string | null;
    auth_provider: string;
    is_active: boolean;
    role_name: string;
  }>(
    `SELECT u.id, u.full_name, u.email, u.password_hash, u.auth_provider, u.is_active, r.name AS role_name
     FROM users u
     JOIN roles r ON r.id = u.role_id
     WHERE LOWER(u.email) = $1`,
    [email]
  );

  const user = res.rows[0];
  if (!user) {
    throw new AuthError('Invalid email or password', 401);
  }

  // Block sign-in for deactivated accounts
  if (!user.is_active) {
    throw new AuthError('Your account has been deactivated. Contact an administrator.', 403);
  }

  // Guide Google-only accounts to use Google Sign-In instead of password login
  if (!user.password_hash) {
    throw new AuthError('This account uses Google Sign-In. Please continue with Google.', 400);
  }

  // Verify submitted password against the stored hash
  const isValid = await comparePassword(data.password, user.password_hash);
  if (!isValid) {
    throw new AuthError('Invalid email or password', 401);
  }

  await recordAuditLog({
    actorUserId: user.id,
    action: 'USER_LOGIN',
    entityType: 'USER',
    entityId: user.id,
    summary: `User ${user.email} logged in via LOCAL auth`,
    metadata: { ipAddress: meta.ipAddress ?? null },
  });

  return createSessionAndTokens(user, meta);
}

/**
 * Verifies a Google OAuth ID token, links or provisions the user account,
 * logs the authentication event, and issues a session token pair.
 */
export async function loginWithGoogle(
  idToken: string,
  meta: SessionMeta
): Promise<AuthResponse> {
  if (!env.googleClientId) {
    throw new AuthError('Google OAuth is not configured on the server', 500);
  }

  // Verify token signature and audience against the configured Google client ID
  const ticket = await googleClient.verifyIdToken({
    idToken,
    audience: env.googleClientId,
  });

  const payload = ticket.getPayload();
  if (!payload || !payload.email || !payload.sub) {
    throw new AuthError('Invalid Google token payload', 401);
  }

  const email = payload.email.toLowerCase();
  const googleSub = payload.sub;
  const fullName = payload.name || email.split('@')[0];

  // Check if a user already matches by Google subject ID or email address
  const existingRes = await query<{
    id: string;
    full_name: string;
    email: string;
    google_sub: string | null;
    auth_provider: string;
    is_active: boolean;
    role_name: string;
  }>(
    `SELECT u.id, u.full_name, u.email, u.google_sub, u.auth_provider, u.is_active, r.name AS role_name
     FROM users u
     JOIN roles r ON r.id = u.role_id
     WHERE u.google_sub = $1 OR LOWER(u.email) = $2`,
    [googleSub, email]
  );

  let user = existingRes.rows[0];

  if (user) {
    if (!user.is_active) {
      throw new AuthError('Your account has been deactivated. Contact an administrator.', 403);
    }

    // Link Google account to an existing LOCAL user -> HYBRID
    if (!user.google_sub) {
      const updated = await query<{ auth_provider: string }>(
        `UPDATE users
         SET google_sub = $1, auth_provider = 'HYBRID', updated_at = NOW()
         WHERE id = $2
         RETURNING auth_provider`,
        [googleSub, user.id]
      );
      user.auth_provider = updated.rows[0].auth_provider;
    }

    await recordAuditLog({
      actorUserId: user.id,
      action: 'USER_LOGIN',
      entityType: 'USER',
      entityId: user.id,
      summary: `User ${user.email} logged in via Google OAuth`,
      metadata: { provider: user.auth_provider },
    });

    return createSessionAndTokens(user, meta);
  }

  // Provision a new GOOGLE user account when no existing record matches
  const userCountRes = await query<{ count: string }>(`SELECT COUNT(*) AS count FROM users`);
  const isFirstUser = Number(userCountRes.rows[0].count) === 0;
  const assignedRole = isFirstUser ? 'SUPER_ADMIN' : 'STAFF';

  const roleRes = await query<{ id: number; name: string }>(
    `SELECT id, name FROM roles WHERE name = $1`,
    [assignedRole]
  );

  const inserted = await query<{
    id: string;
    full_name: string;
    email: string;
    auth_provider: string;
  }>(
    `INSERT INTO users (full_name, email, google_sub, auth_provider, role_id)
     VALUES ($1, $2, $3, 'GOOGLE', $4)
     RETURNING id, full_name, email, auth_provider`,
    [fullName, email, googleSub, roleRes.rows[0].id]
  );

  const created = inserted.rows[0];

  await recordAuditLog({
    actorUserId: created.id,
    action: 'USER_REGISTERED',
    entityType: 'USER',
    entityId: created.id,
    summary: `New user ${created.email} registered via Google OAuth with role ${assignedRole}`,
    metadata: { role: assignedRole, provider: 'GOOGLE' },
  });

  return createSessionAndTokens(
    { ...created, role_name: roleRes.rows[0].name },
    meta
  );
}

/**
 * Validates an active refresh token, revokes the consumed session to enforce
 * token rotation, and issues a fresh access and refresh token pair.
 */
export async function refreshUserSession(
  rawRefreshToken: string,
  meta: SessionMeta
): Promise<AuthResponse> {
  let decoded;
  try {
    decoded = verifyRefreshToken(rawRefreshToken);
  } catch {
    throw new AuthError('Invalid or expired refresh token', 401);
  }

  const tokenHash = hashToken(rawRefreshToken);

  // Confirm the session exists, has not been revoked or expired, and belongs to an active user
  const sessionRes = await query<{
    session_id: string;
    user_id: string;
    full_name: string;
    email: string;
    auth_provider: string;
    is_active: boolean;
    role_name: string;
  }>(
    `SELECT s.id AS session_id, u.id AS user_id, u.full_name, u.email, u.auth_provider, u.is_active, r.name AS role_name
     FROM user_sessions s
     JOIN users u ON u.id = s.user_id
     JOIN roles r ON r.id = u.role_id
     WHERE s.refresh_token_hash = $1
       AND s.revoked_at IS NULL
       AND s.expires_at > NOW()
       AND u.id = $2`,
    [tokenHash, decoded.userId]
  );

  const session = sessionRes.rows[0];
  if (!session || !session.is_active) {
    throw new AuthError('Session expired or revoked', 401);
  }

  // Rotate refresh token: revoke old session and issue a new one
  await query(`UPDATE user_sessions SET revoked_at = NOW() WHERE id = $1`, [
    session.session_id,
  ]);

  return createSessionAndTokens(
    {
      id: session.user_id,
      full_name: session.full_name,
      email: session.email,
      role_name: session.role_name,
      auth_provider: session.auth_provider,
    },
    meta
  );
}

/**
 * Revokes the provided refresh token session if present and records a logout
 * audit entry when an actor user ID is supplied.
 */
export async function logoutUserSession(
  rawRefreshToken?: string,
  actorUserId?: string
): Promise<void> {
  if (rawRefreshToken) {
    const tokenHash = hashToken(rawRefreshToken);
    await query(
      `UPDATE user_sessions SET revoked_at = NOW() WHERE refresh_token_hash = $1 AND revoked_at IS NULL`,
      [tokenHash]
    );
  }

  if (actorUserId) {
    await recordAuditLog({
      actorUserId,
      action: 'USER_LOGOUT',
      entityType: 'USER',
      entityId: actorUserId,
      summary: 'User logged out',
    });
  }
}