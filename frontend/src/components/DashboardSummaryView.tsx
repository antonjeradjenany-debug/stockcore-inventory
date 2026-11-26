import React, { useEffect, useState, useCallback } from 'react';
import {
  DashboardSummary,
  fetchDashboardSummary,
  formatLkr,
} from '../services/reportsApi';
import { UserProfileView } from './UserProfileView';

// Props required to load dashboard telemetry and handle expired sessions
interface DashboardSummaryViewProps {
  token: string;
  onUnauthorized?: () => void;
}

/**
 * Primary inventory dashboard displaying LKR valuation KPIs, low-stock and
 * out-of-stock alerts, category breakdowns, recent stock movements, and an
 * inline account profile view.
 */
export const DashboardSummaryView: React.FC<DashboardSummaryViewProps> = ({
  token,
  onUnauthorized,
}) => {
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [showProfile, setShowProfile] = useState<boolean>(false);

  // Fetch aggregated dashboard summary metrics, distinguishing initial load from manual refresh
  const loadSummary = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);

      try {
        const summary = await fetchDashboardSummary(token);
        setData(summary);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unexpected error';
        setError(message);

        // Trigger session cleanup when the backend rejects the token as unauthorized
        if (message.includes('401') && onUnauthorized) {
          onUnauthorized();
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [token, onUnauthorized]
  );

  // Load initial summary data whenever the authentication token or loader changes
  useEffect(() => {
    loadSummary(false);
  }, [loadSummary]);

  // Switch to the embedded account profile view while keeping token context intact
  if (showProfile) {
    return (
      <div className="max-w-7xl mx-auto space-y-6 p-4 sm:p-6 text-slate-900">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
              Account &amp; Profile
            </h1>
            <p className="mt-0.5 text-xs sm:text-sm text-slate-500">
              Manage your profile details and password settings
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowProfile(false)}
            className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs sm:text-sm font-medium hover:bg-slate-50 transition cursor-pointer"
          >
            Back to Overview
          </button>
        </div>

        <UserProfileView token={token} />
      </div>
    );
  }

  // Render skeleton placeholders during initial data retrieval
  if (loading) {
    return (
      <div className="max-w-7xl mx-auto p-6 space-y-6">
        <div className="flex items-center justify-between">
          <div className="space-y-2">
            <div className="h-7 w-52 rounded-lg bg-slate-200 animate-pulse" />
            <div className="h-4 w-80 rounded bg-slate-200/80 animate-pulse" />
          </div>
          <div className="h-9 w-28 rounded-lg bg-slate-200 animate-pulse" />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="bg-white p-5 rounded-xl border border-slate-200 space-y-3"
            >
              <div className="h-3 w-28 rounded bg-slate-200 animate-pulse" />
              <div className="h-7 w-36 rounded bg-slate-200 animate-pulse" />
              <div className="h-3 w-24 rounded bg-slate-100 animate-pulse" />
            </div>
          ))}
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-3">
          <div className="h-4 w-40 rounded bg-slate-200 animate-pulse" />
          <div className="h-24 w-full rounded-lg bg-slate-100 animate-pulse" />
        </div>
      </div>
    );
  }

  // Display an error alert with a retry action if fetching summary data fails
  if (error) {
    return (
      <div className="max-w-7xl mx-auto p-6">
        <div
          role="alert"
          className="p-4 rounded-xl border border-red-200 bg-red-50 text-red-700 text-sm flex flex-wrap items-center justify-between gap-4"
        >
          <div className="flex items-center gap-2.5">
            <span className="w-5 h-5 rounded-full bg-red-100 text-red-700 font-semibold text-xs flex items-center justify-center shrink-0">
              !
            </span>
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => loadSummary(true)}
            className="px-3.5 py-1.5 rounded-lg bg-red-600 text-white text-xs font-medium hover:bg-red-700 transition cursor-pointer"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!data) return null;

  const { overview, low_stock_alerts, category_breakdown, recent_movements } =
    data;

  return (
    <div className="max-w-7xl mx-auto space-y-6 p-4 sm:p-6 text-slate-900">
      {/* Header bar with currency badge, profile navigation, and manual refresh */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900">
              Inventory Overview
            </h1>
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-slate-200/70 text-slate-700">
              {data.currency}
            </span>
          </div>
          <p className="mt-0.5 text-xs sm:text-sm text-slate-500">
            Real-time stock valuation, low-stock thresholds, and recent stock
            movements
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowProfile(true)}
            className="px-4 py-2 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs sm:text-sm font-medium hover:bg-slate-50 transition cursor-pointer"
          >
            My Profile
          </button>

          <button
            type="button"
            disabled={refreshing}
            onClick={() => loadSummary(true)}
            className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs sm:text-sm font-medium hover:bg-slate-800 active:bg-slate-950 disabled:opacity-60 transition cursor-pointer shadow-2xs"
          >
            {refreshing ? 'Refreshing...' : 'Refresh Data'}
          </button>
        </div>
      </div>

      {/* Primary KPI summary cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-5 rounded-xl border border-slate-200/90 shadow-2xs">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Total Inventory Value
          </p>
          <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
            {formatLkr(overview.total_inventory_value_lkr)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500">
            Across {overview.total_products} active products
          </p>
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200/90 shadow-2xs">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Total Stock Units
          </p>
          <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
            {overview.total_stock_units.toLocaleString('en-LK')}
          </p>
          <p className="mt-1.5 text-xs text-slate-500">
            {overview.total_categories} categories
          </p>
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200/90 shadow-2xs">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Low-Stock Alerts
          </p>
          <p className="mt-2 text-2xl font-bold tracking-tight text-amber-600 tabular-nums">
            {overview.low_stock_count}
          </p>
          <p className="mt-1.5 text-xs text-slate-500">
            At or below reorder threshold
          </p>
        </div>

        <div className="bg-white p-5 rounded-xl border border-slate-200/90 shadow-2xs">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Out of Stock
          </p>
          <p className="mt-2 text-2xl font-bold tracking-tight text-rose-600 tabular-nums">
            {overview.out_of_stock_count}
          </p>
          <p className="mt-1.5 text-xs text-slate-500">
            Immediate restock needed
          </p>
        </div>
      </div>

      {/* Low-stock and out-of-stock replenishment table */}
      <section className="bg-white rounded-xl border border-slate-200/90 shadow-2xs overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200/80 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm sm:text-base font-semibold text-slate-900">
              Low-Stock Alerts
            </h2>
            <p className="text-xs text-slate-500">
              SKUs requiring replenishment attention
            </p>
          </div>
          <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 tabular-nums">
            {low_stock_alerts.length} items
          </span>
        </div>

        {low_stock_alerts.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            All products are currently above their low-stock thresholds.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50/90 text-slate-500 text-[11px] font-semibold uppercase tracking-wider border-b border-slate-200">
                <tr>
                  <th className="py-3 px-5">Product</th>
                  <th className="py-3 px-5">SKU</th>
                  <th className="py-3 px-5">Category</th>
                  <th className="py-3 px-5 text-right">Stock</th>
                  <th className="py-3 px-5 text-right">Threshold</th>
                  <th className="py-3 px-5 text-right">Deficit</th>
                  <th className="py-3 px-5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {low_stock_alerts.map((item) => (
                  <tr
                    key={item.id}
                    className="hover:bg-slate-50/80 transition-colors"
                  >
                    <td className="py-3.5 px-5 font-medium text-slate-900">
                      {item.name}
                    </td>
                    <td className="py-3.5 px-5 font-mono text-xs text-slate-600">
                      {item.sku}
                    </td>
                    <td className="py-3.5 px-5 text-slate-600">
                      {item.category_name ?? 'Uncategorized'}
                    </td>
                    <td className="py-3.5 px-5 text-right font-semibold text-slate-900 tabular-nums">
                      {item.stock_quantity}
                    </td>
                    <td className="py-3.5 px-5 text-right text-slate-600 tabular-nums">
                      {item.low_stock_threshold}
                    </td>
                    <td className="py-3.5 px-5 text-right text-amber-700 font-semibold tabular-nums">
                      -{item.deficit}
                    </td>
                    <td className="py-3.5 px-5">
                      <span
                        className={`inline-flex items-center text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${
                          item.status === 'OUT_OF_STOCK'
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : 'bg-amber-50 text-amber-800 border-amber-200'
                        }`}
                      >
                        {item.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Two-column breakdown of category valuation and recent stock movements */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white rounded-xl border border-slate-200/90 shadow-2xs overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200/80 flex items-center justify-between">
            <h2 className="text-sm sm:text-base font-semibold text-slate-900">
              Category Valuation ({data.currency})
            </h2>
            <span className="text-xs text-slate-400">
              {category_breakdown.length} groups
            </span>
          </div>

          {category_breakdown.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No category valuation data available.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {category_breakdown.map((cat) => (
                <div
                  key={cat.category_id ?? cat.category_name}
                  className="px-5 py-3.5 flex items-center justify-between gap-4 text-sm hover:bg-slate-50/70 transition-colors"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-slate-900 truncate">
                      {cat.category_name}
                    </p>
                    <p className="text-xs text-slate-500 tabular-nums">
                      {cat.product_count} products • {cat.total_units} units
                    </p>
                  </div>
                  <span className="font-semibold text-slate-900 tabular-nums shrink-0">
                    {formatLkr(cat.total_value_lkr)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="bg-white rounded-xl border border-slate-200/90 shadow-2xs overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200/80 flex items-center justify-between">
            <h2 className="text-sm sm:text-base font-semibold text-slate-900">
              Recent Stock Movements
            </h2>
            <span className="text-xs text-slate-400">
              {recent_movements.length} latest
            </span>
          </div>

          {recent_movements.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No stock movements recorded yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {recent_movements.map((mv) => (
                <div
                  key={mv.id}
                  className="px-5 py-3.5 flex items-center justify-between gap-3 text-sm hover:bg-slate-50/70 transition-colors"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-slate-900 truncate">
                      {mv.product_name}
                    </p>
                    <p className="text-xs text-slate-500 truncate">
                      {mv.adjustment_type} • {mv.reason}
                    </p>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold ${
                        mv.quantity_delta >= 0
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-rose-50 text-rose-700'
                      }`}
                    >
                      {mv.quantity_delta >= 0
                        ? `+${mv.quantity_delta}`
                        : mv.quantity_delta}
                    </span>
                    <p className="mt-1 text-[11px] text-slate-400">
                      {mv.previous_quantity} → {mv.new_quantity}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};