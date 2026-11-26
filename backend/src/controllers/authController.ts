import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { OAuth2Client } from 'google-auth-library';
import { pool } from '../config/db'; // Update path to match your pg Pool export
import {
  hashToken,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../utils/auth';
import {
  forgotPasswordSchema,
  googleAuthSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
} from '../validators/authValidator';

// Environment configuration and token constants
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const RESET_TOKEN_TTL_MINUTES = 15;
const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:5173';

// Google OAuth2 client used to verify ID tokens
const googleClient = new OAuth2Client(GOOGLE_CLIENT_ID);

// In-memory active refresh token store (replace with a DB or Redis store in production)
const validRefreshTokens = new Map<
  string,
  { userId: string; email: string; role: string; fullName: string; expiresAt: number }
>();

// Database shape for a user joined with its role name
interface DbUserRow {
  id: string;
  full_name: string;
  email: string;
  password_hash: string | null;
  google_sub: string | null;
  auth_provider: 'LOCAL' | 'GOOGLE' | 'HYBRID';
  role_id: number;
  role_name: string;
  is_active: boolean;
}

/**
 * Signs an access and refresh token pair and records the hashed refresh token.
 */
function issueTokens(
  user: { id: string; fullName: string; email: string; role: string },
  rememberMe: boolean
) {
  const accessToken = signAccessToken({
    userId: user.id,
    email: user.email,
    role: user.role,
  });

  // Extend refresh token lifetime to 30 days when "Remember me" is checked
  const refreshTtlMs = rememberMe
    ? 30 * 24 * 60 * 60 * 1000
    : 24 * 60 * 60 * 1000;

  const refreshToken = signRefreshToken({
    userId: user.id,
    email: user.email,
    role: user.role,
  });

  validRefreshTokens.set(hashToken(refreshToken), {
    userId: user.id,
    email: user.email,
    role: user.role,
    fullName: user.fullName,
    expiresAt: Date.now() + refreshTtlMs,
  });

  return { accessToken, refreshToken };
}

/**
 * Fetches the primary key ID for the default STAFF role.
 */
async function getStaffRoleId(): Promise<number> {
  const result = await pool.query<{ id: number }>(
    `SELECT id FROM roles WHERE UPPER(name) = 'STAFF' LIMIT 1`
  );

  if (result.rowCount === 0) {
    throw new Error("Default 'STAFF' role is not configured in the roles table.");
  }

  return result.rows[0].id;
}

/**
 * Finds a user by case-insensitive email along with their assigned role name.
 */
async function findUserByEmail(email: string): Promise<DbUserRow | null> {
  const result = await pool.query<DbUserRow>(
    `SELECT
       u.id,
       u.full_name,
       u.email,
       u.password_hash,
       u.google_sub,
       u.auth_provider,
       u.role_id,
       r.name AS role_name,
       u.is_active
     FROM users u
     JOIN roles r ON r.id = u.role_id
     WHERE LOWER(u.email) = LOWER($1)
     LIMIT 1`,
    [email]
  );

  return result.rows[0] ?? null;
}

/**
 * Updates last_login_at and updated_at timestamps after a successful sign-in.
 */
async function touchLastLogin(userId: string): Promise<void> {
  await pool.query(
    `UPDATE users SET last_login_at = NOW(), updated_at = NOW() WHERE id = $1`,
    [userId]
  );
}

/**
 * Email delivery helper for password reset links.
 * Wire Nodemailer, Resend, or another provider here when delivery is enabled.
 */
async function sendPasswordResetEmail(email: string, resetUrl: string): Promise<void> {
  if (process.env.EMAIL_DELIVERY_ENABLED === 'true') {
    // TODO: Integrate Nodemailer or Resend here when credentials are available
    return;
  }

  if (process.env.NODE_ENV !== 'production') {
    console.info(
      `[DEV EMAIL LIMITATION] Email provider not configured. Reset link for ${email}: ${resetUrl}`
    );
  }
}

/**
 * POST /auth/forgot-password
 * Generates a single-use SHA-256 hashed reset token for active accounts.
 */
export async function forgotPassword(req: Request, res: Response) {
  // Always return a generic message to avoid leaking whether an email exists
  const genericResponse = {
    message:
      'If an account exists with that email address, password reset instructions have been issued.',
  };

  try {
    const parsed = forgotPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        message: parsed.error.issues[0]?.message || 'Please enter a valid email address.',
      });
    }

    const user = await findUserByEmail(parsed.data.email);

    if (!user || !user.is_active) {
      return res.json(genericResponse);
    }

    // Invalidate any previously unused reset tokens for this user
    await pool.query(
      `UPDATE password_reset_tokens
       SET used_at = NOW()
       WHERE user_id = $1 AND used_at IS NULL`,
      [user.id]
    );

    // Generate a random raw token, store only its hash, and set expiration
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MINUTES * 60 * 1000);

    await pool.query(
      `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
       VALUES ($1, $2, $3)`,
      [user.id, tokenHash, expiresAt]
    );

    const resetUrl = `${FRONTEND_URL}/reset-password?token=${encodeURIComponent(rawToken)}`;
    await sendPasswordResetEmail(user.email, resetUrl);

    return res.json(genericResponse);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Forgot password request failed.';
    console.error('Forgot password error:', message);
    return res.status(500).json({ message: 'Unable to process password reset request.' });
  }
}

