import { Request, Response, NextFunction } from 'express';

// Supported application roles for Role-Based Access Control (RBAC)
export type AppRole = 'SUPER_ADMIN' | 'ADMIN' | 'STAFF';

/**
 * Express middleware factory that restricts route access to one or more allowed roles.
 * Must run after the authentication middleware so `req.user` is populated.
 */
export function authorize(...allowedRoles: AppRole[]) {
  // Normalize allowed role names once during middleware setup
  const normalizedAllowed = allowedRoles.map((r) => r.toUpperCase());

  return (req: Request, res: Response, next: NextFunction): void => {
    // Reject unauthenticated requests before checking role permissions
    if (!req.user) {
      res.status(401).json({ message: 'Authentication required' });
      return;
    }

    // Compare the authenticated user's role case-insensitively against allowed roles
    const currentRole = (req.user.role || '').toUpperCase();
    if (!normalizedAllowed.includes(currentRole)) {
      res.status(403).json({
        message: 'Forbidden: you do not have permission to perform this action',
      });
      return;
    }

    // Role check passed; continue to the route handler
    next();
  };
}