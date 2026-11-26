// backend/src/routes/authResetRoutes.ts
import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { query } from '../config/db';

const router = Router();

/**
 * Computes a SHA-256 hex digest so raw reset codes are never stored in the database.
 */
function hashToken(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

/**
 * Enforces minimum password complexity: at least 8 characters with
 * uppercase, lowercase, and numeric characters.
 */
function isStrongPassword(password: string): boolean {
  return (
    password.length >= 8 &&
    /[A-Z]/.test(password) &&
    /[a-z]/.test(password) &&
    /[0-9]/.test(password)
  );
}

/**
 * POST /api/auth/request-reset-code (aliased as POST /api/auth/forgot-password)
 * Generates a 6-digit single-use reset code with a 10-minute expiration for local accounts.
 */
async function handleRequestResetCode(req: Request, res: Response) {
  try {
    // Normalize email input
    const email =
      typeof req.body?.email === 'string'
        ? req.body.email.trim().toLowerCase()
        : '';

    if (!email) {
      return res.status(400).json({ message: 'Email address is required.' });
    }

    // Look up the user account by email
    const userRes = await query<{
      id: string;
      email: string;
      full_name: string | null;
      auth_provider: string | null;
      is_active: boolean | null;
    }>(
      `SELECT id, email, full_name, auth_provider, is_active
       FROM users
       WHERE LOWER(email) = $1`,
      [email]
    );

    if (userRes.rows.length === 0) {
      return res
        .status(404)
        .json({ message: 'No account found with this email.' });
    }

    const user = userRes.rows[0];

    // Reject inactive accounts
    if (user.is_active === false) {
      return res.status(403).json({ message: 'This account is inactive.' });
    }

    // Block local password reset for Google-only sign-in accounts
    if (user.auth_provider === 'google') {
      return res.status(400).json({
        message:
          'This account uses Google Sign-In. Please sign in with Google.',
      });
    }

    // Invalidate any prior unused reset tokens for this user
    await query(
      `UPDATE password_reset_tokens
       SET used_at = NOW()
       WHERE user_id = $1 AND used_at IS NULL`,
      [user.id]
    );

    // Generate a 6-digit code, store its SHA-256 hash, and set a 10-minute expiry
    const resetCode = crypto.randomInt(100000, 999999).toString();
    const tokenHash = hashToken(resetCode);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

    await query(
      `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [crypto.randomUUID(), user.id, tokenHash, expiresAt.toISOString()]
    );

    return res.json({
      message: 'Reset code issued. Sending email...',
      email: user.email,
      fullName: user.full_name || 'User',
      resetCode,
      expiresInSeconds: 600,
    });
  } catch (err) {
    console.error('POST /api/auth/request-reset-code error:', err);
    return res.status(500).json({ message: 'Failed to generate reset code.' });
  }
}

// Register both the primary and legacy alias routes
router.post('/request-reset-code', handleRequestResetCode);
router.post('/forgot-password', handleRequestResetCode);

/**
 * POST /api/auth/reset-password
 * Verifies the 6-digit reset code, updates the user's password hash, and consumes the token.
 */
router.post('/reset-password', async (req: Request, res: Response) => {
  try {
    // Extract and normalize required fields
    const email =
      typeof req.body?.email === 'string'
        ? req.body.email.trim().toLowerCase()
        : '';
    const code =
      typeof req.body?.code === 'string'
        ? req.body.code.trim()
        : typeof req.body?.otp === 'string'
        ? req.body.otp.trim()
        : '';
    const newPassword =
      typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    const confirmPassword =
      typeof req.body?.confirmPassword === 'string'
        ? req.body.confirmPassword
        : '';

    if (!email || !code || !newPassword || !confirmPassword) {
      return res.status(400).json({ message: 'All fields are required.' });
    }

    if (!/^\d{6}$/.test(code)) {
      return res
        .status(400)
        .json({ message: 'Please enter a valid 6-digit reset code.' });
    }

    if (newPassword !== confirmPassword) {
      return res
        .status(400)
        .json({ message: 'New password and confirm password do not match.' });
    }

    if (!isStrongPassword(newPassword)) {
      return res.status(400).json({
        message:
          'Password must be 8+ characters with uppercase, lowercase, and a number.',
      });
    }

    // Verify the target user exists and supports local password reset
    const userRes = await query<{ id: string; auth_provider: string | null }>(
      `SELECT id, auth_provider FROM users WHERE LOWER(email) = $1`,
      [email]
    );

    if (userRes.rows.length === 0) {
      return res.status(404).json({ message: 'User not found.' });
    }

    const user = userRes.rows[0];

    if (user.auth_provider === 'google') {
      return res.status(400).json({
        message:
          'Password reset is not available for Google-authenticated accounts.',
      });
    }

    // Match the hashed reset code against an unused, non-expired token record
    const tokenHash = hashToken(code);
    const tokenRes = await query<{ id: string }>(
      `SELECT id
       FROM password_reset_tokens
       WHERE user_id = $1
         AND token_hash = $2
         AND used_at IS NULL
         AND expires_at > NOW()
       ORDER BY created_at DESC
       LIMIT 1`,
      [user.id, tokenHash]
    );

    if (tokenRes.rows.length === 0) {
      return res
        .status(400)
        .json({ message: 'Invalid or expired reset code.' });
    }

    // Hash the new password and persist both the password update and token consumption
    const newHash = await bcrypt.hash(newPassword, 10);

    await query(
      `UPDATE users
       SET password_hash = $1, updated_at = NOW()
       WHERE id = $2`,
      [newHash, user.id]
    );

    await query(
      `UPDATE password_reset_tokens
       SET used_at = NOW()
       WHERE id = $1`,
      [tokenRes.rows[0].id]
    );

    return res.json({
      message:
        'Password reset successful. You can now sign in with your new password.',
    });
  } catch (err) {
    console.error('POST /api/auth/reset-password error:', err);
    return res.status(500).json({ message: 'Failed to reset password.' });
  }
});

export default router;