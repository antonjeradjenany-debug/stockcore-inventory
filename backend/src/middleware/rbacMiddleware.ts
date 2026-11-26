import { Request, Response, NextFunction } from 'express';

/**
 * Express middleware factory that checks whether the authenticated user's role
 * matches any of the specified allowed roles.
 * Must run after the authentication middleware so `req.user` is populated.
 */
export function authorizeRoles(...allowedRoles: string[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    // Reject unauthenticated requests before evaluating role permissions
    if (!req.user) {
      res.status(401).json({ message: 'Authentication required' });
      return;
    }

    // Normalize both the current user's role and allowed roles for case-insensitive comparison
    const userRole = req.user.role.toUpperCase();
    const normalizedAllowed = allowedRoles.map((r) => r.toUpperCase());

    if (!normalizedAllowed.includes(userRole)) {
      res.status(403).json({
        message: 'Forbidden: insufficient permissions for this action',
      });
      return;
    }

    // Authorization succeeded; pass control to the next middleware or handler
    next();
  };
}