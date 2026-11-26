import { Request, Response, NextFunction } from 'express';
import { listAuditLogs } from '../services/auditLogService';

// Regex to validate standard UUID v1–v5 strings
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * GET /audit-logs
 * Retrieves paginated audit logs filtered by optional query parameters.
 */
export async function index(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    // Extract and trim the optional "action" filter
    const action =
      typeof req.query.action === 'string' && req.query.action.trim() !== ''
        ? req.query.action.trim()
        : undefined;

    // Extract and trim the optional "entityType" filter
    const entityType =
      typeof req.query.entityType === 'string' &&
      req.query.entityType.trim() !== ''
        ? req.query.entityType.trim()
        : undefined;

    // Validate "actorUserId" as a UUID if provided
    let actorUserId: string | undefined;
    if (
      typeof req.query.actorUserId === 'string' &&
      req.query.actorUserId.trim() !== ''
    ) {
      const trimmed = req.query.actorUserId.trim();

      if (!UUID_REGEX.test(trimmed)) {
        res.status(400).json({ message: 'Invalid actorUserId query parameter' });
        return;
      }

      actorUserId = trimmed;
    }

    // Extract and trim the optional "search" keyword
    const search =
      typeof req.query.search === 'string' && req.query.search.trim() !== ''
        ? req.query.search.trim()
        : undefined;

    // Validate "limit" as a positive integer if provided
    let limit: number | undefined;
    if (typeof req.query.limit === 'string' && req.query.limit.trim() !== '') {
      const parsedLimit = Number(req.query.limit);

      if (!Number.isInteger(parsedLimit) || parsedLimit <= 0) {
        res.status(400).json({ message: 'Invalid limit query parameter' });
        return;
      }

      limit = parsedLimit;
    }

    // Validate "offset" as a non-negative integer if provided
    let offset: number | undefined;
    if (
      typeof req.query.offset === 'string' &&
      req.query.offset.trim() !== ''
    ) {
      const parsedOffset = Number(req.query.offset);

      if (!Number.isInteger(parsedOffset) || parsedOffset < 0) {
        res.status(400).json({ message: 'Invalid offset query parameter' });
        return;
      }

      offset = parsedOffset;
    }

    // Fetch filtered audit logs from the service layer and send the response
    const result = await listAuditLogs({
      action,
      entityType,
      actorUserId,
      search,
      limit,
      offset,
    });

    res.status(200).json(result);
  } catch (err) {
    // Forward unexpected errors to the Express error-handling middleware
    next(err);
  }
}