import { pool, query } from '../config/db';
import { recordAuditLog } from '../utils/audit';
import {
  AdjustmentType,
  CreateStockAdjustmentInput,
} from '../validators/stockAdjustmentValidator';

// Enriched stock adjustment record returned by creation and history endpoints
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
  reason: string;
  performed_by: string;
  created_at: string;
}

// Query filters for retrieving stock adjustment history
export interface StockAdjustmentFilters {
  productId?: string;
  adjustmentType?: AdjustmentType;
  limit?: number;
}

// Domain error carrying an HTTP status code for stock adjustment failures
export class StockAdjustmentError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

// Convert adjustment type and input quantity into a signed stock delta
function computeQuantityDelta(
  adjustmentType: AdjustmentType,
  quantity: number
): number {
  switch (adjustmentType) {
    case 'INITIAL_STOCK':
    case 'RESTOCK':
      if (quantity <= 0) {
        throw new StockAdjustmentError(
          `${adjustmentType} requires a positive quantity`,
          400
        );
      }
      return quantity;
    case 'SALE_DEDUCTION':
    case 'DAMAGE_LOSS':
      if (quantity === 0) {
        throw new StockAdjustmentError('quantity cannot be 0', 400);
      }
      return -Math.abs(quantity);
    case 'MANUAL_CORRECTION':
      return quantity;
  }
}

/**
 * Applies a stock adjustment inside a database transaction using row-level locking
 * (`FOR UPDATE`), prevents negative inventory balances, records an immutable
 * inventory transaction, and writes an audit log entry.
 */
export async function createStockAdjustment(
  input: CreateStockAdjustmentInput,
  actorUserId: string
): Promise<StockAdjustmentRecord> {
  const quantityDelta = computeQuantityDelta(
    input.adjustmentType,
    input.quantity
  );

  // Execute product lock, stock update, transaction insert, and audit log atomically
  const client = await pool.connect();
  let beganTransaction = false;

  try {
    await client.query('BEGIN');
    beganTransaction = true;

    // Lock the active product row to prevent concurrent race conditions on stock quantity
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
    const newQuantity = previousQuantity + quantityDelta;

    // Reject adjustments that would drive stock below zero
    if (newQuantity < 0) {
      throw new StockAdjustmentError(
        `Insufficient stock. Current stock is ${previousQuantity}, resulting stock would be ${newQuantity}`,
        400
      );
    }

    // Persist updated stock quantity on the product record
    await client.query(
      `UPDATE products
       SET stock_quantity = $1, updated_by = $2, updated_at = NOW()
       WHERE id = $3`,
      [newQuantity, actorUserId, product.id]
    );

    // Record the stock movement in the inventory transaction ledger and verify row creation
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
         performed_by,
         created_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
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
    if (!tx || !tx.id) {
      throw new StockAdjustmentError(
        'Failed to record inventory transaction history',
        500
      );
    }

    const isLowStock = newQuantity <= Number(product.low_stock_threshold);

    // Record the audit log inside the same transaction so it commits or rolls back atomically
    await recordAuditLog(
      {
        actorUserId,
        action: 'STOCK_ADJUSTED',
        entityType: 'STOCK_ADJUSTMENT',
        entityId: String(tx.id),
        summary: `${input.adjustmentType} (${quantityDelta >= 0 ? `+${quantityDelta}` : quantityDelta}) for "${product.name}" (${previousQuantity} -> ${newQuantity})`,
        metadata: {
          transactionId: tx.id,
          productId: product.id,
          sku: product.sku,
          currency: 'LKR',
          adjustmentType: input.adjustmentType,
          quantityDelta,
          previousQuantity,
          newQuantity,
          isLowStock,
          reason: input.reason,
        },
      },
      client
    );

    await client.query('COMMIT');
    beganTransaction = false;

    return {
      ...tx,
      product_name: product.name,
      product_sku: product.sku,
      currency: 'LKR',
      low_stock_threshold: Number(product.low_stock_threshold),
      is_low_stock: isLowStock,
    };
  } catch (err) {
    if (beganTransaction) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignore rollback errors if connection already aborted
      }
    }
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Retrieves stock adjustment history joined with product metadata, supporting
 * optional product ID and adjustment type filters with bounded result limits.
 */
export async function listStockAdjustments(
  filters: StockAdjustmentFilters = {}
): Promise<StockAdjustmentRecord[]> {
  // Build parameterized filter clauses dynamically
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

  // Clamp query limit to a safe default and maximum bound
  const limit =
    filters.limit && filters.limit > 0 && filters.limit <= 200
      ? filters.limit
      : 50;
  params.push(limit);

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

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
       it.created_at
     FROM inventory_transactions it
     INNER JOIN products p ON p.id = it.product_id
     ${whereClause}
     ORDER BY it.created_at DESC
     LIMIT $${params.length}`,
    params
  );

  // Derive currency and low-stock status flag for each historical record
  return result.rows.map((row) => ({
    ...row,
    currency: 'LKR',
    is_low_stock: Number(row.new_quantity) <= Number(row.low_stock_threshold),
  }));
}