/**
 * POST /auth/reset-password
 * Validates a reset token, marks it as used, and updates the user's password hash.
 */
export async function resetPassword(req: Request, res: Response) {
  try {
    const parsed = resetPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        message: parsed.error.issues[0]?.message || 'Invalid password reset details.',
        errors: parsed.error.flatten().fieldErrors,
      });
    }

    const { token, password } = parsed.data;
    const tokenHash = hashToken(token);

    // Look up the hashed token record
    const tokenResult = await pool.query<{
      id: string;
      user_id: string;
      expires_at: string;
      used_at: string | null;
    }>(
      `SELECT id, user_id, expires_at, used_at
       FROM password_reset_tokens
       WHERE token_hash = $1
       LIMIT 1`,
      [tokenHash]
    );

    const resetRecord = tokenResult.rows[0];

    // Reject missing, already-used, or expired tokens
    if (
      !resetRecord ||
      resetRecord.used_at !== null ||
      new Date(resetRecord.expires_at).getTime() < Date.now()
    ) {
      return res.status(400).json({
        message: 'This password reset link is invalid or has expired.',
      });
    }

    const newPasswordHash = await bcrypt.hash(password, 12);

    // Mark token as consumed so it cannot be reused
    await pool.query(
      `UPDATE password_reset_tokens SET used_at = NOW() WHERE id = $1`,
      [resetRecord.id]
    );

    // Update password and upgrade GOOGLE-only accounts to HYBRID
    await pool.query(
      `UPDATE users
       SET password_hash = $1,
           auth_provider = CASE WHEN auth_provider = 'GOOGLE' THEN 'HYBRID' ELSE auth_provider END,
           updated_at = NOW()
       WHERE id = $2`,
      [newPasswordHash, resetRecord.user_id]
    );

    return res.json({
      message:
        'Password has been reset successfully. You can now sign in with your new password.',
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Reset password failed.';
    console.error('Reset password error:', message);
    return res.status(500).json({ message: 'Unable to reset password. Please try again.' });
  }
}

/**
 * POST /auth/register
 * Registers a new local user with the default STAFF role and issues auth tokens.
 */
