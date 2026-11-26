import { FormEvent, useCallback, useEffect, useState } from 'react';
import type { ProductItem } from './ProductsStockView';

// Inventory transaction record returned by the ledger endpoint
interface InventoryTransactionItem {
  id: string;
  product_id: string;
  product_name: string;
  product_sku: string;
  adjustment_type: 'IN' | 'OUT' | 'ADJUSTMENT';
  quantity_delta: number;
  previous_quantity: number;
  new_quantity: number;
  reason: string;
  performed_by_email?: string | null;
  created_at: string;
}

// Props required to enforce RBAC permissions and handle session expiration
interface InventoryOperationsViewProps {
  token: string;
  role: 'SUPER_ADMIN' | 'ADMIN' | 'STAFF';
  onUnauthorized: () => void;
}

// Base URL for StockCore backend API requests
const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:5000';

/**
 * Operations workspace allowing authorized administrators to execute stock
 * replenishments, deductions, or adjustments and inspect recent ledger entries.
 */
export function InventoryOperationsView({
  token,
  role,
  onUnauthorized,
}: InventoryOperationsViewProps) {
  // Restrict stock mutation operations to ADMIN and SUPER_ADMIN roles
  const canOperate = role === 'SUPER_ADMIN' || role === 'ADMIN';

  const [products, setProducts] = useState<ProductItem[]>([]);
  const [transactions, setTransactions] = useState<InventoryTransactionItem[]>([]);
  const [selectedProductId, setSelectedProductId] = useState('');
  const [adjustmentType, setAdjustmentType] = useState<
    'IN' | 'OUT' | 'ADJUSTMENT'
  >('IN');
  const [quantity, setQuantity] = useState('10');
  const [reason, setReason] = useState('Bakery batch restock');

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Fetch active products and recent inventory transactions in parallel
  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');

    try {
      const headers = { Authorization: `Bearer ${token}` };

      const [prodRes, txRes] = await Promise.all([
        fetch(`${API_BASE}/api/products`, { headers }),
        fetch(`${API_BASE}/api/inventory/transactions?limit=20`, { headers }),
      ]);

      if (prodRes.status === 401 || txRes.status === 401) {
        onUnauthorized();
        return;
      }

      const prodData = await prodRes.json();
      if (!prodRes.ok) {
        setError(prodData.message || 'Failed to load products.');
        return;
      }

      const list: ProductItem[] = Array.isArray(prodData.products)
        ? prodData.products
        : [];
      setProducts(list);

      // Preserve the current product selection if it still exists; otherwise default to the first item
      if (list.length > 0) {
        setSelectedProductId((prev) =>
          prev && list.some((item) => item.id === prev) ? prev : list[0].id
        );
      }

      if (txRes.ok) {
        const txData = await txRes.json();
        setTransactions(
          Array.isArray(txData.transactions) ? txData.transactions : []
        );
      }
    } catch {
      setError('Unable to reach server while loading inventory operations.');
    } finally {
      setLoading(false);
    }
  }, [token, onUnauthorized]);

  // Load catalog and transaction history on mount and when dependencies change
  useEffect(() => {
    loadData();
  }, [loadData]);

  const selectedProduct = products.find((p) => p.id === selectedProductId);

  // Submit a new stock movement transaction and refresh ledger state
  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canOperate) return;

    setSubmitting(true);
    setError('');
    setNotice('');

    try {
      const res = await fetch(`${API_BASE}/api/inventory/transactions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          productId: selectedProductId,
          adjustmentType,
          quantity: Number(quantity),
          reason: reason.trim() || 'Inventory stock adjustment',
        }),
      });

      if (res.status === 401) {
        onUnauthorized();
        return;
      }

      const data = await res.json();
      if (!res.ok) {
        setError(data.message || 'Failed to record inventory transaction.');
        return;
      }

      setNotice(data.message || 'Stock updated successfully.');
      await loadData();
    } catch {
      setError('Network error while recording inventory transaction.');
    } finally {
      setSubmitting(false);
    }
  };

  // Render a permission notice for users without operational privileges
  if (!canOperate) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
        <div className="bg-white border border-slate-200/90 rounded-xl p-6 text-xs text-slate-600">
          Inventory Operations are restricted to <strong>ADMIN</strong> and{' '}
          <strong>SUPER_ADMIN</strong> roles.
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-5">
      {/* Section header */}
      <div className="bg-white border border-slate-200/90 rounded-xl p-5">
        <h2 className="text-base font-semibold text-slate-900">
          Inventory Operations
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Record stock arrivals (IN), deductions/wastage (OUT), or adjustments and view recent inventory transactions.
        </p>
      </div>

      {/* Error and confirmation feedback banners */}
      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
          {error}
        </div>
      )}

      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-700">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Stock adjustment execution form */}
        <form
          onSubmit={handleSubmit}
          className="bg-white border border-slate-200/90 rounded-xl p-5 space-y-4 text-xs"
        >
          <h3 className="text-sm font-semibold text-slate-900">
            Execute Stock Operation
          </h3>

          <div>
            <label className="block font-medium text-slate-700 mb-1">
              Product
            </label>
            <select
              value={selectedProductId}
              onChange={(e) => setSelectedProductId(e.target.value)}
              disabled={loading || products.length === 0}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900"
            >
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.sku}) — Stock: {p.stock_quantity}
                </option>
              ))}
            </select>
            {selectedProduct && (
              <p className="text-[11px] text-slate-500 mt-1">
                Current stock: <strong>{selectedProduct.stock_quantity}</strong>{' '}
                | Low-stock threshold:{' '}
                <strong>{selectedProduct.low_stock_threshold}</strong>
              </p>
            )}
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">
              Adjustment Type
            </label>
            <select
              value={adjustmentType}
              onChange={(e) =>
                setAdjustmentType(
                  e.target.value as 'IN' | 'OUT' | 'ADJUSTMENT'
                )
              }
              className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900"
            >
              <option value="IN">IN — Stock Replenishment (+)</option>
              <option value="OUT">OUT — Stock Deduction / Spoilage (-)</option>
              <option value="ADJUSTMENT">ADJUSTMENT — Signed Delta (+ / -)</option>
            </select>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">
              {adjustmentType === 'ADJUSTMENT'
                ? 'Signed Quantity Delta (e.g. +15 or -5)'
                : 'Quantity'}
            </label>
            <input
              type="number"
              step="1"
              min={adjustmentType === 'ADJUSTMENT' ? undefined : 1}
              required
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">
              Reason / Notes
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Morning bakery batch, damaged item..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 text-slate-900"
            />
          </div>

          <button
            type="submit"
            disabled={submitting || loading || !selectedProductId}
            className="w-full py-2 rounded-lg bg-slate-900 text-white font-medium hover:bg-slate-800 disabled:opacity-60 transition cursor-pointer"
          >
            {submitting ? 'Applying...' : 'Submit Operation'}
          </button>
        </form>

        {/* Recent stock movement history table */}
        <div className="lg:col-span-2 bg-white border border-slate-200/90 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">
              Recent Inventory Transactions
            </h3>
            <button
              type="button"
              onClick={loadData}
              className="text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Refresh
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">Product</th>
                  <th className="py-3 px-4">Type</th>
                  <th className="py-3 px-4">Delta</th>
                  <th className="py-3 px-4">Stock Transition</th>
                  <th className="py-3 px-4">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {loading ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="py-8 px-4 text-center text-slate-500"
                    >
                      Loading transactions...
                    </td>
                  </tr>
                ) : transactions.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="py-8 px-4 text-center text-slate-500"
                    >
                      No inventory transactions recorded yet.
                    </td>
                  </tr>
                ) : (
                  transactions.map((tx) => (
                    <tr key={tx.id} className="hover:bg-slate-50/60">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">
                          {tx.product_name}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {tx.product_sku}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-800">
                          {tx.adjustment_type}
                        </span>
                      </td>
                      <td
                        className={`py-3 px-4 font-semibold ${
                          tx.quantity_delta >= 0
                            ? 'text-emerald-700'
                            : 'text-red-700'
                        }`}
                      >
                        {tx.quantity_delta >= 0
                          ? `+${tx.quantity_delta}`
                          : tx.quantity_delta}
                      </td>
                      <td className="py-3 px-4 text-slate-700">
                        {tx.previous_quantity} →{' '}
                        <strong>{tx.new_quantity}</strong>
                      </td>
                      <td className="py-3 px-4 text-slate-600">{tx.reason}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}