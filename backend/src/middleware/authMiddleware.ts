import { Request, Response, NextFunction } from 'express';
import { query } from '../config/db';
import { verifyAccessToken } from '../utils/auth';

// Shape of the hydrated user record attached to authenticated requests
export interface AuthenticatedUser {
  id: string;
  email: string;
  full_name: string;
  role: string;
  is_active: boolean;
}

// Extend Express Request to include the optional authenticated user context
declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

/**
 * Express authentication middleware that verifies a JWT access token from the
 * Authorization header (or query parameter, e.g., for SSE streams) and loads
 * the current active user record from PostgreSQL.
 */
export async function authenticate(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    // Extract Bearer token from the Authorization header when present
    const authHeader = req.headers.authorization;
    const bearerToken =
      authHeader && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : undefined;

    // Fallback to a query token for clients (such as EventSource/SSE) that cannot set headers
    const queryToken =
      typeof req.query.token === 'string' && req.query.token.trim() !== ''
        ? req.query.token.trim()
        : undefined;

    const token = bearerToken || queryToken;

    if (!token) {
      res.status(401).json({ message: 'Authentication required' });
      return;
    }

    // Verify token signature and expiration
    const decoded = verifyAccessToken(token);

    // Fetch the user and current role from the database
    const result = await query<AuthenticatedUser>(
      `SELECT u.id, u.email, u.full_name, r.name AS role, u.is_active
       FROM users u
       JOIN roles r ON r.id = u.role_id
       WHERE u.id = $1`,
      [decoded.userId]
    );

    const user = result.rows[0];

    // Reject missing or deactivated accounts
    if (!user || !user.is_active) {
      res.status(401).json({ message: 'User account inactive or not found' });
      return;
    }

    // Attach user to the request and proceed to the next middleware or handler
    req.user = user;
    next();
  } catch {
    res.status(401).json({ message: 'Invalid or expired access token' });
  }
}