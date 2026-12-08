import { Request, Response, NextFunction } from 'express';
import {
  ADJUSTMENT_TYPES,
  AdjustmentType,
  createStockAdjustmentSchema,
} from '../validators/stockAdjustmentValidator';
import {
  StockAdjustmentError,
  StockAdjustmentFilters,
  createStockAdjustment,
  listStockAdjustments,
} from '../services/stockAdjustmentService';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const ALLOWED_SORT_BY = [
  'created_at',
  'quantity_delta',
  'new_quantity',
  'product_name',
] as const;

const ALLOWED_SORT_ORDER = ['asc', 'desc'] as const;

/**
 * POST /api/stock-adjustments
 * Validates the request payload and creates a new stock movement record.
 */
export async function create(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const parsed = createStockAdjustmentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        message: 'Validation failed',
        errors: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const adjustment = await createStockAdjustment(parsed.data, req.user!.id);

    res.status(201).json({
      message: 'Stock adjustment recorded successfully',
      adjustment,
    });
  } catch (err) {
    if (err instanceof StockAdjustmentError) {
      res.status(err.statusCode).json({ message: err.message });
      return;
    }

    next(err);
  }
}

/**
 * GET /api/stock-adjustments
 * Lists stock adjustments with search, filters, sorting, and pagination.
 */
export async function index(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const filters: StockAdjustmentFilters = {};

    if (
      typeof req.query.productId === 'string' &&
      req.query.productId.trim() !== ''
    ) {
      const trimmed = req.query.productId.trim();
      if (!UUID_REGEX.test(trimmed)) {
        res.status(400).json({ message: 'Invalid productId query parameter' });
        return;
      }
      filters.productId = trimmed;
    }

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
      filters.adjustmentType = upper as AdjustmentType;
    }

    if (
      typeof req.query.performedBy === 'string' &&
      req.query.performedBy.trim() !== ''
    ) {
      const trimmedUser = req.query.performedBy.trim();
      if (!UUID_REGEX.test(trimmedUser)) {
        res.status(400).json({ message: 'Invalid performedBy query parameter' });
        return;
      }
      filters.performedBy = trimmedUser;
    }

    if (typeof req.query.search === 'string' && req.query.search.trim() !== '') {
      filters.search = req.query.search.trim();
    }

    if (
      typeof req.query.fromDate === 'string' &&
      req.query.fromDate.trim() !== ''
    ) {
      const parsedFrom = Date.parse(req.query.fromDate.trim());
      if (Number.isNaN(parsedFrom)) {
        res.status(400).json({ message: 'Invalid fromDate query parameter' });
        return;
      }
      filters.fromDate = req.query.fromDate.trim();
    }

    if (typeof req.query.toDate === 'string' && req.query.toDate.trim() !== '') {
      const parsedTo = Date.parse(req.query.toDate.trim());
      if (Number.isNaN(parsedTo)) {
        res.status(400).json({ message: 'Invalid toDate query parameter' });
        return;
      }
      filters.toDate = req.query.toDate.trim();
    }

    if (typeof req.query.sortBy === 'string' && req.query.sortBy.trim() !== '') {
      const sortBy = req.query.sortBy.trim() as NonNullable<
        StockAdjustmentFilters['sortBy']
      >;
      if (!ALLOWED_SORT_BY.includes(sortBy)) {
        res.status(400).json({
          message: `Invalid sortBy. Allowed: ${ALLOWED_SORT_BY.join(', ')}`,
        });
        return;
      }
      filters.sortBy = sortBy;
    }

    if (
      typeof req.query.sortOrder === 'string' &&
      req.query.sortOrder.trim() !== ''
    ) {
      const sortOrder = req.query
        .sortOrder.trim()
        .toLowerCase() as NonNullable<StockAdjustmentFilters['sortOrder']>;
      if (!ALLOWED_SORT_ORDER.includes(sortOrder)) {
        res.status(400).json({
          message: `Invalid sortOrder. Allowed: ${ALLOWED_SORT_ORDER.join(', ')}`,
        });
        return;
      }
      filters.sortOrder = sortOrder;
    }

    if (typeof req.query.page === 'string' && req.query.page.trim() !== '') {
      const parsedPage = Number(req.query.page);
      if (!Number.isInteger(parsedPage) || parsedPage <= 0) {
        res.status(400).json({ message: 'Invalid page query parameter' });
        return;
      }
      filters.page = parsedPage;
    }

    if (typeof req.query.limit === 'string' && req.query.limit.trim() !== '') {
      const parsedLimit = Number(req.query.limit);
      if (!Number.isInteger(parsedLimit) || parsedLimit <= 0) {
        res.status(400).json({ message: 'Invalid limit query parameter' });
        return;
      }
      filters.limit = parsedLimit;
    }

    const result = await listStockAdjustments(filters);

    res.status(200).json({
      adjustments: result.adjustments,
      pagination: result.pagination,
    });
  } catch (err) {
    next(err);
  }
}