// backend/src/routes/profileRoutes.ts
import { Router, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { query } from '../config/db';
import { authenticate } from '../middleware/authMiddleware';

// Router for authenticated user profile management and password updates
const router = Router();

// Require a valid authenticated user for all profile routes
router.use(authenticate);

/**
 * GET /api/profile
 * Fetches the authenticated user's profile details, resolved role, and account status.
 */
router.get('/', async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ message: 'Unauthorized' });
    }

    // Query user metadata joined with the assigned role name
    const result = await query<{
      id: string;
      full_name: string;
      email: string;
      role: string;
      auth_provider: string | null;
      is_active: boolean | null;
      created_at: string | Date;
    }>(
      `SELECT
         u.id,
         u.full_name,
         u.email,
         COALESCE(r.name, u.role_id::text) AS role,
         u.auth_provider,
         u.is_active,
         u.created_at
       FROM users u
       LEFT JOIN roles r ON u.role_id = r.id
       WHERE u.id = $1`,
      [userId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'User not found' });
    }

    const u = result.rows[0];

    return res.json({
      id: u.id,
      fullName: u.full_name,
      email: u.email,
      role: u.role,
      authProvider: u.auth_provider || 'local',
      status: u.is_active === false ? 'Inactive' : 'Active',
      createdAt: u.created_at,
    });
  } catch (err) {
    console.error('GET /api/profile error:', err);
    return res.status(500).json({ message: 'Failed to load profile' });
  }
});

/**
 * PATCH /api/profile
 * Updates permitted profile fields (currently limited to fullName).
 */
router.patch('/', async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ message: 'Unauthorized' });
    }

    // Validate and normalize the display name
    const fullName =
      typeof req.body?.fullName === 'string' ? req.body.fullName.trim() : '';

    if (!fullName || fullName.length < 2) {
      return res
        .status(400)
        .json({ message: 'Full name must be at least 2 characters.' });
    }

    // Intentionally ignore protected fields such as role, is_active, or email
    const updated = await query<{
      id: string;
      full_name: string;
      email: string;
      role: string;
      auth_provider: string | null;
      is_active: boolean | null;
    }>(
      `WITH updated_user AS (
         UPDATE users
         SET full_name = $1, updated_at = NOW()
         WHERE id = $2
         RETURNING id, full_name, email, role_id, auth_provider, is_active
       )
       SELECT
         u.id,
         u.full_name,
         u.email,
         COALESCE(r.name, u.role_id::text) AS role,
         u.auth_provider,
         u.is_active
       FROM updated_user u
       LEFT JOIN roles r ON u.role_id = r.id`,
      [fullName, userId]
    );

    if (updated.rows.length === 0) {
      return res.status(404).json({ message: 'User not found' });
    }

    const u = updated.rows[0];

    return res.json({
      message: 'Profile updated successfully.',
      profile: {
        id: u.id,
        fullName: u.full_name,
        email: u.email,
        role: u.role,
        authProvider: u.auth_provider || 'local',
        status: u.is_active === false ? 'Inactive' : 'Active',
      },
    });
  } catch (err) {
    console.error('PATCH /api/profile error:', err);
    return res.status(500).json({ message: 'Failed to update profile' });
  }
});

/**
 * POST /api/profile/change-password
 * Updates the password for local password-authenticated user accounts.
 */
router.post('/change-password', async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ message: 'Unauthorized' });
    }

    const { currentPassword, newPassword, confirmPassword } = req.body ?? {};

    if (!currentPassword || !newPassword || !confirmPassword) {
      return res
        .status(400)
        .json({ message: 'All password fields are required.' });
    }

    if (newPassword !== confirmPassword) {
      return res
        .status(400)
        .json({ message: 'New password and confirmation do not match.' });
    }

    // Enforce minimum password strength requirements
    if (
      newPassword.length < 8 ||
      !/[A-Z]/.test(newPassword) ||
      !/[a-z]/.test(newPassword) ||
      !/[0-9]/.test(newPassword)
    ) {
      return res.status(400).json({
        message:
          'Password must be 8+ chars with uppercase, lowercase, and a number.',
      });
    }

    // Retrieve stored password hash and authentication provider
    const userRes = await query<{
      id: string;
      password_hash: string | null;
      auth_provider: string | null;
    }>(
      `SELECT id, password_hash, auth_provider FROM users WHERE id = $1`,
      [userId]
    );

    if (userRes.rows.length === 0) {
      return res.status(404).json({ message: 'User not found' });
    }

    const user = userRes.rows[0];

    // Prevent password updates for Google-only sign-in accounts
    if (user.auth_provider === 'google' || !user.password_hash) {
      return res.status(400).json({
        message:
          'Password change is not available for Google-authenticated accounts.',
      });
    }

    // Verify the user's existing password before applying the new hash
    const validCurrent = await bcrypt.compare(
      currentPassword,
      user.password_hash
    );

    if (!validCurrent) {
      return res
        .status(400)
        .json({ message: 'Current password is incorrect.' });
    }

    // Hash and persist the new password
    const newHash = await bcrypt.hash(newPassword, 10);

    await query(
      `UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2`,
      [newHash, userId]
    );

    return res.json({ message: 'Password changed successfully.' });
  } catch (err) {
    console.error('POST /api/profile/change-password error:', err);
    return res.status(500).json({ message: 'Failed to change password' });
  }
});

export default router;