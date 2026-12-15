import { pool, query } from '../config/db';
import { recordAuditLog } from '../utils/audit';
import { syncStockNotifications } from './notificationService';
import {
  StockNotificationPayload,
  createStockAdjustmentWithClient,
} from './stockAdjustmentService';
import {
  CreatePurchaseOrderInput,
  PurchaseOrderStatus,
  ReceivePurchaseOrderInput,
} from '../validators/purchaseOrderValidator';

export class PurchaseOrderError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

export interface PurchaseOrderListFilters {
  search?: string;
  status?: PurchaseOrderStatus;
  supplierId?: string;
  sortBy?: 'order_date' | 'expected_delivery_date' | 'total_amount' | 'po_number';
  sortOrder?: 'asc' | 'desc';
  page?: number;
  limit?: number;
}

function generatePoNumber(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `PO-${y}${m}${d}-${rand}`;
}

export async function createPurchaseOrder(
  input: CreatePurchaseOrderInput,
  userId: string
) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const supplierRes = await client.query<{
      id: string;
      is_active: boolean;
      name: string;
    }>(`SELECT id, is_active, name FROM suppliers WHERE id = $1::uuid`, [
      input.supplierId,
    ]);
    const supplier = supplierRes.rows[0];
    if (!supplier) {
      throw new PurchaseOrderError('Supplier not found', 404);
    }
    if (!supplier.is_active) {
      throw new PurchaseOrderError(
        'Cannot create purchase order for an inactive supplier',
        400
      );
    }

    // Merge duplicate productIds if sent multiple times in one PO
    const mergedItems = new Map<
      string,
      { orderedQuantity: number; unitPrice: number }
    >();
    for (const item of input.items) {
      const existing = mergedItems.get(item.productId);
      if (existing) {
        existing.orderedQuantity += item.orderedQuantity;
        existing.unitPrice = item.unitPrice;
      } else {
        mergedItems.set(item.productId, {
          orderedQuantity: item.orderedQuantity,
          unitPrice: item.unitPrice,
        });
      }
    }

    let totalAmount = 0;
    const preparedItems: Array<{
      productId: string;
      orderedQuantity: number;
      unitPrice: number;
      lineTotal: number;
    }> = [];

    for (const [productId, entry] of mergedItems.entries()) {
      const prodRes = await client.query<{ id: string; name: string }>(
        `SELECT id, name FROM products WHERE id = $1::uuid AND COALESCE(is_deleted, false) = false`,
        [productId]
      );
      if (!prodRes.rows[0]) {
        throw new PurchaseOrderError(`Product not found: ${productId}`, 404);
      }

      const lineTotal = Number(
        (entry.orderedQuantity * entry.unitPrice).toFixed(2)
      );
      totalAmount = Number((totalAmount + lineTotal).toFixed(2));
      preparedItems.push({
        productId,
        orderedQuantity: entry.orderedQuantity,
        unitPrice: entry.unitPrice,
        lineTotal,
      });
    }

    const poNumber = generatePoNumber();
    const poRes = await client.query<{
      id: string;
      po_number: string;
      supplier_id: string;
      status: PurchaseOrderStatus;
      order_date: string;
      expected_delivery_date: string | null;
      received_date: string | null;
      total_amount: string;
      notes: string | null;
      created_at: string;
    }>(
      `INSERT INTO purchase_orders (
         po_number,
         supplier_id,
         status,
         order_date,
         expected_delivery_date,
         total_amount,
         notes,
         created_by
       )
       VALUES ($1::varchar, $2::uuid, 'DRAFT', NOW(), $3::timestamptz, $4::numeric, $5::text, $6::uuid)
       RETURNING *`,
      [
        poNumber,
        input.supplierId,
        input.expectedDeliveryDate ?? null,
        totalAmount,
        input.notes ?? null,
        userId,
      ]
    );

    const po = poRes.rows[0];

    for (const item of preparedItems) {
      await client.query(
        `INSERT INTO purchase_order_items (
           purchase_order_id,
           product_id,
           ordered_quantity,
           received_quantity,
           unit_price,
           line_total
         )
         VALUES ($1::uuid, $2::uuid, $3::integer, 0, $4::numeric, $5::numeric)`,
        [
          po.id,
          item.productId,
          item.orderedQuantity,
          item.unitPrice,
          item.lineTotal,
        ]
      );
    }

    await client.query('COMMIT');

    await recordAuditLog({
      actorUserId: userId,
      action: 'PURCHASE_ORDER_CREATED',
      entityType: 'PURCHASE_ORDER',
      entityId: String(po.id),
      summary: `Created ${po.po_number} for supplier "${supplier.name}" (Total LKR ${totalAmount.toFixed(2)})`,
      metadata: {
        poId: po.id,
        poNumber: po.po_number,
        currency: 'LKR',
        totalAmount,
      },
    });

    return getPurchaseOrderById(po.id);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function listPurchaseOrders(filters: PurchaseOrderListFilters = {}) {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (filters.status) {
    params.push(filters.status);
    conditions.push(`po.status = $${params.length}::varchar`);
  }

  if (filters.supplierId) {
    params.push(filters.supplierId);
    conditions.push(`po.supplier_id = $${params.length}::uuid`);
  }

  if (filters.search && filters.search.trim() !== '') {
    params.push(`%${filters.search.trim()}%`);
    const idx = params.length;
    conditions.push(
      `(po.po_number ILIKE $${idx} OR s.name ILIKE $${idx} OR COALESCE(po.notes, '') ILIKE $${idx})`
    );
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const sortMap: Record<
    NonNullable<PurchaseOrderListFilters['sortBy']>,
    string
  > = {
    order_date: 'po.order_date',
    expected_delivery_date: 'po.expected_delivery_date',
    total_amount: 'po.total_amount',
    po_number: 'po.po_number',
  };
  const sortCol = sortMap[filters.sortBy ?? 'order_date'];
  const sortDir = filters.sortOrder === 'asc' ? 'ASC' : 'DESC';

  const page = filters.page && filters.page > 0 ? filters.page : 1;
  const limit =
    filters.limit && filters.limit > 0 && filters.limit <= 100
      ? filters.limit
      : 10;
  const offset = (page - 1) * limit;

  const countRes = await query<{ count: string }>(
    `SELECT COUNT(*)::text AS count
     FROM purchase_orders po
     INNER JOIN suppliers s ON s.id = po.supplier_id
     ${whereClause}`,
    params
  );
  const total = Number(countRes.rows[0]?.count ?? 0);

  const dataParams = [...params, limit, offset];
  const res = await query(
    `SELECT
       po.id,
       po.po_number,
       po.supplier_id,
       s.name AS supplier_name,
       po.status,
       'LKR'::varchar AS currency,
       po.order_date,
       po.expected_delivery_date,
       po.received_date,
       po.total_amount,
       po.notes,
       po.created_at,
       COALESCE(
         json_agg(
           json_build_object(
             'id', poi.id,
             'product_id', poi.product_id,
             'product_name', p.name,
             'product_sku', p.sku,
             'currency', 'LKR',
             'ordered_quantity', poi.ordered_quantity,
             'received_quantity', poi.received_quantity,
             'remaining_quantity', GREATEST(poi.ordered_quantity - poi.received_quantity, 0),
             'unit_price', poi.unit_price,
             'line_total', poi.line_total
           )
         ) FILTER (WHERE poi.id IS NOT NULL),
         '[]'::json
       ) AS items
     FROM purchase_orders po
     INNER JOIN suppliers s ON s.id = po.supplier_id
     LEFT JOIN purchase_order_items poi ON poi.purchase_order_id = po.id
     LEFT JOIN products p ON p.id = poi.product_id
     ${whereClause}
     GROUP BY po.id, s.name
     ORDER BY ${sortCol} ${sortDir} NULLS LAST
     LIMIT $${dataParams.length - 1}::integer OFFSET $${dataParams.length}::integer`,
    dataParams
  );

  return {
    purchaseOrders: res.rows,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

export async function getPurchaseOrderById(id: string) {
  const res = await query(
    `SELECT
       po.id,
       po.po_number,
       po.supplier_id,
       s.name AS supplier_name,
       s.contact_number AS supplier_contact,
       s.email AS supplier_email,
       po.status,
       'LKR'::varchar AS currency,
       po.order_date,
       po.expected_delivery_date,
       po.received_date,
       po.total_amount,
       po.notes,
       po.created_at,
       po.updated_at,
       COALESCE(
         json_agg(
           json_build_object(
             'id', poi.id,
             'product_id', poi.product_id,
             'product_name', p.name,
             'product_sku', p.sku,
             'currency', 'LKR',
             'current_stock', p.stock_quantity,
             'ordered_quantity', poi.ordered_quantity,
             'received_quantity', poi.received_quantity,
             'remaining_quantity', GREATEST(poi.ordered_quantity - poi.received_quantity, 0),
             'unit_price', poi.unit_price,
             'line_total', poi.line_total
           )
         ) FILTER (WHERE poi.id IS NOT NULL),
         '[]'::json
       ) AS items
     FROM purchase_orders po
     INNER JOIN suppliers s ON s.id = po.supplier_id
     LEFT JOIN purchase_order_items poi ON poi.purchase_order_id = po.id
     LEFT JOIN products p ON p.id = poi.product_id
     WHERE po.id = $1::uuid
     GROUP BY po.id, s.name, s.contact_number, s.email`,
    [id]
  );

  if (!res.rows[0]) {
    throw new PurchaseOrderError('Purchase order not found', 404);
  }
  return res.rows[0];
}

export async function updatePurchaseOrderStatus(
  id: string,
  nextStatus: PurchaseOrderStatus,
  userId: string
) {
  const poRes = await query<{
    id: string;
    po_number: string;
    status: PurchaseOrderStatus;
  }>(`SELECT id, po_number, status FROM purchase_orders WHERE id = $1::uuid`, [
    id,
  ]);

  const po = poRes.rows[0];
  if (!po) {
    throw new PurchaseOrderError('Purchase order not found', 404);
  }

  if (po.status === 'CANCELLED') {
    throw new PurchaseOrderError(
      'Cancelled purchase orders cannot be modified',
      400
    );
  }

  if (po.status === 'RECEIVED' && nextStatus !== 'RECEIVED') {
    throw new PurchaseOrderError(
      'Completed purchase orders cannot change status',
      400
    );
  }

  const allowedTransitions: Record<PurchaseOrderStatus, PurchaseOrderStatus[]> = {
    DRAFT: ['DRAFT', 'SUBMITTED', 'CANCELLED'],
    SUBMITTED: ['SUBMITTED', 'CANCELLED'],
    PARTIALLY_RECEIVED: ['PARTIALLY_RECEIVED'],
    RECEIVED: ['RECEIVED'],
    CANCELLED: [],
  };

  if (!allowedTransitions[po.status].includes(nextStatus)) {
    throw new PurchaseOrderError(
      `Invalid status transition from ${po.status} to ${nextStatus}`,
      400
    );
  }

  await query(
    `UPDATE purchase_orders SET status = $1::varchar, updated_at = NOW() WHERE id = $2::uuid`,
    [nextStatus, id]
  );

  await recordAuditLog({
    actorUserId: userId,
    action: 'PURCHASE_ORDER_STATUS_UPDATED',
    entityType: 'PURCHASE_ORDER',
    entityId: String(id),
    summary: `${po.po_number} status changed from ${po.status} to ${nextStatus}`,
    metadata: {
      poId: id,
      poNumber: po.po_number,
      from: po.status,
      to: nextStatus,
    },
  });

  return getPurchaseOrderById(id);
}

export async function receivePurchaseOrderGoods(
  id: string,
  input: ReceivePurchaseOrderInput,
  userId: string
) {
  const client = await pool.connect();
  const stockUpdates: StockNotificationPayload[] = [];

  try {
    await client.query('BEGIN');

    const poRes = await client.query<{
      id: string;
      po_number: string;
      status: PurchaseOrderStatus;
    }>(
      `SELECT id, po_number, status FROM purchase_orders WHERE id = $1::uuid FOR UPDATE`,
      [id]
    );

    const po = poRes.rows[0];
    if (!po) {
      throw new PurchaseOrderError('Purchase order not found', 404);
    }

    if (po.status === 'CANCELLED') {
      throw new PurchaseOrderError(
        'Cannot receive goods for a CANCELLED purchase order',
        400
      );
    }

    if (po.status === 'RECEIVED') {
      throw new PurchaseOrderError(
        'Purchase order is already fully RECEIVED',
        400
      );
    }

    if (po.status === 'DRAFT') {
      throw new PurchaseOrderError(
        'Submit the purchase order before receiving goods',
        400
      );
    }

    const itemsRes = await client.query<{
      id: string;
      product_id: string;
      ordered_quantity: number;
      received_quantity: number;
    }>(
      `SELECT id, product_id, ordered_quantity, received_quantity
       FROM purchase_order_items
       WHERE purchase_order_id = $1::uuid
       FOR UPDATE`,
      [id]
    );

    const poItemByProduct = new Map(
      itemsRes.rows.map((row) => [row.product_id, row])
    );

    let totalReceivedThisBatch = 0;

    for (const incoming of input.items) {
      if (incoming.receiveQuantity === 0) continue;

      const poItem = poItemByProduct.get(incoming.productId);
      if (!poItem) {
        throw new PurchaseOrderError(
          `Product ${incoming.productId} does not belong to this purchase order`,
          400
        );
      }

      const remaining =
        Number(poItem.ordered_quantity) - Number(poItem.received_quantity);
      if (incoming.receiveQuantity > remaining) {
        throw new PurchaseOrderError(
          `Cannot receive ${incoming.receiveQuantity} units; only ${remaining} remaining for this item`,
          400
        );
      }

      const updatedReceivedQty =
        Number(poItem.received_quantity) + incoming.receiveQuantity;
      await client.query(
        `UPDATE purchase_order_items
         SET received_quantity = $1::integer
         WHERE id = $2::uuid`,
        [updatedReceivedQty, poItem.id]
      );

      const { notificationPayload } = await createStockAdjustmentWithClient(
        client,
        {
          productId: incoming.productId,
          adjustmentType: 'IN',
          quantity: incoming.receiveQuantity,
          reason: input.notes?.trim()
            ? `PO ${po.po_number} receipt: ${input.notes.trim()}`
            : `Goods received from ${po.po_number}`,
        },
        userId
      );

      stockUpdates.push(notificationPayload);
      totalReceivedThisBatch += incoming.receiveQuantity;
    }

    if (totalReceivedThisBatch <= 0) {
      throw new PurchaseOrderError(
        'Enter a receive quantity greater than 0 for at least one item',
        400
      );
    }

    const refreshedItems = await client.query<{
      ordered_quantity: number;
      received_quantity: number;
    }>(
      `SELECT ordered_quantity, received_quantity
       FROM purchase_order_items
       WHERE purchase_order_id = $1::uuid`,
      [id]
    );

    const allReceived = refreshedItems.rows.every(
      (r) => Number(r.received_quantity) >= Number(r.ordered_quantity)
    );
    const nextStatus: PurchaseOrderStatus = allReceived
      ? 'RECEIVED'
      : 'PARTIALLY_RECEIVED';

    await client.query(
      `UPDATE purchase_orders
       SET status = $1::varchar,
           received_date = CASE
             WHEN $1::varchar = 'RECEIVED' THEN COALESCE(received_date, NOW())
             ELSE received_date
           END,
           updated_at = NOW()
       WHERE id = $2::uuid`,
      [nextStatus, id]
    );

    await client.query('COMMIT');

    for (const upd of stockUpdates) {
      await syncStockNotifications(upd);
    }

    await recordAuditLog({
      actorUserId: userId,
      action: 'PURCHASE_ORDER_GOODS_RECEIVED',
      entityType: 'PURCHASE_ORDER',
      entityId: String(id),
      summary: `Received ${totalReceivedThisBatch} unit(s) for ${po.po_number} -> ${nextStatus}`,
      metadata: {
        poId: id,
        poNumber: po.po_number,
        currency: 'LKR',
        totalReceivedThisBatch,
        status: nextStatus,
      },
    });

    return getPurchaseOrderById(id);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function getPurchaseOrderSummary() {
  const countsRes = await query<{
    total_orders: string;
    pending_orders: string;
    partially_received_orders: string;
    completed_orders: string;
    total_purchase_amount: string;
  }>(
    `SELECT
       COUNT(*)::text AS total_orders,
       COUNT(*) FILTER (WHERE status IN ('DRAFT', 'SUBMITTED'))::text AS pending_orders,
       COUNT(*) FILTER (WHERE status = 'PARTIALLY_RECEIVED')::text AS partially_received_orders,
       COUNT(*) FILTER (WHERE status = 'RECEIVED')::text AS completed_orders,
       COALESCE(SUM(total_amount) FILTER (WHERE status <> 'CANCELLED'), 0)::text AS total_purchase_amount
     FROM purchase_orders`
  );

  const recentRes = await query(
    `SELECT
       po.id,
       po.po_number,
       s.name AS supplier_name,
       po.status,
       'LKR'::varchar AS currency,
       po.total_amount,
       po.updated_at
     FROM purchase_orders po
     INNER JOIN suppliers s ON s.id = po.supplier_id
     ORDER BY po.updated_at DESC
     LIMIT 6`
  );

  const row = countsRes.rows[0];
  return {
    overview: {
      currency: 'LKR',
      total_orders: Number(row?.total_orders ?? 0),
      pending_orders: Number(row?.pending_orders ?? 0),
      partially_received_orders: Number(row?.partially_received_orders ?? 0),
      completed_orders: Number(row?.completed_orders ?? 0),
      total_purchase_amount_lkr: Number(row?.total_purchase_amount ?? 0),
    },
    recent_activities: recentRes.rows,
  };
}