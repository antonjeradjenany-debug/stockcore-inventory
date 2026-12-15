import { PoolClient } from 'pg';
import { pool, query } from '../config/db';
import { recordAuditLog } from '../utils/audit';
import { syncStockNotifications } from './notificationService';
import {
  AdjustmentType,
  CreateStockAdjustmentInput,
} from '../validators/stockAdjustmentValidator';

export interface StockAdjustmentRecord {
  id: string;
  product_id: string;
  product_name: string;
  product_sku: string;
  currency: string;
  adjustment_type: AdjustmentType;
  quantity_delta: number;
  previous_quantity: number;
  new_quantity: number;
  low_stock_threshold: number;
  is_low_stock: boolean;
  is_out_of_stock: boolean;
  reason: string;
  performed_by: string;
  performed_by_name?: string;
  performed_by_email?: string;
  created_at: string;
}

export interface StockAdjustmentFilters {
  productId?: string;
  adjustmentType?: AdjustmentType;
  search?: string;
  performedBy?: string;
  fromDate?: string;
  toDate?: string;
  sortBy?: 'created_at' | 'quantity_delta' | 'new_quantity' | 'product_name';
  sortOrder?: 'asc' | 'desc';
  page?: number;
  limit?: number;
}

export interface PaginatedStockAdjustments {
  adjustments: StockAdjustmentRecord[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface StockNotificationPayload {
  productId: string;
  productName: string;
  sku: string;
  previousQuantity: number;
  newQuantity: number;
  lowStockThreshold: number;
}

export class StockAdjustmentError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

function computeNextQuantity(
  adjustmentType: AdjustmentType,
  currentQuantity: number,
  quantity: number
): { newQuantity: number; quantityDelta: number } {
  switch (adjustmentType) {
    case 'IN':
    case 'INITIAL_STOCK':
    case 'RESTOCK': {
      const newQuantity = currentQuantity + quantity;
      return { newQuantity, quantityDelta: newQuantity - currentQuantity };
    }
    case 'OUT':
    case 'SALE_DEDUCTION':
    case 'DAMAGE_LOSS': {
      const newQuantity = currentQuantity - quantity;
      if (newQuantity < 0) {
        throw new StockAdjustmentError(
          `Insufficient stock. Current stock is ${currentQuantity}, requested deduction is ${quantity}`,
          400
        );
      }
      return { newQuantity, quantityDelta: newQuantity - currentQuantity };
    }
    case 'ADJUSTMENT':
    case 'MANUAL_CORRECTION': {
      if (quantity < 0) {
        throw new StockAdjustmentError(
          'Adjusted stock quantity cannot be negative',
          400
        );
      }
      const newQuantity = quantity;
      return { newQuantity, quantityDelta: newQuantity - currentQuantity };
    }
  }
}

async function applyStockAdjustmentInTx(
  client: PoolClient,
  input: CreateStockAdjustmentInput,
  actorUserId: string
): Promise<{
  record: StockAdjustmentRecord;
  notificationPayload: StockNotificationPayload;
}> {
  const productRes = await client.query<{
    id: string;
    name: string;
    sku: string;
    stock_quantity: number;
    low_stock_threshold: number;
  }>(
    `SELECT id, name, sku, stock_quantity, low_stock_threshold
     FROM products
     WHERE id = $1 AND COALESCE(is_deleted, false) = false
     FOR UPDATE`,
    [input.productId]
  );

  const product = productRes.rows[0];
  if (!product) {
    throw new StockAdjustmentError('Product not found', 404);
  }

  const previousQuantity = Number(product.stock_quantity);
  const threshold = Number(product.low_stock_threshold);
  const { newQuantity, quantityDelta } = computeNextQuantity(
    input.adjustmentType,
    previousQuantity,
    input.quantity
  );

  await client.query(
    `UPDATE products
     SET stock_quantity = $1, updated_by = $2, updated_at = NOW()
     WHERE id = $3`,
    [newQuantity, actorUserId, product.id]
  );

  const txRes = await client.query<{
    id: string;
    product_id: string;
    adjustment_type: AdjustmentType;
    quantity_delta: number;
    previous_quantity: number;
    new_quantity: number;
    reason: string;
    performed_by: string;
    created_at: string;
  }>(
    `INSERT INTO inventory_transactions (
       product_id,
       adjustment_type,
       quantity_delta,
       previous_quantity,
       new_quantity,
       reason,
       performed_by
     )
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING
       id,
       product_id,
       adjustment_type,
       quantity_delta,
       previous_quantity,
       new_quantity,
       reason,
       performed_by,
       created_at`,
    [
      product.id,
      input.adjustmentType,
      quantityDelta,
      previousQuantity,
      newQuantity,
      input.reason,
      actorUserId,
    ]
  );

  const tx = txRes.rows[0];
  const isOutOfStock = newQuantity === 0;
  const isLowStock = newQuantity <= threshold;

  return {
    record: {
      ...tx,
      product_name: product.name,
      product_sku: product.sku,
      currency: 'LKR',
      low_stock_threshold: threshold,
      is_low_stock: isLowStock,
      is_out_of_stock: isOutOfStock,
    },
    notificationPayload: {
      productId: product.id,
      productName: product.name,
      sku: product.sku,
      previousQuantity,
      newQuantity,
      lowStockThreshold: threshold,
    },
  };
}

/**
 * Executes a stock adjustment inside an existing PostgreSQL transaction client.
 * Intended for callers like Goods Receiving so PO item updates and Stock IN
 * commit or roll back atomically together.
 */
export async function createStockAdjustmentWithClient(
  client: PoolClient,
  input: CreateStockAdjustmentInput,
  actorUserId: string
): Promise<{
  adjustment: StockAdjustmentRecord;
  notificationPayload: StockNotificationPayload;
}> {
  const { record, notificationPayload } = await applyStockAdjustmentInTx(
    client,
    input,
    actorUserId
  );
  return { adjustment: record, notificationPayload };
}

export async function createStockAdjustment(
  input: CreateStockAdjustmentInput,
  actorUserId: string
): Promise<StockAdjustmentRecord> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { record, notificationPayload } = await applyStockAdjustmentInTx(
      client,
      input,
      actorUserId
    );
    await client.query('COMMIT');

    // Synchronize low-stock / out-of-stock alerts after transaction commits
    await syncStockNotifications(notificationPayload);

    await recordAuditLog({
      actorUserId,
      action: 'STOCK_ADJUSTED',
      entityType: 'STOCK_ADJUSTMENT',
      entityId: String(record.id),
      summary: `${input.adjustmentType} (${record.quantity_delta >= 0 ? `+${record.quantity_delta}` : record.quantity_delta}) for "${record.product_name}" (${record.previous_quantity} -> ${record.new_quantity})`,
      metadata: {
        transactionId: record.id,
        productId: record.product_id,
        sku: record.product_sku,
        currency: 'LKR',
        adjustmentType: input.adjustmentType,
        quantityDelta: record.quantity_delta,
        previousQuantity: record.previous_quantity,
        newQuantity: record.new_quantity,
        isLowStock: record.is_low_stock,
        isOutOfStock: record.is_out_of_stock,
        reason: input.reason,
      },
    });

    return record;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function listStockAdjustments(
  filters: StockAdjustmentFilters = {}
): Promise<PaginatedStockAdjustments> {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (filters.productId) {
    params.push(filters.productId);
    conditions.push(`it.product_id = $${params.length}`);
  }

  if (filters.adjustmentType) {
    params.push(filters.adjustmentType);
    conditions.push(`it.adjustment_type = $${params.length}`);
  }

  if (filters.performedBy) {
    params.push(filters.performedBy);
    conditions.push(`it.performed_by = $${params.length}`);
  }

  if (filters.search && filters.search.trim() !== '') {
    params.push(`%${filters.search.trim()}%`);
    const pIdx = params.length;
    conditions.push(
      `(p.name ILIKE $${pIdx} OR p.sku ILIKE $${pIdx} OR it.reason ILIKE $${pIdx} OR u.full_name ILIKE $${pIdx})`
    );
  }

  if (filters.fromDate) {
    params.push(filters.fromDate);
    conditions.push(`it.created_at >= $${params.length}::timestamptz`);
  }

  if (filters.toDate) {
    params.push(filters.toDate);
    conditions.push(`it.created_at <= $${params.length}::timestamptz`);
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const sortColumnMap: Record<
    NonNullable<StockAdjustmentFilters['sortBy']>,
    string
  > = {
    created_at: 'it.created_at',
    quantity_delta: 'it.quantity_delta',
    new_quantity: 'it.new_quantity',
    product_name: 'p.name',
  };
  const sortCol = sortColumnMap[filters.sortBy ?? 'created_at'];
  const sortDir = filters.sortOrder === 'asc' ? 'ASC' : 'DESC';

  const page = filters.page && filters.page > 0 ? filters.page : 1;
  const limit =
    filters.limit && filters.limit > 0 && filters.limit <= 200
      ? filters.limit
      : 20;
  const offset = (page - 1) * limit;

  const countRes = await query<{ count: string }>(
    `SELECT COUNT(*)::text AS count
     FROM inventory_transactions it
     INNER JOIN products p ON p.id = it.product_id
     LEFT JOIN users u ON u.id = it.performed_by
     ${whereClause}`,
    params
  );
  const total = Number(countRes.rows[0]?.count ?? 0);

  const dataParams = [...params, limit, offset];
  const result = await query<{
    id: string;
    product_id: string;
    product_name: string;
    product_sku: string;
    adjustment_type: AdjustmentType;
    quantity_delta: number;
    previous_quantity: number;
    new_quantity: number;
    low_stock_threshold: number;
    reason: string;
    performed_by: string;
    performed_by_name: string | null;
    performed_by_email: string | null;
    created_at: string;
  }>(
    `SELECT
       it.id,
       it.product_id,
       p.name AS product_name,
       p.sku AS product_sku,
       it.adjustment_type,
       it.quantity_delta,
       it.previous_quantity,
       it.new_quantity,
       COALESCE(p.low_stock_threshold, 0) AS low_stock_threshold,
       it.reason,
       it.performed_by,
       u.full_name AS performed_by_name,
       u.email AS performed_by_email,
       it.created_at
     FROM inventory_transactions it
     INNER JOIN products p ON p.id = it.product_id
     LEFT JOIN users u ON u.id = it.performed_by
     ${whereClause}
     ORDER BY ${sortCol} ${sortDir}
     LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
    dataParams
  );

  const adjustments: StockAdjustmentRecord[] = result.rows.map((row) => ({
    ...row,
    performed_by_name: row.performed_by_name ?? undefined,
    performed_by_email: row.performed_by_email ?? undefined,
    currency: 'LKR',
    is_low_stock: Number(row.new_quantity) <= Number(row.low_stock_threshold),
    is_out_of_stock: Number(row.new_quantity) === 0,
  }));

  return {
    adjustments,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}