export async function register(req: Request, res: Response) {
  try {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        message: parsed.error.issues[0]?.message || 'Invalid registration details',
        errors: parsed.error.flatten().fieldErrors,
      });
    }

    const { fullName, email, password } = parsed.data;
    const normalizedEmail = email.toLowerCase();

    // Prevent duplicate accounts for the same email address
    const existing = await findUserByEmail(normalizedEmail);
    if (existing) {
      return res.status(409).json({
        message: 'An account with this email address already exists.',
      });
    }

    const staffRoleId = await getStaffRoleId();
    const passwordHash = await bcrypt.hash(password, 12);

    // Always assign STAFF role on registration; ignore any client-supplied role
    const inserted = await pool.query<DbUserRow>(
      `INSERT INTO users (
         full_name,
         email,
         password_hash,
         google_sub,
         auth_provider,
         role_id,
         is_active,
         last_login_at
       )
       VALUES ($1, $2, $3, NULL, 'LOCAL', $4, TRUE, NOW())
       RETURNING
         id,
         full_name,
         email,
         password_hash,
         google_sub,
         auth_provider,
         role_id,
         'STAFF'::text AS role_name,
         is_active`,
      [fullName, normalizedEmail, passwordHash, staffRoleId]
    );

    const createdUser = inserted.rows[0];
    const authUser = {
      id: createdUser.id,
      fullName: createdUser.full_name,
      email: createdUser.email,
      role: createdUser.role_name,
    };

    const { accessToken, refreshToken } = issueTokens(authUser, false);

    return res.status(201).json({
      message: 'Registration successful. Account created with STAFF role.',
      token: accessToken,
      refreshToken,
      user: authUser,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to complete registration.';
    console.error('Register error:', message);
    return res.status(500).json({ message: 'Unable to complete registration. Please try again.' });
  }
}

/**
 * POST /auth/login
 * Authenticates a user with email and password and issues JWT tokens.
 */
export async function login(req: Request, res: Response) {
  const genericInvalidMessage = 'Invalid email or password.';

  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        message: parsed.error.issues[0]?.message || genericInvalidMessage,
      });
    }

    const { email, password, rememberMe } = parsed.data;
    const user = await findUserByEmail(email.toLowerCase());

    // Reject missing, inactive, or passwordless accounts with a generic error
    if (!user || !user.is_active || !user.password_hash) {
      return res.status(401).json({ message: genericInvalidMessage });
    }

    const isMatch = await bcrypt.compare(password, user.password_hash);
    if (!isMatch) {
      return res.status(401).json({ message: genericInvalidMessage });
    }

    await touchLastLogin(user.id);

    const authUser = {
      id: user.id,
      fullName: user.full_name,
      email: user.email,
      role: user.role_name,
    };

    const { accessToken, refreshToken } = issueTokens(authUser, rememberMe);

    return res.json({
      message: 'Signed in successfully.',
      token: accessToken,
      refreshToken,
      user: authUser,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Login failed.';
    console.error('Login error:', message);
    return res.status(500).json({ message: 'Login failed. Please try again.' });
  }
}

/**
 * POST /auth/refresh
 * Validates a refresh token and issues a fresh access token.
 */
