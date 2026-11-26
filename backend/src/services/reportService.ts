import { query } from '../config/db';

// Product entry flagged as low-stock or out-of-stock for dashboard alerts
export interface LowStockAlertItem {
  id: string;
  name: string;
  sku: string;
  category_name: string | null;
  unit_price: number;
  stock_quantity: number;
  low_stock_threshold: number;
  deficit: number;
  status: 'OUT_OF_STOCK' | 'LOW_STOCK';
}

// Aggregated stock count and inventory valuation metrics per product category
export interface CategoryBreakdownItem {
  category_id: number | null;
  category_name: string;
  product_count: number;
  total_units: number;
  total_value_lkr: number;
}

// Recent stock adjustment record enriched with product and actor details
export interface RecentStockMovementItem {
  id: string;
  product_id: string;
  product_name: string;
  product_sku: string;
  adjustment_type: string;
  quantity_delta: number;
  previous_quantity: number;
  new_quantity: number;
  reason: string;
  performed_by_name: string | null;
  created_at: string;
}

// Top-level reporting payload combining KPI counts, stock alerts, category totals, and recent movements
export interface DashboardSummary {
  currency: 'LKR';
  overview: {
    total_products: number;
    total_categories: number;
    total_stock_units: number;
    total_inventory_value_lkr: number;
    low_stock_count: number;
    out_of_stock_count: number;
  };
  low_stock_alerts: LowStockAlertItem[];
  category_breakdown: CategoryBreakdownItem[];
  recent_movements: RecentStockMovementItem[];
}

/**
 * Aggregates inventory KPIs, low-stock and out-of-stock alerts, category value breakdowns,
 * and the 10 most recent stock movements in parallel for the dashboard summary view.
 */
export async function getDashboardSummary(): Promise<DashboardSummary> {
  // Run independent read queries concurrently to minimize total round-trip latency
  const [overviewRes, categoriesCountRes, lowStockRes, categoryBreakdownRes, recentMovementsRes] =
    await Promise.all([
      // Compute catalog counts, total units, LKR valuation, and stock alert counts for active products
      query<{
        total_products: string;
        total_stock_units: string;
        total_inventory_value_lkr: string;
        low_stock_count: string;
        out_of_stock_count: string;
      }>(`
        SELECT
          COUNT(*)::text AS total_products,
          COALESCE(SUM(stock_quantity), 0)::text AS total_stock_units,
          COALESCE(SUM(unit_price * stock_quantity), 0)::numeric(14, 2)::text AS total_inventory_value_lkr,
          COUNT(*) FILTER (WHERE stock_quantity <= low_stock_threshold)::text AS low_stock_count,
          COUNT(*) FILTER (WHERE stock_quantity = 0)::text AS out_of_stock_count
        FROM products
        WHERE is_deleted = false
      `),

      // Count total configured product categories
      query<{ total_categories: string }>(`
        SELECT COUNT(*)::text AS total_categories
        FROM categories
      `),

      // Fetch products at or below their low-stock threshold, ordered by lowest stock first
      query<{
        id: string;
        name: string;
        sku: string;
        category_name: string | null;
        unit_price: string;
        stock_quantity: number;
        low_stock_threshold: number;
      }>(`
        SELECT
          p.id,
          p.name,
          p.sku,
          c.name AS category_name,
          p.unit_price::text,
          p.stock_quantity,
          p.low_stock_threshold
        FROM products p
        LEFT JOIN categories c ON c.id = p.category_id
        WHERE p.is_deleted = false
          AND p.stock_quantity <= p.low_stock_threshold
        ORDER BY p.stock_quantity ASC, p.name ASC
      `),

      // Group active products by category to calculate unit counts and LKR inventory value
      query<{
        category_id: number | null;
        category_name: string;
        product_count: string;
        total_units: string;
        total_value_lkr: string;
      }>(`
        SELECT
          c.id AS category_id,
          COALESCE(c.name, 'Uncategorized') AS category_name,
          COUNT(p.id)::text AS product_count,
          COALESCE(SUM(p.stock_quantity), 0)::text AS total_units,
          COALESCE(SUM(p.unit_price * p.stock_quantity), 0)::numeric(14, 2)::text AS total_value_lkr
        FROM categories c
        LEFT JOIN products p
          ON p.category_id = c.id
         AND p.is_deleted = false
        GROUP BY c.id, c.name
        ORDER BY total_value_lkr DESC, c.name ASC
      `),

      // Retrieve the 10 most recent stock transactions with product and performer metadata
      query<{
        id: string;
        product_id: string;
        product_name: string;
        product_sku: string;
        adjustment_type: string;
        quantity_delta: number;
        previous_quantity: number;
        new_quantity: number;
        reason: string;
        performed_by_name: string | null;
        created_at: string;
      }>(`
        SELECT
          it.id,
          it.product_id,
          p.name AS product_name,
          p.sku AS product_sku,
          it.adjustment_type,
          it.quantity_delta,
          it.previous_quantity,
          it.new_quantity,
          it.reason,
          u.full_name AS performed_by_name,
          it.created_at
        FROM inventory_transactions it
        JOIN products p ON p.id = it.product_id
        LEFT JOIN users u ON u.id = it.performed_by
        ORDER BY it.created_at DESC
        LIMIT 10
      `),
    ]);

  const ov = overviewRes.rows[0];

  // Normalize numeric string aggregates and derive alert status/deficit fields
  return {
    currency: 'LKR',
    overview: {
      total_products: Number(ov?.total_products ?? 0),
      total_categories: Number(categoriesCountRes.rows[0]?.total_categories ?? 0),
      total_stock_units: Number(ov?.total_stock_units ?? 0),
      total_inventory_value_lkr: Number(ov?.total_inventory_value_lkr ?? 0),
      low_stock_count: Number(ov?.low_stock_count ?? 0),
      out_of_stock_count: Number(ov?.out_of_stock_count ?? 0),
    },
    low_stock_alerts: lowStockRes.rows.map((item) => ({
      id: item.id,
      name: item.name,
      sku: item.sku,
      category_name: item.category_name,
      unit_price: Number(item.unit_price),
      stock_quantity: item.stock_quantity,
      low_stock_threshold: item.low_stock_threshold,
      deficit: Math.max(0, item.low_stock_threshold - item.stock_quantity),
      status: item.stock_quantity === 0 ? 'OUT_OF_STOCK' : 'LOW_STOCK',
    })),
    category_breakdown: categoryBreakdownRes.rows.map((row) => ({
      category_id: row.category_id,
      category_name: row.category_name,
      product_count: Number(row.product_count),
      total_units: Number(row.total_units),
      total_value_lkr: Number(row.total_value_lkr),
    })),
    recent_movements: recentMovementsRes.rows,
  };
}