import { Request, Response, NextFunction } from 'express';
import {
  PO_STATUSES,
  PurchaseOrderStatus,
  createPurchaseOrderSchema,
  receivePurchaseOrderSchema,
  updatePurchaseOrderStatusSchema,
} from '../validators/purchaseOrderValidator';
import {
  PurchaseOrderError,
  PurchaseOrderListFilters,
  createPurchaseOrder,
  getPurchaseOrderById,
  getPurchaseOrderSummary,
  listPurchaseOrders,
  receivePurchaseOrderGoods,
  updatePurchaseOrderStatus,
} from '../services/purchaseOrderService';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const ALLOWED_SORT_BY = [
  'order_date',
  'expected_delivery_date',
  'total_amount',
  'po_number',
] as const;

const ALLOWED_SORT_ORDER = ['asc', 'desc'] as const;

function getParamId(rawId: string | string[] | undefined): string {
  if (Array.isArray(rawId)) {
    return rawId[0] ?? '';
  }
  return rawId ?? '';
}

export async function summary(
  _req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const data = await getPurchaseOrderSummary();
    res.status(200).json(data);
  } catch (err) {
    next(err);
  }
}

export async function index(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const filters: PurchaseOrderListFilters = {};

    if (typeof req.query.search === 'string' && req.query.search.trim() !== '') {
      filters.search = req.query.search.trim();
    }

    if (typeof req.query.status === 'string' && req.query.status.trim() !== '') {
      const upper = req.query.status.trim().toUpperCase();
      if (!PO_STATUSES.includes(upper as PurchaseOrderStatus)) {
        res.status(400).json({
          message: `Invalid status. Allowed: ${PO_STATUSES.join(', ')}`,
        });
        return;
      }
      filters.status = upper as PurchaseOrderStatus;
    }

    if (
      typeof req.query.supplierId === 'string' &&
      req.query.supplierId.trim() !== ''
    ) {
      const trimmed = req.query.supplierId.trim();
      if (!UUID_REGEX.test(trimmed)) {
        res.status(400).json({ message: 'Invalid supplierId query parameter' });
        return;
      }
      filters.supplierId = trimmed;
    }

    if (typeof req.query.sortBy === 'string' && req.query.sortBy.trim() !== '') {
      const sortBy = req.query.sortBy.trim() as NonNullable<
        PurchaseOrderListFilters['sortBy']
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
        .toLowerCase() as NonNullable<PurchaseOrderListFilters['sortOrder']>;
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

    const result = await listPurchaseOrders(filters);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
}

export async function show(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const id = getParamId(req.params.id);
    if (!UUID_REGEX.test(id)) {
      res.status(400).json({ message: 'Invalid purchase order ID' });
      return;
    }

    const purchaseOrder = await getPurchaseOrderById(id);
    res.status(200).json({ purchaseOrder });
  } catch (err) {
    if (err instanceof PurchaseOrderError) {
      res.status(err.statusCode).json({ message: err.message });
      return;
    }
    next(err);
  }
}

export async function create(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const parsed = createPurchaseOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        message: 'Validation failed',
        errors: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const purchaseOrder = await createPurchaseOrder(parsed.data, req.user!.id);
    res.status(201).json({
      message: 'Purchase order created successfully',
      purchaseOrder,
    });
  } catch (err) {
    if (err instanceof PurchaseOrderError) {
      res.status(err.statusCode).json({ message: err.message });
      return;
    }
    next(err);
  }
}

export async function patchStatus(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const id = getParamId(req.params.id);
    if (!UUID_REGEX.test(id)) {
      res.status(400).json({ message: 'Invalid purchase order ID' });
      return;
    }

    const parsed = updatePurchaseOrderStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        message: 'Validation failed',
        errors: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const purchaseOrder = await updatePurchaseOrderStatus(
      id,
      parsed.data.status,
      req.user!.id
    );
    res.status(200).json({
      message: 'Purchase order status updated successfully',
      purchaseOrder,
    });
  } catch (err) {
    if (err instanceof PurchaseOrderError) {
      res.status(err.statusCode).json({ message: err.message });
      return;
    }
    next(err);
  }
}

export async function receive(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const id = getParamId(req.params.id);
    if (!UUID_REGEX.test(id)) {
      res.status(400).json({ message: 'Invalid purchase order ID' });
      return;
    }

    const parsed = receivePurchaseOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        message: 'Validation failed',
        errors: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const purchaseOrder = await receivePurchaseOrderGoods(
      id,
      parsed.data,
      req.user!.id
    );
    res.status(200).json({
      message: 'Goods received and inventory updated successfully',
      purchaseOrder,
    });
  } catch (err) {
    if (err instanceof PurchaseOrderError) {
      res.status(err.statusCode).json({ message: err.message });
      return;
    }
    next(err);
  }
}