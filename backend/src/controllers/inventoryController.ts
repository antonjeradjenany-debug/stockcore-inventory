import { Request, Response, NextFunction } from 'express';
import { pool } from '../config/db';
import {
  createNotification,
  emitStockLevelNotifications,
} from '../services/notificationService';

// Regex to validate standard UUID v1–v5 identifiers
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Persisted adjustment categories stored in inventory_transactions
type DbAdjustmentType =
  | 'INITIAL_STOCK'
  | 'RESTOCK'
  | 'SALE_DEDUCTION'
  | 'DAMAGE_LOSS'
  | 'MANUAL_CORRECTION';

/**
 * Maps incoming API adjustment types and reasons to database enum values.
 */
function resolveDbAdjustmentType(
  rawType: string,
  delta: number,
  reason: string
): DbAdjustmentType {
  const normalized = rawType.trim().toUpperCase();

  // Pass through explicit database adjustment types directly
  if (
    normalized === 'INITIAL_STOCK' ||
    normalized === 'RESTOCK' ||
    normalized === 'SALE_DEDUCTION' ||
    normalized === 'DAMAGE_LOSS' ||
    normalized === 'MANUAL_CORRECTION'
  ) {
    return normalized;
  }

  // Treat inbound stock movements as restocks
  if (normalized === 'IN') {
    return 'RESTOCK';
  }

  // Classify outbound movements as damage/loss when matching keywords appear
  if (normalized === 'OUT') {
    const lowerReason = reason.toLowerCase();

    if (
      lowerReason.includes('damage') ||
      lowerReason.includes('loss') ||
      lowerReason.includes('spoil') ||
      lowerReason.includes('wast') ||
      lowerReason.includes('expir') ||
      lowerReason.includes('break')
    ) {
      return 'DAMAGE_LOSS';
    }

    return 'SALE_DEDUCTION';
  }

  // Map manual adjustments and zero-delta checks to MANUAL_CORRECTION
  if (normalized === 'ADJUSTMENT') {
    return delta === 0 ? 'MANUAL_CORRECTION' : 'MANUAL_CORRECTION';
  }

  return 'MANUAL_CORRECTION';
}

/**
 * POST /inventory/transactions
 * Records a stock adjustment atomically, updates product stock, and emits notifications.
 */