export async function refresh(req: Request, res: Response) {
  try {
    const { refreshToken } = req.body || {};
    if (!refreshToken || typeof refreshToken !== 'string') {
      return res.status(401).json({ message: 'Refresh token is required.' });
    }

    const hashed = hashToken(refreshToken);
    const record = validRefreshTokens.get(hashed);

    // Remove expired tokens and reject invalid sessions
    if (!record || record.expiresAt < Date.now()) {
      validRefreshTokens.delete(hashed);
      return res.status(401).json({ message: 'Session expired. Please sign in again.' });
    }

    verifyRefreshToken(refreshToken);

    const { accessToken } = issueTokens(
      {
        id: record.userId,
        fullName: record.fullName,
        email: record.email,
        role: record.role,
      },
      true
    );

    return res.json({
      token: accessToken,
      user: {
        id: record.userId,
        fullName: record.fullName,
        email: record.email,
        role: record.role,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid refresh token.';
    console.error('Refresh token error:', message);
    return res.status(401).json({ message: 'Invalid or expired refresh token.' });
  }
}

/**
 * POST /auth/logout
 * Revokes the provided refresh token from the active store.
 */
export async function logout(req: Request, res: Response) {
  try {
    const { refreshToken } = req.body || {};
    if (refreshToken && typeof refreshToken === 'string') {
      validRefreshTokens.delete(hashToken(refreshToken));
    }

    return res.json({ message: 'Logged out successfully.' });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Logout failed.';
    console.error('Logout error:', message);
    return res.status(500).json({ message: 'Failed to log out cleanly.' });
  }
}

/**
 * POST /auth/google
 * Verifies a Google ID token, links or creates the user account, and issues tokens.
 */
export async function googleLogin(req: Request, res: Response) {
  try {
    const parsed = googleAuthSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        message: parsed.error.issues[0]?.message || 'Google ID token is required.',
      });
    }

    if (!GOOGLE_CLIENT_ID) {
      console.error('GOOGLE_CLIENT_ID environment variable is missing.');
      return res.status(500).json({ message: 'Google Sign-In is not configured on the server.' });
    }

    const { idToken, rememberMe } = parsed.data;

    // Verify token signature and audience against the configured Google Client ID
    const ticket = await googleClient.verifyIdToken({
      idToken,
      audience: GOOGLE_CLIENT_ID,
    });

    const payload = ticket.getPayload();
    if (!payload || !payload.sub || !payload.email || payload.email_verified !== true) {
      return res.status(401).json({
        message: 'Google identity could not be verified.',
      });
    }

    const verifiedEmail = payload.email.trim().toLowerCase();
    const googleSub = payload.sub;
    const googleName = payload.name?.trim() || verifiedEmail.split('@')[0];

    let user = await findUserByEmail(verifiedEmail);

    if (user) {
      if (!user.is_active) {
        return res.status(403).json({
          message: 'This account is inactive. Please contact an administrator.',
        });
      }

      // Guard against linking a different Google subject ID to an existing one
      if (user.google_sub && user.google_sub !== googleSub) {
        return res.status(401).json({
          message: 'Google account mismatch for this email address.',
        });
      }

      const nextProvider: 'GOOGLE' | 'HYBRID' = user.password_hash ? 'HYBRID' : 'GOOGLE';

      const updated = await pool.query<DbUserRow>(
        `UPDATE users
         SET google_sub = COALESCE(google_sub, $1),
             auth_provider = $2,
             last_login_at = NOW(),
             updated_at = NOW()
         WHERE id = $3
         RETURNING
           id,
           full_name,
           email,
           password_hash,
           google_sub,
           auth_provider,
           role_id,
           $4::text AS role_name,
           is_active`,
        [googleSub, nextProvider, user.id, user.role_name]
      );

      user = updated.rows[0];
    } else {
      // New Google user always receives default STAFF role; never elevated privileges
      const staffRoleId = await getStaffRoleId();

      const inserted = await pool.query<DbUserRow>(
        `INSERT INTO users (
           full_name,
           email,
           password_hash,
           google_sub,
           auth_provider,
           role_id,
           is_active,
           last_login_at
         )
         VALUES ($1, $2, NULL, $3, 'GOOGLE', $4, TRUE, NOW())
         RETURNING
           id,
           full_name,
           email,
           password_hash,
           google_sub,
           auth_provider,
           role_id,
           'STAFF'::text AS role_name,
           is_active`,
        [googleName, verifiedEmail, googleSub, staffRoleId]
      );

      user = inserted.rows[0];
    }

    const authUser = {
      id: user.id,
      fullName: user.full_name,
      email: user.email,
      role: user.role_name,
    };

    const { accessToken, refreshToken } = issueTokens(authUser, rememberMe);

    return res.json({
      message: 'Google Sign-In successful.',
      token: accessToken,
      refreshToken,
      user: authUser,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Google token verification failed.';
    console.error('Google login error:', message);
    return res.status(401).json({ message: 'Google authentication failed. Please try again.' });
  }
}