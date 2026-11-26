// Low-stock or out-of-stock product record returned in dashboard alert lists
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

// Aggregated stock count and LKR valuation grouped by category
export interface CategoryBreakdownItem {
  category_id: number | null;
  category_name: string;
  product_count: number;
  total_units: number;
  total_value_lkr: number;
}

// Recent stock movement entry displayed on the inventory overview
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

// Aggregated payload returned by /api/reports/summary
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

// Base backend URL with trailing slashes removed for endpoint construction
const API_BASE_URL =
  import.meta.env.VITE_API_URL?.replace(/\/$/, '') || 'http://localhost:5000';

/**
 * Formats a numeric amount as Sri Lankan Rupees (LKR) using en-LK conventions.
 */
export function formatLkr(amount: number): string {
  return new Intl.NumberFormat('en-LK', {
    style: 'currency',
    currency: 'LKR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

/**
 * Fetches the authenticated inventory dashboard summary, including KPIs,
 * low-stock alerts, category valuations, and recent stock movements.
 */
export async function fetchDashboardSummary(token: string): Promise<DashboardSummary> {
  const cleanToken = token.trim();
  const response = await fetch(`${API_BASE_URL}/api/reports/summary`, {
    headers: {
      Authorization: `Bearer ${cleanToken}`,
      'Content-Type': 'application/json',
    },
  });

  if (!response.ok) {
    const errorBody = await response.json().catch(() => ({}));
    const baseMessage =
      errorBody.message || `Failed to load dashboard summary (${response.status})`;
    throw new Error(`[${response.status}] ${baseMessage}`);
  }

  return response.json();
}