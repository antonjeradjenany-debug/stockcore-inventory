import { Request, Response, NextFunction } from 'express';
import {
  ADJUSTMENT_TYPES,
  AdjustmentType,
  createStockAdjustmentSchema,
} from '../validators/stockAdjustmentValidator';
import {
  StockAdjustmentError,
  createStockAdjustment,
  listStockAdjustments,
} from '../services/stockAdjustmentService';

// Regex to validate standard UUID v1–v5 identifiers
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * POST /stock-adjustments
 * Validates the request payload and creates a new stock adjustment record.
 */
export async function create(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    // Validate incoming stock adjustment fields against the Zod schema
    const parsed = createStockAdjustmentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        message: 'Validation failed',
        errors: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    // Persist the adjustment attributed to the authenticated user
    const adjustment = await createStockAdjustment(parsed.data, req.user!.id);

    res.status(201).json({
      message: 'Stock adjustment recorded successfully',
      adjustment,
    });
  } catch (err) {
    // Return domain-specific StockAdjustmentError responses directly
    if (err instanceof StockAdjustmentError) {
      res.status(err.statusCode).json({ message: err.message });
      return;
    }

    // Forward unexpected errors to the Express error-handling middleware
    next(err);
  }
}

/**
 * GET /stock-adjustments
 * Lists stock adjustments filtered by optional productId, adjustmentType, and limit.
 */
export async function index(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    // Validate optional productId query parameter as a UUID
    let productId: string | undefined;
    if (
      typeof req.query.productId === 'string' &&
      req.query.productId.trim() !== ''
    ) {
      const trimmed = req.query.productId.trim();

      if (!UUID_REGEX.test(trimmed)) {
        res.status(400).json({ message: 'Invalid productId query parameter' });
        return;
      }

      productId = trimmed;
    }

    // Validate optional adjustmentType query parameter against allowed types
    let adjustmentType: AdjustmentType | undefined;
    if (
      typeof req.query.adjustmentType === 'string' &&
      req.query.adjustmentType.trim() !== ''
    ) {
      const upper = req.query.adjustmentType.trim().toUpperCase();

      if (!ADJUSTMENT_TYPES.includes(upper as AdjustmentType)) {
        res.status(400).json({
          message: `Invalid adjustmentType. Allowed: ${ADJUSTMENT_TYPES.join(', ')}`,
        });
        return;
      }

      adjustmentType = upper as AdjustmentType;
    }

    // Validate optional limit query parameter as a positive integer
    let limit: number | undefined;
    if (typeof req.query.limit === 'string' && req.query.limit.trim() !== '') {
      const parsedLimit = Number(req.query.limit);

      if (!Number.isInteger(parsedLimit) || parsedLimit <= 0) {
        res.status(400).json({ message: 'Invalid limit query parameter' });
        return;
      }

      limit = parsedLimit;
    }

    // Retrieve filtered stock adjustments from the service layer
    const adjustments = await listStockAdjustments({
      productId,
      adjustmentType,
      limit,
    });

    res.status(200).json({ adjustments });
  } catch (err) {
    next(err);
  }
}