export async function recordInventoryTransaction(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const client = await pool.connect();
  let beganTransaction = false;

  try {
    // Extract and normalize request payload fields
    const productId = String(
      req.body.productId ?? req.body.product_id ?? ''
    ).trim();
    const adjustmentType = String(
      req.body.adjustmentType ??
        req.body.adjustment_type ??
        req.body.operationType ??
        'ADJUSTMENT'
    )
      .trim()
      .toUpperCase();
    const rawQuantity = Number(req.body.quantity ?? req.body.delta ?? 0);
    const reason = String(
      req.body.reason || 'Inventory stock adjustment'
    ).trim();

    if (!UUID_REGEX.test(productId)) {
      res.status(400).json({ message: 'Valid productId (UUID) is required' });
      return;
    }

    if (
      !['IN', 'OUT', 'ADJUSTMENT'].includes(adjustmentType) &&
      ![
        'INITIAL_STOCK',
        'RESTOCK',
        'SALE_DEDUCTION',
        'DAMAGE_LOSS',
        'MANUAL_CORRECTION',
      ].includes(adjustmentType)
    ) {
      res.status(400).json({
        message: 'Invalid adjustmentType',
      });
      return;
    }

    if (!Number.isInteger(rawQuantity) || rawQuantity === 0) {
      res.status(400).json({
        message: 'quantity must be a non-zero integer',
      });
      return;
    }

    // Normalize quantity sign based on whether the movement adds or removes stock
    let delta = rawQuantity;
    if (
      adjustmentType === 'IN' ||
      adjustmentType === 'RESTOCK' ||
      adjustmentType === 'INITIAL_STOCK'
    ) {
      delta = Math.abs(rawQuantity);
    } else if (
      adjustmentType === 'OUT' ||
      adjustmentType === 'SALE_DEDUCTION' ||
      adjustmentType === 'DAMAGE_LOSS'
    ) {
      delta = -Math.abs(rawQuantity);
    }

    const dbAdjustmentType = resolveDbAdjustmentType(
      adjustmentType,
      delta,
      reason
    );

    await client.query('BEGIN');
    beganTransaction = true;

    // Lock the active product row to prevent race conditions during stock calculation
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
      [productId]
    );

    const product = productRes.rows[0];
    if (!product) {
      await client.query('ROLLBACK');
      beganTransaction = false;
      res.status(404).json({ message: 'Product not found' });
      return;
    }

    const previousQuantity = Number(product.stock_quantity);
    const newQuantity = previousQuantity + delta;

    // Prevent negative stock balances
    if (newQuantity < 0) {
      await client.query('ROLLBACK');
      beganTransaction = false;
      res.status(400).json({
        message: `Insufficient stock. Current stock is ${previousQuantity}, cannot deduct ${Math.abs(delta)}.`,
      });
      return;
    }

    const actorId = req.user?.id ?? null;

    // Persist the updated stock quantity on the product record
    const updatedProductRes = await client.query(
      `UPDATE products
       SET stock_quantity = $1,
           updated_by = $2,
           updated_at = NOW()
       WHERE id = $3 AND COALESCE(is_deleted, false) = false
       RETURNING
         id,
         name,
         sku,
         category_id,
         unit_price,
         stock_quantity,
         low_stock_threshold,
         (stock_quantity <= low_stock_threshold) AS is_low_stock,
         updated_at`,
      [newQuantity, actorId, productId]
    );

    const updatedProduct = updatedProductRes.rows[0];
    if (!updatedProduct) {
      await client.query('ROLLBACK');
      beganTransaction = false;
      res.status(404).json({ message: 'Product not found' });
      return;
    }

    // Insert the immutable stock movement record and verify persistence before commit
    const txRes = await client.query(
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
        productId,
        dbAdjustmentType,
        delta,
        previousQuantity,
        newQuantity,
        reason || 'Inventory stock adjustment',
        actorId,
      ]
    );

    const createdTx = txRes.rows[0];
    if (!createdTx || !createdTx.id) {
      await client.query('ROLLBACK');
      beganTransaction = false;
      res
        .status(500)
        .json({ message: 'Failed to record inventory transaction history' });
      return;
    }

    await client.query('COMMIT');
    beganTransaction = false;

    const signedDelta = delta > 0 ? `+${delta}` : `${delta}`;
    const lowStockThreshold = Number(product.low_stock_threshold ?? 0);

    // Emit notifications outside the DB transaction so notification issues do not roll back stock updates
    try {
      await createNotification({
        type: 'STOCK_ADJUSTED',
        title: `Stock Adjusted: ${product.name}`,
        message: `"${product.name}" (${product.sku}) changed by ${signedDelta} (${previousQuantity} -> ${newQuantity}). Reason: ${reason}.`,
        recipientScope: 'ALL_ACTIVE',
        entityType: 'PRODUCT',
        entityId: product.id,
      });

      await emitStockLevelNotifications({
        productId: product.id,
        productName: product.name,
        sku: product.sku,
        previousQuantity,
        newQuantity,
        lowStockThreshold,
      });
    } catch (notifyErr) {
      console.error('Failed to emit stock adjustment notification:', notifyErr);
    }

    res.status(201).json({
      message: 'Inventory transaction recorded successfully',
      product: updatedProduct,
      transaction: createdTx,
    });
  } catch (err) {
    if (beganTransaction) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignore rollback errors if connection already aborted
      }
    }
    next(err);
  } finally {
    client.release();
  }
}

/**
 * GET /inventory/transactions
 * Lists recent inventory transactions with optional productId filtering and pagination limit.
 */
export async function listInventoryTransactions(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    // Parse optional product filter and clamp result limit between 1 and 100
    const productId = String(req.query.productId || '').trim();
    const limitRaw = Number(req.query.limit || 25);
    const limit =
      Number.isInteger(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 100) : 25;

    const params: unknown[] = [];
    let whereSql = '';

    if (productId) {
      if (!UUID_REGEX.test(productId)) {
        res.status(400).json({ message: 'Invalid productId filter' });
        return;
      }

      params.push(productId);
      whereSql = `WHERE it.product_id = $${params.length}`;
    }

    params.push(limit);

    const result = await pool.query(
      `SELECT
         it.id,
         it.product_id,
         p.name AS product_name,
         p.sku AS product_sku,
         it.adjustment_type,
         it.quantity_delta,
         it.previous_quantity,
         it.new_quantity,
         it.reason,
         it.performed_by,
         u.email AS performed_by_email,
         it.created_at
       FROM inventory_transactions it
       JOIN products p ON p.id = it.product_id
       LEFT JOIN users u ON u.id = it.performed_by
       ${whereSql}
       ORDER BY it.created_at DESC
       LIMIT $${params.length}`,
      params
    );

    res.status(200).json({ transactions: result.rows });
  } catch (err) {
    next(err);
  }
}